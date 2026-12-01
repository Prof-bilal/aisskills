import { test } from 'node:test';
import assert from 'node:assert/strict';
import { median } from '../benchmarks/stats.mjs';

test('median averages the two middle values for even counts', () => {
  assert.equal(median([1, 2, 3, 4]), 2.5);
  assert.equal(median([4, 1, 3, 2]), 2.5);
});

test('median takes the middle value for odd counts and ignores order', () => {
  assert.equal(median([9, 1, 5]), 5);
  assert.equal(median([7]), 7);
});

test('median returns null for empty input and skips non-numeric values', () => {
  assert.equal(median([]), null);
  assert.equal(median([null, undefined, NaN]), null);
  assert.equal(median([2, null, 4]), 3);
});
