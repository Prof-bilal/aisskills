// Writes each built-in skill that has instructions to <dir>/<id>/SKILL.md, so the native arm loads the same text.
// CORE skills have no instructions and are skipped (they carry no guidance to export).
import { mkdir, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SkillRegistry, getBuiltInSkillsDirectory } from '../../packages/core/dist/index.js';

export async function exportBuiltins(dir) {
  const registry = await SkillRegistry.fromDirectory(getBuiltInSkillsDirectory());
  let count = 0;
  for (const m of registry.list()) {
    if (typeof m.instructions !== 'string' || !m.instructions.trim()) continue;
    const folder = join(dir, m.id);
    await mkdir(folder, { recursive: true });
    const description = m.description.replace(/\s+/g, ' ').trim();
    await writeFile(join(folder, 'SKILL.md'), `---\nname: ${m.id}\ndescription: ${JSON.stringify(description)}\n---\n\n${m.instructions}\n`);
    count++;
  }
  return count;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const target = process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..', '.cache', 'native-builtins');
  console.log(`exported ${await exportBuiltins(target)} skills to ${target}`);
}
