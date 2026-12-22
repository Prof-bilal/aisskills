import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createReMap } from '../packages/core/dist/index.js';
import {
  analyzeHeapSnapshot,
  buildProcessTopology,
  classifyProcessRole,
  classifyRssHeapDelta,
  computeBootGraph,
} from '../packages/core/dist/re-map-lean.js';

async function workspace(t) {
  const root = await mkdtemp(join(tmpdir(), 'aiskills-lean-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return { root, projectDir: join(root, 'project') };
}

function packAsar(contents) {
  let offset = 0;
  const files = {};
  const chunks = [];
  for (const [name, value] of Object.entries(contents)) {
    const data = Buffer.isBuffer(value) ? value : Buffer.from(value);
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

test('lean boot-path import DAG sums eager transitive bytes and records the chain', () => {
  const files = [
    { path: 'main.js', size: 100, text: "const mid = require('./mid.js');" },
    { path: 'mid.js', size: 300, text: "import { leaf } from './leaf.js';" },
    { path: 'leaf.js', size: 600, text: 'export const leaf = 42;' },
    { path: 'lazy.js', size: 5000, text: 'export const lazy = 1;' },
  ];
  const graph = computeBootGraph(files, ['main.js']);
  assert.deepEqual(graph.loaded.map((node) => node.path).sort(), ['leaf.js', 'main.js', 'mid.js']);
  assert.equal(graph.totalBytes, 1000);
  assert.deepEqual(graph.topChains[0].chain, ['main.js', 'mid.js', 'leaf.js']);
  assert.equal(graph.topChains[0].bytes, 1000);
});

test('lean payload audit flags duplicate packages, source maps and unreferenced payload', async (t) => {
  const { root, projectDir } = await workspace(t);
  const sample = join(root, 'app.asar');
  const asar = packAsar({
    'package.json': JSON.stringify({ name: 'dup-demo', version: '1.0.0', main: 'main.js' }),
    'main.js': "console.log('en', 'used.png');\n",
    'node_modules/foo/package.json': JSON.stringify({ name: 'foo', version: '1.0.0' }),
    'node_modules/foo/index.js': 'module.exports = 1;',
    'node_modules/a/node_modules/foo/package.json': JSON.stringify({ name: 'foo', version: '2.0.0' }),
    'node_modules/a/node_modules/foo/index.js': 'module.exports = 2;',
    'dist/bundle.js.map': JSON.stringify({ version: 3, sources: ['main.js'] }).repeat(40),
    'locales/en.json': JSON.stringify({ hello: 'hello' }),
    'locales/fr.json': JSON.stringify({ hello: 'bonjour' }),
    'assets/used.png': Buffer.from('used-png-bytes'),
    'assets/unused.png': Buffer.from('unused-png-bytes-'.repeat(30)),
  });
  await writeFile(sample, asar);
  const { workspace: ws, manifest } = await createReMap(projectDir, sample, undefined, { lean: true });
  assert.equal(status(manifest, 'lean-scan'), 'FOUND');
  const cards = JSON.parse(await readFile(join(ws.dir, 'map', 'lean-cards.json'), 'utf8'));
  assert.ok(Array.isArray(cards));
  assert.ok(cards.length > 0 && cards.length <= 10);
  for (const card of cards) {
    assert.ok(card.id && card.title && card.impact && card.cause && card.minimal_fix && card.verify_cmd);
    assert.ok(['MEASURED', 'STATIC_CAUSAL', 'STATIC_HYPOTHESIS'].includes(card.proof_tier));
  }
  const text = JSON.stringify(cards) + '\n' + await readFile(join(ws.dir, 'map', 'lean.jsonl'), 'utf8');
  assert.match(text, /duplicate-packages/);
  assert.match(text, /foo/);
  assert.match(text, /shipped-sourcemaps/);
  assert.match(text, /locales\/fr\.json/);
  assert.match(text, /assets\/unused\.png/);
  assert.ok(!text.includes('locales/en.json'));
  assert.ok(!text.includes('assets/used.png'));

  // Cached second --lean run reuses the artifacts.
  const cached = await createReMap(projectDir, ws.dir, undefined, { lean: true });
  assert.equal(cached.manifest.cache_hit, true);
  assert.ok(existsSync(join(cached.workspace.dir, 'map', 'lean-cards.json')));
});

test('runtime topology classifies roles and RSS-vs-heap native overhead', () => {
  assert.equal(classifyProcessRole('app --type=renderer --foo'), 'renderer');
  assert.equal(classifyProcessRole('app --type=gpu-process'), 'gpu');
  assert.equal(classifyProcessRole('app --type=utility --utility-sub-type=network.mojom.NetworkService'), 'network');
  assert.equal(classifyProcessRole('app --type=utility --utility-sub-type=storage'), 'storage/utility');
  assert.equal(classifyProcessRole('app --require helper.js', false), 'helper');
  assert.equal(classifyProcessRole('/usr/bin/app', true), 'main');

  const topology = buildProcessTopology([
    { pid: 10, ppid: 1, name: 'app', cmdline: '/usr/bin/app', rssBytes: 200, pssBytes: 150, cpuPercent: 0, fds: 10, sockets: 1, ioReadBytes: 0, ioWriteBytes: 0, syscr: 0, syscw: 0, ticks: 0 },
    { pid: 11, ppid: 10, name: 'app', cmdline: '/usr/bin/app --type=renderer', rssBytes: 100, pssBytes: 80, cpuPercent: 0, fds: 5, sockets: 0, ioReadBytes: 0, ioWriteBytes: 0, syscr: 0, syscw: 0, ticks: 0 },
    { pid: 12, ppid: 10, name: 'node', cmdline: '/usr/bin/node helper', rssBytes: 50, pssBytes: 40, cpuPercent: 0, fds: 3, sockets: 0, ioReadBytes: 0, ioWriteBytes: 0, syscr: 0, syscw: 0, ticks: 0 },
  ], [10]);
  assert.equal(topology.totals.count, 3);
  assert.equal(topology.totals.helpers, 2);
  assert.equal(topology.totals.byRole.main.count, 1);
  assert.equal(topology.totals.byRole.renderer.count, 1);
  assert.equal(topology.totals.byRole.helper.count, 1);
  assert.equal(topology.totals.helperPssBytes, 120);

  const MIB = 1024 * 1024;
  const nativeGap = classifyRssHeapDelta({ rssBytes: 500 * MIB, heapBytes: 100 * MIB });
  assert.equal(nativeGap.classification, 'NATIVE_OR_FRAGMENTATION_OVERHEAD');
  assert.equal(nativeGap.deltaBytes, 400 * MIB);
  assert.equal(nativeGap.unexplainedBytes, 400 * MIB);
  const heapDominated = classifyRssHeapDelta({ rssBytes: 500 * MIB, heapBytes: 450 * MIB });
  assert.equal(heapDominated.classification, 'HEAP_DOMINATED');
  assert.equal(classifyRssHeapDelta({ rssBytes: 500 * MIB }).classification, 'UNKNOWN');
});

function syntheticSnapshot() {
  return {
    snapshot: {
      meta: {
        node_fields: ['type', 'name', 'id', 'self_size', 'edge_count', 'trace_node_id', 'detachedness'],
        node_types: [['synthetic', 'object', 'closure'], 'string', 'number', 'number', 'number', 'number', 'number'],
        edge_fields: ['type', 'name_or_index', 'to_node'],
        edge_types: [['property', 'weak'], 'string_or_number', 'node'],
        node_count: 3,
        edge_count: 2,
      },
      node_count: 3,
      edge_count: 2,
    },
    nodes: [
      0, 0, 1, 0, 1, 0, 0,
      1, 1, 2, 16, 1, 0, 0,
      1, 2, 3, 1024, 0, 0, 0,
    ],
    edges: [0, 1, 7, 0, 2, 14],
    strings: ['(GC roots)', 'TimerClosure', 'DetachedWindow'],
  };
}

test('heap snapshot dominator tree extracts the top retainer chain and retained size', async (t) => {
  const { root } = await workspace(t);
  const snapshot = join(root, 'tiny.heapsnapshot');
  await writeFile(snapshot, JSON.stringify(syntheticSnapshot()));
  const summary = await analyzeHeapSnapshot(snapshot, { limit: 5 });
  assert.equal(summary.nodeCount, 3);
  assert.equal(summary.edgeCount, 2);
  assert.equal(summary.totalSelfBytes, 1040);
  assert.equal(summary.topRetainers.length, 1);
  const top = summary.topRetainers[0];
  assert.equal(top.name, 'TimerClosure');
  assert.equal(top.retainedBytes, 1040);
  assert.equal(top.objectCount, 2);
  assert.deepEqual(top.chain, ['(GC roots)', 'TimerClosure']);
});

test('default re map skips --lean and leaves no lean artifacts', async (t) => {
  const { projectDir, root } = await workspace(t);
  const tree = join(root, 'tree');
  await mkdir(tree, { recursive: true });
  await writeFile(join(tree, 'main.js'), [
    "const fs = require('fs');",
    "fs.readFileSync('/etc/passwd');",
    "setInterval(() => {}, 50);",
  ].join('\n'));
  const { workspace: ws, manifest } = await createReMap(projectDir, tree);
  assert.equal(status(manifest, 'lean-scan'), 'NOT_CHECKED');
  assert.equal(manifest.lean_scanner_version, undefined);
  assert.ok(!existsSync(join(ws.dir, 'map', 'lean.jsonl')));
  assert.ok(!existsSync(join(ws.dir, 'map', 'lean-cards.json')));
  const digest = await readFile(join(ws.dir, 'map', 'map.md'), 'utf8');
  assert.ok(!digest.includes('## Lean Root Causes'));
});

test('snapshot option emits measured heap retainer card and lean-heap coverage', async (t) => {
  const { root, projectDir } = await workspace(t);
  const tree = join(root, 'tree');
  await mkdir(tree, { recursive: true });
  await writeFile(join(tree, 'main.js'), "console.log('ok');\n");
  const snapshot = join(root, 'tiny.heapsnapshot');
  await writeFile(snapshot, JSON.stringify(syntheticSnapshot()));
  const { workspace: ws, manifest } = await createReMap(projectDir, tree, undefined, { lean: true, snapshot });
  assert.equal(status(manifest, 'lean-heap'), 'FOUND');
  const cards = JSON.parse(await readFile(join(ws.dir, 'map', 'lean-cards.json'), 'utf8'));
  const heapCard = cards.find((card) => card.layer === 3);
  assert.ok(heapCard);
  assert.equal(heapCard.proof_tier, 'MEASURED');
  assert.ok(heapCard.impact.includes('1.0 KB'));
  assert.match(heapCard.cause, /\(GC roots\) → TimerClosure/);
  assert.ok(heapCard.verify_cmd.includes('--snapshot='));
  const digest = await readFile(join(ws.dir, 'map', 'map.md'), 'utf8');
  assert.ok(digest.includes('## Lean Root Causes'));
  assert.match(digest, /kept alive by TimerClosure/);
});
