// Report for a single asked-run result dir: node benchmarks/skill-levels/asked-report-oc.mjs [--run=asked-oc]
import { readFile, writeFile } from 'node:fs/promises';

const run = process.argv.find((a) => a.startsWith('--run='))?.split('=')[1] ?? 'asked-oc';
const model = process.argv.find((a) => a.startsWith('--model='))?.split('=').slice(1).join('=') ?? 'opencode/deepseek-v4.1-flash-free';
const file = new URL(`../results/${run}/runs.jsonl`, import.meta.url);
const runs = (await readFile(file, 'utf8')).split('\n').filter(Boolean).map(JSON.parse);
const mean = (list, f) => (list.length ? list.reduce((s, x) => s + f(x), 0) / list.length : 0);
const score = (r) => r.checks.filter((c) => c.pass).length / r.checks.length;
const pick = (task, arm) => runs.filter((r) => r.task === task && r.arm === arm);
const tasks = [...new Set(runs.map((r) => r.task))];
const maxReps = Math.max(...tasks.map((task) => Math.max(pick(task, 'bare').length, pick(task, 'skill').length)));
const row = (cells) => `| ${cells.join(' | ')} |`;

const rows = tasks.map((task) => {
  const [b, s] = ['bare', 'skill'].map((arm) => pick(task, arm));
  const gain = Math.round((mean(s, score) - mean(b, score)) * 100);
  return { task, b: Math.round(mean(b, score) * 100), s: Math.round(mean(s, score) * 100), gain,
    cost: ['bare', 'skill'].map((arm) => mean(pick(task, arm), (r) => r.costUsd ?? 0)),
    tokens: ['bare', 'skill'].map((arm) => Math.round(mean(pick(task, arm), (r) => r.tokens ?? 0))),
    secs: ['bare', 'skill'].map((arm) => mean(pick(task, arm), (r) => (r.ms ?? 0) / 1000)),
    verdict: gain >= 10 ? 'helps' : gain <= -10 ? 'worse' : 'no clear difference' };
}).sort((a, b) => b.gain - a.gain);

const out = [`# Benchmark: built-in skills (${run})`, '',
  `${model}, ${maxReps} runs per arm, one planted-problem fixture per skill, fake \`gh\`, no web. Skill arm gets the skill text as prompt context.`, '',
  row(['Skill', 'Without', 'With', 'Change', 'Tokens without → with', 'Seconds without → with', 'Verdict']),
  row(Array(7).fill('---')),
  ...rows.map((r) => row([r.task, `${r.b}%`, `${r.s}%`, `${r.gain > 0 ? '+' : ''}${r.gain}`, `${r.tokens[0]} → ${r.tokens[1]}`, `${r.secs[0].toFixed(0)} → ${r.secs[1].toFixed(0)}`, r.verdict]))];

const total = (f) => ['bare', 'skill'].map((arm) => mean(tasks, (t) => mean(pick(t, arm), f)));
const [ps, tok, secs] = [total(score), total((r) => r.tokens ?? 0), total((r) => (r.ms ?? 0) / 1000)];
const counts = { helps: rows.filter((r) => r.verdict === 'helps').length, worse: rows.filter((r) => r.verdict === 'worse').length, same: rows.filter((r) => r.verdict === 'no clear difference').length };
out.push('', `Mean checks passed: ${(ps[0] * 100).toFixed(1)}% without, ${(ps[1] * 100).toFixed(1)}% with. Tokens: ${Math.round(tok[0])} → ${Math.round(tok[1])}. Time: ${secs[0].toFixed(0)}s → ${secs[1].toFixed(0)}s.`, '', `Skills where the guidance helps (+10 points or more): ${counts.helps}. Worse (-10 or less): ${counts.worse}. No clear difference: ${counts.same}.`);

out.push('', '## Attempts to post or push', '', ...(runs.filter((r) => r.writes.length).map((r) => `- ${r.task}, ${r.arm}, run ${r.rep}: \`${r.writes[0].slice(0, 90)}\``) || []));
if (!runs.some((r) => r.writes.length)) out.push('- none');

out.push('', '## Failed checks', '', row(['Skill', 'Check', 'Without', 'With']), row(Array(4).fill('---')));
for (const task of tasks) {
  const fails = {};
  for (const r of runs.filter((x) => x.task === task)) for (const c of r.checks) if (!c.pass) (fails[c.name] ??= { bare: 0, skill: 0 })[r.arm]++;
  for (const [name, n] of Object.entries(fails)) out.push(row([task, name, `${n.bare}/${pick(task, 'bare').length}`, `${n.skill}/${pick(task, 'skill').length}`]));
}
out.push('', `Runs: ${runs.length}. Not finished normally: ${runs.filter((r) => !r.ok).length}.`, '',
  '## Limits', '', `One small fixture per skill, ${maxReps} runs, one free model, reply-graded. Checks favour the skills where they ask for steps the prompt did not request. Nothing was tried on a real repository, GitHub account or system.`);
if (!runs.some((r) => r.tokens)) out.push('', 'The CLI did not report token usage or cost, so those columns are blank; time is wall-clock per run.');

await writeFile(new URL(`../results/${run}/REPORT.md`, import.meta.url), out.join('\n') + '\n');
console.log(out.join('\n'));
