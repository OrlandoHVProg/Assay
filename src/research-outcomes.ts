import { conflictingTest } from '../public/validation.js';
import { isRealSignal, supportsResearchVerdict } from './opportunities.ts';
import { focusOf } from './task-focus.ts';
import type { Opportunity } from './simulation/types.ts';

type Report = NonNullable<Opportunity['research']>;
type Saved = { report: Report; revision?: string; taskId?: string };

// Selecting a task copies its report to the card. Replacing it, selecting
// another one or reopening the card may snapshot the same report again.
function savedReports(card: Opportunity) {
  const saved: Saved[] = [];
  const revisions = new Set<string>();
  function add(report?: Report, revision?: string, taskId?: string) {
    if (!report || typeof report !== 'object' || Array.isArray(report)) return;
    if (revision) {
      if (revisions.has(revision)) return;
      revisions.add(revision);
    }
    saved.push({ report, revision, taskId: taskId ?? focusOf({ research: report })?.hypothesisId });
  }
  for (const task of card.hypotheses ?? []) {
    for (const item of task.history ?? []) add(item.report, item.reportRevision, task.id);
    add(task.report, task.reportRevision, task.id);
  }
  if (Array.isArray(card.reviewHistory)) {
    for (const entry of card.reviewHistory) add(entry?.researchSnapshot, entry?.researchRevision);
  }
  add(card.research, card.researchRevision);

  // Reopening snapshots and older data can lack the revision. Only dedupe
  // those copies by content. Two distinct paid revisions are always two reports.
  if (!saved.some(item => !item.revision)) return saved;
  const key = ({ taskId, report }: Saved) => JSON.stringify([taskId, report.researchedAt, report.summary, report.recommendation]);
  const seen = new Set(saved.filter(item => item.revision).map(key));
  return saved.filter(item => {
    if (item.revision) return true;
    const id = key(item);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

function hasCitations(report: Report) {
  const diagnostics = report.citationDiagnostics as { admitted?: number } | undefined;
  if (typeof diagnostics?.admitted === 'number') return diagnostics.admitted > 0;
  // Between the introduction of assessment and the detailed counters, real
  // reports already separated actually cited pages from unquoted search hits.
  return Array.isArray(report.sources) && report.sources.some(source => {
    const url = typeof source?.url === 'string' && URL.parse(source.url);
    return url && ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password;
  });
}

/** All saved real-signal reports, including closed cases. No estimates of spend or private text. */
export function researchOutcomes(cards: readonly Opportunity[]) {
  const counts = { total: 0, withCitations: 0, supported: 0, legacy: 0, comparablePairs: 0, verdictChanges: 0,
    contradictions: 0, reviewedContradictions: 0 };
  for (const card of cards) {
    if (!isRealSignal(card)) continue;
    const reports = savedReports(card);
    if (!reports.length) continue;
    const tasks = Map.groupBy(reports, item => item.taskId);
    for (const history of tasks.values()) {
      if (history.every(item => Number.isFinite(item.report.researchedAt))) {
        history.sort((a, b) => Number(a.report.researchedAt) - Number(b.report.researchedAt));
      }
      let previous: 'gap' | 'covered' | undefined;
      for (const { report } of history) {
        counts.total++;
        const before = previous;
        previous = undefined; // A provisional or outdated report breaks the sequence.
        if (!report.assessment) { counts.legacy++; continue; }
        if (!hasCitations(report)) continue;
        counts.withCitations++;
        const kind = report.recommendation === 'explore' ? 'gap' : report.recommendation === 'resolved' ? 'covered' : null;
        if (!kind || !supportsResearchVerdict({
          title: card.title, problem: card.problem, nicheId: card.nicheId, signalEvidence: card.signalEvidence, research: report,
        }, kind)) continue;
        counts.supported++;
        if (before) {
          counts.comparablePairs++;
          if (before !== kind) counts.verdictChanges++;
        }
        previous = kind;
      }
    }

    // Replay the original conflict rule against the exact saved revision, even
    // when it was later replaced or a review kept its criterion.
    if (!card.contrastTests?.length) continue;
    const byRevision = new Map(reports.filter(item => item.revision).map(item => [item.revision, item.report]));
    const reviews = new Map(card.contrastReviews?.map(review => [review.testId, review.researchRevision]));
    for (const test of card.contrastTests) {
      const researchRevision = test.researchRevision;
      if (!researchRevision) continue;
      const research = byRevision.get(researchRevision);
      if (!research || !conflictingTest({ research, researchRevision, contrastTests: [test] })) continue;
      counts.contradictions++;
      if (reviews.get(test.id) === researchRevision) counts.reviewedContradictions++;
    }
  }
  return counts;
}
