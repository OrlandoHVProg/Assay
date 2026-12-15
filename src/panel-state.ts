import { activeHypothesisCount, interviewEvidenceIds, interviewEvidenceOrigins, interviewReviewBlockedReason, linkedEvidenceOrigins, supportsResearchVerdict, taskEvidenceSelection } from './opportunities.ts';
import { focusOf } from './task-focus.ts';
import { conflictingTest, interviewRound } from '../public/validation.js';
import { activityVersion } from './simulation/activity.ts';
import { createHash } from 'node:crypto';
import type { Opportunity, WorldState } from './simulation/types.ts';

export const PANEL_VIEWS = ['signals', 'niches', 'budget', 'opportunities', 'overview', 'residents', 'conversations'] as const;
export type PanelView = typeof PANEL_VIEWS[number];

/** One denominator for Nichos, the CLI and the interview log. */
export function isCurrentApproval(card: Opportunity): boolean {
  const review = card.interviewReview;
  if (!review?.ready || review.stale || card.reviewRequired || card.status === 'dismissed'
    || review.researchRevision !== card.researchRevision || !Array.isArray(review.evidenceIds)) return false;
  // Only reviews predating focused reports can omit the explicit selection.
  if ((focusOf(card) || review.taskEvidenceIds !== undefined) && !taskEvidenceSelection(card, review.taskEvidenceIds)) return false;
  const ids = new Set(interviewEvidenceIds(card));
  return ids.size === review.evidenceIds.length && new Set(review.evidenceIds).size === ids.size && review.evidenceIds.every(id => ids.has(id))
    && interviewReviewBlockedReason(card) === null;
}

const fold = (value: string) => value.normalize('NFD').replace(/\p{Mark}/gu,'').toLocaleLowerCase('es');

/** Search on request, returning only the matching line. Never index private interview notes. */
export function searchOpportunities(cards: readonly Opportunity[], raw: string, niches = new Map<string,string>(), extra = new Map<string, string[]>()) {
  const words = fold(raw.trim()).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const matches: { id: string; excerpt: string }[] = [];
  for (const card of cards) {
    const alternatives = Array.isArray(card.research?.alternatives) ? card.research.alternatives : [];
    const lines = [card.title, card.problem, card.nicheId, card.nicheId?.replace(/[-_]+/g,' '), niches.get(card.nicheId ?? ''),
      ...alternatives.flatMap(item => [item?.name, item?.fit, item?.limitations, ...(Array.isArray(item?.complaints) ? item.complaints : [item?.complaints]), item?.url]),
      card.research?.summary, card.research?.nextTest, card.dismissalReason, ...(extra.get(card.clusterId ?? '') ?? []),
      ...(card.signalEvidence ?? []).flatMap(item => [item.currentTool, item.quote, item.problem, item.failureMode, item.workaround, item.who, item.url]),
      ...(Array.isArray(card.reviewHistory) ? card.reviewHistory.filter(h => h.kind === 'dismiss').map(h => h.reason) : [])]
      .filter((line): line is string => typeof line === 'string' && line.length > 0);
    const normalized = lines.map(fold);
    const text = normalized.join(' ');
    if (!words.every(word => text.includes(word))) continue;
    const index = normalized.findIndex(line => line.includes(words[0]));
    const start = Math.max(0, normalized[index].indexOf(words[0]) - 40);
    matches.push({ id: card.id, excerpt: (start ? '…' : '') + lines[index].slice(start, start + 125) + (lines[index].length > start + 125 ? '…' : '') });
  }
  return matches;
}

function currentComparison(card: Opportunity) {
  const compared = card.dismissalComparison;
  if (!compared || card.status !== 'dismissed' || !card.newSignalsSinceDismissal
    || compared.dismissedAt !== card.dismissedAt || compared.reason !== (card.dismissalReason ?? '')
    || compared.signalsUpdatedAt !== card.signalsUpdatedAt || compared.newSignalsSinceDismissal !== card.newSignalsSinceDismissal
    || compared.researchRevision !== card.researchRevision) return null;
  const ids = new Set((card.signalEvidence ?? []).map(item => item.id));
  return ids.size === compared.evidenceIds.length && compared.evidenceIds.every(id => ids.has(id)) ? compared.outcome : null;
}

/** A condition recorded while keeping a case open lasts only until new evidence or a decision. */
export function waitingCondition(card: Opportunity): string | undefined {
  const kept = Array.isArray(card.reviewHistory) ? card.reviewHistory.at(-1) : undefined;
  if (card.status === 'dismissed' || kept?.kind !== 'resolution_kept' || typeof kept.condition !== 'string'
    || (kept.researchRevision !== undefined && kept.researchRevision !== card.researchRevision)
    || (typeof card.signalsUpdatedAt === 'number' && card.signalsUpdatedAt > kept.realTime)
    || (card.contrastTests?.at(-1)?.createdAt ?? 0) > kept.realTime) return undefined;
  return kept.condition.trim() || undefined;
}

function contrastState(card: Opportunity, approved: boolean) {
  const latest = Array.isArray(card.contrastTests) ? card.contrastTests.at(-1) : null;
  const hypothesisCount = activeHypothesisCount(card);
  return { ...(conflictingTest(card) && { conflict: true }),
    ...(hypothesisCount > 0 && { hypothesisCount }),
    ...(focusOf(card) && { taskOriginCount: interviewEvidenceOrigins(card) }),
    ...(card.interviewNotes?.length && approved ? { round: interviewRound(card).summary } : {}),
    lastTest: latest?.researchRevision===card.researchRevision?latest?.outcome:undefined, testAt: latest?.createdAt, promotedAt: card.promotedAt,
    signalsUpdatedAt: card.signalsUpdatedAt, newSignalsSinceDismissal: card.newSignalsSinceDismissal,
    comparison: currentComparison(card), approved, waitingCondition: Boolean(waitingCondition(card)) };
}

/** Older reports retain their original values on disk. A changed evidence rule blocks their verdict on read. */
export function visibleReport(card: Opportunity) {
  const report = card.research;
  if (!card.provenance?.realSignal || report?.assessment !== 'supported') return report;
  const kind = report.recommendation === 'explore' ? 'gap' : report.recommendation === 'resolved' ? 'covered' : null;
  if (kind && supportsResearchVerdict(card, kind)) return report;
  return { ...report, assessment: 'provisional', priorVerdict: true };
}

/** Match the exact dossier that the panel read, even if the simulation clock is paused.
 * Do not expose private notes, question text or unbounded arrays as cache keys.
 */
export function caseVersion(card: Opportunity): string {
  return createHash('sha256').update(JSON.stringify(card)).digest('base64url');
}

function opportunitySummary(card: Opportunity) {
  const history = Array.isArray(card.reviewHistory) ? card.reviewHistory : [];
  const citations = Array.isArray(card.signalEvidence) ? card.signalEvidence : [];
  const latest = history.at(-1);
  const detailRevision = caseVersion(card);
  const approved = isCurrentApproval(card);
  return {
    id: card.id, title: card.title, problem: card.problem, ...contrastState(card, approved),
    status: card.status, createdAt: card.createdAt, updatedAt: card.updatedAt, provenance: card.provenance,
    agentIds: card.agentIds, evidenceIds: card.evidenceIds,
    nicheId: card.nicheId, clusterId: card.clusterId, signalNature: card.signalNature, solver: card.solver,
    captive: card.captive, researchPriority: card.researchPriority, resolutionSuggested: card.resolutionSuggested,
    reviewRequired: card.reviewRequired, summaryOnly: true, detailRevision,
    interviewReview: card.interviewReview && { ready: card.interviewReview.ready, stale: card.interviewReview.stale || (card.interviewReview.ready && !approved) },
    signalEvidence: citations.slice(0, 1), quoteCount: citations.length,
    originCount: linkedEvidenceOrigins(card),
    research: card.research ? { recommendation: card.research.recommendation, saturation: card.research.saturation,
      addressable: card.research.addressable,
      assessment: visibleReport(card)?.assessment ?? (card.provenance?.realSignal ? 'provisional' : undefined),
      citedSourceCount: Array.isArray(card.research.sources) ? card.research.sources.length : 0 } : undefined,
    idea: card.idea ? {} : undefined, lab: card.lab ? {} : undefined,
    prototype: card.prototype ? { status: (card.prototype as { status?: string }).status,
      ready: typeof (card.prototype as { url?: string }).url === 'string' } : undefined,
    ideaStale: card.ideaStale, labStale: card.labStale, prototypeStale: card.prototypeStale,
    ideaStatus: card.ideaStatus, labStatus: card.labStatus, prototypeStatus: card.prototypeStatus,
    neighborhoodStatus: card.neighborhoodStatus, researchError: card.researchError, ideaError: card.ideaError,
    labError: card.labError, prototypeError: card.prototypeError, neighborhoodError: card.neighborhoodError,
    reviewHistory: latest && typeof latest === 'object' ? [{ actor: latest.actor, rule: latest.rule }] : [],
  };
}

function signalCardSummary(card: Opportunity, approved: boolean) {
  const { id, status, clusterId, nicheId, signalNature, solver, captive, researchPriority, research, interviewReview, reviewRequired } = card;
  const latest = Array.isArray(card.reviewHistory) ? card.reviewHistory.at(-1) : undefined;
  return {
    id, status, clusterId, nicheId, signalNature, solver, captive, researchPriority, provenance: { realSignal: true },
    research: research ? { recommendation: research.recommendation, assessment: visibleReport(card)?.assessment ?? 'provisional' } : undefined,
    interviewReview: interviewReview ? { ready: approved, stale: interviewReview.stale || (interviewReview.ready && !approved) } : undefined, reviewRequired,
    reviewHistory: latest ? [{ actor: latest.actor, rule: latest.rule }] : undefined,
  };
}

export function projectWorld(world: Readonly<WorldState>, view: PanelView) {
  const { id, version, city, timeZone, simTime, speed, status, mode, pauseReason, stats } = world;
  const neighborhood = view === 'overview' || view === 'residents' || view === 'conversations';
  return {
    id, version, city, timeZone, simTime, speed, status, mode, pauseReason, stats,
    opportunities: world.opportunities.map(card => {
      if (view === 'opportunities') return opportunitySummary(card);
      if ((view === 'signals' || view === 'niches') && card.provenance?.realSignal === true) {
        const approved = isCurrentApproval(card);
        const summary = signalCardSummary(card, approved);
        if (view === 'niches' || (card.status === 'dismissed' && !card.newSignalsSinceDismissal)) return summary;
        const change = contrastState(card, approved);
        const revision = createHash('sha256').update(JSON.stringify([summary, change, card.title, card.researchRevision,
          card.signalIds, card.signalEvidence?.map(item => [item.id, item.url, item.originKey]), card.interviewReview?.reviewedAt, card.dismissalComparison?.id, card.contrastTests?.at(-1)?.id, card.interviewNotes?.at(-1)?.id, card.dismissedAt, card.reopenedAt,
          ...[card.interviewDecisions?.at(-1)?.id, card.findings?.at(-1)?.id, card.contrastReviews?.at(-1)?.id].filter(Boolean)])).digest('base64url').slice(0,16);
        return { ...summary, ...change, originCount: linkedEvidenceOrigins(card), title: card.title, revision };
      }
      return { id: card.id, status: card.status, ...(view === 'overview' ? { provenance: { realSignal: !!card.provenance?.realSignal } } : {}) };
    }),
    residentCount: world.agents.length, hasPendingDecision: Boolean(world.pendingDecision),
    agents: neighborhood ? world.agents.map(agent => ({
      id: agent.id, name: agent.name, age: agent.age, household: agent.household, occupation: agent.occupation,
      interests: agent.interests, location: agent.location, activity: agent.activity, activeAction: agent.activeAction,
      energy: agent.energy, hunger: agent.hunger, social: agent.social, moneyCents: agent.moneyCents, memories: agent.memories.slice(-8),
      detailRevision: `${agent.memories.length}/${agent.knownTools.length}/${agent.knowledge?.length ?? 0}`,
    })) : [],
    events: view === 'overview' ? world.events.slice(-80) : [],
    ...(view === 'conversations' ? { activityVersion: activityVersion(world.events) } : {}),
    ...(neighborhood ? { environment: world.environment, places: world.places, toolCatalog: world.toolCatalog } : {}),
  };
}
