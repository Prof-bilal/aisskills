import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { access, appendFile, writeFile } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import type { ReMapManifest, ReWorkspace } from './re.js';

// Hand-off from the cheap `aiskills re map` pass to the deeper REA analyzer.
// The map always completes first; a missing or failing `rea` never throws here.

export type ReaSemanticMode = 'structure-only' | 'complete';
export const REA_SEMANTIC_MODES: ReaSemanticMode[] = ['structure-only', 'complete'];
const REA_TIMEOUT_MS = 120_000;
const REA_MAX_BUFFER = 64 * 1024 * 1024;
const REA_INSTALL_HINT = 'Install REA with `npm i -g rea-agents`, or run it with `npx rea-agents`. Set AI_SKILLS_REA_BINARY to use a custom binary.';

export interface ReaSummary {
  browser_windows: number;
  context_bridge_apis: number;
  ipc_channels: number;
  paired: number;
  unpaired: number;
  dynamic: number;
  elapsed_ms: number;
}

export interface ReaHandoffResult {
  available: boolean;
  binary: string | null;
  mode: ReaSemanticMode;
  command: string | null;
  summary: ReaSummary | null;
  summary_file: string | null;
  install_hint: string | null;
  error: string | null;
  elapsed_ms: number;
}

async function isExecutable(path: string): Promise<boolean> {
  try { await access(path, constants.X_OK); return true; } catch { return false; }
}

/** Resolve the REA binary from AI_SKILLS_REA_BINARY, then from PATH. */
export async function findReaBinary(): Promise<string | null> {
  const override = process.env.AI_SKILLS_REA_BINARY?.trim();
  if (override) return (await isExecutable(override)) ? override : null;
  const names = process.platform === 'win32' ? ['rea.exe', 'rea.cmd', 'rea'] : ['rea'];
  for (const dir of (process.env.PATH ?? '').split(delimiter).filter(Boolean)) {
    for (const name of names) {
      const candidate = join(dir, name);
      if (await isExecutable(candidate)) return candidate;
    }
  }
  return null;
}

function count(value: unknown): number {
  if (Array.isArray(value)) return value.length;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (value && typeof value === 'object') return Object.keys(value as Record<string, unknown>).length;
  return 0;
}

function pick(source: Record<string, any>, keys: string[]): unknown {
  for (const key of keys) if (source?.[key] !== undefined && source[key] !== null) return source[key];
  return undefined;
}

function asNumber(value: unknown): number {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

/** Pull the fields we report out of REA's JSON, tolerating a few output shapes. */
export function summarizeReaOutput(input: unknown): ReaSummary {
  const root = (input && typeof input === 'object' ? input : {}) as Record<string, any>;
  const layers: Record<string, any>[] = [root];
  for (const key of ['summary', 'result', 'normalized_result']) {
    const value = root[key];
    if (value && typeof value === 'object') layers.push(value);
  }
  const normalized = layers.map((layer) => layer.normalized_result).find((value) => value && typeof value === 'object');
  if (normalized && typeof normalized === 'object') {
    layers.push(normalized);
    if (normalized.summary && typeof normalized.summary === 'object') layers.push(normalized.summary);
  }
  // Real REA envelopes carry Electron facts under ...normalized_result.summary.electron.
  const electron = layers.map((layer) => layer.electron).find((value) => value && typeof value === 'object');
  const elapsed = layers.map((layer) => pick(layer, ['elapsedMs', 'elapsed_ms', 'elapsed'])).find((value) => value !== undefined);
  if (electron) {
    const ipc = (electron.ipc && typeof electron.ipc === 'object' ? electron.ipc : {}) as Record<string, any>;
    return {
      browser_windows: asNumber(pick(electron, ['browser_windows', 'browserWindows', 'windows'])),
      context_bridge_apis: asNumber(pick(electron, ['context_bridge_apis', 'contextBridgeApis', 'contextBridge'])),
      ipc_channels: asNumber(pick(ipc, ['literal_channels', 'channels', 'operations'])),
      paired: asNumber(pick(ipc, ['paired_renderer_transmissions', 'paired'])),
      unpaired: asNumber(pick(ipc, ['unpaired_literal_renderer_transmissions', 'unpaired'])),
      dynamic: asNumber(pick(ipc, ['dynamic_channel_operations', 'dynamic'])),
      elapsed_ms: asNumber(elapsed)
    };
  }
  const nested = layers.find((layer) => pick(layer, ['browserWindows', 'browser_windows', 'windows', 'pairing', 'ipcChannels', 'ipc_channels']) !== undefined) ?? root;
  const pairing = (pick(nested, ['pairing', 'ipcPairing', 'ipc_pairing']) ?? {}) as Record<string, any>;
  const ipc = pick(nested, ['ipcChannels', 'ipc_channels', 'ipc']);
  return {
    browser_windows: count(pick(nested, ['browserWindows', 'browser_windows', 'windows'])),
    context_bridge_apis: count(pick(nested, ['contextBridgeApis', 'context_bridge_apis', 'contextBridge', 'bridges'])),
    ipc_channels: ipcChannelCount(ipc),
    paired: asNumber(pick(pairing, ['paired']) ?? pick(nested, ['paired'])),
    unpaired: asNumber(pick(pairing, ['unpaired']) ?? pick(nested, ['unpaired'])),
    dynamic: asNumber(pick(pairing, ['dynamic']) ?? pick(nested, ['dynamic'])),
    elapsed_ms: asNumber(elapsed)
  };
}

function ipcChannelCount(value: unknown): number {
  if (value && typeof value === 'object' && !Array.isArray(value) && 'channels' in (value as Record<string, unknown>)) return count((value as Record<string, unknown>).channels);
  return count(value);
}

function shellQuote(value: string): string {
  return /^[A-Za-z0-9_./:=@-]+$/.test(value) ? value : `'${value.replace(/'/g, `'\\''`)}'`;
}

function execFileAsync(binary: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(binary, args, { timeout: REA_TIMEOUT_MS, maxBuffer: REA_MAX_BUFFER, windowsHide: true }, (error, stdout, stderr) => {
      if (error) reject(Object.assign(error, { stdout, stderr }));
      else resolve(stdout);
    });
  });
}

/**
 * Run `rea analyze-javascript-application` for a completed map, save its JSON output,
 * and append a short deep-summary block to map.md.
 */
export async function runReaHandoff(workspace: ReWorkspace, manifest: ReMapManifest, options: { mode?: ReaSemanticMode } = {}): Promise<ReaHandoffResult> {
  const startedAt = performance.now();
  const mode: ReaSemanticMode = options.mode ?? 'complete';
  const binary = await findReaBinary();
  if (!binary) {
    return { available: false, binary: null, mode, command: null, summary: null, summary_file: null, install_hint: REA_INSTALL_HINT, error: 'REA binary not found on PATH or in AI_SKILLS_REA_BINARY.', elapsed_ms: performance.now() - startedAt };
  }
  const args = [
    'analyze-javascript-application', workspace.manifest.sample.path,
    ...manifest.recommended_source_paths.flatMap((path) => ['--source-path', path]),
    '--semantic-analysis', mode, '--json', '--no-retain'
  ];
  const command = [shellQuote(binary), ...args.map(shellQuote)].join(' ');
  const summaryFile = join(workspace.dir, 'rea-summary.json');
  let stdout = '';
  try {
    stdout = await execFileAsync(binary, args);
  } catch (error) {
    const failed = error as Error & { stdout?: string; stderr?: string };
    const output = failed.stdout ?? '';
    let detail = (failed.stderr ?? '').trim().split('\n').filter(Boolean).slice(-3).join(' ').slice(0, 500);
    if (!detail && output.trim()) {
      try {
        const parsed = JSON.parse(output) as { message?: unknown };
        if (typeof parsed.message === 'string') detail = parsed.message.slice(0, 500);
      } catch { detail = output.trim().slice(-500); }
    }
    return {
      available: true, binary, mode, command, summary: null,
      summary_file: null,
      install_hint: detail && /unknown flag/i.test(detail) ? REA_INSTALL_HINT : null,
      error: `${failed.message.trim()}${detail ? `: ${detail}` : ''}${(failed as { killed?: boolean }).killed ? ' (REA timed out)' : ''}`,
      elapsed_ms: performance.now() - startedAt
    };
  }
  let parsed: unknown = null;
  try { parsed = JSON.parse(stdout); } catch { parsed = null; }
  await writeFile(summaryFile, parsed === null ? stdout.trim() + (stdout.trim() ? '\n' : '') : JSON.stringify(parsed, null, 2) + '\n');
  const summary = summarizeReaOutput(parsed);
  if (!summary.elapsed_ms) summary.elapsed_ms = Math.round(performance.now() - startedAt);
  const block = [
    '', '## REA Deep Summary', '',
    `- Command: \`${command}\``,
    `- BrowserWindows: ${summary.browser_windows}`,
    `- contextBridge APIs: ${summary.context_bridge_apis}`,
    `- IPC channels: ${summary.ipc_channels}`,
    `- Pairing: ${summary.paired} paired, ${summary.unpaired} unpaired, ${summary.dynamic} dynamic`,
    `- Elapsed: ${summary.elapsed_ms} ms`,
    `- Raw output: rea-summary.json`, ''
  ].join('\n');
  await appendFile(join(workspace.dir, 'map', 'map.md'), block);
  return { available: true, binary, mode, command, summary: parsed === null ? null : summary, summary_file: summaryFile, install_hint: null, error: parsed === null ? 'REA output was not valid JSON; raw output was saved.' : null, elapsed_ms: performance.now() - startedAt };
}
