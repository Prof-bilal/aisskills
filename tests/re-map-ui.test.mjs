import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createReMap } from '../packages/core/dist/index.js';

async function project(t) {
  const root = await mkdtemp(join(tmpdir(), 'aiskills-map-ui-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return { root, projectDir: join(root, 'project'), tree: join(root, 'tree') };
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
const UI_FILES = ['ui-windows.jsonl', 'ui-menus.jsonl', 'ui-tokens.jsonl', 'ui-perf.jsonl'];

test('ui scan maps windows, menus, tokens and perf signals from a source tree', async (t) => {
  const { root, projectDir, tree } = await project(t);
  await mkdir(join(tree, 'src'), { recursive: true });
  await writeFile(join(tree, 'package.json'), JSON.stringify({ name: 'demo', main: 'src/main.js' }));
  await writeFile(join(tree, 'src', 'main.js'), [
    "const { app, BrowserWindow, Menu, Tray, globalShortcut } = require('electron');",
    "const win = new BrowserWindow({ width: 1200, height: 800, frame: false, titleBarStyle: 'hidden', webPreferences: { contextIsolation: true, sandbox: false } });",
    "const template = Menu.buildFromTemplate([{ label: 'File', submenu: [{ label: 'Quit', accelerator: 'CmdOrCtrl+Q' }] }]);",
    "const tray = new Tray(icon);",
    "globalShortcut.register('Alt+Shift+I', toggleInspector);",
    "win.webContents.on('keydown', (e) => { if (e.key === 'F11') win.setFullScreen(!win.isFullScreen()); });"
  ].join('\n'));
  await writeFile(join(tree, 'src', 'app.tsx'), [
    "export function App() {",
    "  return <div className=\"dark\"><Modal open={true} /><VirtualList items={rows} /></div>;",
    "}"
  ].join('\n'));
  await writeFile(join(tree, 'src', 'Modal.tsx'), "export const Modal = () => <div role='dialog'/>;\n");
  await writeFile(join(tree, 'src', 'theme.css'), [
    ":root { --color-bg: #0b0f14; --color-fg: #e6edf3; --radius-md: 8px; --spacing-4: 16px; }",
    "@media (prefers-color-scheme: dark) { :root { --color-bg: #000; } }",
    "body { font-family: 'Inter', system-ui, sans-serif; }"
  ].join('\n'));
  await writeFile(join(tree, 'src', 'logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');

  const { workspace, manifest } = await createReMap(projectDir, tree, undefined, { ui: true });
  const mapDir = join(workspace.dir, 'map');
  for (const file of UI_FILES) assert.ok(existsSync(join(mapDir, file)), `${file} missing`);
  assert.equal(status(manifest, 'ui-scan'), 'FOUND');
  assert.equal(manifest.ui_scanner_version, '1');

  const windows = await readFile(join(mapDir, 'ui-windows.jsonl'), 'utf8');
  assert.match(windows, /window ctor BrowserWindow/);
  assert.match(windows, /webPreferences/);
  assert.match(windows, /contextIsolation/);
  assert.match(windows, /component-file Modal\.tsx/);
  const menus = await readFile(join(mapDir, 'ui-menus.jsonl'), 'utf8');
  assert.match(menus, /Menu\.buildFromTemplate/);
  assert.match(menus, /new Tray/);
  assert.match(menus, /accelerator CmdOrCtrl\+Q/);
  assert.match(menus, /accelerator Alt\+Shift\+I/);
  assert.match(menus, /keybinding/);
  const tokens = await readFile(join(mapDir, 'ui-tokens.jsonl'), 'utf8');
  assert.match(tokens, /--color-bg: #0b0f14/);
  assert.match(tokens, /prefers-color-scheme/);
  assert.match(tokens, /font-family/);
  const perf = await readFile(join(mapDir, 'ui-perf.jsonl'), 'utf8');
  assert.match(perf, /asset inventory: 1 images/);

  const digest = await readFile(join(mapDir, 'map.md'), 'utf8');
  assert.match(digest, /## UI Summary/);
  assert.match(digest, /ui-windows/);

  // second --ui run reuses the cache
  const cached = await createReMap(projectDir, workspace.dir, undefined, { ui: true });
  assert.equal(cached.manifest.cache_hit, true);
  assert.equal(cached.manifest.reanalyzed_files, 0);
});

test('ui scan reads packed asar entries without extraction', async (t) => {
  const { root, projectDir } = await project(t);
  const sample = join(root, 'app.asar');
  await writeFile(sample, packAsar({
    'package.json': JSON.stringify({ name: 'packed', main: 'main.js' }),
    'main.js': [
      "const { BrowserWindow } = require('electron');",
      "const win = new BrowserWindow({ width: 800, webPreferences: { nodeIntegration: false } });",
      "globalShortcut.register('CmdOrCtrl+Shift+R', reload);"
    ].join('\n'),
    'renderer/styles.css': ':root { --accent: #ff0055; --space-2: 8px; }',
    'renderer/bundle.min.js': "new BrowserWindow({width:1});requestAnimationFrame(loop);"
  }));
  const { workspace, manifest } = await createReMap(projectDir, sample, undefined, { ui: true });
  assert.equal(status(manifest, 'ui-scan'), 'FOUND');
  const windows = await readFile(join(workspace.dir, 'map', 'ui-windows.jsonl'), 'utf8');
  assert.match(windows, /window ctor BrowserWindow/);
  const menus = await readFile(join(workspace.dir, 'map', 'ui-menus.jsonl'), 'utf8');
  assert.match(menus, /accelerator CmdOrCtrl\+Shift\+R/);
  const tokens = await readFile(join(workspace.dir, 'map', 'ui-tokens.jsonl'), 'utf8');
  assert.match(tokens, /--accent: #ff0055/);
  const perf = await readFile(join(workspace.dir, 'map', 'ui-perf.jsonl'), 'utf8');
  assert.match(perf, /requestAnimationFrame/);
});

test('default map run stays free of ui artifacts and reports ui-scan not checked', async (t) => {
  const { projectDir, tree } = await project(t);
  await mkdir(tree, { recursive: true });
  await writeFile(join(tree, 'main.js'), "const { BrowserWindow } = require('electron');\nnew BrowserWindow({ width: 1 });\n");
  const { workspace, manifest } = await createReMap(projectDir, tree);
  assert.equal(status(manifest, 'ui-scan'), 'NOT_CHECKED');
  assert.equal(manifest.ui_scanner_version, undefined);
  for (const file of UI_FILES) assert.ok(!existsSync(join(workspace.dir, 'map', file)), `${file} should not exist`);
  const digest = await readFile(join(workspace.dir, 'map', 'map.md'), 'utf8');
  assert.ok(!digest.includes('## UI Summary'));
});

test('ui scan on a tree with no UI signals reports not found', async (t) => {
  const { projectDir, tree } = await project(t);
  await mkdir(tree, { recursive: true });
  await writeFile(join(tree, 'math.py'), 'def add(a, b):\n    return a + b\n');
  const { manifest } = await createReMap(projectDir, tree, undefined, { ui: true });
  assert.equal(status(manifest, 'ui-scan'), 'NOT_FOUND');
});
