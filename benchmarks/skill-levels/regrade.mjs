// Re-grade saved fixtures after a check changes; no model calls. Needs the run's temp folders.
import { readFile, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url)); const [run, task] = process.argv.slice(2);
const file = join(here, '..', 'results', run, 'runs.jsonl');
const lines = (await readFile(file, 'utf8')).split('\n').filter(Boolean).map((text) => {
  const r = JSON.parse(text); if (r.task !== task) return text;
  const out = execFileSync(process.execPath, [join(here, 'run.mjs'), '--grade', task, r.dir], { cwd: r.dir, timeout: 60000, encoding: 'utf8' });
  return JSON.stringify({ ...r, checks: JSON.parse(out.split('\n').find((l) => l.startsWith('GRADE ')).slice(6)) });
});
await writeFile(file, lines.join('\n') + '\n');
