import { basename, extname } from 'node:path';
import type { ReMapRow } from './re.js';

export const UI_SCANNER_VERSION = '1';
export const UI_CATEGORIES = ['ui-windows', 'ui-menus', 'ui-tokens', 'ui-perf'] as const;
export type UiCategory = (typeof UI_CATEGORIES)[number];

/** Extensions the baseline map treats as opaque but the UI pass still reads. */
export const UI_EXTRA_EXTENSIONS = new Set(['.css', '.scss', '.less', '.vue', '.svelte', '.qml']);

const PER_KIND_CAP: Record<UiCategory, number> = { 'ui-windows': 60, 'ui-menus': 60, 'ui-tokens': 160, 'ui-perf': 80 };
const MAX_UI_ROWS_PER_FILE = 240;
const VALUE_LIMIT = 300;
const SNIPPET_LIMIT = 320;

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

function clean(value: string): string {
  return value.replace(/\s+/g, ' ').trim().slice(0, VALUE_LIMIT);
}

/** Text following a match, used to capture constructor options objects. */
function snippet(text: string, index: number): string {
  const open = text.indexOf('{', index);
  if (open < 0 || open - index > 64) return '';
  return clean(text.slice(open, open + SNIPPET_LIMIT));
}

const UI_CODE_EXTENSIONS = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.html', '.vue', '.svelte', '.qml']);

/**
 * Bounded, read-only UI/layout extraction over one text slice (source file or
 * packed ASAR entry). Returns ReMapRows tagged with a ui-* category; the
 * caller applies the global per-category row cap.
 */
export function scanUiText(text: string, logicalPath: string): ReMapRow[] {
  const rows: ReMapRow[] = [];
  const starts = lineStarts(text);
  const counts: Record<string, number> = {};
  const seen = new Set<string>();
  const ext = extname(logicalPath).toLowerCase();
  const emit = (category: UiCategory, index: number, value: string) => {
    const used = counts[category] ?? 0;
    if (used >= PER_KIND_CAP[category] || rows.length >= MAX_UI_ROWS_PER_FILE) return;
    const dedupe = `${category}\0${value}`;
    if (seen.has(dedupe)) return;
    seen.add(dedupe);
    counts[category] = used + 1;
    rows.push({ category, path: logicalPath, line: lineAt(starts, index), value: clean(value) });
  };
  const each = (pattern: RegExp, category: UiCategory, format: (m: RegExpExecArray) => string) => {
    pattern.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = pattern.exec(text)) !== null) emit(category, m.index, format(m));
  };

  const base = basename(logicalPath);
  if (/\.(?:tsx|jsx|vue|svelte)$/i.test(base)) {
    const kind = base.match(/(modal|dialog|drawer|sidebar|layout|shell|card|window|view|page|panel|popover|tooltip|toast|navbar|header|footer|settings|onboarding)/i);
    if (kind) emit('ui-windows', 0, `component-file ${base} (~${kind[1].toLowerCase()})`);
  }
  if (/tailwind\.config\.(?:js|ts|cjs|mjs)$/i.test(base)) emit('ui-tokens', 0, `tailwind config ${base}`);

  // Windows, shells & views
  each(/\bnew\s+(?:[A-Za-z_$][\w$]*\.)*(BrowserWindow|BrowserView|WebContentsView|BaseWindow|Window|ApplicationWindow|NSWindow|GtkApplicationWindow|GtkWindow|AdwApplicationWindow|GtkPopover)\s*\(/g, 'ui-windows',
    (m) => `window ctor ${m[1]}${snippet(text, m.index)}`);
  each(/\bwebPreferences\s*:\s*\{/g, 'ui-windows', (m) => `webPreferences ${snippet(text, m.index)}`);
  each(/\btitleBarStyle\s*:|\bvibrancy\s*:|\btrafficLightPosition\s*:/g, 'ui-windows', (m) => `window-option ${m[0].replace(/\s*:$/, '')}`);
  each(/\bWindowGroup\b|\bMenuBarExtra\b|\b@main\b|\bstruct\s+\w+View\b|\bNSWindow\b/g, 'ui-windows', (m) => `swiftui/appKit ${m[0]}`);
  each(/\bGtkApplicationWindow\b|\bGtkWindow\b|\bGtkListView\b|\bGtkColumnView\b|\bAdw\w+|\blibadwaita\b|\bgtk4\b/gi, 'ui-windows', (m) => `gtk ${m[0]}`);
  if (ext === '.qml') each(/\bApplicationWindow\b|\bPane\b|\bDialog\b|\bDrawer\b|\bWindow\s*\{/g, 'ui-windows', (m) => `qml ${m[0]}`);
  each(/\b(?:path|to)\s*[:=]\s*['"`](\/[^'"`\s/][^'"`\s]{0,120})['"`]/g, 'ui-windows', (m) => `route ${m[1]}`);
  each(/\bcreateBrowserRouter\b|\bcreateHashRouter\b|\bRouterProvider\b|\buseRoutes\b|<Route\b/g, 'ui-windows', (m) => `router ${m[0]}`);

  // Menus, tray & keybindings
  each(/\bMenu\.buildFromTemplate\b|\bMenu\.setApplicationMenu\b|\bnew\s+Tray\s*\(|\bglobalShortcut\.register\b|\bregisterShortcut\b|\bbefore-quit-requests?\b/gi, 'ui-menus', (m) => `menu/tray ${m[0]}`);
  each(/(?:CmdOrCtrl|CommandOrControl|Ctrl|Alt|Shift|Cmd|Super|Meta)(?:\+[A-Za-z0-9]+)+/g, 'ui-menus', (m) => `accelerator ${m[0]}`);
  each(/addEventListener\(\s*['"`]key(?:down|press|up)['"`]|\.on\(\s*['"`]key(?:down|press|up)['"`]|\bonkey(?:down|press|up)\b|\buseHotkeys\b|\buseKeyboardShortcut\b|\bmousetrap\b|\btinykeys\b|\bhotkeys-js\b|\breact-hotkeys-hook\b|\bkbar\b|\bcmdk\b/gi, 'ui-menus', (m) => `keybinding ${m[0]}`);

  // Design tokens & theme
  each(/--[a-zA-Z_][\w-]*\s*:\s*[^;{}\n]{1,120}/g, 'ui-tokens', (m) => `token ${m[0]}`);
  each(/\bfont-family\s*:\s*[^;{}\n]{1,120}/gi, 'ui-tokens', (m) => `font ${m[0]}`);
  each(/\bprefers-color-scheme\b|\bnativeTheme\b|\bdata-theme\b|\bclassList\.(?:toggle|add|remove)\(\s*['"`][^'"`]*(?:dark|light|theme)[^'"`]*['"`]|\bThemeProvider\b|\bnext-themes\b|\bdarkMode\s*:/gi, 'ui-tokens', (m) => `theme ${m[0]}`);

  // Performance-relevant UI signals
  each(/\breact-window\b|\breact-virtual\b|@tanstack\/react-virtual|\bvirtuoso\b|\bGtkListView\b|\bColumnWindow\b|\bFixedSizeList\b|\bVariableSizeList\b|\buseVirtuali[sz]er\w*|\bvirtualiz\w*/gi, 'ui-perf', (m) => `virtualization ${m[0]}`);
  each(/\bframer-motion\b|\bmotion\.(?:div|span|ul|li|p)\b|\brequestAnimationFrame\b|\blottie\b|@react-three|\bfrom\s+['"`]three['"`]|\bpixi\.js\b|\bkonva\b|\bpaper\.js\b|\bgsap\b|\bOffscreenCanvas\b|getContext\(\s*['"`](?:webgl2?|webgpu|2d)['"`]/gi, 'ui-perf', (m) => `heavy-ui ${m[0]}`);
  each(/\bnew\s+Image\s*\(|\bcreateImageBitmap\b|\bimg\.decode\s*\(|\bcaches\.open\b|\bCacheStorage\b|\bnavigator\.serviceWorker\b/gi, 'ui-perf', (m) => `asset-cache ${m[0]}`);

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
