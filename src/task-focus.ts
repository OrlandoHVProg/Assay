import { createHash } from 'node:crypto';
import type { OpportunitySignalEvidence, TaskFocus } from './simulation/types.ts';

type EvidenceCard = { signalEvidence?: unknown; research?: unknown };

export function focusOf(card: EvidenceCard): TaskFocus | undefined {
  return (card.research as { focus?: TaskFocus } | undefined)?.focus;
}

export function selectedEvidence(card: EvidenceCard, ids: readonly string[]): OpportunitySignalEvidence[] {
  const available = new Map((Array.isArray(card.signalEvidence) ? card.signalEvidence : [])
    .filter(item => item && ['cited','verbatim'].includes(item.verification) && typeof item.quote === 'string' && item.quote.trim())
    .map(item => [item.id, item]));
  return ids.flatMap(id => available.get(id) ? [available.get(id)] : []);
}

// Store a fingerprint of exactly the linked testimony and provenance chosen.
// Other tasks can gain new testimonies without invalidating this selection.
export function evidenceHash(items: OpportunitySignalEvidence[]): string {
  return createHash('sha256').update(JSON.stringify(items.map(item =>
    [item.id, item.source, item.verification, item.url, item.originKey, item.quote]))).digest('hex');
}

export function currentFocus(card: EvidenceCard): boolean {
  const focus = focusOf(card);
  if (!focus) return true;
  if (!Array.isArray(focus.evidenceIds) || !focus.evidenceIds.length || focus.evidenceIds.length > 30 ||
      new Set(focus.evidenceIds).size !== focus.evidenceIds.length) return false;
  const items = selectedEvidence(card, focus.evidenceIds);
  return items.length === focus.evidenceIds.length && evidenceHash(items) === focus.evidenceHash;
}
