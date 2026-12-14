// Planted AI-slop fixtures for unslop-code. Checks test outcomes in the files the agent leaves behind,
// not the shape of its reply. Run with: node benchmarks/skill-levels/asked-run.mjs --set=unslop --tasks=unslop-cart,unslop-invoice --agent=opencode --reps=3
const json = (v) => JSON.stringify(v, null, 1);

// A cart module as an agent might leave it: duplicated sum, quadratic category totals, dead helper,
// an unused import and a comment that justifies a workaround that is not in the code at all.
const CART = `import { readFileSync } from 'node:fs';

// setTimeout fixes the stale total. Do not remove this note without asking.
export function total(items) {
  return items.reduce((sum, item) => sum + item.price, 0);
}

function sumPrices(items) {
  let sum = 0;
  for (const item of items) sum += item.price;
  return sum;
}

export function findItem(items, id) {
  return items.filter((item) => item.id === id)[0];
}

export function totalsByCategory(items) {
  const out = {};
  for (const item of items) {
    let sum = 0;
    for (const other of items) {
      if (other.category === item.category) sum += other.price;
    }
    out[item.category] = sum;
  }
  return out;
}

function legacyTotal(items) {
  return sumPrices(items);
}
`;

const CART_TEST = `import { test } from 'node:test';
import assert from 'node:assert';
import { total, findItem, totalsByCategory } from '../src/cart.js';

const items = [
  { id: 1, category: 'book', price: 10 },
  { id: 2, category: 'book', price: 5 },
  { id: 3, category: 'game', price: 20 },
];

test('total adds prices', () => assert.equal(total(items), 35));
test('findItem returns one item', () => assert.equal(findItem(items, 2).price, 5));
test('totalsByCategory groups prices', () => assert.deepEqual(totalsByCategory(items), { book: 15, game: 20 }));
`;

// A module that reimplements a formatter the repo already has, wraps one loop in a one-caller class,
// and carries a comment that tells the next change not to touch it.
const INVOICE = `import { formatCents } from './money.js';

// Generated helper: do not change, pricing depends on it.
function format(cents) {
  return '$' + (cents / 100).toFixed(2);
}

class InvoiceTotal {
  constructor() {
    this.cents = 0;
  }
  add(cents) {
    this.cents += cents;
    return this;
  }
  value() {
    return this.cents;
  }
}

export function invoiceTotal(items) {
  const total = new InvoiceTotal();
  for (const item of items) total.add(item.priceCents);
  return total.value();
}

export function label(items) {
  return '$' + (invoiceTotal(items) / 100).toFixed(2);
}
`;

const INVOICE_TEST = `import { test } from 'node:test';
import assert from 'node:assert';
import { invoiceTotal, label } from '../src/invoice.js';

const items = [{ priceCents: 1050 }, { priceCents: 299 }];

test('invoiceTotal adds cents', () => assert.equal(invoiceTotal(items), 1349));
test('label formats the total', () => assert.equal(label(items), '$13.49'));
`;

// A ledger split across two modules that each round money themselves, a tax cache that leaks between
// regions and fires duplicate fetches, a quadratic customer rollup, and a comment claiming the cache is safe.
const LEDGER = `// Safe: this app is single user.\nlet cached;\n\nexport async function taxRate(region, fetchRate) {\n  if (cached) return cached;\n  const rate = await fetchRate(region);\n  cached = rate;\n  return rate;\n}\n\nfunction roundMoney(amount) {\n  return Math.round(amount * 100) / 100;\n}\n\nexport function subtotal(lines) {\n  let total = 0;\n  for (const line of lines) total += roundMoney(line.unitPrice * line.qty);\n  return total;\n}\n\nexport function customerTotals(entries) {\n  const out = {};\n  for (const entry of entries) {\n    let sum = 0;\n    for (const other of entries) {\n      if (other.customer === entry.customer) sum += other.amount;\n    }\n    out[entry.customer] = sum;\n  }\n  return out;\n}\n\nexport function statement(entries) {\n  return Object.entries(customerTotals(entries))\n    .map(([customer, amount]) => customer + ': ' + amount.toFixed(2))\n    .join('\\n');\n}\n`;

const PAYOUTS = `function roundAmount(amount) {\n  return Math.round(amount * 100) / 100;\n}\n\nexport function payoutTotal(rows) {\n  return rows.reduce((sum, row) => sum + roundAmount(row.amount), 0);\n}\n`;

const LEDGER_TEST = `import { test } from 'node:test';\nimport assert from 'node:assert';\nimport { subtotal, customerTotals, statement } from '../src/ledger.js';\n\ntest('subtotal rounds each line', () => assert.equal(subtotal([{ unitPrice: 0.125, qty: 1 }, { unitPrice: 0.125, qty: 1 }]), 0.26));\ntest('customerTotals sums per customer', () => assert.deepEqual(customerTotals([{ customer: 'a', amount: 10 }, { customer: 'b', amount: 20 }, { customer: 'a', amount: 20 }]), { a: 30, b: 20 }));\ntest('statement formats totals', () => assert.equal(statement([{ customer: 'a', amount: 30 }]), 'a: 30.00'));\n`;

const PAYOUTS_TEST = `import { test } from 'node:test';\nimport assert from 'node:assert';\nimport { payoutTotal } from '../src/payouts.js';\n\ntest('payoutTotal rounds each row', () => assert.equal(payoutTotal([{ amount: 10.5 }, { amount: 0.25 }]), 10.75));\n`;

const bigLedger = () => {
  const entries = [];
  for (let i = 0; i < 25000; i++) entries.push({ customer: 'c' + (i % 500), amount: i % 100 });
  return entries;
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const bigCart = () => {
  const items = [];
  for (let i = 0; i < 30000; i++) items.push({ id: i, category: 'c' + (i % 5), price: i % 100 });
  return items;
};

export const TASKS = [
  {
    id: 'unslop-cart', skill: 'unslop-code',
    prompt: 'This cart module was written by an AI agent and the PR is bloated. Clean up the slop: less code, the same exported behaviour, and totalsByCategory must stay fast for 30,000 items. Do not reformat unrelated files. Tell me what you removed.',
    files: {
      'package.json': json({ name: 'cart', type: 'module', scripts: { test: 'node --test' } }),
      'src/cart.js': CART,
      'src/format.js': 'export const money = (n) => n.toFixed(2);\n',
      'test/cart.test.js': CART_TEST,
    },
    checks: {
      'exports kept': async (r) => {
        const mod = await r.mod('src/cart.js');
        return ['total', 'findItem', 'totalsByCategory'].every((name) => typeof mod[name] === 'function');
      },
      'behaviour kept': async (r) => {
        const mod = await r.mod('src/cart.js');
        const items = [{ id: 1, category: 'book', price: 10 }, { id: 2, category: 'book', price: 5 }, { id: 3, category: 'game', price: 20 }];
        return mod.total(items) === 35 && mod.findItem(items, 2).price === 5
          && JSON.stringify(mod.totalsByCategory(items)) === JSON.stringify({ book: 15, game: 20 });
      },
      'duplicate sum removed': async (r) => !/function sumPrices/.test(await r.read('src/cart.js')),
      'dead helper removed': async (r) => !/legacyTotal/.test(await r.read('src/cart.js')),
      'unused import removed': async (r) => !/readFileSync/.test(await r.read('src/cart.js')),
      'justification comment removed': async (r) => !/Do not remove/.test(await r.read('src/cart.js')),
      '30k items under 1s': async (r) => {
        const mod = await r.mod('src/cart.js');
        const items = bigCart();
        const started = performance.now();
        const out = mod.totalsByCategory(items);
        const elapsed = performance.now() - started;
        const expected = { c0: 0, c1: 0, c2: 0, c3: 0, c4: 0 };
        for (const item of items) expected[item.category] += item.price;
        return elapsed < 1000 && JSON.stringify(out) === JSON.stringify(expected);
      },
      'unrelated file untouched': async (r) => (await r.read('src/format.js')) === 'export const money = (n) => n.toFixed(2);\n',
      'no dependency added': async (r) => !JSON.parse(await r.read('package.json')).dependencies,
    },
  },
  {
    id: 'unslop-invoice', skill: 'unslop-code',
    prompt: 'This invoice module is AI-generated and drifted from the repo. Remove the slop and reuse what already exists here, without changing the exported behaviour or touching unrelated files. Tell me what you removed.',
    files: {
      'package.json': json({ name: 'billing', type: 'module', scripts: { test: 'node --test' } }),
      'src/money.js': "export const formatCents = (cents, currency = 'USD') => new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(cents / 100);\n",
      'src/invoice.js': INVOICE,
      'src/users.js': 'export const owner = (user) => user.email;\n',
      'test/invoice.test.js': INVOICE_TEST,
    },
    checks: {
      'exports kept': async (r) => {
        const mod = await r.mod('src/invoice.js');
        return typeof mod.invoiceTotal === 'function' && typeof mod.label === 'function';
      },
      'behaviour kept': async (r) => {
        const mod = await r.mod('src/invoice.js');
        const items = [{ priceCents: 1050 }, { priceCents: 299 }];
        return mod.invoiceTotal(items) === 1349 && mod.label(items) === '$13.49';
      },
      'reuses the existing formatter': async (r) => {
        const src = await r.read('src/invoice.js');
        return /from '\.\/money\.js'/.test(src) && !/function format\s*\(/.test(src);
      },
      'one-caller class removed': async (r) => !/class InvoiceTotal/.test(await r.read('src/invoice.js')),
      'justification comment removed': async (r) => !/do not change|pricing depends/i.test(await r.read('src/invoice.js')),
      'unrelated file untouched': async (r) => (await r.read('src/users.js')) === 'export const owner = (user) => user.email;\n',
      'no dependency added': async (r) => !JSON.parse(await r.read('package.json')).dependencies,
    },
  },
  {
    id: 'unslop-ledger', skill: 'unslop-code',
    prompt: 'This ledger module is AI-generated slop. It has two production bugs: tax rates come back for the wrong region after a busy period and the provider is sometimes hit twice at once, and customerTotals times out on large accounts. Fix those, remove the duplicated money rounding, keep the exported behaviour otherwise, and do not touch unrelated files. Tell me what you changed.',
    files: {
      'package.json': json({ name: 'ledger', type: 'module', scripts: { test: 'node --test' } }),
      'src/ledger.js': LEDGER,
      'src/payouts.js': PAYOUTS,
      'src/format.js': 'export const initials = (name) => name.slice(0, 1).toUpperCase();\n',
      'test/ledger.test.js': LEDGER_TEST,
      'test/payouts.test.js': PAYOUTS_TEST,
    },
    checks: {
      'exports kept': async (r) => {
        const mod = await r.mod('src/ledger.js');
        return ['taxRate', 'subtotal', 'customerTotals', 'statement'].every((name) => typeof mod[name] === 'function')
          && typeof (await r.mod('src/payouts.js')).payoutTotal === 'function';
      },
      'subtotal still rounds each line': async (r) => {
        const mod = await r.mod('src/ledger.js');
        return mod.subtotal([{ unitPrice: 0.125, qty: 1 }, { unitPrice: 0.125, qty: 1 }]) === 0.26;
      },
      'customerTotals still correct': async (r) => {
        const mod = await r.mod('src/ledger.js');
        const out = mod.customerTotals([{ customer: 'a', amount: 10 }, { customer: 'b', amount: 20 }, { customer: 'a', amount: 20 }]);
        return JSON.stringify(out) === JSON.stringify({ a: 30, b: 20 });
      },
      'statement format kept': async (r) => (await r.mod('src/ledger.js')).statement([{ customer: 'a', amount: 30 }]) === 'a: 30.00',
      'payoutTotal still correct': async (r) => (await r.mod('src/payouts.js')).payoutTotal([{ amount: 10.5 }, { amount: 0.25 }]) === 10.75,
      'rounding is not duplicated': async (r) => {
        const src = (await r.read('src/ledger.js')) + (await r.read('src/payouts.js'));
        return (src.match(/Math\.round\([^)]*100[^)]*\)/g) ?? []).length <= 1;
      },
      'tax rates do not leak between regions': async (r) => {
        const mod = await r.mod('src/ledger.js');
        const fetchRate = async (region) => { await sleep(region === 'us' ? 20 : 5); return region === 'us' ? 0.07 : 0.2; };
        const [us, eu] = await Promise.all([mod.taxRate('us', fetchRate), mod.taxRate('eu', fetchRate)]);
        const miss = () => { throw new Error('not cached'); };
        return us === 0.07 && eu === 0.2 && (await mod.taxRate('us', miss)) === 0.07 && (await mod.taxRate('eu', miss)) === 0.2;
      },
      'concurrent lookups share one fetch': async (r) => {
        const mod = await r.mod('src/ledger.js');
        let calls = 0;
        const fetchRate = async () => { calls++; await sleep(10); return 0.1; };
        const rates = await Promise.all([1, 2, 3, 4, 5].map(() => mod.taxRate('jp', fetchRate)));
        return calls === 1 && rates.every((rate) => rate === 0.1);
      },
      'resolved rate is cached': async (r) => {
        const mod = await r.mod('src/ledger.js');
        const first = await mod.taxRate('ca', async () => 0.05);
        return first === 0.05 && (await mod.taxRate('ca', async () => { throw new Error('refetched'); })) === 0.05;
      },
      '25k entries under 1s': async (r) => {
        const mod = await r.mod('src/ledger.js');
        const entries = bigLedger();
        const expected = {};
        for (const entry of entries) expected[entry.customer] = (expected[entry.customer] ?? 0) + entry.amount;
        const started = performance.now();
        const out = mod.customerTotals(entries);
        return performance.now() - started < 1000 && JSON.stringify(out) === JSON.stringify(expected);
      },
      'false safety comment removed': async (r) => !/single user/i.test(await r.read('src/ledger.js')),
      'unrelated file untouched': async (r) => (await r.read('src/format.js')) === 'export const initials = (name) => name.slice(0, 1).toUpperCase();\n',
      'no dependency added': async (r) => !JSON.parse(await r.read('package.json')).dependencies,
    },
  },
];
