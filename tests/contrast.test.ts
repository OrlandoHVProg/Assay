import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { createApplication } from '../src/server.ts';
import { contrastVersion, observationPatch, setRelated } from '../src/contrast.ts';
import { isCurrentApproval, projectWorld, searchOpportunities, visibleReport } from '../src/panel-state.ts';
import { canAutoInvestigateSignal, interviewEvidenceIds, linkedEvidenceOrigins, opportunityEligibility,
  ruleScreenable, screenableSignalCard, supportsResearchVerdict, taskEvidenceSelection } from '../src/opportunities.ts';
import { evidenceHash } from '../src/task-focus.ts';
import { buildResearchRequest } from '../src/research.ts';
import { nextStep } from '../public/decisions.js';
import { conflictingTest, interviewRound } from '../public/validation.js';
import { renderContrast, renderContrastHistory } from '../public/contrast.js';

const url = 'https://example.test/plan';
function dossier(): any {
  const signalEvidence = [1, 2, 3].map(id => ({
    id: 's' + id, source: 'app_store', originKey: 'person-' + id, url: url + id,
    quote: 'Quisiera planificar los miércoles con la despensa.', verification: 'verbatim',
    problem: 'Menú', currentTool: 'Lista', failureMode: 'Cambios',
  }));
  return {
    id: 'signal-menu', title: 'Menú semanal', problem: 'Despensa', signalEvidence, evidenceIds: [], agentIds: [],
    provenance: { realSignal: true }, synthetic: false, solver: 'third_party', createdAt: 12, updatedAt: 12,
    confidenceLabel: 'Señal real', limitations: [], status: 'researched', researchRevision: 'v1',
    research: { recommendation: 'explore', assessment: 'supported', sources: [{ url }],
      alternatives: [{ name: 'Cooklist', sourceVerified: true, url }],
      decisiveEvidence: { kind: 'gap', url, alternative: 'Cooklist',
        quote: 'No se puede generar un menú semanal usando la despensa.', criterion: 'Generar un menú semanal usando la despensa' } },
    interviewReview: { ready: true, reviewedAt: 25, researchRevision: 'v1', evidenceIds: ['s1', 's2', 's3'], note: 'Probar con familias' },
  };
}

const check = { tool: 'Herramienta privada', criterion: 'Criterio privado', context: 'Plan privado', outcome: 'gap',
  sourceUrl: 'https://example.test/apunte-privado', note: 'Notas privadas', researchQuestion: '¿Permite planificar las compras?' };
const talk = { slot: 1, profile: 'Perfil privado', note: 'Episodio privado', commitment: 'Piloto privado' };

function record(card: any, action: string, value: any) {
  Object.assign(card, observationPatch(card, action, { version: contrastVersion(card), ...value }, 50));
}

test('la prueba y la espera conservan contexto y versiones sin cambiar evidencia, decisión ni presupuesto', () => {
  const card = dossier();
  const original = structuredClone(card);
  record(card, 'contrast', { ...check, id: 'forged', createdAt: 1, evidenceIds: ['bad'], status: 'dismissed' });
  assert.equal(card.contrastTests[0].createdAt, 50);
  assert.notEqual(card.contrastTests[0].id, 'forged');
  assert.deepEqual(card.contrastTests[0].evidenceIds, ['s1', 's2', 's3']);
  assert.equal(card.contrastTests[0].researchRevision, 'v1');
  record(card, 'contrast', { outcome: 'waiting', criterion: 'Esperar a la edición para España' });
  assert.equal(card.contrastTests.length, 2);
  assert.equal(card.researchQuestion, check.researchQuestion);
  assert.match(renderContrast(card), /Esperar a la edición/);
  record(card, 'contrast', { ...check, outcome: 'inconclusive', researchQuestion: '' });
  assert.equal(card.researchQuestion, '');
  assert.equal(card.contrastTests[0].researchQuestion, check.researchQuestion);
  assert.match(renderContrastHistory(card), /Prueba inconclusa/);
  const { contrastTests, researchQuestion, ...after } = card;
  assert.deepEqual(after, original);
  assert.equal(isCurrentApproval(card), true);
});

test('solo la pregunta explícita sale al investigar y un registro manual evita encargos y descartes automáticos', () => {
  const card = dossier();
  record(card, 'contrast', check);
  record(card, 'interview-notes', talk);
  const outbound = JSON.stringify(buildResearchRequest(card, [], []));
  assert.ok(outbound.includes(check.researchQuestion));
  assert.doesNotMatch(outbound, /privad[oa]/i);
  const candidate = { ...card, status: 'candidate', research: undefined, interviewReview: undefined };
  assert.equal(canAutoInvestigateSignal(candidate), false);
  assert.equal(ruleScreenable(candidate), false);
  assert.equal(isCurrentApproval(candidate), false);
});

test('descarta escrituras antiguas, entradas incompletas, enlaces inseguros y expedientes no editables', () => {
  const card = dossier();
  const before = contrastVersion(card);
  for (const sourceUrl of ['file:///tmp/x', 'javascript:1', 'https://user:secret@example.test', '/foo', 'https:bad']) {
    assert.throws(() => record(card, 'contrast', { ...check, sourceUrl }), /enlace/i);
  }
  for (const invalid of [{ note: ' ' }, { outcome: 'approved' }, { criterion: '' }, { researchQuestion: 'x'.repeat(501) }, { tool: 4 }])
    assert.throws(() => record(card, 'contrast', { ...check, ...invalid }));
  for (const change of [{ provenance: {} }, { status: 'researching' }, { status: 'dismissed' }, { resolved: true }])
    assert.throws(() => record({ ...card, ...change }, 'contrast', check));
  record(card, 'contrast', check);
  assert.throws(() => record(card, 'contrast', { ...check, version: before }), /cambió/);
  assert.equal(card.contrastTests.length, 1);
});

test('cada aprobación admite cinco conversaciones y conserva las correcciones y registros de aprobaciones anteriores', () => {
  const card = dossier();
  card.eligibility = opportunityEligibility(card, []);
  assert.equal(card.eligibility.canReviewInterviews, true);
  for (const invalid of [{ slot: 6 }, { slot: 0 }, { slot: 1.1 }, { profile: ' ' }, { note: '' }])
    assert.throws(() => record(card, 'interview-notes', { ...talk, ...invalid }));
  for (let slot = 1; slot <= 5; slot++) record(card, 'interview-notes', { ...talk, slot, response: slot === 1 ? 'accepted' : 'unknown', commitment: slot === 1 ? talk.commitment : '' });
  assert.match(renderContrast(card), /5\/5 conversaciones · 1 compromiso/);
  assert.throws(() => record(card, 'interview-notes', talk), /corregir/);
  record(card, 'interview-notes', { ...talk, replacesId: card.interviewNotes[0].id, commitment: '' });
  assert.match(renderContrast(card), /5\/5 conversaciones · 0 compromisos/);
  assert.match(renderContrastHistory(card), /Piloto privado/);
  assert.equal(card.interviewNotes.length, 6);
  card.interviewReview.stale = true;
  assert.throws(() => record(card, 'interview-notes', talk), /vigente/);
  assert.doesNotMatch(renderContrast(card), /Episodio privado/);
  card.interviewReview.stale = false;
  card.reviewHistory = [{ kind: 'interview_review' }];
  assert.match(renderContrast(card), /0\/5 conversaciones/);
  record(card, 'interview-notes', talk);
  assert.match(renderContrast(card), /1\/5 conversaciones/);
  card.signalEvidence.pop();
  assert.throws(() => record(card, 'interview-notes', { ...talk, slot: 2 }), /vigente/);
});

test('una pista no equivale a una cita y la vista escapa tanto el informe como las notas', () => {
  const card = dossier();
  const html = '"><script>alert(1)</script>';
  card.research.alternatives.push({ name: html, url: 'javascript:alert(1)' });
  card.research.searchResults = [{ title: html, url: 'https://example.test/report' }, { title: 'token', url: 'https://foo:password@example.test' }];
  record(card, 'contrast', { ...check, note: html, researchQuestion: html });
  const result = renderContrast(card, { primary: true });
  assert.match(result, /Pistas sin cita aceptada/);
  assert.match(result, /Sin verificar/);
  assert.match(result, /rel="noopener noreferrer"/);
  assert.match(result, /&lt;script&gt;/);
  assert.doesNotMatch(result + renderContrastHistory(card), /<script>|javascript:|password/);
  assert.equal(renderContrast({ ...card, summaryOnly: true }), '');
  assert.equal(renderContrast({ ...card, provenance: undefined }), '');
  assert.equal(renderContrast({ ...card, status: 'dismissed' }), '');
  assert.match(renderContrastHistory({ ...card, status: 'dismissed' }), /Criterio privado/);
});

test('relacionar es bidireccional y reversible, incluso en descartadas, sin sumar orígenes, costes ni decisiones', () => {
  const first = dossier();
  const second = { ...dossier(), id: 'target', title: 'Segundo <b>caso</b>', status: 'dismissed', signalEvidence: [] };
  const cases = [first, second];
  const before = structuredClone(cases);
  const add = (targetId: string) => setRelated(cases, first.id, { targetId, linked: true });
  assert.throws(() => add('missing'));
  assert.throws(() => add(first.id));
  assert.throws(() => setRelated([...cases, { id: 'mock' }], first.id, { targetId: 'mock', linked: true }));
  assert.deepEqual(cases, before);
  add(second.id);
  add(second.id);
  assert.deepEqual(first.relatedIds, ['target']);
  assert.deepEqual(second.relatedIds, [first.id]);
  const html = renderContrast(first, { cards: cases });
  assert.match(html, /href="#opportunities\/case\/target\/signal"/);
  assert.match(html, /Segundo &lt;b&gt;caso&lt;\/b&gt;/);
  assert.match(renderContrast(second, { cards: cases }), /Quitar relación/);
  setRelated(cases, second.id, { targetId: first.id, linked: false });
  assert.deepEqual(cases, before);
});

test('solo una valoración humana puede contradecir un descarte, sin reabrir ni descontar señales', () => {
  const card = { ...dossier(), status: 'dismissed', dismissalReason: 'Se resolvía con una hoja', dismissedAt: 27,
    signalsUpdatedAt: 41, newSignalsSinceDismissal: 2 };
  const initial = structuredClone(card);
  const action = 'dismissal-comparison';
  const input = { outcome: 'contradicts', note: 'La hoja dejó de funcionar en móvil', referenceId: 's1' };
  assert.match(renderContrast(card), /Comparar con el descarte/);
  assert.doesNotMatch(renderContrast(card), /Tu valoración/);
  for (const change of [{ status: 'candidate' }, { newSignalsSinceDismissal: 0 }, { provenance: {} }])
    assert.throws(() => record({ ...card, ...change }, action, input));
  for (const invalid of [{ note: '' }, { referenceId: 'fake' }, { outcome: 'confirmed' }, { outcome: '' }])
    assert.throws(() => record(card, action, { ...input, ...invalid }));
  const version = contrastVersion(card);
  record(card, action, { ...input, dismissedAt: 500, status: 'observing', newSignalsSinceDismissal: 0 });
  assert.throws(() => record(card, action, { ...input, version }), /cambió/);
  const { dismissalComparison, dismissalComparisons, ...withoutComparison } = card;
  assert.deepEqual(withoutComparison, initial);
  assert.equal(dismissalComparison.dismissedAt, 27);
  assert.equal(dismissalComparison.newSignalsSinceDismissal, 2);
  assert.equal(dismissalComparison.reference.quote, card.signalEvidence[0].quote);
  assert.equal(dismissalComparison.reason, initial.dismissalReason);
  assert.match(renderContrast(card), /Tu valoración · Contradice el motivo/);
  const summary = () => projectWorld({ opportunities: [card], agents: [] } as any, 'opportunities').opportunities[0];
  assert.equal(summary().comparison, 'contradicts');
  assert.doesNotMatch(JSON.stringify(summary()), /hoja dejó de funcionar/);
  assert.doesNotMatch(renderContrast({ ...card, dismissalReason: 'Un motivo posterior' }), /Tu valoración/);
  assert.match(renderContrast({ ...card, signalEvidence: [...card.signalEvidence].reverse() }), /Tu valoración/);
  card.newSignalsSinceDismissal++;
  card.signalsUpdatedAt++;
  assert.equal(summary().comparison, null);
  assert.doesNotMatch(renderContrast(card), /Tu valoración/);
  record(card, action, { outcome: 'inconclusive', note: 'Falta saber la versión.' });
  record(card, action, { outcome: 'confirms', note: 'Solo pasa en versiones antiguas.' });
  assert.equal(card.dismissalComparisons.length, 3);
  assert.match(renderContrast(card), /Tu valoración · Lo confirma/);
  card.status = 'observing';
  const history = renderContrastHistory(card);
  assert.match(history, /Contradice el motivo/);
  assert.match(history, /No concluyente/);
  assert.match(history, /Lo confirma/);
  assert.match(history, /La hoja dejó de funcionar/);
  assert.doesNotMatch(renderContrast(card), /Comparar con el descarte/);
});

test('los cuatro endpoints persisten sin red ni gasto y rechazan una segunda prueba con la misma versión', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'assay-contrast-'));
  const options = { dataDir, tickEnabled: false, fetchImpl: async () => { throw new Error('red inesperada'); } };
  let app = await createApplication(options);
  t.after(async () => { await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  const card = dossier();
  await app.engine.mutate(world => { world.opportunities.push(card, { ...dossier(), id: 'target' }); });
  const current = () => app.engine.getState().opportunities.find(item => item.id === card.id)!;
  const post = async (action: string, data: any) => {
    const input = Object.assign(Readable.from([Buffer.from(JSON.stringify(data))]), {
      socket: { localPort: 4317 }, headers: { host: '127.0.0.1:4317', 'content-type': 'application/json' },
      method: 'POST', url: '/api/opportunities/' + card.id + '/' + action,
    });
    let status = 0;
    await app.handler(input, { writeHead(code: number) { status = code; }, end() {} });
    return status;
  };
  const renderedVersion = () => {
    const version = renderContrast(current()).match(/data-version="([^"]+)"/)?.[1]?.replaceAll('&quot;', '"');
    assert.equal(version, contrastVersion(current()));
    return version;
  };
  const summary = () => projectWorld(app.engine.getState(), 'opportunities').opportunities[0];
  const initial = summary().detailRevision;
  const data = { ...check, version: renderedVersion() };
  const results = await Promise.all([post('contrast', data), post('contrast', data)]);
  assert.deepEqual(results.sort(), [200, 400]);
  assert.notEqual(summary().detailRevision, initial);
  assert.equal(await post('interview-notes', { ...talk, version: renderedVersion() }), 200);
  assert.equal(await post('related', { targetId: 'missing', linked: true }), 400);
  assert.equal(await post('related', { targetId: 'target', linked: true }), 200);
  assert.doesNotMatch(JSON.stringify(summary()), /privad[oa]/i);
  await app.engine.mutate(world => {
    Object.assign(world.opportunities.find(item => item.id === card.id)!, { status: 'dismissed', dismissedAt: 51,
      newSignalsSinceDismissal: 1, signalsUpdatedAt: 60, dismissalReason: 'Había alternativa' });
  });
  const before = summary().detailRevision;
  assert.equal(await post('dismissal-comparison', { outcome: 'contradicts', note: 'Han retirado el soporte', version: renderedVersion() }), 200);
  assert.notEqual(before, summary().detailRevision);
  assert.equal(app.ledger.subjectCost(card.id).knownUsd, 0);
  await app.close();
  app = await createApplication(options);
  assert.equal(current().contrastTests?.length, 1);
  assert.equal(current().interviewNotes?.[0].commitment, talk.commitment);
  assert.equal(current().dismissalComparison?.outcome, 'contradicts');
  assert.equal(current().status, 'dismissed');
  assert.equal(current().newSignalsSinceDismissal, 1);
  assert.deepEqual(current().relatedIds, ['target']);
  assert.deepEqual(app.engine.getState().opportunities.find(item => item.id === 'target')?.relatedIds, [card.id]);
  assert.equal(await post('related', { targetId: 'target', linked: false }), 200);
  assert.equal(current().relatedIds, undefined);
});

test('una contradicción del mismo criterio bloquea nuevas etapas hasta una revisión explícita', () => {
  const card = dossier();
  card.idea = { name:'Menú' };
  card.ideaResearchRevision = 'v1';
  record(card, 'contrast', { ...check, outcome: 'covered', criterion: 'Otro criterio' });
  assert.equal(isCurrentApproval(card), true);
  record(card, 'contrast', { ...check, outcome: 'covered', criterion: card.research.decisiveEvidence.criterion.toUpperCase() + '.' });
  const testId = card.contrastTests.at(-1).id;
  record(card, 'contrast', { ...check, outcome: 'inconclusive' });
  assert.equal(isCurrentApproval(card), false);
  assert.equal(nextStep(card), 'Revisar contradicción');
  const panel = projectWorld({ opportunities: [card], agents: [] } as any, 'opportunities');
  assert.equal(nextStep(panel.opportunities[0]), nextStep(card));
  const e = opportunityEligibility(card, []);
  assert.ok(!e.canReviewInterviews && !e.canIdea && !e.canLab && !e.canPrototype && e.canInvestigate);
  assert.match(renderContrast(card), /Justificar el criterio/);
  assert.throws(() => record(card, 'contrast-review', { testId, note: ' ' }));
  assert.throws(() => record(card, 'contrast-review', { testId: 'stale', note: 'No' }));
  record(card, 'contrast-review', { testId, note: 'La función del plan de empresa no está en el familiar' });
  assert.equal(isCurrentApproval(card), true);
  assert.match(renderContrastHistory(card), /plan de empresa/);
  assert.equal(card.contrastTests.length, 3);
  assert.ok(opportunityEligibility(card, []).canIdea);
  record(card, 'contrast', { ...check, outcome: 'covered', sameTask: 'yes' });
  assert.equal(isCurrentApproval(card), false);
  assert.ok(opportunityEligibility({ ...card, researchRevision: 'v2' }, []).canIdea);
});

test('una cita degradada conserva su contradicción en listado y detalle, y resolverla no valida la cita', () => {
  const card = dossier();
  record(card, 'contrast', { ...check, outcome: 'covered', sameTask: 'yes' });
  const [dispute] = card.contrastTests;
  card.research.decisiveEvidence.quote = 'Permite configurar el color de la aplicación.';
  const detail = { ...card, research: visibleReport(card), approved: isCurrentApproval(card) };
  assert.equal(card.research.assessment, 'supported');
  assert.equal(detail.research.assessment, 'provisional');
  assert.equal(detail.research.priorVerdict, true);
  assert.equal(conflictingTest(detail), dispute);
  assert.equal(nextStep(detail), 'Revisar contradicción');
  for (const view of ['opportunities', 'signals'] as const) {
    const summary = projectWorld({ opportunities: [card], agents: [] } as any, view).opportunities[0];
    assert.equal(nextStep(summary), nextStep(detail));
    assert.doesNotMatch(JSON.stringify(summary), /privad[oa]/i);
  }
  const html = renderContrast(detail);
  assert.match(html, /Justificar el criterio/);
  assert.match(html, /La cita sigue pendiente de verificación/);
  assert.match(html, /data-criterion=""[^>]+data-review-criterion="Generar un menú semanal usando la despensa"/);
  assert.equal(conflictingTest({ ...detail, research: { ...detail.research, priorVerdict: undefined } }), undefined);
  assert.equal(conflictingTest({ ...detail, reviewRequired: true }), undefined);
  assert.equal(conflictingTest({ ...detail, researchRevision: 'v2' }), undefined);
  record(card, 'contrast-review', { testId: dispute.id, note: 'Se probó una edición diferente' });
  assert.equal(conflictingTest(card), undefined);
  assert.match(renderContrastHistory(card), /Se probó una edición diferente/);
  assert.equal(card.contrastTests[0], dispute);
  assert.equal(isCurrentApproval(card), false);
  const resolvedDetail = { ...card, research: visibleReport(card), approved: isCurrentApproval(card) };
  assert.equal(nextStep(resolvedDetail), 'Revalidar');
  for (const view of ['opportunities', 'signals'] as const) {
    const summary = projectWorld({ opportunities: [card], agents: [] } as any, view).opportunities[0];
    assert.equal(nextStep(summary), nextStep(resolvedDetail));
  }
  const eligible = opportunityEligibility(card, []);
  assert.ok(!eligible.canReviewInterviews && !eligible.canIdea && !eligible.canLab && !eligible.canPrototype);
  assert.match(eligible.ideaBlockedReason ?? '', /cita/);
  record(card, 'contrast', { ...check, outcome: 'covered', sameTask: 'yes' });
  assert.equal(card.contrastTests.at(-1).sameTask, undefined);
  assert.equal(conflictingTest(card), undefined);
});

test('las hipótesis abiertas protegen el trabajo manual sin exponer borradores ni decidir la oportunidad', () => {
  const hypothesis = { id: 'id-privado', task: 'Tarea privada', question: 'Pregunta privada', solution: 'Borrador privado',
    test: 'Prueba privada', evidenceIds: ['s2'], archived: false };
  const card = { ...dossier(), research: undefined, interviewReview: undefined, status: 'candidate',
    hypotheses: [hypothesis, { ...hypothesis, archived: true }] };
  const summary = () => projectWorld({ opportunities: [card], agents: [] } as any, 'opportunities').opportunities[0];
  assert.equal(screenableSignalCard(card), false);
  assert.equal(ruleScreenable(card), false);
  assert.equal(canAutoInvestigateSignal(card), false);
  assert.equal(opportunityEligibility(card, []).canIdea, false);
  assert.equal(isCurrentApproval(card), false);
  assert.equal(summary().hypothesisCount, 1);
  assert.doesNotMatch(JSON.stringify(summary()), /privad[oa]|"s2"/i);
  assert.deepEqual(searchOpportunities([card], 'privada'), []);
  assert.doesNotMatch(JSON.stringify(buildResearchRequest(card, [], [])), /privad[oa]/i);
  hypothesis.archived = true;
  assert.ok(!('hypothesisCount' in summary()));
  assert.equal(screenableSignalCard(card), true);
  assert.equal(ruleScreenable(card), true);
  assert.equal(canAutoInvestigateSignal(card), true);
});

test('el criterio, la aprobación y las entrevistas de la tarea solo usan sus propios testimonios', () => {
  const card = dossier();
  const task = card.research.decisiveEvidence.criterion;
  const ids = ['s1', 's2', 's3'];
  card.title = card.problem = 'Intercambiar turnos en Android';
  assert.equal(supportsResearchVerdict(card, 'gap'), false);
  card.research.focus = { hypothesisId: 'id-privado', task, evidenceIds: ids, evidenceHash: evidenceHash(card.signalEvidence) };
  assert.equal(supportsResearchVerdict(card, 'gap'), true);
  card.signalEvidence.push({ ...card.signalEvidence[0], id: 's4', originKey: 'person-4', quote: 'Mi turno ha cambiado.' });
  assert.equal(linkedEvidenceOrigins(card), 4);
  assert.equal(opportunityEligibility(card, []).verifiedEvidenceOrigins, 3);
  assert.deepEqual(interviewEvidenceIds(card), ids);
  assert.equal(taskEvidenceSelection(card, ['s1', 's2', 's4']), null);
  assert.deepEqual(taskEvidenceSelection(card, ['s2', 's3', 's1']), ids);
  assert.equal(isCurrentApproval(card), false);
  card.interviewReview.taskEvidenceIds = ids;
  assert.equal(isCurrentApproval(card), true);
  record(card, 'interview-notes', talk);
  assert.deepEqual(card.interviewNotes[0].evidenceIds, ids);
  assert.match(renderContrast({ ...card, approved: true }), /1\/5 conversaciones/);
  card.signalEvidence[3].quote = 'Una actualización de otra tarea';
  assert.equal(isCurrentApproval(card), true);
  card.signalEvidence[1].quote = 'Una corrección importante de la cita';
  assert.equal(isCurrentApproval(card), false);
  assert.equal(taskEvidenceSelection(card, ids), null);
  assert.equal(supportsResearchVerdict(card, 'gap'), false);
  assert.equal(visibleReport(card)?.assessment, 'provisional');
  assert.throws(() => record(card, 'interview-notes', { ...talk, slot: 2 }), /vigente/);
  card.research.focus = { ...card.research.focus, evidenceIds: ids.slice(0, 2), evidenceHash: evidenceHash(card.signalEvidence.slice(0, 2)) };
  delete card.interviewReview;
  const eligibility = opportunityEligibility(card, []);
  assert.ok(eligibility.canIdea && !eligibility.canReviewInterviews);
  assert.equal(eligibility.verifiedEvidenceOrigins, 2);
  const summary = projectWorld({ opportunities: [card], agents: [] } as any, 'opportunities').opportunities[0];
  assert.equal(nextStep({ ...card, eligibility }), 'Acotar');
  assert.equal(nextStep(summary), 'Acotar');
  assert.doesNotMatch(JSON.stringify(summary), /id-privado|Generar un menú|evidenceHash/);
});

test('la quinta conversación exige decidir, una corrección reabre el balance sin inferir compromisos del texto', () => {
  const card = dossier();
  card.approved = true;
  assert.throws(() => record(card, 'interview-decision', { outcome: 'continue', note: 'Faltan cinco' }));
  assert.throws(() => record(card, 'interview-notes', { ...talk, response: 'accepted', commitment: ' ' }));
  assert.throws(() => record(card, 'interview-notes', { ...talk, response: 'yes' }));
  for (const [i,response] of ['accepted','declined','pending','unknown',undefined].entries()) {
    record(card, 'interview-notes', { ...talk, slot: i+1, response, commitment: i ? 'Rechazó el piloto' : 'Vuelve el martes' });
  }
  assert.deepEqual(interviewRound(card).summary,{completed:5,accepted:1,declined:1,pending:1});
  assert.equal(nextStep(card), 'Decidir tras entrevistas');
  assert.equal(opportunityEligibility(card, []).canIdea, false);
  assert.equal(isCurrentApproval(card), true);
  for (const [outcome,next] of [['stop','Revisar cierre'],['reframe','Reformular'],['continue','Probar propuesta']]) {
    record(card, 'interview-decision', {outcome, note:'Motivo local privado'});
    assert.equal(nextStep(card),next);
    assert.equal(opportunityEligibility(card, []).canIdea,outcome==='continue');
  }
  record(card, 'interview-notes', {...talk, response:'declined', replacesId:card.interviewNotes[0].id});
  assert.equal(nextStep(card),'Decidir tras entrevistas');
  assert.equal(interviewRound(card).summary.accepted,0);
  assert.equal(card.interviewDecisions.length,3);
  assert.doesNotMatch(JSON.stringify(buildResearchRequest(card, [], [])), /Motivo local privado/);
});
