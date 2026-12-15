// Same decision on a detailed dossier and on the server's compact projections.
// No private text leaves this module in the summary.
const rows = value => Array.isArray(value) ? value.filter(Boolean) : [];
const normalized = text => typeof text === 'string'
  ? text.normalize('NFKC').toLowerCase().replace(/[\s.?!¿¡]+/gu, ' ').trim() : '';

export function conflictingTest(card) {
  const report = card.research;
  const criterion = normalized(report?.decisiveEvidence?.criterion);
  // A downgraded citation cannot support the verdict, but a recorded dispute
  // about this revision still needs a decision. A new provisional report has none.
  const downgraded = report?.assessment === 'provisional' && report.priorVerdict === true;
  if (!criterion || (report.assessment !== 'supported' && !downgraded) || card.reviewRequired) return;
  const opposite = report.recommendation === 'explore' ? 'covered' : report.recommendation === 'resolved' ? 'gap' : null;
  if (!opposite) return;
  const resolved = new Set(rows(card.contrastReviews).map(review => review.testId));
  // An unrelated test, even a later one, cannot settle a contradiction.
  return rows(card.contrastTests).findLast(test => test.researchRevision === card.researchRevision
    && test.outcome === opposite && !resolved.has(test.id)
    && (test.sameTask === true || normalized(test.criterion) === criterion));
}

export function interviewEvidence(card) {
  const evidence = rows(card.signalEvidence);
  const focus = card.research?.focus;
  if (!focus) return evidence;
  const ids = new Set(rows(focus.evidenceIds));
  return evidence.filter(item => ids.has(item.id));
}

export function interviewRound(card) {
  const review = card.interviewReview;
  const number = rows(card.reviewHistory).filter(entry => entry.kind === 'interview_review').length;
  const notes = new Map();
  if (review?.ready && !review.stale && !card.reviewRequired && review.researchRevision === card.researchRevision) {
    for (const note of rows(card.interviewNotes)) {
      if (note.reviewedAt === review.reviewedAt && note.researchRevision === card.researchRevision
        && note.reviewNumber === number && Number.isInteger(note.slot) && note.slot >= 1 && note.slot <= 5)
        notes.set(note.slot, note);
    }
  }
  const slots = [...notes.values()].sort((a,b) => a.slot - b.slot);
  const decision = slots.length === 5 && rows(card.interviewDecisions).findLast(entry =>
    slots.every((item,i) => item.id && entry.noteIds?.[i] === item.id));
  const count = status => slots.filter(note => note.response === status).length;
  return { number, notes, ids: slots.map(item => item.id), summary: {
    completed: slots.length, accepted: count('accepted'), declined: count('declined'), pending: count('pending'),
    ...(decision && { decision: decision.outcome }),
  }};
}

export function normalizedStatement(text) {
  if (typeof text !== 'string' || text.length < 80) return null;
  const normalized = text.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();
  return normalized.length >= 80 && /\p{L}/u.test(normalized) ? normalized : null;
}

// Long web quotes can be syndicated. Count connected declarations and origins
// only once while leaving each URL and the original author identifiers intact.
export function distinctOrigins(items) {
  const parent = new Map(), statements = new Map();
  function root(key) {
    let current = key;
    while (parent.get(current) !== current) current = parent.get(current);
    return current;
  }
  for (const item of items) {
    const key = typeof item?.originKey === 'string' && item.originKey.trim();
    if (!key) continue;
    if (!parent.has(key)) parent.set(key, key);
    const text = item.source === 'web_scout' && normalizedStatement(item.quote);
    if (!text) continue;
    if (statements.has(text)) parent.set(root(key),root(statements.get(text)));
    else statements.set(text,key);
  }
  return new Set([...parent.keys()].map(root)).size;
}

// Callers select verified, linked quotations. Never substitute a capture date.
export function publicationWindows(items, now) {
  const dated = items.filter(item => Number.isFinite(item.publishedAt) && item.publishedAt > 0 && item.publishedAt <= now);
  const recent = days => dated.filter(item => now - item.publishedAt <= days * 86_400_000);
  return { dated, annual: recent(365), windows: [90, 180, 365, 730].map(days => [days, distinctOrigins(recent(days))]) };
}
