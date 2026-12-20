import { basename, extname } from 'node:path';
import type { ReMapRow } from './re.js';

export const LEAN_SCANNER_VERSION = '2';
export const LEAN_CATEGORIES = ['lean-process', 'lean-timers', 'lean-memory', 'lean-deps'] as const;
export type LeanCategory = (typeof LEAN_CATEGORIES)[number];

export type LeanSeverity = 'high' | 'medium' | 'low';

export interface LeanScanOptions { 
  /** Enable deeper scanning with more patterns */
  deep?: boolean;
}

export interface LeanFinding extends ReMapRow {
  severity: LeanSeverity;
  hint: string;
}

const PER_KIND_CAP: Record<LeanCategory, number> = { 
  'lean-process': 100, 
  'lean-timers': 100, 
  'lean-memory': 150, 
  'lean-deps': 80 
};
const MAX_LEAN_ROWS_PER_FILE = 300;
const VALUE_LIMIT = 350;

// Known heavyweight packages that impact startup/memory
const HEAVY_PACKAGES = new Map<string, { severity: LeanSeverity; hint: string }>([
  // Electron & Chromium
  ['electron', { severity: 'high', hint: 'Consider lighter alternatives for simple UIs' }],
  ['electron-builder', { severity: 'low', hint: 'Dev dependency only - exclude from production' }],
  
  // Bundlers (should be dev-only)
  ['webpack', { severity: 'medium', hint: 'Should be devDependency only' }],
  ['vite', { severity: 'low', hint: 'Should be devDependency only' }],
  ['rollup', { severity: 'low', hint: 'Should be devDependency only' }],
  
  // Heavy frameworks
  ['@angular/core', { severity: 'high', hint: 'Large bundle size - consider tree-shaking' }],
  ['react-dom', { severity: 'medium', hint: 'Consider preact for smaller footprint' }],
  
  // ORMs & Database
  ['typeorm', { severity: 'high', hint: 'Heavy ORM - consider lighter query builders' }],
  ['prisma', { severity: 'high', hint: 'Large runtime - evaluate connection pooling' }],
  ['sequelize', { severity: 'high', hint: 'Heavy ORM with metadata reflection' }],
  ['mongoose', { severity: 'medium', hint: 'Lazy-load models, avoid eager schemas' }],
  
  // Analytics & Telemetry
  ['@sentry/electron', { severity: 'medium', hint: 'Defer initialization until after startup' }],
  ['mixpanel', { severity: 'medium', hint: 'Lazy-load analytics SDK' }],
  ['amplitude-js', { severity: 'medium', hint: 'Defer until user interaction' }],
  ['google-analytics', { severity: 'low', hint: 'Load asynchronously' }],
  
  // Icon packs (often imported wholesale)
  ['@fortawesome/free-solid-svg-icons', { severity: 'medium', hint: 'Import individual icons, not entire pack' }],
  ['react-icons', { severity: 'low', hint: 'Use tree-shakeable imports' }],
  ['@material-ui/icons', { severity: 'medium', hint: 'Import individual icons only' }],
  
  // Large utility libraries
  ['lodash', { severity: 'low', hint: 'Use lodash-es for tree-shaking or individual imports' }],
  ['moment', { severity: 'medium', hint: 'Replace with day.js or date-fns for smaller size' }],
  ['axios', { severity: 'low', hint: 'Consider native fetch API' }],
  
  // PDF & Document processing
  ['pdfjs-dist', { severity: 'high', hint: 'Large WASM bundle - lazy load on demand' }],
  ['mammoth', { severity: 'medium', hint: 'Lazy load document converter' }],
  
  // Video/Audio processing
  ['ffmpeg', { severity: 'high', hint: 'Heavy native binary - spawn only when needed' }],
  ['fluent-ffmpeg', { severity: 'high', hint: 'Large processing library - lazy load' }],
]);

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

/**
 * Analyze package.json for heavy dependencies
 */
export function scanPackageJsonLean(text: string, path: string): LeanFinding[] {
  const findings: LeanFinding[] = [];
  
  try {
    const pkg = JSON.parse(text);
    const deps = { ...pkg.dependencies, ...pkg.optionalDependencies };
    
    for (const [name, version] of Object.entries(deps)) {
      const heavy = HEAVY_PACKAGES.get(name);
      if (heavy) {
        findings.push({
          category: 'lean-deps',
          path,
          line: 0,
          value: `${name}@${version}`,
          severity: heavy.severity,
          hint: heavy.hint,
        });
      }
    }
    
    // Check for duplicate similar packages
    const similar = new Map<string, string[]>();
    for (const name of Object.keys(deps)) {
      const base = name.replace(/^@[\w-]+\//, '').replace(/-\w+$/, '');
      if (!similar.has(base)) similar.set(base, []);
      similar.get(base)!.push(name);
    }
    
    for (const [base, packages] of similar) {
      if (packages.length > 1 && packages.some(p => ['react', 'vue', 'angular', 'jquery'].includes(base))) {
        findings.push({
          category: 'lean-deps',
          path,
          line: 0,
          value: `potential duplicates: ${packages.join(', ')}`,
          severity: 'medium',
          hint: 'Multiple similar packages - review for consolidation',
        });
      }
    }
  } catch {
    // Malformed package.json, ignore
  }
  
  return findings;
}

/**
 * Scan source code for lean footprint issues
 */
export function scanLeanText(text: string, logicalPath: string, options: LeanScanOptions = {}): LeanFinding[] {
  const deep = options.deep === true;
  const perKindCap = PER_KIND_CAP;
  const maxRowsPerFile = MAX_LEAN_ROWS_PER_FILE;
  const findings: LeanFinding[] = [];
  
  // Lazy lineStarts construction
  let starts: number[] | null = null;
  const getLineStarts = () => {
    if (!starts) starts = lineStarts(text);
    return starts;
  };
  
  const counts: Record<string, number> = {};
  const seen = new Set<string>();
  
  const emit = (category: LeanCategory, index: number, value: string, severity: LeanSeverity, hint: string) => {
    if (!value.trim()) return;
    const used = counts[category] ?? 0;
    if (used >= perKindCap[category] || findings.length >= maxRowsPerFile) return;
    const dedupe = `${category}\0${value}`;
    if (seen.has(dedupe)) return;
    seen.add(dedupe);
    counts[category] = used + 1;
    findings.push({ 
      category, 
      path: logicalPath, 
      line: lineAt(getLineStarts(), index), 
      value: clean(value), 
      severity,
      hint,
    });
  };
  
  const each = (pattern: RegExp, category: LeanCategory, severity: LeanSeverity, format: (m: RegExpExecArray) => { value: string; hint: string; severity?: LeanSeverity }) => {
    if ((counts[category] ?? 0) >= perKindCap[category]) return;
    pattern.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = pattern.exec(text)) !== null) {
      const result = format(m);
      emit(category, m.index, result.value, result.severity ?? severity, result.hint);
      if ((counts[category] ?? 0) >= perKindCap[category] || findings.length >= maxRowsPerFile) break;
    }
  };
  
  // Skip minified files (heuristic: long lines, low whitespace ratio)
  const lines = text.split('\n');
  const avgLineLength = text.length / lines.length;
  if (avgLineLength > 500 && text.replace(/\s/g, '').length / text.length > 0.85) {
    return findings; // Likely minified, skip
  }
  
  const ext = extname(logicalPath).toLowerCase();
  const isJavaScript = ['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx'].includes(ext);
  
  if (!isJavaScript) return findings;
  
  // 1. Process & Helper Spawns
  each(
    /(?<![.\w$])(child_process|spawn|exec|execFile|fork|execSync|execFileSync|spawnSync)\s*\(/g,
    'lean-process',
    'high',
    (m) => ({
      value: `process spawn: ${m[1]}()`,
      hint: 'Defer process spawn until needed; avoid synchronous variants',
    })
  );
  
  each(
    /\bnew\s+BrowserWindow\s*\(/g,
    'lean-process',
    'medium',
    (m) => ({
      value: 'new BrowserWindow()',
      hint: 'Defer window creation until user action or lazy-load windows',
    })
  );
  
  each(
    /\bnew\s+UtilityProcess\s*\(/g,
    'lean-process',
    'high',
    (m) => ({
      value: 'new UtilityProcess()',
      hint: 'Spawn utility processes on demand, not at startup',
    })
  );
  
  each(
    /\b(Worker|SharedWorker)\s*\(\s*['"`]/g,
    'lean-process',
    'medium',
    (m) => ({
      value: `${m[1]} creation`,
      hint: 'Lazy-instantiate workers when computation is needed',
    })
  );
  
  // 2. Background Timers & Polling
  each(
    /\bsetInterval\s*\(\s*[^,]+,\s*(\d[\d_]*)/g,
    'lean-timers',
    'high',
    (m) => {
      const interval = parseInt(m[1].replace(/_/g, ''), 10);
      const severity: LeanSeverity = interval < 100 ? 'high' : interval < 1000 ? 'medium' : 'low';
      return {
        value: `setInterval(${interval}ms)`,
        severity,
        hint: interval < 100 ? 'Very tight loop - use requestAnimationFrame or debounce' : 'Consider starting timers on user interaction',
      };
    }
  );
  
  each(
    /\bsetTimeout\s*\(\s*function[^}]*\bsetTimeout\b/g,
    'lean-timers',
    'high',
    (m) => ({
      value: 'setTimeout loop (recursive)',
      hint: 'Self-calling setTimeout creates polling loop - add exit condition',
    })
  );
  
  each(
    /\bfs\.watch\s*\(\s*['"`]([^'"`]{0,60})['"`]/g,
    'lean-timers',
    'medium',
    (m) => ({
      value: `fs.watch('${m[1]}')`,
      hint: 'Broad file watchers consume resources - scope to specific files',
    })
  );
  
  each(
    /\b(requestAnimationFrame|setImmediate)\s*\([^)]*\b\1\b/g,
    'lean-timers',
    'high',
    (m) => ({
      value: `${m[1]} loop (unguarded)`,
      hint: 'Infinite animation loop - add conditional exit or pause mechanism',
    })
  );
  
  each(
    /\bwhile\s*\(\s*true\s*\)/g,
    'lean-timers',
    'high',
    (m) => ({
      value: 'while(true) loop',
      hint: 'Blocking infinite loop - use async iteration or events',
    })
  );
  
  // 3. Memory Retention & Cache Hazards
  each(
    /\b(new\s+Map|new\s+Set|new\s+WeakMap|new\s+WeakSet)\s*\(\s*\)/g,
    'lean-memory',
    'low',
    (m) => ({
      value: `global ${m[1].replace('new ', '')}`,
      hint: 'Ensure bounded growth with TTL or LRU eviction policy',
    })
  );
  
  each(
    /\breadFileSync\s*\(\s*[^)]{0,80}\)/g,
    'lean-memory',
    'high',
    (m) => ({
      value: `readFileSync(${clean(m[0].slice(12), 60)})`,
      hint: 'Blocking I/O loads entire file into memory - use streams or async readFile',
    })
  );
  
  each(
    /\bJSON\.parse\s*\(\s*fs\.readFileSync/g,
    'lean-memory',
    'high',
    (m) => ({
      value: 'JSON.parse(fs.readFileSync(...))',
      hint: 'Synchronously parses entire file - use streaming JSON parser',
    })
  );
  
  each(
    /\bnew\s+Image\s*\(\s*\)/g,
    'lean-memory',
    'medium',
    (m) => ({
      value: 'new Image() (eager load)',
      hint: 'Preload images on demand with lazy loading or IntersectionObserver',
    })
  );
  
  each(
    /\bcanvas\.toDataURL\s*\(/g,
    'lean-memory',
    'medium',
    (m) => ({
      value: 'canvas.toDataURL()',
      hint: 'Creates base64 string in memory - use toBlob() for large canvases',
    })
  );
  
  each(
    /\b(require\.cache|Module\._cache)\s*\[/g,
    'lean-memory',
    'medium',
    (m) => ({
      value: 'manual require.cache manipulation',
      hint: 'Cache manipulation can prevent GC - document memory implications',
    })
  );
  
  each(
    /\bdisableHardwareAcceleration\s*\(/g,
    'lean-memory',
    'low',
    (m) => ({
      value: 'disableHardwareAcceleration()',
      hint: 'May increase memory/CPU usage - evaluate necessity',
    })
  );
  
  // macOS-specific: snapshot restoration
  if (text.includes('darwin') || text.includes('macOS')) {
    if (!text.includes('setUserActivity') && !text.includes('invalidateRestorableState')) {
      // Only flag if file seems to be main process entry
      if (text.includes('app.on') && text.includes('ready')) {
        emit(
          'lean-memory',
          0,
          'Missing macOS state restoration handling',
          'low',
          'Implement setUserActivity() to control snapshot memory usage'
        );
      }
    }
  }
  
  // Large array/buffer allocations
  each(
    /\bnew\s+(?:Array|Buffer|Uint8Array|Float64Array)\s*\(\s*(\d{6,})\s*\)/g,
    'lean-memory',
    'high',
    (m) => ({
      value: `large allocation: ${m[0]} (${Math.floor(parseInt(m[1]) / 1024)}KB)`,
      hint: 'Preallocating large buffers - allocate lazily or use pooling',
    })
  );
  
  // 4. Heavy Dependencies (import/require statements)
  each(
    /\b(?:import|require)\s*\(\s*['"`]([^'"`]+)['"`]\s*\)/g,
    'lean-deps',
    'low',
    (m) => {
      const pkg = m[1].split('/')[0].replace('@', '');
      const heavy = HEAVY_PACKAGES.get(pkg);
      if (heavy) {
        return {
          value: `import '${m[1]}'`,
          hint: `Heavy dependency: ${heavy.hint}`,
        };
      }
      return { value: '', hint: '' }; // Will be filtered by emit()
    }
  );
  
  // Eager static imports of heavy packages
  each(
    /^import\s+.*\s+from\s+['"`]([^'"`]+)['"`]/gm,
    'lean-deps',
    'low',
    (m) => {
      const pkg = m[1].split('/')[0].replace('@', '');
      const heavy = HEAVY_PACKAGES.get(pkg);
      if (heavy && heavy.severity !== 'low') {
        return {
          value: `static import '${m[1]}'`,
          hint: `Eagerly loaded: ${heavy.hint}`,
        };
      }
      return { value: '', hint: '' };
    }
  );
  
  // Icon pack wholesale imports
  each(
    /import\s+\*\s+as\s+\w+\s+from\s+['"`](@fortawesome|react-icons|@material-ui\/icons)/g,
    'lean-deps',
    'high',
    (m) => ({
      value: `import * from '${m[1]}'`,
      hint: 'Importing entire icon pack - import individual icons instead',
    })
  );
  
  return findings;
}

/**
 * Analyze findings to produce a summary with top issues
 */
export interface LeanSummary {
  total_findings: number;
  by_category: Record<LeanCategory, number>;
  by_severity: Record<LeanSeverity, number>;
  top_issues: Array<{
    severity: LeanSeverity;
    category: LeanCategory;
    description: string;
    path: string;
    line: number;
    hint: string;
  }>;
}

export function summarizeLeanFindings(findings: LeanFinding[]): LeanSummary {
  const summary: LeanSummary = {
    total_findings: findings.length,
    by_category: {
      'lean-process': 0,
      'lean-timers': 0,
      'lean-memory': 0,
      'lean-deps': 0,
    },
    by_severity: {
      high: 0,
      medium: 0,
      low: 0,
    },
    top_issues: [],
  };
  
  for (const finding of findings) {
    const cat = finding.category as LeanCategory;
    summary.by_category[cat]++;
    summary.by_severity[finding.severity]++;
  }
  
  // Sort by severity (high > medium > low), then by category
  const severityOrder = { high: 0, medium: 1, low: 2 };
  const sorted = [...findings].sort((a, b) => {
    const sevDiff = severityOrder[a.severity] - severityOrder[b.severity];
    if (sevDiff !== 0) return sevDiff;
    return a.category.localeCompare(b.category);
  });
  
  // Take top 10 issues
  summary.top_issues = sorted.slice(0, 10).map(f => ({
    severity: f.severity,
    category: f.category as LeanCategory,
    description: f.value,
    path: f.path,
    line: f.line || 0,
    hint: f.hint,
  }));
  
  return summary;
}
