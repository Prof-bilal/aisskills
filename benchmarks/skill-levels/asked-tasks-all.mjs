// The whole built-in library: base fixtures, then the ones added for the skills that had none,
// then the hard variants (a hard task replaces its base task with the same id).
import { TASKS as base } from './asked-tasks.mjs';
import { TASKS as library } from './asked-tasks-library.mjs';
import { TASKS as hard } from './asked-tasks-hard.mjs';

const byId = new Map();
for (const task of [...base, ...library, ...hard]) byId.set(task.id, task);
export const TASKS = [...byId.values()];
