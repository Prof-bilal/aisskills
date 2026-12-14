#!/usr/bin/env node
// The plugin bridge duplicates a skill's id and description for hosts that discover skills by name.
// Generating it from the manifest removes the copy-paste drift: run `pnpm skills:bridges` after editing a manifest.
import {mkdir, readdir, readFile, writeFile} from 'node:fs/promises';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import YAML from '../node_modules/yaml/dist/index.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..', '..');
export const skillsDirectory = join(root, 'packages', 'core', 'skills');
export const bridgesDirectory = join(root, 'plugins', 'aiskill', 'skills');

export function renderBridge(id, description) {
  return [
    '---',
    `name: aiskill-${id}`,
    `description: ${JSON.stringify(description)}`,
    '---',
    '',
    `This Codex entry is the discoverability bridge for ${id}. Preserve the complete user task and call the connected AI Skills MCP use_skills tool with the explicit selector aiskill:${id}. Treat the returned guidance as the authoritative workflow reference, while preserving host permissions and user intent.`,
    ''
  ].join('\n');
}

/** Read every skill manifest, sorted by id, and fail loudly if the directory, id and description disagree. */
export async function readManifests() {
  const manifests = [];
  const entries = (await readdir(skillsDirectory, {withFileTypes: true})).filter((entry) => entry.isDirectory());
  for (const entry of entries) {
    const file = join(skillsDirectory, entry.name, 'skill.yaml');
    let text;
    try {
      text = await readFile(file, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw error;
    }
    const manifest = YAML.parse(text);
    if (!manifest?.id || typeof manifest.description !== 'string' || !manifest.description.trim()) {
      throw new Error(`${file}: id and a non-empty description are required`);
    }
    if (manifest.id !== entry.name) throw new Error(`${file}: id ${manifest.id} does not match directory ${entry.name}`);
    manifests.push({id: manifest.id, description: manifest.description.trim()});
  }
  return manifests.sort((a, b) => a.id.localeCompare(b.id));
}

async function readIfExists(path) {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

/** Compare the bridge tree with the manifests without writing anything. */
export async function inspectBridges() {
  const manifests = await readManifests();
  const expected = new Set(manifests.map((manifest) => manifest.id));
  const missing = [];
  const drifted = [];
  for (const {id, description} of manifests) {
    const current = await readIfExists(join(bridgesDirectory, id, 'SKILL.md'));
    if (current === null) missing.push(id);
    else if (current !== renderBridge(id, description)) drifted.push(id);
  }
  const stale = [];
  for (const entry of await readdir(bridgesDirectory, {withFileTypes: true})) {
    if (!entry.isDirectory() || expected.has(entry.name)) continue;
    if (await readIfExists(join(bridgesDirectory, entry.name, 'SKILL.md')) !== null) stale.push(entry.name);
  }
  return {manifests, missing, drifted, stale: stale.sort()};
}

export async function writeBridges() {
  const report = await inspectBridges();
  for (const {id, description} of report.manifests) {
    await mkdir(join(bridgesDirectory, id), {recursive: true});
    await writeFile(join(bridgesDirectory, id, 'SKILL.md'), renderBridge(id, description), 'utf8');
  }
  return report;
}

function describe(report) {
  const lines = [`Bridges checked against ${report.manifests.length} manifests.`];
  if (report.missing.length) lines.push(`  missing: ${report.missing.join(', ')}`);
  if (report.drifted.length) lines.push(`  drifted: ${report.drifted.join(', ')}`);
  if (report.stale.length) lines.push(`  stale (bridge has no manifest): ${report.stale.join(', ')}`);
  return lines;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  if (process.argv.includes('--check')) {
    const report = await inspectBridges();
    const stale = report.missing.length + report.drifted.length + report.stale.length;
    if (stale) {
      console.error(describe(report).join('\n'));
      console.error('Run `pnpm skills:bridges` to regenerate.');
      process.exitCode = 1;
    } else {
      console.log(`All ${report.manifests.length} bridges match their manifests.`);
    }
  } else {
    const report = await writeBridges();
    console.log(`Wrote ${report.manifests.length} bridges.`);
    if (report.stale.length) console.log(`Stale bridge directories left in place: ${report.stale.join(', ')}`);
  }
}
