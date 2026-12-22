import type { ReMapRow } from './re.js';
import type { LeanProofTier, RootCauseCard } from './re-map-lean-cards.js';

export type { LeanProofTier, RootCauseCard };

export const LEAN_CATEGORIES = ['lean-process', 'lean-timers', 'lean-memory', 'lean-deps'] as const;
export type LeanCategory = (typeof LEAN_CATEGORIES)[number];
export type LeanSeverity = 'high' | 'medium' | 'low';

export interface LeanFinding extends ReMapRow {
  severity: LeanSeverity;
  hint: string;
  id?: string;
  type?: string;
  layer?: 1 | 2 | 3;
  proof_tier?: LeanProofTier;
  impact?: string;
  cause?: string;
  minimal_fix?: string;
  verify_cmd?: string;
  bytes?: number;
  chain?: string[];
  evidence?: Record<string, unknown>;
}

export interface LeanScanOptions { deep?: boolean }
export interface FindingBatch { findings: LeanFinding[]; cards: RootCauseCard[]; meta?: Record<string, unknown> }

export function formatBytes(bytes: number): string {
  const value = Math.max(0, Number.isFinite(bytes) ? bytes : 0);
  if (value < 1024) return `${Math.round(value)} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  if (value < 1024 * 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MB`;
  return `${(value / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatPercent(part: number, total: number): string {
  if (!total || total <= 0) return '0.0%';
  return `${((part / total) * 100).toFixed(1)}%`;
}

export function stableCardId(type: string, seed: string): string {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `lean-${type}-${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

export function shellQuote(value: string): string {
  return /^[A-Za-z0-9_./:=@-]+$/.test(value) ? value : `'${value.replace(/'/g, `'\\''`)}'`;
}

export function normalizePath(value: string): string {
  return value.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+/g, '/');
}

export function lineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1);
  return starts;
}

export function lineAt(starts: number[], offset: number): number {
  let low = 0;
  let high = starts.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (starts[mid] <= offset) low = mid + 1;
    else high = mid;
  }
  return low;
}

export function stripCommentsKeepingOffsets(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:])\/\/[^\n]*/g, (match, prefix: string) => prefix + match.slice(prefix.length).replace(/[^\n]/g, ' '));
}

export function cleanValue(value: string, limit = 300): string {
  return value.replace(/\s+/g, ' ').trim().slice(0, limit);
}
