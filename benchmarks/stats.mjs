// Shared statistics for benchmark reports. Pure functions, no I/O.

const finite = v => typeof v === 'number' && Number.isFinite(v);

// Median of numbers. Even n averages the two middle values (no upper-middle bias).
export function median(values) {
  const xs = values.filter(finite).sort((a, b) => a - b);
  if (!xs.length) return null;
  const mid = Math.floor(xs.length / 2);
  return xs.length % 2 ? xs[mid] : (xs[mid - 1] + xs[mid]) / 2;
}

export function mean(values) {
  const xs = values.filter(finite);
  return xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null;
}

// Seeded PRNG (mulberry32) so bootstrap intervals are reproducible.
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Percentile bootstrap CI for the mean, resampling over the given values (one value per task).
export function bootstrapMeanCI(values, { iters = 10000, seed = 1, alpha = 0.05 } = {}) {
  const xs = values.filter(finite);
  if (!xs.length) return null;
  const rnd = mulberry32(seed);
  const means = new Array(iters);
  for (let i = 0; i < iters; i++) {
    let s = 0;
    for (let j = 0; j < xs.length; j++) s += xs[Math.floor(rnd() * xs.length)];
    means[i] = s / xs.length;
  }
  means.sort((a, b) => a - b);
  return { mean: mean(xs), lo: means[Math.floor(iters * (alpha / 2))], hi: means[Math.ceil(iters * (1 - alpha / 2)) - 1] };
}

// Average ranks (ties share the mean rank).
export function rank(values) {
  const idx = values.map((x, i) => [x, i]).sort((a, b) => a[0] - b[0]);
  const r = new Array(values.length);
  let i = 0;
  while (i < idx.length) {
    let j = i;
    while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) r[idx[k][1]] = avg;
    i = j + 1;
  }
  return r;
}

export function pearson(x, y) {
  const n = x.length;
  if (n < 2) return null;
  const mx = mean(x), my = mean(y);
  let num = 0, dx = 0, dy = 0;
  for (let i = 0; i < n; i++) { num += (x[i] - mx) * (y[i] - my); dx += (x[i] - mx) ** 2; dy += (y[i] - my) ** 2; }
  return dx && dy ? num / Math.sqrt(dx * dy) : null;
}

export function spearman(a, b) {
  const pairs = a.map((x, i) => [x, b[i]]).filter(([x, y]) => finite(x) && finite(y));
  if (pairs.length < 3) return null;
  return pearson(rank(pairs.map(p => p[0])), rank(pairs.map(p => p[1])));
}

// Sign-style comparison of paired deltas: how many tasks each arm won, tied, or lost.
export function winTieLoss(deltas, eps = 1e-9) {
  let win = 0, tie = 0, loss = 0;
  for (const d of deltas.filter(finite)) { if (d > eps) win++; else if (d < -eps) loss++; else tie++; }
  return { win, tie, loss };
}
