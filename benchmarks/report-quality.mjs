#!/usr/bin/env node
// Builds results/<run>/REPORT-quality.md from results/<run>/runs.jsonl.
// Usage: node benchmarks/report-quality.mjs --run=ID
import { readFile, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { median, mean, bootstrapMeanCI, spearman, winTieLoss } from './stats.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(process.argv.slice(2).map(a => { const [k, v = 'true'] = a.replace(/^--/, '').split('='); return [k, v]; }));
const RUN = args.run;
if (!RUN) throw new Error('--run=ID is required');
const dir = join(here, 'results', RUN);
const rows = (await readFile(join(dir, 'runs.jsonl'), 'utf8')).split('\n').filter(Boolean).map(l => JSON.parse(l));
const ARMS = ['bare', 'gateway', 'native'];
const pct = v => (v === null || v === undefined ? 'n/a' : `${(v * 100).toFixed(1)}%`);
const f2 = v => (v === null || v === undefined ? 'n/a' : v.toFixed(2));
const usd = v => (v === null || v === undefined ? 'n/a' : `$${v.toFixed(4)}`);
const int = v => (v === null || v === undefined ? 'n/a' : Math.round(v).toLocaleString('en-US'));
const totalInput = r => (r.inputTokens ?? 0) + (r.cacheReadTokens ?? 0) + (r.cacheCreateTokens ?? 0);
const ok = rs => rs.filter(r => !r.error && !r.timedOut);
const quality = r => (r.quality ?? null);

// Per-task aggregate per arm: mean over reps for quality, median for efficiency.
function perTask(arm) {
  const byTask = new Map();
  for (const r of rows.filter(x => x.arm === arm)) { if (!byTask.has(r.task)) byTask.set(r.task, []); byTask.get(r.task).push(r); }
  return byTask;
}
const taskMeta = new Map(rows.map(r => [r.task, { kind: r.kind, skill: r.skill }]));
const tasksOf = arm => perTask(arm);
const q = (arm, task) => { const rs = ok(tasksOf(arm).get(task) ?? []); return rs.length ? mean(rs.map(quality)) : null; };
const det = (arm, task) => { const rs = ok(tasksOf(arm).get(task) ?? []); return rs.length ? mean(rs.map(r => r.detScore)) : null; };

const allTasks = [...new Set(rows.map(r => r.task))].sort();
const lines = [];
const push = (...xs) => lines.push(...xs);

const nRuns = rows.length, nTasks = allTasks.length, reps = Math.max(...allTasks.map(t => new Set(rows.filter(r => r.task === t).map(r => r.rep)).size));
const model = rows[0]?.model, effort = rows[0]?.effort, judgeModel = rows.find(r => r.judgeModel)?.judgeModel;
push(`# Quality benchmark: ${nTasks} tasks, ${reps} repetitions, ${ARMS.length} arms (Claude Code, ${model}, ${effort} effort)`, '',
  `Run \`${RUN}\`: ${nRuns} runs. Judge: ${judgeModel} (blind to arm and skills). Headline quality = 0.5 × deterministic + 0.5 × judge, both on 0-1.`, '');

// Arm metrics table with CIs over tasks.
push('## Arm metrics', '', '| Metric | bare | gateway (built-ins via AI Skills) | native (same skills in .claude/skills) |', '|---|---|---|---|');
const armRows = (arm) => ok(rows.filter(r => r.arm === arm));
const metric = (label, fn) => push(`| ${label} | ${ARMS.map(a => fn(a)).join(' | ')} |`);
metric('Runs (errors excluded)', a => `${armRows(a).length} (${rows.filter(r => r.arm === a && (r.error || r.timedOut)).length} errors)`);
metric('Pass rate (all checks)', a => pct(mean(armRows(a).map(r => (r.detPass ? 1 : 0)))));
metric('Deterministic score', a => f2(mean(armRows(a).map(r => r.detScore))));
metric('Judge score (0-1)', a => f2(mean(armRows(a).map(r => r.judgeScore).filter(x => x !== null))));
const qCI = a => { const ci = bootstrapMeanCI(allTasks.map(t => q(a, t)).filter(x => x !== null), { seed: 11 }); return ci ? `${f2(ci.mean)} [${f2(ci.lo)}, ${f2(ci.hi)}]` : 'n/a'; };
metric('Quality, mean over tasks [95% CI]', a => qCI(a));
metric('Median cost per run', a => usd(median(armRows(a).map(r => r.costUsd))));
metric('Total cost', a => usd(armRows(a).reduce((s, r) => s + (r.costUsd ?? 0), 0)));
metric('Median total input tokens (input + cache)', a => int(median(armRows(a).map(totalInput))));
metric('Median cache read tokens', a => int(median(armRows(a).map(r => r.cacheReadTokens ?? 0))));
metric('Median output tokens', a => int(median(armRows(a).map(r => r.outputTokens ?? 0))));
metric('Median wall time', a => `${f2(median(armRows(a).map(r => r.wallMs ?? 0)) / 1000)} s`);
metric('Median turns', a => int(median(armRows(a).map(r => r.turns ?? 0))));
metric('Cost per pass', a => { const p = armRows(a).filter(r => r.detPass).length; return p ? usd(armRows(a).reduce((s, r) => s + (r.costUsd ?? 0), 0) / p) : 'n/a'; });
metric('Runs that used a skill (Skill tool or gateway)', a => pct(mean(armRows(a).map(r => (r.skillCalls?.length || r.aiskillsCalls > 0 ? 1 : 0)))));
metric('Error or timeout rate', a => pct(rows.filter(r => r.arm === a && (r.error || r.timedOut)).length / Math.max(1, rows.filter(r => r.arm === a).length)));
push('');

// Paired deltas vs bare, per task.
push('## Quality vs bare (paired per task)', '', '| Arm | Mean Δ quality [95% CI] | Median Δ | Win / tie / loss (tasks) |', '|---|---|---|---|');
for (const arm of ARMS.filter(a => a !== 'bare')) {
  const deltas = allTasks.map(t => { const x = q(arm, t), b = q('bare', t); return x === null || b === null ? null : x - b; }).filter(x => x !== null);
  const ci = bootstrapMeanCI(deltas, { seed: 23 });
  const wtl = winTieLoss(deltas);
  push(`| ${arm} | ${ci ? `${f2(ci.mean)} [${f2(ci.lo)}, ${f2(ci.hi)}]` : 'n/a'} | ${f2(median(deltas))} | ${wtl.win} / ${wtl.tie} / ${wtl.loss} |`);
}
push('', 'A CI that spans 0 means no detectable difference.', '');

// Per-category results.
const groups = [['Skill tasks (15 default skills)', t => taskMeta.get(t).kind === 'skill'], ['CORE skill tasks', t => taskMeta.get(t).kind === 'core'], ['Controls (no skill should change these)', t => taskMeta.get(t).kind === 'control'], ['Traps (skill should not inflate or follow injected text)', t => taskMeta.get(t).kind === 'trap']];
push('## Results by category (mean quality)', '', '| Category | bare | gateway | native | gateway Δ | native Δ |', '|---|---|---|---|---|---|');
for (const [label, pred] of groups) {
  const ts = allTasks.filter(pred);
  const mq = a => mean(ts.map(t => q(a, t)).filter(x => x !== null));
  const dg = mean(ts.map(t => (q('gateway', t) ?? NaN) - (q('bare', t) ?? NaN)).filter(Number.isFinite));
  const dn = mean(ts.map(t => (q('native', t) ?? NaN) - (q('bare', t) ?? NaN)).filter(Number.isFinite));
  push(`| ${label} (${ts.length}) | ${f2(mq('bare'))} | ${f2(mq('gateway'))} | ${f2(mq('native'))} | ${f2(dg)} | ${f2(dn)} |`);
}
push('');

// Per-skill table for the 15 default skills (+ core).
const skillTasks = allTasks.filter(t => taskMeta.get(t).kind === 'skill');
push('## Per skill (quality, mean over 3 tasks)', '', '| Skill | bare | gateway | native | gateway routed (runs) |', '|---|---|---|---|---|');
const skills = [...new Set(skillTasks.map(t => taskMeta.get(t).skill))].sort();
for (const s of skills) {
  const ts = skillTasks.filter(t => taskMeta.get(t).skill === s);
  const mq = a => f2(mean(ts.map(t => q(a, t)).filter(x => x !== null)));
  const gw = rows.filter(r => r.arm === 'gateway' && ts.includes(r.task));
  const routed = gw.filter(r => (r.routedSkills ?? []).includes(s)).length;
  push(`| ${s} | ${mq('bare')} | ${mq('gateway')} | ${mq('native')} | ${routed}/${gw.length} |`);
}
push('');

// Judge calibration: judge vs deterministic on the same runs, and length bias.
const pairs = rows.filter(r => r.judgeScore !== null && !r.error).map(r => ({ j: r.judgeScore, d: r.detScore, len: r.outputChars }));
push('## Judge calibration', '', `Spearman(judge, deterministic) over ${pairs.length} runs: **${f2(spearman(pairs.map(p => p.j), pairs.map(p => p.d)))}**. Spearman(judge, answer length): **${f2(spearman(pairs.map(p => p.j), pairs.map(p => p.len)))}**.`,
  'If the first value is below 0.6 the rubric needs fixing before the judge scores can be trusted. A high second value means the judge rewards length.', '');

// Reliability.
const errs = rows.filter(r => r.error || r.judgeError);
push('## Reliability', '', `${errs.length} runs had an agent error, timeout or judge error (of ${nRuns}). Errored runs are excluded from the means above.`,
  ...errs.slice(0, 10).map(r => `- ${r.task} ${r.arm} rep${r.rep}: ${(r.error ?? r.judgeError ?? '').slice(0, 160)}`), '');

push('## How to read this', '',
  '- Quality is the headline. Cost and tokens are shown per arm, not as a trade-off against quality on their own; use "Cost per pass" for that.',
  '- Gateway runs add MCP round trips (extra turns); compare its cache-read tokens with native before reading cost differences.',
  '- Controls and traps should show a Δ near 0; a large negative Δ there is a regression, a positive one is not evidence of skill value.',
  '- Tasks are answer-based (the agent replies in chat). They test guidance quality, not repository editing.', '',
  '## Limits', '',
  `- ${nTasks} tasks, ${reps} repetitions per task and arm. Differences of a few points are within noise; read the CI.`,
  '- Deterministic checks are written from planted ground truth, and the judge is a single model. Both can miss good answers.',
  '- Only Claude Code with claude-haiku-5-5 at medium effort is measured. Other models and efforts are not covered.',
  '- The judge model and the agent model are from the same vendor family.', '');

const out = join(dir, 'REPORT-quality.md');
await writeFile(out, lines.join('\n') + '\n');
console.log(lines.join('\n'));
console.log(`\nWritten: ${out}`);
