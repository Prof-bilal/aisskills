import { createReMap } from '../packages/core/dist/index.js';
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = join(repo, 'benchmarks', 'fixtures');
const sourceRoot = join(repo, 'packages', 'core', 'src');
const runs = [
  { id: 'source-tree', sample: join(sourceRoot, 're.ts'), extracted: sourceRoot },
  { id: 'electron-asar', sample: join(fixtures, 'app.asar') },
  { id: 'android-apk', sample: join(fixtures, 'sample.apk') },
  { id: 'firmware-image', sample: join(fixtures, 'firmware.bin') },
  { id: 'dotnet-assembly', sample: join(fixtures, 'dotnet-sample.dll') },
  { id: 'native-elf', sample: join(fixtures, 'triage-sample.bin') }
];

async function treeBytes(root) {
  const entries = await readdir(root, { withFileTypes: true });
  let total = 0;
  for (const entry of entries) {
    if (entry.isSymbolicLink() || ['node_modules', '.git', '.ai'].includes(entry.name)) continue;
    const path = join(root, entry.name);
    total += entry.isDirectory() ? await treeBytes(path) : (await stat(path)).size;
  }
  return total;
}

async function artifactBytes(mapDir) {
  let total = 0;
  for (const name of await readdir(mapDir)) if (name.endsWith('.jsonl')) total += (await stat(join(mapDir, name))).size;
  return total;
}

const tempRoot = await mkdtemp(join(tmpdir(), 'aiskills-re-map-bench-'));
try {
  const results = [];
  for (const run of runs) {
    const project = join(tempRoot, run.id);
    const inputBytes = run.extracted ? await treeBytes(run.extracted) : (await stat(run.sample)).size;
    const firstStart = performance.now();
    const first = await createReMap(project, run.sample, run.extracted);
    const firstElapsed = performance.now() - firstStart;
    const cacheStart = performance.now();
    const cached = await createReMap(project, first.workspace.dir, run.extracted);
    const cachedElapsed = performance.now() - cacheStart;
    const digestPath = join(first.workspace.dir, 'map', 'map.md');
    const digestBytes = (await stat(digestPath)).size;
    const jsonlBytes = await artifactBytes(dirname(digestPath));
    const manifestRead = JSON.parse(await readFile(join(first.workspace.dir, 'map', 'coverage.json'), 'utf8'));
    results.push({
      target: run.id,
      input_bytes: inputBytes,
      files: first.manifest.files_scanned,
      format_hints: first.manifest.formats,
      suggested_skills: first.manifest.suggested_skills,
      first_map_ms: Number(firstElapsed.toFixed(2)),
      cache_map_ms: Number(cachedElapsed.toFixed(2)),
      cache_hit: cached.manifest.cache_hit === true,
      files_reused_on_hit: cached.manifest.reused_files,
      files_reanalyzed_on_hit: cached.manifest.reanalyzed_files,
      digest_bytes: digestBytes,
      full_index_bytes: jsonlBytes,
      coverage: Object.fromEntries(manifestRead.checks.map((check) => [check.id, check.status]))
    });
  }
  console.log(JSON.stringify({ schema_version: 1, measurement: 'local deterministic map generation only; no agent/model token savings inferred', results }, null, 2));
} finally {
  await rm(tempRoot, { recursive: true, force: true });
}
