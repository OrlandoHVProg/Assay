import type { DatabaseSync } from 'node:sqlite';
import { isCurrentApproval } from './panel-state.ts';
import { isRealSignal } from './opportunities.ts';
import type { Opportunity } from './simulation/types.ts';

type Charge = {
  operationId: string | null; phase: string | null; kind: string | null; subject: string | null;
  runId: string | null; startedAt: number | null; summary: string | null;
  calls: number; spent: number; reserved: number; unconfirmed: number;
};
type Beneficiary = {
  id: string; nicheId?: string; direct: number; shared: number;
  birthTraced: boolean; researchTraced: boolean; incomplete: boolean; approved: boolean;
};
type Share = { id: string; weight: number; micro: number };
const usd = (micro: number) => micro / 1_000_000;
const count = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

// Largest remainders, with a stable tie break. Each microdollar is spent once.
function split(amount: number, weights: [string, number][]): Share[] {
  const total = BigInt(weights.reduce((sum, [, w]) => sum + w, 0));
  const parts = weights.map(([id, weight]) => {
    const numerator = BigInt(amount) * BigInt(weight);
    return { id, weight, micro: Number(numerator / total), remainder: numerator % total };
  });
  parts.sort((a, b) => a.remainder === b.remainder ? a.id.localeCompare(b.id) : a.remainder > b.remainder ? -1 : 1);
  const leftover = amount - parts.reduce((sum, item) => sum + item.micro, 0);
  return parts.map(({ id, weight, micro }, index) => ({ id, weight, micro: micro + Number(index < leftover) }));
}

type Allocation = { direct: number; shared: number; noCard: number; unallocated: number; unlinked: number; other: number };
function allocateCapture(charge: Charge, cards: Map<string, Beneficiary>, start: number, totals: Allocation) {
  const { spent, reserved, unconfirmed, startedAt } = charge;
  const run = charge.summary && JSON.parse(charge.summary);
  const created = run?.createdOpportunityIds, updated = run?.updatedOpportunityIds;
  const reject = (affected?: Beneficiary[]) => {
    totals.unallocated += spent;
    if (spent || reserved || unconfirmed) for (const card of affected ?? cards.values()) card.incomplete = true;
    return null;
  };
  if (!Array.isArray(created) || !Array.isArray(updated)
    || (run.opportunitiesCreated !== undefined && run.opportunitiesCreated !== created.length)
    || (run.opportunitiesUpdated !== undefined && run.opportunitiesUpdated !== updated.length)) return reject();
  const ids = [...new Set<string>([...created, ...updated])];
  if (!ids.length) { totals.noCard += spent; return []; }
  const beneficiaries: Beneficiary[] = [];
  for (const id of ids) {
    const card = cards.get(id);
    if (!card?.nicheId) return reject();
    beneficiaries.push(card);
  }
  const weights = run.itemsAnalyzedByNiche;
  if (!weights || typeof weights !== 'object' || Array.isArray(weights) || !count(run.itemsAnalyzed) || !run.itemsAnalyzed) return reject(beneficiaries);
  const entries = Object.entries(weights) as [string, number][];
  if (entries.some(([id, n]) => !id || !count(n)) || entries.reduce((sum, [, n]) => sum + n, 0) !== run.itemsAnalyzed) return reject(beneficiaries);
  for (const card of beneficiaries) {
    if (reserved || unconfirmed || !Object.hasOwn(weights, card.nicheId!) || !weights[card.nicheId!]) card.incomplete = true;
  }
  return split(spent, entries.filter(([, n]) => n > 0)).map(niche => {
    const members = beneficiaries.filter(card => card.nicheId === niche.id);
    const shares = members.length ? split(niche.micro, members.map(card => [card.id, 1])) : [];
    if (!members.length) totals.noCard += niche.micro;
    for (const part of shares) {
      const card = cards.get(part.id)!;
      card.shared += part.micro;
      totals.shared += part.micro;
      if (created.includes(card.id) && startedAt !== null && startedAt >= start) card.birthTraced = true;
    }
    return { ...niche, shares };
  });
}

/** Read one snapshot. Admission time fixes the window, even if settlement occurred in a different cycle. */
export function cohortReport(db: DatabaseSync, since: string) {
  if (!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{3})?)?(?:Z|[+-]\d{2}:\d{2}))?$/.test(since)
    || !Number.isFinite(Date.parse(since)) || new Date(since.slice(0, 10)).toISOString().slice(0, 10) !== since.slice(0, 10)) {
    throw Error('Indica una fecha AAAA-MM-DD (UTC) o una hora ISO con zona explícita.');
  }
  const start = Date.parse(since), from = new Date(start).toISOString();
  const snapshot = db.prepare("SELECT json_extract(snapshot, '$.opportunities') AS cards FROM world_snapshot WHERE id = 1").get();
  const opportunities: Opportunity[] = JSON.parse(String(snapshot?.cards ?? '[]'));
  const all = new Map(opportunities.map(card => [card.id, card]));
  const cards = new Map<string, Beneficiary>();
  for (const card of opportunities.filter(isRealSignal)) {
    const approved = (card.interviewReview?.reviewedAt ?? 0) >= start && isCurrentApproval(card);
    cards.set(card.id, { id: card.id, nicheId: card.nicheId, direct: 0, shared: 0, birthTraced: false, researchTraced: false, incomplete: false, approved });
  }
  // Join by the charge's own operation, never its parent group: an automatic
  // investigation already has its own entry and must not inflate capture.
  const charges = db.prepare(`
    SELECT r.operation_id AS operationId, r.operation_phase AS phase, o.kind, o.subject_id AS subject,
      o.started_at AS startedAt, o.run_id AS runId, CASE WHEN json_valid(s.summary) THEN s.summary END AS summary,
      COUNT(*) AS calls, SUM(CASE WHEN r.status='settled' THEN r.actual_micro ELSE 0 END) AS spent,
      SUM(CASE WHEN r.status='reserved' THEN r.max_micro ELSE 0 END) AS reserved,
      SUM(CASE WHEN r.status='released' AND json_valid(r.usage_json) THEN
          CASE WHEN json_extract(r.usage_json, '$.observerRelease.reconciliationStatus')='unconfirmed' THEN r.max_micro ELSE 0 END
        ELSE 0 END) AS unconfirmed
    FROM budget_requests r LEFT JOIN assay_operations o ON o.id = r.operation_id
      LEFT JOIN signal_runs s ON s.id = o.run_id
    WHERE r.created_at >= ? GROUP BY r.operation_id, r.operation_phase ORDER BY MIN(r.created_at), r.operation_id
  `).all(from) as Charge[];
  const totals: Allocation = { direct: 0, shared: 0, noCard: 0, unallocated: 0, unlinked: 0, other: 0 };
  let reserved = 0, unconfirmed = 0, unlinkedExposure = false;
  const operations = charges.map(({ summary, ...item }) => {
    const { phase, spent, subject, kind } = item;
    if (![spent, item.reserved, item.unconfirmed].every(count)) throw Error('Importe inválido en el registro.');
    reserved += item.reserved;
    unconfirmed += item.unconfirmed;
    if (phase === 'simulation' || (subject && all.has(subject) && !cards.has(subject))) {
      totals.other += spent;
      return { ...item, allocation: 'other' };
    }
    if (phase === 'capture') {
      const niches = allocateCapture({ ...item, summary }, cards, start, totals);
      return { ...item, allocation: niches === null ? 'unallocated' : niches.length ? 'capture' : 'noCard', niches };
    }
    const card = subject && cards.get(subject);
    if (card && (phase === 'manual' || phase === 'auto_research')) {
      totals.direct += spent;
      card.direct += spent;
      if (kind === 'research' && spent > 0 && item.operationId === all.get(card.id)?.researchRevision) card.researchTraced = true;
      if (item.reserved || item.unconfirmed) card.incomplete = true;
      return { ...item, allocation: 'direct' };
    }
    totals.unlinked += spent;
    if (spent || item.reserved || item.unconfirmed) unlinkedExposure = true;
    return { ...item, allocation: 'unlinked' };
  });
  const ledger = db.prepare("SELECT COALESCE(SUM(actual_micro),0) AS total FROM budget_requests WHERE status='settled' AND created_at>=?").get(from)!.total;
  const sum = Object.values(totals).reduce((a,b) => a + b, 0);
  if (!count(ledger) || ledger !== sum) throw Error('El reparto no concilia con el registro.');
  const work = totals.direct + totals.shared + totals.noCard + totals.unallocated;
  const entries = [...cards.values()].filter(card => card.approved || card.direct || card.shared || card.birthTraced).map(card => {
    const complete = card.birthTraced && card.researchTraced && !card.incomplete && !unlinkedExposure;
    const known = card.direct + card.shared;
    return { id: card.id, nicheId: card.nicheId, directUsd: usd(card.direct), sharedUsd: usd(card.shared),
      integralUsd: complete ? usd(known) : null, approved: card.approved, withinTarget: complete ? known <= 1_000_000 : null };
  });
  const approved = entries.filter(card => card.approved);
  return {
    since: from, ledgerUsd: usd(ledger), signalWorkUsd: usd(work), reservedUsd: usd(reserved), unconfirmedUsd: usd(unconfirmed),
    allocationMicroUsd: totals, approvals: approved.length, approvalsWithinTarget: approved.filter(card => card.withinTarget).length,
    approvalsMissingCost: approved.filter(card => card.integralUsd === null).length,
    costPerApprovalUsd: approved.length && !unlinkedExposure ? usd(work) / approved.length : null,
    cards: entries, operations,
  };
}
