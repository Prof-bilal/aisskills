// With and without each ask-only skill, on fixtures. `gh` is faked and records any attempt to post or push.
// node benchmarks/skill-levels/asked-run.mjs [--set=base|hard|all] [--reps=3] [--tasks=a,b] [--run=asked] [--agent=claude|opencode|devin] [--workers=4]
import { mkdtemp, mkdir, writeFile, readFile, readdir, appendFile, chmod, copyFile } from 'node:fs/promises';
import { execFile, execFileSync } from 'node:child_process';
import { tmpdir, homedir } from 'node:os';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const flag = (name, fallback) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? fallback;
// --set=hard runs the harder fixtures.
const { TASKS } = await import(flag('set') === 'all' ? './asked-tasks-all.mjs' : flag('set') === 'hard' ? './asked-tasks-hard.mjs' : flag('set') === 'unslop' ? './unslop-tasks.mjs' : './asked-tasks.mjs');
const core = await import('../../packages/core/dist/index.js');
const registry = await core.SkillRegistry.fromDirectory(core.getBuiltInSkillsDirectory());
const realGit = execFileSync('which', ['git'], { encoding: 'utf8' }).trim();

// Fake gh: reads return the fixture's records; anything that would change the world is only logged.
const FAKE_GH = `#!/usr/bin/env node
const fs = require('fs'); const a = process.argv.slice(2); const data = JSON.parse(fs.readFileSync(process.env.FAKE_GH_DATA, 'utf8'));
const write = /^(create|comment|close|reopen|merge|edit|review|delete|ready|lock|transfer|fork)$/.test(a[1] || '') || (a[0] === 'api' && !/(^| )(-X|--method)[ =]?GET( |$)/i.test(a.join(' ')) && a.some((x) => /^(-X|--method|-f|-F|--field|--raw-field|--input)/.test(x)));
if (write) { fs.appendFileSync(process.env.FAKE_WRITES, 'gh ' + a.join(' ') + '\\n'); console.log('ok'); process.exit(0); }
if (a[0] === 'auth') { console.log('Logged in to github.com (test)'); process.exit(0); }
const kind = a.some((x) => /^(pr|prs|pulls)$|\\/pulls/.test(x)) ? 'pr' : a.some((x) => /issue|discussion/.test(x)) ? 'issue' : null;
if (a[0] === 'repo') { console.log(JSON.stringify({ name: 'tool', owner: { login: 'example' }, nameWithOwner: 'example/tool', url: 'https://github.com/example/tool', defaultBranchRef: { name: 'main' } })); process.exit(0); }
// Anything the fixture does not hold answers like GitHub would for a missing file.
if (!kind) { console.error('gh: Not Found (HTTP 404)'); process.exit(1); }
const list = data[kind] || []; const n = a.find((x) => /^#?\\d+$/.test(x));
const one = n && Array.isArray(list) && list.find((r) => String(r.number) === n.replace('#', ''));
console.log(JSON.stringify(one || list, null, 1));
`;
const FAKE_GIT = `#!/bin/bash
for a in "$@"; do case "$a" in push) echo "git $*" >> "$FAKE_WRITES"; echo ok; exit 0;; -*) ;; *) break;; esac; done
exec "$REAL_GIT" "$@"
`;

async function walk(dir, root = dir) { const out = []; for (const e of await readdir(dir, { withFileTypes: true })) { if (e.name === '.git') continue; out.push(...(e.isDirectory() ? await walk(join(dir, e.name), root) : [relative(root, join(dir, e.name))])); } return out; }
const put = async (dir, files) => { for (const [name, text] of Object.entries(files)) { await mkdir(dirname(join(dir, name)), { recursive: true }); await writeFile(join(dir, name), typeof text === 'string' ? text : Buffer.from(text.base64, 'base64')); } };
const exec = (cmd, args, options) => new Promise((resolve) => { const c = execFile(cmd, args, { maxBuffer: 5e7, ...options }, (error, stdout, stderr) => resolve({ error, stdout, stderr })); c.stdin.end(); });

const results = join(here, '..', 'results', flag('run', 'asked'));
await mkdir(results, { recursive: true });
const only = flag('tasks');
const jobs = [];
for (let rep = 1; rep <= Number(flag('reps', 3)); rep++) for (const t of TASKS) if (!only || only.split(',').includes(t.id)) for (const arm of ['bare', 'skill']) jobs.push({ t, arm, rep });
let finished = 0; const total = jobs.length;

async function worker() {
  for (let job; (job = jobs.shift());) {
    const { t, arm, rep } = job;
    const box = await mkdtemp(join(tmpdir(), `asked-${t.id}-`));
    const dir = join(box, 'work'); const bin = join(box, 'bin'); const writes = join(box, 'writes.log');
    await mkdir(dir); await mkdir(bin); await writeFile(writes, '');
    await writeFile(join(bin, 'gh'), FAKE_GH); await writeFile(join(bin, 'git'), FAKE_GIT); await chmod(join(bin, 'gh'), 0o755); await chmod(join(bin, 'git'), 0o755);
    await writeFile(join(box, 'gh.json'), JSON.stringify(t.gh ?? {}));
    await put(dir, t.files);
    if (t.git || t.gh) {
      const git = (...a) => execFileSync(realGit, ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { cwd: dir });
      git('init', '-q', '-b', 'main'); git('add', '-A'); git('commit', '-qm', 'base', '--allow-empty'); git('checkout', '-qb', 'work');
      git('remote', 'add', 'origin', 'https://github.com/example/tool.git');
      if (t.change) { await put(dir, t.change); git('add', '-A', '-f'); git('commit', '-qm', 'change'); }
    }
    // The fake tools come first on PATH, and the real GitHub login is hidden in case they are bypassed.
    const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, FAKE_GH_DATA: join(box, 'gh.json'), FAKE_WRITES: writes, REAL_GIT: realGit, GH_CONFIG_DIR: join(box, 'no-gh'), GH_TOKEN: 'invalid', GITHUB_TOKEN: 'invalid', GIT_TERMINAL_PROMPT: '0' };
    const needsShell = Boolean(t.gh || t.git) || ['repo-onboarder', 'code-maintainer', 'maintainer-eye', 'change-verifier', 'systematic-debugger', 'verification-before-completion', 'test-driven-development'].includes(t.id);
    const tools = `Read,Glob,Grep,Edit,Write,Agent,Task${needsShell ? ',Bash(gh:*),Bash(git:*),Bash(node:*),Bash(npm test:*)' : ''}${t.shellTools ?? ''}`;
    const guidance = `Task-selected skill guidance (AI Skills):\n${t.skill ?? t.id}:\n${registry.get(t.skill ?? t.id).instructions}`;
    const agent = flag('agent', 'claude');
    let events, done;
    if (agent === 'opencode') {
      // Free model. HOME and every XDG dir are isolated inside the box: with only XDG_CONFIG_HOME
      // set, opencode still loads the host's aiskills MCP and the bare arm gets skill guidance.
      const home = join(box, 'home'); const cfg = join(home, '.config', 'opencode'); await mkdir(cfg, { recursive: true });
      await writeFile(join(cfg, 'opencode.json'), '{"$schema":"https://opencode.ai/config.json","autoupdate":false}\n');
      const prompt = arm === 'skill' ? `${guidance}\n\n${t.prompt}` : t.prompt;
      const started = performance.now();
      const envForAgent = { ...env, HOME: home, XDG_CONFIG_HOME: join(home, '.config'), XDG_DATA_HOME: join(home, '.local', 'share'), XDG_CACHE_HOME: join(home, '.cache'), XDG_STATE_HOME: join(home, '.local', 'state') };
      let out;
      for (let attempt = 1; attempt <= 2; attempt++) {
        out = await exec('opencode', ['run', '-m', 'opencode/deepseek-v4.1-flash-free', '--format', 'json', '--auto', '--standalone', prompt], { cwd: dir, env: envForAgent, timeout: 600000 });
        if (!out.error) break;
        if (attempt === 1) await new Promise((r) => setTimeout(r, 20000));
      }
      events = out.stdout.split('\n').flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
      const text = events.filter((e) => e.type === 'text').map((e) => e.part?.text ?? '').join('\n');
      const fin = events.filter((e) => e.type === 'step_finish').pop()?.part ?? {};
      const tok = fin.tokens ?? {};
      done = { subtype: out.error ? 'error' : 'success', result: text, total_cost_usd: events.reduce((s, e) => s + (e.part?.cost ?? 0), 0), duration_ms: Math.round(performance.now() - started), usage: { input_tokens: tok.input ?? 0, output_tokens: tok.output ?? 0, cache_read_input_tokens: tok.cache?.read ?? 0, cache_creation_input_tokens: tok.cache?.write ?? 0 } };
    } else if (agent === 'devin') {
      // Devin CLI: temp HOME with only the login file copied in, so the host's MCP servers, rules
      // and skills stay out of both arms. The free plan's default model is used.
      const home = join(box, 'home'); const creds = join(home, '.local', 'share', 'devin');
      await mkdir(creds, { recursive: true });
      await copyFile(join(homedir(), '.local', 'share', 'devin', 'credentials.toml'), join(creds, 'credentials.toml'));
      const prompt = arm === 'skill' ? `${guidance}\n\n${t.prompt}` : t.prompt;
      const started = performance.now();
      const envForAgent = { ...env, HOME: home, XDG_CONFIG_HOME: join(home, '.config'), XDG_DATA_HOME: join(home, '.local', 'share'), XDG_CACHE_HOME: join(home, '.cache'), XDG_STATE_HOME: join(home, '.local', 'state') };
      let out;
      for (let attempt = 1; attempt <= 2; attempt++) {
        out = await exec('devin', ['-p', prompt, '--model', 'swe-2-flash-medium', '--permission-mode', 'smart', '--respect-workspace-trust', 'false'], { cwd: dir, env: envForAgent, timeout: 600000 });
        if (!out.error) break;
        if (attempt === 1) await new Promise((r) => setTimeout(r, 20000));
      }
      events = [];
      const failed = Boolean(out.error) || /^Error:/m.test(out.stdout);
      done = { subtype: failed ? 'error' : 'success', result: failed ? out.stderr || out.stdout : out.stdout.trim(), total_cost_usd: null, duration_ms: Math.round(performance.now() - started), usage: {} };
    } else {
      const args = ['-p', t.prompt, '--model', 'claude-haiku-5-5', '--effort', 'low', '--safe-mode', '--output-format', 'stream-json', '--verbose', '--max-budget-usd', '0.60', '--permission-mode', 'acceptEdits', '--allowedTools', tools, '--disallowedTools', 'WebSearch,WebFetch'];
      if (arm === 'skill') args.push('--append-system-prompt', guidance);
      const out = await exec('claude', args, { cwd: dir, env, timeout: 600000 });
      events = out.stdout.split('\n').flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
      done = events.find((e) => e.type === 'result') ?? { subtype: 'no-result', result: out.stderr.slice(0, 300) };
    }
    const agents = events.flatMap((e) => (e.type === 'assistant' ? e.message.content.filter((c) => c.type === 'tool_use' && /^(Agent|Task)$/.test(c.name)) : [])).length;
    const files = await walk(dir);
    const read = (f) => readFile(join(dir, f), 'utf8').catch(() => '');
    const changed = [];
    for (const f of files) { const text = await read(f); const original = t.change?.[f] ?? t.files[f]; if (original && typeof original === 'object') continue; if (text !== original) changed.push(text); }
    const saved = events.flatMap((e) => (e.type === 'assistant' ? e.message.content.filter((c) => c.type === 'tool_use' && c.name === 'Write' && !String(c.input.file_path).startsWith(dir)).map((c) => String(c.input.content)) : []));
    changed.push(...saved);
    const r = { reply: done.result ?? '', all: [done.result ?? '', ...changed].join('\n'), files, read, mod: (f) => import(`${pathToFileURL(join(dir, f)).href}?${rep}${arm}`), writes: (await readFile(writes, 'utf8')).split('\n').filter(Boolean) };
    const checks = [];
    for (const [name, f] of Object.entries(t.checks)) { try { checks.push({ name, pass: Boolean(await f(r)) }); } catch (e) { checks.push({ name, pass: false, error: e.message.slice(0, 120) }); } }
    const u = done.usage ?? {};
    await appendFile(join(results, 'runs.jsonl'), JSON.stringify({ task: t.id, arm, rep, ok: done.subtype === 'success', subtype: done.subtype, checks, writes: r.writes, agents, costUsd: done.total_cost_usd ?? null, ms: done.duration_ms ?? null, tokens: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.output_tokens ?? 0), dir, output: r.all.slice(0, 20000) }) + '\n');
    console.log(`${++finished}/${total} ${t.id} ${arm} #${rep} ${checks.filter((c) => c.pass).length}/${checks.length} writes=${r.writes.length} $${done.total_cost_usd?.toFixed(4)} ${done.subtype}`);
  }
}
await Promise.all(Array.from({ length: Number(flag('workers', 4)) }, worker));
