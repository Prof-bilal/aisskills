// node benchmarks/skill-levels/asked-routing.mjs  →  which requests load which ask-only skill.
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const YAML = createRequire(new URL('../../packages/core/package.json', import.meta.url))('yaml');
const root = await mkdtemp(join(tmpdir(), 'asked-'));
process.env.AI_SKILLS_HOME = join(root, 'home');
const core = await import('../../packages/core/dist/index.js');
const catalog = await core.openPackageCatalog();
const cases = YAML.parse(await readFile(new URL(`../config/${process.argv[2] ?? 'asked-skills.yaml'}`, import.meta.url), 'utf8'));
const load = async (task) => (await core.planPackageActivation(catalog, root, task)).builtinSkills;
const tally = { listed: [0, 0], natural: [0, 0] };
for (const [skill, c] of Object.entries(cases.skills)) {
  for (const [kind, tasks] of [['listed', [c.listed]], ['natural', c.natural]]) for (const task of tasks) {
    const got = await load(task);
    tally[kind][1]++;
    if (got.length === 1 && got[0] === skill) tally[kind][0]++;
    else console.log(`${kind} MISS ${skill} | "${task}" -> ${got.join(',') || 'nothing'}`);
  }
}
const asked = new Set(Object.keys(cases.skills));
let hijacked = 0;
for (const task of cases.ordinary) {
  const got = (await load(task)).filter((id) => asked.has(id));
  if (got.length) { hijacked++; console.log(`HIJACK "${task}" -> ${got.join(',')}`); }
}
console.log(JSON.stringify({ listed: tally.listed.join('/'), natural: tally.natural.join('/'), ordinaryHijacked: `${hijacked}/${cases.ordinary.length}` }));
catalog.close();
await rm(root, { recursive: true, force: true });
