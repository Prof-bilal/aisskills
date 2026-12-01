// Side by side: node benchmarks/skill-levels/compare.mjs label=run:arm ...
import { readFile } from 'node:fs/promises';

const sets = [];
for (const spec of process.argv.slice(2)) {
  const [label, rest] = spec.split('=');
  const [run, arm] = rest.split(':');
  const text = await readFile(new URL(`../results/${run}/runs.jsonl`, import.meta.url), 'utf8');
  sets.push([label, text.split('\n').filter(Boolean).map(JSON.parse).filter((r) => r.arm === arm)]);
}
const mean = (list, f) => list.reduce((s, x) => s + f(x), 0) / list.length;
const score = (list) => [
  mean(list, (r) => r.checks.filter((c) => c.pass).length / r.checks.length) * 100,
  mean(list, (r) => r.costUsd),
  mean(list, (r) => r.ms / 1000),
];
// Only tasks every set ran, so the means compare like with like.
const tasks = [...new Set(sets.at(-1)[1].map((r) => r.task))].filter((t) => sets.every(([, runs]) => runs.some((r) => r.task === t)));
const show = ([pass, cost, seconds]) => `${pass.toFixed(0)}% $${cost.toFixed(4)} ${seconds.toFixed(0)}s`;
console.log(`| Task | ${sets.map((s) => s[0]).join(' | ')} |`);
console.log(`|${' --- |'.repeat(sets.length + 1)}`);
for (const t of tasks) console.log(`| ${t} | ${sets.map(([, runs]) => show(score(runs.filter((r) => r.task === t)))).join(' | ')} |`);
// Each task weighs the same, whatever its repeat count.
console.log(`| **mean of ${tasks.length}** | ${sets.map(([, runs]) => show([0, 1, 2].map((i) => mean(tasks, (t) => score(runs.filter((r) => r.task === t))[i])))).join(' | ')} |`);
