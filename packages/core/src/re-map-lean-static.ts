import { basename, extname } from 'node:path';
import {
  cleanValue, formatBytes, formatPercent, stableCardId, shellQuote,
  type FindingBatch, type LeanFinding, type LeanProofTier, type RootCauseCard,
} from './re-map-lean-types.js';
import {
  analyzeBootGraph, isJavaScriptPath, isReferenceTextPath,
  type BootGraphResult, type StaticBundle,
} from './re-map-lean-bundle.js';

export interface DuplicatePackage {
  name: string;
  copies: Array<{ root: string; bytes: number; version?: string }>;
  totalBytes: number;
  redundantBytes: number;
}

export interface PayloadAuditResult {
  totalPayloadBytes: number;
  duplicatePackages: DuplicatePackage[];
  duplicatePackageBytes: number;
  duplicatePackageRedundantBytes: number;
  sourceMapBytes: number;
  sourceMapCount: number;
  unreferencedLocaleBytes: number;
  unreferencedLocaleFiles: string[];
  unreferencedAssetBytes: number;
  unreferencedAssetFiles: string[];
  oversizedBlobs: Array<{ path: string; bytes: number }>;
}

export interface StaticLayerResult extends FindingBatch {
  boot: BootGraphResult;
  payload: PayloadAuditResult;
}

const ASSET_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.ico', '.woff', '.woff2', '.ttf', '.otf', '.mp3', '.mp4', '.webm', '.wav', '.wasm', '.bin', '.dat', '.pak']);
const CODE_EXTENSIONS = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.json', '.html', '.htm', '.css', '.map', '.md', '.txt']);
const LIFECYCLE_EVENTS = new Set(['ready', 'activate', 'window-all-closed', 'before-quit', 'will-quit', 'quit', 'exit', 'disconnect', 'SIGINT', 'SIGTERM', 'uncaughtException', 'unhandledRejection', 'open-file', 'open-url', 'second-instance', 'certificate-error', 'web-contents-created', 'browser-window-created']);

function packageInfo(path: string): { name: string; root: string } | null {
  const parts = path.split('/');
  let last = -1;
  for (let i = 0; i < parts.length; i++) if (parts[i] === 'node_modules') last = i;
  if (last < 0 || last + 1 >= parts.length) return null;
  const scoped = parts[last + 1].startsWith('@');
  const end = scoped ? last + 3 : last + 2;
  if (end > parts.length) return null;
  const name = parts.slice(last + 1, end).join('/');
  return { name, root: parts.slice(0, end).join('/') };
}

async function readReferenceCorpus(bundle: StaticBundle): Promise<string> {
  const chunks: string[] = [];
  let budget = 16 * 1024 * 1024;
  const candidates = bundle.entries
    .filter((entry) => isReferenceTextPath(entry.path) && !entry.path.split('/').includes('node_modules'))
    .sort((a, b) => a.path.localeCompare(b.path));
  for (const entry of candidates) {
    if (budget <= 0) break;
    if (entry.size > 1024 * 1024) continue;
    const text = await bundle.readText(entry.path, Math.min(entry.size, 512 * 1024, budget));
    if (!text) continue;
    budget -= Buffer.byteLength(text);
    chunks.push(text);
  }
  return chunks.join('\n');
}

async function auditPayload(bundle: StaticBundle): Promise<PayloadAuditResult> {
  const totalPayloadBytes = bundle.totalPayloadBytes;
  const packageBytes = new Map<string, { name: string; root: string; bytes: number }>();
  for (const entry of bundle.entries) {
    const info = packageInfo(entry.path);
    if (!info) continue;
    const existing = packageBytes.get(info.root);
    if (existing) existing.bytes += entry.size;
    else packageBytes.set(info.root, { ...info, bytes: entry.size });
  }
  const byName = new Map<string, Array<{ root: string; bytes: number; version?: string }>>();
  for (const pkg of packageBytes.values()) {
    const list = byName.get(pkg.name) ?? [];
    list.push({ root: pkg.root, bytes: pkg.bytes });
    byName.set(pkg.name, list);
  }
  const duplicatePackages: DuplicatePackage[] = [];
  for (const [name, copies] of byName) {
    if (copies.length < 2) continue;
    for (const copy of copies) {
      const pkgText = await bundle.readText(`${copy.root}/package.json`, 64 * 1024);
      if (!pkgText) continue;
      try { copy.version = String(JSON.parse(pkgText).version ?? ''); } catch { /* version unknown */ }
    }
    const totalBytes = copies.reduce((sum, copy) => sum + copy.bytes, 0);
    const largest = Math.max(...copies.map((copy) => copy.bytes));
    duplicatePackages.push({ name, copies: copies.sort((a, b) => b.bytes - a.bytes), totalBytes, redundantBytes: totalBytes - largest });
  }
  duplicatePackages.sort((a, b) => b.redundantBytes - a.redundantBytes || a.name.localeCompare(b.name));

  const sourceMaps = bundle.entries.filter((entry) => /\.map$/i.test(entry.path));
  const sourceMapBytes = sourceMaps.reduce((sum, entry) => sum + entry.size, 0);

  const corpus = await readReferenceCorpus(bundle);
  const unreferencedLocaleFiles: string[] = [];
  let unreferencedLocaleBytes = 0;
  const unreferencedAssetFiles: string[] = [];
  let unreferencedAssetBytes = 0;
  for (const entry of bundle.entries) {
    const lower = entry.path.toLowerCase();
    const ext = extname(lower);
    const inLocaleDir = /(?:^|\/)(?:locales?|i18n)\//.test(lower);
    if (inLocaleDir && !entry.path.includes('node_modules') && ['.json', '.js', '.mjs', '.cjs', '.yml', '.yaml'].includes(ext)) {
      const name = basename(entry.path);
      const code = basename(entry.path, ext);
      const referenced = corpus.includes(entry.path) || corpus.includes(name) || corpus.includes(`'${code}'`) || corpus.includes(`"${code}"`);
      if (!referenced) {
        unreferencedLocaleFiles.push(entry.path);
        unreferencedLocaleBytes += entry.size;
      }
      continue;
    }
    const inAssetDir = /(?:^|\/)(?:assets?|images?|img|fonts?|media|static|icons?)\//.test(lower);
    if (inAssetDir && !entry.path.includes('node_modules') && ASSET_EXTENSIONS.has(ext)) {
      const name = basename(entry.path);
      const referenced = corpus.includes(entry.path) || corpus.includes(name);
      if (!referenced) {
        unreferencedAssetFiles.push(entry.path);
        unreferencedAssetBytes += entry.size;
      }
    }
  }
  const oversizedBlobs = bundle.entries
    .filter((entry) => entry.size >= 1024 * 1024 && !CODE_EXTENSIONS.has(extname(entry.path).toLowerCase()))
    .sort((a, b) => b.size - a.size)
    .slice(0, 10)
    .map((entry) => ({ path: entry.path, bytes: entry.size }));
  return {
    totalPayloadBytes,
    duplicatePackages,
    duplicatePackageBytes: duplicatePackages.reduce((sum, pkg) => sum + pkg.totalBytes, 0),
    duplicatePackageRedundantBytes: duplicatePackages.reduce((sum, pkg) => sum + pkg.redundantBytes, 0),
    sourceMapBytes,
    sourceMapCount: sourceMaps.length,
    unreferencedLocaleBytes,
    unreferencedLocaleFiles,
    unreferencedAssetBytes,
    unreferencedAssetFiles,
    oversizedBlobs,
  };
}

function payloadFindings(audit: PayloadAuditResult, baseCommand: string, targetPath: string): FindingBatch {
  const findings: LeanFinding[] = [];
  const cards: RootCauseCard[] = [];
  const percentage = (bytes: number) => formatPercent(bytes, audit.totalPayloadBytes);
  const verify = `${baseCommand} --lean --force`;
  const add = (type: string, severity: 'high' | 'medium' | 'low', title: string, impact: string, cause: string, minimalFix: string, extra: Partial<LeanFinding> = {}, score = 0, proof: LeanProofTier = 'STATIC_CAUSAL') => {
    const id = stableCardId(type, `${title}\0${cause}`);
    findings.push({
      category: 'lean-deps', path: cause.split(' ')[0] || '.', line: 0,
      value: title, severity, hint: minimalFix, id, type, layer: 1, proof_tier: proof,
      impact, cause, minimal_fix: minimalFix, verify_cmd: verify, ...extra,
    });
    cards.push({ id, title, proof_tier: proof ?? 'STATIC_CAUSAL', impact, cause, minimal_fix: minimalFix, verify_cmd: verify, severity, layer: 1, score });
  };

  if (audit.duplicatePackages.length) {
    const top = audit.duplicatePackages.slice(0, 4);
    const copies = top.reduce((sum, pkg) => sum + pkg.copies.length, 0);
    const cause = top.map((pkg) => `${pkg.name}×${pkg.copies.length} [${pkg.copies.map((c) => `${c.root}${c.version ? `@${c.version}` : ''} (${formatBytes(c.bytes)})`).join(', ')}]`).join('; ');
    const impact = `${formatBytes(audit.duplicatePackageRedundantBytes)} redundant across ${copies} duplicate package copies (${formatBytes(audit.duplicatePackageBytes)} total, ${percentage(audit.duplicatePackageBytes)} of payload)`;
    add('duplicate-packages', 'high', `Duplicate package copies waste ${formatBytes(audit.duplicatePackageRedundantBytes)}`, impact, cause, `Deduplicate ${top.map((pkg) => pkg.name).join(', ')} to a single resolved version or exclude duplicate node_modules trees`, { bytes: audit.duplicatePackageRedundantBytes, evidence: { duplicatePackages: top } }, audit.duplicatePackageRedundantBytes / 1024);
  }
  if (audit.sourceMapCount) {
    const impact = `${formatBytes(audit.sourceMapBytes)} of shipped source maps (${audit.sourceMapCount} .map file(s), ${percentage(audit.sourceMapBytes)} of payload)`;
    add('shipped-sourcemaps', 'medium', `Release ships ${formatBytes(audit.sourceMapBytes)} of .map source maps`, impact, `${audit.sourceMapCount} *.map entries under ${targetPath}`, 'Strip *.map files from release .asar (electron-builder: files exclude "**/*.map")', { bytes: audit.sourceMapBytes, evidence: { count: audit.sourceMapCount } }, audit.sourceMapBytes / 1024);
  }
  if (audit.unreferencedLocaleFiles.length) {
    const impact = `${formatBytes(audit.unreferencedLocaleBytes)} across ${audit.unreferencedLocaleFiles.length} locale file(s) (${percentage(audit.unreferencedLocaleBytes)} of payload)`;
    add('unreferenced-locales', 'medium', `Unreferenced locale payload: ${formatBytes(audit.unreferencedLocaleBytes)}`, impact, `${audit.unreferencedLocaleFiles.slice(0, 5).join(', ')}${audit.unreferencedLocaleFiles.length > 5 ? `, +${audit.unreferencedLocaleFiles.length - 5} more` : ''}`, 'Drop unused locales from the packaged locale set or load them lazily per selected language', { bytes: audit.unreferencedLocaleBytes, evidence: { files: audit.unreferencedLocaleFiles.slice(0, 20) } }, audit.unreferencedLocaleBytes / 1024, 'STATIC_HYPOTHESIS');
  }
  if (audit.unreferencedAssetFiles.length) {
    const impact = `${formatBytes(audit.unreferencedAssetBytes)} across ${audit.unreferencedAssetFiles.length} asset file(s) (${percentage(audit.unreferencedAssetBytes)} of payload)`;
    add('unreferenced-assets', 'medium', `Unreferenced static assets: ${formatBytes(audit.unreferencedAssetBytes)}`, impact, `${audit.unreferencedAssetFiles.slice(0, 5).join(', ')}${audit.unreferencedAssetFiles.length > 5 ? `, +${audit.unreferencedAssetFiles.length - 5} more` : ''}`, 'Remove unreferenced assets from the release payload or load them from CDN/on-demand', { bytes: audit.unreferencedAssetBytes, evidence: { files: audit.unreferencedAssetFiles.slice(0, 20) } }, audit.unreferencedAssetBytes / 1024, 'STATIC_HYPOTHESIS');
  }
  if (audit.oversizedBlobs.length) {
    const top = audit.oversizedBlobs[0];
    const total = audit.oversizedBlobs.reduce((sum, blob) => sum + blob.bytes, 0);
    const impact = `${formatBytes(total)} in ${audit.oversizedBlobs.length} embedded blob(s); largest ${top.path} is ${formatBytes(top.bytes)} (${percentage(top.bytes)} of payload)`;
    add('oversized-blobs', 'medium', `Oversized embedded blob ${basename(top.path)}: ${formatBytes(top.bytes)}`, impact, top.path, `Ship ${basename(top.path)} unpacked/on-demand or compress/strip it from the embedded payload`, { bytes: total, evidence: { blobs: audit.oversizedBlobs } }, total / 1024);
  }
  return { findings, cards };
}

function bootFindings(boot: BootGraphResult, baseCommand: string, targetPath: string): FindingBatch {
  const findings: LeanFinding[] = [];
  const cards: RootCauseCard[] = [];
  if (!boot.loaded.length) return { findings, cards };
  const verify = `${baseCommand} --lean --force`;
  const top = boot.topChains[0];
  const chainText = top ? top.chain.join(' → ') : boot.entrypoints[0] ?? 'entrypoint';
  const summaryId = stableCardId('boot-dag', `${chainText}\0${boot.totalBytes}`);
  const summaryImpact = `${formatBytes(boot.totalBytes)} parsed before ready across ${boot.loaded.length} eagerly loaded file(s)`;
  findings.push({
    category: 'lean-deps', path: boot.entrypoints[0] ?? '.', line: 0,
    value: `boot path loads ${boot.loaded.length} files (${formatBytes(boot.totalBytes)}) before first frame`,
    severity: boot.totalBytes > 1024 * 1024 ? 'high' : 'medium', hint: 'Defer non-critical imports behind user action or dynamic import()',
    id: summaryId, type: 'boot-path-dag', layer: 1, proof_tier: 'STATIC_CAUSAL',
    impact: summaryImpact, cause: chainText, minimal_fix: 'Defer the heaviest non-critical import behind a click/route or dynamic import()',
    verify_cmd: verify, bytes: boot.totalBytes, chain: top?.chain, evidence: { entrypoints: boot.entrypoints, loaded: boot.loaded.length },
  });
  cards.push({
    id: summaryId, title: `Eager boot path parses ${formatBytes(boot.totalBytes)} before first frame`,
    proof_tier: 'STATIC_CAUSAL', impact: summaryImpact, cause: chainText,
    minimal_fix: 'Defer the heaviest non-critical import behind a click/route or dynamic import()',
    verify_cmd: verify, severity: boot.totalBytes > 1024 * 1024 ? 'high' : 'medium', layer: 1, score: boot.totalBytes / 1024 + 100,
  });
  const seen = new Set<string>([summaryId]);
  for (const candidate of boot.topChains.slice(0, 4)) {
    if (candidate.chain.length < 2 || candidate.bytes <= 0) continue;
    const leaf = candidate.chain[candidate.chain.length - 1];
    const key = stableCardId('boot-chain', `${candidate.chain.join('>')}\0${candidate.bytes}`);
    if (seen.has(key)) continue;
    seen.add(key);
    const impact = `${formatBytes(candidate.bytes)} parsed eagerly through ${candidate.chain.length}-file chain (${formatBytes(candidate.bytes - (boot.loaded.find((n) => n.path === leaf)?.bytes ?? 0))} parent path + ${formatBytes(boot.loaded.find((n) => n.path === leaf)?.bytes ?? 0)} leaf)`;
    findings.push({
      category: 'lean-deps', path: leaf, line: 0,
      value: `heavy eager import chain ends at ${leaf} (${formatBytes(candidate.bytes)})`,
      severity: candidate.bytes > 512 * 1024 ? 'high' : 'medium', hint: `Dynamically import ${basename(leaf)} after first frame`,
      id: key, type: 'boot-chain', layer: 1, proof_tier: 'STATIC_CAUSAL',
      impact, cause: candidate.chain.join(' → '), minimal_fix: `Defer import of ${basename(leaf)} behind a click/route or dynamic import()`,
      verify_cmd: verify, bytes: candidate.bytes, chain: candidate.chain,
    });
    cards.push({
      id: key, title: `Eager import chain ${candidate.chain[0]} → ${basename(leaf)} loads ${formatBytes(candidate.bytes)}`,
      proof_tier: 'STATIC_CAUSAL', impact, cause: candidate.chain.join(' → '),
      minimal_fix: `Defer import of ${basename(leaf)} behind a click/route or dynamic import()`,
      verify_cmd: verify, severity: candidate.bytes > 512 * 1024 ? 'high' : 'medium', layer: 1, score: candidate.bytes / 1024,
    });
  }
  return { findings, cards };
}

function trapFindings(bundle: StaticBundle, boot: BootGraphResult, baseCommand: string): Promise<FindingBatch> {
  const findings: LeanFinding[] = [];
  const cards: RootCauseCard[] = [];
  const verify = `${baseCommand} --lean --force`;
  const bootNodes = boot.loaded.filter((node) => isJavaScriptPath(node.path));
  const emitted = new Set<string>();

  return (async () => {
    let totalWindowsAcrossBoot = 0;
    const bootTexts = new Map<string, { text: string; sanitized: string }>();
    for (const node of bootNodes) {
      const text = await bundle.readText(node.path);
      if (text === undefined) continue;
      const sanitized = stripCommentsKeepingOffsets(text);
      bootTexts.set(node.path, { text, sanitized });
      totalWindowsAcrossBoot += sanitized.match(/\bnew\s+BrowserWindow\s*\(/g)?.length ?? 0;
    }
    for (const node of bootNodes) {
      const loaded = bootTexts.get(node.path);
      if (!loaded) continue;
      const { sanitized } = loaded;
      const starts = lineStartsFor(loaded.text);
      const lineOf = (offset: number) => lineAtFor(starts, offset);
      const chain = node.chain.join(' → ');
      const causeAt = (line: number) => `${chain} (${node.path}:${line})`;
      const collect = (pattern: RegExp, limit = 80) => {
        pattern.lastIndex = 0;
        const found: Array<{ index: number; line: number; match: RegExpExecArray }> = [];
        let match: RegExpExecArray | null;
        while ((match = pattern.exec(sanitized)) !== null && found.length < limit) {
          found.push({ index: match.index, line: lineOf(match.index), match });
        }
        return found;
      };
      const add = (
        type: string,
        category: LeanFinding['category'],
        line: number,
        value: string,
        severity: 'high' | 'medium' | 'low',
        impact: string,
        minimalFix: string,
        proof: LeanProofTier,
        score: number,
        evidence?: Record<string, unknown>,
      ) => {
        const dedupe = `${node.path}\u0000${type}`;
        if (emitted.has(dedupe) || findings.length >= 5000) return;
        emitted.add(dedupe);
        const id = stableCardId(type, dedupe);
        const title = cleanValue(value, 140);
        findings.push({
          category, path: node.path, line, value: cleanValue(value, 280), severity, hint: minimalFix,
          id, type, layer: 1, proof_tier: proof, impact, cause: causeAt(line), minimal_fix: minimalFix,
          verify_cmd: verify, chain: node.chain, ...(evidence ? { evidence } : {}),
        });
        if (cards.length < 500) cards.push({
          id, title, proof_tier: proof, impact, cause: causeAt(line), minimal_fix: minimalFix,
          verify_cmd: verify, severity, layer: 1, score,
        });
      };
      const counts = (values: string[]) => {
        const map = new Map<string, number>();
        for (const value of values) map.set(value, (map.get(value) ?? 0) + 1);
        return [...map.entries()].map(([name, count]) => `${name}×${count}`).join(', ');
      };

      // Blocking synchronous fs I/O on the eager boot path, aggregated per module.
      const fsCalls = collect(/\b(readFileSync|readdirSync|statSync|lstatSync|existsSync)\s*\(/g);
      if (fsCalls.length) {
        const first = fsCalls[0];
        add('blocking-boot-io', 'lean-memory', first.line,
          `Blocking synchronous fs I/O on boot path (${fsCalls.length} call(s): ${counts(fsCalls.map((c) => c.match[1]))})`,
          'high',
          `${fsCalls.length} synchronous fs call(s) on the eager boot path block the main thread from ${formatBytes(node.bytes)} boot-loaded module ${node.path}`,
          'Replace readFileSync/readdirSync/statSync/existsSync with async fs/promises on the startup path or cache the result off-thread',
          'STATIC_CAUSAL', 4000 + fsCalls.length * 50,
          { callsites: fsCalls.slice(0, 20).map((c) => ({ line: c.line, api: c.match[1] })) });
      }

      // Synchronous process execution on boot path (blocking I/O hazard).
      const syncSpawns = collect(/\b(execSync|execFileSync|spawnSync)\s*\(/g);
      if (syncSpawns.length) {
        const first = syncSpawns[0];
        add('sync-process-spawn', 'lean-process', first.line,
          `Synchronous process launch on boot path (${syncSpawns.length} call(s): ${counts(syncSpawns.map((c) => c.match[1]))})`,
          'high',
          `${syncSpawns.length} synchronous helper execution(s) block startup from ${formatBytes(node.bytes)} boot-loaded module ${node.path}`,
          'Use async spawn/execFile and defer until the feature is actually needed',
          'STATIC_CAUSAL', 4500 + syncSpawns.length * 50,
          { callsites: syncSpawns.slice(0, 20).map((c) => ({ line: c.line, api: c.match[1] })) });
      }

      // Synchronous IPC round-trips, aggregated per file.
      const syncIpc = collect(/\.sendSync\s*\(/g);
      if (syncIpc.length) {
        const first = syncIpc[0];
        add('sync-ipc', 'lean-process', first.line,
          `${syncIpc.length} synchronous ipcRenderer.sendSync() call(s) on boot path (${node.path})`,
          'high',
          `${syncIpc.length} renderer→main synchronous round-trip(s) block the renderer during startup`,
          'Switch to ipcRenderer.invoke()/ipcMain.handle() and await the result asynchronously',
          'STATIC_CAUSAL', 5000 + syncIpc.length * 40,
          { lines: [...new Set(syncIpc.map((c) => c.line))].slice(0, 30) });
      }

      const remote = collect(/(?:require\s*\(\s*['"]@electron\/remote['"]|from\s+['"]@electron\/remote['"])/g);
      if (remote.length) {
        add('electron-remote', 'lean-process', remote[0].line,
          '@electron/remote bridge loaded on boot path',
          'high',
          `1 synchronous remote bridge import reachable from boot entry (${formatBytes(node.bytes)} module ${node.path})`,
          'Remove @electron/remote and expose specific IPC handlers through preload contextBridge',
          'STATIC_CAUSAL', 4800);
      }

      // Uncleaned listeners on boot path, one card per module with event list.
      const listeners = collect(/\.(?:on|addListener)\s*\(\s*(['"`])([^'"`]+)\1/g)
        .filter((c) => !LIFECYCLE_EVENTS.has(c.match[2]))
        .filter((c) => {
          const escaped = c.match[2].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const cleanup = new RegExp(`\\.(?:off|removeListener)\\s*\\(\\s*['"\`]${escaped}['"\`]|\\.removeAllListeners\\s*\\(`).test(sanitized);
          return !cleanup;
        });
      if (listeners.length) {
        const events = [...new Set(listeners.map((c) => c.match[2]))];
        add('uncleaned-listener', 'lean-memory', listeners[0].line,
          `Uncleaned listener(s) on boot path: ${events.slice(0, 5).join(', ')}${events.length > 5 ? ` (+${events.length - 5} more)` : ''}`,
          'medium',
          `${listeners.length} listener registration(s) for ${events.length} event(s) from boot module ${node.path} have no matching .off/.removeListener cleanup in the same file`,
          'Call .off(event, handler) or .removeListener(...) when the window/component closes',
          'STATIC_HYPOTHESIS', 2500,
          { events: events.slice(0, 20), lines: [...new Set(listeners.map((c) => c.line))].slice(0, 20) });
      }

      // Uncleaned timers that stay alive after first frame.
      const intervals = collect(/\bsetInterval\s*\(\s*[^,]{0,120},\s*([0-9_]+)/g);
      const hasIntervalCleanup = /\bclearInterval\s*\(/.test(sanitized);
      if (intervals.length && !hasIntervalCleanup) {
        const specs = intervals
          .map((c) => ({ line: c.line, ms: parseInt(c.match[1].replace(/_/g, ''), 10) }))
          .filter((item) => Number.isFinite(item.ms) && item.ms > 0);
        if (specs.length) {
          const rates = [...new Set(specs.map((item) => item.ms))].sort((a, b) => a - b);
          const wakeups = rates.reduce((sum, ms) => sum + Math.max(1, Math.round(60000 / ms)), 0);
          add('uncleaned-timer', 'lean-timers', specs[0].line,
            `Uncleaned setInterval() on boot path (${specs.length} timer(s): ${rates.map((ms) => `${ms}ms`).join(', ')})`,
            'high',
            `${specs.length} interval(s) scheduled before first frame fire ~${wakeups} wakeups/min with no clearInterval() in ${node.path}`,
            'Start the interval on user action, or clear it with clearInterval(id) on close/unmount',
            'STATIC_CAUSAL', 3500 + specs.length * 50,
            { intervals: specs.slice(0, 20), wakeups_per_min: wakeups });
        }
      }

      // Eager helper processes and utility processes, aggregated per module.
      const helpers = collect(/(?<![.\w$])(spawn|exec|execFile|fork)\s*\(/g);
      if (helpers.length) {
        add('eager-helper-spawn', 'lean-process', helpers[0].line,
          `Eager helper process launch on boot path (${helpers.length} call(s): ${counts(helpers.map((c) => c.match[1]))})`,
          'high',
          `${helpers.length} helper process launch(es) reachable eagerly from ${formatBytes(node.bytes)} boot-loaded module ${node.path}`,
          'Defer spawn/exec/fork until the user action/feature needs the helper, then spawn on demand',
          'STATIC_CAUSAL', 4200 + helpers.length * 40,
          { callsites: helpers.slice(0, 20).map((c) => ({ line: c.line, api: c.match[1] })) });
      }
      const utilities = collect(/\bnew\s+UtilityProcess\s*\(/g);
      if (utilities.length) {
        add('eager-utility-process', 'lean-process', utilities[0].line,
          `Eager new UtilityProcess() on boot path (${utilities.length} call(s))`,
          'high',
          `${utilities.length} utility process(es) spawned before first frame from ${formatBytes(node.bytes)} boot module ${node.path}`,
          'Spawn UtilityProcess on demand and kill it when idle',
          'STATIC_CAUSAL', 4500 + utilities.length * 40);
      }

      // Multi-window or top-level window eagerness.
      const windowMatches = collect(/\bnew\s+BrowserWindow\s*\(/g, 20);
      if (windowMatches.length && (windowMatches.length > 1 || totalWindowsAcrossBoot > 1 || node.chain.length > 1)) {
        add('eager-window', 'lean-process', windowMatches[0].line,
          `Eager BrowserWindow creation on boot path (${windowMatches.length} in module, ${totalWindowsAcrossBoot} across boot)`,
          'medium',
          `${windowMatches.length} BrowserWindow construction(s) in boot module (${totalWindowsAcrossBoot} total before first frame)`,
          'Create only the primary window during startup; defer secondary windows until a click/IPC request',
          'STATIC_CAUSAL', 3000);
      }

      // Startup config setters likely to wake helpers/login items.
      const configs = collect(/\bapp\.(setLoginItemSettings|setAsDefaultProtocolClient|setUserTasks|disableHardwareAcceleration)\s*\(|commandLine\.appendSwitch\s*\(/g);
      if (configs.length) {
        add('startup-config-side-effect', 'lean-process', configs[0].line,
          `Startup config side effect(s) on boot path: ${configs.length} call(s) in ${node.path}`,
          'medium',
          `${configs.length} startup configuration setter(s) execute before first frame from ${node.path}`,
          'Apply this setting only after first window/usability or when the user opts in',
          'STATIC_HYPOTHESIS', 2000);
      }
    }
    return { findings, cards };
  })();
}

function lineStartsFor(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1);
  return starts;
}

function lineAtFor(starts: number[], offset: number): number {
  let low = 0;
  let high = starts.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (starts[mid] <= offset) low = mid + 1;
    else high = mid;
  }
  return low;
}

function stripCommentsKeepingOffsets(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:])\/\/[^\n]*/g, (match, prefix: string) => prefix + match.slice(prefix.length).replace(/[^\n]/g, ' '));
}

export async function analyzeStaticLayer(bundle: StaticBundle, targetPath: string, baseCommand: string): Promise<StaticLayerResult> {
  const boot = await analyzeBootGraph(bundle);
  const payload = await auditPayload(bundle);
  const bootBatch = bootFindings(boot, baseCommand, targetPath);
  const payloadBatch = payloadFindings(payload, baseCommand, targetPath);
  const traps = await trapFindings(bundle, boot, baseCommand);
  const findings = [...bootBatch.findings, ...payloadBatch.findings, ...traps.findings];
  const cards = [...bootBatch.cards, ...payloadBatch.cards, ...traps.cards];
  return { findings, cards, boot, payload };
}
