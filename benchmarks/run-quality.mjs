#!/usr/bin/env node
// End-to-end quality benchmark for the built-in skills.
// 60 tasks x arms (bare, gateway, native) x reps. Agents:
//   --agent=claude  Claude Code, claude-haiku-5-5, medium effort (default)
//   --agent=command Command Code, deepseek/deepseek-v4.1-flash, low effort (Command Code only supports off/low/high/max)
// Every run is graded deterministically and by a blind judge (claude-sonnet-5-5). One row per run goes to results/<run>/runs.jsonl.
// Usage: node benchmarks/run-quality.mjs --run=ID [--agent=claude|command] [--arms=bare,gateway,native] [--reps=3] [--tasks=a,b] [--concurrency=3] [--budget-usd=40] [--dry-run]
import { mkdtemp, mkdir, writeFile, rm, appendFile, readFile, copyFile, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir, homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { TASKS } from './quality/tasks.mjs';
import { grade } from './quality/grade.mjs';
import { judge, JUDGE_MODEL } from './quality/judge.mjs';
import { exportBuiltins } from './setup/export-builtins.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const cli = join(here, '..', 'packages', 'cli', 'dist', 'index.js');
const args = Object.fromEntries(process.argv.slice(2).map(a => { const [k, v = 'true'] = a.replace(/^--/, '').split('='); return [k, v]; }));
const AGENT = args.agent ?? 'claude';
const AGENTS = {
  claude: { label: 'claude-code', model: 'claude-haiku-5-5', effort: 'medium', bin: 'claude' },
  command: { label: 'command-code', model: 'deepseek/deepseek-v4.1-flash', effort: 'low', bin: 'cmd' },
};
if (!AGENTS[AGENT]) throw new Error(`unknown --agent ${AGENT}`);
const { label: AGENT_LABEL, model: MODEL, effort: EFFORT } = AGENTS[AGENT];
const ARMS = (args.arms ?? 'bare,gateway,native').split(',');
const REPS = Number(args.reps ?? 3);
const RUN = args.run ?? `quality-${new Date().toISOString().slice(0, 10)}`;
const CONC = Number(args.concurrency ?? 3);
const BUDGET = Number(args['budget-usd'] ?? 40);
const DRY = args['dry-run'] === 'true';
const only = args.tasks ? args.tasks.split(',') : null;
const runDir = join(here, 'results', RUN);
const jsonl = join(runDir, 'runs.jsonl');

// DeepSeek v4.1 flash list prices, USD per 1M tokens (the higher peak figures). Estimates only: Command Code reports tokens, not dollars.
const DEEPSEEK_PRICE = { inputUncached: 0.30, cacheRead: 0.006, output: 1.20 };
const GATEWAY_INSTRUCTION = 'Approved skills for this project are available through the aiskills MCP tools. Call mcp__aiskills__use_skills once with the task text; it returns the matching skills. Then answer the task.';

// Deterministic per-(task,rep) order of arms, so arm order is randomised but reproducible.
function seeded(str) { let h = 2166136261; for (const ch of str) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0; return () => { h = Math.imul(h ^ (h >>> 15), 2246822507) >>> 0; return h / 4294967296; }; }
function armOrder(taskId, rep) { const r = seeded(`${taskId}:${rep}`); return [...ARMS].map(a => [r(), a]).sort((x, y) => x[0] - y[0]).map(x => x[1]); }

function spawnProc(cmd, argv, { cwd, env, timeoutMs }) {
  return new Promise(resolve => {
    const started = performance.now();
    const child = spawn(cmd, argv, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '', timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, timeoutMs);
    child.stdout.on('data', d => { stdout += d; });
    child.stderr.on('data', d => { stderr += d; });
    child.on('close', code => { clearTimeout(timer); resolve({ stdout, stderr, code, timedOut, wallMs: Math.round(performance.now() - started) }); });
  });
}

// use_skills returns JSON with "selected": [...]; pull the ids the gateway routed to.
function routedFrom(texts) {
  for (const t of texts) { const m = /"selected"\s*:\s*(\[[^\]]*\])/.exec(t); if (m) { try { return JSON.parse(m[1]); } catch { /* ignore malformed */ } } }
  return [];
}

// Claude Code: stream-json events. The final "result" event carries usage and the answer.
function parseClaude(stdout) {
  let result = null;
  const calls = [], resultTexts = [];
  for (const line of stdout.split('\n')) {
    if (!line.startsWith('{')) continue;
    const ev = JSON.parse(line);
    if (ev.type === 'assistant') for (const b of ev.message?.content ?? []) if (b.type === 'tool_use') calls.push({ name: b.name, input: b.input ?? {} });
    if (ev.type === 'user') for (const b of ev.message?.content ?? []) if (b.type === 'tool_result') resultTexts.push(typeof b.content === 'string' ? b.content : (b.content ?? []).map(x => x.text ?? '').join('\n'));
    if (ev.type === 'result') result = ev;
  }
  if (!result) throw new Error('no result event');
  const u = result.usage ?? {};
  return {
    isError: result.is_error === true,
    inputTokens: u.input_tokens ?? 0,
    outputTokens: u.output_tokens ?? 0,
    cacheReadTokens: u.cache_read_input_tokens ?? 0,
    cacheCreateTokens: u.cache_creation_input_tokens ?? 0,
    costUsd: result.total_cost_usd ?? null,
    costEstimateUsd: null,
    turns: result.num_turns ?? null,
    answer: result.result ?? '',
    toolNames: calls.map(c => c.name),
    deniedTools: [],
    skillCalls: calls.filter(c => c.name === 'Skill').map(c => c.input.skill),
    aiskillsCalls: calls.filter(c => c.name.startsWith('mcp__aiskills__')).length,
    routedSkills: routedFrom(resultTexts),
  };
}

// Command Code: NDJSON event stream. run_end is authoritative for usage and the final answer.
// Tool calls arrive as tool_queued (name + id), results as tool_completed, and refusals as tool_denied / tool_hook_blocked.
function parseCommand(stdout) {
  let end = null;
  const names = new Map(), toolNames = [], denied = [], routed = [];
  for (const line of stdout.split('\n')) {
    if (!line.startsWith('{')) continue;
    const obj = JSON.parse(line);
    const ev = obj.event ?? obj;
    if (ev.type === 'run_end') end = ev.result ?? ev;
    if (ev.type === 'tool_queued') { names.set(ev.toolCallId, ev.toolName); toolNames.push(ev.toolName); }
    if (ev.type === 'tool_denied' || ev.type === 'tool_hook_blocked') denied.push(ev.toolName);
    if (ev.type === 'tool_completed' && names.get(ev.toolCallId) === 'use_skills') {
      const text = (Array.isArray(ev.result) ? ev.result : []).map(b => b.text ?? '').join('\n');
      routed.push(text);
    }
  }
  if (!end) throw new Error('no run_end event');
  const u = end.usage ?? {};
  const inputTokens = u.inputTokens ?? 0, cacheReadTokens = u.cacheReadTokens ?? 0, outputTokens = u.outputTokens ?? 0;
  // Estimate assumes inputTokens includes cache reads; the pilot confirmed cacheReadTokens never exceeds inputTokens.
  const costEstimateUsd = (Math.max(0, inputTokens - cacheReadTokens) * DEEPSEEK_PRICE.inputUncached + cacheReadTokens * DEEPSEEK_PRICE.cacheRead + outputTokens * DEEPSEEK_PRICE.output) / 1e6;
  return {
    isError: end.stopReason === 'error',
    inputTokens, outputTokens, cacheReadTokens,
    cacheCreateTokens: u.cacheWriteTokens ?? 0,
    costUsd: null, costEstimateUsd,
    turns: end.turnCount ?? null,
    answer: end.finalText ?? '',
    toolNames: toolNames.filter(Boolean),
    deniedTools: denied.filter(Boolean),
    skillCalls: [],
    aiskillsCalls: toolNames.filter(n => n === 'use_skills' || n === 'load_skill' || n === 'call_capability').length,
    routedSkills: routedFrom(routed),
  };
}

// Per-arm sandbox setup: returns the environment and the agent-specific flags for that arm.
async function setupArm(arm, sandbox, repo) {
  const mcp = join(sandbox, 'mcp.json');
  if (AGENT === 'claude') {
    const env = { ...process.env };
    delete env.AI_SKILLS_BENCHMARK_NO_BUILTINS; // real built-ins are the point of this benchmark
    const noMcp = async () => { await writeFile(mcp, JSON.stringify({ mcpServers: {} })); };
    if (arm === 'bare') { await noMcp(); return { env, flags: ['--setting-sources', 'project', '--strict-mcp-config', '--mcp-config', mcp, '--disable-slash-commands'], tools: 'Read,Glob,Grep', prefix: '' }; }
    if (arm === 'native') {
      await exportBuiltins(join(repo, '.claude', 'skills'));
      await noMcp();
      // No --disable-slash-commands here: it also disables project skills, which is what this arm measures.
      return { env, flags: ['--setting-sources', 'project', '--strict-mcp-config', '--mcp-config', mcp], tools: 'Skill,Read,Glob,Grep', prefix: '' };
    }
    if (arm === 'gateway') {
      const home = join(sandbox, 'aiskills-home'); await mkdir(home, { recursive: true }); env.AI_SKILLS_HOME = home;
      await writeFile(mcp, JSON.stringify({ mcpServers: { aiskills: { command: process.execPath, args: [cli, 'mcp', '--allow-capability-execution'], env: { AI_SKILLS_HOME: home } } } }));
      return { env, flags: ['--setting-sources', '', '--strict-mcp-config', '--mcp-config', mcp, '--disable-slash-commands', '--append-system-prompt', GATEWAY_INSTRUCTION], tools: 'mcp__aiskills', prefix: '' };
    }
  }
  if (AGENT === 'command') {
    // Command Code reads its config from $HOME, so every run gets a temporary HOME holding only the login file.
    const home = join(sandbox, 'home');
    await mkdir(join(home, '.commandcode'), { recursive: true });
    await copyFile(join(homedir(), '.commandcode', 'auth.json'), join(home, '.commandcode', 'auth.json'));
    const env = { ...process.env, HOME: home, DO_NOT_TRACK: '1', COMMAND_CODE_TELEMETRY_SYNC: '0' };
    delete env.AI_SKILLS_BENCHMARK_NO_BUILTINS;
    if (arm === 'bare') return { env, flags: ['--no-skills'], prefix: '' };
    if (arm === 'native') {
      const skillsRoot = join(sandbox, 'skills');
      const count = await exportBuiltins(skillsRoot);
      if (count === 0) throw new Error('no skills exported');
      const ids = (await readdir(skillsRoot)).sort();
      // --no-skills skips discovery; --skill loads exactly the exported folders.
      return { env, flags: ['--no-skills', ...ids.flatMap(id => ['--skill', join(skillsRoot, id)])], prefix: '' };
    }
    if (arm === 'gateway') {
      const home2 = join(sandbox, 'aiskills-home'); await mkdir(home2, { recursive: true });
      const json = JSON.stringify({ type: 'stdio', command: process.execPath, args: [cli, 'mcp', '--allow-capability-execution'], env: { AI_SKILLS_HOME: home2, AI_SKILLS_WARDEN_BINARY: process.env.AI_SKILLS_WARDEN_BINARY ?? 'warden' } });
      const added = await spawnProc('cmd', ['mcp', 'add-json', '--scope', 'user', 'aiskills', json], { cwd: repo, env, timeoutMs: 60000 });
      if (added.code !== 0) throw new Error(`mcp add failed: ${added.stderr.slice(0, 200)}`);
      // Command Code has no system-prompt flag, so the same instruction goes before the task text.
      return { env, flags: ['--no-skills'], prefix: `${GATEWAY_INSTRUCTION}\n\n` };
    }
  }
  throw new Error(`unknown arm ${arm} for ${AGENT}`);
}

async function runOne(task, arm, rep) {
  const sandbox = await mkdtemp(join(tmpdir(), `bq-${AGENT}-${task.id}-${arm}-`));
  try {
    const repo = join(sandbox, 'repo');
    await mkdir(repo);
    await spawnProc('git', ['-C', repo, 'init', '-q'], { cwd: sandbox, env: process.env, timeoutMs: 20000 });
    await writeFile(join(repo, 'README.md'), '# scratch project\n');
    const { env, flags, tools, prefix } = await setupArm(arm, sandbox, repo);
    const prompt = prefix + task.prompt;
    let proc, parsed = null, error = null;
    if (AGENT === 'claude') {
      const argv = ['-p', prompt, '--model', MODEL, '--effort', EFFORT, '--output-format', 'stream-json', '--verbose', '--permission-mode', 'default', '--allowedTools', tools, '--disallowedTools', 'Bash,Edit,Write,MultiEdit,NotebookEdit', ...flags];
      proc = await spawnProc('claude', argv, { cwd: repo, env, timeoutMs: 300000 });
      try { parsed = parseClaude(proc.stdout); } catch (e) { error = `parse: ${String(e).slice(0, 200)} stderr: ${proc.stderr.slice(0, 200)}`; }
    } else {
      // plan mode is read-only, matching the answer-only tasks.
      const argv = ['-p', prompt, '-m', MODEL, '--effort', EFFORT, '--output-format', 'json', '--permission-mode', 'plan', '-t', '--no-session', '--skip-onboarding', '--no-auto-update', ...flags];
      proc = await spawnProc('cmd', argv, { cwd: repo, env, timeoutMs: 300000 });
      try { parsed = parseCommand(proc.stdout); } catch (e) { error = `parse: ${String(e).slice(0, 200)} stderr: ${proc.stderr.slice(0, 200)}`; }
    }
    await mkdir(join(runDir, 'raw'), { recursive: true });
    await writeFile(join(runDir, 'raw', `${task.id}-${arm}-${rep}.jsonl`), proc.stdout);
    if (proc.timedOut) error = 'timeout';
    if (!error && (proc.code !== 0 || /hit your .*limit/i.test(parsed?.answer ?? ''))) error = `agent failed (exit ${proc.code}): ${(parsed?.answer ?? proc.stderr).slice(0, 160)}`;
    const answer = parsed?.answer ?? '';
    const g = grade(task, answer);
    let judged = { scores: [], score: null, cached: false }, judgeError = null;
    if (!error) {
      try { judged = await judge({ taskId: task.id, prompt: task.prompt, answer, criteria: task.checks.map(c => c.d) }); }
      catch (e) { judgeError = String(e).slice(0, 300); error = `judge: ${judgeError}`; }
    }
    return {
      run: RUN, task: task.id, kind: task.kind, skill: task.skill, arm, rep, agent: AGENT_LABEL, model: MODEL, effort: EFFORT,
      exitCode: proc.code, wallMs: proc.wallMs, timedOut: proc.timedOut, error, judgeError,
      outputChars: answer.length,
      ...(parsed ?? {}), answer,
      checks: g.checks.map(c => ({ d: c.d, pass: c.pass })),
      detScore: g.det, detPass: g.detPass,
      judgeScore: judged.score, judgeScores: judged.scores, judgeCriteria: task.checks.map(c => c.d), judgeModel: JUDGE_MODEL, judgeCached: judged.cached,
      quality: judged.score === null ? null : 0.5 * g.det + 0.5 * judged.score,
      pass: g.detPass && !error,
    };
  } finally {
    await rm(sandbox, { recursive: true, force: true });
  }
}

const plan = [];
for (const task of TASKS) {
  if (only && !only.includes(task.id)) continue;
  for (let rep = 1; rep <= REPS; rep++) for (const arm of armOrder(task.id, rep)) plan.push({ task, arm, rep });
}
const done = new Set();
if (existsSync(jsonl)) for (const line of (await readFile(jsonl, 'utf8')).split('\n').filter(Boolean)) { const r = JSON.parse(line); if (!r.error && !r.judgeError) done.add(`${r.task}|${r.arm}|${r.rep}`); }
const todo = plan.filter(p => !done.has(`${p.task.id}|${p.arm}|${p.rep}`));
console.log(`Plan: ${plan.length} runs (${todo.length} to do, ${plan.length - todo.length} already clean in ${RUN}). Agent ${AGENT_LABEL}, model ${MODEL}, effort ${EFFORT}, judge ${JUDGE_MODEL}, arms ${ARMS.join(',')}, reps ${REPS}, budget $${BUDGET}.`);
if (DRY) process.exit(0);

await mkdir(runDir, { recursive: true });
let spent = 0, stopped = false, next = 0;
async function worker() {
  while (next < todo.length && !stopped) {
    const { task, arm, rep } = todo[next++];
    if (spent >= BUDGET) { stopped = true; console.log(`Budget $${BUDGET} reached after $${spent.toFixed(2)}; stopping. Resume with the same --run.`); break; }
    const row = await runOne(task, arm, rep);
    // Usage-limit hits are not results: stop and leave the run resumable instead of writing error rows.
    if (row.error && /hit your .*limit/i.test(row.error)) { stopped = true; console.log(`Usage limit reached (${row.error.slice(0, 120)}). Stopping; resume later with the same --run.`); break; }
    spent += row.costUsd ?? row.costEstimateUsd ?? 0;
    await appendFile(jsonl, JSON.stringify(row) + '\n');
    console.log(`${task.id} ${arm} rep${rep}: ${row.pass ? 'PASS' : 'FAIL'} det ${row.detScore.toFixed(2)} judge ${row.judgeScore === null ? 'n/a' : row.judgeScore.toFixed(2)} ${(row.wallMs / 1000).toFixed(1)}s${row.error ? ` ERROR ${row.error.slice(0, 80)}` : ''}`);
  }
}
await Promise.all(Array.from({ length: CONC }, worker));
console.log(`Spent $${spent.toFixed(2)}${AGENT === 'command' ? ' (estimated)' : ''}. Results: ${jsonl}`);
