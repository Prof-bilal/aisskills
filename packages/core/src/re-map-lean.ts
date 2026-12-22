import { rankRootCauseCards, type RootCauseCard } from './re-map-lean-cards.js';
import { formatBytes, shellQuote, stableCardId, type FindingBatch, type LeanFinding } from './re-map-lean-types.js';
import { openStaticBundle, type BootGraphResult } from './re-map-lean-bundle.js';
import { analyzeStaticLayer, type PayloadAuditResult } from './re-map-lean-static.js';
import { analyzeRuntime, type RuntimeAnalysisResult } from './re-map-lean-runtime.js';
import { analyzeHeapSnapshot, heapFindings, type HeapAnalysisSummary } from './re-map-lean-heap.js';

export const LEAN_SCANNER_VERSION = '2';

export * from './re-map-lean-types.js';
export * from './re-map-lean-bundle.js';
export * from './re-map-lean-static.js';
export * from './re-map-lean-runtime.js';
export * from './re-map-lean-heap.js';
export { rankRootCauseCards, formatLeanCardsJson, renderLeanRootCauses } from './re-map-lean-cards.js';

export interface LeanAnalysisInput {
  root: string;
  targetPath: string;
  runtime?: boolean;
  pid?: number;
  snapshot?: string;
  snapshotAfter?: string;
  idleMs?: number;
  baseCommand?: string;
}

export interface LeanAnalysisResult extends FindingBatch {
  scanner_version: string;
  cards: RootCauseCard[];
  findings: LeanFinding[];
  boot: BootGraphResult;
  payload: PayloadAuditResult;
  runtime?: RuntimeAnalysisResult;
  heap?: HeapAnalysisSummary;
}

/**
 * Three-layer causal root-cause engine.
 * Layer 1 is read-only static byte/import analysis; Layer 2 probes /proc only
 * with --runtime/--pid; Layer 3 parses heapsnapshots only when supplied.
 */
export async function runLeanAnalysis(input: LeanAnalysisInput): Promise<LeanAnalysisResult> {
  const startedAt = performance.now();
  const baseCommand = input.baseCommand ?? `aiskills re map ${shellQuote(input.targetPath)}`;
  const bundle = await openStaticBundle(input.root);
  try {
    const staticResult = await analyzeStaticLayer(bundle, input.targetPath, baseCommand);
    const findings: LeanFinding[] = [...staticResult.findings];
    const cards: RootCauseCard[] = [...staticResult.cards];
    let runtimeResult: RuntimeAnalysisResult | undefined;
    let heapResult: HeapAnalysisSummary | undefined;

    const snapshotFile = input.snapshot ?? input.snapshotAfter;
    const afterFile = input.snapshot && input.snapshotAfter ? input.snapshotAfter : undefined;
    if (snapshotFile) {
      try {
        heapResult = await analyzeHeapSnapshot(snapshotFile, { after: afterFile, limit: 5 });
        const heapBatch = heapFindings(heapResult, baseCommand);
        findings.push(...heapBatch.findings);
        cards.push(...heapBatch.cards);
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        const id = stableCardId('heap-error', reason);
        findings.push({
          category: 'lean-memory', path: snapshotFile, line: 0,
          value: `heap snapshot analysis failed: ${reason}`,
          severity: 'low', hint: 'Provide a valid V8 .heapsnapshot file',
          id, type: 'heap-snapshot-error', layer: 3, proof_tier: 'MEASURED',
          impact: 'NOT_CHECKED: heap snapshot could not be parsed',
          cause: `${snapshotFile}: ${reason}`, minimal_fix: 'Re-capture the .heapsnapshot from DevTools Memory panel',
          verify_cmd: `${baseCommand} --lean --snapshot=${shellQuote(snapshotFile)} --force`,
        });
      }
    }

    if (input.runtime || input.pid !== undefined) {
      runtimeResult = await analyzeRuntime({
        pid: input.pid,
        targetPath: input.targetPath,
        idleMs: input.idleMs,
        baseCommand,
        snapshotHeapBytes: heapResult?.totalSelfBytes,
      });
      findings.push(...runtimeResult.findings);
      cards.push(...runtimeResult.cards);
    }

    const ranked = rankRootCauseCards(cards, 10);
    return {
      scanner_version: LEAN_SCANNER_VERSION,
      findings,
      cards: ranked,
      boot: staticResult.boot,
      payload: staticResult.payload,
      ...(runtimeResult ? { runtime: runtimeResult } : {}),
      ...(heapResult ? { heap: heapResult } : {}),
      meta: {
        elapsed_ms: performance.now() - startedAt,
        boot_bytes: staticResult.boot.totalBytes,
        payload_bytes: staticResult.payload.totalPayloadBytes,
        cards: ranked.length,
      },
    };
  } finally {
    await bundle.close();
  }
}

export function summarizeLeanResult(result: LeanAnalysisResult): string {
  const top = result.cards[0];
  return [
    `${result.boot.loaded.length} boot files (${formatBytes(result.boot.totalBytes)})`,
    `${formatBytes(result.payload.totalPayloadBytes)} payload`,
    top ? `top: ${top.title}` : 'no ranked cards',
  ].join('; ');
}
