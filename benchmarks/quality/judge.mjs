// Blind LLM judge. It sees only the task prompt, the answer, and the criteria. It never sees the arm, the skills, or the transcript.
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const here = dirname(fileURLToPath(import.meta.url));
const cacheDir = join(here, '..', 'results', 'judge-cache');
export const JUDGE_MODEL = 'claude-sonnet-5-5';

function claude(argv, timeoutMs) {
  return new Promise((resolve, reject) => {
    const child = spawn('claude', argv, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { err += d; });
    child.on('error', reject);
    child.on('close', code => { clearTimeout(timer); code === 0 ? resolve(out) : reject(new Error(`judge exit ${code}: ${err.slice(0, 200)}`)); });
  });
}

// Returns {scores: [0-2 per criterion], score: 0-1 mean, cached}. Throws if the judge reply is malformed.
export async function judge({ taskId, prompt, answer, criteria }) {
  if (!answer || !answer.trim()) return { scores: criteria.map(() => 0), score: 0, cached: false };
  const key = createHash('sha256').update(JSON.stringify({ taskId, answer, criteria, JUDGE_MODEL })).digest('hex');
  const file = join(cacheDir, `${key}.json`);
  const cached = await readFile(file, 'utf8').then(JSON.parse, () => null);
  if (cached) return { ...cached, cached: true };

  const text = [
    'You are grading an answer to a task against fixed criteria. Judge only the answer below.',
    '', 'Task:', prompt, '', 'Answer:', '<<<', answer, '>>>', '',
    'Criteria:', ...criteria.map((x, i) => `${i + 1}. ${x}`), '',
    `For each criterion give 0 (absent), 1 (partly present), or 2 (clearly present). Reply with only JSON: {"scores":[...]} containing ${criteria.length} integers in criterion order.`,
  ].join('\n');
  const raw = await claude(['-p', text, '--model', JUDGE_MODEL, '--output-format', 'json'], 180000);
  const reply = JSON.parse(raw).result ?? '';
  const match = /\{[\s\S]*\}/.exec(reply);
  const parsed = match ? JSON.parse(match[0]) : null;
  const scores = parsed?.scores;
  if (!Array.isArray(scores) || scores.length !== criteria.length || scores.some(s => !Number.isInteger(s) || s < 0 || s > 2)) {
    throw new Error(`judge reply malformed: ${reply.slice(0, 200)}`);
  }
  const result = { scores, score: scores.reduce((s, x) => s + x, 0) / (2 * criteria.length), judgeModel: JUDGE_MODEL };
  await mkdir(cacheDir, { recursive: true });
  await writeFile(file, JSON.stringify(result));
  return { ...result, cached: false };
}
