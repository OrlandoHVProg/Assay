import { test } from 'node:test';
import assert from 'node:assert/strict';
import { researchOutcomes } from '../src/research-outcomes.ts';
import { evidenceHash } from '../src/task-focus.ts';
import type { ContrastTest, Opportunity, TaskHypothesis } from '../src/simulation/types.ts';

const task = 'Intercambiar turnos';
const url = 'https://example.test/guia';
const empty = { total: 0, withCitations: 0, supported: 0, legacy: 0, comparablePairs: 0,
  verdictChanges: 0, contradictions: 0, reviewedContradictions: 0 };

function card(patch: Partial<Opportunity> = {}): Opportunity {
  return {
    id: 'real', title: task, problem: task, status: 'observing', createdAt: 1, updatedAt: 1,
    agentIds: [], evidenceIds: [], limitations: [], synthetic: false, confidenceLabel: 'Señal real',
    provenance: { realSignal: true, initial: false, intervention: false, execution: false },
    signalEvidence: [{ id: 's1', source: 'app_store', originKey: 'person:1', url, verification: 'verbatim',
      quote: 'No consigo cambiar el turno de mañana.', problem: task, currentTool: 'Turnario', failureMode: '' }],
    ...patch,
  };
}

function report(researchedAt: number, kind: 'covered' | 'gap' = 'gap') {
  const quote = kind === 'gap' ? 'No se pueden intercambiar turnos con compañeros.' : 'La aplicación permite intercambiar turnos con compañeros.';
  return { researchedAt, summary: 'PRIVADO', costUsd: 99, recommendation: kind === 'gap' ? 'explore' : 'resolved',
    assessment: 'supported', sources: [{ url }], citationDiagnostics: { admitted: 3 },
    alternatives: [{ name: 'Turnario', url, sourceVerified: true }], decisiveEvidence: { kind, criterion: task, quote, url, alternative: 'Turnario' } };
}

function hypothesis(id: string, previous: ReturnType<typeof report>[], current: ReturnType<typeof report>): TaskHypothesis {
  const focus = { hypothesisId: id, task, evidenceIds: ['s1'], evidenceHash: evidenceHash(card().signalEvidence!) };
  return { id, task, createdAt: 1, updatedAt: 1, question: '', solution: '', test: '', evidenceIds: ['s1'], archived: false,
    history: previous.map((item, index) => ({ report: { ...item, focus }, reportRevision: id + index })),
    report: { ...current, focus }, reportRevision: id + '-latest' };
}

test('solo cuenta informes reales guardados y separa los enlaces antiguos de las citas admitidas', () => {
  const legacy = { researchedAt: 1, recommendation: 'explore', summary: 'Antiguo', sources: [{ url }] };
  const preliminary = { assessment: 'provisional', recommendation: 'explore', searchResults: [{ url }] };
  const history = [
    { kind: 'reopen', researchSnapshot: legacy },
    { kind: 'research_replaced', researchSnapshot: structuredClone(legacy) },
    { researchRevision: 'first', researchSnapshot: { ...preliminary, researchedAt: 2, sources: [] } },
    { researchRevision: 'second', researchSnapshot: { ...preliminary, researchedAt: 3, sources: [{ url }] } },
    { researchRevision: 'third', researchSnapshot: { ...preliminary, researchedAt: 4, sources: [{ url }], citationDiagnostics: { admitted: 0 } } },
  ];
  const cards = [card({ reviewHistory: history, status: 'dismissed', research: report(5), researchRevision: 'last' }),
    card({ id: 'synthetic', provenance: undefined, research: report(1) }), card({ id: 'empty' })];
  const before = structuredClone(cards);
  assert.deepEqual(researchOutcomes(cards), { ...empty, total: 5, withCitations: 2, supported: 1, legacy: 1 });
  assert.deepEqual(cards, before);
  assert.deepEqual(researchOutcomes([]), empty);
});

test('la selección de una tarea, sus copias y su historial se contabilizan una vez por revisión', () => {
  const first = hypothesis('a', [report(1)], report(4, 'covered'));
  const other = hypothesis('b', [], report(2));
  const history = [
    { kind: 'research_replaced', researchSnapshot: report(3), researchRevision: 'general' },
    { kind: 'reopen', researchSnapshot: structuredClone(first.history![0].report) },
    { kind: 'research_replaced', researchSnapshot: structuredClone(first.history![0].report), researchRevision: 'a0' },
  ];
  const example = card({ title: 'Calcular nóminas', problem: 'Calcular nóminas',
    hypotheses: [first, { ...other, archived: true }], reviewHistory: history,
    research: structuredClone(first.report), researchRevision: first.reportRevision });
  // The card itself covers another task. Only the two reports of task A can be compared.
  assert.deepEqual(researchOutcomes([example]), { ...empty, total: 4, withCitations: 4, supported: 3, comparablePairs: 1, verdictChanges: 1 });
  example.signalEvidence![0].quote = 'Texto corregido después de investigar.';
  assert.deepEqual(researchOutcomes([example]), { ...empty, total: 4, withCitations: 4 });
});

test('solo se comparan veredictos consecutivos respaldados de la misma tarea, sin saltar informes provisionales', () => {
  const history = [report(1), report(2), { ...report(3), assessment: 'provisional' }, report(4, 'covered'),
    { ...report(5), decisiveEvidence: { ...report(5).decisiveEvidence, quote: 'Hay una sección con todos los turnos.' } },
    report(6), report(7, 'covered')];
  const cardA = card({ reviewHistory: history.map((researchSnapshot, i) => ({ researchSnapshot, researchRevision: 'rev' + i })).reverse(),
    research: report(8, 'covered'), researchRevision: 'final' });
  assert.deepEqual(researchOutcomes([cardA]), { ...empty, total: 8, withCitations: 8, supported: 6, comparablePairs: 3, verdictChanges: 1 });
});

test('dos investigaciones con el mismo contenido y distinta revisión sí cuentan dos veces', () => {
  const original = report(1);
  const reviewHistory = [{ kind: 'reopen', researchSnapshot: original }, { researchRevision: 'first', researchSnapshot: original }];
  assert.deepEqual(researchOutcomes([card({ reviewHistory, research: structuredClone(original), researchRevision: 'second' })]),
    { ...empty, total: 2, withCitations: 2, supported: 2, comparablePairs: 1 });
});

test('las contradicciones históricas y sus decisiones se atribuyen a la prueba, la tarea y la revisión correctas', () => {
  const observation = { createdAt: 3, evidenceIds: [], note: 'PRIVADO', researchRevision: 'first' };
  const attempt = (id: string, patch: Partial<ContrastTest> = {}): ContrastTest => ({
    ...observation, id, tool: 'Turnario', criterion: task, outcome: 'covered', context: '', sourceUrl: '', researchQuestion: '', ...patch,
  });
  const result = researchOutcomes([card({
    reviewHistory: [{ researchRevision: 'first', researchSnapshot: report(1) }],
    researchRevision: 'second', research: report(2, 'covered'),
    contrastTests: [attempt('old'), attempt('explicit', { sameTask: true, criterion: 'Caso concreto' }),
      attempt('new', { researchRevision: 'second', outcome: 'gap' }), attempt('other', { criterion: 'Eliminar turnos' }),
      attempt('waiting', { outcome: 'waiting' }), attempt('orphan', { researchRevision: 'missing' }), attempt('agrees', { outcome: 'gap' })],
    contrastReviews: [{ ...observation, id: 'decision', testId: 'old' }, { ...observation, id: 'wrong', testId: 'new' }],
  })]);
  assert.deepEqual(result, { ...empty, total: 2, withCitations: 2, supported: 2, comparablePairs: 1, verdictChanges: 1,
    contradictions: 3, reviewedContradictions: 1 });
  assert.ok(Object.values(result).every(Number.isInteger));
});
