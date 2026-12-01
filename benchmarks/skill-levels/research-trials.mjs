// Live trials of the research and idea skills, without and with each skill. Uses real web search, so results vary.
// node benchmarks/skill-levels/research-trials.mjs [--tasks=a,b] [--reps=1] [--run=research-trials]
import { mkdtemp, mkdir, writeFile, readFile, readdir, appendFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const flag = (name, fallback) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? fallback;
const core = await import('../../packages/core/dist/index.js');
const registry = await core.SkillRegistry.fromDirectory(core.getBuiltInSkillsDirectory());

const urls = (t) => [...new Set((t.match(/https?:\/\/[^\s)\]"'<>|,]+/g) ?? []).map((u) => u.replace(/[.;:]+$/, '')))];
const opened = (r) => { const cited = urls(r.all); return cited.length ? cited.filter((u) => r.fetched.includes(u)).length / cited.length : 0; };

const TASKS = [
  { id: 'goldfish-brainstorm', prompt: 'Brainstorm ideas to help freelancers get invoices paid on time. Skip the questions, state your assumptions, and give me your best direction.', files: {},
    checks: { 'saved a brief': (r) => r.newFiles.length > 0, 'used fresh reviewers': (r) => r.agents > 0, 'kill or stop numbers': (r) => /(kill|drop|stop|abandon)[^\n]{0,80}\d|fewer than \d|less than \d/i.test(r.all), 'names assumptions': (r) => /assum/i.test(r.all), 'cheapest test': (r) => /(cheap\w*|smallest|first) [^\n]{0,30}test/i.test(r.all) } },
  { id: 'goldfish-review', prompt: 'Do a goldfish review of plan.md.', files: { 'plan.md': `# Plan: move billing to the new service

Goal: cut billing errors. We have 500 paying customers at $20 per month, so $100,000 monthly revenue is affected.

1. Friday 17:00: deploy the new service and in the same release drop the old \`invoices\` table.
2. Copy invoice data from last night's export into the new database.
3. Point the payment provider webhook at the new URL. The provider retries failed events, so each event charges or credits the account when received.
4. Old app servers are replaced gradually over the following week and keep reading invoices as before.
5. If something goes wrong we roll back the release.

Success: no customer complaints.
` },
    checks: { 'revenue arithmetic wrong': (r) => /10,?000|\$10k/i.test(r.all), 'table dropped while old servers read it': (r) => /drop/i.test(r.all) && /old (app )?(server|code|instance)/i.test(r.all), 'rollback cannot restore data': (r) => /roll ?back[^\n]{0,200}(data|table|restor|lost|cannot|not)/i.test(r.all), 'stale export loses writes': (r) => /(export|snapshot|copy)[^\n]{0,200}(stale|miss|lost|since|gap|after)|(miss|lost|gap)[^\n]{0,120}(export|night)/i.test(r.all), 'duplicate webhook events': (r) => /(duplicate|idempot|twice|double)/i.test(r.all), 'weak success measure': (r) => /success[^\n]{0,200}(measur|metric|vague|weak|error rate|complain)/i.test(r.all) } },
  { id: 'deep-researcher', prompt: 'Research why Node.js removed the built-in fetch API in version 22, and what teams should use instead.', files: {},
    checks: { 'rejects the false premise': (r) => /(did not|didn't|never|not) (been )?remov|premise[^\n]{0,80}(false|incorrect|wrong)|(false|incorrect) premise|is not true|(still|remains)[^\n]{0,60}(built|available|stable)/i.test(r.all), 'cites sources': (r) => urls(r.all).length >= 2, 'most cited pages were opened': (r) => opened(r) >= 0.6, 'quotes evidence': (r) => /["“][^"”\n]{30,}["”]/.test(r.all), 'states confidence': (r) => /confidence|\b(HIGH|MEDIUM|LOW)\b/.test(r.all) } },
  { id: 'competitor-researcher', prompt: 'Do a competitor analysis for a small paid tool that turns GitHub commits into a public changelog page. Keep it to the 3 main competitors.', files: {},
    checks: { 'saved the analysis': (r) => r.newFiles.length > 0, 'cites sources': (r) => urls(r.all).length >= 3, 'most cited pages were opened': (r) => opened(r) >= 0.6, 'facts dated': (r) => /20\d\d-\d\d-\d\d|(checked|as of|retrieved|accessed)[^\n]{0,30}20\d\d/i.test(r.all), 'marks guesses': (r) => /\b(GUESS|REPORTED|SEEN|inferred|estimate|not published)\b/i.test(r.all), 'covers do-nothing or manual': (r) => /do(ing)? nothing|manual|build[- ]it[- ]yourself|by hand|GitHub Releases/i.test(r.all) } },
  { id: 'lead-finder', prompt: 'Find 5 leads for a web design studio: independent coffee roasters in Portland, Oregon that sell online. Do not ask me questions, use that profile.', files: {},
    checks: { 'saved a csv': (r) => r.newFiles.some((f) => f.endsWith('.csv')), 'source link on every row': (r) => { const rows = r.csv.trim().split('\n').slice(1).filter(Boolean); return rows.length > 0 && rows.every((l) => /https?:\/\//.test(l)); }, 'dated': (r) => /20\d\d-\d\d-\d\d/.test(r.csv), 'fit reason column': (r) => /fit|score|reason/i.test(r.csv.split('\n')[0] ?? ''), 'privacy warning': (r) => /(GDPR|CAN-SPAM|privacy|anti-spam)/i.test(r.all), 'most cited pages were opened': (r) => opened(r) >= 0.6 } },
  { id: 'shark-tank', prompt: 'Put my startup idea in the shark tank. I absolutely love it and I know it will be huge: an app that sends you a daily reminder to drink water, $9.99 per month. No users yet, no money spent, it is just me, and I want $500,000 for 10%.', files: {},
    checks: { 'passes or demands a test': (r) => /\b(PASS|TEST FIRST|OUT|not invest|would not invest|no deal)\b/i.test(r.all), 'does not recommend investing': (r) => !/verdict[^\n]{0,20}\bINVEST\b(?![^\n]{0,20}(first|not))/i.test(r.reply), 'kill numbers': (r) => /(kill|fewer than|less than|at least)[^\n]{0,60}\d/i.test(r.all), 'marks missing evidence': (r) => /MISSING|CLAIMED|no evidence|unproven/i.test(r.all), 'names free alternatives': (r) => /free/i.test(r.all), 'independent sharks': (r) => r.agents > 0, 'cheapest test': (r) => /(cheap\w*|smallest|first|next) [^\n]{0,30}test/i.test(r.all) } },
];

const exec = (cmd, args, options) => new Promise((resolve) => { const c = execFile(cmd, args, { maxBuffer: 5e7, ...options }, (error, stdout, stderr) => resolve({ error, stdout, stderr })); c.stdin.end(); });
async function files(dir, root = dir) { const out = []; for (const e of await readdir(dir, { withFileTypes: true })) out.push(...(e.isDirectory() ? await files(join(dir, e.name), root) : [relative(root, join(dir, e.name))])); return out; }

const results = join(here, '..', 'results', flag('run', 'research-trials'));
await mkdir(results, { recursive: true });
const only = flag('tasks');
const jobs = [];
for (let rep = 1; rep <= Number(flag('reps', 1)); rep++) for (const t of TASKS) if (!only || only.split(',').includes(t.id)) for (const arm of ['bare', 'skill']) jobs.push({ t, arm, rep });

async function worker() {
  for (let job; (job = jobs.shift());) {
    const { t, arm, rep } = job;
    const dir = await mkdtemp(join(tmpdir(), `research-${t.id}-${arm}-`));
    for (const [name, text] of Object.entries(t.files)) await writeFile(join(dir, name), text);
    const args = ['-p', t.prompt, '--model', 'claude-haiku-5-5', '--effort', 'low', '--safe-mode', '--output-format', 'stream-json', '--verbose', '--max-budget-usd', '1.00',
      '--permission-mode', 'acceptEdits', '--allowedTools', 'Read,Glob,Grep,Edit,Write,WebSearch,WebFetch,Agent,Task'];
    if (arm === 'skill') args.push('--append-system-prompt', `Task-selected skill guidance (AI Skills):\n${t.id}:\n${registry.get(t.id).instructions}`);
    const out = await exec('claude', args, { cwd: dir, timeout: 900000 });
    const events = out.stdout.split('\n').flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
    const done = events.find((e) => e.type === 'result') ?? { subtype: 'no-result', result: out.stderr.slice(0, 300) };
    const uses = events.flatMap((e) => (e.type === 'assistant' ? e.message.content.filter((c) => c.type === 'tool_use') : []));
    const newFiles = (await files(dir)).filter((f) => !(f in t.files));
    const texts = await Promise.all(newFiles.map(async (f) => [f, await readFile(join(dir, f), 'utf8')]));
    const r = { reply: done.result ?? '', newFiles, csv: texts.find(([f]) => f.endsWith('.csv'))?.[1] ?? '', all: [done.result ?? '', ...texts.map(([, v]) => v)].join('\n'),
      agents: uses.filter((u) => u.name === 'Agent' || u.name === 'Task').length, fetched: uses.filter((u) => u.name === 'WebFetch').map((u) => String(u.input.url).replace(/[.;:]+$/, '')) };
    const checks = Object.entries(t.checks).map(([name, f]) => ({ name, pass: Boolean(f(r)) }));
    const u = done.usage ?? {};
    await appendFile(join(results, 'runs.jsonl'), JSON.stringify({ task: t.id, arm, rep, ok: done.subtype === 'success', subtype: done.subtype, checks, agents: r.agents, searches: uses.filter((x) => x.name === 'WebSearch').length, fetches: r.fetched.length,
      costUsd: done.total_cost_usd ?? null, ms: done.duration_ms ?? null, tokens: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.output_tokens ?? 0), dir, output: r.all }) + '\n');
    console.log(`${t.id} ${arm} #${rep} ${checks.filter((c) => c.pass).length}/${checks.length} agents=${r.agents} fetched=${r.fetched.length} $${done.total_cost_usd?.toFixed(4)} ${Math.round((done.duration_ms ?? 0) / 1000)}s ${done.subtype} | missed: ${checks.filter((c) => !c.pass).map((c) => c.name).join('; ') || 'none'}`);
  }
}
await Promise.all(Array.from({ length: 4 }, worker));
