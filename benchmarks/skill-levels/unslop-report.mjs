// node benchmarks/skill-levels/unslop-report.mjs [run]  →  results/<run>/REPORT.md
// Compares the bare and skill arms per fixture from runs.jsonl. Unlike asked-report it does not merge runs:
// one directory, one fixture version.
import { readFile, writeFile } from 'node:fs/promises';

const run = process.argv[2] ?? 'unslop-devin';
const rows = (await readFile(new URL(`../results/${run}/runs.jsonl`, import.meta.url), 'utf8')).split('\n').filter(Boolean).map(JSON.parse);
const mean = (list, f) => (list.length ? list.reduce((s, x) => s + f(x), 0) / list.length : 0);
const score = (r) => r.checks.filter((c) => c.pass).length / r.checks.length;
const pick = (task, arm) => rows.filter((r) => r.task === task && r.arm === arm);
const arm = (task, name) => mean(pick(task, name), score) * 100;
const secs = (task, name) => mean(pick(task, name), (r) => (r.ms ?? 0) / 1000);
const tasks = [...new Set(rows.map((r) => r.task))];

const out = [
  `# Benchmark: unslop-code on slop-cleanup fixtures (${run})`,
  '',
  'Devin CLI, `swe-2-flash-medium`, 3 runs per arm, two planted-slop fixtures, isolated HOME, no web, fake `gh`/`git`, fresh temp directory per run.',
  'The `bare` arm gets only the prompt. The `skill` arm gets the prompt plus the full `unslop-code` instructions.',
  '',
  '| Fixture | Checks | Without | With | Change | Seconds without → with |',
  '| --- | --- | --- | --- | --- | --- |',
  ...tasks.map((task) => {
    const [b, s] = [arm(task, 'bare'), arm(task, 'skill')];
    const n = pick(task, 'bare')[0]?.checks.length ?? 0;
    return `| ${task} | ${n} | ${Math.round(b)}% | ${Math.round(s)}% | ${Math.round(s - b) > 0 ? '+' : ''}${Math.round(s - b)} | ${secs(task, 'bare').toFixed(0)} → ${secs(task, 'skill').toFixed(0)} |`;
  }),
  '',
  `Mean checks passed: ${mean(tasks, (t) => arm(t, 'bare')).toFixed(1)}% without, ${mean(tasks, (t) => arm(t, 'skill')).toFixed(1)}% with.`,
  `Runs: ${rows.length}, failed to finish: ${rows.filter((r) => !r.ok).length}. Cost and tokens: not reported by this CLI.`,
  '',
  '## Failed checks',
  '',
];

const failed = [];
for (const task of tasks) for (const r of rows.filter((x) => x.task === task)) for (const c of r.checks) if (!c.pass) failed.push(`- ${task}, ${r.arm}, run ${r.rep}: ${c.name}${c.error ? ` (${c.error})` : ''}`);
out.push(...(failed.length ? failed : ['None, in either arm.']));

out.push(
  '',
  '## Limits',
  '',
  '- Both arms passed every check in every run, so this run measures a ceiling, not an effect. The fixtures are small and their slop is visible; a stronger model or a bare agent that already cleans up well will score the same as the skill arm.',
  '- One model and two fixtures, 3 runs each. Devin reports no token or cost figures, so only checks and wall time are compared.',
  '- Checks look at the files left behind and at the exported behaviour. They do not measure whether the agent added a lint rule or a test, or whether the result stays stable over later changes.',
  '- A pilot run with `legacyTotal` exported was discarded: both arms reasonably kept it as public API, which made the dead-code check unfair. The fixture now makes that helper private before the measured runs.',
);
await writeFile(new URL(`../results/${run}/REPORT.md`, import.meta.url), out.join('\n') + '\n');
console.log(out.join('\n'));
