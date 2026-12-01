// Compares three arms on planted-problem tasks: no skill, the old delivery (snapshot) and the current one.
// node benchmarks/skill-levels/run.mjs [--reps=3] [--parallel=4] [--tasks=a,b] [--run=name]
import { mkdtemp, mkdir, writeFile, readFile, appendFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { TASKS } from './tasks.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const self = fileURLToPath(import.meta.url);
const flag = (name, fallback) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? fallback;

// Child mode: grade one finished fixture. Separate process so agent code cannot hang the runner.
if (process.argv[2] === '--grade') {
  const task = TASKS.find((t) => t.id === process.argv[3]);
  const dir = process.argv[4];
  const out = [];
  try {
    const checks = await task.checks((f) => import(pathToFileURL(join(dir, f)).href), (f) => readFile(join(dir, f), 'utf8'));
    for (const [name, f] of Object.entries(checks)) {
      try { await f(); out.push({ name, pass: true }); } catch (e) { out.push({ name, pass: false, error: e.message.split('\n')[0].slice(0, 120) }); }
    }
  } catch (e) { out.push({ name: 'load', pass: false, error: e.message.slice(0, 160) }); }
  console.log('GRADE ' + JSON.stringify(out));
  process.exit(0);
}

const exec = (cmd, args, options) => new Promise((resolve) => { const c = execFile(cmd, args, { maxBuffer: 2e7, ...options }, (error, stdout, stderr) => resolve({ error, stdout, stderr })); c.stdin.end(); });
const reps = Number(flag('reps', 3));
const parallel = Number(flag('parallel', 4));
const only = flag('tasks');
const arms = flag('arms', 'bare,old,new').split(',');
const results = join(here, '..', 'results', flag('run', 'skill-levels'));
await mkdir(results, { recursive: true });

const home = await mkdtemp(join(tmpdir(), 'levels-'));
process.env.AI_SKILLS_HOME = join(home, 'state');
const core = await import('../../packages/core/dist/index.js');
const { buildSkillGuidance } = await import('../../packages/cli/dist/session.js');
const catalog = await core.openPackageCatalog();
const old = JSON.parse(await readFile(join(here, 'old-guidance.json'), 'utf8'));
const guidance = {};
for (const t of TASKS) {
  const plan = await core.planPackageActivation(catalog, home, t.prompt, { agent: 'claude' });
  // --level=card measures the short checklist on tasks that would normally get the full text.
  if (flag('level') && plan.level !== 'none') plan.level = flag('level');
  const built = await buildSkillGuidance(catalog, plan, t.prompt, 'claude');
  const text = built.guidance.length ? `Task-selected skill guidance (AI Skills):\n${built.guidance.join('\n\n')}` : '';
  // The old snapshot has no text for tasks written after it, so run those with --arms=bare,new.
  guidance[t.id] = { bare: { skills: [], text: '' }, old: old[t.id] ?? { skills: [], text: '' }, new: { level: plan.level, skills: plan.builtinSkills, text } };
}
catalog.close();
await writeFile(join(results, 'guidance.json'), JSON.stringify(guidance, null, 1) + '\n');

const jobs = [];
for (let rep = 1; rep <= reps; rep++) for (const t of TASKS) {
  if (only && !only.split(',').includes(t.id)) continue;
  // An arm that sends nothing is identical to bare, so it reuses the bare runs instead of adding noise.
  for (const arm of arms) if (arm === 'bare' || guidance[t.id][arm].text) jobs.push({ t, arm, rep });
}
let done = 0;
async function worker() {
  for (let job; (job = jobs.shift());) {
    const { t, arm, rep } = job;
    const dir = await mkdtemp(join(home, `${t.id}-${arm}-`));
    for (const [name, text] of Object.entries(t.files)) await writeFile(join(dir, name), text);
    const args = ['-p', t.prompt, '--model', 'claude-haiku-5-5', '--effort', 'low', '--safe-mode', '--output-format', 'json', '--max-budget-usd', '0.50',
      '--permission-mode', 'acceptEdits', '--allowedTools', 'Read,Glob,Grep,Edit,Write,Bash(node:*)'];
    if (guidance[t.id][arm].text) args.push('--append-system-prompt', guidance[t.id][arm].text);
    const out = await exec('claude', args, { cwd: dir, timeout: 420000 });
    let run;
    try { run = JSON.parse(out.stdout); } catch { run = { subtype: 'no-output', error: (out.stderr || out.error?.message || '').slice(0, 300) }; }
    const graded = await exec(process.execPath, [self, '--grade', t.id, dir], { cwd: dir, timeout: 60000 });
    const line = graded.stdout.split('\n').find((l) => l.startsWith('GRADE '));
    const checks = line ? JSON.parse(line.slice(6)) : [{ name: 'load', pass: false, error: 'grader timed out or crashed' }];
    const u = run.usage ?? {};
    await appendFile(join(results, 'runs.jsonl'), JSON.stringify({
      task: t.id, size: t.size, arm, rep, ok: run.subtype === 'success', checks,
      inputTokens: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0), outputTokens: u.output_tokens ?? 0,
      costUsd: run.total_cost_usd ?? null, ms: run.duration_ms ?? null, turns: run.num_turns ?? null, error: run.error, dir, reply: run.result,
    }) + '\n');
    console.log(`${++done} ${t.id} ${arm} #${rep} ${checks.filter((c) => c.pass).length}/${checks.length} $${run.total_cost_usd?.toFixed(4)}`);
  }
}
await Promise.all(Array.from({ length: parallel }, worker));
