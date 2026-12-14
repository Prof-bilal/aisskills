import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openReWorkspace, verifySampleUnchanged, appendReEvidence, readReEvidence, listReWorkspaces, findReEvidence, reEvidenceToClaimEvidence } from '../packages/core/dist/index.js';

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'aiskills-re-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const sample = join(root, 'sample.bin');
  await writeFile(sample, 'fake-binary-bytes');
  return { root, sample };
}

test('openReWorkspace creates a hash-keyed workspace and is idempotent', async (t) => {
  const { root, sample } = await fixture(t);
  const ws = await openReWorkspace(root, sample);
  assert.match(ws.dir, /\.ai\/re\/[0-9a-f]{64}$/);
  const manifest = JSON.parse(await readFile(join(ws.dir, 'manifest.json'), 'utf8'));
  assert.equal(manifest.sample.sha256, ws.manifest.sample.sha256);
  assert.equal(manifest.sample.size, 'fake-binary-bytes'.length);
  const again = await openReWorkspace(root, sample);
  assert.equal(again.dir, ws.dir);
  assert.equal(again.manifest.created_at, manifest.created_at);
});

test('verifySampleUnchanged detects mutation and missing files', async (t) => {
  const { root, sample } = await fixture(t);
  const ws = await openReWorkspace(root, sample);
  assert.equal((await verifySampleUnchanged(ws.dir)).unchanged, true);
  await writeFile(sample, 'tampered');
  const changed = await verifySampleUnchanged(ws.dir);
  assert.equal(changed.unchanged, false);
  assert.notEqual(changed.after, changed.before);
  await rm(sample);
  const missing = await verifySampleUnchanged(ws.dir);
  assert.equal(missing.unchanged, false);
  assert.ok(missing.error);
});

test('appendReEvidence validates and round-trips records', async (t) => {
  const { root, sample } = await fixture(t);
  const ws = await openReWorkspace(root, sample);
  const record = await appendReEvidence(ws.dir, {
    claim: 'sample is a stripped static ELF',
    confidence: 'VERIFIED',
    method: 'static',
    tool: 'file',
    output_ref: 'file.out',
    limitations: ['no symbols to confirm entry point']
  });
  assert.ok(record.id);
  const records = await readReEvidence(ws.dir);
  assert.equal(records.length, 1);
  assert.equal(records[0].claim, 'sample is a stripped static ELF');
  assert.deepEqual(records[0].limitations, ['no symbols to confirm entry point']);
  await assert.rejects(() => appendReEvidence(ws.dir, { claim: '', confidence: 'VERIFIED', method: 'x', tool: 'y', output_ref: 'z' }), /claim/);
  await assert.rejects(() => appendReEvidence(ws.dir, { claim: 'x', confidence: 'MAYBE', method: 'x', tool: 'y', output_ref: 'z' }), /confidence/);
});

test('findReEvidence matches claims across workspaces and maps to claim evidence', async (t) => {
  const { root, sample } = await fixture(t);
  const ws = await openReWorkspace(root, sample);
  await appendReEvidence(ws.dir, { claim: 'binary is packed with UPX', confidence: 'LIKELY', method: 'static', tool: 'r2', output_ref: 'sections.out' });
  await appendReEvidence(ws.dir, { claim: 'imports include socket and connect', confidence: 'CONTRADICTED', method: 'dynamic', tool: 'strace', output_ref: 'trace.out' });
  const hits = await findReEvidence(root, 'is the binary packed');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].record.confidence, 'LIKELY');
  const dynamic = reEvidenceToClaimEvidence({ ...hits[0].record, method: 'dynamic', confidence: 'VERIFIED' }, ws.dir);
  assert.equal(dynamic.source, 'runtime');
  const staticEv = reEvidenceToClaimEvidence(hits[0].record, ws.dir);
  assert.equal(staticEv.source, 'logs-traces');
  assert.equal(staticEv.kind, 'supports');
  const contradicted = await findReEvidence(root, 'imports include socket');
  assert.equal(reEvidenceToClaimEvidence(contradicted[0].record, ws.dir).kind, 'contradicts');
});

test('listReWorkspaces reports record counts per sample', async (t) => {
  const { root, sample } = await fixture(t);
  const ws = await openReWorkspace(root, sample);
  await appendReEvidence(ws.dir, { claim: 'a', confidence: 'UNVERIFIED', method: 'm', tool: 't', output_ref: 'o' });
  const list = await listReWorkspaces(root);
  assert.equal(list.length, 1);
  assert.equal((await readReEvidence(list[0].dir)).length, 1);
  assert.equal((await listReWorkspaces(join(root, 'empty-project'))).length, 0);
});
