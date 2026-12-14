import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createReMap, runReaHandoff, summarizeReaOutput } from '../packages/core/dist/index.js';

const execFileAsync = promisify(execFile);
const cli = join(process.cwd(), 'packages', 'cli', 'dist', 'index.js');

async function project(t) {
  const root = await mkdtemp(join(tmpdir(), 'aiskills-handoff-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return { root, projectDir: join(root, 'project') };
}

function packAsar(contents) {
  let offset = 0;
  const files = {};
  const chunks = [];
  for (const [name, text] of Object.entries(contents)) {
    const data = Buffer.from(text);
    files[name] = { size: data.length, offset: String(offset) };
    offset += data.length;
    chunks.push(data);
  }
  const json = Buffer.from(JSON.stringify({ files }));
  const headerLength = 16 + json.length + ((4 - (json.length % 4)) % 4);
  const prefix = Buffer.alloc(16);
  prefix.writeUInt32LE(4, 0);
  prefix.writeUInt32LE(json.length + 8, 4);
  prefix.writeUInt32LE(json.length + 4, 8);
  prefix.writeUInt32LE(json.length, 12);
  return Buffer.concat([prefix, json, Buffer.alloc(headerLength - 16 - json.length), ...chunks]);
}

async function writeStubRea(dir) {
  const stub = join(dir, 'stub-rea.mjs');
  await writeFile(stub, `#!/usr/bin/env node
process.stdout.write(JSON.stringify({
  browserWindows: [{ id: 1 }, { id: 2 }],
  contextBridgeApis: ['readConfig', 'writeConfig'],
  ipcChannels: { channels: ['config:read', 'config:write', 'config:other'] },
  pairing: { paired: 1, unpaired: 2, dynamic: 3 },
  elapsedMs: 12
}));
`);
  await chmod(stub, 0o755);
  return stub;
}

async function packedSample(root) {
  const sample = join(root, 'app.asar');
  await writeFile(sample, packAsar({
    'package.json': JSON.stringify({ name: 'app', main: 'main.js', dependencies: { electron: '^30.0.0' } }),
    'main.js': "ipcMain.handle('config:read', () => 1);\nconst win = new BrowserWindow({ webPreferences: { contextIsolation: true } });\n",
    'preload.js': "const { contextBridge, ipcRenderer } = require('electron');\ncontextBridge.exposeInMainWorld('api', {});\n"
  }));
  return sample;
}

test('runReaHandoff saves JSON and appends the deep summary', async (t) => {
  const { root, projectDir } = await project(t);
  const sample = await packedSample(root);
  const stub = await writeStubRea(root);
  const previous = process.env.AI_SKILLS_REA_BINARY;
  process.env.AI_SKILLS_REA_BINARY = stub;
  t.after(() => {
    if (previous === undefined) delete process.env.AI_SKILLS_REA_BINARY;
    else process.env.AI_SKILLS_REA_BINARY = previous;
  });

  const { workspace, manifest } = await createReMap(projectDir, sample);
  const result = await runReaHandoff(workspace, manifest, { mode: 'structure-only' });
  assert.equal(result.available, true);
  assert.equal(result.error, null);
  assert.deepEqual(result.summary, {
    browser_windows: 2,
    context_bridge_apis: 2,
    ipc_channels: 3,
    paired: 1,
    unpaired: 2,
    dynamic: 3,
    elapsed_ms: 12
  });
  assert.ok(result.summary_file.endsWith('rea-summary.json'));
  const saved = JSON.parse(await readFile(result.summary_file, 'utf8'));
  assert.equal(saved.pairing.unpaired, 2);
  const map = await readFile(join(workspace.dir, 'map', 'map.md'), 'utf8');
  assert.match(map, /## REA Deep Summary/);
  assert.match(map, /BrowserWindows: 2/);
  assert.match(map, /contextBridge APIs: 2/);
  assert.match(map, /Pairing: 1 paired, 2 unpaired, 3 dynamic/);
});

test('runReaHandoff fails gracefully when the binary is missing', async (t) => {
  const { root, projectDir } = await project(t);
  const sample = await packedSample(root);
  const previous = process.env.AI_SKILLS_REA_BINARY;
  process.env.AI_SKILLS_REA_BINARY = join(root, 'missing-rea');
  t.after(() => {
    if (previous === undefined) delete process.env.AI_SKILLS_REA_BINARY;
    else process.env.AI_SKILLS_REA_BINARY = previous;
  });

  const { workspace, manifest } = await createReMap(projectDir, sample);
  const result = await runReaHandoff(workspace, manifest);
  assert.equal(result.available, false);
  assert.equal(result.summary_file, null);
  assert.match(result.install_hint, /rea-agents/);
  const map = await readFile(join(workspace.dir, 'map', 'map.md'), 'utf8');
  assert.doesNotMatch(map, /## REA Deep Summary/);
});

test('summarizeReaOutput reads the real REA 7 envelope', () => {
  const summary = summarizeReaOutput({
    summary: {
      normalized_result: {
        summary: {
          electron: {
            browser_windows: 1,
            context_bridge_apis: 1,
            ipc: {
              literal_channels: 4,
              dynamic_channel_operations: 2,
              paired_renderer_transmissions: 1,
              unpaired_literal_renderer_transmissions: 3
            }
          }
        }
      }
    }
  });
  assert.deepEqual(summary, {
    browser_windows: 1,
    context_bridge_apis: 1,
    ipc_channels: 4,
    paired: 1,
    unpaired: 3,
    dynamic: 2,
    elapsed_ms: 0
  });
});

test('aiskills re map --handoff=rea uses a stub REA binary', async (t) => {
  const { root, projectDir } = await project(t);
  await mkdir(projectDir, { recursive: true });
  const sample = await packedSample(root);
  const stub = await writeStubRea(root);
  const { stdout } = await execFileAsync(process.execPath, [cli, 're', 'map', sample, '--handoff=rea', '--rea-mode=complete'], {
    cwd: projectDir,
    env: { ...process.env, AI_SKILLS_REA_BINARY: stub }
  });
  const output = JSON.parse(stdout);
  assert.ok(output.recommended_source_paths.includes('package.json'));
  assert.equal(output.handoff.available, true);
  assert.equal(output.handoff.summary.context_bridge_apis, 2);
  assert.ok(output.handoff.summary_file.endsWith('rea-summary.json'));
  assert.match(await readFile(output.handoff.summary_file, 'utf8'), /browserWindows/);
});
