export type LeanProofTier = 'MEASURED' | 'STATIC_CAUSAL' | 'STATIC_HYPOTHESIS';

export interface RootCauseCard {
  id: string;
  title: string;
  proof_tier: LeanProofTier;
  impact: string;
  cause: string;
  minimal_fix: string;
  verify_cmd: string;
  severity?: 'high' | 'medium' | 'low';
  layer?: 1 | 2 | 3;
  score?: number;
}

const TIER_RANK: Record<LeanProofTier, number> = { MEASURED: 0, STATIC_CAUSAL: 1, STATIC_HYPOTHESIS: 2 };
const SEVERITY_RANK = { high: 0, medium: 1, low: 2 } as const;

/** Rank root-cause cards and keep only the highest-signal top cards. */
export function rankRootCauseCards(cards: RootCauseCard[], limit = 10): RootCauseCard[] {
  const seen = new Set<string>();
  const unique = cards.filter((card) => {
    const key = card.id || `${card.title}\0${card.cause}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  unique.sort((a, b) => {
    const tier = TIER_RANK[a.proof_tier] - TIER_RANK[b.proof_tier];
    if (tier !== 0) return tier;
    const score = (b.score ?? 0) - (a.score ?? 0);
    if (score !== 0) return score;
    const severity = SEVERITY_RANK[a.severity ?? 'medium'] - SEVERITY_RANK[b.severity ?? 'medium'];
    if (severity !== 0) return severity;
    return a.title.localeCompare(b.title);
  });
  return unique.slice(0, limit).map((card) => ({ ...card, score: undefined }));
}

export function formatLeanCardsJson(cards: RootCauseCard[]): string {
  return JSON.stringify(cards, null, 2) + '\n';
}

export function renderLeanRootCauses(cards: RootCauseCard[], meta: { files?: number; measured?: boolean } = {}): string {
  const header = '## Lean Root Causes';
  if (!cards.length) return [header, '', 'No ranked root-cause findings were proved for this target.', ''].join('\n');
  const lines = [
    header, '',
    `${cards.length} ranked root-cause card(s)${meta.files !== undefined ? ` from ${meta.files} scanned file(s)` : ''}. Full details: map/lean.jsonl; machine-readable cards: map/lean-cards.json.`, '',
  ];
  cards.forEach((card, index) => {
    lines.push(
      `### ${index + 1}. ${card.title}`,
      '',
      `- **Proof:** \`${card.proof_tier}\`${card.layer ? ` (Layer ${card.layer})` : ''}`,
      `- **Impact:** ${card.impact}`,
      `- **Cause:** ${card.cause}`,
      `- **Minimal fix:** ${card.minimal_fix}`,
      `- **Verify:** \`${card.verify_cmd}\``,
      ''
    );
  });
  return lines.join('\n');
}
