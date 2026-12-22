import { readFile, readdir, readlink } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import {
  cleanValue, formatBytes, formatPercent, shellQuote, stableCardId,
  type FindingBatch, type LeanFinding, type RootCauseCard,
} from './re-map-lean-types.js';

export type ProcessRole = 'main' | 'renderer' | 'gpu' | 'network' | 'storage/utility' | 'helper';
export type RssHeapClassification = 'NATIVE_OR_FRAGMENTATION_OVERHEAD' | 'HEAP_DOMINATED' | 'UNKNOWN';

export interface ProcessSample {
  pid: number;
  ppid: number;
  role: ProcessRole;
  name: string;
  cmdline: string;
  rssBytes: number;
  pssBytes: number;
  cpuPercent: number;
  fds: number;
  sockets: number;
  ioReadBytes: number;
  ioWriteBytes: number;
  syscr: number;
  syscw: number;
  ticks: number;
}

export interface ProcessTopology {
  rootPids: number[];
  processes: ProcessSample[];
  totals: {
    count: number;
    rssBytes: number;
    pssBytes: number;
    cpuPercent: number;
    helpers: number;
    helperPssBytes: number;
    byRole: Record<ProcessRole, { count: number; pssBytes: number; rssBytes: number }>;
  };
}

export interface RssHeapDelta {
  rssBytes: number;
  heapBytes: number | null;
  deltaBytes: number;
  ratio: number;
  classification: RssHeapClassification;
  unexplainedBytes: number;
}

export function classifyProcessRole(cmdline: string, isRootCandidate = false): ProcessRole {
  if (cmdline.includes('--type=renderer')) return 'renderer';
  if (cmdline.includes('--type=gpu-process')) return 'gpu';
  if (cmdline.includes('--type=utility')) {
    if (cmdline.includes('utility-sub-type=network')) return 'network';
    return 'storage/utility';
  }
  if (cmdline.includes('--type=zygote') || cmdline.includes('--type=crashpad-handler') || cmdline.includes('crashpad')) return 'helper';
  if (isRootCandidate) return 'main';
  return 'helper';
}

export function classifyRssHeapDelta(input: { rssBytes: number; heapBytes?: number | null; pssBytes?: number }): RssHeapDelta {
  const rssBytes = Math.max(0, Number.isFinite(input.rssBytes) ? input.rssBytes : 0);
  const heapBytes = input.heapBytes !== undefined && input.heapBytes !== null && Number.isFinite(input.heapBytes) && input.heapBytes >= 0
    ? input.heapBytes
    : null;
  const deltaBytes = heapBytes === null ? 0 : Math.max(0, rssBytes - heapBytes);
  const unexplainedBytes = deltaBytes;
  const ratio = rssBytes > 0 && heapBytes !== null ? deltaBytes / rssBytes : 0;
  let classification: RssHeapClassification = 'UNKNOWN';
  if (heapBytes !== null && rssBytes > 0) {
    const largeGap = deltaBytes >= Math.max(32 * 1024 * 1024, rssBytes * 0.3);
    classification = largeGap ? 'NATIVE_OR_FRAGMENTATION_OVERHEAD' : 'HEAP_DOMINATED';
  }
  return { rssBytes, heapBytes, deltaBytes, ratio, classification, unexplainedBytes };
}

export function buildProcessTopology(
  processInputs: Array<Omit<ProcessSample, 'role'> & { isRoot?: boolean }>,
  rootPids: number[],
): ProcessTopology {
  const rootSet = new Set(rootPids);
  const processes: ProcessSample[] = processInputs.map((input) => ({
    ...input,
    role: classifyProcessRole(input.cmdline, input.isRoot === true || rootSet.has(input.pid)),
  }));
  const emptyRole = () => ({ count: 0, pssBytes: 0, rssBytes: 0 });
  const byRole: Record<ProcessRole, { count: number; pssBytes: number; rssBytes: number }> = {
    main: emptyRole(), renderer: emptyRole(), gpu: emptyRole(), network: emptyRole(), 'storage/utility': emptyRole(), helper: emptyRole(),
  };
  let pssBytes = 0;
  let rssBytes = 0;
  let cpuPercent = 0;
  let helpers = 0;
  let helperPssBytes = 0;
  for (const proc of processes) {
    byRole[proc.role].count++;
    byRole[proc.role].pssBytes += proc.pssBytes;
    byRole[proc.role].rssBytes += proc.rssBytes;
    pssBytes += proc.pssBytes;
    rssBytes += proc.rssBytes;
    cpuPercent += proc.cpuPercent;
    if (proc.role !== 'main') {
      helpers++;
      helperPssBytes += proc.pssBytes;
    }
  }
  return {
    rootPids,
    processes,
    totals: { count: processes.length, rssBytes, pssBytes, cpuPercent, helpers, helperPssBytes, byRole },
  };
}

interface ProcStat { pid: number; ppid: number; ticks: number; rssPages: number; name: string; }

async function readProcStat(pid: number): Promise<ProcStat | null> {
  try {
    const raw = await readFile(`/proc/${pid}/stat`, 'utf8');
    const close = raw.lastIndexOf(')');
    const open = raw.indexOf('(');
    if (close < 0 || open < 0) return null;
    const name = raw.slice(open + 1, close);
    const rest = raw.slice(close + 2).trim().split(/\s+/);
    const ppid = Number(rest[1]);
    const utime = Number(rest[11]);
    const stime = Number(rest[12]);
    const rssPages = Number(rest[21]);
    if (![ppid, utime, stime, rssPages].every(Number.isFinite)) return null;
    return { pid, ppid, ticks: utime + stime, rssPages, name };
  } catch { return null; }
}

async function readProcCmdline(pid: number): Promise<string> {
  try {
    const raw = await readFile(`/proc/${pid}/cmdline`, 'utf8');
    return raw.split('\0').filter(Boolean).join(' ');
  } catch { return ''; }
}

async function readSmapsRollup(pid: number): Promise<{ rssBytes?: number; pssBytes?: number }> {
  try {
    const raw = await readFile(`/proc/${pid}/smaps_rollup`, 'utf8');
    const pick = (key: string) => {
      const match = raw.match(new RegExp(`^${key}:\\s+(\\d+)\\s+kB`, 'm'));
      return match ? Number(match[1]) * 1024 : undefined;
    };
    return { rssBytes: pick('Rss'), pssBytes: pick('Pss') };
  } catch { return {}; }
}

async function readProcIo(pid: number): Promise<{ ioReadBytes: number; ioWriteBytes: number; syscr: number; syscw: number }> {
  try {
    const raw = await readFile(`/proc/${pid}/io`, 'utf8');
    const pick = (key: string) => {
      const match = raw.match(new RegExp(`^${key}:\\s+(\\d+)`, 'm'));
      return match ? Number(match[1]) : 0;
    };
    return { ioReadBytes: pick('read_bytes'), ioWriteBytes: pick('write_bytes'), syscr: pick('syscr'), syscw: pick('syscw') };
  } catch { return { ioReadBytes: 0, ioWriteBytes: 0, syscr: 0, syscw: 0 }; }
}

async function readFdCounts(pid: number): Promise<{ fds: number; sockets: number }> {
  try {
    const entries = await readdir(`/proc/${pid}/fd`);
    let sockets = 0;
    for (const fd of entries.slice(0, 256)) {
      try {
        const target = await readlink(`/proc/${pid}/fd/${fd}`);
        if (target.startsWith('socket:')) sockets++;
      } catch { /* descriptor closed while sampling */ }
    }
    return { fds: entries.length, sockets };
  } catch { return { fds: 0, sockets: 0 }; }
}

async function listPids(): Promise<number[]> {
  try {
    const names = await readdir('/proc');
    return names.filter((name) => /^\d+$/.test(name)).map(Number);
  } catch { return []; }
}

async function discoverPidsForTarget(targetPath?: string): Promise<number[]> {
  if (!targetPath) return [];
  const abs = resolve(targetPath);
  const matches: number[] = [];
  for (const pid of await listPids()) {
    const cmdline = await readProcCmdline(pid);
    if (!cmdline) continue;
    if (cmdline.includes(abs) || cmdline.includes(targetPath)) { matches.push(pid); continue; }
    try {
      const exe = await readlink(`/proc/${pid}/exe`);
      if (exe === abs) matches.push(pid);
    } catch { /* permission or kernel thread */ }
  }
  return matches;
}

async function readProcExe(pid: number): Promise<string> {
  try { return await readlink(`/proc/${pid}/exe`); } catch { return ''; }
}

async function filterAppTree(tree: { rootPids: number[]; pids: number[] }, targetPath?: string): Promise<number[]> {
  const rootSet = new Set(tree.rootPids);
  const rootExe = tree.rootPids.length ? await readProcExe(tree.rootPids[0]) : '';
  const appDir = rootExe ? dirname(rootExe) : '';
  const targetAbs = targetPath ? resolve(targetPath) : '';
  const kept: number[] = [];
  for (const pid of tree.pids) {
    if (rootSet.has(pid)) { kept.push(pid); continue; }
    // Exclude the probe's own shell/agent subtree, which can be a descendant of
    // a desktop app hosting this agent, and other non-app descendants like git/node tools.
    if (pid === process.pid) continue;
    const exe = await readProcExe(pid);
    if (exe && rootExe && exe === rootExe) { kept.push(pid); continue; }
    if (exe && appDir && (exe === appDir || exe.startsWith(appDir + sep))) { kept.push(pid); continue; }
    if (targetPath) {
      const cmd = await readProcCmdline(pid);
      if (cmd.includes(targetPath) || (targetAbs && cmd.includes(targetAbs))) kept.push(pid);
    }
  }
  return kept;
}

async function collectTreePids(seedPids: number[]): Promise<{ rootPids: number[]; pids: number[] }> {
  if (!seedPids.length) return { rootPids: [], pids: [] };
  const stats = new Map<number, ProcStat>();
  for (const pid of await listPids()) {
    const info = await readProcStat(pid);
    if (info) stats.set(pid, info);
  }
  const children = new Map<number, number[]>();
  for (const stat of stats.values()) {
    const list = children.get(stat.ppid) ?? [];
    list.push(stat.pid);
    children.set(stat.ppid, list);
  }
  const seedSet = new Set(seedPids.filter((pid) => stats.has(pid)));
  if (!seedSet.size) return { rootPids: [], pids: [] };
  // Keep only top-most roots whose parent is not itself part of the target seed set.
  const rootPids = [...seedSet].filter((pid) => !seedSet.has(stats.get(pid)!.ppid));
  const seen = new Set<number>();
  const queue = [...rootPids];
  while (queue.length) {
    const pid = queue.shift()!;
    if (seen.has(pid)) continue;
    seen.add(pid);
    for (const child of children.get(pid) ?? []) queue.push(child);
  }
  return { rootPids, pids: [...seen] };
}

async function samplePids(rootPids: number[], pids: number[], previous?: Map<number, { ticks: number; at: number }>): Promise<{ topology: ProcessTopology; snapshot: Map<number, { ticks: number; at: number }> }> {
  const rootSet = new Set(rootPids);
  const now = performance.now();
  const samples: Array<Omit<ProcessSample, 'role'> & { isRoot?: boolean }> = [];
  const snapshot = new Map<number, { ticks: number; at: number }>();
  for (const pid of pids) {
    const stat = await readProcStat(pid);
    if (!stat) continue;
    const [cmdline, smaps, io, fds] = await Promise.all([
      readProcCmdline(pid),
      readSmapsRollup(pid),
      readProcIo(pid),
      readFdCounts(pid),
    ]);
    const rssBytes = smaps.rssBytes ?? stat.rssPages * 4096;
    const pssBytes = smaps.pssBytes ?? rssBytes;
    const prev = previous?.get(pid);
    let cpuPercent = 0;
    if (prev) {
      const elapsedSec = Math.max(0.001, (now - prev.at) / 1000);
      const hz = 100;
      cpuPercent = Math.max(0, ((stat.ticks - prev.ticks) / hz / elapsedSec) * 100);
    }
    snapshot.set(pid, { ticks: stat.ticks, at: now });
    samples.push({
      pid, ppid: stat.ppid, name: stat.name, cmdline: cleanValue(cmdline, 300),
      rssBytes, pssBytes, cpuPercent, fds: fds.fds, sockets: fds.sockets,
      ioReadBytes: io.ioReadBytes, ioWriteBytes: io.ioWriteBytes, syscr: io.syscr, syscw: io.syscw,
      ticks: stat.ticks, isRoot: rootSet.has(pid),
    });
  }
  return { topology: buildProcessTopology(samples, rootPids), snapshot };
}

export interface RuntimeAnalysisResult extends FindingBatch {
  topology: ProcessTopology;
  baseline?: ProcessTopology;
  idleMs: number;
  heapDelta?: RssHeapDelta;
}

export interface RuntimeProbeOptions {
  pid?: number;
  targetPath?: string;
  idleMs?: number;
  baseCommand: string;
  snapshotHeapBytes?: number;
}

export async function analyzeRuntime(options: RuntimeProbeOptions): Promise<RuntimeAnalysisResult> {
  const idleMs = Math.max(0, Math.min(options.idleMs ?? 15_000, 120_000));
  let seedPids = options.pid ? [options.pid] : await discoverPidsForTarget(options.targetPath);
  if (!seedPids.length) {
    const empty = buildProcessTopology([], []);
    return {
      findings: [{
        category: 'lean-memory', path: options.targetPath ?? '.', line: 0, value: 'runtime probe: target process not running',
        severity: 'low', hint: 'Start the app or pass --pid=<pid> to probe a live process', id: stableCardId('runtime', 'not-running'),
        type: 'runtime-unavailable', layer: 2, proof_tier: 'MEASURED', impact: 'NOT_CHECKED: no running process matched the target',
        cause: options.pid ? `pid ${options.pid} not found` : `no /proc/*/cmdline matched ${options.targetPath ?? '<target>'}`,
        minimal_fix: 'Run with --pid=<pid> for an already-running instance', verify_cmd: `${options.baseCommand} --lean --pid=<pid> --force`,
      }],
      cards: [], topology: empty, idleMs,
    };
  }
  if (process.platform !== 'linux') {
    const empty = buildProcessTopology([], seedPids);
    return {
      findings: [{
        category: 'lean-memory', path: '.', line: 0, value: 'runtime probe unsupported on this platform',
        severity: 'low', hint: 'External /proc probing is Linux-only in this build', id: stableCardId('runtime', 'platform'),
        type: 'runtime-unavailable', layer: 2, proof_tier: 'MEASURED', impact: 'NOT_CHECKED: non-Linux runtime probe',
        cause: `platform ${process.platform}`, minimal_fix: 'Use --snapshot=<file.heapsnapshot> for managed heap evidence',
        verify_cmd: `${options.baseCommand} --lean --snapshot=<file.heapsnapshot>`,
      }],
      cards: [], topology: empty, idleMs,
    };
  }
  const tree = await collectTreePids(seedPids);
  tree.pids = await filterAppTree(tree, options.targetPath);
  if (!tree.pids.length) {
    const empty = buildProcessTopology([], []);
    return {
      findings: [{
        category: 'lean-memory', path: '.', line: 0, value: 'runtime probe: no accessible process metrics',
        severity: 'low', hint: 'Process may have exited', id: stableCardId('runtime', 'no-metrics'),
        type: 'runtime-unavailable', layer: 2, proof_tier: 'MEASURED', impact: 'NOT_CHECKED: process tree unavailable',
        cause: `pid(s) ${seedPids.join(', ')} not readable`, minimal_fix: 'Re-run --pid=<pid> while the process is alive',
        verify_cmd: `${options.baseCommand} --lean --pid=<pid> --force`,
      }],
      cards: [], topology: empty, idleMs,
    };
  }
  const first = await samplePids(tree.rootPids, tree.pids);
  if (idleMs > 0) await new Promise((resolvePromise) => setTimeout(resolvePromise, idleMs));
  const second = await samplePids(tree.rootPids, tree.pids, first.snapshot);
  const topology = second.topology;
  const baseline = first.topology;
  const findings: LeanFinding[] = [];
  const cards: RootCauseCard[] = [];
  const verifyIdle = `${options.baseCommand} --lean --pid=${tree.rootPids[0] ?? seedPids[0]} --force`;
  const verify = `${options.baseCommand} --lean --pid=${tree.rootPids[0] ?? seedPids[0]} --idle-ms=${idleMs} --force`;
  const roles = topology.processes.map((proc) => `${proc.role}#${proc.pid}(${formatBytes(proc.pssBytes)} PSS)`).join(', ');
  const topoId = stableCardId('runtime-topology', `${topology.rootPids.join(',')}\0${topology.totals.count}\0${topology.totals.pssBytes}`);
  findings.push({
    category: 'lean-memory', path: '.', line: 0,
    value: `process topology: ${topology.totals.count} proc(s), PSS ${formatBytes(topology.totals.pssBytes)}, RSS ${formatBytes(topology.totals.rssBytes)}, helpers ${topology.totals.helpers}`,
    severity: topology.totals.helpers > 0 ? 'medium' : 'low',
    hint: 'Observed externally via /proc; no code injection',
    id: topoId, type: 'process-topology', layer: 2, proof_tier: 'MEASURED',
    impact: `${formatBytes(topology.totals.pssBytes)} PSS across ${topology.totals.count} process(es) (${formatBytes(topology.totals.helperPssBytes)} in ${topology.totals.helpers} non-main helper(s))`,
    cause: roles, minimal_fix: 'Keep only required windows/helpers alive; close idle renderers and utility processes',
    verify_cmd: verifyIdle, bytes: topology.totals.pssBytes,
    evidence: { rootPids: topology.rootPids, idleMs, totals: topology.totals, processes: topology.processes },
  });

  if (topology.totals.helpers > 0) {
    const helperList = topology.processes.filter((proc) => proc.role !== 'main');
    const cause = helperList.slice(0, 8).map((proc) => `${proc.role}#${proc.pid} ${proc.name} ${formatBytes(proc.pssBytes)} PSS (${proc.cmdline.split(' ').slice(0, 2).join(' ')})`).join('; ');
    const id = stableCardId('idle-helpers', cause);
    const impact = `${formatBytes(topology.totals.helperPssBytes)} PSS across ${topology.totals.helpers} non-main process(es) still resident after ${idleMs}ms idle (${formatPercent(topology.totals.helperPssBytes, topology.totals.pssBytes)} of tree PSS)`;
    const title = `Idle app keeps ${topology.totals.helpers} helper process(es) resident (${formatBytes(topology.totals.helperPssBytes)})`;
    findings.push({
      category: 'lean-memory', path: '.', line: 0, value: title, severity: topology.totals.helperPssBytes > 64 * 1024 * 1024 ? 'high' : 'medium',
      hint: 'Lazy-start helpers and close windows/utility processes when idle', id, type: 'idle-helper-processes', layer: 2, proof_tier: 'MEASURED',
      impact, cause, minimal_fix: 'Create secondary windows/UtilityProcess on demand and destroy them when idle; let renderers sleep/close',
      verify_cmd: verify, bytes: topology.totals.helperPssBytes, evidence: { helpers: helperList },
    });
    cards.push({ id, title, proof_tier: 'MEASURED', impact, cause, minimal_fix: 'Create secondary windows/UtilityProcess on demand and destroy them when idle; let renderers sleep/close', verify_cmd: verify, severity: topology.totals.helperPssBytes > 64 * 1024 * 1024 ? 'high' : 'medium', layer: 2, score: topology.totals.helperPssBytes / 1024 + 8000 });
  }

  const baselineByPid = new Map(baseline.processes.map((proc) => [proc.pid, proc]));
  const growthRows: string[] = [];
  let totalGrowth = 0;
  const wakeRows: string[] = [];
  let totalCpu = 0;
  let totalSyscalls = 0;
  let totalIo = 0;
  let maxGrowth = 0;
  for (const proc of topology.processes) {
    const before = baselineByPid.get(proc.pid);
    if (!before) continue;
    const growth = proc.rssBytes - before.rssBytes;
    if (growth >= Math.max(2 * 1024 * 1024, before.rssBytes * 0.05)) {
      totalGrowth += growth;
      maxGrowth = Math.max(maxGrowth, growth);
      growthRows.push(`${proc.role}#${proc.pid} +${formatBytes(growth)} RSS over ${idleMs}ms (${formatBytes(before.rssBytes)} → ${formatBytes(proc.rssBytes)})`);
    }
    const syscalls = Math.max(0, (proc.syscr + proc.syscw) - (before.syscr + before.syscw));
    const ioBytes = Math.max(0, (proc.ioReadBytes + proc.ioWriteBytes) - (before.ioReadBytes + before.ioWriteBytes));
    if (proc.cpuPercent >= 0.5 || syscalls >= 50 || ioBytes >= 512 * 1024) {
      totalCpu += proc.cpuPercent;
      totalSyscalls += syscalls;
      totalIo += ioBytes;
      wakeRows.push(`${proc.role}#${proc.pid} ${proc.cpuPercent.toFixed(2)}% CPU, ${syscalls} syscalls, ${formatBytes(ioBytes)} I/O`);
    }
  }
  if (growthRows.length) {
    const id = stableCardId('idle-growth', growthRows.join('|'));
    const impact = `+${formatBytes(totalGrowth)} RSS growth during ${idleMs}ms with zero user input (peak +${formatBytes(maxGrowth)})`;
    const title = `Linear memory growth while idle: +${formatBytes(totalGrowth)} in ${idleMs}ms`;
    findings.push({
      category: 'lean-memory', path: '.', line: 0, value: title, severity: 'high', hint: 'Find idle timers/caches that retain data without user input',
      id, type: 'idle-memory-growth', layer: 2, proof_tier: 'MEASURED', impact, cause: growthRows.join('; '),
      minimal_fix: 'Pause idle polling/timers and bound caches; re-profile after clearing the hot timer/listener',
      verify_cmd: verify, bytes: totalGrowth, evidence: { rows: growthRows, idleMs },
    });
    cards.push({ id, title, proof_tier: 'MEASURED', impact, cause: growthRows.join('; '), minimal_fix: 'Pause idle polling/timers and bound caches; re-profile after clearing the hot timer/listener', verify_cmd: verify, severity: 'high', layer: 2, score: totalGrowth / 1024 + 7000 });
  }
  if (wakeRows.length) {
    const id = stableCardId('idle-wakeups', wakeRows.join('|'));
    const impact = `${totalCpu.toFixed(2)}% CPU, ${totalSyscalls} syscalls, ${formatBytes(totalIo)} I/O across ${wakeRows.length} process(es) during ${idleMs}ms idle`;
    const title = `Idle wakeups keep CPU/I/O active (${totalSyscalls} syscalls in ${idleMs}ms)`;
    findings.push({
      category: 'lean-timers', path: '.', line: 0, value: title, severity: totalCpu > 2 ? 'high' : 'medium',
      hint: 'Throttle or stop idle timers/watchers', id, type: 'idle-wakeups', layer: 2, proof_tier: 'MEASURED', impact,
      cause: wakeRows.join('; '), minimal_fix: 'Pause polling/heartbeat timers while idle and coalesce filesystem/network watchers',
      verify_cmd: verify, evidence: { rows: wakeRows, idleMs },
    });
    cards.push({ id, title, proof_tier: 'MEASURED', impact, cause: wakeRows.join('; '), minimal_fix: 'Pause polling/heartbeat timers while idle and coalesce filesystem/network watchers', verify_cmd: verify, severity: totalCpu > 2 ? 'high' : 'medium', layer: 2, score: 6000 + totalSyscalls });
  }

  let heapDelta: RssHeapDelta | undefined;
  if (options.snapshotHeapBytes !== undefined && options.snapshotHeapBytes !== null) {
    const mainProc = topology.processes.find((proc) => proc.role === 'main') ?? topology.processes[0];
    if (mainProc) {
      heapDelta = classifyRssHeapDelta({ rssBytes: mainProc.rssBytes, heapBytes: options.snapshotHeapBytes, pssBytes: mainProc.pssBytes });
      if (heapDelta.classification === 'NATIVE_OR_FRAGMENTATION_OVERHEAD') {
        const id = stableCardId('rss-heap-delta', `${mainProc.pid}\0${heapDelta.deltaBytes}`);
        const impact = `${formatBytes(heapDelta.deltaBytes)} unexplained RSS above ${formatBytes(heapDelta.heapBytes ?? 0)} managed heap (${formatBytes(mainProc.rssBytes)} RSS, ${(heapDelta.ratio * 100).toFixed(1)}% native/fragmentation gap)`;
        const title = `NATIVE_OR_FRAGMENTATION_OVERHEAD: RSS exceeds JS heap by ${formatBytes(heapDelta.deltaBytes)}`;
        const cause = `main#${mainProc.pid} ${mainProc.name}: ${formatBytes(mainProc.rssBytes)} RSS vs ${formatBytes(heapDelta.heapBytes ?? 0)} snapshot heap`;
        findings.push({
          category: 'lean-memory', path: '.', line: 0, value: title, severity: 'high', hint: 'Native heaps/allocator arenas/GPU buffers dominate RSS',
          id, type: 'rss-vs-heap-delta', layer: 2, proof_tier: 'MEASURED', impact, cause,
          minimal_fix: 'Use MALLOC_ARENA_MAX/allocator tuning, shrink native caches/GPU surfaces, and check native addons before blaming JS heap',
          verify_cmd: verify, bytes: heapDelta.deltaBytes, evidence: { heapDelta, pid: mainProc.pid },
        });
        cards.push({ id, title, proof_tier: 'MEASURED', impact, cause, minimal_fix: 'Use MALLOC_ARENA_MAX/allocator tuning, shrink native caches/GPU surfaces, and check native addons before blaming JS heap', verify_cmd: verify, severity: 'high', layer: 2, score: heapDelta.deltaBytes / 1024 + 9000 });
      }
    }
  }

  return { findings, cards, topology, baseline, idleMs, heapDelta };
}
