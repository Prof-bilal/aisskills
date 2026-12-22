import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, readdir, stat, writeFile, appendFile } from 'node:fs/promises';
import { join, basename, relative, resolve } from 'node:path';
import type { EvidenceRecord } from './index.js';

// Reverse-engineering workspace: .ai/re/<sample-sha256>/ holds manifest.json, notes.md,
// captured outputs and evidence.jsonl. Files are the source of truth; `aiskills verify`
// imports records into its claims store on demand.

export type ReConfidence = 'VERIFIED' | 'SUPPORTED' | 'LIKELY' | 'UNVERIFIED' | 'CONTRADICTED';
export const RE_CONFIDENCES: ReConfidence[] = ['VERIFIED', 'SUPPORTED', 'LIKELY', 'UNVERIFIED', 'CONTRADICTED'];

export interface ReSample {
  path: string;
  sha256: string;
  size: number;
}

export interface ReManifest {
  schema_version: 1;
  sample: ReSample;
  created_at: string;
}

export interface ReEvidenceRecord {
  id: string;
  claim: string;
  confidence: ReConfidence;
  method: string;
  tool: string;
  output_ref: string;
  limitations: string[];
  recorded_at: string;
}

export type ReCheckStatus = 'FOUND' | 'NOT_FOUND' | 'NOT_CHECKED' | 'INCONCLUSIVE';
export interface ReMapCheck { id: string; status: ReCheckStatus; scanned_files: number; findings: number; reason?: string; }
export interface ReMapManifest {
  schema_version: 1;
  scanner_version: string;
  ui_scanner_version?: string;
  ui_deep?: boolean;
  lean_scanner_version?: string;
  lean_options_key?: string;
  lean_metrics?: {
    boot_bytes: number;
    boot_files: number;
    payload_bytes: number;
    duplicate_or_dead_bytes: number;
    duplicate_package_redundant_bytes: number;
    source_map_bytes: number;
    cards: number;
    helper_processes?: number;
    runtime_rss_bytes?: number;
    runtime_pss_bytes?: number;
    heap_total_self_bytes?: number;
    heap_retainers?: number;
  };
  sample_sha256: string;
  extracted_root: string | null;
  extracted_fingerprint: string | null;
  generated_at: string;
  files_scanned: number;
  elapsed_ms: number;
  reused_files: number;
  reanalyzed_files: number;
  cache_hit?: boolean;
  formats: string[];
  suggested_skills: string[];
  recommended_source_paths: string[];
  checks: ReMapCheck[];
}

export interface ReWorkspace {
  dir: string;
  manifest: ReManifest;
}

const EVIDENCE_FILE = 'evidence.jsonl';
const MANIFEST_FILE = 'manifest.json';

const SKIP_TREE_DIRS = new Set(['node_modules', '.git', '.ai']);

/** Deterministic hash of a source tree: relative path, size and bytes of every file. */
async function hashDirectory(path: string): Promise<{ sha256: string; size: number }> {
  const files: { relative: string; absolute: string }[] = [];
  async function visit(dir: string, prefix: string): Promise<void> {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (entry.isSymbolicLink() || SKIP_TREE_DIRS.has(entry.name)) continue;
      const absolute = join(dir, entry.name);
      const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await visit(absolute, relativePath);
      else if (entry.isFile()) files.push({ relative: relativePath, absolute });
    }
  }
  await visit(path, '');
  files.sort((a, b) => a.relative.localeCompare(b.relative));
  const hash = createHash('sha256');
  let size = 0;
  for (const file of files) {
    const info = await stat(file.absolute);
    size += info.size;
    hash.update(`${file.relative}\0${info.size}\0`);
    for await (const chunk of createReadStream(file.absolute)) hash.update(chunk as Buffer);
  }
  return { sha256: hash.digest('hex'), size };
}

/** Hash one shipped file, or a whole source tree when the sample is a directory. */
async function hashSample(path: string): Promise<{ sha256: string; size: number }> {
  const info = await stat(path);
  if (info.isDirectory()) return hashDirectory(path);
  if (!info.isFile()) throw new Error(`sample is not a file or directory: ${path}`);
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return { sha256: hash.digest('hex'), size: info.size };
}

export function reRoot(project: string): string {
  return join(project, '.ai', 're');
}

/** Open (or create) the workspace for a sample. Same bytes always map to the same directory. */
export async function openReWorkspace(project: string, samplePath: string): Promise<ReWorkspace> {
  const absoluteSamplePath = resolve(samplePath);
  const { sha256, size } = await hashSample(absoluteSamplePath);
  const dir = join(reRoot(project), sha256);
  const manifestPath = join(dir, MANIFEST_FILE);
  try {
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as ReManifest;
    return { dir, manifest };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  await mkdir(dir, { recursive: true });
  const manifest: ReManifest = {
    schema_version: 1,
    sample: { path: absoluteSamplePath, sha256, size },
    created_at: new Date().toISOString()
  };
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
  await writeFile(join(dir, 'notes.md'), `# RE notes — ${basename(absoluteSamplePath)}\n\nsha256: ${sha256}\nsize: ${size}\n\n`);
  return { dir, manifest };
}

export async function readReManifest(dir: string): Promise<ReManifest> {
  return JSON.parse(await readFile(join(dir, MANIFEST_FILE), 'utf8')) as ReManifest;
}

/** Re-hash the sample and compare with the manifest. A changed hash is a finding, not a footnote. */
export async function verifySampleUnchanged(dir: string): Promise<{ unchanged: boolean; before: string; after: string | null; error?: string }> {
  const manifest = await readReManifest(dir);
  try {
    const { sha256 } = await hashSample(manifest.sample.path);
    return { unchanged: sha256 === manifest.sample.sha256, before: manifest.sample.sha256, after: sha256 };
  } catch (error) {
    return { unchanged: false, before: manifest.sample.sha256, after: null, error: error instanceof Error ? error.message : String(error) };
  }
}

function validateRecord(record: ReEvidenceRecord): void {
  if (!record.claim?.trim()) throw new Error('evidence claim cannot be empty');
  if (!RE_CONFIDENCES.includes(record.confidence)) throw new Error(`confidence must be one of ${RE_CONFIDENCES.join(', ')}`);
  if (!record.method?.trim()) throw new Error('evidence method cannot be empty');
  if (!record.tool?.trim()) throw new Error('evidence tool cannot be empty');
  if (!record.output_ref?.trim()) throw new Error('evidence output_ref cannot be empty');
}

export async function appendReEvidence(dir: string, record: Omit<ReEvidenceRecord, 'id' | 'recorded_at'> & Partial<Pick<ReEvidenceRecord, 'id' | 'recorded_at'>>): Promise<ReEvidenceRecord> {
  const full: ReEvidenceRecord = {
    id: record.id ?? `ev-${randomUUID().slice(0, 8)}`,
    claim: record.claim.trim(),
    confidence: record.confidence,
    method: record.method.trim(),
    tool: record.tool.trim(),
    output_ref: record.output_ref.trim(),
    limitations: record.limitations ?? [],
    recorded_at: record.recorded_at ?? new Date().toISOString()
  };
  validateRecord(full);
  await appendFile(join(dir, EVIDENCE_FILE), JSON.stringify(full) + '\n');
  return full;
}

export async function readReEvidence(dir: string): Promise<ReEvidenceRecord[]> {
  let text: string;
  try {
    text = await readFile(join(dir, EVIDENCE_FILE), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  return text.split('\n').filter(Boolean).map((line) => JSON.parse(line) as ReEvidenceRecord);
}

export async function listReWorkspaces(project: string): Promise<{ dir: string; manifest: ReManifest }[]> {
  let entries: string[];
  try {
    entries = await readdir(reRoot(project));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  const out: { dir: string; manifest: ReManifest }[] = [];
  for (const entry of entries) {
    const dir = join(reRoot(project), entry);
    try {
      out.push({ dir, manifest: await readReManifest(dir) });
    } catch { /* skip dirs without a manifest */ }
  }
  return out;
}

const CONFIDENCE_SCORE: Record<ReConfidence, number> = {
  VERIFIED: 0.95,
  SUPPORTED: 0.8,
  LIKELY: 0.6,
  UNVERIFIED: 0.3,
  CONTRADICTED: 0.8
};

/** Map an RE evidence record onto the shared EvidenceRecord shape for `aiskills verify`. */
export function reEvidenceToClaimEvidence(record: ReEvidenceRecord, workspaceDir: string): EvidenceRecord {
  const dynamic = /dynamic|runtime|debug|trace|frida|gdb|strace/i.test(record.method);
  return {
    id: record.id,
    kind: record.confidence === 'CONTRADICTED' ? 'contradicts' : 'supports',
    source: dynamic ? 'runtime' : 'logs-traces',
    reference: join(workspaceDir, record.output_ref),
    summary: `[${record.confidence}] ${record.claim} (${record.tool}, ${record.method})${record.limitations.length ? ` — limits: ${record.limitations.join('; ')}` : ''}`,
    confidence: CONFIDENCE_SCORE[record.confidence]
  };
}

const STOPWORDS = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'are', 'was', 'were', 'from', 'into', 'its', 'has', 'have', 'had', 'not', 'but', 'you', 'your', 'can', 'could', 'should', 'would', 'does', 'did', 'will', 'shall']);
const claimTokens = (text: string): Set<string> => new Set(text.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOPWORDS.has(w)));

function claimMatches(recordClaim: string, queryTokens: Set<string>, needle: string): boolean {
  const claim = recordClaim.toLowerCase();
  if (claim.includes(needle) || needle.includes(claim)) return true;
  const tokens = claimTokens(recordClaim);
  if (!tokens.size || !queryTokens.size) return false;
  const shared = [...tokens].filter((w) => queryTokens.has(w)).length;
  return shared / Math.min(tokens.size, queryTokens.size) >= 0.6;
}

/** Collect evidence records across all RE workspaces whose claim text matches `query`. */
export async function findReEvidence(project: string, query: string): Promise<{ workspace: string; record: ReEvidenceRecord; evidence: EvidenceRecord }[]> {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const queryTokens = claimTokens(query);
  const found: { workspace: string; record: ReEvidenceRecord; evidence: EvidenceRecord }[] = [];
  for (const workspace of await listReWorkspaces(project)) {
    for (const record of await readReEvidence(workspace.dir)) {
      if (claimMatches(record.claim, queryTokens, needle)) {
        found.push({ workspace: workspace.dir, record, evidence: reEvidenceToClaimEvidence(record, workspace.dir) });
      }
    }
  }
  return found;
}

// === Map scanner: syntax-level inventory of a target ===

export interface ReMapRow {
  category: string;
  path: string;
  line?: number;
  value: string;
  context?: string;
}

