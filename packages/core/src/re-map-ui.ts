import { basename, extname } from 'node:path';
import type { ReMapRow } from './re.js';

export const UI_SCANNER_VERSION = '3';
export const UI_CATEGORIES = ['ui-windows', 'ui-menus', 'ui-tokens', 'ui-perf'] as const;
export type UiCategory = (typeof UI_CATEGORIES)[number];

/** Extensions the baseline map treats as opaque but the UI pass still reads. */
export const UI_EXTRA_EXTENSIONS = new Set(['.css', '.scss', '.less', '.vue', '.svelte', '.qml']);

export interface UiScanOptions { deep?: boolean }

const PER_KIND_CAP: Record<UiCategory, number> = { 'ui-windows': 60, 'ui-menus': 60, 'ui-tokens': 160, 'ui-perf': 80 };
const MAX_UI_ROWS_PER_FILE = 240;
const VALUE_LIMIT = 300;
const SNIPPET_LIMIT = 320;
// --deep raises the bounds for agents that want fuller constructor options.
const DEEP_PER_KIND_CAP: Record<UiCategory, number> = { 'ui-windows': 120, 'ui-menus': 120, 'ui-tokens': 320, 'ui-perf': 160 };
const DEEP_MAX_UI_ROWS_PER_FILE = 480;
const DEEP_VALUE_LIMIT = 600;
const DEEP_SNIPPET_LIMIT = 1500;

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

function clean(value: string, limit = VALUE_LIMIT): string {
  return value.replace(/\s+/g, ' ').trim().slice(0, limit);
}

/** Text following a match, used to capture constructor options objects. */
function snippet(text: string, index: number, limit = SNIPPET_LIMIT): string {
  const open = text.indexOf('{', index);
  if (open < 0 || open - index > 64) return '';
  return clean(text.slice(open, open + limit), limit);
}

/** Balanced-brace slice starting at the '{' at openIndex, string-aware, bounded. */
function braceSlice(text: string, openIndex: number, limit: number): string {
  if (openIndex < 0 || text[openIndex] !== '{') return '';
  
  // Fast path for simple cases: single-line or small objects
  const end = Math.min(text.length, openIndex + limit);
  const quickEnd = Math.min(end, openIndex + 200);
  let depth = 0;
  let hasNesting = false;
  
  for (let i = openIndex; i < quickEnd; i++) {
    const ch = text[i];
    if (ch === '"' || ch === "'" || ch === '`') {
      i++;
      while (i < quickEnd && text[i] !== ch) { if (text[i] === '\\') i++; i++; }
      continue;
    }
    if (ch === '{') {
      depth++;
      if (depth > 1) hasNesting = true;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) return text.slice(openIndex, i + 1);
    }
  }
  
  // If we found it in fast path, return early
  if (depth === 0 || quickEnd >= end) return text.slice(openIndex, Math.min(quickEnd, end));
  
  // Full scan for complex nested objects
  depth = 0;
  for (let i = openIndex; i < end; i++) {
    const ch = text[i];
    if (ch === '"' || ch === "'" || ch === '`') {
      i++;
      while (i < end && text[i] !== ch) { if (text[i] === '\\') i++; i++; }
      continue;
    }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return text.slice(openIndex, i + 1);
    }
  }
  return text.slice(openIndex, end);
}

/** Scalar field value inside an object literal (no nested-object descent). */
function field(obj: string, key: string): string | undefined {
  const m = obj.match(new RegExp(`\\b${key}\\s*:\\s*([^,}\\n]{1,60})`));
  return m ? clean(m[1].replace(/^['"`]|['"`]$/g, ''), 60) : undefined;
}

const WINDOW_BOOL_KEYS = ['frame', 'transparent', 'resizable', 'minimizable', 'maximizable', 'closable', 'fullscreenable', 'skipTaskbar', 'alwaysOnTop', 'hasShadow', 'hiddenInMissionControl', 'focusable', 'movable', 'enableLargerThanScreen', 'acceptFirstMouse', 'roundedCorners', 'show', 'modal'];
const WEBPREFS_KEYS = ['nodeIntegration', 'contextIsolation', 'sandbox', 'webSecurity', 'backgroundThrottling', 'spellcheck', 'disableDialogs', 'allowRunningInsecureContent'];

/** Compact structured summary of a window constructor's options object. */
function describeWindowOptions(text: string, matchIndex: number, deep: boolean): string {
  const open = text.indexOf('{', matchIndex);
  if (open < 0 || open - matchIndex > 96) return '';
  const options = braceSlice(text, open, deep ? 12000 : 4000);
  if (!options) return '';
  const parts: string[] = [];
  for (const key of ['width', 'height', 'minWidth', 'minHeight', 'x', 'y', 'opacity']) {
    const value = field(options, key);
    if (value !== undefined) parts.push(`${key}=${value}`);
  }
  for (const key of WINDOW_BOOL_KEYS) {
    const value = field(options, key);
    if (value !== undefined && value !== 'undefined') parts.push(`${key}=${value}`);
  }
  for (const key of ['titleBarStyle', 'vibrancy', 'title']) {
    const value = field(options, key);
    if (value !== undefined) parts.push(`${key}=${value}`);
  }
  const wpMatch = /\bwebPreferences\s*:\s*\{/.exec(options);
  if (wpMatch) {
    const wpOpen = options.indexOf('{', wpMatch.index);
    const wp = braceSlice(options, wpOpen, 3000);
    const flags: string[] = [];
    for (const key of WEBPREFS_KEYS) {
      const value = field(wp, key);
      if (value === 'true') flags.push(key);
      else if (value === 'false') flags.push(`!${key}`);
    }
    if (/\bpreload\s*:/.test(wp)) flags.push('preload');
    const partition = field(wp, 'partition');
    if (partition !== undefined) flags.push(`partition=${partition}`);
    if (flags.length) parts.push(`wp[${flags.join(' ')}]`);
  }
  return parts.length ? `{${parts.join(' ')}}` : '';
}

/** First page-load call (loadURL/loadFile/loadData) shortly after a window ctor. */
function nearbyPageLoad(text: string, fromIndex: number): string {
  const window_ = text.slice(fromIndex, fromIndex + 8000);
  const m = /\.(loadURL|loadFile|loadData)\s*\(\s*([^)]{1,160})/.exec(window_);
  if (!m) return '';
  return `→ ${m[1]}(${clean(m[2], 120)})`;
}

const FS_ROOT = /^\/(?:System|Users|Library|Applications|Volumes|private|tmp)\b|^\/(?:usr|var|etc|opt|home|root|nix|run|dev|proc|sys|bin|sbin|lib|lib64|boot|mnt|media|srv)\b|^[A-Za-z]:[\\/]/;
const TRAILING_EXT = /\.[a-z0-9]{1,6}$/i;

/** Heuristic: keep app routes, drop filesystem paths that leaked into `path:`/`to:` keys. */
function looksLikeRoute(path: string): boolean {
  if (!/^\/[A-Za-z0-9_\-./:{}*[\]]+$/.test(path)) return false;
  if (path.includes('..') || FS_ROOT.test(path)) return false;
  const last = path.split('?')[0];
  if (TRAILING_EXT.test(last)) return false;
  return true;
}

const UI_CODE_EXTENSIONS = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.html', '.vue', '.svelte', '.qml']);

/**
 * Bounded, read-only UI/layout extraction over one text slice (source file or
 * packed ASAR entry). Returns ReMapRows tagged with a ui-* category; the
 * caller applies the global per-category row cap. `deep` widens snippet and
 * row budgets for callers that want fuller constructor options.
 */
export function scanUiText(text: string, logicalPath: string, options: UiScanOptions = {}): ReMapRow[] {
  const deep = options.deep === true;
  const valueLimit = deep ? DEEP_VALUE_LIMIT : VALUE_LIMIT;
  const snippetLimit = deep ? DEEP_SNIPPET_LIMIT : SNIPPET_LIMIT;
  const perKindCap = deep ? DEEP_PER_KIND_CAP : PER_KIND_CAP;
  const maxRowsPerFile = deep ? DEEP_MAX_UI_ROWS_PER_FILE : MAX_UI_ROWS_PER_FILE;
  const rows: ReMapRow[] = [];
  // Lazy lineStarts construction - only build when needed
  let starts: number[] | null = null;
  const getLineStarts = () => {
    if (!starts) starts = lineStarts(text);
    return starts;
  };
  const counts: Record<string, number> = {};
  const seen = new Set<string>();
  const ext = extname(logicalPath).toLowerCase();
  const emit = (category: UiCategory, index: number, value: string) => {
    if (!value.trim()) return;
    const used = counts[category] ?? 0;
    if (used >= perKindCap[category] || rows.length >= maxRowsPerFile) return;
    const dedupe = `${category}\0${value}`;
    if (seen.has(dedupe)) return;
    seen.add(dedupe);
    counts[category] = used + 1;
    rows.push({ category, path: logicalPath, line: lineAt(getLineStarts(), index), value: clean(value, valueLimit) });
  };
  const each = (pattern: RegExp, category: UiCategory, format: (m: RegExpExecArray) => string) => {
    // Early termination: skip if category already full
    if ((counts[category] ?? 0) >= perKindCap[category]) return;
    pattern.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = pattern.exec(text)) !== null) {
      emit(category, m.index, format(m));
      // Once this category (or the file) is full, later matches cannot emit.
      if ((counts[category] ?? 0) >= perKindCap[category] || rows.length >= maxRowsPerFile) break;
    }
  };

  const base = basename(logicalPath);
  if (/\.(?:tsx|jsx|vue|svelte)$/i.test(base)) {
    const kind = base.match(/(modal|dialog|drawer|sidebar|layout|shell|card|window|view|page|panel|popover|tooltip|toast|navbar|header|footer|settings|onboarding)/i);
    if (kind) emit('ui-windows', 0, `component-file ${base} (~${kind[1].toLowerCase()})`);
  }
  if (/tailwind\.config\.(?:js|ts|cjs|mjs)$/i.test(base)) emit('ui-tokens', 0, `tailwind config ${base}`);

  // Phase 2 Optimization: Combined patterns to reduce regex passes
  // Windows, shells & views - Combined window constructor and options patterns
  each(/\bnew\s+(?:[A-Za-z_$][\w$]*\.)*(BrowserWindow|BrowserView|WebContentsView|BaseWindow|Window|ApplicationWindow|NSWindow|GtkApplicationWindow|GtkWindow|AdwApplicationWindow|GtkPopover)\s*\(/g, 'ui-windows',
    (m) => `window ctor ${m[1]}${describeWindowOptions(text, m.index, deep) || snippet(text, m.index, snippetLimit)}${nearbyPageLoad(text, m.index + m[0].length)}`);
  
  // Combined window-related patterns (webPreferences, titleBarStyle, etc.)
  each(/\b(?:webPreferences|titleBarStyle|vibrancy|trafficLightPosition)\s*:/g, 'ui-windows', (m) => {
    const key = m[0].replace(/\s*:$/, '');
    return key === 'webPreferences' ? `webPreferences ${snippet(text, m.index, snippetLimit)}` : `window-option ${key}`;
  });
  
  // Framework-specific UI patterns
  each(/\b(?:WindowGroup|MenuBarExtra|@main|NSWindow)\b|\bstruct\s+\w+View\b/g, 'ui-windows', (m) => `swiftui/appKit ${m[0]}`);
  each(/\b(?:GtkApplicationWindow|GtkWindow|GtkListView|GtkColumnView|libadwaita|gtk4)\b|\bAdw\w+/gi, 'ui-windows', (m) => `gtk ${m[0]}`);
  if (ext === '.qml') each(/\b(?:ApplicationWindow|Pane|Dialog|Drawer)\b|\bWindow\s*\{/g, 'ui-windows', (m) => `qml ${m[0]}`);
  
  // Route patterns combined
  each(/\b(?:path|to)\s*[:=]\s*['"`](\/[^'"`\s/][^'"`\s]{0,120})['"`]|<Route\b[^>]*?\bpath\s*=\s*['"`]([^'"`]+)['"`]|\bcreateFileRoute\(\s*['"`]([^'"`]+)['"`]/g, 'ui-windows', (m) => {
    const route = m[1] || m[2] || m[3];
    if (m[1] && !looksLikeRoute(m[1])) return '';
    return `route ${route}`;
  });
  
  // Router libraries
  each(/\b(?:createBrowserRouter|createHashRouter|RouterProvider|useRoutes)\b|<Route\b/g, 'ui-windows', (m) => `router ${m[0]}`);
  
  // Page load methods
  each(/\.(?:loadURL|loadFile|loadData)\s*\(\s*['"`]([^'"`]{1,160})['"`]/g, 'ui-windows', (m) => `page-load ${m[0].slice(0, m[0].indexOf('('))} ${m[1]}`);

  // Menus, tray & keybindings - Combined menu/tray patterns
  each(/\b(?:Menu\.buildFromTemplate|Menu\.setApplicationMenu)\b|\bnew\s+Tray\s*\(|\b(?:globalShortcut\.register|registerShortcut|before-quit-requests?)\b/gi, 'ui-menus', (m) => `menu/tray ${m[0]}`);
  
  // Keyboard patterns combined
  each(/(?:CmdOrCtrl|CommandOrControl|Ctrl|Alt|Shift|Cmd|Super|Meta)(?:\+[A-Za-z0-9]+)+|\b(?:useHotkeys|useKeyboardShortcut|mousetrap|tinykeys|hotkeys-js|react-hotkeys-hook|kbar|cmdk)\b/gi, 'ui-menus', (m) => 
    m[0].includes('+') ? `accelerator ${m[0]}` : `keybinding ${m[0]}`
  );
  
  // Key event listeners
  each(/\b(?:addEventListener|\.on)\(\s*['"`]key(?:down|press|up)['"`]|\bonkey(?:down|press|up)\b/gi, 'ui-menus', (m) => `key-listener ${m[0]}`);

  // Design tokens & theme - CSS variables and fonts
  each(/--[a-zA-Z_][\w-]*\s*:\s*[^;{}\n]{1,120}|\bfont-family\s*:\s*[^;{}\n]{1,120}/gi, 'ui-tokens', (m) => 
    m[0].startsWith('--') ? `token ${m[0]}` : `font ${m[0]}`
  );
  
  // Theme-related patterns combined
  each(/\b(?:prefers-color-scheme|nativeTheme|data-theme|ThemeProvider|next-themes|darkMode)\b|\bclassList\.(?:toggle|add|remove)\(\s*['"`][^'"`]*(?:dark|light|theme)[^'"`]*['"`]/gi, 'ui-tokens', (m) => `theme ${m[0]}`);

  // Performance-relevant UI signals - Virtualization libraries combined
  each(/\b(?:react-window|react-virtual|virtuoso|GtkListView|ColumnWindow|FixedSizeList|VariableSizeList)\b|@tanstack\/react-virtual|\buseVirtuali[sz]er\w*|\bvirtualiz\w*/gi, 'ui-perf', (m) => `virtualization ${m[0]}`);
  
  // Heavy UI/animation libraries combined
  each(/\b(?:framer-motion|lottie|pixi\.js|konva|paper\.js|gsap|OffscreenCanvas)\b|\bmotion\.(?:div|span|ul|li|p)\b|\brequestAnimationFrame\b|@react-three|\bfrom\s+['"`]three['"`]|getContext\(\s*['"`](?:webgl2?|webgpu|2d)['"`]/gi, 'ui-perf', (m) => `heavy-ui ${m[0]}`);
  
  // Asset/cache patterns combined
  each(/\bnew\s+Image\s*\(|\b(?:createImageBitmap|caches\.open|CacheStorage|navigator\.serviceWorker)\b|\bimg\.decode\s*\(/gi, 'ui-perf', (m) => `asset-cache ${m[0]}`);

  return rows;
}

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.ico', '.avif']);
const MEDIA_EXTENSIONS = new Set(['.mp4', '.webm', '.mov', '.mp3', '.wav', '.ogg']);
const FONT_EXTENSIONS = new Set(['.woff', '.woff2', '.ttf', '.otf', '.eot']);

/** One-line asset inventory row for the ui-perf category, or null when empty. */
export function summarizeUiAssets(paths: string[]): string | null {
  const counts = { image: 0, media: 0, font: 0 };
  for (const path of paths) {
    const ext = extname(path).toLowerCase();
    if (IMAGE_EXTENSIONS.has(ext)) counts.image++;
    else if (MEDIA_EXTENSIONS.has(ext)) counts.media++;
    else if (FONT_EXTENSIONS.has(ext)) counts.font++;
  }
  const parts = [
    counts.image ? `${counts.image} images` : '',
    counts.media ? `${counts.media} media` : '',
    counts.font ? `${counts.font} fonts` : '',
  ].filter(Boolean);
  return parts.length ? `asset inventory: ${parts.join(', ')}` : null;
}
