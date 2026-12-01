// Run once against the pre-change build: records exactly what each task prompt used to receive.
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TASKS } from './tasks.mjs';
const root = await mkdtemp(join(tmpdir(), 'old-')); process.env.AI_SKILLS_HOME = join(root, 'home');
const core = await import('../../packages/core/dist/index.js');
const { buildSkillGuidance } = await import('../../packages/cli/dist/session.js');
const catalog = await core.openPackageCatalog(); const out = {};
for (const t of TASKS) { const plan = await core.planPackageActivation(catalog, root, t.prompt, { agent: 'claude' });
  const { guidance } = await buildSkillGuidance(catalog, plan, t.prompt, 'claude');
  out[t.id] = { skills: plan.builtinSkills, text: guidance.length ? `Task-selected skill guidance (AI Skills):\n${guidance.join('\n\n')}` : '' };
  console.log(t.id, plan.builtinSkills.join(',') || '-', Math.ceil(out[t.id].text.length / 4)); }
await writeFile(new URL('old-guidance.json', import.meta.url), JSON.stringify(out, null, 1) + '\n');
catalog.close(); await rm(root, { recursive: true, force: true });
