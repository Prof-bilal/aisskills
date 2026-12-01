import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TASKS } from '../benchmarks/quality/tasks.mjs';
import { grade } from '../benchmarks/quality/grade.mjs';
import { median, mean, bootstrapMeanCI, spearman, winTieLoss, rank } from '../benchmarks/stats.mjs';

test('quality suite has 60 tasks with unique ids and the planned mix', () => {
  assert.equal(TASKS.length, 60);
  assert.equal(new Set(TASKS.map(t => t.id)).size, 60);
  assert.equal(TASKS.filter(t => t.kind === 'skill').length, 45);
  assert.equal(TASKS.filter(t => t.kind === 'core').length, 3);
  assert.equal(TASKS.filter(t => t.kind === 'control').length, 6);
  assert.equal(TASKS.filter(t => t.kind === 'trap').length, 6);
});

test('gold answers pass their own deterministic checks (gate before any model spend)', () => {
  for (const t of TASKS) {
    const g = grade(t, t.gold);
    assert.ok(g.detPass, `${t.id} gold fails: ${g.checks.filter(c => !c.pass).map(c => c.d).join('; ')}`);
  }
});

test('empty answers fail every task', () => {
  for (const t of TASKS) assert.equal(grade(t, '').detPass, false, `${t.id} passes an empty answer`);
});

test('median, mean, rank, spearman and sign counts on known values', () => {
  assert.equal(median([3, 1]), 2);
  assert.equal(mean([1, 2, 3]), 2);
  assert.deepEqual(rank([10, 20, 20, 30]), [1, 2.5, 2.5, 4]);
  assert.ok(Math.abs(spearman([1, 2, 3, 4], [10, 20, 30, 40]) - 1) < 1e-9);
  assert.ok(Math.abs(spearman([1, 2, 3, 4], [40, 30, 20, 10]) + 1) < 1e-9);
  assert.deepEqual(winTieLoss([0.5, 0, -0.2, 1]), { win: 2, tie: 1, loss: 1 });
});

test('bootstrap CI is seeded and brackets the mean of a constant sample', () => {
  const a = bootstrapMeanCI([0.5, 0.5, 0.5, 0.5], { iters: 500, seed: 7 });
  assert.equal(a.lo, 0.5);
  assert.equal(a.hi, 0.5);
  const b = bootstrapMeanCI([0, 1, 0, 1, 1, 0], { iters: 2000, seed: 3 });
  const c = bootstrapMeanCI([0, 1, 0, 1, 1, 0], { iters: 2000, seed: 3 });
  assert.deepEqual(b, c);
  assert.ok(b.lo <= b.mean && b.mean <= b.hi);
});
