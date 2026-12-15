import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Readable } from 'node:stream';
import { changeHypothesis, stageTask, storeTaskReport, taskDetails, taskResearch } from '../src/hypotheses.ts';
import { searchOpportunities } from '../src/panel-state.ts';
import { stageMaterial } from '../src/idea.ts';
import { opportunityEligibility } from '../src/opportunities.ts';
import { buildResearchRequest } from '../src/research.ts';
import { createApplication } from '../src/server.ts';
import type { Opportunity } from '../src/simulation/types.ts';
import { compareRoutes } from './stage-fixtures.ts';

const ids = ['s1', 's2', 's3'];
const task = 'Intercambiar turnos desde el móvil';
const draft = { action: 'save', task, evidenceIds: ids, question: '¿Se puede intercambiar el turno del domingo?',
  alternative: 'Herramienta privada', limitation: 'Límite privado', solution: 'Borrador privado', test: 'Ensayo privado' };
const url = 'https://tools.example.test/documentacion';
const quote = 'No se pueden intercambiar turnos desde el móvil.';
const report = { summary: 'Queda pendiente el intercambio en móvil.', nextTest: 'Probar con la encargada.', researchedAt: 50,
  recommendation: 'explore', assessment: 'supported', addressable: true, sources: [{ title: 'Turnos', url }],
  alternatives: [{ name: 'Turnos', url, sourceVerified: true }], decisiveEvidence: { kind: 'gap', url, quote, criterion: task } };

function fixture(): Opportunity {
  return {
    id: 'group', title: 'Calcular nóminas', problem: 'Calcular nóminas y coordinar al equipo', status: 'observing',
    agentIds: [], evidenceIds: [], createdAt: 1, updatedAt: 1, synthetic: false, confidenceLabel: 'Señal real',
    limitations: ['Límite privado'], provenance: { realSignal: true, execution: false, intervention: false, initial: false },
    research: { summary: 'Informe del grupo', addressable: false, recommendation: 'insufficient_evidence' },
    researchQuestion: 'Pregunta del grupo', researchRevision: 'general',
    signalEvidence: [...ids, 'other'].map(id => ({
      id, source: 'app_store', originKey: 'person-' + id, url: 'https://opinions.example.test/' + id,
      quote: id === 'other' ? 'El cálculo de nóminas falla después de actualizar.' : 'No puedo cambiar mi turno desde el móvil. ' + id,
      verification: 'verbatim', currentTool: 'Turnos', problem: 'Cuadrante', failureMode: 'Cambios',
    })),
  };
}

function prepared() {
  const card = fixture();
  changeHypothesis(card, draft, 10, 2);
  const hypothesisId = card.hypotheses![0].id;
  const { focus } = taskResearch(card, hypothesisId);
  storeTaskReport(card, focus, structuredClone(report), 'focused', 50);
  return { card, hypothesisId, focus, activate: () => changeHypothesis(card, { action: 'activate', hypothesisId }, 55, 3) };
}

test('el borrador valida la tarea y las citas propias, permite editar y archivar, e ignora veredictos del formulario', () => {
  const card = fixture();
  const original = structuredClone(card);
  for (const invalid of [{ task: ' ' }, { task: 'x'.repeat(161) }, { test: 'x'.repeat(501) }, { solution: 1 },
    { evidenceIds: [] }, { evidenceIds: ['s1', 's1'] }, { evidenceIds: ['ajena'] }, { hypothesisId: 'ajena' }]) {
    assert.throws(() => changeHypothesis(card, { ...draft, ...invalid }, 10, 2));
  }
  for (const invalid of [{ status: 'dismissed' }, { resolved: true }, { provenance: undefined }]) {
    assert.throws(() => changeHypothesis({ ...card, ...invalid } as Opportunity, draft, 10, 2));
  }
  assert.deepEqual(card, original);
  changeHypothesis(card, { ...draft, report, id: 'ajena', archived: true }, 10, 2);
  const item = card.hypotheses![0];
  const hypothesisId = item.id;
  assert.notEqual(hypothesisId, 'ajena');
  assert.equal(item.archived, false);
  assert.equal(item.alternative, draft.alternative);
  assert.equal(item.limitation, draft.limitation);
  assert.deepEqual(searchOpportunities([card], 'intercambiar turnos'), []);
  assert.deepEqual(searchOpportunities([card], 'herramienta privada'), []);
  assert.equal(item.report, undefined);
  assert.equal(taskDetails(card).hypotheses?.[0].canActivate, false);
  changeHypothesis(card, { ...draft, hypothesisId, evidenceIds: ['s2'] }, 20, 3);
  assert.equal(card.hypotheses!.length, 1);
  assert.equal(card.hypotheses![0].createdAt, 10);
  assert.equal(taskDetails(card).hypotheses?.[0].originCount, 1);
  changeHypothesis(card, { action: 'archive', hypothesisId }, 30, 4);
  assert.throws(() => taskResearch(card, hypothesisId), /Restaura/);
  changeHypothesis(card, { action: 'restore', hypothesisId }, 40, 5);
  assert.deepEqual(taskResearch(card, hypothesisId).focus.evidenceIds, ['s2']);
  const { updatedAt, hypotheses, ...unchanged } = card;
  assert.deepEqual({ ...unchanged, updatedAt: original.updatedAt }, original);
});

test('la activación rechaza una tarea sin respaldo, restringida, en disputa o anterior a la reapertura', () => {
  for (const invalid of [{ assessment: 'provisional' }, { recommendation: 'resolved' }, { addressable: false },
    { decisiveEvidence: undefined }, { sources: [] }, { decisiveEvidence: { ...report.decisiveEvidence,
      quote: 'No se pueden calcular nóminas.', criterion: 'Calcular nóminas' } }]) {
    const { card, activate } = prepared();
    Object.assign(card.hypotheses![0].report!, invalid);
    assert.equal(taskDetails(card).hypotheses?.[0].canActivate, false);
    assert.throws(activate);
    assert.equal(card.researchRevision, 'general');
  }
  const { card, activate } = prepared();
  card.solver = 'owner_only';
  assert.throws(activate, /proveedor/);
  card.solver = 'third_party';
  card.reopenedAt = 51;
  assert.throws(activate, /reapertura/);
  card.reopenedAt = 49;
  card.research = { ...report };
  card.contrastTests = [{ id: 'test', tool: 'Turnos', criterion: task, outcome: 'covered', note: 'Funcionó',
    sourceUrl: '', researchQuestion: '', context: '', evidenceIds: ids, createdAt: 53, researchRevision: 'general' }];
  assert.throws(activate, /contradicción/);
  delete card.contrastTests;
  card.interviewReview = { ready: true, note: 'Ronda', reviewedAt: 39, researchRevision: 'general', evidenceIds: ids };
  card.interviewNotes = [1, 2, 3, 4, 5].map(slot => ({
    id: 'n' + slot, slot, createdAt: 40 + slot, reviewedAt: 39, reviewNumber: 0, researchRevision: 'general',
    evidenceIds: ids, note: 'Episodio', profile: 'Encargada', commitment: '',
  }));
  assert.throws(activate, /entrevistas/);
  card.interviewDecisions = [{ id: 'd', createdAt: 48, researchRevision: 'general', evidenceIds: ids, outcome: 'stop',
    noteIds: card.interviewNotes.map(note => note.id), note: 'Parar' }];
  assert.throws(activate, /entrevistas/);
  card.interviewDecisions[0].outcome = 'reframe';
  assert.equal(taskDetails(card).hypotheses?.[0].canActivate, true);
  card.interviewDecisions[0].outcome = 'continue';
  assert.equal(taskDetails(card).hypotheses?.[0].canActivate, true);
  card.signalEvidence![1].quote = 'Se corrigió la reseña.';
  assert.equal(taskDetails(card).hypotheses?.[0].stale, true);
  assert.throws(activate, /citas/);
  assert.equal(taskResearch(card, card.hypotheses![0].id).research, undefined);
  card.signalEvidence!.shift();
  assert.throws(() => taskResearch(card, card.hypotheses![0].id), /Faltan citas/);
});

test('al elegir y repetir un informe se conservan versiones, decisiones y etapas, sin revalidarlas', () => {
  const { card, activate, focus, hypothesisId } = prepared();
  const old = structuredClone(card.research);
  card.idea = { name: 'Idea anterior' };
  card.lab = { summary: 'Ensayo anterior' };
  card.prototype = { status: 'ready' };
  card.interviewReview = { ready: true, note: 'Anotación privada', reviewedAt: 30, researchRevision: 'general', evidenceIds: ids };
  assert.throws(() => changeHypothesis(card, { ...draft, hypothesisId }, 51, 3));
  assert.equal(opportunityEligibility(card, []).canIdea, false);
  activate();
  assert.deepEqual((card.reviewHistory as any[])[0].researchSnapshot, old);
  assert.equal(card.researchRevision, 'focused');
  assert.equal(taskDetails(card).hypotheses?.[0].active, true);
  assert.ok(card.ideaStale && card.labStale && card.prototypeStale && card.interviewReview.stale);
  assert.deepEqual(card.idea, { name: 'Idea anterior' });
  assert.throws(() => changeHypothesis(card, { action: 'archive', hypothesisId }, 56, 4));
  const eligibility = opportunityEligibility(card, []);
  assert.ok(eligibility.canIdea && !eligibility.canLab && !eligibility.canPrototype);
  const material = stageMaterial(stageTask(card));
  assert.deepEqual(material.signalEvidence.map(item => item.id), ids);
  assert.deepEqual(material.taskEvidenceIds, ids);
  assert.doesNotMatch(JSON.stringify(material), /privad[oa]|nóminas|Informe del grupo|Idea anterior/i);
  storeTaskReport(card, focus, { ...report, summary: 'Nuevo dictamen' }, 'second', 60);
  assert.equal(card.hypotheses![0].history?.[0].reportRevision, 'focused');
  assert.equal(card.research?.summary, report.summary);
  assert.ok(card.reviewRequired && !opportunityEligibility(card, []).canIdea);
  assert.throws(() => changeHypothesis(card, { action: 'archive', hypothesisId }, 61, 5));
  changeHypothesis(card, { action: 'activate', hypothesisId }, 62, 5);
  assert.equal(card.research?.summary, 'Nuevo dictamen');
  assert.equal(card.researchRevision, 'second');
  assert.equal(opportunityEligibility(card, []).canIdea, true);
});

test('una tarea pierde el respaldo si se sustituye su selección o cambia el informe de origen', () => {
  const { card, activate, hypothesisId } = prepared();
  const item = card.hypotheses![0];
  item.evidenceIds = ['other'];
  assert.equal(taskDetails(card).hypotheses?.[0].stale, true);
  assert.throws(activate, /citas/);
  assert.equal(taskResearch(card, hypothesisId).research, undefined);
  item.evidenceIds = ids;
  delete item.report!.focus;
  assert.throws(activate, /citas/);
  assert.equal(taskResearch(card, hypothesisId).research, undefined);
});

test('la investigación general no arrastra pistas privadas de una tarea que ya se eligió', () => {
  const { card, activate } = prepared();
  activate();
  const request = buildResearchRequest(card, [], []);
  const material = JSON.parse(request.messages[0].content as string);
  assert.equal(material.previousResearch, undefined);
  assert.equal(material.realEvidence.length, 4);
  assert.doesNotMatch(JSON.stringify(request), /Borrador privado|Ensayo privado|Herramienta privada/);
});

const idea = { ...compareRoutes, oneLiner: 'Cambio de turnos desde el móvil', targetUser: 'Encargada', situation: 'Cambio urgente',
  currentWorkaround: 'Hoja de cálculo', valueProposition: 'Un cambio confirmado en el momento',
  differentiation: [{ alternative: 'Turnos', weakness: 'Falla en móvil', angle: 'Confirmación directa' }],
  mvpScope: ['Pedir turno'], outOfScope: ['Nóminas'], whoPays: 'El local', pricingHypothesis: 'Pago mensual por comprobar',
  cheapestTest: 'Usar una hoja', interviewQuestions: ['¿Cómo cambiaste de turno?'], riskiestAssumptions: ['Adopción por el equipo'] };

async function setup(t: TestContext, overrides = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'assay-hypotheses-'));
  const estimates: any[] = [], requests: any[] = [];
  const client = {
    setModels() {},
    async quote(input: any) { estimates.push(input); return { maxUsd: 0.1, scope: 'first_request' }; },
    async complete(input: any) {
      requests.push(input);
      if (input.outputSchema) return { text: JSON.stringify(idea), usage: {}, costUsd: 0, sources: [] };
      return { text: JSON.stringify(report), sources: report.sources, usage: {}, costUsd: 0,
        citations: [{ title: 'Turnos', url, citedText: quote }] };
    },
  };
  const app = await createApplication({ dataDir, tickEnabled: false, openCli: { path: null }, clientFactory: () => client,
    fetchImpl: async () => { throw new Error('No se permiten solicitudes externas.'); }, ...overrides });
  t.after(async () => { await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  await app.engine.mutate(world => world.opportunities.push(fixture()));
  async function send(path: string, body?: object) {
    const input = Object.assign(Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []), {
      socket: { localPort: 4317 }, headers: { host: '127.0.0.1:4317', 'content-type': 'application/json' },
      method: body ? 'POST' : 'GET', url: path,
    });
    let status = 0, data: any;
    await app.handler(input, { writeHead(code: number) { status = code; }, end(text: string) { data = JSON.parse(text); } });
    return { status, data };
  }
  const base = '/api/opportunities/group';
  const read = async () => (await send(base)).data.card;
  const post = (action: string, body: object) => send(base + '/' + action + '?brief=1', body);
  const estimate = (id: string) => send(base + '/research/quote?hypothesisId=' + id);
  async function complete(action: string, body: object, status = 'completed') {
    const response = await post(action, body);
    assert.equal(response.status, 202, response.data.error);
    for (let i = 0; i < 100 && app.snapshot().system.activeJobs.length; i++) await new Promise(resolve => setImmediate(resolve));
    const op = app.operations.get(response.data.operationId);
    assert.equal(op?.status, status, op?.detail ?? undefined);
    return read();
  }
  async function configure() {
    const response = await send('/api/settings', { apiKey: 'sk-ant-synthetic-value-only', billingDay: 16, pilotEnabled: false });
    assert.equal(response.status, 200);
  }
  return { app, client, configure, send, read, post, estimate, estimates, requests, complete };
}

test('HTTP guarda sin IA, resuelve escrituras simultáneas y protege los borradores en las vistas compactas', async t => {
  const { app, read, send, post, requests, estimates } = await setup(t);
  const initial = await read();
  assert.equal((await post('hypotheses', draft)).status, 400);
  const responses = await Promise.all(['A', 'B'].map(suffix =>
    post('hypotheses', { ...draft, task: task + suffix, caseVersion: initial.caseVersion })));
  assert.deepEqual(responses.map(item => item.status).sort(), [200, 400]);
  assert.deepEqual(responses.find(item => item.status === 200)?.data, { saved: true });
  const saved = await read();
  assert.equal(saved.hypotheses.length, 1);
  assert.notEqual(saved.caseVersion, initial.caseVersion);
  assert.deepEqual(saved.research, initial.research);
  assert.equal(saved.researchQuestion, initial.researchQuestion);
  assert.equal(saved.eligibility.canIdea, false);
  assert.equal(saved.approved, false);
  assert.equal(saved.contrastTests, undefined);
  for (const view of ['opportunities', 'signals']) {
    const row = (await send('/api/state?view=' + view)).data.world.opportunities.find((item: any) => item.id === 'group');
    assert.equal(row.hypothesisCount, 1);
    assert.doesNotMatch(JSON.stringify(row), /privad[oa]|Intercambiar turnos|domingo/i);
    assert.ok(!JSON.stringify(row).includes(saved.hypotheses[0].id));
  }
  assert.doesNotMatch(JSON.stringify(buildResearchRequest(saved, [], [])), /Borrador privado|Ensayo privado|domingo/i);
  assert.equal(app.operations.history().length, 0);
  assert.deepEqual([requests.length, estimates.length], [0, 0]);
});

test('HTTP vincula la reserva a la tarea y su versión, y solo una elección explícita autoriza generar', async t => {
  const { configure, read, post, estimate, estimates, requests, complete } = await setup(t);
  await configure();
  const original = await read();
  assert.equal((await post('hypotheses', { ...draft, caseVersion: original.caseVersion })).status, 200);
  const before = await read();
  const id = before.hypotheses[0].id;
  const previous = await estimate(id);
  assert.equal(previous.status, 200, previous.data.error);
  assert.equal(previous.data.hypothesisId, id);
  assert.equal(previous.data.caseVersion, before.caseVersion);
  assert.ok(previous.data.quoteKey);
  const other = { ...draft, task: 'Otra tarea privada', evidenceIds: ['other'], question: 'Otra pregunta privada' };
  assert.equal((await post('hypotheses', { ...other, caseVersion: before.caseVersion })).status, 200);
  const reservation = (await estimate(id)).data;
  const current = await read();
  for (const invalid of [previous.data, { ...reservation, hypothesisId: current.hypotheses[1].id },
    { ...reservation, caseVersion: undefined }, { ...reservation, quoteKey: undefined },
    { ...reservation, maxUsd: undefined }, { ...reservation, maxUsd: reservation.maxUsd / 2 }]) {
    assert.equal((await post('research', invalid)).status, 400);
  }
  assert.equal((await post('idea', reservation)).status, 400);
  assert.equal((await read()).caseVersion, current.caseVersion);
  assert.equal(requests.length, 0);
  const researched = await complete('research', reservation);
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0], estimates.at(-1));
  assert.doesNotMatch(JSON.stringify(requests[0]), /privad[oa]|nóminas|del grupo/i);
  const input = JSON.parse(requests[0].messages[0].content);
  assert.equal(input.opportunity.title, task);
  assert.equal(input.researchQuestion, draft.question);
  assert.deepEqual(input.realEvidence.map((item: any) => item.id), ids);
  assert.equal(input.evidenceSummary.independentOrigins, 3);
  assert.equal(researched.hypotheses[0].report.assessment, 'supported');
  assert.equal(researched.hypotheses[0].canActivate, true);
  assert.equal(researched.hypotheses[1].report, undefined);
  assert.deepEqual(researched.research, original.research);
  assert.equal(researched.status, original.status);
  assert.equal(researched.eligibility.canIdea, false);
  assert.equal((await post('idea', { caseVersion: researched.caseVersion })).status, 400);
  assert.equal((await post('hypotheses', { action: 'activate', hypothesisId: id, caseVersion: current.caseVersion })).status, 400);
  assert.equal((await post('hypotheses', { action: 'activate', hypothesisId: id, caseVersion: researched.caseVersion })).status, 200);
  const active = await read();
  assert.ok(active.hypotheses[0].active && active.eligibility.canIdea && !active.eligibility.canPrototype);
  assert.equal(active.eligibility.verifiedEvidenceOrigins, 3);
  const review = { ready: true, note: 'Conversación privada', caseVersion: active.caseVersion };
  assert.equal((await post('interview-review', { ...review, taskEvidenceIds: ['s1', 's2', 'other'] })).status, 400);
  assert.equal((await post('interview-review', { ...review, taskEvidenceIds: ids })).status, 200);
  const ready = await read();
  assert.equal(ready.approved, true);
  assert.deepEqual(ready.interviewReview.evidenceIds, ids);
  const generated = await complete('idea', { caseVersion: ready.caseVersion });
  assert.equal(generated.ideaResearchRevision, active.researchRevision);
  assert.deepEqual(generated.idea.taskEvidenceIds, ids);
  assert.equal(generated.eligibility.canPrototype, false);
  const material = JSON.parse(requests[1].messages[0].content);
  assert.equal(material.opportunity.title, task);
  assert.deepEqual(material.signalEvidence.map((item: any) => item.id), ids);
  assert.doesNotMatch(JSON.stringify(material), /privad[oa]|nóminas|del grupo|domingo/i);
});

test('HTTP aísla los fallos de la investigación de una tarea y conserva su último informe hasta reintentar', async t => {
  const { app, client, configure, read, estimate, complete } = await setup(t);
  await configure();
  const { card, hypothesisId } = prepared();
  await app.engine.mutate(world => {
    Object.assign(world.opportunities.find(item => item.id === card.id)!, card, { researchError: 'Fallo previo del grupo' });
  });
  const before = await read();
  const provider = client.complete;
  client.complete = async () => { throw new Error('Fallo aislado de la tarea'); };
  const failed = await complete('research', (await estimate(hypothesisId)).data, 'failed');
  assert.ok(failed.hypotheses[0].researchError);
  assert.equal(failed.researchError, before.researchError);
  assert.equal(failed.status, before.status);
  assert.deepEqual(failed.research, before.research);
  assert.deepEqual(failed.hypotheses[0].report, before.hypotheses[0].report);
  assert.equal(failed.hypotheses[0].history, undefined);
  client.complete = provider;
  const recovered = await complete('research', (await estimate(hypothesisId)).data);
  assert.ok(!recovered.hypotheses[0].researchError);
  assert.equal(recovered.researchError, before.researchError);
  assert.equal(recovered.hypotheses[0].history[0].reportRevision, 'focused');
  assert.deepEqual(recovered.research, before.research);
});

for (const name of ['ollama','openai','gemini']) {
  test('HTTP · investigación mediante SearXNG y '+name+' sin llamar a Anthropic', async t => {
    const calls: string[] = [];
    let fake = false;
    const {app,read,post,send,estimate,complete} = await setup(t, {
      clientFactory: undefined, emptyBudget:true,
      providerEnv:{ ASSAY_PROVIDER:name, ASSAY_WEB_PROVIDER:'searxng', ASSAY_OLLAMA_MODEL:'fixture',
        OPENAI_API_KEY:'synthetic-open', GEMINI_API_KEY:'synthetic-google' },
      fetchImpl:async (target:string, init:RequestInit)=>{
        calls.push(target);
        assert.equal(init.redirect,'error');
        const body=String(init.body);
        if (target==='http://127.0.0.1:8080/search') {
          const form = new URLSearchParams(body);
          assert.equal(form.get('format'),'json');
          assert.ok(form.get('q')?.startsWith(task));
          assert.doesNotMatch(form.toString()+JSON.stringify(init.headers),/domingo|privad|synthetic-|opinions/);
          return Response.json({results:[{url,title:'Turnos',content:fake?'En nuestra plataforma publicamos novedades sobre horarios.':quote},
            {url:'https://trustmrr.com/foo',content:quote},{url:'http://127.0.0.1/',content:quote}]});
        }
        assert.equal(new URL(target).hostname, name==='ollama'?'127.0.0.1':name==='gemini'?'generativelanguage.googleapis.com':'api.openai.com');
        assert.match(body,/domingo/);
        assert.match(body,/webResults/);
        assert.doesNotMatch(body,/trustmrr|Herramienta privada|Borrador privado|Ensayo privado|Límite privado|nóminas/);
        const text=JSON.stringify(report);
        return Response.json(name==='ollama'?{done:true,message:{content:text}}:name==='openai'?
          {usage:{prompt_tokens:130,completion_tokens:10},choices:[{finish_reason:'stop',message:{content:text}}]}:
          {usageMetadata:{promptTokenCount:130,totalTokenCount:140},candidates:[{finishReason:'STOP',content:{parts:[{text}]}}]});
      },
    });
    if(name!=='ollama')assert.equal((await send('/api/settings',{monthlyLimitUsd:9,allocations:{life:0,research:9,margin:0},billingDay:1,pilotEnabled:false})).status,200);
    assert.equal(app.snapshot().connection.webProvider,'searxng');
    assert.equal(app.snapshot().connection.webReady,true);
    assert.equal((await post('hypotheses',{...draft,caseVersion:(await read()).caseVersion})).status,200);
    const id=(await read()).hypotheses[0].id;
    const estimation=await estimate(id);
    assert.equal(estimation.status,200,estimation.data.error);
    assert.equal(estimation.data.maxUsd===0,name==='ollama');
    assert.deepEqual(calls,[]);
    const updated=await complete('research',estimation.data);
    assert.equal(calls.length,3);
    const saved=updated.hypotheses[0].report;
    assert.equal(saved.decisiveEvidence?.quote,quote);
    assert.equal(saved.assessment,'supported');
    assert.equal(saved.citationDiagnostics.search.engine,'searxng');
    assert.equal(saved.sources.length,1);
    fake=true;
    const repeated=await complete('research',(await estimate(id)).data);
    assert.equal(repeated.hypotheses[0].report.assessment,'provisional');
    assert.equal(repeated.hypotheses[0].report.decisiveEvidence,undefined);
  });
}
