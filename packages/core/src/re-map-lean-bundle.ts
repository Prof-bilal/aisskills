import { open, readFile, readdir, stat } from 'node:fs/promises';
import { basename, dirname, extname, join, posix, resolve } from 'node:path';
import { normalizePath, stripCommentsKeepingOffsets } from './re-map-lean-types.js';

export interface BundleEntry {
  path: string;
  size: number;
  offset: number;
  unpacked: boolean;
  abs?: string;
}

export interface StaticBundle {
  kind: 'asar' | 'directory' | 'file';
  root: string;
  totalPayloadBytes: number;
  entries: BundleEntry[];
  entryMap: Map<string, BundleEntry>;
  readText(path: string, maxBytes?: number): Promise<string | undefined>;
  close(): Promise<void>;
}

const MAX_VIEW_ENTRIES = 120_000;
const MAX_HEADER_BYTES = 64 * 1024 * 1024;
const MAX_TEXT_READ_BYTES = 16 * 1024 * 1024;
const JS_EXTENSIONS = ['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx'];
const TEXT_REFERENCE_EXTENSIONS = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.html', '.htm', '.css', '.json']);

export function isJavaScriptPath(path: string): boolean {
  return JS_EXTENSIONS.includes(extname(path).toLowerCase());
}

export function isReferenceTextPath(path: string): boolean {
  return TEXT_REFERENCE_EXTENSIONS.has(extname(path).toLowerCase());
}

async function openAsarBundle(filePath: string): Promise<StaticBundle | null> {
  const info = await stat(filePath);
  const handle = await open(filePath, 'r');
  try {
    const probe = Buffer.alloc(Math.min(info.size, 64));
    await handle.read(probe, 0, probe.length, 0);
    let parsedHeader: any;
    let headerStart = 0;
    let jsonLength = 0;
    for (const start of [8, 12, 16, 20]) {
      if (start > probe.length || start - 4 + 4 > probe.length) continue;
      const length = probe.readUInt32LE(start - 4);
      if (length <= 0 || length > MAX_HEADER_BYTES || start + length > info.size) continue;
      const headerBuffer = Buffer.alloc(length);
      await handle.read(headerBuffer, 0, length, start);
      try {
        const candidate = JSON.parse(headerBuffer.toString('utf8'));
        if (candidate && typeof candidate.files === 'object') {
          parsedHeader = candidate;
          headerStart = start;
          jsonLength = length;
          break;
        }
      } catch { /* try the next Pickle header layout */ }
    }
    if (!parsedHeader) {
      await handle.close();
      return null;
    }
    const entries: BundleEntry[] = [];
    const visit = (node: any, prefix = '') => {
      for (const [name, entry] of Object.entries(node?.files ?? {}) as [string, any][]) {
        if (entries.length >= MAX_VIEW_ENTRIES) return;
        const entryPath = prefix ? `${prefix}/${name}` : name;
        if (entry && typeof entry.files === 'object') visit(entry, entryPath);
        else if (entry && Number.isFinite(Number(entry.size))) {
          entries.push({
            path: entryPath,
            size: Number(entry.size),
            offset: Number(entry.offset ?? 0),
            unpacked: Boolean(entry.unpacked),
          });
        }
      }
    };
    visit(parsedHeader);
    const dataOffset = headerStart + jsonLength + ((4 - (jsonLength % 4)) % 4);
    const entryMap = new Map(entries.map((entry) => [entry.path, entry]));
    const totalPayloadBytes = entries.reduce((sum, entry) => sum + entry.size, 0);
    const unpackedRoot = `${filePath}.unpacked`;
    let closed = false;
    return {
      kind: 'asar',
      root: filePath,
      totalPayloadBytes,
      entries,
      entryMap,
      async readText(path: string, maxBytes = MAX_TEXT_READ_BYTES): Promise<string | undefined> {
        const entry = entryMap.get(path);
        if (!entry) return undefined;
        if (entry.unpacked) {
          try { return await readFile(join(unpackedRoot, path), 'utf8'); } catch { return undefined; }
        }
        const length = Math.min(entry.size, maxBytes);
        if (length <= 0) return '';
        const buffer = Buffer.alloc(length);
        const { bytesRead } = await handle.read(buffer, 0, length, dataOffset + entry.offset);
        return buffer.subarray(0, bytesRead).toString('utf8');
      },
      async close(): Promise<void> {
        if (closed) return;
        closed = true;
        await handle.close();
      },
    };
  } catch (error) {
    await handle.close();
    throw error;
  }
}

async function openDirectoryBundle(root: string): Promise<StaticBundle> {
  const entries: BundleEntry[] = [];
  async function visit(dir: string, prefix: string): Promise<void> {
    for (const item of await readdir(dir, { withFileTypes: true })) {
      if (entries.length >= MAX_VIEW_ENTRIES) return;
      if (item.isSymbolicLink() || item.name === '.git' || item.name === '.ai') continue;
      const absolute = join(dir, item.name);
      const relativePath = prefix ? `${prefix}/${item.name}` : item.name;
      if (item.isDirectory()) await visit(absolute, relativePath);
      else if (item.isFile()) {
        const info = await stat(absolute);
        entries.push({ path: normalizePath(relativePath), size: info.size, offset: 0, unpacked: false, abs: absolute });
      }
    }
  }
  await visit(root, '');
  entries.sort((a, b) => a.path.localeCompare(b.path));
  const entryMap = new Map(entries.map((entry) => [entry.path, entry]));
  return {
    kind: 'directory',
    root,
    totalPayloadBytes: entries.reduce((sum, entry) => sum + entry.size, 0),
    entries,
    entryMap,
    async readText(path: string, maxBytes = MAX_TEXT_READ_BYTES): Promise<string | undefined> {
      const entry = entryMap.get(path);
      if (!entry || !entry.abs) return undefined;
      try {
        if (entry.size <= maxBytes) return await readFile(entry.abs, 'utf8');
        const handle = await open(entry.abs, 'r');
        try {
          const buffer = Buffer.alloc(maxBytes);
          const { bytesRead } = await handle.read(buffer, 0, maxBytes, 0);
          return buffer.subarray(0, bytesRead).toString('utf8');
        } finally { await handle.close(); }
      } catch { return undefined; }
    },
    async close(): Promise<void> { /* nothing to close */ },
  };
}

async function openFileBundle(root: string): Promise<StaticBundle> {
  const info = await stat(root);
  const name = basename(root);
  const entry: BundleEntry = { path: name, size: info.size, offset: 0, unpacked: false, abs: root };
  return {
    kind: 'file',
    root,
    totalPayloadBytes: info.size,
    entries: [entry],
    entryMap: new Map([[name, entry]]),
    async readText(path: string, maxBytes = MAX_TEXT_READ_BYTES): Promise<string | undefined> {
      if (path !== name) return undefined;
      try {
        if (info.size <= maxBytes) return await readFile(root, 'utf8');
        const handle = await open(root, 'r');
        try {
          const buffer = Buffer.alloc(maxBytes);
          const { bytesRead } = await handle.read(buffer, 0, maxBytes, 0);
          return buffer.subarray(0, bytesRead).toString('utf8');
        } finally { await handle.close(); }
      } catch { return undefined; }
    },
    async close(): Promise<void> { /* nothing to close */ },
  };
}

export async function openStaticBundle(rootInput: string): Promise<StaticBundle> {
  const root = resolve(rootInput);
  const info = await stat(root);
  if (info.isDirectory()) return openDirectoryBundle(root);
  if (extname(root).toLowerCase() === '.asar') {
    const asar = await openAsarBundle(root);
    if (asar) return asar;
  }
  return openFileBundle(root);
}

export interface BootGraphFile {
  path: string;
  size: number;
  text: string;
}

export interface BootGraphNode {
  path: string;
  bytes: number;
  imports: string[];
  chain: string[];
}

export interface BootChain {
  chain: string[];
  bytes: number;
  leaf: string;
}

export interface BootGraphResult {
  entrypoints: string[];
  loaded: BootGraphNode[];
  totalBytes: number;
  topChains: BootChain[];
}

export function extractStaticImports(text: string): string[] {
  const sanitized = stripCommentsKeepingOffsets(text);
  const specs: string[] = [];
  const patterns = [
    /\bimport\s+(?:[^'"`;]*?\s+from\s+)?['"`]([^'"`]+)['"`]/g,
    /\bexport\s+(?:\*|\{[^}]*\})\s+from\s+['"`]([^'"`]+)['"`]/g,
    /\brequire\s*\(\s*['"`]([^'"`]+)['"`]\s*\)/g,
  ];
  for (const pattern of patterns) {
    pattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(sanitized)) !== null) specs.push(match[1]);
  }
  return [...new Set(specs)];
}

function candidatePaths(base: string): string[] {
  const candidates = [base];
  if (!extname(base)) for (const ext of ['.js', '.cjs', '.mjs', '.json', '.ts', '.tsx', '.jsx']) candidates.push(`${base}${ext}`);
  for (const ext of ['.js', '.cjs', '.mjs', '.json']) candidates.push(`${base}/index${ext}`);
  return candidates;
}

function resolveVirtualImport(from: string, spec: string, files: Map<string, BootGraphFile>): string | undefined {
  if (!spec || spec.startsWith('node:') || spec.startsWith('http:') || spec.startsWith('https:') || spec.startsWith('data:')) return undefined;
  const cleanSpec = spec.split('?')[0];
  if (cleanSpec.startsWith('.') || cleanSpec.startsWith('/')) {
    const base = cleanSpec.startsWith('/') ? cleanSpec.slice(1) : posix.join(posix.dirname(from), cleanSpec);
    const normalized = posix.normalize(base);
    if (normalized.startsWith('..')) return undefined;
    for (const candidate of candidatePaths(normalized)) if (files.has(candidate)) return candidate;
    return undefined;
  }
  // Package imports resolve through node_modules; only local shipped packages count toward boot bytes.
  let dir = posix.dirname(from);
  const roots: string[] = [];
  while (true) {
    roots.push(dir === '.' ? `node_modules/${cleanSpec}` : `${dir}/node_modules/${cleanSpec}`);
    if (dir === '.' || dir === '') break;
    const parent = posix.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  roots.push(`node_modules/${cleanSpec}`);
  for (const pkgRoot of roots) {
    for (const candidate of candidatePaths(pkgRoot)) if (files.has(candidate)) return candidate;
    const pkgJson = files.get(`${pkgRoot}/package.json`);
    if (pkgJson) {
      try {
        const pkg = JSON.parse(pkgJson.text);
        const main = typeof pkg.main === 'string' ? normalizePath(pkg.main) : '';
        const mainBase = posix.normalize(posix.join(pkgRoot, main || 'index.js'));
        for (const candidate of candidatePaths(mainBase)) if (files.has(candidate)) return candidate;
      } catch { /* fall through to index lookup */ }
    }
    for (const ext of ['.js', '.cjs', '.mjs', '.json']) {
      if (files.has(`${pkgRoot}/index${ext}`)) return `${pkgRoot}/index${ext}`;
    }
  }
  return undefined;
}

export function computeBootGraph(filesInput: BootGraphFile[], entrypoints: string[]): BootGraphResult {
  const files = new Map(filesInput.map((file) => [normalizePath(file.path), { ...file, path: normalizePath(file.path) }]));
  const normalizedEntries = [...new Set(entrypoints.map(normalizePath))].filter((path) => files.has(path));
  const nodes = new Map<string, BootGraphNode>();
  const queue = normalizedEntries.map((path) => ({ path, chain: [path] }));
  while (queue.length) {
    const { path, chain } = queue.shift()!;
    if (nodes.has(path)) continue;
    const file = files.get(path)!;
    const imports = isJavaScriptPath(path)
      ? extractStaticImports(file.text)
        .map((spec) => resolveVirtualImport(path, spec, files))
        .filter((target): target is string => Boolean(target) && target !== path)
      : isHtmlPath(path)
        ? extractHtmlScripts(file.text, path, files)
        : [];
    const uniqueImports = [...new Set(imports)];
    nodes.set(path, { path, bytes: file.size, imports: uniqueImports, chain });
    for (const target of uniqueImports) {
      if (!nodes.has(target)) queue.push({ path: target, chain: [...chain, target] });
    }
  }
  const loaded = [...nodes.values()];
  const chainBytes = (chain: string[]) => chain.reduce((sum, path) => sum + (nodes.get(path)?.bytes ?? 0), 0);
  const chainSeen = new Set<string>();
  const chains: BootChain[] = [];
  for (const node of loaded) {
    const key = node.chain.join('\u0000');
    if (chainSeen.has(key)) continue;
    chainSeen.add(key);
    chains.push({ chain: node.chain, bytes: chainBytes(node.chain), leaf: node.path });
  }
  chains.sort((a, b) => b.bytes - a.bytes || a.chain.length - b.chain.length || a.leaf.localeCompare(b.leaf));
  const totalBytes = loaded.reduce((sum, node) => sum + node.bytes, 0);
  return { entrypoints: normalizedEntries, loaded, totalBytes, topChains: chains.slice(0, 10) };
}

function isHtmlPath(path: string): boolean {
  const ext = extname(path).toLowerCase();
  return ext === '.html' || ext === '.htm';
}

function extractHtmlScripts(text: string, from: string, files: Map<string, BootGraphFile>): string[] {
  const found: string[] = [];
  const pattern = /<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const spec = match[1].split('?')[0];
    if (/^(?:https?:|data:|\/\/)/i.test(spec)) continue;
    const resolved = resolveVirtualImport(from, spec.startsWith('.') || spec.startsWith('/') ? spec : `./${spec}`, files);
    if (resolved) found.push(resolved);
  }
  return found;
}

async function discoverEntrypoints(bundle: StaticBundle, files: Map<string, BootGraphFile>): Promise<string[]> {
  const entries = new Set<string>();
  const packageText = await bundle.readText('package.json', 512 * 1024);
  if (packageText) {
    files.set('package.json', { path: 'package.json', size: bundle.entryMap.get('package.json')?.size ?? Buffer.byteLength(packageText), text: packageText });
    try {
      const pkg = JSON.parse(packageText);
      if (typeof pkg.main === 'string' && pkg.main.trim()) {
        const mainBase = normalizePath(posix.normalize(pkg.main.trim()));
        for (const candidate of candidatePaths(mainBase)) if (bundle.entryMap.has(candidate)) { entries.add(candidate); break; }
      }
    } catch { /* malformed package.json */ }
  }
  for (const htmlPath of ['index.html', 'renderer/index.html', 'src/index.html', 'app/index.html']) {
    const html = await bundle.readText(htmlPath, 512 * 1024);
    if (!html) continue;
    const htmlEntry = { path: htmlPath, size: bundle.entryMap.get(htmlPath)?.size ?? Buffer.byteLength(html), text: html };
    files.set(htmlPath, htmlEntry);
    for (const script of extractHtmlScripts(html, htmlPath, files)) entries.add(script);
    if (entries.size === 0) entries.add(htmlPath);
  }
  if (!entries.size) {
    for (const candidate of ['main.js', 'index.js', 'app.js', 'main.cjs', 'main.mjs', 'dist/main.js', 'src/main.js', 'app/main.js']) {
      if (bundle.entryMap.has(candidate)) { entries.add(candidate); break; }
    }
  }
  // Preloads are launched by BrowserWindow, not required by the main graph.
  for (const entry of bundle.entries) {
    const base = basename(entry.path).toLowerCase();
    if (/^preload[^/]*\.(?:cjs|mjs|js)$/.test(base) && entry.path.split('/').length <= 4) entries.add(entry.path);
  }
  return [...entries].filter((path) => bundle.entryMap.has(path));
}

export async function analyzeBootGraph(bundle: StaticBundle): Promise<BootGraphResult> {
  // Path-only map for resolution; text is filled lazily only for the boot closure.
  const files = new Map<string, BootGraphFile>();
  for (const entry of bundle.entries) files.set(entry.path, { path: entry.path, size: entry.size, text: '' });
  const discovered = await discoverEntrypoints(bundle, files);
  const pending = [...discovered];
  const seen = new Set<string>();
  const loaded = new Map<string, BootGraphFile>();
  const preloadPattern = /\bpreload\s*:\s*['"`]([^'"`]+)['"`]/g;
  while (pending.length) {
    const path = pending.shift()!;
    if (seen.has(path)) continue;
    seen.add(path);
    const entry = bundle.entryMap.get(path);
    if (!entry) continue;
    let file = files.get(path)!;
    if (isJavaScriptPath(path) || isHtmlPath(path)) {
      const text = await bundle.readText(path, MAX_TEXT_READ_BYTES);
      if (text === undefined) continue;
      file = { path, size: entry.size, text };
      files.set(path, file);
      loaded.set(path, file);
    }
    if (isJavaScriptPath(path)) {
      const specs = extractStaticImports(file.text);
      for (const spec of specs) {
        const target = resolveVirtualImport(path, spec, files);
        if (target && !seen.has(target)) pending.push(target);
      }
      preloadPattern.lastIndex = 0;
      let match: RegExpExecArray | null;
      const sanitized = stripCommentsKeepingOffsets(file.text);
      while ((match = preloadPattern.exec(sanitized)) !== null) {
        const spec = match[1];
        const base = spec.startsWith('.') || spec.startsWith('/') ? spec : `./${spec}`;
        const target = resolveVirtualImport(path, base, files);
        if (target && !seen.has(target)) pending.push(target);
      }
    } else if (isHtmlPath(path)) {
      for (const script of extractHtmlScripts(file.text, path, files)) {
        if (!seen.has(script)) pending.push(script);
      }
    }
  }
  // Keep package.json texts already loaded by discoverEntrypoints plus the loaded closure.
  const graphFiles = new Map<string, BootGraphFile>(loaded);
  for (const [path, file] of files) if (file.text && !graphFiles.has(path)) graphFiles.set(path, file);
  return computeBootGraph([...graphFiles.values()], discovered);
}
