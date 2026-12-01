// node benchmarks/skill-levels/report.mjs [run-name]  →  results/<run>/REPORT.md
import { readFile, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TASKS } from './tasks.mjs';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'results', process.argv[2] ?? 'skill-levels');
const runs = (await readFile(join(dir, 'runs.jsonl'), 'utf8')).split('\n').filter(Boolean).map(JSON.parse);
const guidance = JSON.parse(await readFile(join(dir, 'guidance.json'), 'utf8'));
const mean = (list) => list.reduce((s, v) => s + v, 0) / list.length;
const ARMS = ['bare', 'old', 'new'].filter((arm) => runs.some((r) => r.arm === arm));
// A fixture that failed to load reports one failed check; score it against the task's real check count.
const counts = Object.fromEntries(TASKS.map((t) => [t.id, Math.max(0, ...runs.filter((r) => r.task === t.id).map((r) => r.checks.length))]));
const cell = (task, arm) => {
  const same = arm !== 'bare' && !guidance[task][arm].text;
  const list = runs.filter((r) => r.task === task && r.arm === (same ? 'bare' : arm));
  return { same, n: list.length, pass: mean(list.map((r) => r.checks.filter((c) => c.pass).length / counts[task])), cost: mean(list.map((r) => r.costUsd ?? 0)),
    tokens: mean(list.map((r) => r.inputTokens + r.outputTokens)), seconds: mean(list.map((r) => (r.ms ?? 0) / 1000)), skillTokens: Math.ceil((guidance[task][arm].text?.length ?? 0) / 4) };
};
const pct = (v) => `${Math.round(v * 100)}%`;
const delta = (v, base) => `${v >= base ? '+' : ''}${Math.round((v / base - 1) * 100)}%`;
const row = (c) => `| ${c.join(' | ')} |`;
const md = ['# Skill levels benchmark', '', `${runs.length} runs, claude-haiku-5-5, low effort. "old" is the previous routing and delivery; an arm that loads nothing reuses the bare runs.`, '',
  row(['Task', 'Size', 'New level', 'Checks bare', 'old', 'new', 'Skill tok old', 'new', 'Cost bare', 'old', 'new']), row(Array(11).fill('---'))];
const all = TASKS.filter((t) => counts[t.id] > 0).map((t) => ({ t, bare: cell(t.id, 'bare'), old: cell(t.id, 'old'), new: cell(t.id, 'new') }));
for (const { t, bare, old, new: now } of all) md.push(row([t.id, t.size, guidance[t.id].new.level, pct(bare.pass), ARMS.includes('old') ? pct(old.pass) : '-', pct(now.pass), old.skillTokens, now.skillTokens, `$${bare.cost.toFixed(4)}`, ARMS.includes('old') ? delta(old.cost, bare.cost) : '-', now.same ? 'same input' : delta(now.cost, bare.cost)]));
md.push('', '## By size (mean per task)', '', row(['Size', 'Arm', 'Checks', 'Cost vs bare', 'Total tokens vs bare', 'Time vs bare']), row(Array(6).fill('---')));
for (const size of ['small', 'normal', 'risky', 'holdout', 'all']) {
  const set = all.filter((a) => size === 'all' || a.t.size === size);
  if (set.length) for (const arm of ARMS) md.push(row([size, arm, pct(mean(set.map((a) => a[arm].pass))), ...['cost', 'tokens', 'seconds'].map((k) => delta(mean(set.map((a) => a[arm][k])), mean(set.map((a) => a.bare[k]))))]));
}
md.push('', '## Failed checks (count of runs)', '');
const fails = {};
for (const r of runs) for (const c of r.checks) if (!c.pass) { const k = `${r.task} | ${c.name}`; (fails[k] ??= { bare: 0, old: 0, new: 0 })[r.arm]++; }
md.push(row(['Task', 'Check', 'bare', 'old', 'new']), row(Array(5).fill('---')), ...Object.entries(fails).sort().map(([k, v]) => row([...k.split(' | '), v.bare, v.old, v.new])));
const broken = runs.filter((r) => !r.ok);
md.push('', `Runs that did not finish normally: ${broken.length}.`);
await writeFile(join(dir, 'REPORT.md'), md.join('\n') + '\n');
console.log(md.join('\n'));
