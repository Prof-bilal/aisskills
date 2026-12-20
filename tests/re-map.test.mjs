import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createReMap } from '../packages/core/dist/index.js';

async function project(t) {
  const root = await mkdtemp(join(tmpdir(), 'aiskills-map-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return { root, projectDir: join(root, 'project'), tree: join(root, 'tree') };
}

function makeAsar(files) {
  const json = Buffer.from(JSON.stringify({ files }));
  const prefix = Buffer.alloc(16);
  prefix.writeUInt32LE(4, 0);
  prefix.writeUInt32LE(json.length + 8, 4);
  prefix.writeUInt32LE(json.length + 4, 8);
  prefix.writeUInt32LE(json.length, 12);
  return Buffer.concat([prefix, json, Buffer.alloc((4 - (json.length % 4)) % 4)]);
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

const status = (manifest, id) => manifest.checks.find((check) => check.id === id)?.status;

test('map lists asar entries and reports structural metadata', async (t) => {
  const { root, projectDir } = await project(t);
  const sample = join(root, 'app.asar');
  await writeFile(sample, makeAsar({
    'package.json': { size: 2, offset: '0' },
    main: { files: { 'preload.js': { size: 3, offset: '2' } } }
  }));
  const { workspace, manifest } = await createReMap(projectDir, sample);
  assert.deepEqual(manifest.formats, ['Electron ASAR']);
  assert.ok(manifest.suggested_skills.includes('js-electron-inspector'));
  assert.equal(status(manifest, 'archive-entries'), 'FOUND');
  assert.equal(status(manifest, 'structural-metadata'), 'FOUND');
  const archive = await readFile(join(workspace.dir, 'map', 'archive.jsonl'), 'utf8');
  assert.match(archive, /asar entry package\.json/);
  assert.match(archive, /asar entry main\/preload\.js/);
});

test('map scans packed asar entries without an extracted tree', async (t) => {
  const { root, projectDir } = await project(t);
  const sample = join(root, 'packed.asar');
  await writeFile(sample, packAsar({
    'package.json': JSON.stringify({ name: 'packed', version: '1.0.0', main: 'main.js', dependencies: { electron: '^30.0.0' } }),
    'main.js': [
      "const { app, BrowserWindow, ipcMain } = require('electron');",
      "ipcMain.handle('config:read', () => 'ok');",
      'const win = new BrowserWindow({ webPreferences: { contextIsolation: true, sandbox: true } });',
      "const key = 'sk_live_abcdefgh12345678';",
      "const digest = createHash('md5').update('x').digest('hex');",
      "const cipher = createCipheriv('aes-256-cbc', key, iv);"
    ].join('\n'),
    'preload.js': "const { contextBridge, ipcRenderer } = require('electron');\ncontextBridge.exposeInMainWorld('api', { read: () => ipcRenderer.invoke('config:read') });\n",
    'vendor.min.js': "ipcMain.handle('vendor:call', () => 1);"
  }));

  const { manifest } = await createReMap(projectDir, sample);
  assert.equal(status(manifest, 'ipc'), 'FOUND');
  assert.equal(status(manifest, 'sandbox'), 'FOUND');
  assert.equal(status(manifest, 'secrets'), 'FOUND');
  assert.equal(status(manifest, 'crypto'), 'FOUND');
  assert.equal(status(manifest, 'deps'), 'FOUND');
  assert.ok(manifest.recommended_source_paths.includes('package.json'));
  assert.ok(manifest.recommended_source_paths.includes('main.js'));
  assert.ok(manifest.recommended_source_paths.includes('preload.js'));
  assert.ok(!manifest.recommended_source_paths.includes('vendor.min.js'));
  assert.equal(manifest.recommended_source_paths[0], 'package.json');
});

test('map scans a source directory and recommends the flagged files', async (t) => {
  const { root, projectDir } = await project(t);
  const tree = join(root, 'source-tree');
  await mkdir(join(tree, 'Sources'), { recursive: true });
  await writeFile(join(tree, 'Sources', 'Shield.swift'), 'let url = URL(string: "https://tracker.example.com/ads")!\nlet key = "sk_live_abcdefgh12345678"\n');
  await writeFile(join(tree, 'Sources', 'App.swift'), 'let name = "Search"\n');

  const { manifest } = await createReMap(projectDir, tree);
  assert.deepEqual(manifest.formats, ['Text/source']);
  assert.equal(manifest.files_scanned, 2);
  assert.equal(status(manifest, 'endpoints'), 'FOUND');
  assert.equal(status(manifest, 'secrets'), 'FOUND');
  assert.ok(manifest.recommended_source_paths.includes('Sources/Shield.swift'));
  assert.ok(!manifest.recommended_source_paths.includes('Sources/App.swift'));
});

test('map recommends package.json first and excludes minified and vendor files', async (t) => {
  const { root, projectDir, tree } = await project(t);
  await mkdir(tree, { recursive: true });
  const sample = join(root, 'sample.bin');
  await writeFile(sample, 'immutable-sample');
  await writeFile(join(tree, 'package.json'), JSON.stringify({ name: 'app', main: 'src/start.js', dependencies: {} }));
  await mkdir(join(tree, 'src'), { recursive: true });
  await writeFile(join(tree, 'src', 'start.js'), "ipcMain.handle('config:read', () => 1);\n");
  await writeFile(join(tree, 'preload.js'), "const { contextBridge } = require('electron');\n");
  await writeFile(join(tree, 'vendor-tools.js'), "ipcMain.handle('vendor:call', () => 1);\n");
  await writeFile(join(tree, 'bundle.min.js'), "ipcMain.handle('min:call', () => 1);\n");

  const { manifest } = await createReMap(projectDir, sample, tree);
  assert.equal(manifest.recommended_source_paths[0], 'package.json');
  assert.ok(manifest.recommended_source_paths.includes('src/start.js'));
  assert.ok(manifest.recommended_source_paths.includes('preload.js'));
  assert.ok(!manifest.recommended_source_paths.includes('vendor-tools.js'));
  assert.ok(!manifest.recommended_source_paths.includes('bundle.min.js'));
});

test('map scans a source tree, redacts endpoints and reuses an unchanged cache', async (t) => {
  const { root, projectDir, tree } = await project(t);
  await mkdir(tree, { recursive: true });
  const sample = join(root, 'sample.bin');
  await writeFile(sample, 'immutable-sample');
  const main = join(tree, 'main.js');
  await writeFile(join(tree, 'package.json'), JSON.stringify({ dependencies: { electron: '^30.0.0' } }));
  await writeFile(main, [
    "ipcMain.handle('config:read', () => readFileSync('a'))",
    "const BACKEND = 'https://admin:hunter2@example.test/api?token=abc123&page=2';",
    "const key = 'client_secret: hunter2';",
    "const { app, BrowserWindow } = require('electron');",
    // no //#region markers on purpose
  ].join('\n'));

  const first = await createReMap(projectDir, sample, tree);
  assert.equal(status(first.manifest, 'ipc'), 'FOUND');
  assert.equal(status(first.manifest, 'endpoints'), 'FOUND');
  assert.equal(status(first.manifest, 'modules'), 'NOT_FOUND');
  assert.equal(status(first.manifest, 'deps'), 'FOUND');
  assert.ok(first.manifest.suggested_skills.includes('js-electron-inspector'));
  const endpoints = await readFile(join(first.workspace.dir, 'map', 'endpoints.jsonl'), 'utf8');
  assert.match(endpoints, /token=%5BREDACTED%5D|token=\[REDACTED\]/);
  assert.ok(!endpoints.includes('abc123'));
  assert.ok(!endpoints.includes('hunter2'));

  const cached = await createReMap(projectDir, first.workspace.dir, tree);
  assert.equal(cached.manifest.cache_hit, true);
  assert.equal(cached.manifest.reanalyzed_files, 0);

  await writeFile(main, "ipcMain.handle('config:write', () => 1)\n");
  const partial = await createReMap(projectDir, first.workspace.dir, tree);
  assert.equal(partial.manifest.cache_hit, undefined);
  assert.equal(partial.manifest.reanalyzed_files, 1);
  assert.equal(partial.manifest.reused_files, 1);

  const forced = await createReMap(projectDir, first.workspace.dir, tree, { force: true });
  assert.equal(forced.manifest.reused_files, 0);
  assert.equal(forced.manifest.reanalyzed_files, 2);
});

test('map reports not-checked coverage when no scannable text exists', async (t) => {
  const { root, projectDir } = await project(t);
  const sample = join(root, 'blob.dat');
  await writeFile(sample, Buffer.alloc(64, 0x41));
  const { manifest } = await createReMap(projectDir, sample);
  assert.deepEqual(manifest.suggested_skills, ['binary-triage']);
  assert.equal(status(manifest, 'ipc'), 'NOT_CHECKED');
  assert.equal(status(manifest, 'deps'), 'NOT_CHECKED');
  assert.equal(status(manifest, 'structural-metadata'), 'NOT_CHECKED');
  assert.equal(status(manifest, 'archive-entries'), 'NOT_CHECKED');
  assert.equal(status(manifest, 'decompilation'), 'NOT_CHECKED');
});

test('map marks dependency coverage inconclusive when a manifest is too large to scan', async (t) => {
  const { root, projectDir, tree } = await project(t);
  await mkdir(tree, { recursive: true });
  const manifestPath = join(tree, 'package.json');
  await writeFile(manifestPath, `{"dependencies":{"a":"1"}}${' '.repeat(9 * 1024 * 1024)}`);
  const { manifest } = await createReMap(projectDir, manifestPath, tree);
  assert.equal(status(manifest, 'deps'), 'INCONCLUSIVE');
  assert.match(manifest.checks.find((check) => check.id === 'deps').reason, /malformed|oversized/);
});

test('map --lean scans packed asar entries and reports footprint findings', async (t) => {
  const { root, projectDir } = await project(t);
  const sample = join(root, 'lean.asar');
  await writeFile(sample, packAsar({
    'package.json': JSON.stringify({ name: 'lean', version: '1.0.0', main: 'main.js' }),
    'main.js': [
      "const { execFileSync } = require('child_process');",
      "execFileSync('git', ['status']);",
      'setInterval(() => tick(), 50);',
      "const data = fs.readFileSync('/etc/passwd', 'utf8');",
      "JSON.parse(data);"
    ].join('\n')
  }));

  const { workspace, manifest } = await createReMap(projectDir, sample, undefined, { lean: true });
  assert.equal(status(manifest, 'lean-scan'), 'FOUND');
  const lean = await readFile(join(workspace.dir, 'map', 'lean.jsonl'), 'utf8');
  assert.match(lean, /lean-process/);
  assert.match(lean, /lean-timers/);
  assert.match(lean, /lean-memory/);
});
