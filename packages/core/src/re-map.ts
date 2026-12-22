import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, mkdir, open, readFile, readdir, stat, writeFile, unlink } from 'node:fs/promises';
import { basename, dirname, extname, join, relative, resolve } from 'node:path';
import { cpus } from 'node:os';
import { openReWorkspace, readReManifest, verifySampleUnchanged, type ReMapCheck, type ReMapManifest, type ReMapRow, type ReWorkspace } from './re.js';

const SCANNER_VERSION = '5';
const MAP_DIR = 'map';
const MAX_TEXT_BYTES = 8 * 1024 * 1024;
const MAX_CATEGORY_ROWS = 20_000;
const MAX_RECOMMENDED_SOURCE_PATHS = 25;
const ASAR_TEXT_EXTENSIONS = new Set(['.js', '.mjs', '.cjs', '.ts', '.json', '.html', '.css']);
const LEAN_ENTRY_EXTENSIONS = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx']);
const TEXT_EXTENSIONS = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.html', '.json', '.yaml', '.yml', '.txt', '.md', '.map', '.xml', '.plist', '.toml', '.ini', '.py', '.rs', '.go', '.c', '.h', '.cpp', '.java', '.kt', '.swift', '.sh']);
const PROVIDERS = ['r2', 'rabin2', 'rizin', 'analyzeHeadless', 'ghidra-headless', 'jadx', 'apktool', 'aapt', 'apkanalyzer', 'frida', 'ilspycmd', 'monodis', 'asar', 'objdump', 'llvm-objdump', 'readelf', 'strings', 'file', 'binwalk', 'unblob', 'floss', 'capa', 'strace', 'ltrace', 'gdb', 'rr', 'unsquashfs', 'ubireader_extract_files'];
interface CachedFileScan { signature: string; format: string; rows: ReMapRow[]; uiRows?: ReMapRow[]; uiDeep?: boolean; leanRows?: import('./re-map-lean.js').LeanFinding[]; textScanned: boolean; tooLarge: boolean; packageJson: boolean; malformedPackageJson: boolean; matches: Record<string, number>; electron: boolean; dotnet: boolean; recommended: string[]; }

async function walk(root: string): Promise<string[]> {
  const files: string[] = [];
  async function visit(dir: string): Promise<void> {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (entry.isSymbolicLink() || ['node_modules', '.git', '.ai'].includes(entry.name)) continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) await visit(path);
      else if (entry.isFile()) files.push(path);
    }
  }
  await visit(root);
  return files.sort();
}

function identifyFormat(path: string, bytes: Buffer): string {
  const ext = extname(path).toLowerCase();
  if (bytes.subarray(0, 4).equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46]))) return 'ELF';
  if (bytes.subarray(0, 2).toString() === 'MZ') return 'PE';
  if (bytes.subarray(0, 4).toString() === '\0asm' || ext === '.wasm') return 'WebAssembly';
  if (bytes.subarray(0, 4).toString() === 'PK\x03\x04') return ext === '.apk' ? 'APK/ZIP' : 'ZIP';
  if (ext === '.asar') return 'Electron ASAR';
  if ([[0xfe, 0xed, 0xfa, 0xce], [0xfe, 0xed, 0xfa, 0xcf], [0xce, 0xfa, 0xed, 0xfe], [0xcf, 0xfa, 0xed, 0xfe]].some((magic) => bytes.subarray(0, 4).equals(Buffer.from(magic)))) return 'Mach-O';
  if (['.apk', '.dll', '.exe', '.dylib', '.so', '.bin', '.img', '.fw'].includes(ext)) return `${ext.slice(1).toUpperCase()} (extension hint)`;
  return TEXT_EXTENSIONS.has(ext) ? 'Text/source' : 'Unknown';
}

function executableMetadata(path: string, bytes: Buffer, relativePath: string): ReMapRow[] {
  const rows: ReMapRow[] = [];
  const add = (value: string) => rows.push({ category: 'metadata', path: relativePath, value });
  if (bytes.length >= 20 && bytes.subarray(0, 4).equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46]))) {
    const little = bytes[5] !== 2;
    const machine = little ? bytes.readUInt16LE(18) : bytes.readUInt16BE(18);
    const machineNames: Record<number, string> = { 3: 'x86', 40: 'ARM', 62: 'x86-64', 183: 'AArch64', 243: 'RISC-V' };
    add(`ELF class ${bytes[4] === 2 ? '64-bit' : '32-bit'}; endian ${little ? 'little' : 'big'}; machine ${machineNames[machine] ?? `0x${machine.toString(16)}`}`);
  }
  if (bytes.length >= 64 && bytes.subarray(0, 2).toString() === 'MZ') {
    const peOffset = bytes.readUInt32LE(0x3c);
    if (peOffset + 6 <= bytes.length && bytes.subarray(peOffset, peOffset + 4).toString() === 'PE\0\0') {
      const machine = bytes.readUInt16LE(peOffset + 4);
      const names: Record<number, string> = { 0x14c: 'x86', 0x8664: 'x86-64', 0x1c0: 'ARM', 0xaa64: 'ARM64' };
      add(`PE machine ${names[machine] ?? `0x${machine.toString(16)}`}; sections ${bytes.readUInt16LE(peOffset + 6)}`);
      if (bytes.includes(Buffer.from('BSJB'))) add('.NET metadata signature BSJB present; confirm with a managed-assembly inspector');
    }
  }
  if (bytes.length >= 4 && bytes.subarray(0, 4).equals(Buffer.from([0xfe, 0xed, 0xfa, 0xce]))) add('Mach-O 32-bit big-endian magic');
  if (bytes.length >= 4 && bytes.subarray(0, 4).equals(Buffer.from([0xfe, 0xed, 0xfa, 0xcf]))) add('Mach-O 64-bit big-endian magic');
  if (bytes.length >= 4 && bytes.subarray(0, 4).equals(Buffer.from([0xce, 0xfa, 0xed, 0xfe]))) add('Mach-O 32-bit little-endian magic');
  if (bytes.length >= 4 && bytes.subarray(0, 4).equals(Buffer.from([0xcf, 0xfa, 0xed, 0xfe]))) add('Mach-O 64-bit little-endian magic');
  const signatures: [string, string][] = [['27051956', 'U-Boot uImage'], ['d00dfeed', 'Flattened device tree'], ['68737173', 'SquashFS little-endian'], ['1985', 'Possible JFFS2 marker'], ['55424923', 'UBI marker'], ['070701', 'newc CPIO']];
  const scanLimit = Math.min(bytes.length, 2 * 1024 * 1024);
  for (const [hex, label] of signatures) {
    const needle = Buffer.from(hex, 'hex');
    const offset = bytes.subarray(0, scanLimit).indexOf(needle);
    if (offset >= 0) rows.push({ category: 'signatures', path: relativePath, value: `${label} signature at offset 0x${offset.toString(16)}` });
  }
  if (extname(path).toLowerCase() === '.asar' && bytes.length >= 8) {
    let header: any;
    for (const start of [8, 12, 16, 20]) {
      if (start > bytes.length) continue;
      const jsonLength = bytes.readUInt32LE(start - 4);
      if (jsonLength <= 0 || jsonLength > Math.min(bytes.length - start, 8 * 1024 * 1024)) continue;
      try {
        const candidate = JSON.parse(bytes.subarray(start, start + jsonLength).toString('utf8'));
        if (candidate && typeof candidate.files === 'object') { header = candidate; break; }
      } catch { /* try the next Pickle header layout */ }
    }
    if (header) {
      let entries = 0;
      const visit = (node: any, prefix = '') => {
        for (const [name, entry] of Object.entries(node?.files ?? {}) as [string, any][]) {
          if (rows.length >= 20_000) return;
          const entryPath = prefix ? `${prefix}/${name}` : name;
          rows.push({ category: 'archive', path: relativePath, value: `asar entry ${entryPath}${entry?.unpacked ? ' (unpacked)' : ''}` });
          entries++;
          visit(entry, entryPath);
        }
      };
      visit(header);
      rows.push({ category: 'metadata', path: relativePath, value: `ASAR header parsed; ${entries} entries` });
    } else rows.push({ category: 'signatures', path: relativePath, value: 'ASAR-like archive recognized but its header layout was not parsed' });
  }
  if (bytes.length > 22) {
    const seenZipNames = new Set<string>();
    let localOffset = 0;
    for (let i = 0; i < 20_000 && localOffset + 30 <= bytes.length; i++) {
      if (bytes.readUInt32LE(localOffset) !== 0x04034b50) break;
      const compressedSize = bytes.readUInt32LE(localOffset + 18);
      const nameLength = bytes.readUInt16LE(localOffset + 26);
      const extraLength = bytes.readUInt16LE(localOffset + 28);
      const name = bytes.subarray(localOffset + 30, localOffset + 30 + nameLength).toString('utf8');
      if (!name || localOffset + 30 + nameLength + extraLength > bytes.length) break;
      seenZipNames.add(name);
      rows.push({ category: 'archive', path: relativePath, value: `ZIP local entry ${name}` });
      if (!compressedSize) break;
      localOffset += 30 + nameLength + extraLength + compressedSize;
    }
    const start = Math.max(0, bytes.length - 65_557);
    const eocd = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]), bytes.length - 1);
    if (eocd >= start && eocd + 22 <= bytes.length) {
      const count = bytes.readUInt16LE(eocd + 10);
      let offset = bytes.readUInt32LE(eocd + 16);
      for (let i = 0; i < count && i < 20_000 && offset + 46 <= bytes.length; i++) {
        if (bytes.readUInt32LE(offset) !== 0x02014b50) break;
        const nameLength = bytes.readUInt16LE(offset + 28);
        const extraLength = bytes.readUInt16LE(offset + 30);
        const commentLength = bytes.readUInt16LE(offset + 32);
        const name = bytes.subarray(offset + 46, offset + 46 + nameLength).toString('utf8');
        if (name && !seenZipNames.has(name)) rows.push({ category: 'archive', path: relativePath, value: `ZIP entry ${name}` });
        offset += 46 + nameLength + extraLength + commentLength;
      }
    }
  }
  return rows;
}

async function findProviders(): Promise<{ name: string; path: string }[]> {
  const dirs = (process.env.PATH ?? '').split(process.platform === 'win32' ? ';' : ':').filter(Boolean);
  return (await Promise.all(PROVIDERS.map(async (name) => {
    for (const dir of dirs) {
      const path = join(dir, process.platform === 'win32' ? `${name}.exe` : name);
      try { await access(path); return { name, path }; } catch { /* try next directory */ }
    }
    return undefined;
  }))).filter((provider): provider is { name: string; path: string } => provider !== undefined);
}

const SCAN_PATTERNS: [string, RegExp][] = [
  ['modules', /\/\/#region\s+([^\r\n]+)/g],
  ['ipc', /["'`]([a-z][a-zA-Z0-9_-]*:[a-zA-Z0-9_-]+)["'`]/g],
  ['endpoints', /https?:\/\/[a-zA-Z0-9._~:/?#\[\]@!$&'()*+,;=%-]+/g],
  ['crypto', /(?:\b(?:safeStorage|pbkdf2|scrypt|AES-(?:128|192|256)-(?:GCM|CBC|CTR|ECB)|SHA-(?:1|256|384|512)|Ed25519|ES256|X25519|encrypt|decrypt|keychain|credential(?:s)?)\b|createHash\(['"](?:md5|sha1)['"]\)|createCipheriv|createDecipheriv|aes-(?:128|256)-ecb)/gi],
  ['process', /\b(?:spawn|execFile|execSync|child_process|fork|ProcessBuilder)\b/g],
  ['sandbox', /\b(?:sandbox|seatbelt|AppArmor|seccomp|cgroup|userns|contextIsolation|nodeIntegration|connect-src)\b/gi],
  ['updater', /\b(?:autoUpdater|electron-updater|updateServer|updateURL|latest\.yml|app-update\.yml)\b/gi],
  ['secrets', /\b(?:sk_live_[0-9A-Za-z]{8,}|sk_test_[0-9A-Za-z]{8,}|ghp_[0-9A-Za-z]{20,}|github_pat_[0-9A-Za-z_]{20,}|xox[baprs]-[0-9A-Za-z-]{8,}|AIza[0-9A-Za-z_-]{35}|AKIA[0-9A-Z]{16}|api[_-]?key|client[_-]?secret|access[_-]?token|private[_-]?key|password)\b/gi]
];

async function hashPath(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

async function readPrefix(path: string, length: number): Promise<Buffer> {
  const handle = await open(path, 'r');
  try {
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buffer, 0, length, 0);
    return buffer.subarray(0, bytesRead);
  } finally { await handle.close(); }
}

function redactEndpoint(value: string): string {
  try {
    const url = new URL(value);
    if (url.username) url.username = '[REDACTED]';
    if (url.password) url.password = '[REDACTED]';
    for (const key of [...url.searchParams.keys()]) if (/(token|secret|password|api[-_]?key|auth|signature|^sig$|^code$)/i.test(key)) url.searchParams.set(key, '[REDACTED]');
    if (url.hash) url.hash = '[REDACTED]';
    return url.toString();
  } catch { return value.slice(0, 500); }
}

function lineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1);
  return starts;
}

function lineAt(starts: number[], offset: number): number {
  let low = 0, high = starts.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (starts[mid] <= offset) low = mid + 1;
    else high = mid;
  }
  return low;
}

interface AsarEntry { path: string; offset: number; size: number; unpacked: boolean; }

/** Parse the ASAR Pickle header and return the data offset plus every file entry. */
function parseAsar(bytes: Buffer): { dataOffset: number; entries: AsarEntry[] } | null {
  for (const start of [8, 12, 16, 20]) {
    if (start > bytes.length) continue;
    const jsonLength = bytes.readUInt32LE(start - 4);
    if (jsonLength <= 0 || jsonLength > Math.min(bytes.length - start, MAX_TEXT_BYTES)) continue;
    let header: any;
    try { header = JSON.parse(bytes.subarray(start, start + jsonLength).toString('utf8')); } catch { continue; }
    if (!header || typeof header.files !== 'object') continue;
    const entries: AsarEntry[] = [];
    const visit = (node: any, prefix = '') => {
      for (const [name, entry] of Object.entries(node?.files ?? {}) as [string, any][]) {
        const entryPath = prefix ? `${prefix}/${name}` : name;
        if (entry && typeof entry.files === 'object') visit(entry, entryPath);
        else if (entry && Number.isFinite(Number(entry.size))) entries.push({ path: entryPath, offset: Number(entry.offset ?? 0), size: Number(entry.size), unpacked: Boolean(entry.unpacked) });
      }
    };
    visit(header);
    const dataOffset = start + jsonLength + ((4 - (jsonLength % 4)) % 4);
    return { dataOffset, entries };
  }
  return null;
}

function isMinifiedText(logicalPath: string, text: string): boolean {
  if (/\.min\.(?:js|mjs|cjs|css)$/i.test(logicalPath)) return true;
  const lines = text.split('\n');
  if (lines.length <= 2 && text.length > 2_000) return true;
  return lines.some((line) => line.length > 2_000 && line.length / Math.max(1, line.split(/\s+/).filter(Boolean).length) > 40);
}

function scanText(text: string, logicalPath: string, add: (category: string, row: ReMapRow) => void, matches: Map<string, number>): void {
  const lineOffsets = lineStarts(text);
  for (const [category, pattern] of SCAN_PATTERNS) {
    pattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text)) !== null) {
      const value = match[1] ?? match[0];
      add(category, { category, path: logicalPath, line: lineAt(lineOffsets, match.index), value: category === 'endpoints' ? redactEndpoint(value) : value.slice(0, 500) });
      matches.set(category, (matches.get(category) ?? 0) + 1);
    }
  }
}

function inspectPackageJson(text: string, logicalPath: string, add: (category: string, row: ReMapRow) => void, matches: Map<string, number>): { electron: boolean; main?: string; malformed: boolean } {
  try {
    const pkg = JSON.parse(text);
    const electron = Boolean(pkg.dependencies?.electron || pkg.devDependencies?.electron);
    for (const [name, version] of Object.entries(pkg.dependencies ?? {})) {
      add('deps', { category: 'deps', path: logicalPath, value: `${name}@${String(version)}` });
      matches.set('deps', (matches.get('deps') ?? 0) + 1);
    }
    const main = typeof pkg.main === 'string' && pkg.main.trim() ? pkg.main.trim() : undefined;
    return { electron, main, malformed: false };
  } catch { return { electron: false, malformed: true }; }
}

function joinInside(baseFile: string, target: string): string {
  const dir = dirname(baseFile);
  const joined = dir === '.' ? target : `${dir}/${target}`;
  return joined.replace(/\\/g, '/').replace(/^\.\//, '');
}

/** Deterministic, bounded REA source-path recommendations from the map rows. */
function recommendedSourcePaths(candidates: Iterable<string>): string[] {
  const allowed = [...new Set(candidates)].filter((path) =>
    !/\.min\.(?:js|mjs|cjs|css)$/i.test(path) &&
    !path.split('/').includes('node_modules') &&
    !/^vendor/i.test(basename(path))
  );
  const packageFiles = allowed.filter((path) => basename(path) === 'package.json').sort((a, b) => a === 'package.json' ? -1 : b === 'package.json' ? 1 : a.localeCompare(b));
  const others = allowed.filter((path) => basename(path) !== 'package.json');
  return [...new Set([...packageFiles, ...others])].slice(0, MAX_RECOMMENDED_SOURCE_PATHS);
}

function shellQuote(value: string): string {
  return /^[A-Za-z0-9_./:=@-]+$/.test(value) ? value : `'${value.replace(/'/g, `'\\''`)}'`;
}

export interface ReMapOptions {
  force?: boolean;
  ui?: boolean;
  deep?: boolean;
  lean?: boolean;
  runtime?: boolean;
  pid?: number;
  snapshot?: string;
  snapshotAfter?: string;
  idleMs?: number;
}

async function generateMap(workspace: ReWorkspace, extractedDir: string | undefined, options: ReMapOptions = {}): Promise<ReMapManifest> {
  const startedAt = performance.now();
  const force = options.force ?? false;
  const uiDeep = options.deep === true;
  const uiScan = options.ui === true || uiDeep;
  const leanScan = options.lean === true || options.runtime === true || options.pid !== undefined || options.snapshot !== undefined || options.snapshotAfter !== undefined;
  const leanOptionsKey = leanScan ? JSON.stringify({ runtime: options.runtime === true, pid: options.pid ?? null, snapshot: options.snapshot ? resolve(options.snapshot) : null, snapshotAfter: options.snapshotAfter ? resolve(options.snapshotAfter) : null, idleMs: options.idleMs ?? null }) : undefined;
  const ui = uiScan ? await import('./re-map-ui.js') : null;
  const lean = leanScan ? await import('./re-map-lean.js') : null;
  const mapDir = join(workspace.dir, MAP_DIR);
  await mkdir(mapDir, { recursive: true });
  const root = resolve(extractedDir ?? workspace.manifest.sample.path);
  const rootInfo = await stat(root);
  const files = rootInfo.isDirectory() ? await walk(root) : [root];
  const signatures = new Map<string, string>();
  const digests = new Map<string, string>();
  const metadata = await Promise.all(files.map(async (path) => {
    const info = await stat(path);
    const rel = rootInfo.isDirectory() ? relative(root, path) : basename(path);
    const digest = !rootInfo.isDirectory() && resolve(path) === resolve(workspace.manifest.sample.path) ? workspace.manifest.sample.sha256 : await hashPath(path);
    digests.set(rel, digest);
    const signature = `${info.size}\0${digest}`;
    signatures.set(rel, signature);
    return `${rel}\0${signature}`;
  }));
  const fingerprint = createHash('sha256').update(metadata.sort().join('\n')).digest('hex');
  const coveragePath = join(mapDir, 'coverage.json');
  let previous: ReMapManifest | undefined;
  try { previous = JSON.parse(await readFile(coveragePath, 'utf8')) as ReMapManifest; } catch { /* first scan */ }
  let priorFiles: Record<string, CachedFileScan> = {};
  try {
    const cache = JSON.parse(await readFile(join(mapDir, 'file-cache.json'), 'utf8')) as { root: string; entries: Record<string, CachedFileScan> };
    if (cache.root === root) priorFiles = cache.entries;
  } catch { /* no reusable per-file results */ }
  const providers = await findProviders();
  let oldProviderRows = '';
  try { oldProviderRows = await readFile(join(mapDir, 'providers.jsonl'), 'utf8'); } catch { /* no prior provider inventory */ }
  const currentProviderRows = providers.map((provider) => `${provider.name}: ${provider.path}`).sort().join('\n');
  const priorProviderRows = oldProviderRows.split('\n').filter(Boolean).map((line) => {
    try { return (JSON.parse(line) as ReMapRow).value; } catch { return ''; }
  }).filter(Boolean).sort().join('\n');
  const expectedArtifacts = new Set(['map.md', 'coverage.json', 'file-cache.json', ...(providers.length ? ['providers.jsonl'] : []), ...(ui ? ui.UI_CATEGORIES.map((category) => `${category}.jsonl`) : []), ...(leanScan ? ['lean.jsonl', 'lean-cards.json'] : [])]);
  for (const file of Object.values(priorFiles)) for (const row of file.rows) expectedArtifacts.add(`${row.category}.jsonl`);
  let artifactsExist = true;
  for (const artifact of expectedArtifacts) try { await access(join(mapDir, artifact)); } catch { artifactsExist = false; break; }
  if (!force && artifactsExist && previous?.scanner_version === SCANNER_VERSION && (!uiScan || (previous.ui_scanner_version === ui!.UI_SCANNER_VERSION && (previous.ui_deep === true) === uiDeep)) && ((!leanScan && previous?.lean_scanner_version === undefined) || (leanScan && previous?.lean_scanner_version === lean!.LEAN_SCANNER_VERSION && previous.lean_options_key === leanOptionsKey)) && previous.sample_sha256 === workspace.manifest.sample.sha256 && previous.extracted_fingerprint === fingerprint && priorProviderRows === currentProviderRows) return { ...previous, elapsed_ms: performance.now() - startedAt, reused_files: previous.files_scanned, reanalyzed_files: 0, cache_hit: true };
  const nextFiles: Record<string, CachedFileScan> = {};
  const rows = new Map<string, ReMapRow[]>();
  const uiRows = new Map<string, ReMapRow[]>();
  const add = (category: string, row: ReMapRow) => {
    const values = rows.get(category) ?? [];
    if (values.length < MAX_CATEGORY_ROWS) values.push(row);
    rows.set(category, values);
  };
  const addUi = (row: ReMapRow) => {
    const values = uiRows.get(row.category) ?? [];
    if (values.length < MAX_CATEGORY_ROWS) values.push(row);
    uiRows.set(row.category, values);
  };
  const formats = new Map<string, number>();
  const textFiles: string[] = [];
  const matches = new Map<string, number>();
  const recommended = new Set<string>();
  let skippedLargeText = 0;
  let hasElectronPackage = false;
  let hasDotnetMetadata = false;
  let packageJsonFiles = 0;
  let malformedPackageJsonFiles = 0;
  let reusedFiles = 0;
  let reanalyzedFiles = 0;
  let uiScannedFiles = 0;
  
  // Phase 3 Optimization: Batch processing for better I/O performance
  // Process files in batches to reduce overhead
  const BATCH_SIZE = Math.max(10, Math.min(50, Math.floor(files.length / cpus().length)));
  const processBatch = async (batch: string[]) => {
    const batchResults = await Promise.all(batch.map(async (path) => {
      const info = await stat(path);
      const relativePath = rootInfo.isDirectory() ? relative(root, path) : basename(path);
      const signature = signatures.get(relativePath)!;
      return { path, info, relativePath, signature };
    }));
    return batchResults;
  };
  
  for (const path of files) {
    const info = await stat(path);
    const relativePath = rootInfo.isDirectory() ? relative(root, path) : basename(path);
    const signature = signatures.get(relativePath)!;
    const prior = !force ? priorFiles[relativePath] : undefined;
    // A cache entry scanned before --ui existed (or under a different --deep
    // mode) lacks matching uiRows; rescan it for UI data.
    const cached = prior?.signature === signature && (!uiScan || (prior.uiRows !== undefined && (prior.uiDeep ?? false) === uiDeep)) && (!leanScan || prior.leanRows !== undefined) ? prior : undefined;
    if (cached) {
      reusedFiles++;
      cached.rows.forEach((row) => add(row.category, row));
      if (uiScan && cached.uiRows) { uiScannedFiles++; cached.uiRows.forEach((row) => addUi(row)); }
      formats.set(cached.format, (formats.get(cached.format) ?? 0) + 1);
      if (cached.textScanned) textFiles.push(path);
      if (cached.tooLarge) skippedLargeText++;
      for (const [category, count] of Object.entries(cached.matches)) matches.set(category, (matches.get(category) ?? 0) + count);
      hasElectronPackage ||= cached.electron;
      hasDotnetMetadata ||= cached.dotnet;
      if (cached.packageJson) packageJsonFiles++;
      if (cached.malformedPackageJson) malformedPackageJsonFiles++;
      for (const candidate of cached.recommended ?? cached.rows.filter((row) => ['ipc', 'sandbox', 'process', 'updater'].includes(row.category)).map((row) => row.path)) recommended.add(candidate);
      nextFiles[relativePath] = cached;
      continue;
    }
    reanalyzedFiles++;
    const before = new Map([...rows].map(([category, categoryRows]) => [category, categoryRows.length]));
    const matchedBefore = new Map(matches);
    let isTextScanned = false;
    let tooLarge = false;
    let hasElectron = false;
    let isDotnet = false;
    let isPackageJson = false;
    let malformedPackageJson = false;
    let fileUiScanned = false;
    const fileCandidates = new Set<string>();
    const fileUiRows: ReMapRow[] = [];
    const digest = digests.get(relativePath)!;
    const ext = extname(path).toLowerCase();
    const isAsar = ext === '.asar';
    const textLike = TEXT_EXTENSIONS.has(ext) || basename(path) === 'package.json';
    const readLimit = textLike || isAsar ? MAX_TEXT_BYTES : 2 * 1024 * 1024;
    const bytes = info.size <= readLimit ? await readFile(path) : await readPrefix(path, readLimit);
    const format = identifyFormat(path, bytes.subarray(0, 16));
    formats.set(format, (formats.get(format) ?? 0) + 1);
    executableMetadata(path, bytes, relativePath).forEach((row) => add(row.category, row));
    if (['.dll', '.exe'].includes(extname(path).toLowerCase()) && bytes.includes(Buffer.from('BSJB'))) hasDotnetMetadata = isDotnet = true;
    add('files', { category: 'files', path: relativePath, value: `${format}; ${info.size} bytes; sha256 ${digest}` });
    if (isAsar) {
      const asar = parseAsar(bytes);
      if (asar) {
        let scannedEntries = 0;
        const pendingUiEntries: AsarEntry[] = [];
        for (const entry of asar.entries) {
          if (entry.unpacked || entry.path.split('/').includes('node_modules')) continue;
          const entryExt = extname(entry.path).toLowerCase();
          const normalEntry = ASAR_TEXT_EXTENSIONS.has(entryExt);
          const uiEntry = uiScan && (normalEntry || ui!.UI_EXTRA_EXTENSIONS.has(entryExt));
          if (!normalEntry && !uiEntry) continue;
          if (entry.size > MAX_TEXT_BYTES) { skippedLargeText++; tooLarge = true; if (uiEntry) pendingUiEntries.push(entry); continue; }
          const start = asar.dataOffset + entry.offset;
          const end = start + entry.size;
          if (end > bytes.length) {
            tooLarge = true;
            // Large archives pack app code past the 8 MB prefix window; --ui
            // reads bounded targeted slices for those entries instead.
            if (uiEntry) pendingUiEntries.push(entry);
            continue;
          }
          const text = bytes.subarray(start, end).toString('utf8');
          if (uiScan && uiEntry) { fileUiScanned = true; fileUiRows.push(...ui!.scanUiText(text, entry.path, { deep: uiDeep })); }
          if (!normalEntry || isMinifiedText(entry.path, text)) continue;
          scannedEntries++;
          isTextScanned = true;
          scanText(text, entry.path, add, matches);
          if (/^preload[^/]*\.(?:js|mjs|cjs)$/i.test(basename(entry.path))) fileCandidates.add(entry.path);
          if (basename(entry.path) === 'package.json') {
            isPackageJson = true;
            packageJsonFiles++;
            fileCandidates.add(entry.path);
            const pkg = inspectPackageJson(text, entry.path, add, matches);
            hasElectronPackage ||= hasElectron = hasElectron || pkg.electron;
            if (pkg.malformed) { malformedPackageJson = true; malformedPackageJsonFiles++; }
            if (pkg.main) fileCandidates.add(joinInside(entry.path, pkg.main));
          }
        }
        if (scannedEntries) textFiles.push(path);
        if (uiScan && pendingUiEntries.length) {
          // Phase 1 Optimization: Reduced budget for ASAR targeted slices
          // Instead of MAX_TEXT_BYTES (8MB), use 4MB total for extra slices
          // This reduces I/O while still capturing most UI patterns
          const REDUCED_ASAR_BUDGET = MAX_TEXT_BYTES / 2; // 4MB instead of 8MB
          
          // Bounded targeted slices: app code packed past the prefix window.
          // UI-relevant entries go first so the byte budget hits app code:
          // components > scripts > markup/styles > types > data > sourcemaps,
          // boosted for main/preload/index names and UI-ish directories.
          const uiPriority = (entryPath: string): number => {
            const base = basename(entryPath).toLowerCase();
            const dir = entryPath.toLowerCase();
            let score = 0;
            if (/\.(?:tsx|jsx|vue|svelte|qml)$/.test(base)) score -= 400;
            if (/\.(?:js|mjs|cjs)$/.test(base)) score -= 300;
            if (/\.(?:html|css|scss|less)$/.test(base)) score -= 200;
            if (/^(?:index|main|preload|app)\.(?:js|mjs|cjs|ts|tsx|jsx)$/.test(base)) score -= 150;
            if (/(?:^|\/)(?:main|renderer|client|frame|shell|dist-electron|preload|window)(?:\/|$)/.test(dir)) score -= 80;
            return score;
          };
          pendingUiEntries.sort((a, b) => uiPriority(a.path) - uiPriority(b.path));
          // Stylesheets scan first under a quarter-share cap so design tokens
          // survive; code then uses the rest of the same budget.
          let totalBudget = REDUCED_ASAR_BUDGET;
          let styleBudget = REDUCED_ASAR_BUDGET / 4;
          const handle = await open(path, 'r');
          const isStyleEntry = (entry: AsarEntry) => /\.(?:css|scss|less)$/i.test(entry.path);
          const STYLE_ENTRY_CAP = 512 * 1024; // Reduced from 1MB to 512KB
          const readSlice = async (entry: AsarEntry, cap: number): Promise<void> => {
            const length = Math.min(entry.size, cap, totalBudget, isStyleEntry(entry) ? STYLE_ENTRY_CAP : Infinity);
            if (length <= 0) return;
            const slice = Buffer.alloc(length);
            const { bytesRead } = await handle.read(slice, 0, length, asar.dataOffset + entry.offset);
            if (bytesRead <= 0) return;
            totalBudget -= bytesRead;
            const sliceText = slice.subarray(0, bytesRead).toString('utf8');
            if (uiScan) { fileUiScanned = true; fileUiRows.push(...ui!.scanUiText(sliceText, entry.path, { deep: uiDeep })); }
          };
          try {
            for (const entry of pendingUiEntries) {
              if (isStyleEntry(entry) && styleBudget > 0 && totalBudget > 0) {
                const before = totalBudget;
                await readSlice(entry, styleBudget);
                styleBudget -= before - totalBudget;
              }
            }
            for (const entry of pendingUiEntries) {
              if (totalBudget <= 0) break;
              if (!isStyleEntry(entry)) await readSlice(entry, totalBudget);
            }
          } finally { await handle.close(); }
        }
      }
    }
    if (info.size > MAX_TEXT_BYTES && textLike) { skippedLargeText++; tooLarge = true; if (basename(path) === 'package.json') { isPackageJson = true; malformedPackageJson = true; packageJsonFiles++; malformedPackageJsonFiles++; } }
    else if (TEXT_EXTENSIONS.has(extname(path).toLowerCase()) || basename(path) === 'package.json') {
    isTextScanned = true;
    textFiles.push(path);
    const text = bytes.toString('utf8');
    scanText(text, relativePath, add, matches);
    if (uiScan && (TEXT_EXTENSIONS.has(ext) || ui!.UI_EXTRA_EXTENSIONS.has(ext))) { fileUiScanned = true; fileUiRows.push(...ui!.scanUiText(text, relativePath, { deep: uiDeep })); }
    if (basename(path) === 'package.json') {
      isPackageJson = true;
      packageJsonFiles++;
      fileCandidates.add(relativePath);
      const pkg = inspectPackageJson(text, relativePath, add, matches);
      hasElectronPackage ||= hasElectron = hasElectron || pkg.electron;
      if (pkg.malformed) { malformedPackageJson = true; malformedPackageJsonFiles++; /* malformed package files remain listed in the inventory */ }
      if (pkg.main) fileCandidates.add(joinInside(relativePath, pkg.main));
    }
    }
    else if (uiScan && ui!.UI_EXTRA_EXTENSIONS.has(ext)) {
      fileUiScanned = true;
      fileUiRows.push(...ui!.scanUiText(bytes.toString('utf8'), relativePath, { deep: uiDeep }));
    }
    if (fileUiScanned) { uiScannedFiles++; fileUiRows.forEach((row) => addUi(row)); }
    const fileRows = [...rows].flatMap(([category, categoryRows]) => categoryRows.slice(before.get(category) ?? 0));
    for (const row of fileRows) if (['ipc', 'sandbox', 'process', 'updater'].includes(row.category)) fileCandidates.add(row.path);
    if (/^preload[^/]*\.(?:js|mjs|cjs)$/i.test(basename(relativePath))) fileCandidates.add(relativePath);
    const fileMatches: Record<string, number> = {};
    for (const [category, count] of matches) {
      const added = count - (matchedBefore.get(category) ?? 0);
      if (added > 0) fileMatches[category] = added;
    }
    // Source trees: a file with any finding is a candidate, so Swift/C/C++ scans still recommend files.
    if (isTextScanned && Object.values(fileMatches).some((added) => added > 0)) fileCandidates.add(relativePath);
    const fileRecommended = recommendedSourcePaths(fileCandidates);
    for (const candidate of fileRecommended) recommended.add(candidate);
    nextFiles[relativePath] = { signature, format, rows: fileRows, ...(uiScan ? { uiRows: fileUiRows, uiDeep } : {}), ...(leanScan ? { leanRows: [] } : {}), textScanned: isTextScanned, tooLarge, packageJson: isPackageJson, malformedPackageJson, matches: fileMatches, electron: hasElectron, dotnet: isDotnet, recommended: fileRecommended };
  }
  if (ui) {
    const assetSummary = ui.summarizeUiAssets(files);
    if (assetSummary) addUi({ category: 'ui-perf', path: '.', value: assetSummary });
  }
  let leanFindings: import('./re-map-lean.js').LeanFinding[] = [];
  let leanCards: import('./re-map-lean-cards.js').RootCauseCard[] = [];
  let leanMetrics: ReMapManifest['lean_metrics'];
  if (lean && leanScan) {
    const leanResult = await lean.runLeanAnalysis({
      root,
      targetPath: workspace.manifest.sample.path,
      runtime: options.runtime === true,
      pid: options.pid,
      snapshot: options.snapshot,
      snapshotAfter: options.snapshotAfter,
      idleMs: options.idleMs,
      baseCommand: `aiskills re map ${shellQuote(workspace.manifest.sample.path)}`,
    });
    leanFindings = leanResult.findings;
    leanCards = leanResult.cards;
    leanMetrics = {
      boot_bytes: leanResult.boot.totalBytes,
      boot_files: leanResult.boot.loaded.length,
      payload_bytes: leanResult.payload.totalPayloadBytes,
      duplicate_or_dead_bytes: leanResult.payload.duplicatePackageBytes + leanResult.payload.sourceMapBytes + leanResult.payload.unreferencedLocaleBytes + leanResult.payload.unreferencedAssetBytes,
      duplicate_package_redundant_bytes: leanResult.payload.duplicatePackageRedundantBytes,
      source_map_bytes: leanResult.payload.sourceMapBytes,
      cards: leanResult.cards.length,
      ...(leanResult.runtime ? { helper_processes: leanResult.runtime.topology.totals.helpers, runtime_rss_bytes: leanResult.runtime.topology.totals.rssBytes, runtime_pss_bytes: leanResult.runtime.topology.totals.pssBytes } : {}),
      ...(leanResult.heap ? { heap_total_self_bytes: leanResult.heap.totalSelfBytes, heap_retainers: leanResult.heap.topRetainers.length } : {}),
    };
  }
  await writeFile(join(mapDir, 'file-cache.json'), JSON.stringify({ root, entries: nextFiles }, null, 2) + '\n');
  const suggestions = new Set<string>();
  if ([...formats.keys()].some((format) => /APK/.test(format))) suggestions.add('apk-analyzer');
  if (hasDotnetMetadata) suggestions.add('dotnet-inspector');
  if ([...formats.keys()].some((format) => /ELF|PE|Mach-O/.test(format)) && !hasDotnetMetadata) suggestions.add('native-static');
  if ([...formats.keys()].some((format) => /Electron ASAR/.test(format)) || hasElectronPackage) suggestions.add('js-electron-inspector');
  const knownExecutable = [...formats.keys()].some((format) => /^(ELF|PE|Mach-O)$/.test(format));
  if (!knownExecutable && [...files].some((path) => ['.bin', '.img', '.fw'].includes(extname(path).toLowerCase()))) suggestions.add('firmware-extractor');
  if ([...formats.keys()].some((format) => /Unknown/.test(format)) && suggestions.size === 0) suggestions.add('binary-triage');
  const hasBinaryInputs = [...formats.keys()].some((format) => !['Text/source', 'Unknown'].includes(format));
  const fallbackSuggestion = hasBinaryInputs ? 'binary-triage' : 'none (source-level target; no RE specialist needed)';
  providers.forEach((provider) => add('providers', { category: 'providers', path: 'PATH', value: `${provider.name}: ${provider.path}` }));
  const checks: ReMapCheck[] = [{ id: 'file-inventory', status: files.length ? 'FOUND' : 'NOT_FOUND', scanned_files: files.length, findings: files.length }];
  for (const id of ['modules', 'ipc', 'endpoints', 'crypto', 'process', 'sandbox', 'updater', 'secrets', 'deps']) {
    const eligibleFiles = id === 'deps' ? packageJsonFiles : textFiles.length;
    const uncertain = skippedLargeText > 0 || (id === 'deps' && malformedPackageJsonFiles > 0);
    const status = !eligibleFiles ? 'NOT_CHECKED' : (matches.get(id) ?? 0) ? 'FOUND' : uncertain ? 'INCONCLUSIVE' : 'NOT_FOUND';
    const reason = !eligibleFiles ? (id === 'deps' ? 'No package.json was available for dependency inventory.' : 'No supported text or source inputs were available.') : uncertain ? `${skippedLargeText} oversized text file(s)${id === 'deps' ? `, ${malformedPackageJsonFiles} malformed package manifest(s)` : ''}.` : undefined;
    checks.push({ id, status, scanned_files: id === 'deps' ? packageJsonFiles + malformedPackageJsonFiles : textFiles.length, findings: matches.get(id) ?? rows.get(id)?.length ?? 0, ...(reason ? { reason } : {}) });
  }
  const structuralRows = (rows.get('metadata')?.length ?? 0) + (rows.get('signatures')?.length ?? 0);
  const binaryInputs = [...formats.keys()].some((format) => !['Text/source', 'Unknown'].includes(format));
  checks.push({ id: 'structural-metadata', status: structuralRows ? 'FOUND' : binaryInputs ? 'INCONCLUSIVE' : 'NOT_CHECKED', scanned_files: files.length, findings: structuralRows, ...(!structuralRows && binaryInputs ? { reason: 'No supported header/signature record was extracted from the recognized binary inputs.' } : {}) });
  const archiveRows = rows.get('archive')?.length ?? 0;
  const archiveInputs = [...formats.keys()].some((format) => /ZIP|ASAR/.test(format));
  checks.push({ id: 'archive-entries', status: archiveRows ? 'FOUND' : archiveInputs ? 'INCONCLUSIVE' : 'NOT_CHECKED', scanned_files: files.length, findings: archiveRows, ...(!archiveRows && archiveInputs ? { reason: 'Archive type was recognized, but no supported entry listing was extracted.' } : {}) });
  const uiFindings = [...uiRows.values()].reduce((total, categoryRows) => total + categoryRows.length, 0);
  checks.push({ id: 'ui-scan', status: !uiScan || !uiScannedFiles ? 'NOT_CHECKED' : uiFindings ? 'FOUND' : skippedLargeText ? 'INCONCLUSIVE' : 'NOT_FOUND', scanned_files: uiScannedFiles, findings: uiFindings, ...(!uiScan ? { reason: 'Pass --ui to enable the UI/layout scan.' } : !uiScannedFiles ? { reason: 'No UI-scannable text inputs were found.' } : !uiFindings && skippedLargeText ? { reason: `${skippedLargeText} oversized text file(s) may hide UI patterns.` } : {}) });
  const leanFindingsCount = leanFindings.length;
  checks.push({ id: 'lean-scan', status: !leanScan ? 'NOT_CHECKED' : leanFindingsCount ? 'FOUND' : 'NOT_FOUND', scanned_files: files.length, findings: leanFindingsCount, ...(!leanScan ? { reason: 'Pass --lean to enable performance footprint analysis.' } : {}) });
  const runtimeRequested = options.runtime === true || options.pid !== undefined;
  const runtimeFindings = leanFindings.filter((finding) => finding.layer === 2 && finding.type !== 'runtime-unavailable').length;
  checks.push({ id: 'lean-runtime', status: !leanScan || !runtimeRequested ? 'NOT_CHECKED' : runtimeFindings ? 'FOUND' : 'NOT_FOUND', scanned_files: runtimeRequested ? 1 : 0, findings: runtimeFindings, ...(!leanScan || !runtimeRequested ? { reason: 'Pass --lean --runtime (or --lean --pid=<pid>) to probe the live process externally.' } : {}) });
  const heapRequested = options.snapshot !== undefined || options.snapshotAfter !== undefined;
  const heapFindings = leanFindings.filter((finding) => finding.layer === 3 && finding.type !== 'heap-snapshot-error').length;
  checks.push({ id: 'lean-heap', status: !leanScan || !heapRequested ? 'NOT_CHECKED' : heapFindings ? 'FOUND' : 'NOT_FOUND', scanned_files: heapRequested ? 1 : 0, findings: heapFindings, ...(!leanScan || !heapRequested ? { reason: 'Pass --lean --snapshot=<file.heapsnapshot> (add --snapshot-after=<file> to diff).' } : {}) });
  checks.push({ id: 'decompilation', status: 'NOT_CHECKED', scanned_files: 0, findings: 0, reason: 'Use a specialist skill and an available decompiler provider.' });
  checks.push({ id: 'call-flow', status: 'NOT_CHECKED', scanned_files: 0, findings: 0, reason: 'The static map does not build call graphs; trace relevant paths with a parser, decompiler, or specialist tool.' });
  checks.push({ id: 'data-flow', status: 'NOT_CHECKED', scanned_files: 0, findings: 0, reason: 'The static map does not track values across functions or process boundaries.' });
  checks.push({ id: 'runtime-behavior', status: 'NOT_CHECKED', scanned_files: 0, findings: 0, reason: 'The static map never executes or instruments the target.' });
  checks.push({ id: 'provider-detection', status: providers.length ? 'FOUND' : 'NOT_FOUND', scanned_files: PROVIDERS.length, findings: providers.length });
  for (const entry of await readdir(mapDir)) if (entry.endsWith('.jsonl')) await unlink(join(mapDir, entry));
  for (const [category, categoryRows] of rows) await writeFile(join(mapDir, `${category}.jsonl`), categoryRows.map((row) => JSON.stringify(row)).join('\n') + '\n');
  for (const category of uiScan ? ui!.UI_CATEGORIES : []) {
    const categoryRows = uiRows.get(category) ?? [];
    await writeFile(join(mapDir, `${category}.jsonl`), categoryRows.map((row) => JSON.stringify(row)).join('\n') + (categoryRows.length ? '\n' : ''));
  }
  if (leanScan) {
    await writeFile(join(mapDir, 'lean.jsonl'), leanFindings.map((f) => JSON.stringify(f)).join('\n') + (leanFindings.length ? '\n' : ''));
    await writeFile(join(mapDir, 'lean-cards.json'), lean!.formatLeanCardsJson(leanCards));
  }
  const allRows = [...rows.values()].flat();
  const recommendedSource = recommendedSourcePaths(recommended);
  const reaCommand = ['rea', 'analyze-javascript-application', shellQuote(workspace.manifest.sample.path), ...recommendedSource.flatMap((path) => ['--source-path', shellQuote(path)]), '--semantic-analysis', 'complete', '--json', '--no-retain'].join(' ');
  const digestRows = [...rows].flatMap(([category, categoryRows]) => categoryRows.slice(0, category === 'files' ? 20 : 8));
  const uiDigest = uiScan ? [
    '## UI Summary', '',
    `UI files scanned: ${uiScannedFiles}; findings: ${uiFindings}. Full rows: map/ui-*.jsonl`, '',
    ...ui!.UI_CATEGORIES.flatMap((category) => {
      const categoryRows = uiRows.get(category) ?? [];
      if (!categoryRows.length) return [];
      return [`### ${category} (${categoryRows.length})`, '',
        ...categoryRows.slice(0, 8).map((row) => `- ${row.value} (${row.path}${row.line ? `:${row.line}` : ''})`),
        ...(categoryRows.length > 8 ? [`- … ${categoryRows.length - 8} more in map/${category}.jsonl`] : []), ''];
    })
  ] : [];
  const leanDigest = leanScan ? [lean!.renderLeanRootCauses(leanCards, { files: files.length })] : [];
  const digest = [
    `# RE map: ${basename(workspace.manifest.sample.path)}`, '', `Sample SHA-256: ${workspace.manifest.sample.sha256}`, `Input: ${root}`, `Files scanned: ${files.length}`, `Scanner version: ${SCANNER_VERSION}`, '',
    '## Coverage', '', '| Check | Status | Files | Findings |', '|---|---:|---:|---:|', ...checks.map((check) => `| ${check.id} | ${check.status} | ${check.scanned_files} | ${check.findings} |`), '',
    'NOT_FOUND means supported inputs were scanned without a matching pattern; it does not prove behavior is absent.',
    'NOT_CHECKED means this map did not perform that analysis. Use specialist skills for deeper static, decompilation, or runtime analysis.', '', '## File types', '',
    ...[...formats].sort(([a], [b]) => a.localeCompare(b)).map(([format, count]) => `- ${format}: ${count}`), '',
    `Suggested skills: ${[...suggestions].join(', ') || fallbackSuggestion}`, '', `## Findings (${allRows.length})`, '',
    ...digestRows.map((row) => `- ${row.category}: ${row.value} (${row.path}${row.line ? `:${row.line}` : ''})`),
    ...(allRows.length > digestRows.length ? [`- … ${allRows.length - digestRows.length} additional rows are in the JSONL artifacts`] : []), '',
    ...uiDigest,
    ...leanDigest,
    '## Recommended REA Command', '',
    ...(recommendedSource.length ? [
      'Run the `rea` analyzer on the files that carry Electron boundaries or findings:', '', '```sh', reaCommand, '```', ''
    ] : ['No Electron/JavaScript source paths were recommended for this target.', ''])
  ].join('\n');
  await writeFile(join(mapDir, 'map.md'), digest);
  const result: ReMapManifest = { schema_version: 1, scanner_version: SCANNER_VERSION, ...(uiScan ? { ui_scanner_version: ui!.UI_SCANNER_VERSION, ...(uiDeep ? { ui_deep: true } : {}) } : {}), ...(leanScan ? { lean_scanner_version: lean!.LEAN_SCANNER_VERSION, lean_options_key: leanOptionsKey, ...(leanMetrics ? { lean_metrics: leanMetrics } : {}) } : {}), sample_sha256: workspace.manifest.sample.sha256, extracted_root: rootInfo.isDirectory() ? root : null, extracted_fingerprint: fingerprint, generated_at: new Date().toISOString(), files_scanned: files.length, elapsed_ms: performance.now() - startedAt, reused_files: reusedFiles, reanalyzed_files: reanalyzedFiles, formats: [...formats.keys()].sort(), suggested_skills: [...suggestions].length ? [...suggestions] : hasBinaryInputs ? ['binary-triage'] : [], recommended_source_paths: recommendedSource, checks };
  await writeFile(coveragePath, JSON.stringify(result, null, 2) + '\n');
  return result;
}

/** Run or reuse the cheap static map for a sample and optional extracted directory. */
export async function createReMap(project: string, samplePath: string, extractedDir?: string, options: ReMapOptions = {}): Promise<{ workspace: ReWorkspace; manifest: ReMapManifest }> {
  const startedAt = performance.now();
  let workspaceManifest: ReWorkspace['manifest'] | undefined;
  try {
    const manifest = await readReManifest(samplePath);
    const resolved = resolve(samplePath);
    if (manifest.schema_version === 1 && manifest.sample?.sha256 && basename(resolved) === manifest.sample.sha256 && basename(dirname(resolved)) === 're') workspaceManifest = manifest;
  } catch { /* the argument may be a sample path */ }
  let workspace: ReWorkspace;
  if (workspaceManifest) {
    workspace = { dir: resolve(samplePath), manifest: workspaceManifest };
    if (!options.force) {
      const integrity = await verifySampleUnchanged(workspace.dir);
      if (!integrity.unchanged) throw new Error(`sample hash changed since this workspace was created (${integrity.after ?? 'unavailable'}); initialize a new workspace before mapping or use --force to skip validation`);
    }
  } else workspace = await openReWorkspace(project, samplePath);
  const manifest = await generateMap(workspace, extractedDir, options);
  const cacheHit = manifest.cache_hit;
  const saved: ReMapManifest = { ...manifest, elapsed_ms: performance.now() - startedAt };
  delete saved.cache_hit;
  await writeFile(join(workspace.dir, MAP_DIR, 'coverage.json'), JSON.stringify(saved, null, 2) + '\n');
  return { workspace, manifest: { ...saved, ...(cacheHit ? { cache_hit: true } : {}) } };
}
