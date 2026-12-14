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
