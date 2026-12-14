import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectBridges, renderBridge} from '../packages/core/scripts/generate-skill-bridges.mjs';

test('every plugin bridge is generated from its manifest', async () => {
  const {manifests, missing, drifted, stale} = await inspectBridges();
  assert.ok(manifests.length > 0);
  assert.deepEqual(missing, [], 'bridge missing for a built-in skill');
  assert.deepEqual(drifted, [], 'bridge description no longer matches the manifest; run pnpm skills:bridges');
  assert.deepEqual(stale, [], 'bridge exists for a skill that no longer does');
});

test('rendered bridge keeps the selector hosts rely on', () => {
  const text = renderBridge('example-skill', 'A "quoted" description: with a colon.');
  assert.match(text, /^---\nname: aiskill-example-skill\n/);
  assert.match(text, /description: "A \\"quoted\\" description: with a colon\."/);
  assert.match(text, /explicit selector aiskill:example-skill/);
  assert.ok(text.endsWith('\n'));
});
