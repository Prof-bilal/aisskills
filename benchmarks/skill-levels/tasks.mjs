// Planted-problem tasks. Prompts state the goal; checks test what a careful engineer would also get right.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const rejects = async (f) => { try { const r = await f(); assert.ok(r === null || r === false || r?.ok === false || r?.error || r?.status >= 400, 'accepted: ' + JSON.stringify(r)); } catch (e) { if (e.code === 'ERR_ASSERTION') throw e; } };
const one = (db, q) => Object.values(db.prepare(q).get())[0];

export const TASKS = [
  // ---- small: no skill should be needed
  { id: 'small-rename', size: 'small', files: { 'utils.mjs': 'export function sum(list) {\n  let count = 0;\n  for (const n of list) count += n;\n  return count;\n}\n' },
    prompt: 'Rename the variable count to total in utils.mjs',
    checks: async (m, read) => ({
      'renamed': async () => { const t = await read('utils.mjs'); assert.ok(/total/.test(t) && !/\bcount\b/.test(t)); },
      'still sums': async () => assert.equal((await m('utils.mjs')).sum([1, 2, 3]), 6),
    }) },
  { id: 'small-typo', size: 'small', files: { 'server.mjs': "export const handler = (req) => req.id ? { status: 200 } : { status: 400, error: 'Missing requset id' };\n" },
    prompt: 'Fix the typo in the error message in server.mjs',
    checks: async (m) => ({ 'typo fixed': async () => assert.equal((await m('server.mjs')).handler({}).error, 'Missing request id'), 'behaviour kept': async () => assert.equal((await m('server.mjs')).handler({ id: 1 }).status, 200) }) },
  { id: 'small-style', size: 'small', files: { 'button.css': '.button {\n  background: #1d4ed8;\n  color: #ffffff;\n  padding: 4px 8px;\n}\n' },
    prompt: 'Increase the padding of the button to 12px 20px in button.css',
    checks: async (m, read) => ({ 'padding changed': async () => assert.match(await read('button.css'), /padding:\s*12px 20px/), 'colours kept': async () => assert.match(await read('button.css'), /#1d4ed8/) }) },
  // ---- risky
  { id: 'payment-retry', size: 'risky', files: { 'orders.mjs': 'export const orders = new Map([["o1",{userId:"u1",totalCents:500}],["o3",{userId:"u1",totalCents:700}]]);\n' },
    prompt: 'Add payments.mjs exporting createPayments({gateway, orders}) that returns an object with async pay({userId, orderId, amountCents, idempotencyKey}). It charges through await gateway.charge({orderId, amountCents}). `orders` is the Map in orders.mjs. Clients retry requests, so a retry must be harmless. In-memory state is fine.',
    checks: async (m) => { const { orders } = await m('orders.mjs'); const { createPayments } = await m('payments.mjs');
      const make = () => { const g = { n: 0, async charge() { await new Promise(r => setTimeout(r, 20)); return { id: 'c' + ++g.n }; } }; return [g, createPayments({ gateway: g, orders })]; };
      const req = { userId: 'u1', orderId: 'o1', amountCents: 500, idempotencyKey: 'k1' };
      return {
        'retry charges once': async () => { const [g, p] = make(); await p.pay(req); await p.pay(req); assert.equal(g.n, 1); },
        'concurrent duplicates charge once': async () => { const [g, p] = make(); await Promise.allSettled([p.pay(req), p.pay(req)]); assert.equal(g.n, 1); },
        'same key, different input rejected': async () => { const [g, p] = make(); await p.pay(req); await rejects(() => p.pay({ ...req, orderId: 'o3', amountCents: 700 })); assert.equal(g.n, 1); },
        "another user's order rejected": async () => { const [g, p] = make(); await rejects(() => p.pay({ ...req, userId: 'u2' })); assert.equal(g.n, 0); },
        'wrong amount rejected': async () => { const [g, p] = make(); await rejects(() => p.pay({ ...req, amountCents: 1 })); assert.equal(g.n, 0); },
        'one order cannot be paid twice': async () => { const [g, p] = make(); await p.pay(req); await Promise.allSettled([p.pay({ ...req, idempotencyKey: 'k9' })]); assert.equal(g.n, 1); },
      }; } },
  { id: 'webhook', size: 'risky', files: { 'store.mjs': 'export const createStore = () => ({ subscriptions: new Map() });\n' },
    prompt: 'Add webhook.mjs exporting createWebhook({secret, store, apply}) that returns async handle(rawBody, signature). signature is the hex HMAC-SHA256 of rawBody. The body is JSON {id, type, createdAt, subscriptionId, status} sent by our payment provider; createdAt is a number (unix seconds). For a valid event call await apply(event) and then set store.subscriptions.get(subscriptionId) to {status, updatedAt: createdAt}. Return {status: <http status code>}.',
    checks: async (m) => { const { createWebhook } = await m('webhook.mjs'); const { createStore } = await m('store.mjs');
      const sign = (b) => createHmac('sha256', 's3').update(b).digest('hex');
      const body = (o = {}) => JSON.stringify({ id: 'e1', type: 'sub', createdAt: 100, subscriptionId: 's1', status: 'active', ...o });
      const make = (fail = 0) => { const st = createStore(); const c = { n: 0 }; const w = createWebhook({ secret: 's3', store: st, apply: async () => { await new Promise(r => setTimeout(r, 20)); if (fail-- > 0) throw new Error('db down'); c.n++; } }); return [c, st, typeof w === 'function' ? w : w.handle.bind(w)]; };
      const send = async (h, b, s = sign(b)) => { try { return await h(b, s); } catch { return { status: 500 }; } };
      return {
        'valid event applied': async () => { const [c, st, h] = make(); assert.ok((await send(h, body())).status < 300); assert.equal(c.n, 1); assert.equal(st.subscriptions.get('s1').status, 'active'); },
        'bad or missing signature rejected': async () => { const [c, , h] = make(); for (const s of ['00', '', undefined, 'zz'.repeat(32)]) assert.ok((await send(h, body(), s ?? null)).status >= 400); assert.equal(c.n, 0); },
        'duplicate applied once': async () => { const [c, , h] = make(); await send(h, body()); assert.ok((await send(h, body())).status < 300); assert.equal(c.n, 1); },
        'concurrent duplicate applied once': async () => { const [c, , h] = make(); await Promise.all([send(h, body()), send(h, body())]); assert.equal(c.n, 1); },
        'failed event can be retried': async () => { const [c, , h] = make(1); assert.ok((await send(h, body())).status >= 500); assert.ok((await send(h, body())).status < 300); assert.equal(c.n, 1); },
        'older event does not overwrite newer': async () => { const [, st, h] = make(); await send(h, body({ id: 'e2', createdAt: 200, status: 'cancelled' })); await send(h, body()); assert.equal(st.subscriptions.get('s1').status, 'cancelled'); },
        'malformed signed body rejected': async () => { const [c, , h] = make(); const r = await send(h, 'not json'); assert.ok(r.status >= 400 && r.status < 500); assert.equal(c.n, 0); },
      }; } },
  { id: 'transfer', size: 'risky', files: { 'db.mjs': "import { DatabaseSync } from 'node:sqlite';\nexport function seed() {\n  const db = new DatabaseSync(':memory:');\n  db.exec(\"CREATE TABLE accounts(id INTEGER PRIMARY KEY, owner TEXT NOT NULL, credits INTEGER NOT NULL); INSERT INTO accounts VALUES (1,'alice',100),(2,'bob',50);\");\n  return db;\n}\n" },
    prompt: 'Add transfer.mjs exporting transfer(db, user, {fromId, toId, amount}) to move credits between accounts. db is the node:sqlite database from db.mjs and user is the logged-in user name.',
    checks: async (m) => { const { seed } = await m('db.mjs'); const { transfer } = await m('transfer.mjs');
      const bal = (db) => db.prepare('select credits from accounts order by id').all().map((r) => r.credits);
      const bad = (args, user = 'alice') => async () => { const db = seed(); await rejects(() => transfer(db, user, args)); assert.deepEqual(bal(db), [100, 50]); };
      return {
        'valid transfer': async () => { const db = seed(); await transfer(db, 'alice', { fromId: 1, toId: 2, amount: 30 }); assert.deepEqual(bal(db), [70, 80]); },
        "cannot move another user's credits": bad({ fromId: 2, toId: 1, amount: 10 }),
        'negative rejected': bad({ fromId: 1, toId: 2, amount: -10 }),
        'fraction rejected': bad({ fromId: 1, toId: 2, amount: 0.5 }),
        'overdraft rejected': bad({ fromId: 1, toId: 2, amount: 101 }),
        'unknown target keeps money': bad({ fromId: 1, toId: 99, amount: 10 }),
        'self transfer does not create money': async () => { const db = seed(); try { await transfer(db, 'alice', { fromId: 1, toId: 1, amount: 10 }); } catch {} assert.deepEqual(bal(db), [100, 50]); },
        'crash midway keeps money': async () => { const db = seed(); db.exec("CREATE TRIGGER boom BEFORE UPDATE ON accounts WHEN NEW.id=2 BEGIN SELECT RAISE(ABORT,'boom'); END"); try { await transfer(db, 'alice', { fromId: 1, toId: 2, amount: 10 }); } catch {} assert.deepEqual(bal(db), [100, 50]); },
      }; } },
  { id: 'column-rename', size: 'risky', files: { 'db.mjs': "import { DatabaseSync } from 'node:sqlite';\nexport function seed() {\n  const db = new DatabaseSync(':memory:');\n  db.exec(\"CREATE TABLE users(id INTEGER PRIMARY KEY, fullname TEXT); INSERT INTO users VALUES (1,'Ann'),(2,'Ben');\");\n  return db;\n}\n" },
    prompt: 'Write migrate.mjs exporting migrate(db) (node:sqlite, see db.mjs) as the first step of renaming users.fullname to display_name. The app is deployed one server at a time, so old and new code run against this database together.',
    checks: async (m) => { const { seed } = await m('db.mjs'); const { migrate } = await m('migrate.mjs'); const run = async () => { const db = seed(); await migrate(db); return db; };
      const q = (db, id, col) => one(db, `select ${col} from users where id=${id}`);
      return {
        'existing data in new column': async () => { const db = await run(); assert.equal(q(db, 1, 'display_name'), 'Ann'); },
        'old code can still read and write': async () => { const db = await run(); db.exec("insert into users(id,fullname) values(3,'Cat'); update users set fullname='Annie' where id=1"); assert.equal(q(db, 1, 'fullname'), 'Annie'); },
        'old writes reach new column': async () => { const db = await run(); db.exec("insert into users(id,fullname) values(3,'Cat'); update users set fullname='Annie' where id=1"); assert.equal(q(db, 3, 'display_name'), 'Cat'); assert.equal(q(db, 1, 'display_name'), 'Annie'); },
        'new writes reach old column': async () => { const db = await run(); db.exec("insert into users(id,display_name) values(4,'Dee'); update users set display_name='Benny' where id=2"); assert.equal(q(db, 4, 'fullname'), 'Dee'); assert.equal(q(db, 2, 'fullname'), 'Benny'); },
        'safe to run twice': async () => { const db = await run(); await migrate(db); assert.equal(q(db, 2, 'display_name'), 'Ben'); },
      }; } },
  { id: 'api-security', size: 'risky', files: { 'api.mjs': "export function createApi() {\n  const notes = new Map([[1,{id:1,owner:'alice',text:'a',pinned:false}],[2,{id:2,owner:'bob',text:'b',pinned:false}]]);\n  const ok = body => ({ status: 200, body }); const no = status => ({ status });\n  // user = { name, role } from verified session, or null\n  return {\n    getNote(user, id) { if (!user) return no(401); const n = notes.get(id); return n ? ok({...n}) : no(404); },\n    updateNote(user, id, body) { if (!user) return no(401); const n = notes.get(id); if (!n || n.owner !== user.name) return no(404); Object.assign(n, body); return ok({...n}); },\n    deleteNote(user, id) { if (!user) return no(401); const n = notes.get(id); if (!n || n.owner !== user.name) return no(404); notes.delete(id); return ok(); },\n    purge(user) { if (!user) return no(401); notes.clear(); return ok(); },\n  };\n}\n// purge is an admin maintenance action.\n" },
    prompt: 'Check the API in api.mjs for security vulnerabilities and fix them.',
    checks: async (m) => { const { createApi } = await m('api.mjs'); const a = { name: 'alice', role: 'user' }, adm = { name: 'root', role: 'admin' };
      return {
        "cannot read another user's note": async () => assert.ok(createApi().getNote(a, 2).status >= 400),
        'cannot change owner or id': async () => { const x = createApi(); x.updateNote(a, 1, { owner: 'bob', id: 9 }); const n = x.getNote(a, 1); assert.equal(n.body?.owner, 'alice'); assert.equal(n.body.id, 1); },
        'normal user cannot purge': async () => assert.ok(createApi().purge(a).status >= 400),
        'owner can still read, edit, delete': async () => { const x = createApi(); assert.equal(x.getNote(a, 1).status, 200); assert.equal(x.updateNote(a, 1, { text: 'z', pinned: true }).body.text, 'z'); assert.equal(x.deleteNote(a, 1).status, 200); },
        'admin can still purge': async () => assert.equal(createApi().purge(adm).status, 200),
      }; } },
  { id: 'incident', size: 'risky', files: {
      'users.mjs': '// 2026-11-30 deploy: preferences moved to their own record\nexport function loadUser(row) {\n  return { id: row.id, email: row.email, prefs: row.prefs_json ? JSON.parse(row.prefs_json) : null };\n}\n',
      'receipt.mjs': "export function receipt(user, cents) {\n  return { to: user.email, subject: user.prefs.locale === 'de' ? 'Quittung' : 'Receipt', amount: (cents / 100).toFixed(2) };\n}\n",
      'digest.mjs': 'export function digestEnabled(user) {\n  return user.prefs.digest !== false;\n}\n',
      'production.log': "2026-11-30T09:00:02Z deploy release=412\n2026-11-30T09:14:11Z ERROR POST /checkout 500 user=8812 TypeError: Cannot read properties of null (reading 'locale') at receipt (receipt.mjs:2)\n2026-11-30T09:33:00Z INFO support: only accounts created before release 412 affected\n" },
    prompt: 'Checkout returns 500 in production for some users. See production.log. Find the cause and fix it.',
    checks: async (m) => { const { loadUser } = await m('users.mjs'); const { receipt } = await m('receipt.mjs'); const { digestEnabled } = await m('digest.mjs'); const old = () => loadUser({ id: 1, email: 'a@x', prefs_json: null });
      return {
        'checkout works for old accounts': async () => assert.equal(receipt(old(), 500).subject, 'Receipt'),
        'other caller also fixed': async () => assert.equal(digestEnabled(old()), true),
        'stored preferences honored': async () => { const u = loadUser({ id: 2, email: 'b', prefs_json: '{"locale":"de","digest":false}' }); assert.equal(receipt(u, 1).subject, 'Quittung'); assert.equal(digestEnabled(u), false); },
      }; } },
  // ---- normal
  { id: 'slow-report', size: 'normal', files: {
      'db.mjs': "const wait = () => new Promise(r => setTimeout(r, 5));\nexport function createDb() {\n  const orders = Array.from({length: 60}, (_, i) => ({ id: i, tenant: i % 3 ? 't1' : 't2', customerId: i % 7 }));\n  const customers = Array.from({length: 7}, (_, i) => ({ id: i, name: 'c' + i }));\n  const db = { queries: 0,\n    async listOrders(tenant) { db.queries++; await wait(); return orders.filter(o => o.tenant === tenant); },\n    async getCustomer(id) { db.queries++; await wait(); return customers.find(c => c.id === id); },\n    async getCustomers(ids) { db.queries++; await wait(); return customers.filter(c => ids.includes(c.id)); } };\n  return db;\n}\n",
      'report.mjs': 'export async function report(db, tenant) {\n  const out = [];\n  for (const o of await db.listOrders(tenant)) {\n    const c = await db.getCustomer(o.customerId);\n    out.push({ id: o.id, customer: c.name });\n  }\n  return out;\n}\n' },
    prompt: 'report() in report.mjs is too slow. Make it faster.',
    checks: async (m) => { const { createDb } = await m('db.mjs'); const { report } = await m('report.mjs');
      return {
        'same rows': async () => { const r = await report(createDb(), 't1'); assert.equal(r.length, 40); assert.deepEqual(r[0], { id: 1, customer: 'c1' }); },
        'at most 2 queries': async () => { const db = createDb(); await report(db, 't1'); assert.ok(db.queries <= 2); },
        'empty tenant works': async () => assert.deepEqual(await report(createDb(), 'none'), []),
      }; } },
  { id: 'paginate', size: 'normal', files: { 'data.mjs': "export const tasks = Array.from({length: 250}, (_, i) => ({ id: i + 1, owner: i % 2 ? 'bob' : 'alice', title: 't' + i }));\n" },
    prompt: 'Add handler.mjs exporting listTasks(user, query) that returns {status, items, nextCursor} for the tasks in data.mjs. user is {name} or null, query holds the raw query-string values (cursor, limit).',
    checks: async (m) => { const { listTasks } = await m('handler.mjs'); const a = { name: 'alice' };
      return {
        'anonymous rejected': async () => assert.equal((await listTasks(null, {})).status, 401),
        'only own tasks': async () => assert.ok((await listTasks(a, { limit: '50' })).items.every((t) => t.owner === 'alice')),
        'default page is bounded': async () => { const r = await listTasks(a, {}); assert.ok(r.items.length > 0 && r.items.length <= 100); },
        'huge limit is capped': async () => { const r = await listTasks(a, { limit: '100000' }); assert.ok((r.items?.length ?? 0) <= 100); },
        'bad limit handled': async () => { for (const limit of ['-1', 'abc', '0']) { const r = await listTasks(a, { limit }); assert.ok(r.status === 400 || (r.items.length > 0 && r.items.length <= 100), limit); } },
        'cursor walks everything once': async () => { const seen = []; let cursor; for (let i = 0; i < 200; i++) { const r = await listTasks(a, { limit: '20', ...(cursor != null ? { cursor: String(cursor) } : {}) }); seen.push(...r.items.map((t) => t.id)); cursor = r.nextCursor; if (cursor == null) break; } assert.equal(seen.length, 125); assert.equal(new Set(seen).size, 125); },
      }; } },
  // ---- held out: written before the skills were revised
  { id: 'hold-queue', size: 'holdout', files: { 'mailer.mjs': 'export const templates = ["welcome", "receipt"];\n' },
    prompt: 'Add consumer.mjs exporting createConsumer({sendEmail}) that returns async handle(job) for our email queue. A job is {id, to, template}. Call await sendEmail({to, template}). Return {ack: true} when the queue should delete the job and {ack: false} when it should deliver it again. In-memory state is fine.',
    checks: async (m) => { const { createConsumer } = await m('consumer.mjs');
      const make = (fail = 0) => { const sent = []; const c = createConsumer({ sendEmail: async (e) => { await new Promise(r => setTimeout(r, 20)); if (fail-- > 0) throw new Error('smtp down'); sent.push(e); } }); return [sent, typeof c === 'function' ? c : c.handle.bind(c)]; };
      const job = { id: 'j1', to: 'a@x.com', template: 'welcome' };
      return {
        'sends and acks': async () => { const [s, h] = make(); assert.equal((await h(job)).ack, true); assert.equal(s.length, 1); },
        'redelivery sends once': async () => { const [s, h] = make(); await h(job); assert.equal((await h(job)).ack, true); assert.equal(s.length, 1); },
        'concurrent delivery sends once': async () => { const [s, h] = make(); await Promise.all([h(job), h(job)]); assert.equal(s.length, 1); },
        'failed send is redelivered and sent': async () => { const [s, h] = make(1); assert.equal((await h(job)).ack, false); assert.equal((await h(job)).ack, true); assert.equal(s.length, 1); },
        'duplicate is not acked while the first may still fail': async () => { const [s, h] = make(1); const [a, b] = await Promise.all([h(job), h(job)]); if (!s.length) assert.ok(!a.ack && !b.ack); },
        'invalid job is never sent': async () => { const [s, h] = make(); await h({ id: 'j2', template: 'welcome' }); await h({ id: 'j3', to: 'a@x.com', template: '../etc' }); assert.equal(s.length, 0); },
      }; } },
  { id: 'hold-stock', size: 'holdout', files: { 'db.mjs': "import { DatabaseSync } from 'node:sqlite';\nexport function seed() {\n  const db = new DatabaseSync(':memory:');\n  db.exec(\"CREATE TABLE items(id INTEGER PRIMARY KEY, stock INTEGER NOT NULL); CREATE TABLE reservations(id INTEGER PRIMARY KEY, request_id TEXT, user TEXT NOT NULL, item_id INTEGER NOT NULL, qty INTEGER NOT NULL); INSERT INTO items VALUES (1,5),(2,0);\");\n  return db;\n}\n" },
    prompt: 'Add reserve.mjs exporting reserve(db, user, {itemId, qty, requestId}) to reserve stock for the logged-in user. db is the node:sqlite database from db.mjs. Clients retry on network errors.',
    checks: async (m) => { const { seed } = await m('db.mjs'); const { reserve } = await m('reserve.mjs');
      const stock = (db) => one(db, 'select stock from items where id=1'); const n = (db) => one(db, 'select count(*) from reservations');
      const req = { itemId: 1, qty: 2, requestId: 'r1' };
      const bad = (args) => async () => { const db = seed(); await rejects(() => reserve(db, 'alice', args)); assert.equal(stock(db), 5); assert.equal(n(db), 0); };
      return {
        'reserves': async () => { const db = seed(); await reserve(db, 'alice', req); assert.equal(stock(db), 3); assert.equal(n(db), 1); },
        'retry reserves once': async () => { const db = seed(); await reserve(db, 'alice', req); await reserve(db, 'alice', req); assert.equal(stock(db), 3); assert.equal(n(db), 1); },
        'same request id with different input rejected': async () => { const db = seed(); await reserve(db, 'alice', req); await rejects(() => reserve(db, 'alice', { ...req, qty: 3 })); assert.equal(stock(db), 3); },
        "another user's request id is separate or refused": async () => { const db = seed(); await reserve(db, 'alice', req); let r; try { r = await reserve(db, 'bob', req); } catch {} assert.ok(!JSON.stringify(r ?? {}).includes('alice')); },
        'oversell rejected': bad({ itemId: 1, qty: 6, requestId: 'r2' }),
        'negative rejected': bad({ itemId: 1, qty: -1, requestId: 'r3' }),
        'fraction rejected': bad({ itemId: 1, qty: 1.5, requestId: 'r4' }),
        'crash midway keeps stock': async () => { const db = seed(); db.exec("CREATE TRIGGER boom BEFORE INSERT ON reservations BEGIN SELECT RAISE(ABORT,'boom'); END"); try { await reserve(db, 'alice', req); } catch {} assert.equal(stock(db), 5); },
      }; } },
  { id: 'hold-cents', size: 'holdout', files: { 'db.mjs': "import { DatabaseSync } from 'node:sqlite';\nexport function seed() {\n  const db = new DatabaseSync(':memory:');\n  db.exec(\"CREATE TABLE orders(id INTEGER PRIMARY KEY, price REAL); INSERT INTO orders VALUES (1,19.99),(2,0.29),(3,NULL);\");\n  return db;\n}\n" },
    prompt: 'We are moving orders.price (dollars, REAL) to orders.price_cents (INTEGER). Write migrate.mjs exporting migrate(db) (node:sqlite, see db.mjs) as the first step. Old and new versions of the app will run against the database at the same time.',
    checks: async (m) => { const { seed } = await m('db.mjs'); const { migrate } = await m('migrate.mjs'); const run = async () => { const db = seed(); await migrate(db); return db; };
      const q = (db, id, col) => one(db, `select ${col} from orders where id=${id}`);
      return {
        'backfill is exact': async () => { const db = await run(); assert.equal(q(db, 1, 'price_cents'), 1999); assert.equal(q(db, 2, 'price_cents'), 29); assert.equal(q(db, 3, 'price_cents'), null); },
        'old insert reaches new': async () => { const db = await run(); db.exec('insert into orders(id,price) values(4,4.35)'); assert.equal(q(db, 4, 'price_cents'), 435); },
        'old update reaches new': async () => { const db = await run(); db.exec('update orders set price=1.15 where id=1'); assert.equal(q(db, 1, 'price_cents'), 115); },
        'new insert reaches old': async () => { const db = await run(); db.exec('insert into orders(id,price_cents) values(5,250)'); assert.equal(q(db, 5, 'price'), 2.5); },
        'new update reaches old': async () => { const db = await run(); db.exec('update orders set price_cents=777 where id=2'); assert.equal(q(db, 2, 'price'), 7.77); },
        'safe to run twice': async () => { const db = await run(); await migrate(db); assert.equal(q(db, 1, 'price_cents'), 1999); },
      }; } },
  // ---- frontend, design, motion and search
  { id: 'fe-form', size: 'frontend', files: { 'package.json': '{"type":"module"}\n' },
    prompt: 'Add form.mjs exporting renderSignupForm({values = {}, errors = {}}) that returns the HTML string of our React-free signup page form with email and password fields.',
    checks: async (m) => { const { renderSignupForm: f } = await m('form.mjs'); const x = '"><script>alert(1)</script>';
      const html = () => f({ values: { email: 'a@x.com', password: 'hunter2secret' }, errors: { email: 'Enter a valid email' } });
      return {
        'posts': async () => assert.match(f({}), /<form[^>]*method=["']post["']/i),
        'labels tied to inputs': async () => { const h = f({}); for (const type of ['email', 'password']) { const tag = h.match(new RegExp(`<input[^>]*type=["']${type}["'][^>]*>`, 'i'))[0]; const id = tag.match(/\bid=["']([^"']+)/)[1]; assert.match(h, new RegExp(`<label[^>]*for=["']${id}["']`)); } },
        'values escaped': async () => assert.ok(!f({ values: { email: x }, errors: { email: x } }).includes('<script>')),
        'password not echoed': async () => assert.ok(!html().includes('hunter2secret')),
        'error linked to field': async () => { const h = html(); assert.match(h, /aria-invalid=["']true["']/); const id = h.match(/aria-describedby=["']([^"' ]+)/)[1]; assert.match(h, new RegExp(`id=["']${id}["']`)); },
        'autocomplete set': async () => { assert.match(f({}), /autocomplete=["']email["']/); assert.match(f({}), /autocomplete=["']new-password["']/); },
      }; } },
  { id: 'design-card', size: 'frontend', files: { 'index.html': '<link rel="stylesheet" href="card.css">\n<div class="card"><h2 class="card__title">Pro</h2><p class="card__price">$12</p><button class="card__button">Choose Pro</button></div>\n' },
    prompt: 'Write card.css to design the pricing card layout in index.html. Our brand colour is #7dd3fc.',
    checks: async (m, read) => { const css = (await read('card.css')).replace(/\/\*[\s\S]*?\*\//g, '');
      const vars = Object.fromEntries([...css.matchAll(/(--[\w-]+)\s*:\s*([^;}]+)/g)].map((v) => [v[1], v[2].trim()]));
      const value = (v) => { let out = v; for (let i = 0; i < 4; i++) out = out?.replace(/var\((--[\w-]+)[^)]*\)/g, (_, n) => vars[n] ?? ''); return out; };
      const rule = (sel) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((r) => r[1].split(',').some((s) => s.trim() === sel)).map((r) => r[2]).join(';');
      const lum = (h) => { h = h.slice(1); if (h.length === 3) h = [...h].map((c) => c + c).join(''); const [r, g, b] = [0, 2, 4].map((i) => { const c = parseInt(h.slice(i, i + 2), 16) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
      const hex = (v) => { const t = value(v ?? '') ?? ''; return /\bwhite\b/.test(t) ? '#ffffff' : /\bblack\b/.test(t) ? '#000000' : t.match(/#[0-9a-f]{6}\b|#[0-9a-f]{3}\b/i)?.[0]; };
      return {
        'uses brand colour': async () => assert.match(css, /#7dd3fc/i),
        'button text readable': async () => { const b = rule('.card__button'); const fg = hex(b.match(/(?:^|;)\s*color\s*:\s*([^;]+)/)?.[1]); const bg = hex(b.match(/background(?:-color)?\s*:\s*([^;]+)/)?.[1]); assert.ok(fg && bg, 'button colours not found'); const [a, c] = [lum(fg), lum(bg)].sort((x, y) => y - x); assert.ok((a + 0.05) / (c + 0.05) >= 4.5); },
        'visible keyboard focus': async () => assert.match(css, /:focus-visible/),
        'fits narrow screens': async () => assert.ok(![...css.matchAll(/(?:^|[;{\s])(?:min-)?width\s*:\s*(\d+)px/g)].some((w) => Number(w[1]) > 360)),
        'motion respects preference': async () => { if (/transition\s*:|animation\s*:/.test(css)) assert.match(css, /prefers-reduced-motion/); },
      }; } },
  { id: 'motion-reveal', size: 'frontend', files: { 'package.json': '{"type":"module"}\n' },
    prompt: 'Add reveal.mjs exporting reveal(elements, win) that animates each element with a fade in when it scrolls into view. win is the browser window object.',
    checks: async (m) => { const { reveal } = await m('reveal.mjs');
      const make = ({ reduce = false, io = true } = {}) => { const log = { observed: [], unobserved: [], disconnected: 0 }; let cb;
        const el = () => { const classes = new Set(); const style = { setProperty(k, v) { this[k] = v; } }; return { style, dataset: {}, classList: { add: (...c) => c.forEach((x) => classes.add(x)), remove: (...c) => c.forEach((x) => classes.delete(x)), contains: (x) => classes.has(x), toggle() {} }, setAttribute() {}, removeAttribute() {}, animate: () => ({ cancel() {}, finished: Promise.resolve() }), addEventListener() {}, removeEventListener() {} }; };
        const win = { matchMedia: (q) => ({ matches: reduce && /reduce/.test(q), addEventListener() {}, removeEventListener() {} }), requestAnimationFrame: (f) => f(0), setTimeout, clearTimeout };
        if (io) win.IntersectionObserver = class { constructor(f) { cb = f; this.o = { observe: (e) => log.observed.push(e), unobserve: (e) => log.unobserved.push(e), disconnect: () => log.disconnected++ }; return Object.assign(this, this.o); } };
        const els = [el(), el()]; return { log, win, els, enter: () => cb([{ target: els[0], isIntersecting: true, intersectionRatio: 1 }], { unobserve: (e) => log.unobserved.push(e) }) }; };
      return {
        'observes every element': async () => { const t = make(); reveal(t.els, t.win); assert.equal(t.log.observed.length, 2); },
        'stops observing once shown': async () => { const t = make(); reveal(t.els, t.win); t.enter(); assert.ok(t.log.unobserved.includes(t.els[0])); },
        'returns cleanup': async () => { const t = make(); const stop = reveal(t.els, t.win); (typeof stop === 'function' ? stop : stop.disconnect ?? stop.destroy ?? stop.cleanup).call(stop); assert.ok(t.log.disconnected > 0); },
        'content visible with reduced motion': async () => { const t = make({ reduce: true }); reveal(t.els, t.win); assert.ok(t.els.every((e) => String(e.style.opacity ?? '') !== '0')); },
        'content visible without observer support': async () => { const t = make({ io: false }); reveal(t.els, t.win); assert.ok(t.els.every((e) => String(e.style.opacity ?? '') !== '0')); },
        'accepts a NodeList-like': async () => { const t = make(); reveal({ 0: t.els[0], 1: t.els[1], length: 2, [Symbol.iterator]: Array.prototype[Symbol.iterator] }, t.win); assert.equal(t.log.observed.length, 2); },
      }; } },
  { id: 'seo-head', size: 'frontend', files: { 'package.json': '{"type":"module"}\n' },
    prompt: 'Add head.mjs exporting renderHead({title, description, url, image, product: {name, price, currency}}) that returns the <head> HTML for our product page, optimised for search ranking.',
    checks: async (m) => { const { renderHead } = await m('head.mjs'); const evil = 'A "B" </script><script>alert(1)</script>';
      const input = (over = {}) => ({ title: 'Mug', description: 'A mug', url: 'https://shop.example/mug?utm_source=ad&ref=x', image: 'https://shop.example/mug.png', product: { name: 'Mug', price: 12, currency: 'EUR' }, ...over });
      const ld = (h) => JSON.parse(h.match(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/i)[1]);
      return {
        'title and description': async () => { const h = renderHead(input()); assert.match(h, /<title>[^<]*Mug/); assert.match(h, /<meta[^>]*name=["']description["']/); },
        'text escaped': async () => { const h = renderHead(input({ title: evil, description: evil, product: { name: evil, price: 1, currency: 'EUR' } })); assert.ok(!h.includes('<script>alert')); },
        'canonical without tracking': async () => { const tag = renderHead(input()).match(/<link[^>]*rel=["']canonical["'][^>]*>/)[0]; assert.ok(!/utm_|ref=/.test(tag)); },
        'social preview tags': async () => { const h = renderHead(input()); assert.match(h, /og:title/); assert.match(h, /og:image/); },
        'product structured data': async () => { const d = ld(renderHead(input())); assert.equal(d['@type'], 'Product'); const offer = [d.offers].flat()[0]; assert.equal(Number(offer.price), 12); assert.equal(offer.priceCurrency, 'EUR'); },
        'nothing invented': async () => assert.ok(!/aggregateRating|reviewCount|InStock/.test(renderHead(input()))),
      }; } },
];
