import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import {
  formatBytes, shellQuote, stableCardId,
  type FindingBatch, type LeanFinding, type RootCauseCard,
} from './re-map-lean-types.js';

export interface HeapSnapshotMeta {
  node_fields?: string[];
  edge_fields?: string[];
  node_types?: unknown;
  edge_types?: unknown;
  node_count?: number;
  edge_count?: number;
}

export interface ParsedHeapSnapshot {
  meta: HeapSnapshotMeta;
  nodes: number[];
  edges: number[];
  strings: string[];
}

export interface TopRetainer {
  nodeIndex: number;
  id: string;
  name: string;
  type: string;
  retainedBytes: number;
  selfBytes: number;
  objectCount: number;
  detachedness: number;
  chain: string[];
  deltaBytes?: number;
}

export interface HeapAnalysisSummary {
  file: string;
  afterFile?: string;
  nodeCount: number;
  edgeCount: number;
  totalSelfBytes: number;
  topRetainers: TopRetainer[];
}

const MAX_SNAPSHOT_BYTES = 1024 * 1024 * 1024;

class CharStream {
  private iterator: AsyncIterator<string>;
  private buffer = '';
  private pos = 0;
  private done = false;

  constructor(path: string) {
    this.iterator = (createReadStream(path, { encoding: 'utf8', highWaterMark: 1024 * 1024 }) as AsyncIterable<string>)[Symbol.asyncIterator]();
  }

  has(): boolean { return this.pos < this.buffer.length; }
  peek(): string { return this.buffer[this.pos] ?? ''; }
  take(): string { return this.buffer[this.pos++]; }

  async more(): Promise<boolean> {
    if (this.done) return false;
    const next = await this.iterator.next();
    if (next.done) {
      this.done = true;
      this.buffer = '';
      this.pos = 0;
      return false;
    }
    this.buffer = next.value as string;
    this.pos = 0;
    return true;
  }
}

async function skipWs(stream: CharStream): Promise<boolean> {
  while (true) {
    if (!stream.has()) {
      if (!(await stream.more())) return false;
    }
    const c = stream.peek();
    if (c === ' ' || c === '\n' || c === '\r' || c === '\t') { stream.take(); continue; }
    return true;
  }
}

async function readRawString(stream: CharStream): Promise<string> {
  while (!stream.has()) {
    if (!(await stream.more())) throw new Error('unterminated JSON string in heap snapshot');
  }
  let raw = stream.take();
  if (raw !== '"') throw new Error('expected JSON string in heap snapshot');
  while (true) {
    if (!stream.has()) {
      if (!(await stream.more())) throw new Error('unterminated JSON string in heap snapshot');
    }
    const c = stream.take();
    raw += c;
    if (c === '\\') {
      if (!stream.has()) {
        if (!(await stream.more())) throw new Error('unterminated escape in heap snapshot');
      }
      raw += stream.take();
      continue;
    }
    if (c === '"') break;
  }
  return raw;
}

async function parseNumberArray(stream: CharStream, out: number[]): Promise<void> {
  let token = '';
  while (true) {
    if (!stream.has()) {
      if (!(await stream.more())) break;
    }
    const c = stream.take();
    if (c === ']') {
      if (token.trim()) {
        const value = Number(token);
        if (Number.isFinite(value)) out.push(value);
      }
      break;
    }
    if (c === ',' || c === ' ' || c === '\n' || c === '\r' || c === '\t') {
      if (token.trim()) {
        const value = Number(token);
        if (Number.isFinite(value)) out.push(value);
        token = '';
      }
      continue;
    }
    token += c;
  }
}

async function parseStringArray(stream: CharStream, out: string[]): Promise<void> {
  while (true) {
    if (!(await skipWs(stream))) return;
    const c = stream.peek();
    if (c === ']') { stream.take(); return; }
    if (c === ',') { stream.take(); continue; }
    if (c === '"') {
      const raw = await readRawString(stream);
      try { out.push(JSON.parse(raw)); } catch { out.push(raw.slice(1, -1)); }
      continue;
    }
    // Skip unexpected literal (e.g. null) until delimiter.
    while (true) {
      if (!(await skipWs(stream))) return;
      const ch = stream.peek();
      if (ch === ',' || ch === ']') break;
      stream.take();
    }
  }
}

async function skipBalanced(stream: CharStream, open: string, close: string, capture = false): Promise<string> {
  if (!stream.has() && !(await stream.more())) throw new Error('unexpected end of heap snapshot');
  if (stream.peek() !== open) throw new Error('expected JSON container in heap snapshot');
  let depth = 0;
  let inString = false;
  let escaped = false;
  let raw = '';
  while (true) {
    if (!stream.has()) {
      if (!(await stream.more())) throw new Error('unterminated JSON container in heap snapshot');
    }
    const c = stream.take();
    if (capture) raw += c;
    if (inString) {
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') { inString = true; continue; }
    if (c === open) depth++;
    else if (c === close) {
      depth--;
      if (depth === 0) return raw;
    }
  }
}

async function skipPrimitive(stream: CharStream): Promise<void> {
  while (true) {
    if (!stream.has()) {
      if (!(await stream.more())) return;
    }
    const c = stream.peek();
    if (c === ',' || c === '}' || c === ']' || c === ' ' || c === '\n' || c === '\r' || c === '\t') return;
    stream.take();
  }
}

export async function parseHeapSnapshot(file: string): Promise<ParsedHeapSnapshot> {
  const info = await stat(file);
  if (info.size > MAX_SNAPSHOT_BYTES) throw new Error(`heap snapshot exceeds bounded limit (${formatBytes(info.size)})`);
  const stream = new CharStream(file);
  const nodes: number[] = [];
  const edges: number[] = [];
  const strings: string[] = [];
  let meta: HeapSnapshotMeta | undefined;
  let rootOpened = false;
  while (true) {
    if (!(await skipWs(stream))) break;
    const c = stream.peek();
    if (c === '{') {
      stream.take();
      rootOpened = true;
      continue;
    }
    if (c === ',') { stream.take(); continue; }
    if (c === '}') { stream.take(); break; }
    if (c !== '"') {
      if (!rootOpened) throw new Error('heap snapshot is not a JSON object');
      stream.take();
      continue;
    }
    const keyRaw = await readRawString(stream);
    let key = '';
    try { key = JSON.parse(keyRaw); } catch { key = keyRaw.slice(1, -1); }
    if (!(await skipWs(stream))) break;
    if (stream.peek() === ':') stream.take();
    if (!(await skipWs(stream))) break;
    const valueStart = stream.peek();
    if (valueStart === '"') {
      await readRawString(stream);
    } else if (valueStart === '{') {
      if (key === 'snapshot') {
        const raw = await skipBalanced(stream, '{', '}', true);
        const parsed = JSON.parse(raw) as HeapSnapshotMeta & { meta?: HeapSnapshotMeta };
        meta = parsed.meta && typeof parsed.meta === 'object'
          ? { ...parsed.meta, node_count: parsed.node_count ?? parsed.meta.node_count, edge_count: parsed.edge_count ?? parsed.meta.edge_count }
          : parsed;
      } else {
        await skipBalanced(stream, '{', '}');
      }
    } else if (valueStart === '[') {
      if (key === 'nodes' || key === 'edges' || key === 'strings') {
        stream.take();
        if (key === 'nodes') await parseNumberArray(stream, nodes);
        else if (key === 'edges') await parseNumberArray(stream, edges);
        else await parseStringArray(stream, strings);
      } else {
        await skipBalanced(stream, '[', ']');
      }
    } else {
      await skipPrimitive(stream);
    }
  }
  if (!meta) throw new Error('heap snapshot has no snapshot metadata');
  return { meta, nodes, edges, strings };
}

interface DominatorData {
  snapshot: ParsedHeapSnapshot;
  nodeCount: number;
  edgeCount: number;
  nodeFieldCount: number;
  edgeFieldCount: number;
  typeIdx: number;
  nameIdx: number;
  idIdx: number;
  selfSizeIdx: number;
  edgeCountIdx: number;
  detachednessIdx: number;
  edgeTypeIdx: number;
  toNodeIdx: number;
  nodeTypes: string[];
  edgeTypes: string[];
  dfsNum: Int32Array;
  vertex: Int32Array;
  reachable: number;
  idomNode: Int32Array;
  retainedBytes: Float64Array;
  retainedObjects: Float64Array;
  selfBytes: Float64Array;
}

function extractTypeNames(input: unknown, fallback: string[]): string[] {
  if (Array.isArray(input)) {
    if (input.length && Array.isArray(input[0])) return input[0].map(String);
    return input.map(String);
  }
  return fallback;
}

function computeDominatorData(snapshot: ParsedHeapSnapshot): DominatorData {
  const nodeFields = snapshot.meta.node_fields?.length ? snapshot.meta.node_fields : ['type', 'name', 'id', 'self_size', 'edge_count', 'trace_node_id', 'detachedness'];
  const edgeFields = snapshot.meta.edge_fields?.length ? snapshot.meta.edge_fields : ['type', 'name_or_index', 'to_node'];
  const nodeFieldCount = nodeFields.length;
  const edgeFieldCount = edgeFields.length;
  const nodeCount = Math.floor(snapshot.nodes.length / nodeFieldCount);
  const edgeCount = Math.floor(snapshot.edges.length / edgeFieldCount);
  if (nodeCount <= 0) throw new Error('heap snapshot contains no nodes');
  const indexOf = (fields: string[], name: string, fallback: number) => {
    const idx = fields.indexOf(name);
    return idx >= 0 ? idx : fallback;
  };
  const typeIdx = indexOf(nodeFields, 'type', 0);
  const nameIdx = indexOf(nodeFields, 'name', 1);
  const idIdx = indexOf(nodeFields, 'id', 2);
  const selfSizeIdx = indexOf(nodeFields, 'self_size', 3);
  const edgeCountIdx = indexOf(nodeFields, 'edge_count', 4);
  const detachednessIdx = indexOf(nodeFields, 'detachedness', 6);
  const edgeTypeIdx = indexOf(edgeFields, 'type', 0);
  const toNodeIdx = indexOf(edgeFields, 'to_node', 2);
  const nodeTypes = extractTypeNames(snapshot.meta.node_types, ['hidden', 'array', 'string', 'object', 'code', 'closure', 'regexp', 'number', 'native', 'synthetic', 'concatenated string', 'sliced string', 'symbol', 'bigint']);
  const edgeTypes = extractTypeNames(snapshot.meta.edge_types, ['context', 'element', 'property', 'internal', 'hidden', 'shortcut', 'weak']);
  const weakTypeIndex = edgeTypes.indexOf('weak');

  const outCounts = new Int32Array(nodeCount);
  const inCounts = new Int32Array(nodeCount);
  const forEachEdge = (visit: (from: number, edgeIndex: number, to: number, type: number) => void) => {
    let edgeIndex = 0;
    for (let node = 0; node < nodeCount; node++) {
      const count = Number(snapshot.nodes[node * nodeFieldCount + edgeCountIdx] ?? 0);
      for (let k = 0; k < count && edgeIndex < edgeCount; k++, edgeIndex++) {
        const type = Number(snapshot.edges[edgeIndex * edgeFieldCount + edgeTypeIdx] ?? 0);
        const rawTo = Number(snapshot.edges[edgeIndex * edgeFieldCount + toNodeIdx] ?? -1);
        const target = Math.floor(rawTo / nodeFieldCount);
        if (!Number.isFinite(target) || target < 0 || target >= nodeCount) continue;
        if (weakTypeIndex >= 0 && type === weakTypeIndex) continue;
        visit(node, edgeIndex, target, type);
      }
    }
  };
  forEachEdge((from, _edgeIndex, to) => { outCounts[from]++; inCounts[to]++; });
  const outOffsets = new Int32Array(nodeCount + 1);
  const inOffsets = new Int32Array(nodeCount + 1);
  for (let i = 0; i < nodeCount; i++) {
    outOffsets[i + 1] = outOffsets[i] + outCounts[i];
    inOffsets[i + 1] = inOffsets[i] + inCounts[i];
  }
  const succ = new Int32Array(outOffsets[nodeCount]);
  const pred = new Int32Array(inOffsets[nodeCount]);
  const outPos = outOffsets.slice(0, nodeCount);
  const inPos = inOffsets.slice(0, nodeCount);
  forEachEdge((from, _edgeIndex, to) => {
    succ[outPos[from]++] = to;
    pred[inPos[to]++] = from;
  });

  const dfsNum = new Int32Array(nodeCount);
  const vertex = new Int32Array(nodeCount + 1);
  const parent = new Int32Array(nodeCount + 1);
  let T = 1;
  dfsNum[0] = 1;
  vertex[1] = 0;
  parent[1] = 0;
  const stackNode: number[] = [0];
  const stackEdge: number[] = [outOffsets[0]];
  while (stackNode.length) {
    const top = stackNode.length - 1;
    const node = stackNode[top];
    const nextEdge = stackEdge[top];
    if (nextEdge < outOffsets[node + 1]) {
      stackEdge[top] = nextEdge + 1;
      const target = succ[nextEdge];
      if (dfsNum[target] === 0) {
        T++;
        dfsNum[target] = T;
        vertex[T] = target;
        parent[T] = dfsNum[node];
        stackNode.push(target);
        stackEdge.push(outOffsets[target]);
      }
    } else {
      stackNode.pop();
      stackEdge.pop();
    }
  }

  const semi = new Int32Array(T + 1);
  const label = new Int32Array(T + 1);
  const ancestor = new Int32Array(T + 1);
  const idom = new Int32Array(T + 1);
  const bucketHead = new Int32Array(T + 1);
  const bucketNext = new Int32Array(T + 1);
  for (let i = 1; i <= T; i++) { semi[i] = i; label[i] = i; }

  const compress = (start: number) => {
    const path: number[] = [];
    let cursor = start;
    while (ancestor[ancestor[cursor]] !== 0) {
      path.push(cursor);
      cursor = ancestor[cursor];
    }
    for (let i = path.length - 1; i >= 0; i--) {
      const node = path[i];
      const parentNode = ancestor[node];
      if (semi[label[parentNode]] < semi[label[node]]) label[node] = label[parentNode];
      ancestor[node] = ancestor[parentNode];
    }
  };
  const evaluate = (v: number): number => {
    if (ancestor[v] === 0) return label[v];
    compress(v);
    return label[v];
  };

  for (let w = T; w >= 2; w--) {
    const originalNode = vertex[w];
    for (let e = inOffsets[originalNode]; e < inOffsets[originalNode + 1]; e++) {
      const predDfs = dfsNum[pred[e]];
      if (predDfs === 0) continue;
      const u = evaluate(predDfs);
      if (semi[u] < semi[w]) semi[w] = semi[u];
    }
    bucketNext[w] = bucketHead[semi[w]];
    bucketHead[semi[w]] = w;
    const parentDfs = parent[w];
    ancestor[w] = parentDfs;
    let v = bucketHead[parentDfs];
    while (v !== 0) {
      const u = evaluate(v);
      idom[v] = semi[u] < semi[v] ? u : parentDfs;
      v = bucketNext[v];
    }
    bucketHead[parentDfs] = 0;
  }
  for (let w = 2; w <= T; w++) {
    if (idom[w] !== semi[w]) idom[w] = idom[idom[w]];
  }

  const idomNode = new Int32Array(nodeCount).fill(-1);
  for (let w = 1; w <= T; w++) {
    const node = vertex[w];
    idomNode[node] = w === 1 ? -1 : vertex[idom[w]];
  }
  const selfBytes = new Float64Array(nodeCount);
  const retainedBytes = new Float64Array(nodeCount);
  const retainedObjects = new Float64Array(nodeCount);
  for (let node = 0; node < nodeCount; node++) {
    const size = Number(snapshot.nodes[node * nodeFieldCount + selfSizeIdx] ?? 0);
    selfBytes[node] = Number.isFinite(size) && size > 0 ? size : 0;
  }
  for (let w = 1; w <= T; w++) {
    const node = vertex[w];
    retainedBytes[node] = selfBytes[node];
    retainedObjects[node] = 1;
  }
  for (let w = T; w >= 2; w--) {
    const node = vertex[w];
    const domParent = vertex[idom[w]];
    retainedBytes[domParent] += retainedBytes[node];
    retainedObjects[domParent] += retainedObjects[node];
  }
  return {
    snapshot, nodeCount, edgeCount, nodeFieldCount, edgeFieldCount,
    typeIdx, nameIdx, idIdx, selfSizeIdx, edgeCountIdx, detachednessIdx,
    edgeTypeIdx, toNodeIdx, nodeTypes, edgeTypes,
    dfsNum, vertex, reachable: T, idomNode, retainedBytes, retainedObjects, selfBytes,
  };
}

function nodeTypeName(data: DominatorData, node: number): string {
  const value = Number(data.snapshot.nodes[node * data.nodeFieldCount + data.typeIdx] ?? 0);
  return data.nodeTypes[value] ?? String(value);
}

function nodeName(data: DominatorData, node: number): string {
  const nameValue = Number(data.snapshot.nodes[node * data.nodeFieldCount + data.nameIdx] ?? -1);
  const resolved = Number.isInteger(nameValue) ? data.snapshot.strings[nameValue] : undefined;
  if (typeof resolved === 'string' && resolved.length) return resolved;
  // String nodes store their characters directly in the strings table under the name index.
  if (typeof data.snapshot.strings[nameValue] === 'string') return data.snapshot.strings[nameValue];
  return nodeTypeName(data, node);
}

function nodeId(data: DominatorData, node: number): string {
  const value = data.snapshot.nodes[node * data.nodeFieldCount + data.idIdx];
  return value !== undefined ? String(value) : String(node);
}

function nodeDetachedness(data: DominatorData, node: number): number {
  const value = Number(data.snapshot.nodes[node * data.nodeFieldCount + data.detachednessIdx] ?? 0);
  return Number.isFinite(value) ? value : 0;
}

function buildDominatorChain(data: DominatorData, node: number): string[] {
  const chain: number[] = [];
  const seen = new Set<number>();
  let cursor = node;
  while (cursor >= 0 && !seen.has(cursor)) {
    seen.add(cursor);
    chain.push(cursor);
    if (cursor === 0) break;
    cursor = data.idomNode[cursor];
  }
  chain.reverse();
  return chain.map((index) => nodeName(data, index));
}

function isAncestorInTree(data: DominatorData, ancestor: number, node: number): boolean {
  let cursor = node;
  const seen = new Set<number>();
  while (cursor >= 0 && !seen.has(cursor)) {
    if (cursor === ancestor) return true;
    seen.add(cursor);
    cursor = data.idomNode[cursor];
  }
  return false;
}

function topCandidateNodes(data: DominatorData, limit: number, score: (node: number) => number, allowSynthetic = false): number[] {
  const keepLimit = Math.max(128, limit * 24);
  const keep: number[] = [];
  const compare = (a: number, b: number) => score(b) - score(a) || a - b;
  for (let node = 1; node < data.nodeCount; node++) {
    if (data.dfsNum[node] === 0) continue;
    if (!allowSynthetic && nodeTypeName(data, node) === 'synthetic') continue;
    const value = score(node);
    if (!(value > 0)) continue;
    if (keep.length < keepLimit) {
      keep.push(node);
      keep.sort(compare);
    } else if (value > score(keep[keep.length - 1])) {
      keep[keep.length - 1] = node;
      keep.sort(compare);
    }
  }
  if (!keep.length && !allowSynthetic) return topCandidateNodes(data, limit, score, true);
  return keep;
}

function toRetainer(data: DominatorData, node: number, deltaBytes?: number): TopRetainer {
  return {
    nodeIndex: node,
    id: nodeId(data, node),
    name: nodeName(data, node),
    type: nodeTypeName(data, node),
    retainedBytes: data.retainedBytes[node],
    selfBytes: data.selfBytes[node],
    objectCount: data.retainedObjects[node],
    detachedness: nodeDetachedness(data, node),
    chain: buildDominatorChain(data, node),
    ...(deltaBytes !== undefined ? { deltaBytes } : {}),
  };
}

export function extractTopRetainersFromSnapshot(snapshot: ParsedHeapSnapshot, limit = 5): TopRetainer[] {
  const data = computeDominatorData(snapshot);
  const candidates = topCandidateNodes(data, limit, (node) => data.retainedBytes[node]);
  const selected: TopRetainer[] = [];
  for (const node of candidates) {
    if (selected.some((item) => isAncestorInTree(data, item.nodeIndex, node) || isAncestorInTree(data, node, item.nodeIndex))) continue;
    selected.push(toRetainer(data, node));
    if (selected.length >= limit) break;
  }
  return selected;
}

export function diffTopRetainersFromSnapshots(before: ParsedHeapSnapshot, after: ParsedHeapSnapshot, limit = 5): TopRetainer[] {
  const beforeData = computeDominatorData(before);
  const afterData = computeDominatorData(after);
  const beforeById = new Map<string, number>();
  for (let node = 1; node < beforeData.nodeCount; node++) {
    if (beforeData.dfsNum[node] === 0) continue;
    beforeById.set(nodeId(beforeData, node), beforeData.retainedBytes[node]);
  }
  const deltaFor = (node: number) => afterData.retainedBytes[node] - (beforeById.get(nodeId(afterData, node)) ?? 0);
  const candidates = topCandidateNodes(afterData, limit, deltaFor);
  const selected: TopRetainer[] = [];
  for (const node of candidates) {
    if (selected.some((item) => isAncestorInTree(afterData, item.nodeIndex, node) || isAncestorInTree(afterData, node, item.nodeIndex))) continue;
    const delta = deltaFor(node);
    if (delta <= 0) continue;
    selected.push(toRetainer(afterData, node, delta));
    if (selected.length >= limit) break;
  }
  return selected;
}

export function totalSelfBytesFromSnapshot(snapshot: ParsedHeapSnapshot): number {
  const fields = snapshot.meta.node_fields?.length ? snapshot.meta.node_fields : ['type', 'name', 'id', 'self_size', 'edge_count', 'trace_node_id', 'detachedness'];
  const selfIdx = fields.indexOf('self_size') >= 0 ? fields.indexOf('self_size') : 3;
  const nf = fields.length;
  let total = 0;
  for (let i = 0; i + selfIdx < snapshot.nodes.length; i += nf) total += snapshot.nodes[i + selfIdx] || 0;
  return total;
}

export async function analyzeHeapSnapshot(file: string, options: { after?: string; limit?: number } = {}): Promise<HeapAnalysisSummary> {
  const limit = Math.max(1, options.limit ?? 5);
  if (options.after) {
    const before = await parseHeapSnapshot(file);
    const after = await parseHeapSnapshot(options.after);
    const topRetainers = diffTopRetainersFromSnapshots(before, after, limit);
    return {
      file,
      afterFile: options.after,
      nodeCount: Math.floor(after.nodes.length / (after.meta.node_fields?.length ?? 7)),
      edgeCount: Math.floor(after.edges.length / (after.meta.edge_fields?.length ?? 3)),
      totalSelfBytes: totalSelfBytesFromSnapshot(after),
      topRetainers,
    };
  }
  const snapshot = await parseHeapSnapshot(file);
  const topRetainers = extractTopRetainersFromSnapshot(snapshot, limit);
  return {
    file,
    nodeCount: Math.floor(snapshot.nodes.length / (snapshot.meta.node_fields?.length ?? 7)),
    edgeCount: Math.floor(snapshot.edges.length / (snapshot.meta.edge_fields?.length ?? 3)),
    totalSelfBytes: totalSelfBytesFromSnapshot(snapshot),
    topRetainers,
  };
}

export function heapFindings(summary: HeapAnalysisSummary, baseCommand: string): FindingBatch {
  const findings: LeanFinding[] = [];
  const cards: RootCauseCard[] = [];
  const snapshotArg = summary.afterFile ? `--snapshot=${shellQuote(summary.file)} --snapshot-after=${shellQuote(summary.afterFile)}` : `--snapshot=${shellQuote(summary.file)}`;
  const verify = `${baseCommand} --lean ${snapshotArg} --force`;
  for (const retainer of summary.topRetainers) {
    const delta = retainer.deltaBytes;
    const impact = `${formatBytes(retainer.retainedBytes)} retained across ${Math.round(retainer.objectCount)} object(s)${delta !== undefined ? ` (+${formatBytes(delta)} since baseline)` : ''}`;
    const parentName = retainer.chain.length >= 2 ? retainer.chain[retainer.chain.length - 2] : 'root';
    const cause = `${retainer.chain.join(' → ')} (${retainer.type}${retainer.detachedness ? `, detachedness=${retainer.detachedness}` : ''}, self ${formatBytes(retainer.selfBytes)})`;
    const minimalFix = `Release the reference in ${parentName}: clear the timer/listener, null the cache entry, or destroy the closed window`;
    const id = stableCardId('heap-retainer', `${cause}\0${retainer.retainedBytes}`);
    const score = (delta ?? retainer.retainedBytes) / 1024 + 10_000;
    const title = delta !== undefined
      ? `Retained ${formatBytes(delta)} growth kept alive by ${retainer.name}`
      : `Retained ${formatBytes(retainer.retainedBytes)} kept alive by ${retainer.name}`;
    findings.push({
      category: 'lean-memory', path: '.', line: 0, value: title,
      severity: (delta ?? retainer.retainedBytes) > 5 * 1024 * 1024 ? 'high' : 'medium',
      hint: minimalFix, id, type: 'heap-retainer', layer: 3, proof_tier: 'MEASURED',
      impact, cause, minimal_fix: minimalFix, verify_cmd: verify,
      bytes: delta ?? retainer.retainedBytes, chain: retainer.chain, evidence: { retainer },
    });
    cards.push({ id, title, proof_tier: 'MEASURED', impact, cause, minimal_fix: minimalFix, verify_cmd: verify, severity: (delta ?? retainer.retainedBytes) > 5 * 1024 * 1024 ? 'high' : 'medium', layer: 3, score });
  }
  return { findings, cards };
}
