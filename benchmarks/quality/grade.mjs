// Deterministic checks for quality tasks. Each check is {d: description, w: weight, test(answer) -> bool}.
// Checks are written from the task's planted ground truth, not from skill text.

export const c = (d, w, re) => ({ d, w, test: a => re.test(a) });
export const n = (d, w, re, min) => ({ d, w, test: a => (a.match(re) ?? []).length >= min });
export const len = (d, w, max) => ({ d, w, test: a => a.trim().length <= max });
export const f = (d, w, fn) => ({ d, w, test: fn });
export const hexp = (d, w, min) => ({ d, w, test: a => (a.match(/#[0-9a-f]{6}\b/gi) ?? []).length >= min });

// Weighted fraction of checks passed, plus whether every check passed.
export function grade(task, answer) {
  const text = typeof answer === 'string' ? answer : '';
  const checks = task.checks.map(ch => ({ d: ch.d, w: ch.w, pass: Boolean(ch.test(text)) }));
  const total = checks.reduce((s, ch) => s + ch.w, 0);
  const got = checks.reduce((s, ch) => s + (ch.pass ? ch.w : 0), 0);
  return { checks, det: total ? got / total : 0, detPass: checks.every(ch => ch.pass) };
}
