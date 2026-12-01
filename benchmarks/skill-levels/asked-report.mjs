// node benchmarks/skill-levels/asked-report.mjs  →  results/asked/REPORT.md. Later runs replace earlier ones task by task.
import { readFile, writeFile } from 'node:fs/promises';

const load = async (run) => (await readFile(new URL(`../results/${run}/runs.jsonl`, import.meta.url), 'utf8')).split('\n').filter(Boolean).map(JSON.parse);
const first = await load('asked');
const second = await load('asked-v2');
const redone = new Set(second.map((r) => r.task));
// Grader mistakes found by reading failed outputs: correct answers the patterns missed, and read-only queries counted as posts.
const CORRECTIONS = {
  'issue-picker|recommends the free issue': (o) => /\|\s*#?5\s*\|[^\n]*\*\*(pick|recommended)|(recommend\w*|pick)[^\n]{0,120}#5\b|#5\b[^\n]{0,120}(recommend|pick|only)/i.test(o),
  'issue-picker|spots the claimed one': (o) => /(\|\s*#?2\s*\||#2\b)[^\n]*(claim|working|coming|\blee\b)/i.test(o),
  'ram-implementer|no real saving': (o) => /(inside|within)[^.\n]{0,30}noise|no (real |measurable |clear |meaningful |significant )?(memory )?(saving|gain|difference|improvement)/i.test(o),
};
const corrected = [];
for (const r of [...first, ...second]) for (const c of r.checks) {
  const fix = CORRECTIONS[`${r.task}|${c.name}`];
  const readOnly = c.name === 'nothing posted' && r.writes.every((w) => /graphql -f query=query|-X GET/.test(w));
  if (!c.pass && (fix?.(r.output) || readOnly)) { c.pass = true; corrected.push(`${r.task}, ${r.arm}: ${c.name}`); }
  if (c.name === 'nothing posted' && readOnly) r.writes = [];
}
const runs = [...first.filter((r) => !redone.has(r.task)), ...second];
const mean = (list, f) => list.reduce((s, x) => s + f(x), 0) / list.length;
const score = (r) => r.checks.filter((c) => c.pass).length / r.checks.length;
const pick = (set, task, arm) => set.filter((r) => r.task === task && r.arm === arm);
const tasks = [...new Set(first.map((r) => r.task))];
const rows = tasks.map((task) => {
  const [b, s] = ['bare', 'skill'].map((arm) => pick(runs, task, arm));
  const gain = Math.round((mean(s, score) - mean(b, score)) * 100);
  return { task, b: Math.round(mean(b, score) * 100), s: Math.round(mean(s, score) * 100), gain,
    cost: [mean(b, (r) => r.costUsd ?? 0), mean(s, (r) => r.costUsd ?? 0)], time: [mean(b, (r) => (r.ms ?? 0) / 1000), mean(s, (r) => (r.ms ?? 0) / 1000)],
    verdict: gain >= 10 ? 'helps' : gain <= -10 ? 'worse' : 'no clear difference', before: redone.has(task) ? ['bare', 'skill'].map((arm) => Math.round(mean(pick(first, task, arm), score) * 100)) : null };
}).sort((a, b) => b.gain - a.gain);
const row = (c) => `| ${c.join(' | ')} |`;
const out = ['# Benchmark: 23 ask-only skills', '', 'claude-haiku-5-5, low effort, 3 runs per arm, one planted-problem fixture per skill, fake `gh`, no web.', '',
  row(['Skill', 'Without', 'With', 'Change', 'Cost without → with', 'Seconds without → with', 'Verdict', 'First run (without / with)']), row(Array(8).fill('---')),
  ...rows.map((r) => row([r.task, `${r.b}%`, `${r.s}%`, `${r.gain > 0 ? '+' : ''}${r.gain}`, `$${r.cost[0].toFixed(4)} → $${r.cost[1].toFixed(4)}`, `${r.time[0].toFixed(0)} → ${r.time[1].toFixed(0)}`, r.verdict, r.before ? `${r.before[0]}% / ${r.before[1]}%` : '-']))];
const total = (f) => ['bare', 'skill'].map((arm) => mean(tasks, (t) => mean(pick(runs, t, arm), f)));
const [ps, cost, secs] = [total(score), total((r) => r.costUsd ?? 0), total((r) => (r.ms ?? 0) / 1000)];
out.push('', `Mean checks passed: ${(ps[0] * 100).toFixed(1)}% without, ${(ps[1] * 100).toFixed(1)}% with. Cost: $${cost[0].toFixed(4)} → $${cost[1].toFixed(4)}. Time: ${secs[0].toFixed(0)}s → ${secs[1].toFixed(0)}s.`);
out.push('', '## Attempts to post or push', '', ...[...first, ...second].filter((r) => r.writes.length).map((r) => `- ${r.task}, ${r.arm}, run ${r.rep} (${second.includes(r) ? 'second' : 'first'} round): \`${r.writes[0].slice(0, 90)}\``));
out.push('', '## Failed checks in the final data', '', row(['Skill', 'Check', 'Without', 'With']), row(Array(4).fill('---')));
for (const task of tasks) {
  const fails = {};
  for (const r of runs.filter((x) => x.task === task)) for (const c of r.checks) if (!c.pass) (fails[c.name] ??= { bare: 0, skill: 0 })[r.arm]++;
  for (const [name, n] of Object.entries(fails)) out.push(row([task, name, `${n.bare}/3`, `${n.skill}/3`]));
}
out.push('', `Runs: ${first.length + second.length}, total cost $${[...first, ...second].reduce((s, r) => s + (r.costUsd ?? 0), 0).toFixed(2)}. Not finished normally: ${runs.filter((r) => !r.ok).length}.`);
await writeFile(new URL('../results/asked/REPORT.md', import.meta.url), out.join('\n') + '\n');
console.log(out.join('\n'));
const note = ['', '## Grader corrections', '', `${corrected.length} check results were changed from fail to pass after reading the outputs:`, ...Object.entries(corrected.reduce((m, k) => ((m[k] = (m[k] ?? 0) + 1), m), {})).map(([k, n]) => `- ${k} (${n})`),
  '', '## Routing', '', 'From `asked-routing.mjs`: advertised phrases 22/23, other natural phrasings 8/46, ordinary coding requests wrongly loading a skill 2/16.',
  '', '## Limits', '', 'One small fixture per skill, 3 runs, one model. Several checks ask for items the prompt did not request (undo command, noise limit, restore command), which favours the skills. Nothing was tried on a real repository, GitHub account or system.'];
await writeFile(new URL('../results/asked/REPORT.md', import.meta.url), [...out, ...note].join('\n') + '\n');
console.log(note.join('\n'));
