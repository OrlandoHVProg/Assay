import { quotePrefix } from './fixtures/quote-prefix.ts';
import { compareRoutes } from './stage-fixtures.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { createApplication } from '../src/server.ts';
import { contrastVersion } from '../src/contrast.ts';
import { canAutoInvestigate } from '../src/opportunities.ts';
import { ClaudeError, ClaudePreflightError } from '../src/claude.ts';
import { BudgetLedger } from '../src/budget.ts';

const signalFixture = (name: string) => readFileSync(new URL(`./fixtures/signals/${name}`, import.meta.url), 'utf8');
const NOW = Date.UTC(2026, 10, 13, 12);
const HOUR = 3_600_000;
const LIFE_MODEL = 'claude-haiku-5-5';
// The Reddit source also reads its credentials from the environment: no test may inherit the owner's own.
delete process.env.REDDIT_CLIENT_ID;
delete process.env.REDDIT_CLIENT_SECRET;
// Without credentials Reddit is searched through OpenCLI when it is installed, and this machine may have it: every
// test starts on one where it is not. The tests of that route hand the application a stand-in instead.
process.env.ASSAY_OPENCLI_PATH = '/nonexistent/assay-tests/opencli';
const REDDIT_MISSING = 'Instala OpenCLI con su extensión de Chrome, o guarda las credenciales de una aplicación de Reddit.';

type App = Awaited<ReturnType<typeof createApplication>>;
type Stage = 'extract' | 'cluster' | 'scout' | 'classify' | 'research' | 'idea' | 'lab' | 'observer' | 'life';
type MergeScript = (material: any, input: any, call: number) => unknown;
type Script = Partial<Record<Stage, (material: any, input: any, call: number) => unknown>>;
type FullScript = Script & { additionalCitations?: {title:string;url:string;citedText:string}[]; merge?: MergeScript; neighborhood?: MergeScript; similar?: MergeScript; coverage?: MergeScript };
type StageCosts = Partial<Record<Stage | 'merge' | 'neighborhood' | 'similar' | 'coverage', number>>;
/** What the check of the tools that exist answers when a test does not script it: there are some and they fall short, so the ficha stays open. */
const COVERAGE_GAP = { verdict: 'underserved', sure: true, tools: ['Alternativa de prueba'], gap: 'No deja intercambiar turnos sin llamar al jefe.', reason: 'Las citas dicen que coordinan los cambios a mano.' };
const testSource = (text: string) => `https://test.example/post/${createHash('sha256').update(text).digest('hex')}`;
const RESEARCH_URL = 'https://example.test/alternativa';
const RESEARCH_GAP = { kind: 'gap', url: RESEARCH_URL, quote: 'Sirve para el cuadrante, pero el personal no puede intercambiar turnos desde el móvil.',
  criterion: 'Intercambiar turnos sin intervención de una encargada.' };
const RESEARCH_COVERED = { kind: 'covered', url: RESEARCH_URL, quote: 'El personal puede intercambiar turnos y confirmar cambios desde su móvil.',
  criterion: 'El personal puede confirmar un intercambio sin llamar a la encargada.', alternative: 'Alternativa de prueba' };

const STAGES: [string, Stage][] = [
  ['Señales: extraer', 'extract'], ['Señales: agrupar', 'cluster'], ['Señales: explorar', 'scout'], ['Señales: clasificar', 'classify'],
  // A reclassification is the same call under another purpose; tests tell them apart by `input.purpose`.
  ['Señales: reclasificar', 'classify'],
  ['Investigar:', 'research'], ['Idea:', 'idea'], ['Laboratorio:', 'lab'], ['Observación de la comunidad', 'observer'], ['Decisión cotidiana', 'life'],
];

const ideaAnswer = (oneLiner = 'Un tablón de cambios de turno para bares de menos de diez personas.') => ({
  ...compareRoutes,
  oneLiner, targetUser: 'La encargada que arma el cuadrante semanal.', situation: 'Alguien pide un cambio a última hora.',
  currentWorkaround: 'Hoja impresa y un grupo de mensajes.', valueProposition: 'Cada cambio queda confirmado en un solo sitio.',
  differentiation: [{ alternative: 'Alternativa de prueba', weakness: 'No deja intercambiar turnos', angle: 'El intercambio es la función central' }],
  mvpScope: ['Pedir un cambio', 'Confirmarlo'], outOfScope: ['Nóminas', 'Control horario'],
  whoPays: 'La persona dueña del local', pricingHypothesis: 'Hipótesis: cuota mensual baja por local, por comprobar.',
  cheapestTest: 'Llevar el intercambio a mano durante dos semanas en tres bares.',
  interviewQuestions: ['¿Qué pasó la última vez que alguien cambió un turno?'], riskiestAssumptions: ['Que el personal mire el tablón'],
});

const labAnswer = (anchor: string, marker = 'Arma los turnos cada domingo por la noche.') => ({
  cast: [
    { role: 'Encargada del cuadrante', description: marker, anchoredOn: [anchor, 'cita-inventada'], stance: 'Interesada, con poco tiempo.' },
    { role: 'Camarero que pide el cambio', description: 'Avisa tarde y por mensaje.', anchoredOn: ['synthetic'], stance: 'Indiferente.' },
    { role: 'Encargado que no cambia nada', description: 'Lleva años con el papel en la cocina.', anchoredOn: ['synthetic'], stance: 'No adoptará nada.' },
    { role: 'Dueña del local', description: 'Paga las herramientas y mira el coste.', anchoredOn: ['synthetic'], stance: 'Escéptica.' },
  ],
  week: [
    { day: 'Lunes', moment: 'Mañana, encargada', whatHappens: 'Sube el cuadrante de la semana.', friction: 'Tiene que copiarlo de la hoja.' },
    { day: 'Miércoles', moment: 'Noche, camarero', whatHappens: 'Pide un cambio para el viernes.', friction: '' },
    { day: 'Viernes', moment: 'Tarde, encargada', whatHappens: 'El cambio no estaba confirmado.', friction: 'Vuelve al grupo de mensajes.' },
  ],
  objections: [{ role: 'Dueña del local', objection: 'Ya pago una app que no usamos.', severity: 'high' }],
  adoptionBlockers: ['El personal no instala aplicaciones del trabajo.'], edgeCases: ['Dos personas piden el mismo turno a la vez.'],
  interviewGuide: [{ role: 'Encargada del cuadrante', questions: ['¿Qué pasó la última vez que alguien cambió un turno?'] }],
  suggestedQueries: ['app turnos bar personal no la usa'], killCriteria: ['Ninguna de cinco encargadas recuerda un cambio perdido.'],
});

/** What the neighbourhood answers by default: the first three residents of the request, in their own words. */
const neighborhoodAnswer = (material: any, patch: Record<string, unknown> = {}) => ({
  fit: 'close', fitReason: 'Varios vecinos organizan su semana alrededor de turnos.',
  respondents: material.residents.slice(0, 3).map((resident: any) => ({
    residentId: resident.id, resemblance: `${resident.name} depende de que otros le confirmen un cambio.`,
    answer: 'RESPUESTA_DEL_BARRIO: lo apunto en una hoja y luego nadie la mira.', saysItAs: 'cómo cambio un turno sin llamar al jefe',
  })),
  suggestedQueries: ['cambiar turno sin llamar al jefe', 'cuadrante del bar en una hoja impresa', 'quién cubre el turno del domingo'],
  ...patch,
});
const NEIGHBORHOOD_RESERVE_USD = 0.5;

/** A stand-in model: answers each stage from the request it receives, unless the test scripts it. */
function brain(script: FullScript = {}, costs: StageCosts = {}) {
  const calls: Record<Stage, number> = { extract: 0, cluster: 0, scout: 0, classify: 0, research: 0, idea: 0, lab: 0, observer: 0, life: 0 };
  // The uniting step is counted apart: left alone it finds nothing to unite, so the other stages read as before.
  const merging = { calls: 0, requests: [] as { input: any; material: any }[] };
  // The question to the neighbourhood is counted apart too. Like the real client, it reserves in the ledger before
  // the call and settles or releases after it, so a test can read the budget while the question is in flight.
  const asking = { calls: 0, requests: [] as { input: any; material: any }[], ledger: null as any };
  // The comparison of a new ficha with the decided ones, counted apart: left alone it finds no match.
  const comparing = { calls: 0, requests: [] as { input: any; material: any }[] };
  // The check against the tools that exist, counted apart: left alone it finds a gap and the ficha stays open, for free.
  const checking = { calls: 0, requests: [] as { input: any; material: any }[] };
  const requests: { stage: Stage; input: any; material: any }[] = [];
  const client = { setModels() {}, async complete(input: any) {
    if (String(input.purpose).startsWith('Señales: ¿ya lo resuelven')) {
      checking.calls++;
      const material = JSON.parse(input.messages[0].content);
      checking.requests.push({ input, material });
      const answer = script.coverage ? await script.coverage(material, input, checking.calls) : undefined;
      return { text: JSON.stringify(answer ?? COVERAGE_GAP), costUsd: costs.coverage ?? 0, usage: {}, sources: [], citations: [] };
    }
    if (String(input.purpose).startsWith('Señales: comparar')) {
      comparing.calls++;
      const material = JSON.parse(input.messages[0].content);
      comparing.requests.push({ input, material });
      const answer = script.similar ? await script.similar(material, input, comparing.calls) : undefined;
      return { text: JSON.stringify(answer ?? { matchRef: '', sure: false, reason: 'Ninguna es el mismo problema.' }), costUsd: costs.similar ?? 0.002, usage: {}, sources: [], citations: [] };
    }
    if (String(input.purpose).startsWith('Señales: unir')) {
      merging.calls++;
      const material = JSON.parse(input.messages[0].content);
      merging.requests.push({ input, material });
      const answer = script.merge ? await script.merge(material, input, merging.calls) : undefined;
      return { text: JSON.stringify(answer ?? { groups: [] }), costUsd: costs.merge ?? 0.001, usage: {}, sources: [], citations: [] };
    }
    if (String(input.purpose).startsWith('Barrio:')) {
      asking.calls++;
      const material = JSON.parse(input.messages[0].content);
      asking.requests.push({ input, material });
      const reservation = `barrio-${asking.calls}`;
      asking.ledger?.reserve({ id: reservation, category: input.category, model: 'claude-sonnet-5-5', purpose: input.purpose, maxUsd: NEIGHBORHOOD_RESERVE_USD });
      try {
        const answer = script.neighborhood ? await script.neighborhood(material, input, asking.calls) : undefined;
        const costUsd = costs.neighborhood ?? 0.02;
        asking.ledger?.settle(reservation, { actualUsd: costUsd, usage: {} });
        return { text: JSON.stringify(answer ?? neighborhoodAnswer(material)), costUsd, usage: {}, sources: [], citations: [] };
      } catch (error) { asking.ledger?.release(reservation); throw error; }
    }
    const stage = STAGES.find(([prefix]) => String(input.purpose).startsWith(prefix))?.[1];
    if (!stage) throw new Error(`Etapa inesperada en el test: ${input.purpose}`);
    calls[stage]++;
    const material = JSON.parse(input.messages[0].content);
    requests.push({ stage, input, material });
    let output = script[stage] ? await script[stage]!(material, input, calls[stage]) : undefined;
    if (output === undefined) {
      if (stage === 'extract') output = { items: material.items.map((item: any) => ({
        itemId: item.itemId, relevant: true, kind: 'complaint', builderPromo: /Show HN|I built/.test(item.text),
        problem: 'La herramienta actual no resuelve el caso', who: 'quien escribe', currentTool: '', failureMode: 'no cubre el caso',
        workaround: '', frequency: 'unknown', intensity: 3, quote: quotePrefix(item.text, 90),
      })) };
      else if (stage === 'cluster') {
        const ids = material.signals.map((signal: any) => signal.signalId);
        output = material.clusters.length
          ? { assignments: ids.map((signalId: string) => ({ signalId, clusterId: 'c1' })), newClusters: [] }
          : { assignments: [], newClusters: [{ semanticKey: 'problema-comun', title: 'Intercambiar turnos sin llamar al jefe', problem: 'Varias personas describen que no pueden intercambiar turnos', signalIds: ids,
            nature: 'unmet_need', captive: false, natureReason: 'Coordinan los cambios a mano entre varias personas.' }] };
      } else if (stage === 'scout') output = [];
      else if (stage === 'classify') output = { classifications: material.clusters.map((entry: any) => ({ clusterId: entry.clusterId, nature: 'unmet_need', captive: false, natureReason: 'Clasificación de prueba.' })) };
      else if (stage === 'research') output = { summary: 'Hay alternativas y sus usuarios se quejan de ellas.',
        alternatives: [{ name: 'Alternativa de prueba', url: 'https://example.test/alternativa', fit: 'Cubre cuadrantes.', limitations: 'No deja intercambiar turnos.', complaints: 'Reseñas negativas por rigidez.' }],
        pain: { intensity: 'high', frequency: 'Cada semana', currentWorkaround: 'Hoja impresa', whoPays: 'La persona dueña del local' },
        saturation: 'contested', uncertainties: ['No se sabe si pagarían.'], counterEvidence: [], nextTest: 'Entrevistar a cinco encargadas.', recommendation: 'explore', decisiveEvidence: RESEARCH_GAP };
      else if (stage === 'idea') output = ideaAnswer();
      else if (stage === 'lab') output = labAnswer(material.signalEvidence[0]?.id ?? 'synthetic');
      else if (stage === 'life') output = { kind: 'wait', minutes: 15, payload: [] };
      else output = { candidates: [], counterEvidence: [] };
    }
    if (stage === 'scout') return { text: 'Resumen del modelo que no se usa como fuente.', costUsd: costs.scout ?? 0.01, usage: {}, sources: [], citations: output };
    const sources = stage === 'research' ? [{ title: 'Reseñas de la alternativa', url: RESEARCH_URL }] : [];
    const citations = stage === 'research' ? [RESEARCH_GAP.quote, RESEARCH_COVERED.quote].map(citedText => ({ ...sources[0], citedText })) : [];
    if (stage === 'research') citations.push(...(script.additionalCitations ?? []));
    return { text: JSON.stringify(output), costUsd: costs[stage] ?? 0.001, usage: {}, sources, citations };
  } };
  return { client, calls, requests, merging, asking, comparing, checking };
}

function fixtureFetch(options: { gate?: Promise<void> } = {}) {
  const urls: string[] = [];
  const fetchImpl = (async (input: any) => {
    const url = new URL(String(input));
    urls.push(url.href);
    await options.gate;
    if (url.hostname === 'hn.algolia.com') return new Response(signalFixture('hn-search.json'));
    if (url.pathname === '/search') return new Response(signalFixture('itunes-search.json'));
    if (url.pathname.endsWith('/page=1/id=100001/sortby=mostrecent/json')) return new Response(signalFixture('reviews-page1.json'));
    return new Response(signalFixture(url.pathname.endsWith('/xml') ? 'reviews-empty.xml' : 'reviews-empty.json'));
  }) as typeof fetch;
  return { fetchImpl, urls };
}

const offline = (async () => { throw new Error('este test no debe abrir red'); }) as unknown as typeof fetch;

/** The real request handler, a temporary database, an injected clock, a fake model and a fake fetch. */
async function fixture(t: any, options: { script?: FullScript; costs?: StageCosts; reserveCosts?: boolean; fetchImpl?: typeof fetch; tickEnabled?: boolean; openCli?: NonNullable<Parameters<typeof createApplication>[0]>['openCli'] } = {}) {
  const clock = { now: NOW };
  const model = brain(options.script, options.costs);
  const directory = await mkdtemp(join(tmpdir(), 'ideas-signals-'));
  let reservationNumber = 0;
  const app = await createApplication({ dataDir: directory, tickEnabled: options.tickEnabled ?? false, now: () => clock.now, clientFactory: ({ ledger }: any) => {
    model.asking.ledger = ledger;
    if (!options.reserveCosts) return model.client;
    return { ...model.client, async complete(input: any) {
      const stage = STAGES.find(([prefix]) => String(input.purpose).startsWith(prefix))?.[1]
        ?? (String(input.purpose).startsWith('Señales: unir') ? 'merge' : undefined);
      const maxUsd = stage ? options.costs?.[stage] ?? 0 : 0;
      if (!maxUsd) return model.client.complete(input);
      const id = `mock-call-${++reservationNumber}`;
      ledger.reserve({ id, maxUsd, category: input.category, model: input.model ?? LIFE_MODEL, purpose: input.purpose });
      try {
        const answer = await model.client.complete(input);
        ledger.settle(id, { actualUsd: answer.costUsd, usage: {} });
        return answer;
      } catch (error) { ledger.release(id); throw error; }
    } };
  }, fetchImpl: options.fetchImpl ?? offline,
    ...(options.openCli ? { openCli: options.openCli } : {}) });
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  const request = async (path: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) => {
    const incoming: any = new PassThrough();
    incoming.method = init.method || 'GET'; incoming.url = path;
    incoming.headers = { host: '127.0.0.1:4317', ...Object.fromEntries(Object.entries(init.headers || {}).map(([key, value]) => [key.toLowerCase(), value])) };
    incoming.socket = { localPort: 4317 };
    let accept: (value: any) => void;
    const complete = new Promise<any>(resolve => { accept = resolve; });
    const outgoing: any = {
      headersSent: false, status: 200, headers: {},
      writeHead(status: number, headers: Record<string, string>) { this.status = status; this.headers = headers; this.headersSent = true; },
      end(value?: string | Buffer) { accept({ status: this.status, text: value === undefined ? '' : value.toString() }); },
    };
    const running = app.handler(incoming, outgoing);
    incoming.end(init.body || '');
    const result = await complete; await running;
    return { status: result.status as number, body: JSON.parse(result.text) as any };
  };
  const get = (path: string, headers: Record<string, string> = {}) => request(path, { headers });
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    request(path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const configure = async (settings: Record<string, unknown> = {}) => {
    const result = await post('/api/settings', { apiKey: 'sk-ant-only-fake-test-key', billingCycleStart: '2026-11-01', billingCycleEnd: '2026-12-01', pilotEnabled: false, ...settings });
    assert.equal(result.status, 200, result.body.error);
  };
  /** Leaves a single niche so a run touches nothing else. */
  const onlyNiche = async (niche: Record<string, unknown> = {}) => {
    for (const seeded of (await get('/api/signals')).body.niches) assert.equal((await post(`/api/signals/niches/${seeded.id}/delete`, {})).status, 200);
    const created = await post('/api/signals/niches', { id: 'turnos', name: 'Turnos', language: 'es', country: 'es', ...niche });
    assert.equal(created.status, 200, created.body.error);
  };
  const paste = async (text: string, nicheId = 'turnos', url = testSource(text)) => {
    const result = await post('/api/signals/manual', { nicheId, text, url });
    assert.equal(result.status, 200, result.body.error);
    assert.equal(result.body.saved, true);
  };
  const run = async (body: Record<string, unknown> = { sources: [] }) => {
    const accepted = await post('/api/signals/run', body);
    assert.equal(accepted.status, 202, accepted.body.error);
    await finishJobs(app);
    return (await get('/api/signals')).body;
  };
  const cards = async () => (await get('/api/state')).body.world.opportunities as any[];
  const card = async (id: string) => (await cards()).find(item => item.id === id);
  return { app, clock, model, directory, request, get, post, configure, onlyNiche, paste, run, cards, card };
}

async function finishJobs(app: App) {
  for (let attempt = 0; attempt < 5000; attempt++) {
    if (app.snapshot().system.activeJobs.length === 0) return;
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.fail('El trabajo de prueba no terminó.');
}

const COMPLAINTS = [
  'Cada lunes rehago el cuadrante a mano porque la app no deja cambiar turnos entre compañeros.',
  'En mi bar seguimos con una hoja impresa: ninguna app permite intercambiar turnos sin llamar al jefe.',
  'Cambiar un turno con un compañero me obliga a escribir a tres personas y esperar a que alguien lo apunte.',
  'Llevo dos años pidiendo que se puedan permutar turnos desde el móvil y sigo usando WhatsApp.',
  'Si alguien enferma el domingo, nadie sabe quién cubre el turno hasta que el jefe mira el grupo.',
  'La aplicación del trabajo solo deja ver mi horario; para cambiarlo hay que ir en persona a la oficina.',
];

/** Three pasted complaints from three origins become one real-signal card. */
async function realCard(context: Awaited<ReturnType<typeof fixture>>) {
  await context.configure();
  await context.onlyNiche();
  for (const text of COMPLAINTS.slice(0, 3)) await context.paste(text);
  const view = await context.run();
  const id = view.clusters[0].opportunityId as string;
  assert.ok(id, 'la ejecución debe crear la ficha');
  return id;
}

test('GET /api/signals devuelve los nichos sembrados una sola vez, las fuentes, el umbral y la programación apagada', async t => {
  const { app, get, post, directory } = await fixture(t);
  const { status, body } = await get('/api/signals');
  assert.equal(status, 200);
  assert.equal(body.niches.length, 9);
  assert.ok(body.niches.some((niche: any) => niche.id === 'turnos-pequeno-negocio' && niche.enabled && niche.appStoreTerms.length > 0));
  assert.ok(body.niches.some((niche: any) => niche.language === 'en' && niche.hnQueries.length > 0));
  assert.deepEqual([body.clusters, body.unclustered, body.runs, body.running, body.pendingItems], [[], [], [], false, 0]);
  assert.deepEqual(body.thresholds, { minIndependentSignals: 3 });
  assert.equal(body.schedule, 'off');
  assert.deepEqual(Object.keys(body.sources).sort(), ['app_store', 'discourse', 'github_issues', 'hacker_news', 'manual', 'reddit', 'stack_exchange', 'web_scout']);
  // Stack Exchange is free to read and needs no credentials.
  assert.deepEqual(body.sources.stack_exchange, { available: true, reason: null });
  // Reddit is free to read, but needs the owner's own application: without it, it says what is missing.
  assert.deepEqual(body.sources.reddit, { available: false, reason: REDDIT_MISSING, via: null });
  assert.deepEqual([body.sources.app_store, body.sources.hacker_news, body.sources.manual], Array(3).fill({ available: true, reason: null }));
  // Nothing is configured: the paid parts say why they are not available.
  assert.equal(body.sources.web_scout.available, false);
  assert.match(body.sources.web_scout.reason, /clave de API|ciclo/);
  assert.equal(body.claude.available, false);
  assert.equal(body.maxAutoResearch, 3);
  // Uncapped counts for the funnel of the panel: nothing downloaded yet.
  assert.deepEqual(body.funnel, { items: 0, itemsPending: 0, itemsIrrelevant: 0, itemsError: 0, signals: 0, signalsUnclustered: 0, problems: 0, problemsOwnerOnly: 0 });
  // The world snapshot carries cards only, never the signal tables.
  const state = (await get('/api/state')).body;
  assert.deepEqual(Object.keys(state).sort(), ['budget', 'connection', 'system', 'world']);
  assert.equal(state.world.niches, undefined);

  // Seeding happens only into an empty table: a restart neither duplicates nor restores a deleted niche.
  assert.equal((await post('/api/signals/niches/turnos-pequeno-negocio/delete', {})).status, 200);
  await app.close();
  const restored = await createApplication({ dataDir: directory, tickEnabled: false, fetchImpl: offline, clientFactory: () => brain().client });
  try {
    const niches = restored.signals.listNiches();
    assert.equal(niches.length, 8);
    assert.ok(!niches.some(niche => niche.id === 'turnos-pequeno-negocio'));
  } finally { await restored.close(); }
});

test('alta, edición y borrado de nicho; las entradas inválidas se rechazan sin cambiar nada', async t => {
  const { get, post, model } = await fixture(t);
  const created = await post('/api/signals/niches', { name: 'Gimnasios de barrio', description: 'Socios y monitores de gimnasios pequeños.', language: 'es', country: 'ES',
    appStoreTerms: ['reserva clases gimnasio'], webQueries: ['quejas app reservas gimnasio'], createdAt: 5, opportunityId: 'inyectado' });
  assert.equal(created.status, 200, created.body.error);
  assert.equal(created.body.niche.id, 'gimnasios-de-barrio');
  assert.deepEqual([created.body.niche.country, created.body.niche.enabled, created.body.niche.createdAt], ['es', true, NOW]);
  assert.equal(created.body.niche.opportunityId, undefined);
  assert.equal(created.body.niches.length, 10);

  // Editing keeps what the request omits.
  const edited = await post('/api/signals/niches', { id: 'gimnasios-de-barrio', hnQueries: ['gym booking app'], enabled: false });
  assert.equal(edited.status, 200, edited.body.error);
  assert.deepEqual([edited.body.niche.name, edited.body.niche.appStoreTerms, edited.body.niche.hnQueries, edited.body.niche.enabled],
    ['Gimnasios de barrio', ['reserva clases gimnasio'], ['gym booking app'], false]);
  assert.equal(edited.body.niches.length, 10);

  const before = (await get('/api/signals')).body.niches;
  const invalid: Record<string, unknown>[] = [
    {}, { name: 'x', language: 'es', country: 'es' }, { name: 'Otro nicho', language: 'fr', country: 'es' },
    { name: 'Otro nicho', language: 'es', country: 'españa' }, { name: 'Otro nicho', language: 'es', country: 'es', appStoreIds: ['abc'] },
    { name: 'Otro nicho', language: 'es', country: 'es', webQueries: Array.from({ length: 9 }, (_, index) => `consulta número ${index}`) },
    { name: 'Otro nicho', language: 'es', country: 'es', webQueries: 'no es una lista' },
    { name: 'Otro nicho', language: 'es', country: 'es', hnQueries: [{ $ne: 1 }] },
    { name: 'Dos\nlíneas', language: 'es', country: 'es' }, { id: 'Mal_ID', name: 'Otro nicho', language: 'es', country: 'es' },
    { id: 'gimnasios-de-barrio', enabled: 'sí' }, { id: 'gimnasios-de-barrio', name: 'x'.repeat(81) },
    { id: "x'; DROP TABLE signal_niches; --", name: 'Otro nicho', language: 'es', country: 'es' },
  ];
  for (const body of invalid) {
    const result = await post('/api/signals/niches', body);
    assert.equal(result.status, 400, JSON.stringify(body));
    assert.equal(typeof result.body.error, 'string');
  }
  assert.deepEqual((await get('/api/signals')).body.niches, before);

  const deleted = await post('/api/signals/niches/gimnasios-de-barrio/delete', {});
  assert.equal(deleted.status, 200);
  assert.equal(deleted.body.deleted, 'gimnasios-de-barrio');
  assert.equal(deleted.body.niches.length, 9);
  assert.equal((await post('/api/signals/niches/gimnasios-de-barrio/delete', {})).status, 404);
  assert.equal((await post('/api/signals/niches/Mal_ID/delete', {})).status, 404);
  assert.equal((await post('/api/signals/inexistente', {})).status, 404);
  // Managing niches is free.
  assert.deepEqual(model.requests, []);
});

test('pegar una queja a mano la deja pendiente; duplicados y entradas inválidas no guardan nada', async t => {
  const { get, post, model } = await fixture(t);
  const text = 'La app de turnos del bar no me deja cambiar el sábado con un compañero y acabo llamando al encargado.';
  const saved = await post('/api/signals/manual', { nicheId: 'turnos-pequeno-negocio', text, url: 'https://foro.example.test/hilo/7' });
  assert.equal(saved.status, 200, saved.body.error);
  assert.deepEqual([saved.body.saved, saved.body.duplicate, saved.body.pendingItems], [true, false, 1]);
  assert.equal(typeof saved.body.itemId, 'string');
  assert.deepEqual(saved.body.funnel, { items: 1, itemsPending: 1, itemsIrrelevant: 0, itemsError: 0, signals: 0, signalsUnclustered: 0, problems: 0, problemsOwnerOnly: 0 });

  const again = await post('/api/signals/manual', { nicheId: 'turnos-pequeno-negocio', text });
  assert.equal(again.status, 200);
  assert.deepEqual([again.body.saved, again.body.duplicate, again.body.itemId, again.body.pendingItems], [false, true, null, 1]);

  const rejected: [Record<string, unknown>, number][] = [
    [{ nicheId: 'turnos-pequeno-negocio', text: 'Muy corta' }, 400],
    [{ nicheId: 'turnos-pequeno-negocio', text: 'a'.repeat(4001) }, 400],
    [{ nicheId: 'turnos-pequeno-negocio', text: 42 }, 400],
    [{ nicheId: 'turnos-pequeno-negocio' }, 400],
    [{ nicheId: 'turnos-pequeno-negocio', text: `${text} Otra vez.`, url: 'javascript:alert(1)' }, 400],
    [{ nicheId: 'turnos-pequeno-negocio', text: `${text} Otra vez.`, url: 'https://usuario:clave@foro.example.test/' }, 400],
    [{ nicheId: 'turnos-pequeno-negocio', text: `${text} Otra vez.`, url: 'file:///etc/passwd' }, 400],
    [{ nicheId: 'Mal_ID', text }, 400],
    [{ text }, 400],
    [{ nicheId: 'nicho-que-no-existe', text }, 404],
  ];
  for (const [body, status] of rejected) {
    const result = await post('/api/signals/manual', body);
    assert.equal(result.status, status, JSON.stringify(body).slice(0, 120));
    assert.equal(typeof result.body.error, 'string');
  }
  const view = (await get('/api/signals')).body;
  assert.equal(view.pendingItems, 1);
  assert.deepEqual([view.clusters, view.unclustered, view.runs], [[], [], []]);
  assert.deepEqual(model.requests, []);
});

test('una ejecución completa crea una ficha de señal real visible en /api/state, y repetirla no duplica nada', async t => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  t.after(() => release());
  const { fetchImpl, urls } = fixtureFetch({ gate });
  // The grouping verdict is complete. A missing solver would leave real work for the second search.
  const { app, get, post, configure, onlyNiche, model, cards } = await fixture(t, { fetchImpl, script: {
    cluster: material => ({ assignments: [], newClusters: [{ semanticKey: 'problema-comun', title: 'Intercambiar turnos',
      problem: 'Varias personas describen que no pueden intercambiar turnos', signalIds: material.signals.map((entry: any) => entry.signalId),
      nature: 'unmet_need', captive: false, solver: 'third_party', natureReason: 'Coordinan los cambios a mano entre varias personas.' }] }),
  } });
  await configure();
  await onlyNiche({ appStoreTerms: ['turnos trabajo'], hnQueries: ['"I wish there was" tool'] });
  const synthetic = (await cards()).length;

  const accepted = await post('/api/signals/run', { nicheIds: ['turnos'], sources: ['app_store', 'hacker_news'] });
  assert.equal(accepted.status, 202, accepted.body.error);
  assert.deepEqual([accepted.body.accepted, accepted.body.running], [true, true]);
  assert.ok(app.snapshot().system.activeJobs.includes('__signals'));
  // A single signals job at a time.
  const second = await post('/api/signals/run', { nicheIds: ['turnos'] });
  assert.equal(second.status, 400);
  assert.match(second.body.error, /en curso/);
  assert.match((await post('/api/signals/niches/turnos/delete', {})).body.error, /Espera/);
  release();
  await finishJobs(app);

  let view = (await get('/api/signals')).body;
  assert.equal(view.running, false);
  assert.equal(view.runs.length, 1);
  const summary = view.runs[0].summary;
  assert.deepEqual([view.runs[0].status, summary.itemsBySource.app_store, summary.itemsBySource.hacker_news, summary.signals, summary.newClusters, summary.opportunitiesCreated],
    ['completed', 6, 6, 11, 1, 1]);
  assert.deepEqual(summary.errors, []);
  assert.equal(view.clusters.length, 1);
  const [cluster] = view.clusters;
  assert.deepEqual([cluster.signalCount, cluster.independentOrigins, cluster.signals.length], [11, 11, 8]);
  assert.deepEqual([view.classificationPlan.pending, view.classificationPlan.stale], [0, 0]);
  assert.equal(cluster.opportunityId, summary.createdOpportunityIds[0]);
  assert.equal(view.pendingItems, 0);

  // Only the two public APIs were contacted, and every model call used the life model in the research category.
  assert.ok(urls.length > 0 && urls.every(url => ['itunes.apple.com', 'hn.algolia.com'].includes(new URL(url).hostname)));
  assert.deepEqual(model.calls, { extract: 2, cluster: 1, scout: 0, classify: 0, research: 0, idea: 0, lab: 0, observer: 0, life: 0 });
  assert.ok(model.requests.every(({ input }) => input.model === LIFE_MODEL && input.category === 'research'));

  const state = (await get('/api/state')).body;
  assert.equal(state.world.opportunities.length, synthetic + 1);
  const card = state.world.opportunities.find((item: any) => item.id === cluster.opportunityId);
  assert.ok(card, 'la ficha debe aparecer en /api/state');
  assert.deepEqual([card.status, card.confidenceLabel, card.synthetic, card.provenance.realSignal, card.clusterId, card.nicheId],
    ['candidate', 'Señal real', false, true, cluster.id, 'turnos']);
  assert.deepEqual([card.agentIds, card.evidenceIds, card.createdAt, card.signalsUpdatedAt], [[], [], state.world.simTime, NOW]);
  assert.equal(card.title, cluster.title);
  assert.equal(card.signalEvidence.length, 11);
  assert.equal(card.signalIds.length, 11);
  for (const evidence of card.signalEvidence) {
    assert.equal(evidence.verification, 'verbatim');
    assert.ok(evidence.quote.length >= 20);
    assert.match(evidence.url, /^https:\/\/(apps\.apple\.com|news\.ycombinator\.com)\//);
    assert.match(evidence.originKey, /^(app_store|hn):[a-f0-9]{64}$/);
  }
  assert.ok(card.limitations.some((line: string) => /11 citas de 11 orígenes independientes/.test(line)));
  assert.deepEqual([card.eligibility.canInvestigate, card.eligibility.researchBlockedReason, card.eligibility.canIdea, card.eligibility.canLab, card.eligibility.canPrototype, card.eligibility.canDismiss],
    [true, null, false, false, false, true]);
  assert.deepEqual(card.eligibility.newEvidenceIds, []);
  // Author names of the fixtures never reach the card.
  assert.equal(/autor-\d/.test(JSON.stringify(card)), false);
  // The neighbourhood's automatic research never takes a real-signal card.
  assert.equal(canAutoInvestigate(card, state.world.events), false);

  // Second run: everything is a duplicate, nothing is analysed again and the card does not change.
  assert.equal((await post('/api/signals/run', { nicheIds: ['turnos'], sources: ['app_store', 'hacker_news'] })).status, 202);
  await finishJobs(app);
  view = (await get('/api/signals')).body;
  assert.equal(view.runs.length, 2);
  const repeated = view.runs[0].summary;
  assert.deepEqual([repeated.duplicates, repeated.signals, repeated.itemsAnalyzed, repeated.newClusters, repeated.opportunitiesCreated, repeated.opportunitiesUpdated, repeated.costUsd],
    [12, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(model.calls, { extract: 2, cluster: 1, scout: 0, classify: 0, research: 0, idea: 0, lab: 0, observer: 0, life: 0 });
  assert.equal(view.clusters.length, 1);
  const after = (await get('/api/state')).body.world.opportunities;
  assert.equal(after.length, synthetic + 1);
  assert.deepEqual(after.find((item: any) => item.id === card.id), card);
});

test('la ejecución rechaza opciones inválidas antes de empezar', async t => {
  const { get, post, configure, model, app } = await fixture(t);
  await configure();
  const invalid: Record<string, unknown>[] = [
    { nicheIds: 'turnos' }, { nicheIds: [] }, { nicheIds: ['nicho-que-no-existe'] }, { nicheIds: [7] }, { nicheIds: ['Mal_ID'] },
    { sources: ['mastodon'] }, { sources: 'app_store' }, { sources: [null] },
    { autoResearch: 4 }, { autoResearch: -1 }, { autoResearch: 1.5 }, { autoResearch: '2' }, { autoResearch: true },
  ];
  for (const body of invalid) {
    const result = await post('/api/signals/run', body);
    assert.equal(result.status, 400, JSON.stringify(body));
    assert.equal(typeof result.body.error, 'string');
  }
  // With every niche disabled there is nothing to run.
  for (const niche of (await get('/api/signals')).body.niches) await post('/api/signals/niches', { id: niche.id, enabled: false });
  assert.match((await post('/api/signals/run', {})).body.error, /nichos activos/);
  assert.match((await post('/api/signals/run', { nicheIds: ['turnos-pequeno-negocio'] })).body.error, /activo/);
  assert.deepEqual(app.snapshot().system.activeJobs, []);
  assert.deepEqual((await get('/api/signals')).body.runs, []);
  assert.deepEqual(model.requests, []);
});

test('el explorador web y la extracción usan el modelo de vida configurado, y las citas salen de la búsqueda', async t => {
  const pages = ['hilo/1', 'hilo/2', 'hilo/3'];
  const context = await fixture(t, { script: { scout: () => pages.map((page, index) => ({ url: `https://foro.example.test/${page}`, title: `Hilo ${index + 1}`, citedText: COMPLAINTS[index] })) } });
  const { configure, onlyNiche, run, post, model, card } = context;
  await configure();
  await onlyNiche({ webQueries: ['quejas de apps de cuadrante de turnos'] });
  let view = await run({ sources: ['web_scout'] });
  assert.deepEqual([view.runs[0].status, view.runs[0].summary.itemsBySource.web_scout, view.runs[0].summary.opportunitiesCreated], ['completed', 3, 1]);
  const scout = model.requests.find(request => request.stage === 'scout')!.input;
  assert.deepEqual([scout.model, scout.category, scout.webSearch, scout.webSearchMaxUses], [LIFE_MODEL, 'research', true, 3]);
  const created = await card(view.clusters[0].opportunityId);
  assert.deepEqual(created.signalEvidence.map((evidence: any) => evidence.verification), ['cited', 'cited', 'cited']);
  assert.deepEqual(created.signalEvidence.map((evidence: any) => evidence.quote).sort(), COMPLAINTS.slice(0, 3).map(text => quotePrefix(text, 90)).sort());
  assert.ok(created.limitations.some((line: string) => /búsqueda web/.test(line)));

  // A change of the life model in Ajustes applies to the next run.
  assert.equal((await post('/api/settings', { lifeModel: 'claude-haiku-4-5' })).status, 200);
  const before = model.requests.length;
  await context.paste(COMPLAINTS[3]);
  view = await run({ sources: ['web_scout'] });
  const later = model.requests.slice(before);
  assert.ok(later.length >= 3);
  assert.ok(later.every(({ input }) => input.model === 'claude-haiku-4-5'));
});

test('una ficha existente acumula citas nuevas; descartada no se reabre y cuenta las señales llegadas', async t => {
  const context = await fixture(t);
  const { clock, paste, run, post, card, cards } = context;
  const id = await realCard(context);
  const first = await card(id);
  assert.equal(first.signalEvidence.length, 3);
  const total = (await cards()).length;

  clock.now += HOUR;
  await paste(COMPLAINTS[3]);
  let view = await run();
  assert.deepEqual([view.runs[0].summary.opportunitiesCreated, view.runs[0].summary.opportunitiesUpdated], [0, 1]);
  const grown = await card(id);
  assert.deepEqual([grown.status, grown.signalEvidence.length, grown.signalIds.length, grown.signalsUpdatedAt], ['candidate', 4, 4, NOW + HOUR]);
  assert.equal(grown.newSignalsSinceDismissal, undefined);
  assert.ok(grown.limitations.some((line: string) => /4 citas de 4 orígenes/.test(line)));
  for (const evidence of first.signalEvidence) assert.ok(grown.signalEvidence.some((item: any) => item.id === evidence.id));

  const dismissed = await post(`/api/opportunities/${id}/dismiss`, { reason: 'No me interesa este sector por ahora.' });
  assert.equal(dismissed.status, 200, dismissed.body.error);
  await paste(COMPLAINTS[4]);
  await paste(COMPLAINTS[5]);
  view = await run();
  assert.equal(view.runs[0].summary.opportunitiesUpdated, 1);
  const kept = await card(id);
  assert.deepEqual([kept.status, kept.signalEvidence.length, kept.newSignalsSinceDismissal], ['dismissed', 6, 2]);
  assert.equal(kept.confidenceLabel, 'Señal real');
  assert.equal((await cards()).length, total);
  assert.equal(view.clusters.length, 1);

  // Reopening is the owner's decision; it acknowledges the quotes that arrived meanwhile.
  const reopened = await post(`/api/opportunities/${id}/reopen`, { reason: 'Han llegado más quejas del mismo problema.', evidenceNote: 'Dos citas nuevas de orígenes distintos tras el descarte.' });
  assert.equal(reopened.status, 200, reopened.body.error);
  const open = reopened.body.world.opportunities.find((item: any) => item.id === id);
  assert.deepEqual([open.status, open.newSignalsSinceDismissal, open.confidenceLabel, open.synthetic], ['observing', 0, 'Señal real', false]);
});

test('promover a mano un clúster menor crea la ficha sin llamar al modelo', async t => {
  const context = await fixture(t);
  const { configure, onlyNiche, paste, run, get, post, model, card } = context;
  await configure();
  await onlyNiche();
  await paste(COMPLAINTS[0]);
  let view = await run();
  const [cluster] = view.clusters;
  assert.deepEqual([cluster.independentOrigins, cluster.opportunityId, view.runs[0].summary.opportunitiesCreated], [1, null, 0]);
  const paidCalls = model.requests.length;
  // Promotion is free: it works with the pilot barrier up and spends nothing.
  await configure({ pilotEnabled: true });

  assert.equal((await post('/api/signals/clusters/00000000-0000-4000-8000-000000000000/promote', {})).status, 404);
  assert.equal((await post('/api/signals/clusters/no-es-un-uuid/promote', {})).status, 404);
  const promoted = await post(`/api/signals/clusters/${cluster.id}/promote`, {});
  assert.equal(promoted.status, 200, promoted.body.error);
  assert.equal(promoted.body.clusters[0].opportunityId, promoted.body.opportunityId);
  const created = await card(promoted.body.opportunityId);
  assert.deepEqual([created.status, created.confidenceLabel, created.synthetic, created.signalEvidence.length, created.clusterId], ['candidate', 'Señal real', false, 1, cluster.id]);
  assert.ok(created.limitations.some((line: string) => /Promovida a mano/.test(line)));
  assert.equal(created.eligibility.canInvestigate, true);

  const again = await post(`/api/signals/clusters/${cluster.id}/promote`, {});
  assert.equal(again.status, 400);
  assert.match(again.body.error, /ya tiene/);
  assert.equal(model.requests.length, paidCalls);
  const state = (await get('/api/state')).body;
  assert.equal(state.world.opportunities.filter((item: any) => item.clusterId === cluster.id).length, 1);
  assert.equal(state.budget.spentUsd, 0);

  // Later quotes of the same cluster reach the promoted card.
  await configure({ pilotEnabled: false });
  await paste(COMPLAINTS[1]);
  view = await run();
  assert.equal(view.runs[0].summary.opportunitiesUpdated, 1);
  assert.equal((await card(created.id)).signalEvidence.length, 2);
});

test('investigación, idea y laboratorio de principio a fin sobre una ficha de señal real', async t => {
  let ideaGate: Promise<void> | null = null;
  let failIdea = false;
  const context = await fixture(t, { script: {
    idea: async (_material, _input, call) => { if (ideaGate) await ideaGate; if (failIdea) throw new Error('Fallo simulado del modelo; no se reintenta.'); return ideaAnswer(`Tablón de cambios de turno, versión ${call}.`); },
    lab: (material, _input, call) => labAnswer(material.signalEvidence[0].id, `Arma los turnos cada domingo (ensayo ${call}).`),
  } });
  const { app, post, card, model, clock } = context;
  const id = await realCard(context);
  const path = (action: string) => `/api/opportunities/${id}/${action}`;

  // Nothing but research is available on a fresh candidate.
  for (const action of ['idea', 'lab', 'prototype']) assert.equal((await post(path(action), {})).status, 400, action);
  assert.equal((await post('/api/opportunities/ficha-que-no-existe/idea', {})).status, 400);

  assert.equal((await post(path('research'), {})).status, 202);
  await finishJobs(app);
  let current = await card(id);
  assert.deepEqual([current.status, current.confidenceLabel, current.synthetic, current.resolutionSuggested], ['researched', 'Señal real', false, false]);
  assert.match(current.research.evidenceType, /^Señal real con 1 fuente citada/);
  const research = model.requests.find(request => request.stage === 'research')!;
  assert.equal(research.material.realEvidence.length, 3);
  assert.equal(research.material.syntheticEvidence, undefined);
  assert.equal(research.material.sourcedCatalog, undefined);
  assert.deepEqual([current.eligibility.canIdea, current.eligibility.canLab, current.eligibility.canPrototype], [true, false, false]);
  const noIdea = await post(path('lab'), {});
  assert.equal(noIdea.status, 400);
  assert.match(noIdea.body.error, /idea/i);

  // Idea: 202, building while the model answers, one job per card.
  let release!: () => void;
  ideaGate = new Promise<void>(resolve => { release = resolve; });
  clock.now += HOUR;
  assert.equal((await post(path('idea'), {})).status, 202);
  current = await card(id);
  assert.deepEqual([current.ideaStatus, current.ideaError, current.idea], ['building', null, undefined]);
  assert.match((await post(path('idea'), {})).body.error, /encargo en curso/);
  assert.match((await post(path('dismiss'), { reason: 'Descartar mientras se genera la idea.' })).body.error, /encargo.*curso/);
  release(); ideaGate = null;
  await finishJobs(app);
  current = await card(id);
  assert.deepEqual([current.ideaStatus, current.ideaError, current.idea.oneLiner, current.idea.createdAt, current.idea.costUsd], ['ready', null, 'Tablón de cambios de turno, versión 1.', NOW + HOUR, 0.001]);
  assert.match(current.idea.evidenceType, /señal real \(3 citas\)/);
  assert.deepEqual([current.status, current.eligibility.canLab, current.eligibility.canPrototype], ['researched', false, false]);
  const choose = (choice: string, version: string) => post(path('idea-selection'), { choice, caseVersion: version });
  assert.equal((await choose('desconocida', current.caseVersion)).status, 400);
  assert.equal((await choose('none', current.caseVersion)).status, 200);
  assert.equal((await choose('tool', current.caseVersion)).status, 400);
  assert.equal((await post(path('lab'), {})).status, 400);
  assert.equal((await choose('process', (await card(id)).caseVersion)).status, 200);
  current = await card(id);
  assert.deepEqual([current.eligibility.canLab, current.eligibility.canPrototype], [true, false]);
  assert.equal((await post(path('prototype'), {})).status, 400);
  assert.equal((await choose('tool', current.caseVersion)).status, 200);
  current = await card(id);
  assert.deepEqual([current.eligibility.canLab, current.eligibility.canPrototype], [true, true]);
  assert.deepEqual(current.idea.selectionHistory.map((entry: any) => entry.choice), ['none', 'process', 'tool']);
  const ideaRequest = model.requests.find(request => request.stage === 'idea')!;
  assert.deepEqual([ideaRequest.input.category, ideaRequest.input.effort, ideaRequest.input.webSearch], ['research', 'medium', undefined]);
  assert.equal(ideaRequest.material.signalEvidence.length, 3);

  // Lab: rehearses the stored idea; invented anchors are dropped.
  assert.equal((await post(path('lab'), {})).status, 202);
  await finishJobs(app);
  current = await card(id);
  assert.deepEqual([current.labStatus, current.labError, current.labStale, current.lab.cast.length, current.lab.evidenceType], ['ready', null, false, 4, 'Ensayo sintético; no valida demanda']);
  assert.deepEqual(current.lab.cast[0].anchoredOn, [current.signalEvidence.find((evidence: any) => evidence.id === current.lab.cast[0].anchoredOn[0]).id]);
  const labRequest = model.requests.find(request => request.stage === 'lab')!;
  assert.equal(labRequest.material.idea.oneLiner, 'Tablón de cambios de turno, versión 1.');
  assert.equal(labRequest.input.category, 'research');
  assert.equal(current.reviewHistory, undefined);

  // A failed attempt keeps the previous idea and records the error.
  failIdea = true;
  assert.equal((await post(path('idea'), {})).status, 202);
  await finishJobs(app);
  current = await card(id);
  assert.deepEqual([current.ideaStatus, current.idea.oneLiner], ['failed', 'Tablón de cambios de turno, versión 1.']);
  assert.match(current.ideaError, /Fallo simulado/);
  assert.equal(current.eligibility.canLab, true);
  failIdea = false;

  // Replacing the idea keeps the previous one in the history and marks the rehearsal as stale.
  const firstIdea = current.idea;
  const firstLab = current.lab;
  assert.equal((await post(path('idea'), {})).status, 202);
  await finishJobs(app);
  current = await card(id);
  assert.deepEqual([current.ideaStatus, current.ideaError, current.idea.oneLiner, current.labStale], ['ready', null, 'Tablón de cambios de turno, versión 3.', true]);
  assert.deepEqual(current.reviewHistory.map((entry: any) => entry.kind), ['idea_replaced']);
  assert.deepEqual(current.reviewHistory[0].ideaSnapshot, firstIdea);
  assert.equal(current.reviewHistory[0].actor, 'system');
  assert.equal((await choose('product', current.caseVersion)).status, 200);
  assert.equal((await post(path('lab'), {})).status, 202);
  await finishJobs(app);
  current = await card(id);
  assert.deepEqual([current.labStatus, current.labStale, current.lab.cast[0].description], ['ready', false, 'Arma los turnos cada domingo (ensayo 2).']);
  assert.deepEqual(current.reviewHistory.map((entry: any) => entry.kind), ['idea_replaced', 'lab_replaced']);
  assert.deepEqual(current.reviewHistory[1].labSnapshot, firstLab);
  assert.deepEqual([current.confidenceLabel, current.synthetic, current.signalEvidence.length], ['Señal real', false, 3]);
  assert.deepEqual([model.calls.research, model.calls.idea, model.calls.lab], [1, 3, 2]);

  // A dismissed card accepts neither stage.
  assert.equal((await post(path('dismiss'), { reason: 'Decido no seguir con esta idea.' })).status, 200);
  for (const action of ['idea', 'lab']) assert.equal((await post(path(action), {})).status, 400, action);
  assert.deepEqual([model.calls.idea, model.calls.lab], [3, 2]);
});

test('la decisión humana de entrevistas es gratuita, usa sus citas y queda en el histórico cuando cambia el informe', async t => {
  const context = await fixture(t);
  const { app, post, card, model } = context;
  const id = await realCard(context);
  const path = (action: string) => `/api/opportunities/${id}/${action}`;
  const decision = { ready: true, note: 'Hay tres testimonios y una alternativa con un límite específico.' };
  assert.equal((await post(path('interview-review'), decision)).status, 400);
  assert.equal((await post(path('research'), {})).status, 202);
  await finishJobs(app);
  const before = model.requests.length;
  const initial = await card(id);
  assert.deepEqual([initial.eligibility.canReviewInterviews, initial.eligibility.verifiedEvidenceOrigins], [true, 3]);
  assert.equal((await post(path('interview-review'), { ready: true, note: '   ' })).status, 400);
  const ids = initial.signalEvidence.map((item: any) => item.id);
  for (const taskEvidenceIds of [undefined, ids.slice(0, 2), [...ids, ids[0]], [...ids, 'ajena'], 'texto'])
    assert.equal((await post(path('interview-review'), { ...decision, taskEvidenceIds })).status, 400);
  assert.equal((await post(path('interview-review'), { ...decision, taskEvidenceIds: ids })).status, 200);
  assert.equal((await post(path('interview-review'), { ...decision, taskEvidenceIds: [...ids].reverse() })).status, 200);
  const marked = await card(id);
  assert.equal(model.requests.length, before);
  assert.deepEqual(marked.reviewHistory[0].taskEvidenceIds, ids);
  assert.deepEqual(marked.interviewReview.evidenceIds, marked.signalEvidence.map((item: any) => item.id));
  assert.deepEqual([marked.interviewReview.ready, marked.interviewReview.stale, marked.reviewHistory.length], [true, false, 1]);
  assert.equal(marked.interviewReview.researchRevision, marked.researchRevision);
  assert.equal((await post(path('idea'), {})).status, 202);
  await finishJobs(app);
  assert.equal((await post(path('idea-selection'), { choice: 'tool', caseVersion: (await card(id)).caseVersion })).status, 200);
  assert.equal((await post(path('lab'), {})).status, 202);
  await finishJobs(app);
  assert.equal((await post(path('research'), {})).status, 202);
  await finishJobs(app);
  const revised = await card(id);
  assert.notEqual(revised.researchRevision, marked.researchRevision);
  assert.deepEqual([revised.interviewReview.ready, revised.interviewReview.stale, revised.ideaStale, revised.labStale], [true, true, true, true]);
  assert.equal((await post(path('lab'), {})).status, 400);
  assert.equal((await post(path('prototype'), {})).status, 400);
  assert.equal((await post(path('interview-review'), { ready: false })).status, 200);
  const retired = await card(id);
  assert.equal(retired.interviewReview.ready, false);
  assert.equal(retired.reviewHistory[0].ready, true);
});

test('el detalle atribuye solo gastos de sus etapas y conserva las reservas aparte', async t => {
  const context = await fixture(t);
  const { app, get } = context;
  const id = await realCard(context);
  const groupId = app.operations.begin({ kind: 'search', trigger: 'daily' });
  const researchId = app.operations.begin({ kind: 'research', trigger: 'automatic', subjectId: id, groupId });
  const ideaId = app.operations.begin({ kind: 'idea', trigger: 'manual', subjectId: id });
  const reserve = (id: string, maxUsd: number) => app.ledger.reserve({ id, maxUsd, category: 'research', purpose: 'Prueba', model: LIFE_MODEL });
  app.ledger.withOperation({ operationId: groupId, phase: 'capture' }, () => {
    reserve('capture-charge', 0.3);
    app.ledger.settle('capture-charge', { actualUsd: 0.2, usage: {} });
  });
  app.ledger.withOperation({ operationId: researchId, groupId, phase: 'auto_research' }, () => {
    reserve('research-charge', 0.2);
    app.ledger.settle('research-charge', { actualUsd: 0.07, usage: {} });
  });
  app.ledger.withOperation({ operationId: ideaId, phase: 'manual' }, () => reserve('idea-charge', 0.05));
  const detail = await get(`/api/opportunities/${id}`);
  assert.equal(detail.status, 200);
  assert.deepEqual(detail.body.card.attributedCost, {
    knownUsd: 0.07, reservedUsd: 0.05, unconfirmedUsd: 0, requestCount: 2,
    byStage: {
      idea: { knownUsd: 0, reservedUsd: 0.05, unconfirmedUsd: 0, requestCount: 1 },
      research: { knownUsd: 0.07, reservedUsd: 0, unconfirmedUsd: 0, requestCount: 1 },
    },
    scope: 'attributed_stages', excludesSharedCapture: true, excludesUnlinkedHistory: true,
  });
});

test('un texto pegado sin enlace entra en las señales pero no permite pagar una investigación', async t => {
  const { app, configure, onlyNiche, paste, run, post, card, model } = await fixture(t);
  await configure();
  await onlyNiche();
  for (const text of COMPLAINTS.slice(0, 3)) await paste(text, 'turnos', '');
  const [{ id, independentOrigins, opportunityId }] = (await run()).clusters;
  assert.deepEqual([independentOrigins, opportunityId], [0, null]);
  const promoted = await post(`/api/signals/clusters/${id}/promote`, {});
  assert.equal(promoted.status, 200);
  const manual = await card(promoted.body.opportunityId);
  assert.ok(manual.signalEvidence.every((item: any) => item.sourceGrade === 'manual_text'));
  const blocked = await post(`/api/opportunities/${manual.id}/research`, {});
  assert.equal(blocked.status, 400);
  assert.match(blocked.body.error, /cita real con enlace/);
  assert.equal(model.calls.research, 0);
  await finishJobs(app);
});

test('autoResearch investiga solo las candidatas nuevas pedidas, una vez cada una', async t => {
  const context = await fixture(t, { script: { cluster: material => {
    const ids = material.signals.map((signal: any) => signal.signalId);
    return { assignments: [], newClusters: [
      { semanticKey: 'intercambio-de-turnos', title: 'Intercambiar turnos', problem: 'No se pueden intercambiar turnos entre compañeros', signalIds: ids.slice(0, 3) },
      { semanticKey: 'cobertura-de-bajas', title: 'Cubrir una baja', problem: 'Nadie sabe quién cubre un turno cuando alguien falta', signalIds: ids.slice(3) },
    ] };
  } } });
  const { configure, onlyNiche, paste, run, model, cards, get } = context;
  await configure();
  await onlyNiche();
  for (const text of COMPLAINTS) await paste(text);
  const view = await run({ sources: [], autoResearch: 1 });
  assert.deepEqual([view.runs[0].summary.opportunitiesCreated, view.runs.length, view.running], [2, 1, false]);
  const real = (await cards()).filter(item => item.provenance?.realSignal);
  assert.equal(real.length, 2);
  const researched = real.filter(item => item.status === 'researched');
  assert.equal(researched.length, 1);
  assert.equal(typeof researched[0].autoResearchAttemptedAt, 'number');
  assert.equal(researched[0].research.recommendation, 'explore');
  const waiting = real.find(item => item.status === 'candidate')!;
  assert.equal(waiting.autoResearchAttemptedAt, undefined);
  assert.equal(model.calls.research, 1);
  assert.deepEqual([view.lastAutoResearch.runId, view.lastAutoResearch.requested, view.lastAutoResearch.started, view.lastAutoResearch.stoppedBy],
    [view.runs[0].id, 1, [researched[0].id], null]);

  // The next run creates nothing, so there is nothing new to investigate: the waiting candidate is the owner's call.
  const again = await run({ sources: [], autoResearch: 3 });
  assert.equal(again.runs[0].summary.opportunitiesCreated, 0);
  assert.equal(model.calls.research, 1);
  assert.equal((await get('/api/state')).body.world.opportunities.find((item: any) => item.id === waiting.id).status, 'candidate');
});

test('«Analizar ahora» admite de 1 a 200 ítems por nicho, para vaciar una cola en menos pasadas', async t => {
  const { configure, onlyNiche, paste, post, run } = await fixture(t);
  await onlyNiche();
  await configure();
  for (let index = 0; index < 45; index++) await paste(`Queja número ${index}: el cuadrante semanal no se puede copiar de una semana a otra.`);
  for (const maxItemsPerNiche of [0, 201, 1.5, '50', [50], true]) {
    const refused = await post('/api/signals/run', { sources: [], maxItemsPerNiche });
    assert.deepEqual([refused.status, refused.body.error], [400, 'El máximo de ítems por nicho va de 1 a 200.'], JSON.stringify(maxItemsPerNiche));
  }
  // Without it, 40 per niche as always; with it, what it says.
  let view = await run({ sources: [] });
  assert.deepEqual([view.runs[0].summary.itemsAnalyzed, view.pendingItems], [40, 5]);
  for (let index = 45; index < 100; index++) await paste(`Queja número ${index}: el cuadrante semanal no se puede copiar de una semana a otra.`);
  view = await run({ sources: [], maxItemsPerNiche: 200 });
  assert.deepEqual([view.runs[0].summary.itemsAnalyzed, view.pendingItems], [60, 0]);
});

test('la programación diaria lanza una ejecución cada 24 horas reales, también con el barrio en pausa', async t => {
  const context = await fixture(t);
  const { app, clock, get, post, configure, onlyNiche, paste, model } = context;
  assert.equal((await post('/api/control', { action: 'pause' })).status, 200);
  await onlyNiche();
  await paste(COMPLAINTS[0]);

  // Off by default; only the two documented values are accepted.
  assert.equal(await app.runScheduledSignals(), false);
  for (const schedule of ['weekly', '', null, 1, ['daily']]) assert.equal((await post('/api/signals/schedule', { schedule })).status, 400);
  const enabled = await post('/api/signals/schedule', { schedule: 'daily' });
  assert.deepEqual([enabled.status, enabled.body.schedule], [200, 'daily']);

  // Without Claude nothing starts and no attempt is recorded.
  assert.equal(await app.runScheduledSignals(), false);
  assert.equal(app.signals.getSetting('schedule.last_attempt'), null);
  await configure({ pilotEnabled: true });
  assert.equal(await app.runScheduledSignals(), false);
  assert.equal(app.signals.getSetting('schedule.last_attempt'), null);
  await configure({ pilotEnabled: false });

  assert.equal(app.engine.getState().status, 'paused');
  assert.equal(await app.runScheduledSignals(), true);
  assert.ok(app.snapshot().system.activeJobs.includes('__signals'));
  // Not while another job is running.
  assert.equal(await app.runScheduledSignals(), false);
  await finishJobs(app);
  let view = (await get('/api/signals')).body;
  assert.deepEqual([view.runs.length, view.runs[0].status, view.runs[0].summary.signals, view.schedule], [1, 'completed', 1, 'daily']);
  assert.deepEqual(view.runs[0].summary.niches, ['turnos']);
  assert.equal(app.signals.getSetting('schedule.last_attempt'), String(NOW));
  assert.equal(model.calls.research, 0);

  // 24 real hours since the last finished run, whoever started it.
  assert.equal(await app.runScheduledSignals(), false);
  clock.now += 23 * HOUR;
  assert.equal(await app.runScheduledSignals(), false);
  clock.now += HOUR;
  assert.equal(await app.runScheduledSignals(), true);
  await finishJobs(app);
  assert.equal((await get('/api/signals')).body.runs.length, 2);
  clock.now += 20 * HOUR;
  assert.equal((await post('/api/signals/run', { sources: [] })).status, 202);
  await finishJobs(app);
  clock.now += 5 * HOUR;
  assert.equal(await app.runScheduledSignals(), false);

  // Turning it off stops it; the setting survives a restart.
  clock.now += 48 * HOUR;
  assert.equal((await post('/api/signals/schedule', { schedule: 'off' })).body.schedule, 'off');
  assert.equal(await app.runScheduledSignals(), false);
  assert.equal((await post('/api/signals/schedule', { schedule: 'daily' })).status, 200);
  await app.close();
  const restored = await createApplication({ dataDir: context.directory, tickEnabled: false, fetchImpl: offline, clientFactory: () => brain().client });
  try { assert.equal(restored.signals.getSetting('schedule'), 'daily'); } finally { await restored.close(); }
});

test('el tick real lanza la ejecución programada con el barrio en pausa', async t => {
  const context = await fixture(t, { tickEnabled: true });
  const { app, get, post, configure, onlyNiche, paste, model } = context;
  assert.equal((await post('/api/control', { action: 'pause' })).status, 200);
  await configure();
  await onlyNiche();
  await paste(COMPLAINTS[0]);
  assert.equal((await post('/api/signals/schedule', { schedule: 'daily' })).status, 200);
  // The simulation timer fires every three real seconds; nothing here calls the schedule by hand.
  const deadline = Date.now() + 10_000;
  while (app.signals.recentRuns(1).length === 0 && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 100));
  await finishJobs(app);
  const view = (await get('/api/signals')).body;
  assert.deepEqual([view.runs.length, view.runs[0].status, view.runs[0].summary.signals], [1, 'completed', 1]);
  assert.equal(app.engine.getState().status, 'paused');
  // The neighbourhood stays out of it: no research, no observer.
  assert.deepEqual([model.calls.extract, model.calls.research, model.calls.observer], [1, 0, 0]);
});

test('una ejecución programada que falla no se repite en cada tick', async t => {
  const context = await fixture(t, { script: { extract: () => { throw new Error('Presupuesto de investigación agotado.'); } } });
  const { app, clock, get, post, configure, onlyNiche, paste, model } = context;
  await configure();
  await onlyNiche();
  await paste(COMPLAINTS[0]);
  assert.equal((await post('/api/signals/schedule', { schedule: 'daily' })).status, 200);
  assert.equal(await app.runScheduledSignals(), true);
  await finishJobs(app);
  const view = (await get('/api/signals')).body;
  assert.deepEqual([view.runs.length, view.runs[0].status, view.pendingItems], [1, 'stopped', 1]);
  assert.match(view.runs[0].summary.stopReason, /Presupuesto de investigación agotado/);
  for (let tick = 0; tick < 5; tick++) { clock.now += 3_000; assert.equal(await app.runScheduledSignals(), false); }
  assert.equal(model.calls.extract, 1);
  // Even with no recorded run, the attempt mark alone holds the next try for 24 hours.
  app.storage.db.exec('DELETE FROM signal_runs');
  assert.equal(await app.runScheduledSignals(), false);
  clock.now += 24 * HOUR;
  assert.equal(await app.runScheduledSignals(), true);
  await finishJobs(app);
  assert.equal(model.calls.extract, 2);
});

test('sin Claude configurado o con el piloto activo, la ejecución, la idea y el laboratorio se rechazan antes de empezar', async t => {
  const context = await fixture(t);
  const { app, get, post, configure, model } = context;
  await app.engine.mutate(world => { world.opportunities.push({
    id: 'ready-for-idea', title: 'Caso investigado', problem: 'Problema de prueba', status: 'researched', agentIds: [], evidenceIds: [], counterEvidenceIds: [],
    createdAt: world.simTime, updatedAt: world.simTime, confidenceLabel: 'Hipótesis sintética', synthetic: true, limitations: [],
    research: { summary: 'Informe de prueba.', recommendation: 'explore', alternatives: [], sources: [{ title: 'Fuente', url: 'https://example.test/consultada' }] },
    idea: { ...ideaAnswer(), selection: 'tool' },
  }); });
  const paid = ['/api/signals/run', '/api/opportunities/ready-for-idea/idea', '/api/opportunities/ready-for-idea/lab', '/api/opportunities/ready-for-idea/neighborhood'];

  for (const path of paid) {
    const result = await post(path, {});
    assert.equal(result.status, 400, path);
    assert.match(result.body.error, /clave de API|ciclo/, path);
  }
  // A key without a billing cycle is not enough either.
  assert.equal((await post('/api/settings', { apiKey: 'sk-ant-only-fake-test-key' })).status, 200);
  for (const path of paid) assert.match((await post(path, {})).body.error, /ciclo/, path);
  // Configured, but inside the pilot: the same barrier as research and prototypes.
  await configure({ pilotEnabled: true });
  for (const path of paid) {
    const result = await post(path, {});
    assert.equal(result.status, 400, path);
    assert.match(result.body.error, /piloto/, path);
  }
  let view = (await get('/api/signals')).body;
  assert.deepEqual([view.sources.web_scout.available, view.claude.available, view.runs.length, view.running], [false, false, 0, false]);
  assert.match(view.claude.reason, /piloto/);
  const untouched = (await get('/api/state')).body.world.opportunities.find((item: any) => item.id === 'ready-for-idea');
  assert.deepEqual([untouched.ideaStatus, untouched.labStatus, untouched.lab, untouched.neighborhoodStatus, untouched.neighborhood], [undefined, undefined, undefined, undefined, undefined]);
  assert.deepEqual([model.requests, model.asking.requests], [[], []]);
  assert.deepEqual(app.snapshot().system.activeJobs, []);

  // Outside the pilot the same requests are accepted.
  await configure({ pilotEnabled: false });
  view = (await get('/api/signals')).body;
  assert.deepEqual([view.sources.web_scout, view.claude], [{ available: true, reason: null }, { available: true, reason: null }]);
  assert.equal((await post('/api/opportunities/ready-for-idea/lab', {})).status, 202);
  await finishJobs(app);
  assert.equal((await get('/api/state')).body.world.opportunities.find((item: any) => item.id === 'ready-for-idea').labStatus, 'ready');
});

test('una ejecución en curso se detiene si Claude deja de estar disponible, y conserva lo guardado', async t => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const context = await fixture(t, { script: { extract: async () => { await gate; return undefined; } } });
  const { app, get, post, configure, onlyNiche, paste, model } = context;
  await configure();
  await onlyNiche();
  for (const text of COMPLAINTS.slice(0, 3)) await paste(text);
  assert.equal((await post('/api/signals/run', { sources: [] })).status, 202);
  while (model.calls.extract === 0) await new Promise(resolve => setImmediate(resolve));
  // The pilot barrier goes up while the extraction call is in flight: the next paid call is refused.
  await configure({ pilotEnabled: true });
  release();
  await finishJobs(app);
  const view = (await get('/api/signals')).body;
  assert.deepEqual([view.runs[0].status, view.runs[0].summary.signals, view.runs[0].summary.opportunitiesCreated], ['stopped', 3, 0]);
  assert.match(view.runs[0].summary.stopReason, /piloto/);
  assert.deepEqual([view.unclustered.length, view.clusters.length], [3, 0]);
  assert.deepEqual([model.calls.extract, model.calls.cluster], [1, 0]);
});

test('el cierre espera al trabajo de señales y no deja llamadas de pago a medias', async t => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const context = await fixture(t, { script: { extract: async () => { await gate; return undefined; } } });
  const { app, post, configure, onlyNiche, paste, model, directory } = context;
  await configure();
  await onlyNiche();
  for (const text of COMPLAINTS.slice(0, 3)) await paste(text);
  assert.equal((await post('/api/signals/run', { sources: [], autoResearch: 1 })).status, 202);
  while (model.calls.extract === 0) await new Promise(resolve => setImmediate(resolve));
  let closed = false;
  const closing = app.close().then(() => { closed = true; });
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(closed, false);
  release();
  await closing;
  assert.equal(closed, true);
  // The answer in flight was stored; nothing else was paid after the close began.
  assert.deepEqual([model.calls.extract, model.calls.cluster, model.calls.research], [1, 0, 0]);
  const restored = await createApplication({ dataDir: directory, tickEnabled: false, fetchImpl: offline, clientFactory: () => brain().client });
  try {
    const [run] = restored.signals.recentRuns(1);
    assert.deepEqual([run.status, run.summary.signals], ['stopped', 3]);
    assert.equal(restored.signals.listSignals().length, 3);
    assert.deepEqual(restored.snapshot().system.activeJobs, []);
  } finally { await restored.close(); }
});

test('el observador del barrio no recibe fichas de señal real ni les añade contraevidencia', async t => {
  let realId = '';
  let eventIds: string[] = [];
  const context = await fixture(t, { script: { observer: () => ({ candidates: [], counterEvidence: [{ opportunityId: realId, eventIds, summary: 'El barrio parece contradecir la señal.' }] }) } });
  const { app, card, model } = context;
  realId = await realCard(context);
  const before = await card(realId);
  const one = await app.engine.act('lucia', { kind: 'reflect', minutes: 2, content: 'Me gustaría encontrar tiempo para una actividad con otras personas del barrio.' });
  const two = await app.engine.act('marcos', { kind: 'reflect', minutes: 2, content: 'Quiero coordinar una afición compartida y comprobar qué grupos existen.' });
  eventIds = [one.id, two.id];
  await app.runObservation();
  const observation = model.requests.find(request => request.stage === 'observer')!;
  assert.ok(observation, 'el observador debe haberse ejecutado');
  const sent = JSON.stringify(observation.material);
  assert.equal(sent.includes(realId), false);
  assert.equal(sent.includes(before.title), false);
  assert.equal(sent.includes(before.signalEvidence[0].quote), false);
  const after = await card(realId);
  assert.deepEqual([after.counterEvidenceIds, after.narrativeCounterEvidence, after.signalEvidence.length], [[], undefined, 3]);
});

test('las rutas nuevas devuelven 403 a peticiones con Host u Origin ajenos y no cambian nada', async t => {
  const context = await fixture(t);
  const { get, post, configure, model, app } = context;
  await configure();
  const routes = [
    '/api/signals/niches', '/api/signals/niches/turnos-pequeno-negocio/delete', '/api/signals/manual', '/api/signals/run',
    '/api/signals/clusters/00000000-0000-4000-8000-000000000000/promote', '/api/signals/schedule',
    '/api/signals/clusters/00000000-0000-4000-8000-000000000000/nature', '/api/signals/clusters/retry-classification',
    '/api/signals/reclassify',
    '/api/opportunities/cualquiera/idea', '/api/opportunities/cualquiera/lab', '/api/opportunities/cualquiera/neighborhood', '/api/opportunities/cualquiera/keep',
  ];
  const foreign: Record<string, string>[] = [
    { Origin: 'https://otro-sitio.example' }, { Host: 'otro-sitio.example:4317' }, { Host: 'otro-sitio.example' },
    { Origin: 'http://127.0.0.1:9999' }, { 'Sec-Fetch-Site': 'cross-site' },
  ];
  const bodies: Record<string, unknown> = {
    '/api/signals/niches': { name: 'Nicho ajeno', language: 'es', country: 'es' },
    '/api/signals/manual': { nicheId: 'turnos-pequeno-negocio', text: 'Una queja suficientemente larga enviada desde otro origen.' },
    '/api/signals/schedule': { schedule: 'daily' },
    '/api/signals/clusters/00000000-0000-4000-8000-000000000000/nature': { nature: 'unmet_need', captive: false },
  };
  for (const headers of foreign) {
    const read = await get('/api/signals', headers);
    assert.equal(read.status, 403, JSON.stringify(headers));
    assert.equal(read.body.niches, undefined);
    for (const route of routes) {
      const result = await post(route, bodies[route] ?? {}, headers);
      assert.equal(result.status, 403, `${route} ${JSON.stringify(headers)}`);
      assert.match(result.body.error, /panel local/);
    }
  }
  const view = (await get('/api/signals')).body;
  assert.deepEqual([view.niches.length, view.schedule, view.pendingItems, view.runs.length, view.running], [9, 'off', 0, 0, false]);
  assert.deepEqual(app.snapshot().system.activeJobs, []);
  assert.deepEqual(model.requests, []);
  // The same requests from the local panel are served.
  assert.equal((await get('/api/signals', { Origin: 'http://127.0.0.1:4317' })).status, 200);
  assert.equal((await post('/api/signals/schedule', { schedule: 'daily' }, { Origin: 'http://localhost:4317', Host: 'localhost:4317' })).status, 200);
});

// ---- Review round of 2026-11-13 ---------------------------------------------

test('los ítems con error se ven en /api/signals y vuelven a analizarse al reintentarlos o al pegar de nuevo la queja', async t => {
  let cut = true;
  const context = await fixture(t, { script: { extract: () => { if (cut) throw Object.assign(new Error('Respuesta cortada de prueba.'), {}); return undefined; } } });
  const { app, get, post, configure, onlyNiche, paste, run } = context;
  await configure();
  await onlyNiche();
  for (const text of COMPLAINTS.slice(0, 3)) await paste(text);
  const pasted = app.signals.pendingItems('turnos').map(item => item.id);
  // Leave the three items the way a failed extraction call leaves them.
  app.signals.markItems(pasted, 'error');
  cut = false;
  let view = (await get('/api/signals')).body;
  assert.deepEqual([view.errorItems, view.pendingItems], [3, 0]);

  // Pasting one again reactivates it instead of answering "already saved".
  const again = await post('/api/signals/manual', { nicheId: 'turnos', text: COMPLAINTS[0] });
  assert.equal(again.status, 200, again.body.error);
  assert.deepEqual([again.body.saved, again.body.duplicate, again.body.reactivated, again.body.itemId, again.body.errorItems, again.body.pendingItems], [true, false, true, pasted[0], 2, 1]);
  assert.match(again.body.message, /había fallado/);

  // The retry action brings back the rest; it is free and refuses to run during a search.
  assert.equal((await post('/api/signals/items/retry', { nicheId: 'no-existe' })).status, 404);
  assert.equal((await post('/api/signals/items/retry', { nicheId: 7 })).status, 404);
  assert.equal(app.signals.errorCount(), 2);
  const retried = await post('/api/signals/items/retry', { nicheId: 'turnos' });
  assert.equal(retried.status, 200, retried.body.error);
  assert.deepEqual([retried.body.retried, retried.body.errorItems, retried.body.pendingItems], [2, 0, 3]);
  assert.equal(retried.body.message, '2 ítems vuelven a estar pendientes de análisis.');
  assert.equal((await post('/api/signals/items/retry', {})).body.retried, 0);
  // One item alone agrees in number with its verb and its adjective.
  app.signals.markItems([pasted[1]], 'error');
  const single = await post('/api/signals/items/retry', {});
  assert.deepEqual([single.body.retried, single.body.message], [1, '1 ítem vuelve a estar pendiente de análisis.']);
  view = await run();
  assert.deepEqual([view.runs[0].summary.itemsAnalyzed, view.runs[0].summary.signals, view.errorItems], [3, 3, 0]);
});

test('una queja pegada en un nicho inactivo avisa de que no se analizará, y los pendientes llegan repartidos por nicho', async t => {
  const { get, post } = await fixture(t);
  assert.equal((await post('/api/signals/niches', { id: 'piso-compartido', enabled: false })).status, 200);
  const idle = await post('/api/signals/manual', { nicheId: 'piso-compartido', text: COMPLAINTS[0] });
  assert.equal(idle.status, 200, idle.body.error);
  assert.equal(idle.body.saved, true);
  assert.match(idle.body.message, /inactivo/);
  assert.doesNotMatch(idle.body.message, /siguiente búsqueda/);
  const active = await post('/api/signals/manual', { nicheId: 'turnos-pequeno-negocio', text: COMPLAINTS[1] });
  assert.match(active.body.message, /siguiente búsqueda/);
  const view = (await get('/api/signals')).body;
  assert.deepEqual([view.pendingItems, view.pendingByNiche], [2, { 'piso-compartido': 1, 'turnos-pequeno-negocio': 1 }]);
});

test('borrar todos los nichos sembrados es definitivo: un reinicio no los devuelve ni lanza la programación', async t => {
  const { app, get, post, directory } = await fixture(t);
  for (const niche of (await get('/api/signals')).body.niches) assert.equal((await post(`/api/signals/niches/${niche.id}/delete`, {})).status, 200);
  assert.equal((await post('/api/signals/schedule', { schedule: 'daily' })).status, 200);
  await app.close();
  const restored = await createApplication({ dataDir: directory, tickEnabled: false, fetchImpl: offline, clientFactory: () => brain().client });
  try {
    assert.deepEqual(restored.signals.listNiches(), []);
    assert.equal(restored.signals.getSetting('schedule'), 'daily');
    assert.equal(await restored.runScheduledSignals(), false);
  } finally { await restored.close(); }
});

test('la búsqueda programada tiene tope por ejecución y no toca la reserva de investigación; la manual no cambia', async t => {
  const queries = ['quejas cuadrante de turnos', 'problemas cambio de turno bar', 'foro encargados turnos', 'app turnos opiniones negativas'];
  const context = await fixture(t, { costs: { scout: 0.6 }, reserveCosts: true });
  const { app, clock, get, post, configure, onlyNiche, model } = context;
  await configure();
  await onlyNiche({ webQueries: queries });
  // The web scout is not one of the sources of the daily search until the owner ticks it.
  assert.equal((await post('/api/signals/schedule', { schedule: 'daily', sources: ['web_scout'] })).status, 200);
  let view = (await get('/api/signals')).body;
  const research = app.ledger.summary().categories.research;
  assert.deepEqual(view.scheduleLimits, { runCapUsd: 1, reserveUsd: Math.round(research.limitUsd * 25) / 100, blockedReason: null, hardCap: true });

  // The maximum of the second call would leave the pass over budget, so it is never sent.
  assert.equal(await app.runScheduledSignals(), true);
  await finishJobs(app);
  view = (await get('/api/signals')).body;
  assert.equal(model.calls.scout, 1);
  assert.deepEqual([view.runs[0].status, view.runs[0].summary.costUsd], ['stopped', 0.6]);
  assert.match(view.runs[0].summary.stopReason, /próxima reserva no cabe en el tope de 1,00 USD/i);
  const [operation] = app.operations.history({ trigger: 'daily' });
  assert.equal(operation.status, 'partial');
  assert.deepEqual(app.ledger.operationCost(operation.id).byPhase.capture, { knownUsd: 0.6, reservedUsd: 0 });

  // The same search started by the owner runs every query.
  assert.equal((await post('/api/signals/run', { sources: ['web_scout'] })).status, 202);
  await finishJobs(app);
  assert.equal(model.calls.scout, 1 + queries.length);
  assert.equal((await get('/api/signals')).body.runs[0].status, 'completed');

  // With the research category down to its reserve, the schedule waits and says why; nothing is attempted.
  const hold = Math.round((research.remainingUsd - view.scheduleLimits.reserveUsd + 0.5) * 100) / 100;
  app.ledger.reserve({ id: 'retenida', category: 'research', model: LIFE_MODEL, purpose: 'Reserva de prueba', maxUsd: hold });
  clock.now += 25 * HOUR;
  const attempt = app.signals.getSetting('schedule.last_attempt');
  assert.equal(await app.runScheduledSignals(), false);
  assert.equal(app.signals.getSetting('schedule.last_attempt'), attempt);
  view = (await get('/api/signals')).body;
  assert.match(view.scheduleLimits.blockedReason, /reserva/i);
  assert.equal(model.calls.scout, 1 + queries.length);
  // The owner can still search by hand.
  assert.equal((await post('/api/signals/run', { sources: [] })).status, 202);
  await finishJobs(app);
  // Once the category has room again, the schedule resumes.
  app.ledger.release('retenida');
  assert.equal((await get('/api/signals')).body.scheduleLimits.blockedReason, null);
  assert.equal(await app.runScheduledSignals(), false, 'faltan 24 horas desde la última búsqueda');
  clock.now += 25 * HOUR;
  assert.equal(await app.runScheduledSignals(), true);
  await finishJobs(app);
});

test('la programación diaria no arranca con otro encargo en curso y lo intenta después', async t => {
  let release!: () => void;
  let gate: Promise<void> | null = null;
  const context = await fixture(t, { script: { research: async () => { if (gate) await gate; return undefined; } } });
  const { app, post } = context;
  const id = await realCard(context);
  assert.equal((await post('/api/signals/schedule', { schedule: 'daily' })).status, 200);
  context.clock.now += 25 * HOUR;
  gate = new Promise<void>(resolve => { release = resolve; });
  // Released on failure too: the close hook waits for every job in flight.
  try {
    assert.equal((await post(`/api/opportunities/${id}/research`, {})).status, 202);
    assert.deepEqual(app.snapshot().system.activeJobs, [id]);
    assert.equal(await app.runScheduledSignals(), false);
    assert.equal(app.signals.getSetting('schedule.last_attempt'), null);
    assert.deepEqual(app.snapshot().system.activeJobs, [id]);
  } finally { release(); }
  await finishJobs(app);
  assert.equal(await app.runScheduledSignals(), true);
  await finishJobs(app);
});

test('no se puede promover a mano un problema mientras hay una búsqueda en curso', async t => {
  let release!: () => void;
  let gate: Promise<void> | null = null;
  const context = await fixture(t, { script: { extract: async () => { if (gate) await gate; return undefined; } } });
  const { app, post, configure, onlyNiche, paste, run, model, cards } = context;
  await configure();
  await onlyNiche();
  await paste(COMPLAINTS[0]);
  const [cluster] = (await run()).clusters;
  await paste(COMPLAINTS[1]);
  gate = new Promise<void>(resolve => { release = resolve; });
  // Released on failure too: the close hook waits for every job in flight.
  try {
    assert.equal((await post('/api/signals/run', { sources: [] })).status, 202);
    for (let attempt = 0; model.calls.extract < 2; attempt++) {
      assert.ok(attempt < 5000, 'la extracción de la segunda búsqueda no llegó a empezar');
      await new Promise(resolve => setImmediate(resolve));
    }
    const refused = await post(`/api/signals/clusters/${cluster.id}/promote`, {});
    assert.equal(refused.status, 400);
    assert.match(refused.body.error, /Espera a que termine la búsqueda de señales antes de promover un problema/);
    assert.equal((await cards()).length, 0);
    // Retrying failed items waits for the search as well.
    const retry = await post('/api/signals/items/retry', {});
    assert.equal(retry.status, 400);
    assert.match(retry.body.error, /Espera a que termine la búsqueda de señales antes de reintentar/);
  } finally { release(); }
  await finishJobs(app);
  const promoted = await post(`/api/signals/clusters/${cluster.id}/promote`, {});
  assert.equal(promoted.status, 200, promoted.body.error);
  // The messages name things the way the panel does.
  assert.match((await post(`/api/signals/clusters/${cluster.id}/promote`, {})).body.error, /^Este problema ya tiene una ficha de oportunidad\.$/);
  assert.equal((await post('/api/signals/clusters/00000000-0000-4000-8000-000000000000/promote', {})).body.error, 'Problema no encontrado.');
});

test('tras iniciar el cierre no se abre ninguna descarga nueva', async t => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const source = fixtureFetch({ gate });
  const context = await fixture(t, { fetchImpl: source.fetchImpl });
  const { app, post, configure, onlyNiche, model } = context;
  await configure();
  await onlyNiche({ hnQueries: ['primera consulta', 'segunda consulta', 'tercera consulta'] });
  // Released on failure too: closing waits for the download in flight.
  let closing: Promise<void>;
  try {
    assert.equal((await post('/api/signals/run', { sources: ['hacker_news'] })).status, 202);
    for (let attempt = 0; source.urls.length === 0; attempt++) {
      assert.ok(attempt < 5000, 'la primera descarga no llegó a empezar');
      await new Promise(resolve => setImmediate(resolve));
    }
    closing = app.close();
    await new Promise(resolve => setTimeout(resolve, 10));
  } finally { release(); }
  await closing;
  // The request in flight ends; the two remaining queries are never sent, and nothing is paid.
  assert.equal(source.urls.length, 1);
  assert.deepEqual([model.calls.extract, model.calls.cluster], [0, 0]);
});

test('un fallo al repetir la investigación conserva el estado anterior de la ficha y no bloquea la idea', async t => {
  let fail = false;
  const context = await fixture(t, { script: { research: () => { if (fail) throw new Error('Presupuesto de investigación agotado.'); return undefined; } } });
  const { app, post, card } = context;
  const id = await realCard(context);
  // A first attempt that fails leaves a card without report as a candidate, as before.
  fail = true;
  assert.equal((await post(`/api/opportunities/${id}/research`, {})).status, 202);
  await finishJobs(app);
  let current = await card(id);
  assert.deepEqual([current.status, current.researchError, current.research], ['candidate', 'Presupuesto de investigación agotado.', undefined]);
  fail = false;
  assert.equal((await post(`/api/opportunities/${id}/research`, {})).status, 202);
  await finishJobs(app);
  assert.equal((await post(`/api/opportunities/${id}/idea`, {})).status, 202);
  await finishJobs(app);
  assert.equal((await post(`/api/opportunities/${id}/idea-selection`, { choice: 'tool', caseVersion: (await card(id)).caseVersion })).status, 200);
  current = await card(id);
  assert.deepEqual([current.status, current.researchError, current.eligibility.canLab, current.eligibility.canPrototype], ['researched', null, true, true]);

  fail = true;
  assert.equal((await post(`/api/opportunities/${id}/research`, {})).status, 202);
  await finishJobs(app);
  current = await card(id);
  assert.deepEqual([current.status, current.researchError, current.research.recommendation], ['researched', 'Presupuesto de investigación agotado.', 'explore']);
  assert.deepEqual([current.eligibility.canIdea, current.eligibility.canPrototype], [true, true]);
});

test('una reserva que quedó sin confirmar se puede liberar desde el panel con un motivo', async t => {
  const { app, get, post, configure } = await fixture(t);
  await configure();
  const reserve = (id: string) => app.ledger.reserve({ id, category: 'research', model: 'claude-sonnet-5-5', purpose: 'Investigar: ficha de prueba', maxUsd: 2.35 });
  reserve('incierta');
  app.ledger.recordProviderReceipt('incierta', { cause: 'connection_error', model: 'claude-sonnet-5-5' });
  reserve('en-vuelo');
  let budget = (await get('/api/state')).body.budget;
  assert.equal(budget.categories.research.reservedUsd, 4.7);
  // Only reservations the client declared uncertain are offered; one still in flight is not.
  assert.deepEqual(budget.uncertainReservations.map((item: any) => [item.id, item.category, item.purpose, item.maxUsd, item.cause]), [['incierta', 'research', 'Investigar: ficha de prueba', 2.35, 'connection_error']]);

  for (const [path, body] of [
    ['/api/budget/reservations/incierta/release', {}],
    ['/api/budget/reservations/incierta/release', { reason: 'ab' }],
    ['/api/budget/reservations/incierta/release', { reason: 42 }],
    ['/api/budget/reservations/en-vuelo/release', { reason: 'Todavía puede estar en curso.' }],
    ['/api/budget/reservations/no-existe/release', { reason: 'No existe esa reserva.' }],
  ] as [string, unknown][]) {
    const refused = await post(path, body);
    assert.ok(refused.status === 400 || refused.status === 404, `${path} ${JSON.stringify(body)}`);
    assert.equal(typeof refused.body.error, 'string');
  }
  assert.equal((await get('/api/state')).body.budget.categories.research.reservedUsd, 4.7);
  assert.equal((await post('/api/budget/reservations/incierta/release', { reason: 'Se agotó el tiempo de espera.' }, { Origin: 'https://example.test' })).status, 403);

  const released = await post('/api/budget/reservations/incierta/release', { reason: 'Se agotó el tiempo de espera y no hay cargo en la consola.' });
  assert.equal(released.status, 200, released.body.error);
  budget = released.body.budget;
  assert.deepEqual([budget.categories.research.reservedUsd, budget.uncertainReservations], [2.35, []]);
  const row = budget.recent.find((item: any) => item.id === 'incierta');
  assert.deepEqual([row.status, row.usage.observerRelease.reconciliationStatus, row.usage.observerRelease.reason], ['released', 'unconfirmed', 'Se agotó el tiempo de espera y no hay cargo en la consola.']);
});

test('el tick del barrio no investiga por su cuenta una candidata de señal real', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const context = await fixture(t, { tickEnabled: true });
  const { app, clock, post, card, model } = context;
  const id = await realCard(context);
  assert.equal((await post('/api/control', { action: 'mode', mode: 'claude' })).status, 200);
  assert.deepEqual([app.engine.getState().mode, app.engine.getState().status], ['claude', 'running']);
  for (let tick = 0; tick < 4; tick++) {
    clock.now += 3000;
    t.mock.timers.tick(3000);
    for (let turn = 0; turn < 50; turn++) await new Promise(resolve => setImmediate(resolve));
    await finishJobs(app);
  }
  // The neighbourhood did live with Claude and stayed running, so its auto-research branch was reached.
  assert.ok(model.calls.life > 0, 'el barrio debe haber decidido al menos un turno con Claude');
  assert.deepEqual([app.engine.getState().mode, app.engine.getState().status], ['claude', 'running']);
  assert.equal(model.calls.research, 0);
  const current = await card(id);
  assert.deepEqual([current.status, current.researchAttemptedAt, current.autoResearchAttemptedAt, current.research], ['candidate', undefined, undefined, undefined]);
});

test('una búsqueda programada se detiene si investigación llega a su reserva a mitad de ejecución', async t => {
  let hold = () => {};
  const context = await fixture(t, { script: { scout: (_material, _input, call) => { if (call === 1) hold(); return undefined; } } });
  const { app, get, post, configure, onlyNiche, model } = context;
  await configure();
  await onlyNiche({ webQueries: ['quejas cuadrante de turnos', 'problemas cambio de turno bar', 'foro encargados turnos'] });
  assert.equal((await post('/api/signals/schedule', { schedule: 'daily', sources: ['web_scout'] })).status, 200);
  const research = app.ledger.summary().categories.research;
  const reserveUsd = (await get('/api/signals')).body.scheduleLimits.reserveUsd;
  // Something else takes research down to its reserve while the first query is in flight.
  const otherJob = new BudgetLedger(app.storage, { now: () => context.clock.now });
  hold = () => otherJob.reserve({ id: 'otra-etapa', category: 'research', model: LIFE_MODEL, purpose: 'Reserva de prueba', maxUsd: Math.round((research.remainingUsd - reserveUsd + 0.5) * 100) / 100 });
  assert.equal(await app.runScheduledSignals(), true);
  await finishJobs(app);
  const view = (await get('/api/signals')).body;
  assert.equal(model.calls.scout, 1);
  assert.equal(view.runs[0].status, 'stopped');
  assert.match(view.runs[0].summary.stopReason, /búsqueda programada llegó a la reserva de 5,00 USD de investigación/);
  assert.match(view.scheduleLimits.blockedReason, /La búsqueda programada espera/);
});

// ---- Nature filter (2026-11-14) ----------------------------------------------

/** One cluster per group of complaints, each classified by the grouping answer itself. */
const grouped = (groups: { key: string; size: number; nature?: string; captive?: boolean }[]) => (material: any) => {
  const ids: string[] = material.signals.map((signal: any) => signal.signalId);
  let offset = 0;
  return { assignments: [], newClusters: groups.map(group => {
    const signalIds = ids.slice(offset, offset + group.size);
    offset += group.size;
    return { semanticKey: group.key, title: `Problema ${group.key}`, problem: `Descripción del problema ${group.key}`, signalIds,
      nature: group.nature ?? 'sin-decidir', captive: group.captive ?? false, natureReason: `Motivo de ${group.key}.` };
  }) };
};
const complaint = (index: number) => `Queja número ${index}: cada semana pierdo una hora porque la herramienta del trabajo no resuelve este caso concreto.`;
const natureOf = (item: any) => [item.nature ?? item.signalNature, item.captive, item.researchPriority];

test('GET /api/signals y las fichas llevan la naturaleza, el cautivo, el origen, el motivo y la prioridad', async t => {
  const context = await fixture(t);
  const id = await realCard(context);
  const view = (await context.get('/api/signals')).body;
  const [cluster] = view.clusters;
  assert.deepEqual([cluster.nature, cluster.captive, cluster.natureSource, cluster.natureReason, cluster.researchPriority],
    ['unmet_need', false, 'model', 'Coordinan los cambios a mano entre varias personas.', 'high']);
  assert.deepEqual([view.runs[0].summary.clustersClassified, view.runs[0].summary.lowPriorityHeld], [1, 0]);
  const card = await context.card(id);
  assert.deepEqual([card.signalNature, card.captive, card.researchPriority], ['unmet_need', false, 'high']);
  assert.equal(context.model.calls.classify, 0);
});

test('un problema de prioridad baja no se promueve solo; promoverlo e investigarlo a mano sigue permitido', async t => {
  const context = await fixture(t, { script: { cluster: grouped([{ key: 'la-app-se-cierra', size: 3, nature: 'app_defect' }]) } });
  const { configure, onlyNiche, paste, run, post, cards, card, model, app } = context;
  await configure();
  await onlyNiche();
  for (const text of COMPLAINTS.slice(0, 3)) await paste(text);
  const view = await run({ sources: [], autoResearch: 3 });
  const [cluster] = view.clusters;
  assert.deepEqual([cluster.independentOrigins, cluster.opportunityId, ...natureOf(cluster)], [3, null, 'app_defect', false, 'low']);
  assert.deepEqual([view.runs[0].summary.opportunitiesCreated, view.runs[0].summary.lowPriorityHeld, view.runs[0].summary.clustersClassified], [0, 1, 1]);
  assert.equal((await cards()).filter(item => item.provenance?.realSignal).length, 0);
  assert.equal(model.calls.research, 0);

  const promoted = await post(`/api/signals/clusters/${cluster.id}/promote`, {});
  assert.equal(promoted.status, 200, promoted.body.error);
  const created = await card(promoted.body.opportunityId);
  assert.deepEqual([created.status, ...natureOf(created), created.eligibility.canInvestigate], ['candidate', 'app_defect', false, 'low', true]);
  // The run keeps the card it now has and still leaves it out of automatic research.
  await paste(COMPLAINTS[3]);
  const later = await run({ sources: [], autoResearch: 3 });
  assert.deepEqual([later.runs[0].summary.opportunitiesUpdated, later.runs[0].summary.lowPriorityHeld], [1, 0]);
  assert.equal((await card(created.id)).signalEvidence.length, 4);
  assert.equal(model.calls.research, 0);
  const manual = await post(`/api/opportunities/${created.id}/research`, {});
  assert.equal(manual.status, 202, manual.body.error);
  await finishJobs(app);
  assert.deepEqual([(await card(created.id)).status, model.calls.research], ['researched', 1]);
});

test('POST /api/signals/clusters/:id/nature corrige la clasificación gratis y la lleva a la ficha en la misma petición', async t => {
  const context = await fixture(t);
  const { configure, post, get, card, model, app, clock } = context;
  const id = await realCard(context);
  const [cluster] = (await get('/api/signals')).body.clusters;
  const before = await card(id);
  const paidCalls = model.requests.length;
  const spentUsd = (await get('/api/state')).body.budget.spentUsd;
  // Free: it works with the pilot barrier up.
  await configure({ pilotEnabled: true });
  clock.now += HOUR;

  const corrected = await post(`/api/signals/clusters/${cluster.id}/nature`, { nature: 'pricing', captive: false });
  assert.equal(corrected.status, 200, corrected.body.error);
  const shown = corrected.body.clusters[0];
  assert.deepEqual([shown.id, shown.nature, shown.captive, shown.natureSource, shown.natureReason, shown.researchPriority, shown.opportunityId],
    [cluster.id, 'pricing', false, 'owner', '', 'low', id]);
  assert.deepEqual(natureOf(corrected.body.cluster), ['pricing', false, 'low']);
  let now = await card(id);
  assert.deepEqual(natureOf(now), ['pricing', false, 'low']);
  // The card keeps its quotes and the moment they last changed. Nobody had touched it and its priority is now low:
  // the screening dismisses it, in its own name and with the reason of its kind (2026-11-21).
  assert.deepEqual([now.signalEvidence.length, now.signalsUpdatedAt, now.updatedAt, now.limitations], [3, before.signalsUpdatedAt, before.updatedAt, before.limitations]);
  assert.equal(before.status, 'candidate');
  assert.equal(now.status, 'dismissed');
  assert.match(now.dismissalReason, /^Es el fallo o el precio de una app que se puede cambiar por otra\./);
  assert.deepEqual([now.reviewHistory.at(-1).kind, now.reviewHistory.at(-1).actor, now.reviewHistory.at(-1).rule], ['dismiss', 'system', 'priority']);
  assert.equal(app.signals.cardSyncPending(cluster.id), false);

  // Captive, the same problem is medium again: what the rule dismissed comes back by itself.
  const captive = await post(`/api/signals/clusters/${cluster.id}/nature`, { nature: 'pricing', captive: true });
  assert.equal(captive.status, 200, captive.body.error);
  now = await card(id);
  assert.deepEqual(natureOf(now), ['pricing', true, 'medium']);
  assert.deepEqual([now.status, now.dismissalReason, now.reviewHistory.at(-1).kind, now.reviewHistory.at(-1).actor], ['candidate', null, 'screen_reopen', 'system']);
  assert.equal(model.requests.length, paidCalls);
  assert.equal((await get('/api/state')).body.budget.spentUsd, spentUsd);

  // The model never overrides the owner: a later run leaves cluster and card as the owner set them.
  await configure({ pilotEnabled: false });
  await context.paste(COMPLAINTS[3]);
  const view = await context.run();
  assert.deepEqual([view.clusters[0].nature, view.clusters[0].captive, view.clusters[0].natureSource, view.clusters[0].signalCount], ['pricing', true, 'owner', 4]);
  assert.deepEqual([view.runs[0].summary.clustersClassified, model.calls.classify], [0, 0]);
  now = await card(id);
  assert.deepEqual([...natureOf(now), now.signalEvidence.length], ['pricing', true, 'medium', 4]);
});

test('la corrección de naturaleza valida con rigor: valores desconocidos, tipos y problemas inexistentes no cambian nada', async t => {
  const context = await fixture(t);
  const { post, get, card } = context;
  const id = await realCard(context);
  const [cluster] = (await get('/api/signals')).body.clusters;
  const route = `/api/signals/clusters/${cluster.id}/nature`;
  for (const body of [
    {}, { nature: 'unmet_need' }, { captive: true }, { nature: 'otra-cosa', captive: false }, { nature: 'UNMET_NEED', captive: false },
    { nature: null, captive: false }, { nature: ['pricing'], captive: false }, { nature: 7, captive: false },
    { nature: 'pricing', captive: 'true' }, { nature: 'pricing', captive: 1 }, { nature: 'pricing', captive: null },
    { nature: "pricing'; DROP TABLE signal_clusters; --", captive: false },
  ]) {
    const result = await post(route, body);
    assert.equal(result.status, 400, JSON.stringify(body));
    assert.match(result.body.error, /naturaleza|captive/, JSON.stringify(body));
  }
  for (const missing of ['00000000-0000-4000-8000-000000000000', 'no-es-un-uuid']) {
    const result = await post(`/api/signals/clusters/${missing}/nature`, { nature: 'pricing', captive: false });
    assert.deepEqual([result.status, result.body.error], [404, missing.startsWith('0') ? 'Problema no encontrado.' : 'Ruta no encontrada.']);
  }
  assert.equal((await context.request(route, { method: 'GET' })).status, 404);
  const [after] = (await get('/api/signals')).body.clusters;
  assert.deepEqual([after.nature, after.captive, after.natureSource], ['unmet_need', false, 'model']);
  assert.deepEqual(natureOf(await card(id)), ['unmet_need', false, 'high']);
});

test('corregir un problema sin ficha solo cambia el problema, y decide si la siguiente búsqueda lo promueve', async t => {
  const context = await fixture(t, { script: { cluster: grouped([{ key: 'cobra-por-exportar', size: 3, nature: 'pricing' }]) } });
  const { configure, onlyNiche, paste, run, post, cards } = context;
  await configure();
  await onlyNiche();
  for (const text of COMPLAINTS.slice(0, 3)) await paste(text);
  let view = await run();
  const [cluster] = view.clusters;
  assert.deepEqual([cluster.opportunityId, cluster.researchPriority, view.runs[0].summary.lowPriorityHeld], [null, 'low', 1]);
  const total = (await cards()).length;
  const corrected = await post(`/api/signals/clusters/${cluster.id}/nature`, { nature: 'unmet_need', captive: true });
  assert.equal(corrected.status, 200, corrected.body.error);
  assert.deepEqual([corrected.body.clusters[0].natureSource, corrected.body.clusters[0].researchPriority, corrected.body.clusters[0].opportunityId], ['owner', 'high', null]);
  // No card is created by a correction: promotion stays with the run or with the owner's own button.
  assert.equal((await cards()).length, total);
  view = await run();
  assert.deepEqual([view.runs[0].summary.opportunitiesCreated, view.runs[0].summary.lowPriorityHeld], [1, 0]);
  const created = (await cards()).find(item => item.id === view.clusters[0].opportunityId);
  assert.deepEqual(natureOf(created), ['unmet_need', true, 'high']);
});

test('no se puede corregir la naturaleza mientras hay una búsqueda en curso', async t => {
  let release!: () => void;
  let gate: Promise<void> | null = null;
  const context = await fixture(t, { script: { extract: async () => { if (gate) await gate; return undefined; } } });
  const { app, post, get, paste, model } = context;
  await realCard(context);
  const [cluster] = (await get('/api/signals')).body.clusters;
  await paste(COMPLAINTS[3]);
  gate = new Promise<void>(resolve => { release = resolve; });
  try {
    assert.equal((await post('/api/signals/run', { sources: [] })).status, 202);
    for (let attempt = 0; model.calls.extract < 2; attempt++) {
      assert.ok(attempt < 5000, 'la extracción de la segunda búsqueda no llegó a empezar');
      await new Promise(resolve => setImmediate(resolve));
    }
    const refused = await post(`/api/signals/clusters/${cluster.id}/nature`, { nature: 'pricing', captive: false });
    assert.equal(refused.status, 400);
    assert.match(refused.body.error, /^Espera a que termine la búsqueda de señales antes de corregir la clasificación de un problema\.$/);
    assert.equal(app.signals.getCluster(cluster.id)!.nature, 'unmet_need');
    // Asking for another classification attempt waits for the search as well.
    const retry = await post('/api/signals/clusters/retry-classification', {});
    assert.equal(retry.status, 400);
    assert.match(retry.body.error, /^Espera a que termine la búsqueda de señales antes de reintentar la clasificación\.$/);
  } finally { release(); }
  await finishJobs(app);
  assert.equal((await post(`/api/signals/clusters/${cluster.id}/nature`, { nature: 'pricing', captive: false })).status, 200);
});

test('autoResearch investiga primero la prioridad alta y, dentro de ella, el problema con más orígenes', async t => {
  // Created in this order: a medium problem with the most origins, then two high ones.
  const context = await fixture(t, { script: { cluster: grouped([
    { key: 'funcion-que-falta', size: 5, nature: 'missing_feature' },
    { key: 'necesidad-tres', size: 3, nature: 'unmet_need' },
    { key: 'necesidad-cuatro', size: 4, nature: 'missing_feature', captive: true },
    { key: 'fallo-de-app', size: 3, nature: 'app_defect' },
  ]) } });
  const { configure, onlyNiche, paste, run, model, cards } = context;
  await configure();
  await onlyNiche();
  for (let index = 0; index < 15; index++) await paste(complaint(index));
  const view = await run({ sources: [], autoResearch: 2 });
  assert.deepEqual([view.runs[0].summary.opportunitiesCreated, view.runs[0].summary.lowPriorityHeld], [3, 1]);
  const real = (await cards()).filter(item => item.provenance?.realSignal);
  const byKey = Object.fromEntries(real.map(item => [item.semanticKey, item]));
  assert.deepEqual(Object.keys(byKey).sort(), ['signal:funcion-que-falta', 'signal:necesidad-cuatro', 'signal:necesidad-tres']);
  assert.deepEqual(view.lastAutoResearch.started, [byKey['signal:necesidad-cuatro'].id, byKey['signal:necesidad-tres'].id]);
  assert.deepEqual([byKey['signal:necesidad-cuatro'].status, byKey['signal:necesidad-tres'].status, byKey['signal:funcion-que-falta'].status], ['researched', 'researched', 'candidate']);
  assert.equal(model.calls.research, 2);
  assert.equal(byKey['signal:funcion-que-falta'].autoResearchAttemptedAt, undefined);
});

test('una base anterior al filtro arranca, conserva sus problemas y sus fichas, y una búsqueda normal las pone al día', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'ideas-signals-previa-'));
  const clock = { now: NOW };
  const model = brain({ classify: material => ({ classifications: material.clusters.map((entry: any) => ({ clusterId: entry.clusterId,
    nature: entry.title.includes('precio') ? 'pricing' : 'unmet_need', captive: false, natureReason: 'Clasificada después.' })) }) });
  const start = () => createApplication({ dataDir: directory, tickEnabled: false, now: () => clock.now, clientFactory: () => model.client, fetchImpl: offline });
  let app = await start();
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  const seeded = app.signals.saveNiche({ id: 'previo', name: 'Nicho previo', language: 'es', country: 'es' });
  const ids: Record<string, string> = {};
  for (const [key, title] of [['necesidad', 'Problema sin herramienta'], ['precio', 'Problema de precio']] as const) {
    const items = app.signals.insertRawItems(Array.from({ length: 3 }, (_, index) => ({
      source: 'manual' as const, externalId: `${key}-${index}`, nicheId: seeded.id, url: testSource(`${key}-${index}`), originKey: `manual:${key}-${index}`, title: '',
      text: `${complaint(index)} (${key})`, fetchedAt: NOW,
    }))).inserted;
    const signals = app.signals.insertSignals(items.map(item => ({ itemId: item.id, kind: 'complaint' as const, problem: title, who: '', currentTool: '', failureMode: '',
      workaround: '', frequency: 'unknown' as const, intensity: 3 as const, quote: item.text.slice(0, 60).trim(), verification: 'verbatim' as const })));
    const { cluster } = app.signals.upsertCluster({ nicheId: seeded.id, semanticKey: key, title, problem: `Descripción de ${key}` });
    app.signals.assignSignals(cluster.id, signals.map(signal => signal.id));
    ids[key] = cluster.id;
  }
  await app.close();

  // Rebuild signal_clusters exactly as the previous version created it, and leave two cards without the new fields.
  const db = new DatabaseSync(join(directory, 'world.sqlite'));
  db.exec(`
    ALTER TABLE signal_clusters RENAME TO signal_clusters_new;
    DROP INDEX IF EXISTS signal_clusters_niche;
    CREATE TABLE signal_clusters (
      id TEXT PRIMARY KEY,
      niche_id TEXT NOT NULL,
      semantic_key TEXT NOT NULL,
      title TEXT NOT NULL,
      problem TEXT NOT NULL,
      opportunity_id TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      UNIQUE (niche_id, semantic_key)
    );
    CREATE INDEX signal_clusters_niche ON signal_clusters (niche_id, updated_at);
    INSERT INTO signal_clusters SELECT id, niche_id, semantic_key, title, problem, 'signal-' || id, created_at, updated_at FROM signal_clusters_new;
    DROP TABLE signal_clusters_new;
    DELETE FROM signal_card_sync;
  `);
  assert.deepEqual(db.prepare('PRAGMA table_info(signal_clusters)').all().map(row => row.name),
    ['id', 'niche_id', 'semantic_key', 'title', 'problem', 'opportunity_id', 'created_at', 'updated_at']);
  db.close();

  app = await start();
  const legacyCard = (key: string) => ({
    id: `signal-${ids[key]}`, title: `Ficha de ${key}`, problem: `Descripción de ${key}`, status: 'candidate' as const, agentIds: [], evidenceIds: [], counterEvidenceIds: [],
    createdAt: 1, updatedAt: 1, confidenceLabel: 'Señal real' as const, synthetic: false, limitations: ['Limitación antigua.'], semanticKey: `signal:${key}`,
    provenance: { initial: false, intervention: false, execution: false, realSignal: true },
    signalEvidence: app.signals.listSignals({ clusterId: ids[key] }).map(signal => ({ id: signal.id, source: signal.source, url: signal.url, originKey: signal.originKey,
      quote: signal.quote, verification: signal.verification, problem: signal.problem, currentTool: '', failureMode: '' })),
    signalIds: app.signals.listSignals({ clusterId: ids[key] }).map(signal => signal.id), clusterId: ids[key], nicheId: 'previo', signalsUpdatedAt: 1,
  });
  await app.engine.mutate(world => { world.opportunities.push(legacyCard('necesidad'), legacyCard('precio')); });
  await app.close();

  app = await start();
  const call = async (path: string, method = 'GET', body?: unknown) => {
    const incoming: any = new PassThrough();
    incoming.method = method; incoming.url = path; incoming.headers = { host: '127.0.0.1:4317', 'content-type': 'application/json' }; incoming.socket = { localPort: 4317 };
    let accept: (value: any) => void;
    const complete = new Promise<any>(resolve => { accept = resolve; });
    const outgoing: any = { headersSent: false, status: 200,
      writeHead(status: number) { this.status = status; this.headersSent = true; },
      end(value?: string | Buffer) { accept({ status: this.status, body: JSON.parse(value === undefined ? '{}' : value.toString()) }); } };
    const running = app.handler(incoming, outgoing);
    incoming.end(body === undefined ? '' : JSON.stringify(body));
    const result = await complete; await running;
    return result as { status: number; body: any };
  };
  // Nothing is lost and nothing breaks: unclassified problems and cards without the new fields read as medium.
  let view = (await call('/api/signals')).body;
  assert.deepEqual(view.clusters.map((cluster: any) => [cluster.semanticKey, cluster.signalCount, cluster.opportunityId, cluster.nature, cluster.captive, cluster.natureSource, cluster.natureReason, cluster.researchPriority]).sort(), [
    ['necesidad', 3, `signal-${ids.necesidad}`, null, false, null, '', 'medium'],
    ['precio', 3, `signal-${ids.precio}`, null, false, null, '', 'medium'],
  ]);
  let state = (await call('/api/state')).body;
  let cards = state.world.opportunities.filter((item: any) => item.provenance?.realSignal);
  assert.deepEqual(cards.map((item: any) => [item.title, item.signalNature, item.captive, item.researchPriority, item.eligibility.canInvestigate]).sort(),
    [['Ficha de necesidad', undefined, undefined, undefined, true], ['Ficha de precio', undefined, undefined, undefined, true]]);

  assert.equal((await call('/api/settings', 'POST', { apiKey: 'sk-ant-only-fake-test-key', billingCycleStart: '2026-11-01', billingCycleEnd: '2026-12-01', pilotEnabled: false })).status, 200);
  // A normal search with nothing new to download classifies the old problems and brings their cards up to date.
  assert.equal((await call('/api/signals/run', 'POST', { nicheIds: ['previo'], sources: [] })).status, 202);
  await finishJobs(app);
  view = (await call('/api/signals')).body;
  const summary = view.runs[0].summary;
  assert.deepEqual([view.runs[0].status, summary.errors, summary.clustersClassified, summary.opportunitiesUpdated, summary.opportunitiesCreated, summary.lowPriorityHeld],
    ['completed', [], 2, 2, 0, 0]);
  assert.deepEqual(model.calls, { extract: 0, cluster: 0, scout: 0, classify: 1, research: 0, idea: 0, lab: 0, observer: 0, life: 0 });
  assert.deepEqual(view.clusters.map((cluster: any) => [cluster.semanticKey, cluster.nature, cluster.natureSource, cluster.researchPriority]).sort(),
    [['necesidad', 'unmet_need', 'model', 'high'], ['precio', 'pricing', 'model', 'low']]);
  state = (await call('/api/state')).body;
  cards = state.world.opportunities.filter((item: any) => item.provenance?.realSignal);
  // The low-priority card learns what it is and, since nobody had touched it, the screening dismisses it with the
  // reason of its kind (2026-11-21). The high one stays open; it was never checked, so this run checked it.
  assert.deepEqual(cards.map((item: any) => [item.title, item.status, item.signalNature, item.captive, item.researchPriority, item.signalEvidence.length]).sort(), [
    ['Ficha de necesidad', 'candidate', 'unmet_need', false, 'high', 3],
    ['Ficha de precio', 'dismissed', 'pricing', false, 'low', 3],
  ]);
  assert.equal(model.checking.calls, 1);
  assert.equal(cards.find((item: any) => item.title === 'Ficha de necesidad').coverage.verdict, 'underserved');
  assert.deepEqual(summary.lowPriorityDismissed, 1);
});

// ---- Review round of 2026-11-14 ---------------------------------------------

test('un problema que agota sus intentos de clasificación deja de pagarse, se ve en /api/signals y el dueño puede reintentarlo gratis', async t => {
  let cut = true;
  const context = await fixture(t, { costs: { classify: 0.004 }, script: {
    // Grouping leaves the new cluster without a nature the code knows, so the classification step is needed.
    cluster: material => material.clusters.length ? undefined : { assignments: [], newClusters: [{ semanticKey: 'la-app-se-cierra', title: 'La app se cierra', problem: 'La aplicación se cierra al abrir el cuadrante',
      signalIds: material.signals.map((signal: any) => signal.signalId), nature: 'ni-idea', captive: false, natureReason: '' }] },
    classify: () => { if (cut) throw new ClaudeError('incomplete_response', 'Claude agotó el límite de respuesta', { costUsd: 0.0085 }); return undefined; },
  } });
  const { get, post, configure, onlyNiche, paste, run, model, app } = context;
  await configure();
  await onlyNiche();
  for (const text of COMPLAINTS.slice(0, 3)) await paste(text);

  let view = await run();
  assert.deepEqual([view.clusters[0].nature, view.clusters[0].natureAttempts, view.clusters[0].natureStalled, view.classificationStalled], [null, 1, false, 0]);
  assert.deepEqual(view.clusterTotals, { all: 1, needs: 1, defects: 0, ownerOnly: 0, solverPending: 0, ready: 1, covered: 0, inactive: 0 });
  assert.match(view.runs[0].summary.errors[0], /Clasificación: Claude no terminó la respuesta; su consumo quedó registrado\. Cada problema se envía como máximo 2 veces\. Después conserva su clasificación anterior, si la tenía, hasta una revisión manual\./);
  assert.doesNotMatch(JSON.stringify(view.runs[0].summary), /no se repite/);
  // Unclassified is medium priority: the card exists all the same.
  assert.ok(view.clusters[0].opportunityId);

  view = await run();
  assert.deepEqual([model.calls.classify, view.clusters[0].natureAttempts, view.clusters[0].natureStalled, view.classificationStalled], [2, 2, true, 1]);
  // Out of attempts: later searches, scheduled or not, send nothing and pay nothing for it.
  for (let search = 0; search < 3; search++) view = await run();
  assert.deepEqual([model.calls.classify, view.runs[0].summary.costUsd, view.runs[0].summary.errors, view.classificationStalled], [2, 0, [], 1]);

  const before = model.requests.length;
  const retried = await post('/api/signals/clusters/retry-classification', {});
  assert.equal(retried.status, 200, retried.body.error);
  assert.deepEqual([retried.body.retried, retried.body.classificationStalled, retried.body.clusters[0].natureAttempts, retried.body.clusters[0].natureStalled], [1, 0, 0, false]);
  assert.equal(retried.body.message, '1 problema volverá a clasificarse en la próxima búsqueda.');
  // Free: no model was called and the cluster is untouched otherwise.
  assert.equal(model.requests.length, before);
  assert.equal(app.signals.getCluster(view.clusters[0].id)!.nature, null);
  const nothing = await post('/api/signals/clusters/retry-classification', {});
  assert.deepEqual([nothing.status, nothing.body.retried, nothing.body.message], [200, 0, 'No hay problemas con la clasificación agotada.']);

  cut = false;
  view = await run();
  assert.deepEqual([model.calls.classify, view.clusters[0].nature, view.clusters[0].natureSource, view.clusters[0].natureStalled, view.classificationStalled],
    [3, 'unmet_need', 'model', false, 0]);
  assert.equal((await get('/api/signals')).body.clusterTotals.all, 1);
});

// ---- Bulk reclassification and order (2026-11-14, section 5) -----------------

function storedQuotes(app: App, key: string, origins: number, nicheId: string, kinds?: ('complaint' | 'request' | 'workaround')[], start = 0) {
  const items = app.signals.insertRawItems(Array.from({ length: origins }, (_, index) => ({
    source: 'manual' as const, externalId: `${key}-${index}`, nicheId, url: testSource(`${key}-${index}`), originKey: `manual:${key}-${index}`, title: '',
    text: `${complaint(start + index)} (${key})`, fetchedAt: NOW,
  }))).inserted;
  assert.equal(items.length, origins);
  return app.signals.insertSignals(items.map((item, index) => ({ itemId: item.id, kind: kinds?.[index] ?? 'complaint' as const, problem: `Problema ${key}`, who: '', currentTool: 'miApp', failureMode: '',
    workaround: '', frequency: 'unknown' as const, intensity: 3 as const, quote: item.text.slice(0, 60).trim(), verification: 'verbatim' as const })));
}

/** A stored problem with `origins` quotes, classified as an earlier search or the owner left it. No model is called. */
function storedProblem(app: App, key: string, origins: number, nature: string | null,
  options: { captive?: boolean; source?: 'model' | 'owner'; nicheId?: string; solver?: 'third_party' | 'owner_only'; kinds?: ('complaint' | 'request' | 'workaround')[] } = {}) {
  const nicheId = options.nicheId ?? 'turnos';
  const quotes = storedQuotes(app, key, origins, nicheId, options.kinds);
  const { cluster } = app.signals.upsertCluster({ nicheId, semanticKey: key, title: `Problema ${key}`, problem: `Descripción de ${key}` });
  app.signals.assignSignals(cluster.id, quotes.map(quote => quote.id));
  if (nature) app.signals.setClusterNature(cluster.id, { nature: nature as any, captive: options.captive ?? false, solver: options.solver, reason: `Motivo anterior de ${key}.`, source: options.source ?? 'model' });
  // As after a finished search: nothing is waiting to reach a card.
  app.signals.markCardSynced(cluster.id);
  return cluster.id;
}

const keyOf = (entry: any) => String(entry.title).replace('Problema ', '');
/** Answers each problem by its key, with a solver only when the test gives one; a missing key gets the nature it already had in the test, `app_defect`. */
const reclassifying = (answers: Record<string, [string, boolean, string?]>) => (material: any) => ({ classifications: material.clusters.map((entry: any) => {
  const [nature, captive, solver] = answers[keyOf(entry)] ?? ['app_defect', false];
  return { clusterId: entry.clusterId, nature, captive, ...(solver ? { solver } : {}), natureReason: `Motivo nuevo de ${keyOf(entry)}.` };
}) });
const reclassifications = (model: ReturnType<typeof brain>) => model.requests.filter(request => String(request.input.purpose).startsWith('Señales: reclasificar'));

test('el plan de clasificación es global, estable entre páginas y gratuito incluso sin una clave', async t => {
  const { app, get, post, onlyNiche, model } = await fixture(t);
  await onlyNiche();
  assert.equal((await post('/api/signals/niches', { id: 'facturas', name: 'Facturas', language: 'es', country: 'es', enabled: false })).status, 200);
  storedProblem(app, 'sin-categoria', 1, null);
  storedProblem(app, 'sin-responsable', 1, 'pricing');
  storedProblem(app, 'vigente', 2, 'missing_feature', { solver: 'third_party' });
  storedProblem(app, 'manual', 1, 'pricing', { source: 'owner' });
  storedProblem(app, 'inactivo', 1, null, { nicheId: 'facturas' });
  const before = app.ledger.summary();
  const full = (await get('/api/signals')).body;
  const plan = full.classificationPlan;
  assert.deepEqual([plan.pending, plan.stale, plan.all, plan.inactive, plan.manual], [2, 0, 3, 1, 1]);
  assert.deepEqual(plan.reasons, { evidence: 0, rules: 0, uncertain: 0, conflict: 0 });
  for (const field of ['version', 'token']) assert.ok(typeof plan[field] === 'string' && plan[field].length > 0);
  assert.deepEqual(Object.keys(plan.estimates).sort(), ['all', 'includingInactive', 'pending', 'stale']);
  const { pending, stale, all, includingInactive } = plan.estimates;
  assert.equal(stale, 0);
  assert.ok(pending > 0 && all > pending && includingInactive > all);
  const brief = (await get('/api/signals?brief=niches')).body;
  const page = (await get('/api/signals?filter=all&niche=turnos&offset=1&limit=1&detail=first')).body;
  assert.deepEqual([brief.clusters.length, page.clusters.length, page.leadDetail.id], [0, 1, page.clusters[0].id]);
  assert.deepEqual(brief.classificationPlan, plan);
  assert.deepEqual(page.classificationPlan, plan);
  assert.deepEqual([full.runs, page.activity, model.requests, app.snapshot().system.activeJobs], [[], [], [], []]);
  assert.deepEqual(app.ledger.summary(), before);
});

test('el plan caduca al cambiar las citas aun con los mismos recuentos y solo envía el problema desactualizado', async t => {
  const { app, get, post, configure, onlyNiche, model } = await fixture(t, { reserveCosts: true, costs: { classify: 0.004 },
    script: { classify: reclassifying({ cambia: ['pricing', false, 'owner_only'], pendiente: ['unmet_need', false, 'third_party'] }) } });
  await configure();
  await onlyNiche();
  const id = storedProblem(app, 'cambia', 6, 'pricing', { solver: 'owner_only' });
  storedProblem(app, 'vigente', 1, 'pricing', { solver: 'owner_only' });
  const missing = storedProblem(app, 'pendiente', 1, null);
  const route = '/api/signals/reclassify';
  const plan = async () => (await get('/api/signals?brief=niches')).body.classificationPlan;
  const before = app.ledger.summary();
  // Reposting the oldest of six quotes under a new URL must not displace any of the four sampled quotes.
  const initial = await plan();
  const [duplicate] = storedQuotes(app, 'otra-url', 1, 'turnos');
  assert.equal(app.signals.assignSignals(id, [duplicate.id]), 1);
  assert.equal(initial.stale, 0);
  assert.deepEqual(await plan(), initial);
  assert.equal((await post(route, { scope: 'stale' })).status, 400);
  // There is real pending work here. A malformed choice must not fall through to the paid default.
  for (const body of [{ onlyPending: false }, { scope: 'todo' }, { scope: 'pending', planToken: '' }, { scope: 'pending', includeInactive: true }]) {
    assert.equal((await post(route, body)).status, 400, JSON.stringify(body));
  }
  const addEvidence = (index: number) => {
    const quotes = storedQuotes(app, `nueva-${index}`, 1, 'turnos', ['request'], index);
    assert.equal(app.signals.assignSignals(id, [quotes[0].id]), 1);
  };
  addEvidence(7);
  const prior = await plan();
  assert.deepEqual([prior.pending, prior.stale, prior.all, prior.reasons.evidence], [1, 1, 3, 1]);
  addEvidence(8);
  const current = await plan();
  assert.deepEqual([current.pending, current.stale, current.all, current.reasons.evidence], [1, 1, 3, 1]);
  assert.notEqual(current.token, prior.token);
  for (const scope of ['pending', 'stale', 'all']) {
    const refused = await post(route, { scope, planToken: prior.token, ...(scope === 'all' && { confirmAll: true, includeInactive: false }) });
    assert.equal(refused.status, 400, scope);
  }
  assert.deepEqual([model.requests, app.signals.recentRuns(5)], [[], []]);
  assert.deepEqual(app.ledger.summary(), before);
  const accepted = await post(route, { scope: 'stale', planToken: current.token });
  assert.equal(accepted.status, 202, accepted.body.error);
  await finishJobs(app);
  assert.deepEqual(reclassifications(model).map(request => request.material.clusters.map(keyOf)), [['cambia']]);
  assert.equal(app.signals.getCluster(missing)!.nature, null);
  const done = (await get('/api/signals')).body;
  const summary = done.runs[0].summary;
  assert.deepEqual([summary.scope, summary.clustersDue, summary.clustersReviewed, summary.costUsd], ['stale', 1, 1, 0.004]);
  assert.deepEqual([done.classificationPlan.stale, done.classificationPlan.pending], [0, 1]);
  assert.equal((await post(route, { scope: 'stale' })).status, 400);
  assert.equal(model.calls.classify, 1);
  const pending = await post(route, { scope: 'pending', planToken: done.classificationPlan.token, nicheIds: ['turnos'] });
  assert.equal(pending.status, 202, pending.body.error);
  await finishJobs(app);
  assert.deepEqual(reclassifications(model).map(request => request.material.clusters.map(keyOf)), [['cambia'], ['pendiente']]);
  assert.deepEqual([(await plan()).pending, app.ledger.summary().spentUsd], [0, 0.008]);
});

test('el plan distingue reglas antiguas, dudas y contradicciones y no vuelve a cobrar la misma revisión', async t => {
  const { app, configure, onlyNiche, get, post, model } = await fixture(t, { costs: { classify: 0.006 }, reserveCosts: true,
    script: { classify: reclassifying({ duda: ['unmet_need', false, 'third_party'], conflicto: ['pricing', false, 'third_party'],
      reglas: ['unmet_need', false, 'third_party'] }) } });
  await configure();
  await onlyNiche();
  for (const key of ['duda', 'conflicto', 'reglas']) {
    const id = storedProblem(app, key, 1, null);
    app.signals.setClusterNature(id, { source: 'model', phase: 'group', model: LIFE_MODEL, captive: false,
      nature: key === 'conflicto' ? 'pricing' : 'unmet_need', solver: 'third_party',
      reason: key === 'duda' ? 'Acceso por comprobar al calendario de turnos.' : 'Un tercero puede ofrecer otra herramienta.' });
    // Simulate an existing decision from an older classifier, without changing its evidence.
    if (key === 'reglas') app.storage.db.prepare("UPDATE signal_classifications SET version = 'anterior' WHERE cluster_id = ?").run(id);
  }
  const plan = (await get('/api/signals?filter=all&limit=1')).body.classificationPlan;
  assert.deepEqual([plan.pending, plan.stale, plan.all, plan.estimates.pending], [0, 3, 3, 0]);
  assert.deepEqual(plan.reasons, { evidence: 0, rules: 1, uncertain: 1, conflict: 1 });
  assert.ok(plan.estimates.stale > 0 && plan.estimates.stale === plan.estimates.all);
  assert.equal((await post('/api/signals/reclassify', {})).status, 400);
  assert.equal(model.requests.length, 0);
  const accepted = await post('/api/signals/reclassify', { scope: 'stale' });
  assert.equal(accepted.status, 202, accepted.body.error);
  await finishJobs(app);
  const done = (await get('/api/signals?brief=niches')).body.classificationPlan;
  assert.deepEqual([done.pending, done.stale, done.all], [0, 0, 3]);
  assert.equal((await post('/api/signals/reclassify', { scope: 'stale', planToken: done.token })).status, 400);
  assert.deepEqual(reclassifications(model).map(request => request.material.clusters.map(keyOf).sort()), [['conflicto', 'duda', 'reglas']]);
  assert.deepEqual([app.ledger.summary().spentUsd, app.ledger.summary().reservedUsd], [0.006, 0]);
});

test('reclasificar todo exige confirmación y un plan actual, protege las correcciones y evita el doble envío', async t => {
  const gate = Promise.withResolvers<void>();
  const { app, get, post, configure, onlyNiche, model } = await fixture(t, { reserveCosts: true, costs: { classify: 0.007 },
    script: { classify: async material => {
      await gate.promise;
      return reclassifying({ vigente: ['pricing', false, 'owner_only'] })(material);
    } } });
  await configure();
  await onlyNiche();
  assert.equal((await post('/api/signals/niches', { id: 'facturas', name: 'Facturas', language: 'es', country: 'es', enabled: false })).status, 200);
  storedProblem(app, 'vigente', 1, 'pricing', { solver: 'owner_only' });
  const owned = storedProblem(app, 'manual', 1, 'unmet_need', { source: 'owner' });
  const inactive = storedProblem(app, 'inactivo', 1, null, { nicheId: 'facturas' });
  const route = '/api/signals/reclassify';
  const planToken = (await get('/api/signals?filter=all&limit=1')).body.classificationPlan.token;
  const all = { scope: 'all', confirmAll: true, planToken, includeInactive: false };
  const before = app.ledger.summary();
  try {
    for (const body of [
      {}, { onlyPending: true }, { scope: 'all', planToken },
      { ...all, confirmAll: false }, { ...all, confirmAll: 'true' }, { ...all, planToken: undefined },
      { ...all, planToken: '' }, { ...all, planToken: 1 }, { ...all, includeInactive: 'true' },
      { ...all, nicheIds: ['facturas'] },
    ]) {
      const refused = await post(route, body);
      assert.equal(refused.status, 400, JSON.stringify(body));
    }
    const view = (await get('/api/signals')).body;
    assert.deepEqual([view.runs, app.operations.history({ kind: 'reclassify' }), model.requests, app.snapshot().system.activeJobs], [[], [], [], []]);
    assert.deepEqual(app.ledger.summary(), before);
    const attempts = await Promise.all([post(route, all), post(route, all)]);
    assert.deepEqual(attempts.map(result => result.status).sort(), [202, 400]);
    assert.deepEqual(attempts.find(result => result.status === 202)!.body.reclassificationProgress, { total: 1, reviewed: 0, pending: 1 });
  } finally { gate.resolve(); }
  await finishJobs(app);
  const done = (await get('/api/signals')).body;
  assert.notEqual(done.classificationPlan.token, planToken);
  assert.equal((await post(route, all)).status, 400, 'la misma confirmación ya se consumió');
  const jobs = app.operations.history({ kind: 'reclassify' });
  assert.deepEqual([done.runs.length, done.runs[0].summary.scope, jobs.length, app.ledger.operationCost(jobs[0].id).knownUsd], [1, 'all', 1, 0.007]);
  assert.deepEqual(reclassifications(model).map(request => request.material.clusters.map(keyOf)), [['vigente']]);
  assert.equal(app.signals.getCluster(owned)!.natureSource, 'owner');
  assert.equal(app.signals.getCluster(inactive)!.nature, null);
  assert.deepEqual([app.ledger.summary().spentUsd, app.ledger.summary().reservedUsd], [0.007, 0]);
});

test('POST /api/signals/reclassify reclasifica en segundo plano lo del modelo y lo sin clasificar, promueve lo que sube y lo registra con kind reclassify', async t => {
  const context = await fixture(t, { costs: { classify: 0.004 }, script: { classify: reclassifying({
    'app-oficial': ['app_defect', true], precio: ['pricing', false], 'sin-clasificar': ['unmet_need', false], 'ya-con-ficha': ['pricing', false],
  }) } });
  const { app, get, post, configure, onlyNiche, model, card, cards, run } = context;
  await configure();
  await onlyNiche();
  const rises = storedProblem(app, 'app-oficial', 3, 'app_defect');
  const price = storedProblem(app, 'precio', 3, 'pricing');
  const plain = storedProblem(app, 'sin-clasificar', 1, null);
  const owned = storedProblem(app, 'del-dueno', 3, 'app_defect', { source: 'owner' });
  const carded = storedProblem(app, 'ya-con-ficha', 4, 'unmet_need');
  const promoted = await post(`/api/signals/clusters/${carded}/promote`, {});
  assert.equal(promoted.status, 200, promoted.body.error);
  assert.deepEqual(natureOf(await card(promoted.body.opportunityId)), ['unmet_need', false, 'high']);
  const spentBefore = (await get('/api/state')).body.budget.spentUsd;

  const accepted = await post('/api/signals/reclassify', {});
  assert.equal(accepted.status, 202, accepted.body.error);
  assert.deepEqual([accepted.body.accepted, accepted.body.message, accepted.body.running, accepted.body.runningKind],
    [true, 'Reclasificación iniciada; puedes seguir usando el panel.', true, 'reclassify']);
  assert.ok(app.snapshot().system.activeJobs.includes('__signals'));
  await finishJobs(app);

  const view = (await get('/api/signals')).body;
  assert.deepEqual([view.running, view.runningKind, view.runs.length], [false, null, 1]);
  const [recorded] = view.runs;
  assert.deepEqual([recorded.kind, recorded.status], ['reclassify', 'completed']);
  const { runId, startedAt, finishedAt, createdOpportunityIds, ...summary } = recorded.summary;
  assert.deepEqual({...summary,lowPriorityHeldIds:[...summary.lowPriorityHeldIds].sort()}, {
    kind: 'reclassify', scope: 'pending', includeInactive: false, status: 'completed', niches: ['turnos'],
    clustersDue: 4, clustersReviewed: 4, clustersKept: 0,
    // app-oficial becomes captive; ya-con-ficha turns out to be about price; precio stays; the unclassified one is classified.
    natureChanged: 1, captiveChanged: 1, clustersClassified: 1, priorityRaised: 2, priorityLowered: 1,
    // These verdicts carry no solver: nobody is decided and nothing becomes the owner's alone.
    solverDecided: 0, ownerOnly: 0,
    lowPriorityHeld: 1, lowPriorityHeldIds: [price], coveredDismissed: 0, lowPriorityDismissed: 0, opportunitiesCreated: 1, opportunitiesUpdated: 1, updatedOpportunityIds: [promoted.body.opportunityId],
    costUsd: 0.004, notes: [], errors: [], stopped: false, stopReason: null,
  });
  assert.deepEqual([recorded.id, recorded.startedAt, recorded.finishedAt], [runId, startedAt, finishedAt]);

  // One paid call with the life model, like classification in a search; the owner's problem never travelled.
  const sent = reclassifications(model);
  assert.equal(sent.length, 1);
  assert.deepEqual([sent[0].input.purpose, sent[0].input.model, sent[0].input.category], ['Señales: reclasificar (Turnos)', LIFE_MODEL, 'research']);
  assert.deepEqual(sent[0].material.clusters.map(keyOf).sort(), ['app-oficial', 'precio', 'sin-clasificar', 'ya-con-ficha']);
  assert.deepEqual(sent[0].material.niche, { name: 'Turnos', description: '' });
  assert.deepEqual(model.calls, { extract: 0, cluster: 0, scout: 0, classify: 1, research: 0, idea: 0, lab: 0, observer: 0, life: 0 });
  assert.ok(Math.abs((await get('/api/state')).body.budget.spentUsd - spentBefore) < 1e-9, 'el gasto lo registra el cliente real; el falso no toca el libro');

  const byKey = Object.fromEntries(view.clusters.map((cluster: any) => [cluster.semanticKey, cluster]));
  assert.deepEqual(Object.fromEntries(Object.entries(byKey).map(([key, cluster]: [string, any]) => [key, [cluster.nature, cluster.captive, cluster.natureSource, cluster.researchPriority]])), {
    'app-oficial': ['app_defect', true, 'model', 'medium'], precio: ['pricing', false, 'model', 'low'], 'sin-clasificar': ['unmet_need', false, 'model', 'high'],
    'del-dueno': ['app_defect', false, 'owner', 'low'], 'ya-con-ficha': ['pricing', false, 'model', 'low'],
  });
  assert.equal(byKey['app-oficial'].natureReason, 'Motivo nuevo de app-oficial.');
  assert.equal(byKey['del-dueno'].natureReason, 'Motivo anterior de del-dueno.');
  // Evidence orders the list even when the most cited problem went down in priority.
  assert.deepEqual(view.clusters.map((cluster: any) => [cluster.semanticKey, cluster.researchPriority, cluster.independentOrigins]).slice(0, 2),
    [['ya-con-ficha', 'low', 4], ['app-oficial', 'medium', 3]]);
  assert.deepEqual(view.clusters.slice(2).map((cluster: any) => cluster.researchPriority), ['low', 'low', 'high']);
  // The four the model reviewed still say nothing about who can solve them: they wait for a verdict that does.
  assert.deepEqual(view.clusterTotals, { all: 5, needs: 2, defects: 3, ownerOnly: 0, solverPending: 4, ready: 1, covered: 0, inactive: 0 });

  // The problem that went up has its card; the one that went down keeps the card it had, with its new nature.
  assert.deepEqual(createdOpportunityIds, [byKey['app-oficial'].opportunityId]);
  assert.deepEqual(natureOf(await card(byKey['app-oficial'].opportunityId)), ['app_defect', true, 'medium']);
  const kept = await card(promoted.body.opportunityId);
  assert.deepEqual([kept.status, ...natureOf(kept), kept.signalEvidence.length], ['candidate', 'pricing', false, 'low', 4]);
  assert.deepEqual([byKey.precio.opportunityId, byKey['del-dueno'].opportunityId, byKey['sin-clasificar'].opportunityId], [null, null, null]);
  assert.equal((await cards()).filter(item => item.provenance?.realSignal).length, 2);
  assert.equal(model.calls.research, 0);
  // Both cards hold what their problem now says: nothing is left waiting for a later run.
  for (const id of [rises, carded]) assert.equal(app.signals.cardSyncPending(id), false);
  assert.deepEqual([price, plain, owned].map(id => app.signals.getCluster(id)!.opportunityId), [null, null, null]);

  // Only the chosen niches; a search recorded afterwards says it is a search.
  await context.post('/api/signals/niches', { id: 'facturas', name: 'Facturas', language: 'es', country: 'es', enabled: false });
  storedProblem(app, 'factura', 1, 'app_defect', { nicheId: 'facturas' });
  const planToken = (await get('/api/signals?brief=niches')).body.classificationPlan.token;
  const chosen = await post('/api/signals/reclassify', {
    scope: 'all', planToken, confirmAll: true, includeInactive: true, nicheIds: ['facturas'],
  });
  assert.equal(chosen.status, 202, chosen.body.error);
  await finishJobs(app);
  const later = await run();
  assert.deepEqual(later.runs.map((entry: any) => [entry.kind, entry.summary.kind]), [['search', 'search'], ['reclassify', 'reclassify'], ['reclassify', 'reclassify']]);
  assert.deepEqual([later.runs[1].summary.niches, later.runs[1].summary.clustersReviewed, later.runs[1].summary.includeInactive, reclassifications(model).length],
    [['facturas'], 1, true, 2]);
});

test('la reclasificación exige Claude disponible, respeta la barrera del piloto y rechaza peticiones inválidas antes de empezar', async t => {
  const context = await fixture(t);
  const { app, get, post, configure, onlyNiche, model } = context;
  await onlyNiche();
  const owned = storedProblem(app, 'del-dueno', 3, 'app_defect', { source: 'owner' });
  // Only the owner's: there is nothing a reclassification may touch.
  let refused = await post('/api/signals/reclassify', {});
  assert.deepEqual([refused.status, refused.body.error], [400, 'No queda ningún problema pendiente de revisar.']);
  const planToken = (await get('/api/signals')).body.classificationPlan.token;
  refused = await post('/api/signals/reclassify', { scope: 'all', confirmAll: true, includeInactive: true, planToken });
  assert.deepEqual([refused.status, refused.body.error], [400, 'No hay problemas que reclasificar.']);
  const due = storedProblem(app, 'del-modelo', 3, 'app_defect');

  // Nothing configured, then the pilot barrier: same gate as a search.
  refused = await post('/api/signals/reclassify', {});
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /clave de API/);
  await configure({ pilotEnabled: true });
  refused = await post('/api/signals/reclassify', {});
  assert.equal(refused.status, 400);
  assert.equal(refused.body.error, 'Durante el piloto de 5 USD se comprueba la vida y la memoria. Revisa sus resultados y desactiva el piloto en Configuración para reclasificar los problemas.');
  await configure({ pilotEnabled: false });

  for (const nicheIds of ['turnos', [], [7], ['../otro'], ['Con Mayúsculas'], Array.from({ length: 41 }, (_, index) => `n-${index}`), {}, 3]) {
    refused = await post('/api/signals/reclassify', { nicheIds });
    assert.deepEqual([refused.status, refused.body.error], [400, 'Elige entre 1 y 40 nichos válidos.'], JSON.stringify(nicheIds));
  }
  refused = await post('/api/signals/reclassify', { nicheIds: ['turnos', 'no-existe'] });
  assert.deepEqual([refused.status, refused.body.error], [400, 'El nicho «no-existe» no existe.']);
  await post('/api/signals/niches', { id: 'vacio', name: 'Vacío', language: 'es', country: 'es' });
  refused = await post('/api/signals/reclassify', { nicheIds: ['vacio'] });
  assert.deepEqual([refused.status, refused.body.error], [400, 'No queda ningún problema pendiente de revisar.']);

  const view = (await get('/api/signals')).body;
  assert.deepEqual([view.runs, view.running, view.runningKind, model.requests.length, app.snapshot().system.activeJobs], [[], false, null, 0, []]);
  assert.deepEqual([app.signals.getCluster(owned)!.natureSource, app.signals.getCluster(due)!.natureReason], ['owner', 'Motivo anterior de del-modelo.']);
  // With everything in place it starts; null means "all niches", as in a search.
  const accepted = await post('/api/signals/reclassify', { nicheIds: null });
  assert.equal(accepted.status, 202, accepted.body.error);
  await finishJobs(app);
  assert.deepEqual([(await get('/api/signals')).body.runs[0].summary.clustersReviewed, app.signals.getCluster(owned)!.natureSource], [1, 'owner']);
});

test('una reclasificación conserva el diagnóstico del conteo y deja intacto el presupuesto', async t => {
  const context = await fixture(t, { script: {
    classify: () => { throw new ClaudePreflightError('Anthropic está saturado. Inténtalo más tarde', { status: 529 }); },
  } });
  const { app, get, post, configure, onlyNiche } = context;
  await configure();
  await onlyNiche();
  const id = storedProblem(app, 'app-oficial', 1, 'app_defect');
  const before = (await get('/api/state')).body.budget;
  assert.equal((await post('/api/signals/reclassify', {})).status, 202);
  await finishJobs(app);
  const [run] = (await get('/api/signals')).body.runs;
  assert.equal(run.status, 'stopped');
  assert.equal(run.summary.stopReason, 'Reclasificación detenida. Anthropic está saturado. Inténtalo más tarde. No se envió ninguna petición de pago para este paso.');
  assert.deepEqual([run.summary.clustersDue, run.summary.clustersReviewed, run.summary.costUsd], [1, 0, 0]);
  assert.equal(app.signals.getCluster(id)!.natureReason, 'Motivo anterior de app-oficial.');
  const after = (await get('/api/state')).body.budget;
  assert.deepEqual([after.spentUsd, after.reservedUsd], [before.spentUsd, before.reservedUsd]);
});

test('la API distingue buscar de analizar y publica el ámbito real de cada pasada', async t => {
  for (const analysis of [false, true]) {
    const extraction = Promise.withResolvers<void>();
    const context = await fixture(t, { script: { extract: async () => { await extraction.promise; } } });
    const { app, configure, get, onlyNiche, paste, post } = context;
    await configure();
    await onlyNiche();
    await paste(COMPLAINTS[0]);
    await paste(COMPLAINTS[1]);
    try {
      const started = await post('/api/signals/run?brief=niches', { sources: analysis ? [] : ['manual'], maxItemsPerNiche: 1 });
      assert.equal(started.status, 202);
      assert.equal(started.body.runningKind, 'search');
      const expected = analysis
        ? { kind: 'analysis', phase: 'analyze', unit: 'items', total: 1, completed: 0, pending: 1, deferred: 1 }
        : { kind: 'search', phase: 'analyze', unit: 'niches', total: 1, completed: 0, pending: 1 };
      assert.deepEqual(started.body.jobProgress, expected);
      assert.deepEqual((await get('/api/signals?filter=all&limit=1')).body.jobProgress, expected);
    } finally { extraction.resolve(); }
    await finishJobs(app);
    const done = (await get('/api/signals')).body;
    assert.equal(done.jobProgress, null);
    assert.equal(done.runs[0].summary.itemsAnalyzed, 1);
    assert.equal(done.pendingItems, 1);
  }
});

test('el progreso de la reclasificación cuenta solo los veredictos guardados y se limpia al terminar', async t => {
  const first = Promise.withResolvers<void>();
  const second = Promise.withResolvers<void>();
  const arrived = Promise.withResolvers<void>();
  const context = await fixture(t, { script: {
    classify: async (material, _input, call) => {
      if (call === 2) arrived.resolve();
      await (call === 1 ? first.promise : second.promise);
      const { classifications } = reclassifying({})(material);
      return { classifications: call === 1 ? classifications.slice(1) : classifications };
    },
  } });
  const { app, configure, get, onlyNiche, post } = context;
  await configure();
  await onlyNiche();
  for (let index = 0; index < 31; index++) storedProblem(app, `progreso-${index}`, 1, 'app_defect');
  storedProblem(app, 'manual', 1, 'app_defect', { source: 'owner' });
  try {
    const started = await post('/api/signals/reclassify?brief=niches', {});
    assert.equal(started.status, 202);
    assert.deepEqual(started.body.reclassificationProgress, { total: 31, reviewed: 0, pending: 31 });
    first.resolve();
    await arrived.promise;
    const during = (await get('/api/signals?filter=all&limit=1')).body;
    assert.equal(during.runningKind, 'reclassify');
    assert.deepEqual(during.reclassificationProgress, { total: 31, reviewed: 29, pending: 2 });
  } finally { first.resolve(); second.resolve(); }
  await finishJobs(app);
  const done = (await get('/api/signals')).body;
  assert.equal(done.reclassificationProgress, null);
  assert.deepEqual([done.runs[0].summary.clustersDue, done.runs[0].summary.clustersReviewed], [31, 30]);
});

test('una reclasificación en curso ocupa el trabajo único de señales: ni búsqueda, ni otra reclasificación, ni correcciones hasta que termina', async t => {
  let release!: () => void;
  let gate: Promise<void> | null = null;
  const context = await fixture(t, { script: {
    extract: async () => { if (gate) await gate; return undefined; },
    classify: async material => { if (gate) await gate; return reclassifying({})(material); },
  } });
  const { app, get, post, configure, onlyNiche, paste, model } = context;
  await configure();
  await onlyNiche();
  const stored = storedProblem(app, 'app-oficial', 3, 'app_defect');
  assert.equal((await post('/api/signals/schedule', { schedule: 'daily' })).status, 200);

  gate = new Promise<void>(resolve => { release = resolve; });
  try {
    assert.equal((await post('/api/signals/reclassify', {})).status, 202);
    for (let attempt = 0; model.calls.classify < 1; attempt++) {
      assert.ok(attempt < 5000, 'la reclasificación no llegó a llamar al modelo');
      await new Promise(resolve => setImmediate(resolve));
    }
    const view = (await get('/api/signals')).body;
    assert.deepEqual([view.running, view.runningKind], [true, 'reclassify']);
    for (const path of ['/api/signals/run', '/api/signals/reclassify']) {
      const refused = await post(path, path.endsWith('run') ? { sources: [] } : {});
      assert.deepEqual([refused.status, refused.body.error], [400, 'Ya hay una reclasificación en curso.'], path);
    }
    const waits: [string, unknown, string][] = [
      [`/api/signals/clusters/${stored}/nature`, { nature: 'pricing', captive: false }, 'corregir la clasificación de un problema'],
      [`/api/signals/clusters/${stored}/promote`, {}, 'promover un problema'],
      ['/api/signals/clusters/retry-classification', {}, 'reintentar la clasificación'],
      ['/api/signals/items/retry', {}, 'reintentar los ítems con error'],
      ['/api/signals/niches/turnos/delete', {}, 'eliminar un nicho'],
      ['/api/signals/niches/defaults', { retire: true }, 'cambiar los nichos de ejemplo'],
    ];
    for (const [path, body, action] of waits) {
      const refused = await post(path, body);
      assert.deepEqual([refused.status, refused.body.error], [400, `Espera a que termine la reclasificación antes de ${action}.`], path);
    }
    // The daily schedule waits like for any other job, and never starts a reclassification of its own.
    assert.equal(await app.runScheduledSignals(), false);
    assert.equal(app.signals.getCluster(stored)!.nature, 'app_defect');
  } finally { release(); }
  await finishJobs(app);
  assert.deepEqual([(await get('/api/signals')).body.runs.map((run: any) => run.kind), reclassifications(model).length], [['reclassify'], 1]);

  // The other way round: a search in flight refuses the reclassification, with its own words.
  await paste(COMPLAINTS[0]);
  gate = new Promise<void>(resolve => { release = resolve; });
  try {
    assert.equal((await post('/api/signals/run', { sources: [] })).status, 202);
    for (let attempt = 0; model.calls.extract < 1; attempt++) {
      assert.ok(attempt < 5000, 'la extracción no llegó a empezar');
      await new Promise(resolve => setImmediate(resolve));
    }
    const view = (await get('/api/signals')).body;
    assert.deepEqual([view.running, view.runningKind], [true, 'search']);
    const refused = await post('/api/signals/reclassify', {});
    assert.deepEqual([refused.status, refused.body.error], [400, 'Ya hay una búsqueda de señales en curso.']);
    const waiting = await post(`/api/signals/clusters/${stored}/nature`, { nature: 'pricing', captive: false });
    assert.equal(waiting.body.error, 'Espera a que termine la búsqueda de señales antes de corregir la clasificación de un problema.');
  } finally { release(); }
  await finishJobs(app);
  assert.deepEqual([(await get('/api/signals')).body.runningKind, reclassifications(model).length], [null, 1]);
});

test('el cierre espera a la reclasificación, no paga ningún lote más y la deja registrada como detenida', async t => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const context = await fixture(t, { script: { classify: async material => { await gate; return reclassifying({ 'sube-0': ['unmet_need', false] })(material); } } });
  const { app, post, configure, onlyNiche, model, directory } = context;
  await configure();
  await onlyNiche();
  // Three origins put it in the first batch; it rises to high priority there.
  const rising = storedProblem(app, 'sube-0', 3, 'app_defect');
  for (let index = 0; index < 34; index++) storedProblem(app, `resto-${index}`, 1, 'pricing');
  try {
    assert.equal((await post('/api/signals/reclassify', {})).status, 202);
    while (model.calls.classify === 0) await new Promise(resolve => setImmediate(resolve));
    let closed = false;
    const closing = app.close().then(() => { closed = true; });
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(closed, false);
    release();
    await closing;
    assert.equal(closed, true);
  } finally { release(); }
  // The answer in flight was stored; the second batch was never paid for.
  assert.equal(model.calls.classify, 1);
  const restored = await createApplication({ dataDir: directory, tickEnabled: false, fetchImpl: offline, clientFactory: () => brain().client });
  try {
    const [run] = restored.signals.recentRuns(1);
    assert.deepEqual([run.kind, run.status, run.summary.clustersDue, run.summary.clustersReviewed, run.summary.clustersKept, run.summary.natureChanged], ['reclassify', 'stopped', 35, 30, 5, 30]);
    assert.match(String(run.summary.stopReason), /^Reclasificación detenida: El servidor se está cerrando\./);
    // The card could not be written while closing: one line says so, and the mark waits for the next run.
    assert.deepEqual([run.summary.opportunitiesCreated, (run.summary.errors as string[]).length], [0, 1]);
    assert.match((run.summary.errors as string[])[0], /Ficha de «Problema sube-0»: El servidor se está cerrando\. Las fichas pendientes se completan en la siguiente ejecución\.$/);
    assert.deepEqual([restored.signals.getCluster(rising)!.nature, restored.signals.getCluster(rising)!.opportunityId], ['unmet_need', null]);
    assert.equal(restored.signals.listClusters().filter(cluster => cluster.nature === 'pricing').length, 5);
    assert.deepEqual(restored.snapshot().system.activeJobs, []);
  } finally { await restored.close(); }
});

test('el cierre durante el último lote de un nicho deja una sola línea por las fichas que no pudo escribir', async t => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let waiting = false;
  const answers: Record<string, [string, boolean]> = Object.fromEntries(Array.from({ length: 9 }, (_, index) => [`sube-${index}`, ['unmet_need', false]]));
  const context = await fixture(t, { script: { classify: async material => {
    // 35 problems travel as 30 and 5: the batch of 5 is the last one of the first niche.
    if (material.clusters.length === 5) { waiting = true; await gate; }
    return reclassifying(answers)(material);
  } } });
  const { app, post, configure, onlyNiche, model, directory } = context;
  await configure();
  await onlyNiche();
  assert.equal((await post('/api/signals/niches', { id: 'facturas', name: 'Facturas', language: 'es', country: 'es' })).status, 200);
  // Three origins put the nine in the first batch; they rise to high priority and are due a card.
  const rising = Array.from({ length: 9 }, (_, index) => storedProblem(app, `sube-${index}`, 3, 'app_defect'));
  for (let index = 0; index < 26; index++) storedProblem(app, `resto-${index}`, 1, 'pricing');
  storedProblem(app, 'factura', 1, 'pricing', { nicheId: 'facturas' });
  try {
    assert.equal((await post('/api/signals/reclassify', {})).status, 202);
    while (!waiting) await new Promise(resolve => setImmediate(resolve));
    const closing = app.close();
    await new Promise(resolve => setTimeout(resolve, 10));
    release();
    await closing;
  } finally { release(); }
  // Both batches of the first niche were answered and stored; the second niche was never paid for.
  assert.equal(model.calls.classify, 2);
  const restored = await createApplication({ dataDir: directory, tickEnabled: false, fetchImpl: offline, clientFactory: () => brain().client });
  try {
    const [run] = restored.signals.recentRuns(1);
    // The first card's check against the tools that exist is a paid call refused while closing: the run ends there
    // and the second niche is not even started.
    assert.deepEqual([run.kind, run.status, run.summary.niches, run.summary.clustersDue, run.summary.clustersReviewed, run.summary.clustersKept],
      ['reclassify', 'stopped', ['turnos'], 36, 35, 1]);
    assert.deepEqual(run.summary.notes, ['Reclasificación detenida: 1 problema no llegó a revisarse y conserva su clasificación anterior.']);
    // No call had failed when the cards were due, and still it is one line, not nine.
    const errors = run.summary.errors as string[];
    assert.deepEqual([run.summary.opportunitiesCreated, errors.length], [0, 1], errors.join(' | '));
    assert.match(errors[0], /Ficha de «Problema sube-\d»: El servidor se está cerrando\. Las fichas pendientes se completan en la siguiente ejecución\.$/);
    // Nothing is lost: the nine keep their new nature and wait for their card.
    assert.deepEqual(rising.map(id => [restored.signals.getCluster(id)!.nature, restored.signals.getCluster(id)!.opportunityId]), rising.map(() => ['unmet_need', null]));
    assert.deepEqual(restored.snapshot().system.activeJobs, []);
  } finally { await restored.close(); }
});

test('una reclasificación en curso se detiene si Claude deja de estar disponible, y lo ya reclasificado llega a sus fichas', async t => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const context = await fixture(t, { script: { classify: async material => { await gate; return reclassifying({ 'sube-0': ['unmet_need', false] })(material); } } });
  const { app, get, post, configure, onlyNiche, model, cards } = context;
  await configure();
  await onlyNiche();
  const rising = storedProblem(app, 'sube-0', 3, 'app_defect');
  for (let index = 0; index < 34; index++) storedProblem(app, `resto-${index}`, 1, 'pricing');
  try {
    assert.equal((await post('/api/signals/reclassify', {})).status, 202);
    while (model.calls.classify === 0) await new Promise(resolve => setImmediate(resolve));
    // The pilot barrier goes up while the first batch is in flight: the second one is refused.
    await configure({ pilotEnabled: true });
  } finally { release(); }
  await finishJobs(app);
  const view = (await get('/api/signals')).body;
  const [run] = view.runs;
  assert.deepEqual([run.kind, run.status, run.summary.stopped, run.summary.clustersReviewed, run.summary.clustersKept, model.calls.classify], ['reclassify', 'stopped', true, 30, 5, 1]);
  assert.match(run.summary.stopReason, /^Reclasificación detenida: .*piloto.*reclasificar los problemas\. Lo ya reclasificado se conserva y el resto mantiene su clasificación anterior\.$/);
  // The problem that went up keeps its new nature, but its ficha is not born unchecked: checking it against the tools
  // that exist is a paid call, refused too. One line says so and the next run promotes it.
  assert.equal(run.summary.opportunitiesCreated, 0);
  assert.equal(run.summary.errors.length, 1);
  assert.match(run.summary.errors[0], /^\[Turnos\] Ficha de «Problema sube-0»: .*piloto.*\. Las fichas pendientes se completan en la siguiente ejecución\.$/);
  assert.deepEqual((await cards()).filter(item => item.provenance?.realSignal), []);
  assert.deepEqual([app.signals.getCluster(rising)!.nature, app.signals.getCluster(rising)!.opportunityId], ['unmet_need', null]);
});

test('la programación diaria no cuenta una reclasificación como última búsqueda ni lanza reclasificaciones', async t => {
  const context = await fixture(t);
  const { app, clock, get, post, configure, onlyNiche, model } = context;
  await configure();
  await onlyNiche();
  storedProblem(app, 'app-oficial', 3, 'app_defect');
  assert.equal((await post('/api/signals/schedule', { schedule: 'daily' })).status, 200);
  assert.equal(await app.runScheduledSignals(), true);
  await finishJobs(app);

  clock.now += 23 * HOUR;
  assert.equal((await post('/api/signals/reclassify', {})).status, 202);
  await finishJobs(app);
  let view = (await get('/api/signals')).body;
  assert.deepEqual(view.runs.map((run: any) => [run.kind, run.finishedAt]), [['reclassify', NOW + 23 * HOUR], ['search', NOW]]);
  // Starting it by hand is not an attempt of the schedule either.
  assert.equal(app.signals.getSetting('schedule.last_attempt'), String(NOW));
  // 23 hours since the last search: not yet.
  assert.equal(await app.runScheduledSignals(), false);
  clock.now += HOUR;
  // 24 hours since the last search, one since the reclassification: the search is due.
  assert.equal(await app.runScheduledSignals(), true);
  await finishJobs(app);
  view = (await get('/api/signals')).body;
  assert.deepEqual(view.runs.map((run: any) => run.kind), ['search', 'reclassify', 'search']);
  assert.equal(reclassifications(model).length, 1);

  // With no search on record, a reclassification alone does not hold the schedule back.
  app.storage.db.exec("DELETE FROM signal_runs WHERE kind = 'search'");
  app.storage.db.exec("DELETE FROM assay_operations WHERE kind = 'search'");
  app.signals.setSetting('schedule.last_attempt', '0');
  assert.equal(await app.runScheduledSignals(), true);
  await finishJobs(app);
  assert.deepEqual([(await get('/api/signals')).body.runs.map((run: any) => run.kind), reclassifications(model).length], [['search', 'reclassify'], 1]);
});

test('una reclasificación que falla fuera de la tubería queda registrada como reclasificación y no retrasa la búsqueda programada', async t => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const context = await fixture(t, { script: { classify: async (_material, input) => {
    if (input.purpose.startsWith('Señales: reclasificar')) await gate;
  } } });
  const { app, clock, get, post, configure, onlyNiche, model } = context;
  t.mock.method(console, 'error', () => {});
  await configure();
  await onlyNiche();
  // One origin: no card is due, so nothing reads the clock between the card step and the end of the run.
  storedProblem(app, 'app-oficial', 1, 'app_defect');
  assert.equal((await post('/api/signals/schedule', { schedule: 'daily' })).status, 200);
  assert.equal(await app.runScheduledSignals(), true);
  await finishJobs(app);
  clock.now += 24 * HOUR;

  // The clock fails once when the run closes its summary: the one place a reclassification throws instead of recording itself.
  let current = clock.now;
  let failing = false;
  Object.defineProperty(clock, 'now', { configurable: true, set: (value: number) => { current = value; },
    get: () => { if (failing) { failing = false; throw new Error('El reloj no responde.'); } return current; } });
  const listClusters = app.signals.listClusters.bind(app.signals);
  try {
    assert.equal((await post('/api/signals/reclassify', {})).status, 202);
    while (reclassifications(model).length === 0) await new Promise(resolve => setImmediate(resolve));
    // Listing the clusters of the niche is the last thing the card step does before the run reads the clock.
    app.signals.listClusters = (nicheId?: string) => { failing = true; return listClusters(nicheId); };
    release();
    await finishJobs(app);
  } finally { release(); app.signals.listClusters = listClusters; failing = false; }

  const view = (await get('/api/signals')).body;
  assert.deepEqual([view.running, view.runningKind, view.runs.map((run: any) => run.kind)], [false, null, ['reclassify', 'search']]);
  const [failed] = view.runs;
  assert.deepEqual([failed.status, failed.startedAt, failed.finishedAt], ['failed', NOW + 24 * HOUR, NOW + 24 * HOUR]);
  assert.deepEqual(failed.summary, { kind: 'reclassify', status: 'failed', errors: ['El reloj no responde.'], notes: [], costUsd: 0 });
  // Recorded as what it was: the last search is still the one of 24 hours ago, so the schedule owes one now.
  assert.equal(app.signals.recentRuns(1, 'search')[0].finishedAt, NOW);
  assert.equal(await app.runScheduledSignals(), true);
  await finishJobs(app);
  assert.deepEqual((await get('/api/signals')).body.runs.map((run: any) => run.kind), ['search', 'reclassify', 'search']);
  assert.equal(reclassifications(model).length, 1);
});

test('una base con ejecuciones anteriores a la reclasificación arranca y las muestra como búsquedas', async t => {
  const context = await fixture(t);
  const { app, directory } = context;
  await realCard(context);
  await app.close();
  // signal_runs exactly as the previous version created it.
  const db = new DatabaseSync(join(directory, 'world.sqlite'));
  db.exec('ALTER TABLE signal_runs DROP COLUMN held_ids; ALTER TABLE signal_runs DROP COLUMN kind');
  assert.deepEqual(db.prepare('PRAGMA table_info(signal_runs)').all().map(row => row.name), ['id', 'started_at', 'finished_at', 'status', 'summary']);
  db.exec("UPDATE signal_runs SET summary = json_remove(summary, '$.kind')");
  db.close();
  const restored = await createApplication({ dataDir: directory, tickEnabled: false, now: () => NOW, fetchImpl: offline, clientFactory: () => brain().client });
  try {
    const runs = restored.signals.overview().runs;
    assert.deepEqual(runs.map(run => [run.kind, run.status, run.summary.kind, run.summary.signals, run.summary.opportunitiesCreated]), [['search', 'completed', undefined, 3, 1]]);
    assert.equal(restored.signals.recentRuns(1, 'search').length, 1);
  } finally { await restored.close(); }
});

// ---- Third version of the rules: who can solve it (2026-11-15, section 6) ----

const solverOf = (item: any) => ['nature' in item ? item.nature : item.signalNature, item.captive, item.solver, item.researchPriority];

test('GET /api/signals dice de cada problema quién puede resolverlo y cuántas señales piden una herramienta o describen un apaño, y cuenta los que solo arregla su dueño', async t => {
  const context = await fixture(t);
  const { app, get, configure, onlyNiche, post, card } = context;
  await configure();
  await onlyNiche();
  const official = storedProblem(app, 'sin-citas', 4, 'unmet_need', { captive: true, solver: 'owner_only', kinds: ['request', 'request', 'request', 'complaint'] });
  const manual = storedProblem(app, 'cuadrante-a-mano', 2, 'unmet_need', { solver: 'third_party', kinds: ['workaround', 'request'] });
  const complaints = storedProblem(app, 'solo-quejas', 5, 'unmet_need', { solver: 'third_party' });
  const old = storedProblem(app, 'clasificado-antes', 3, 'missing_feature', { captive: true });
  const plain = storedProblem(app, 'sin-clasificar', 1, null);
  const view = (await get('/api/signals')).body;
  // The list follows the observed origins while each problem retains its own priority and demand counts.
  assert.deepEqual(view.clusters.map((cluster: any) => [cluster.semanticKey, ...solverOf(cluster), cluster.requestCount, cluster.workaroundCount, cluster.independentOrigins]), [
    ['solo-quejas', 'unmet_need', false, 'third_party', 'high', 0, 0, 5],
    ['sin-citas', 'unmet_need', true, 'owner_only', 'low', 3, 0, 4],
    ['clasificado-antes', 'missing_feature', true, null, 'high', 0, 0, 3],
    ['cuadrante-a-mano', 'unmet_need', false, 'third_party', 'high', 1, 1, 2],
    ['sin-clasificar', null, false, null, 'medium', 0, 0, 1],
  ]);
  assert.deepEqual(view.clusters.map((cluster: any) => cluster.id), [complaints, official, old, manual, plain]);
  // `ownerOnly` is part of `defects`; `solverPending` is what the model classified before it was asked.
  assert.deepEqual(view.clusterTotals, { all: 5, needs: 4, defects: 1, ownerOnly: 1, solverPending: 1, ready: 2, covered: 0, inactive: 0 });
  assert.deepEqual(view.funnel, { items: 15, itemsPending: 0, itemsIrrelevant: 0, itemsError: 0, signals: 15, signalsUnclustered: 0, problems: 5, problemsOwnerOnly: 1 });
  // The owner may still promote it by hand; the card says who can solve it and keeps its low priority.
  const promoted = await post(`/api/signals/clusters/${official}/promote`, {});
  assert.equal(promoted.status, 200, promoted.body.error);
  const created = await card(promoted.body.opportunityId);
  assert.deepEqual([...solverOf(created), created.status, created.eligibility.canInvestigate], ['unmet_need', true, 'owner_only', 'low', 'candidate', true]);
});

test('una búsqueda no promueve ni investiga sola lo que solo arregla su dueño, aunque sea una necesidad sin alternativa con el umbral cumplido', async t => {
  const context = await fixture(t, { script: { cluster: material => {
    const ids = material.signals.map((signal: any) => signal.signalId);
    return { assignments: [], newClusters: [
      { semanticKey: 'sin-citas', title: 'No hay citas', problem: 'No quedan citas en la oficina', signalIds: ids.slice(0, 3),
        nature: 'unmet_need', captive: true, solver: 'owner_only', natureReason: 'Solo la administración abre citas.' },
      { semanticKey: 'cuadrante-a-mano', title: 'Cuadrante a mano', problem: 'Rehacen el cuadrante a mano cada semana', signalIds: ids.slice(3),
        nature: 'unmet_need', captive: false, solver: 'third_party', natureReason: 'Lo llevan en una hoja impresa.' },
    ] };
  } } });
  const { configure, onlyNiche, paste, run, cards, model } = context;
  await configure();
  await onlyNiche();
  for (const text of COMPLAINTS) await paste(text);
  const view = await run({ sources: [], autoResearch: 3 });
  const byKey = Object.fromEntries(view.clusters.map((cluster: any) => [cluster.semanticKey, cluster]));
  assert.deepEqual([...solverOf(byKey['sin-citas']), byKey['sin-citas'].independentOrigins, byKey['sin-citas'].opportunityId], ['unmet_need', true, 'owner_only', 'low', 3, null]);
  assert.deepEqual(solverOf(byKey['cuadrante-a-mano']), ['unmet_need', false, 'third_party', 'high']);
  assert.deepEqual([view.runs[0].summary.opportunitiesCreated, view.runs[0].summary.lowPriorityHeld, view.runs[0].summary.clustersClassified], [1, 1, 2]);
  assert.deepEqual(view.clusterTotals, { all: 2, needs: 1, defects: 1, ownerOnly: 1, solverPending: 0, ready: 1, covered: 0, inactive: 0 });
  const real = (await cards()).filter(item => item.provenance?.realSignal);
  assert.deepEqual(real.map(item => [item.title, ...solverOf(item), item.status]), [['Cuadrante a mano', 'unmet_need', false, 'third_party', 'high', 'researched']]);
  assert.equal(model.calls.research, 1);
});

test('la corrección de naturaleza acepta además «solver»: lo guarda como palabra del dueño, lo lleva a la ficha y el modelo no lo pisa', async t => {
  const context = await fixture(t);
  const { configure, post, get, card, model, app } = context;
  const id = await realCard(context);
  const [cluster] = (await get('/api/signals')).body.clusters;
  assert.deepEqual([...solverOf(cluster), cluster.natureSource], ['unmet_need', false, null, 'high', 'model']);
  const route = `/api/signals/clusters/${cluster.id}/nature`;
  const paidCalls = model.requests.length;

  const marked = await post(route, { nature: 'unmet_need', captive: true, solver: 'owner_only' });
  assert.equal(marked.status, 200, marked.body.error);
  // Same answer as before, with the new field on the cluster, in the list and in the counts.
  assert.deepEqual([...solverOf(marked.body.cluster), marked.body.cluster.natureSource, marked.body.cluster.opportunityId], ['unmet_need', true, 'owner_only', 'low', 'owner', id]);
  assert.deepEqual(solverOf(marked.body.clusters[0]), ['unmet_need', true, 'owner_only', 'low']);
  assert.deepEqual(marked.body.clusterTotals, { all: 1, needs: 0, defects: 1, ownerOnly: 1, solverPending: 0, ready: 0, covered: 0, inactive: 0 });
  assert.equal(marked.body.funnel.problemsOwnerOnly, 1);
  // The card learns it in the same request.
  assert.deepEqual(solverOf(await card(id)), ['unmet_need', true, 'owner_only', 'low']);
  assert.equal(app.signals.cardSyncPending(cluster.id), false);

  // Without the field the stored solver stays: the panel of before keeps working.
  const kept = await post(route, { nature: 'missing_feature', captive: true });
  assert.deepEqual(solverOf(kept.body.cluster), ['missing_feature', true, 'owner_only', 'low']);
  assert.deepEqual(solverOf(await card(id)), ['missing_feature', true, 'owner_only', 'low']);
  const opened = await post(route, { nature: 'missing_feature', captive: true, solver: 'third_party' });
  assert.deepEqual(solverOf(opened.body.cluster), ['missing_feature', true, 'third_party', 'high']);
  assert.deepEqual(solverOf(await card(id)), ['missing_feature', true, 'third_party', 'high']);
  // Null takes it back to "nobody has decided", which counts like a third party.
  const cleared = await post(route, { nature: 'missing_feature', captive: true, solver: null });
  assert.deepEqual([...solverOf(cleared.body.cluster), cleared.body.clusterTotals.ownerOnly], ['missing_feature', true, null, 'high', 0]);
  assert.deepEqual(solverOf(await card(id)), ['missing_feature', true, null, 'high']);

  for (const solver of ['owner', 'OWNER_ONLY', '', 'dueño', 1, true, ['owner_only'], { value: 'owner_only' }, "owner_only'; DROP TABLE signal_clusters; --"]) {
    const refused = await post(route, { nature: 'pricing', captive: false, solver });
    assert.equal(refused.status, 400, JSON.stringify(solver));
    assert.match(refused.body.error, /«solver» no es válido\. Usa third_party u owner_only\./);
  }
  assert.deepEqual(solverOf((await get('/api/signals')).body.clusters[0]), ['missing_feature', true, null, 'high']);
  assert.equal(model.requests.length, paidCalls, 'corregir es gratis: no llama al modelo');

  // The model never overrides the owner, solver included: neither a search nor a reclassification moves it.
  await post(route, { nature: 'unmet_need', captive: true, solver: 'third_party' });
  await context.paste(COMPLAINTS[3]);
  const searched = await context.run();
  assert.deepEqual([...solverOf(searched.clusters[0]), searched.clusters[0].natureSource, searched.clusters[0].signalCount], ['unmet_need', true, 'third_party', 'high', 'owner', 4]);
  const refused = await post('/api/signals/reclassify', {});
  assert.deepEqual([refused.status, refused.body.error], [400, 'No queda ningún problema pendiente de revisar.']);
  assert.deepEqual([model.calls.classify, ...solverOf(await card(id))], [0, 'unmet_need', true, 'third_party', 'high']);
});

test('POST /api/signals/reclassify deja la base en reglas v3: las fichas ya promovidas bajan de prioridad y el resumen cuenta lo que pasa a su dueño', async t => {
  const context = await fixture(t, { script: { classify: reclassifying({
    'sin-citas': ['unmet_need', true, 'owner_only'], 'clave-no-entra': ['missing_feature', true, 'owner_only'], 'cuadrante-a-mano': ['unmet_need', false, 'third_party'],
  }) } });
  const { app, get, post, configure, onlyNiche, card, model } = context;
  await configure();
  await onlyNiche();
  // As the real database is today: classified by the second version, nothing says who can solve it, and the top is the administration's.
  const official = storedProblem(app, 'sin-citas', 4, 'unmet_need', { captive: true });
  const login = storedProblem(app, 'clave-no-entra', 3, 'missing_feature', { captive: true });
  const manual = storedProblem(app, 'cuadrante-a-mano', 3, 'unmet_need', { kinds: ['workaround', 'request', 'complaint'] });
  const owned = storedProblem(app, 'del-dueno', 3, 'unmet_need', { captive: true, source: 'owner' });
  const cardIds: Record<string, string> = {};
  for (const [key, id] of Object.entries({ official, login, manual, owned })) {
    const promoted = await post(`/api/signals/clusters/${id}/promote`, {});
    assert.equal(promoted.status, 200, promoted.body.error);
    cardIds[key] = promoted.body.opportunityId;
  }
  for (const id of Object.values(cardIds)) assert.deepEqual(solverOf(await card(id)).slice(2), [null, 'high']);
  let view = (await get('/api/signals')).body;
  assert.deepEqual(view.clusterTotals, { all: 4, needs: 4, defects: 0, ownerOnly: 0, solverPending: 3, ready: 4, covered: 0, inactive: 0 });

  const accepted = await post('/api/signals/reclassify', {});
  assert.equal(accepted.status, 202, accepted.body.error);
  await finishJobs(app);
  view = (await get('/api/signals')).body;
  const [recorded] = view.runs;
  assert.deepEqual([recorded.kind, recorded.status], ['reclassify', 'completed']);
  const { clustersDue, clustersReviewed, natureChanged, captiveChanged, solverDecided, ownerOnly, priorityRaised, priorityLowered, opportunitiesCreated, opportunitiesUpdated, lowPriorityHeld } = recorded.summary;
  assert.deepEqual({ clustersDue, clustersReviewed, natureChanged, captiveChanged, solverDecided, ownerOnly, priorityRaised, priorityLowered, opportunitiesCreated, opportunitiesUpdated, lowPriorityHeld },
    { clustersDue: 3, clustersReviewed: 3, natureChanged: 0, captiveChanged: 0, solverDecided: 3, ownerOnly: 2, priorityRaised: 0, priorityLowered: 2, opportunitiesCreated: 0, opportunitiesUpdated: 3, lowPriorityHeld: 0 });
  assert.deepEqual([...recorded.summary.updatedOpportunityIds].sort(), [cardIds.official, cardIds.login, cardIds.manual].sort());
  assert.equal(model.calls.classify, 1);

  // The revised solver and priority are stored independently of the visible evidence count.
  assert.deepEqual(view.clusters.map((cluster: any) => [cluster.semanticKey, ...solverOf(cluster), cluster.natureSource]), [
    ['sin-citas', 'unmet_need', true, 'owner_only', 'low', 'model'],
    ['cuadrante-a-mano', 'unmet_need', false, 'third_party', 'high', 'model'],
    ['del-dueno', 'unmet_need', true, null, 'high', 'owner'],
    ['clave-no-entra', 'missing_feature', true, 'owner_only', 'low', 'model'],
  ]);
  assert.deepEqual(view.clusterTotals, { all: 4, needs: 2, defects: 2, ownerOnly: 2, solverPending: 0, ready: 2, covered: 0, inactive: 0 });
  assert.deepEqual([view.funnel.problems, view.funnel.problemsOwnerOnly], [4, 2]);
  // The cards already promoted say the same as their problems, in /api/state.
  assert.deepEqual(solverOf(await card(cardIds.official)), ['unmet_need', true, 'owner_only', 'low']);
  assert.deepEqual(solverOf(await card(cardIds.login)), ['missing_feature', true, 'owner_only', 'low']);
  assert.deepEqual(solverOf(await card(cardIds.manual)), ['unmet_need', false, 'third_party', 'high']);
  assert.deepEqual(solverOf(await card(cardIds.owned)), ['unmet_need', true, null, 'high']);
  // A lowered card keeps its place among the cards, its quotes and its status: only the owner dismisses.
  const lowered = await card(cardIds.official);
  assert.deepEqual([lowered.status, lowered.signalEvidence.length, lowered.eligibility.canInvestigate], ['candidate', 4, true]);
  for (const id of [official, login, manual]) assert.equal(app.signals.cardSyncPending(id), false);
});

test('una investigación que concluye que solo lo resuelve su dueño no deja la ficha lista para una idea, y guarda el motivo', async t => {
  const reason = 'Solo la administración puede abrir más citas; una app ajena no crea plazas.';
  const answer = (patch: Record<string, unknown>) => ({ summary: 'Hay quejas documentadas.', alternatives: [], uncertainties: [], counterEvidence: [],
    nextTest: 'Entrevistar a cinco personas.', recommendation: 'explore', decisiveEvidence: RESEARCH_GAP, ...patch });
  let reply: Record<string, unknown> = answer({ addressable: false, addressableReason: reason });
  const context = await fixture(t, { script: { research: () => reply } });
  const { app, post, card, model } = context;
  const id = await realCard(context);
  const first = await post(`/api/opportunities/${id}/research`, {});
  assert.equal(first.status, 202, first.body.error);
  await finishJobs(app);
  let now = await card(id);
  // «explore» was proposed and withheld: the card stays under observation, never «researched».
  assert.deepEqual([now.status, now.research.recommendation, now.research.addressable, now.research.addressableReason, now.research.exploreWithheld, now.resolutionSuggested],
    ['observing', 'insufficient_evidence', false, reason, true, false]);
  assert.deepEqual([now.eligibility.canIdea, now.eligibility.canPrototype, now.eligibility.canInvestigate], [false, false, true]);
  assert.equal(now.eligibility.ideaBlockedReason, 'La investigación concluye que solo lo arregla su dueño: un producto independiente no lo quita.');
  const idea = await post(`/api/opportunities/${id}/idea`, {});
  assert.equal(idea.status, 400);
  assert.match(idea.body.error, /solo lo arregla su dueño/);
  assert.equal(model.calls.idea, 0);
  // The system prompt of a real-signal research asks the question.
  assert.match(model.requests.find(request => request.stage === 'research')!.input.system, /Quién puede resolverlo/);

  // Researching again with an addressable answer opens the idea stage; the earlier report goes to the history.
  reply = answer({ addressable: true, addressableReason: 'El cuadrante se rehace a mano cada semana.' });
  const second = await post(`/api/opportunities/${id}/research`, {});
  assert.equal(second.status, 202, second.body.error);
  await finishJobs(app);
  now = await card(id);
  assert.deepEqual([now.status, now.research.recommendation, now.research.addressable, 'exploreWithheld' in now.research, now.eligibility.canIdea],
    ['researched', 'explore', true, false, true]);
  assert.equal(now.reviewHistory.at(-1).researchSnapshot.addressable, false);

  // An answer without the field is a report like the ones already stored: no data, verdict as given.
  reply = answer({});
  await post(`/api/opportunities/${id}/research`, {});
  await finishJobs(app);
  now = await card(id);
  assert.deepEqual([now.status, now.research.recommendation, 'addressable' in now.research, 'addressableReason' in now.research, now.eligibility.canIdea], ['researched', 'explore', false, false, true]);
});

// ---- Reddit source (2026-11-15) -----------------------------------------------

const REDDIT_ID = 'id-de-prueba-123';
const REDDIT_SECRET = ['secreto', 'de', 'prueba', '456'].join('-');
const REDDIT_TOKEN = 'TOKEN-en-memoria-789';
const REDDIT_BASIC = Buffer.from(`${REDDIT_ID}:${REDDIT_SECRET}`).toString('base64');
const REDDIT_LEAKS = new RegExp([REDDIT_ID, REDDIT_SECRET, REDDIT_TOKEN, REDDIT_BASIC].join('|'));

/** A stand-in Reddit that records what it is sent. Any other host fails the test. */
function redditFetch(options: { token?: () => Response; search?: () => Response } = {}) {
  const calls: { url: URL; init: any }[] = [];
  const fetchImpl = (async (input: any, init: any) => {
    const url = new URL(String(input));
    calls.push({ url, init });
    if (url.hostname === 'www.reddit.com' && url.pathname === '/api/v1/access_token') {
      return options.token ? options.token() : new Response(JSON.stringify({ access_token: REDDIT_TOKEN, token_type: 'bearer', expires_in: 3600, scope: '*' }));
    }
    if (url.hostname === 'oauth.reddit.com' && url.pathname === '/search') {
      if (options.search) return options.search();
      const posts = [['p1', 'Ana_Encargada', COMPLAINTS[0]], ['p2', 'bar_owner_77', COMPLAINTS[1]], ['p3', 'TercerAutor', COMPLAINTS[2]]];
      return new Response(JSON.stringify({ kind: 'Listing', data: { after: null, children: posts.map(([id, author, title]) => ({ kind: 't3', data: {
        id, subreddit: 'spain', title, selftext: '', author, permalink: `/r/spain/comments/${id}/turnos/`, created_utc: 1762000000, over_18: false,
      } })) } }), { headers: { 'x-ratelimit-remaining': '99.0', 'x-ratelimit-reset': '500' } });
    }
    throw new Error(`este test no debe abrir ${url.hostname}`);
  }) as typeof fetch;
  return { fetchImpl, calls };
}

/** Everything the process prints while `work` runs, so a test can check that no secret is among it. */
async function capturingConsole<T>(work: () => Promise<T>): Promise<{ result: T; printed: string }> {
  const original = { log: console.log, error: console.error, warn: console.warn, info: console.info, debug: console.debug };
  const lines: string[] = [];
  const capture = (...parts: unknown[]) => { lines.push(parts.map(part => typeof part === 'string' ? part : JSON.stringify(part)).join(' ')); };
  Object.assign(console, { log: capture, error: capture, warn: capture, info: capture, debug: capture });
  try { return { result: await work(), printed: lines.join('\n') }; } finally { Object.assign(console, original); }
}

test('las credenciales de Reddit se guardan en la configuración privada, activan la fuente y nunca vuelven en ninguna respuesta', async t => {
  const { get, post, directory } = await fixture(t);
  const seen: unknown[] = [];
  const send = async (body: unknown) => { const result = await post('/api/settings', body); seen.push(result.body); return result; };
  const reddit = async () => { const signals = (await get('/api/signals')).body; const state = (await get('/api/state')).body; seen.push(signals, state); return [signals.sources.reddit, state.connection.redditConfigured]; };
  const saved = () => readFileSync(join(directory, 'settings.json'), 'utf8');

  assert.deepEqual(await reddit(), [{ available: false, reason: REDDIT_MISSING, via: null }, false]);
  // One of the two alone is refused, saying which one is missing, and nothing is saved: half a pair would read
  // as «sin configurar» with no way to clear it.
  const halves: [Record<string, unknown>, string][] = [
    [{ redditClientId: `  ${REDDIT_ID}  ` }, 'el secreto'], [{ redditClientSecret: REDDIT_SECRET }, 'el identificador'],
    [{ redditClientId: REDDIT_ID, redditClientSecret: '' }, 'el secreto'], [{ redditClear: true, redditClientSecret: REDDIT_SECRET }, 'el identificador'],
  ];
  for (const [body, missing] of halves) {
    const half = await send({ lifeModel: LIFE_MODEL, ...body });
    assert.equal(half.status, 400, JSON.stringify(body));
    assert.equal(half.body.error, `Reddit necesita los dos datos: falta ${missing} de la aplicación.`);
    assert.deepEqual(await reddit(), [{ available: false, reason: REDDIT_MISSING, via: null }, false]);
  }
  assert.equal(existsSync(join(directory, 'settings.json')) && /reddit/i.test(saved()), false);
  assert.equal((await send({ redditClientId: `  ${REDDIT_ID}  `, redditClientSecret: REDDIT_SECRET })).status, 200);
  assert.deepEqual(await reddit(), [{ available: true, reason: null, via: 'oauth' }, true]);
  // Reading Reddit is free: it does not wait for the Claude key, the cycle or the pilot, unlike the web scout.
  assert.equal(seen.at(-2) && (seen.at(-2) as any).sources.web_scout.available, false);

  // Saved like the API key: in the private file, readable only by the owner, trimmed.
  assert.deepEqual([JSON.parse(saved()).redditClientId, JSON.parse(saved()).redditClientSecret], [REDDIT_ID, REDDIT_SECRET]);
  // Windows uses ACLs inherited from the user profile. The mode bits below are POSIX-only.
  if (process.platform !== 'win32') assert.equal(statSync(join(directory, 'settings.json')).mode & 0o777, 0o600);
  // An empty or missing field keeps what is saved, as the settings form sends them when left blank.
  for (const body of [{ redditClientId: '', redditClientSecret: '' }, { redditClientId: null, redditClientSecret: null }, { lifeModel: LIFE_MODEL }, { redditClear: false }]) {
    assert.equal((await send(body)).status, 200, JSON.stringify(body));
    assert.deepEqual(await reddit(), [{ available: true, reason: null, via: 'oauth' }, true]);
  }

  // Invalid values are refused whole, without echoing them, and change nothing.
  const invalid: [Record<string, unknown>, RegExp][] = [
    [{ redditClientId: 'con espacios dentro' }, /^El identificador de la aplicación de Reddit no tiene un formato válido\.$/],
    [{ redditClientId: 'usuario:conDosPuntos' }, /^El identificador de la aplicación/],
    [{ redditClientId: 'corto' }, /^El identificador de la aplicación/],
    [{ redditClientId: 7 }, /^El identificador de la aplicación/],
    [{ redditClientId: 'x'.repeat(201) }, /^El identificador de la aplicación/],
    [{ redditClientSecret: 'secreto con espacios' }, /^El secreto de la aplicación de Reddit no tiene un formato válido\.$/],
    [{ redditClientSecret: ['lista'] }, /^El secreto de la aplicación/],
    [{ redditClientSecret: 'salto\ndelinea' }, /^El secreto de la aplicación/],
    [{ redditClientId: 'otro-identificador-valido', redditClientSecret: 'mal secreto' }, /^El secreto de la aplicación/],
    [{ redditClear: 'sí' }, /redditClear/],
  ];
  for (const [body, expected] of invalid) {
    const result = await send(body);
    assert.equal(result.status, 400, JSON.stringify(body));
    assert.match(result.body.error, expected);
    assert.deepEqual([JSON.parse(saved()).redditClientId, JSON.parse(saved()).redditClientSecret], [REDDIT_ID, REDDIT_SECRET]);
  }

  // Replacing one keeps the other; clearing removes both.
  assert.equal((await send({ redditClientSecret: 'otro-secreto-de-prueba' })).status, 200);
  assert.deepEqual([JSON.parse(saved()).redditClientId, JSON.parse(saved()).redditClientSecret], [REDDIT_ID, 'otro-secreto-de-prueba']);
  assert.equal((await send({ redditClear: true })).status, 200);
  assert.deepEqual(await reddit(), [{ available: false, reason: REDDIT_MISSING, via: null }, false]);
  assert.deepEqual(Object.keys(JSON.parse(saved())).filter(key => /reddit/i.test(key)), []);
  // Clearing and setting in one request leaves the new ones.
  assert.equal((await send({ redditClear: true, redditClientId: REDDIT_ID, redditClientSecret: REDDIT_SECRET })).status, 200);
  assert.deepEqual(await reddit(), [{ available: true, reason: null, via: 'oauth' }, true]);

  // No response, at any point, carried a value: only whether they are configured.
  assert.ok(seen.length > 30);
  assert.equal(/id-de-prueba-123|secreto-de-prueba-456|otro-secreto-de-prueba|otro-identificador-valido|conDosPuntos/.test(JSON.stringify(seen)), false);
  assert.equal((await get('/data/settings.json')).status, 404);
});

test('las variables de entorno REDDIT_CLIENT_ID y REDDIT_CLIENT_SECRET valen como alternativa, y lo guardado en Configuración manda', async t => {
  t.after(() => { delete process.env.REDDIT_CLIENT_ID; delete process.env.REDDIT_CLIENT_SECRET; });
  const reddit = redditFetch();
  const { get, post, configure, onlyNiche, run, directory } = await fixture(t, { fetchImpl: reddit.fetchImpl });
  process.env.REDDIT_CLIENT_ID = 'id-del-entorno-000';
  assert.equal((await get('/api/signals')).body.sources.reddit.reason, 'Falta el secreto de la aplicación de Reddit.');
  process.env.REDDIT_CLIENT_SECRET = 'secreto-del-entorno-000';
  const signals = (await get('/api/signals')).body;
  const state = (await get('/api/state')).body;
  assert.deepEqual([signals.sources.reddit, state.connection.redditConfigured], [{ available: true, reason: null, via: 'oauth' }, true]);
  assert.equal(/del-entorno-000/.test(JSON.stringify([signals, state])), false);

  await configure();
  await onlyNiche({ redditQueries: ['cambiar turnos'] });
  await run({ sources: ['reddit'] });
  const basic = () => Buffer.from(String(reddit.calls.findLast(call => call.url.hostname === 'www.reddit.com')!.init.headers.authorization).replace(/^Basic /, ''), 'base64').toString('utf8');
  assert.equal(basic(), 'id-del-entorno-000:secreto-del-entorno-000');
  // The environment is never copied into the private file.
  assert.equal(/del-entorno-000/.test(readFileSync(join(directory, 'settings.json'), 'utf8')), false);
  // What the owner saves in Configuración wins over the environment, field by field.
  assert.equal((await post('/api/settings', { redditClientSecret: REDDIT_SECRET })).status, 200);
  await run({ sources: ['reddit'] });
  assert.equal(basic(), `id-del-entorno-000:${REDDIT_SECRET}`);
});

test('una búsqueda con Reddit usa las credenciales guardadas, crea la ficha y no deja secretos en respuestas, registro, base ni consola', async t => {
  const reddit = redditFetch();
  const { app, get, post, configure, onlyNiche, model, directory, cards } = await fixture(t, { fetchImpl: reddit.fetchImpl });
  await configure({ redditClientId: REDDIT_ID, redditClientSecret: REDDIT_SECRET });
  await onlyNiche({ redditQueries: ['subreddit:spain "cambiar turnos"', '"alguna app para" turnos'] });
  const bodies: unknown[] = [];
  const { printed } = await capturingConsole(async () => {
    const accepted = await post('/api/signals/run', { nicheIds: ['turnos'], sources: ['reddit'] });
    assert.equal(accepted.status, 202, accepted.body.error);
    bodies.push(accepted.body);
    await finishJobs(app);
  });
  const view = (await get('/api/signals')).body;
  const state = (await get('/api/state')).body;
  bodies.push(view, state);

  // One token for the run, then one search per query, with the saved credentials and the fixed user agent.
  assert.deepEqual(reddit.calls.map(call => `${call.init.method} ${call.url.hostname}${call.url.pathname}`),
    ['POST www.reddit.com/api/v1/access_token', 'GET oauth.reddit.com/search', 'GET oauth.reddit.com/search']);
  assert.equal(reddit.calls[0].init.headers.authorization, `Basic ${REDDIT_BASIC}`);
  assert.deepEqual(reddit.calls.slice(1).map(call => [call.url.searchParams.get('q'), call.init.headers.authorization]),
    [['subreddit:spain "cambiar turnos"', `Bearer ${REDDIT_TOKEN}`], ['"alguna app para" turnos', `Bearer ${REDDIT_TOKEN}`]]);
  assert.ok(reddit.calls.every(call => call.init.headers['user-agent'] === 'assay-local/1.0'));

  const summary = view.runs[0].summary;
  assert.deepEqual([view.runs[0].status, summary.sources, summary.itemsBySource.reddit, summary.signals, summary.opportunitiesCreated, summary.errors],
    ['completed', ['reddit'], 3, 3, 1, []]);
  // Downloading cost nothing: the run only paid for extracting and grouping.
  assert.deepEqual([model.calls.extract, model.calls.cluster, model.calls.scout], [1, 1, 0]);
  assert.ok(Math.abs(summary.costUsd - 0.002) < 1e-9);
  const [cluster] = view.clusters;
  assert.deepEqual([cluster.signalCount, cluster.independentOrigins, cluster.signals.every((signal: any) => signal.source === 'reddit' && /^reddit:[0-9a-f]{64}$/.test(signal.originKey))], [3, 3, true]);
  const card = (await cards()).find(item => item.id === cluster.opportunityId);
  assert.equal(card.signalEvidence.length, 3);
  assert.ok(card.signalEvidence.every((evidence: any) => evidence.source === 'reddit' && evidence.url.startsWith('https://www.reddit.com/r/spain/comments/')));
  assert.match(card.limitations[0], /\(publicaciones de Reddit\)/);

  // Neither a credential, nor the token, nor a user name, anywhere a person or a log could read it.
  using db = new DatabaseSync(join(directory, 'world.sqlite'), { readOnly: true });
  const stored = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map(row => JSON.stringify(db.prepare(`SELECT * FROM ${row.name}`).all()));
  for (const text of [JSON.stringify(bodies), printed, ...stored]) {
    assert.equal(REDDIT_LEAKS.test(text), false);
    assert.equal(/ana_encargada|bar_owner_77|tercerautor/i.test(text), false);
  }
});

test('si Reddit rechaza las credenciales la búsqueda termina con una nota, y sin credenciales sigue con las demás fuentes', async t => {
  const reddit = redditFetch({ token: () => new Response('{"message":"Unauthorized","error":401}', { status: 401 }) });
  const { app, get, post, configure, onlyNiche, paste } = await fixture(t, { fetchImpl: reddit.fetchImpl });
  await configure({ redditClientId: REDDIT_ID, redditClientSecret: REDDIT_SECRET });
  await onlyNiche({ redditQueries: ['cambiar turnos', 'cuadrante'] });
  for (const text of COMPLAINTS.slice(0, 3)) await paste(text);
  const bodies: unknown[] = [];
  const launch = async () => {
    const accepted = await post('/api/signals/run', { nicheIds: ['turnos'], sources: ['reddit'] });
    assert.equal(accepted.status, 202, accepted.body.error);
    await finishJobs(app);
    const view = (await get('/api/signals')).body;
    bodies.push(accepted.body, view);
    return view;
  };
  const { result: rejected, printed } = await capturingConsole(launch);
  // The pasted complaints are still analysed and promoted: a refused source does not stop the run.
  assert.deepEqual([rejected.runs[0].status, rejected.runs[0].summary.itemsBySource.reddit, rejected.runs[0].summary.signals, rejected.runs[0].summary.opportunitiesCreated],
    ['completed', 0, 3, 1]);
  assert.deepEqual(rejected.runs[0].summary.notes.filter((note: string) => /Reddit/.test(note)),
    ['[Turnos] Reddit: Reddit rechazó las credenciales (HTTP 401); revisa el identificador y el secreto en Configuración.']);
  assert.deepEqual(reddit.calls.map(call => call.url.hostname), ['www.reddit.com']);
  // The source still shows as available: the credentials are there, and the run says Reddit refused them.
  assert.deepEqual(rejected.sources.reddit, { available: true, reason: null, via: 'oauth' });

  // Without credentials nothing is sent to Reddit at all, and the run says why once.
  assert.equal((await post('/api/settings', { redditClear: true })).status, 200);
  const { result: missing } = await capturingConsole(launch);
  assert.equal(reddit.calls.length, 1);
  assert.deepEqual([missing.runs[0].status, missing.runs[0].summary.notes.filter((note: string) => /Reddit/.test(note))],
    ['completed', ['[Turnos] Reddit: falta OpenCLI o las credenciales de una aplicación de Reddit (Configuración).']]);
  assert.deepEqual(missing.sources.reddit, { available: false, reason: REDDIT_MISSING, via: null });
  assert.equal(REDDIT_LEAKS.test(JSON.stringify(bodies) + printed), false);
});

// ---- Reddit through OpenCLI (2026-11-15) --------------------------------------

/** A file where OpenCLI would be, and a stand-in for running it: three posts by three people unless the test says otherwise. */
async function openCliStandIn(t: any) {
  const folder = await mkdtemp(join(tmpdir(), 'ideas-opencli-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const path = join(folder, 'opencli');
  await writeFile(path, '#!/usr/bin/env node\n');
  const orders: string[][] = [];
  const waits: number[] = [];
  const posts = [['p1', 'Ana_Encargada', COMPLAINTS[0]], ['p2', 'bar_owner_77', COMPLAINTS[1]], ['p3', 'u/TercerAutor', COMPLAINTS[2]]];
  const state: { answer: (args: readonly string[], options: any) => unknown } = { answer: () => ({ ok: true, data: posts.map(([id, author, title]) => ({
    id, title, subreddit: 'r/spain', author, score: 5, comments: 2, url: `https://www.reddit.com/r/spain/comments/${id}/turnos/`, created_utc: 1762000000,
    selftext: '', post_hint: '', url_overridden_by_dest: '', preview_image_url: '', gallery_urls: [] })) }) };
  const exec = async (_file: string, args: readonly string[], options: any) => {
    orders.push([...args]);
    const body: any = await state.answer(args, options);
    return { code: body?.ok === true ? 0 : 1, stdout: `Extension update available\n${JSON.stringify(body)}\n`, stderr: '', timedOut: false, failure: null };
  };
  return { path, orders, waits, state, openCli: { path, exec, sleep: async (milliseconds: number) => { waits.push(milliseconds); } } };
}

test('sin credenciales Reddit está disponible si OpenCLI está instalado, la respuesta dice por dónde busca y las credenciales mandan', async t => {
  t.after(() => { delete process.env.REDDIT_CLIENT_ID; });
  const cli = await openCliStandIn(t);
  const { get, post } = await fixture(t, { openCli: cli.openCli });
  const reddit = async () => [(await get('/api/signals')).body.sources.reddit, (await get('/api/state')).body.connection.redditVia, (await get('/api/state')).body.connection.redditConfigured];
  assert.deepEqual(await reddit(), [{ available: true, reason: null, via: 'opencli' }, 'opencli', false]);
  // Half a pair of credentials is no credentials: the search still goes through Chrome.
  process.env.REDDIT_CLIENT_ID = 'id-del-entorno-000';
  assert.deepEqual(await reddit(), [{ available: true, reason: null, via: 'opencli' }, 'opencli', false]);
  delete process.env.REDDIT_CLIENT_ID;
  assert.equal((await post('/api/settings', { redditClientId: REDDIT_ID, redditClientSecret: REDDIT_SECRET })).status, 200);
  assert.deepEqual(await reddit(), [{ available: true, reason: null, via: 'oauth' }, 'oauth', true]);
  assert.equal((await post('/api/settings', { redditClear: true })).status, 200);
  assert.deepEqual(await reddit(), [{ available: true, reason: null, via: 'opencli' }, 'opencli', false]);
  // Uninstalled while Assay runs: the very next answer says what is missing, in one line.
  await rm(cli.path);
  assert.deepEqual(await reddit(), [{ available: false, reason: REDDIT_MISSING, via: null }, null, false]);
  // Asking where it is never starts it.
  assert.deepEqual(cli.orders, []);

  // Not installed, or given as a folder or as a relative path: not available.
  for (const path of [null, '', tmpdir(), 'opencli']) {
    const other = await fixture(t, { openCli: { path } });
    assert.deepEqual((await other.get('/api/signals')).body.sources.reddit, { available: false, reason: REDDIT_MISSING, via: null }, String(path));
  }
});

test('una búsqueda con Reddit por OpenCLI crea la ficha sin tocar ningún host de Reddit ni guardar nombres, y un bloqueo de red deja una nota y sigue', async t => {
  const cli = await openCliStandIn(t);
  // `offline` fails on any request: with OpenCLI this process contacts no Reddit host at all.
  const { app, get, post, configure, onlyNiche, model, directory, cards, paste } = await fixture(t, { openCli: cli.openCli });
  await configure();
  await onlyNiche({ redditQueries: ['subreddit:spain "cambiar turnos"', '"alguna app para" turnos', '--limit 100000'] });
  const bodies: unknown[] = [];
  const launch = async () => {
    const accepted = await post('/api/signals/run', { nicheIds: ['turnos'], sources: ['reddit'] });
    assert.equal(accepted.status, 202, accepted.body.error);
    await finishJobs(app);
    const view = (await get('/api/signals')).body;
    bodies.push(accepted.body, view, (await get('/api/state')).body);
    return view;
  };
  const { result: view, printed } = await capturingConsole(launch);

  assert.deepEqual(cli.orders, [
    ['reddit', 'search', '"cambiar turnos"', '--limit', '15', '--sort', 'new', '--time', 'year', '--subreddit', 'spain', '-f', 'json'],
    ['reddit', 'search', '"alguna app para" turnos', '--limit', '15', '--sort', 'new', '--time', 'year', '-f', 'json'],
  ]);
  assert.deepEqual(cli.waits, [2000]);
  const summary = view.runs[0].summary;
  assert.deepEqual([view.runs[0].status, summary.sources, summary.itemsBySource.reddit, summary.signals, summary.opportunitiesCreated, summary.errors],
    ['completed', ['reddit'], 3, 3, 1, []]);
  assert.deepEqual(summary.notes, ['[Turnos] Reddit: la consulta «--limit 100000» no se lanzó: no puede empezar por un guion.']);
  assert.deepEqual([model.calls.extract, model.calls.cluster, model.calls.scout], [1, 1, 0]);
  const [cluster] = view.clusters;
  assert.deepEqual([cluster.signalCount, cluster.independentOrigins, cluster.signals.every((signal: any) => signal.source === 'reddit' && /^reddit:[0-9a-f]{64}$/.test(signal.originKey))], [3, 3, true]);
  const card = (await cards()).find(item => item.id === cluster.opportunityId);
  assert.ok(card.signalEvidence.every((evidence: any) => evidence.source === 'reddit' && evidence.url.startsWith('https://www.reddit.com/r/spain/comments/')));

  // Reddit blocks the network: one order, one note, and what was pasted is still analysed.
  cli.orders.length = 0; cli.waits.length = 0;
  cli.state.answer = () => ({ ok: false, error: { code: 'SECURITY_BLOCK', exitCode: 1, hint: 'Wait and retry later. The request was not retried.',
    message: 'Reddit blocked /by_id post hydration with its "blocked by network security" page (HTTP 403).' } });
  await paste(COMPLAINTS[3]);
  const { result: blocked, printed: printedBlocked } = await capturingConsole(launch);
  assert.deepEqual([blocked.runs[0].status, blocked.runs[0].summary.itemsBySource.reddit, blocked.runs[0].summary.signals, blocked.runs[0].summary.errors], ['completed', 0, 1, []]);
  assert.deepEqual(blocked.runs[0].summary.notes, ['Reddit bloqueó la búsqueda desde esta red. No es la sesión: se volverá a intentar en la próxima búsqueda.']);
  assert.deepEqual([cli.orders.length, cli.waits], [1, []]);
  // The source stays available: the way in is there, and the search says Reddit refused.
  assert.deepEqual(blocked.sources.reddit, { available: true, reason: null, via: 'opencli' });

  // No user name anywhere a person or a log could read it.
  using db = new DatabaseSync(join(directory, 'world.sqlite'), { readOnly: true });
  const stored = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map(row => JSON.stringify(db.prepare(`SELECT * FROM ${row.name}`).all()));
  for (const text of [JSON.stringify(bodies), printed, printedBlocked, ...stored]) assert.equal(/ana_encargada|bar_owner_77|tercerautor/i.test(text), false);
});

test('la búsqueda diaria no usa Reddit por OpenCLI hasta que el dueño lo marca; con credenciales entra por defecto como antes', async t => {
  const cli = await openCliStandIn(t);
  const { app, clock, get, post, configure, onlyNiche } = await fixture(t, { openCli: cli.openCli });
  await configure();
  await onlyNiche({ redditQueries: ['"cambiar turnos"'] });
  const view = async () => (await get('/api/signals')).body;
  // Available for a search the owner starts, and not in the list of the one nobody watches.
  assert.deepEqual([(await view()).sources.reddit.via, (await view()).scheduleSources], ['opencli', ['hacker_news', 'stack_exchange']]);
  assert.equal((await post('/api/signals/schedule', { schedule: 'daily' })).status, 200);
  const scheduled = async () => {
    cli.orders.length = 0;
    assert.equal(await app.runScheduledSignals(), true);
    await finishJobs(app);
    clock.now += 25 * HOUR;
    return [(await view()).runs[0].summary.sources, cli.orders.length];
  };
  assert.deepEqual(await scheduled(), [['hacker_news', 'stack_exchange'], 0]);
  assert.equal(app.signals.getSetting('schedule.sources'), null);
  // Ticked by the owner, it runs.
  assert.deepEqual((await post('/api/signals/schedule', { sources: ['reddit', 'hacker_news'] })).body.scheduleSources, ['hacker_news', 'reddit']);
  assert.deepEqual(await scheduled(), [['hacker_news', 'reddit'], 1]);

  // With credentials Reddit is one of the default sources, as before, whether OpenCLI is installed or not.
  const other = await fixture(t, { openCli: cli.openCli });
  await other.configure({ redditClientId: REDDIT_ID, redditClientSecret: REDDIT_SECRET });
  assert.deepEqual((await other.get('/api/signals')).body.scheduleSources, ['hacker_news', 'reddit', 'stack_exchange']);
  await other.configure({ redditClear: true });
  assert.deepEqual((await other.get('/api/signals')).body.scheduleSources, ['hacker_news', 'stack_exchange']);
});

test('al cerrar Assay la orden de OpenCLI en curso se corta y no se lanza otra', async t => {
  const cli = await openCliStandIn(t);
  const { app, post, configure, onlyNiche } = await fixture(t, { openCli: cli.openCli });
  await configure();
  await onlyNiche({ redditQueries: ['uno', 'dos', 'tres'] });
  let started!: () => void;
  const running = new Promise<void>(resolve => { started = resolve; });
  // The order only ends when the server tells it to stop.
  cli.state.answer = (_args, options) => new Promise(resolve => {
    started();
    options.signal.addEventListener('abort', () => resolve({ ok: true, data: [] }), { once: true });
  });
  const accepted = await capturingConsole(() => post('/api/signals/run', { nicheIds: ['turnos'], sources: ['reddit'] }));
  assert.equal(accepted.result.status, 202);
  await running;
  await capturingConsole(() => app.close());
  assert.deepEqual(cli.orders.map(order => order[2]), ['uno']);
});

test('Las fuentes de comunidad se configuran por nicho y se consultan solo al elegirlas', async t => {
  const feed = 'https://forum.obsidian.md/tag/schedules.rss';
  const calls: string[] = [];
  const { get, post, run, configure, onlyNiche } = await fixture(t, { fetchImpl: async input => {
    calls.push(String(input));
    if (String(input) === feed) return new Response(`<rss><channel><item><title>Cambios</title>
      <link>https://forum.obsidian.md/t/shift/777</link><description>${COMPLAINTS[0]}</description></item></channel></rss>`);
    return Response.json([{ number: 123, state: 'open', title: 'Turnos flexibles', body: COMPLAINTS[1],
      html_url: 'https://github.com/team/shifts/issues/123', user: { type: 'User', id: 4321 } }]);
  } });
  await configure();
  await onlyNiche({ githubRepos: ['team/shifts'], discourseFeeds: [feed] });
  const config = (await get('/api/signals')).body;
  assert.ok(config.discourseHosts.includes('forum.obsidian.md'));
  assert.deepEqual([config.niches[0].githubRepos, config.niches[0].discourseFeeds], [['team/shifts'], [feed]]);
  for (const source of ['github_issues', 'discourse']) {
    assert.equal(config.sources[source].available, true);
    assert.ok(!config.scheduleSources.includes(source));
  }
  for (const bad of [{ githubRepos: ['https://github.com/team/shifts'] }, { discourseFeeds: [feed + '?bad'] }]) {
    const response = await post('/api/signals/niches', { id: 'turnos', ...bad });
    assert.equal(response.status, 400);
  }
  await run({ nicheIds: ['turnos'] });
  assert.deepEqual(calls, []);
  const view = await run({ nicheIds: ['turnos'], sources: ['github_issues', 'discourse'] });
  assert.deepEqual(calls.map(value => new URL(value).hostname), ['api.github.com', 'forum.obsidian.md']);
  assert.deepEqual([view.sourceChecks.github_issues.inserted, view.sourceChecks.discourse.inserted], [1, 1]);
  assert.deepEqual(view.clusters[0].signals.map((signal: any) => signal.source).sort(), ['discourse', 'github_issues']);
  const selected = await post('/api/signals/schedule', { sources: ['github_issues', 'discourse'] });
  assert.deepEqual(selected.body.scheduleSources, ['github_issues', 'discourse']);
});

test('un nicho guarda sus consultas de Reddit por la API, con el mismo tope que las demás', async t => {
  const { get, post } = await fixture(t);
  const seeded = (await get('/api/signals')).body.niches;
  assert.ok(seeded.every((niche: any) => Array.isArray(niche.redditQueries) && niche.redditQueries.length >= 3));
  const created = await post('/api/signals/niches', { name: 'Gimnasios de barrio', language: 'es', country: 'es', redditQueries: ['subreddit:spain "alguna app para" gimnasio', '"ojalá existiera una app"'] });
  assert.equal(created.status, 200, created.body.error);
  assert.deepEqual(created.body.niche.redditQueries, ['subreddit:spain "alguna app para" gimnasio', '"ojalá existiera una app"']);
  // Editing another field keeps them; sending the list replaces it.
  const edited = await post('/api/signals/niches', { id: 'gimnasios-de-barrio', webQueries: ['quejas de gimnasios'] });
  assert.deepEqual([edited.body.niche.redditQueries.length, edited.body.niche.webQueries], [2, ['quejas de gimnasios']]);
  assert.deepEqual((await post('/api/signals/niches', { id: 'gimnasios-de-barrio', redditQueries: [] })).body.niche.redditQueries, []);
  for (const redditQueries of [Array.from({ length: 9 }, (_, index) => `consulta ${index}`), 'subreddit:spain', [{ $ne: 1 }], ['x'], ['a'.repeat(121)]]) {
    const refused = await post('/api/signals/niches', { id: 'gimnasios-de-barrio', redditQueries });
    assert.equal(refused.status, 400, JSON.stringify(redditQueries));
    assert.match(refused.body.error, /^Consultas de Reddit: /);
  }
  assert.deepEqual((await get('/api/signals')).body.niches.find((niche: any) => niche.id === 'gimnasios-de-barrio').redditQueries, []);
  // An unknown source is still refused before anything starts, and the message names Reddit among the known ones.
  const unknown = await post('/api/signals/run', { sources: ['mastodon'] });
  assert.deepEqual([unknown.status, unknown.body.error], [400, 'Fuente desconocida. Usa app_store, hacker_news, web_scout, reddit, stack_exchange, github_issues, discourse o manual.']);
});

// ---- Corrections after the two reviews of the solver rules (2026-11-15) -------

test('una ficha investigada con «explorar» cuyo problema pasa a «solo lo arregla su dueño» deja de poder generar idea o prototipo; corregirlo la desbloquea', async t => {
  const context = await fixture(t);
  const { app, get, post, card, model } = context;
  const id = await realCard(context);
  assert.equal((await post(`/api/opportunities/${id}/research`, {})).status, 202);
  await finishJobs(app);
  let now = await card(id);
  // As the cards that prompted the complaint: researched, «explore», and nobody had said who can solve it.
  assert.deepEqual([now.status, now.research.recommendation, now.research.addressable, now.solver, now.eligibility.canIdea], ['researched', 'explore', undefined, null, true]);
  const clusterId = (await get('/api/signals')).body.clusters[0].id;

  const corrected = await post(`/api/signals/clusters/${clusterId}/nature`, { nature: 'unmet_need', captive: true, solver: 'owner_only' });
  assert.equal(corrected.status, 200, corrected.body.error);
  now = await card(id);
  // What only its owner can fix is not an opportunity, whatever the report says: the rule of priority dismisses it
  // even though it was researched (2026-11-21). The report stays on the ficha.
  assert.deepEqual([now.status, now.research.recommendation, now.solver, now.researchPriority], ['dismissed', 'explore', 'owner_only', 'low']);
  assert.match(now.dismissalReason, /^Solo lo arregla su dueño: un producto independiente no puede quitarlo\./);
  assert.deepEqual([now.reviewHistory.at(-1).kind, now.reviewHistory.at(-1).actor, now.reviewHistory.at(-1).rule, now.reviewHistory.at(-1).previousStatus], ['dismiss', 'system', 'priority', 'researched']);
  const reason = 'La señal está resuelta, descartada o corresponde a un límite del simulador.';
  assert.deepEqual([now.eligibility.canIdea, now.eligibility.canPrototype, now.eligibility.ideaBlockedReason, now.eligibility.prototypeBlockedReason], [false, false, reason, reason]);
  for (const stage of ['idea', 'prototype']) {
    const refused = await post(`/api/opportunities/${id}/${stage}`, {});
    assert.deepEqual([refused.status, refused.body.error], [400, reason], stage);
  }
  assert.equal(model.calls.idea, 0);

  // The owner's word is what dismissed it, and the owner's word brings it back to its research, ready for an idea.
  assert.equal((await post(`/api/signals/clusters/${clusterId}/nature`, { nature: 'unmet_need', captive: false, solver: 'third_party' })).status, 200);
  now = await card(id);
  assert.deepEqual([now.status, now.dismissalReason, now.solver, now.researchPriority, now.eligibility.canIdea, now.eligibility.ideaBlockedReason], ['researched', null, 'third_party', 'high', true, null]);
});

test('POST /api/signals/niches/defaults adopta los nichos de ejemplo actuales sin borrar nada, y GET /api/signals dice antes qué cambiaría', async t => {
  const { app, get, post, clock } = await fixture(t);
  // A fresh database is seeded with the current list: nothing to adopt.
  assert.deepEqual((await get('/api/signals')).body.nicheDefaults, { add: [], update: [], edited: [], retire: [] });
  // Leave it as a database seeded with an earlier list: two defaults missing, one with other queries, one edited
  // by the owner, the niche the current list dropped, and no record of which list it is on.
  app.storage.db.exec("DELETE FROM signal_settings WHERE key = 'niches.defaults'");
  for (const id of ['peticiones-app-sin-respuesta', 'hojas-de-calculo-apano']) assert.equal((await post(`/api/signals/niches/${id}/delete`, {})).status, 200);
  app.storage.db.prepare("UPDATE signal_niches SET reddit_queries = '[]', web_queries = '[\"quejas de repartidores sobre la app de la plataforma\"]' WHERE id = 'repartidores-plataforma'").run();
  app.storage.db.prepare("INSERT INTO signal_niches (id, name, description, language, country, app_store_terms, app_store_ids, hn_queries, web_queries, reddit_queries, enabled, created_at, updated_at) SELECT 'mayores-tramites-digitales', 'Mayores y trámites digitales', '', 'es', 'es', '[\"cita previa\"]', '[]', '[]', '[]', '[]', 1, created_at, updated_at FROM signal_niches WHERE id = 'repartidores-plataforma'").run();
  clock.now += 60_000;
  assert.equal((await post('/api/signals/niches', { id: 'piso-compartido', description: 'Mi propia descripción del piso.' })).status, 200);
  const kept = app.signals.getNiche('piso-compartido');
  const problem = storedProblem(app, 'cita-previa', 3, 'unmet_need', { captive: true, nicheId: 'mayores-tramites-digitales' });

  const before = (await get('/api/signals')).body;
  assert.deepEqual(before.nicheDefaults, {
    add: [{ id: 'peticiones-app-sin-respuesta', name: 'Peticiones de app sin respuesta' }, { id: 'hojas-de-calculo-apano', name: 'Hojas de cálculo como apaño' }],
    update: [{ id: 'repartidores-plataforma', name: 'Repartidores y trabajo por plataforma' }],
    edited: [{ id: 'piso-compartido', name: 'Piso compartido: gastos y convivencia' }],
    retire: [{ id: 'mayores-tramites-digitales', name: 'Mayores y trámites digitales' }],
  });
  for (const retire of ['sí', 1, {}]) {
    const refused = await post('/api/signals/niches/defaults', { retire });
    assert.deepEqual([refused.status, refused.body.error], [400, '«retire» debe ser verdadero o falso.'], JSON.stringify(retire));
  }
  assert.deepEqual((await get('/api/signals')).body.niches, before.niches);

  // The owner asks for the list and, with it, to switch off the niche it dropped.
  const adopted = await post('/api/signals/niches/defaults', { retire: true });
  assert.equal(adopted.status, 200, adopted.body.error);
  assert.deepEqual(adopted.body.defaults, { added: ['peticiones-app-sin-respuesta', 'hojas-de-calculo-apano'], updated: ['repartidores-plataforma'], retired: ['mayores-tramites-digitales'], kept: ['piso-compartido'] });
  assert.equal(adopted.body.message, 'Nichos de ejemplo actualizados. No se ha borrado ningún problema.');
  // The offer is over: the answer already says there is nothing left to adopt.
  const nothing = { add: [], update: [], edited: [], retire: [] };
  assert.deepEqual(adopted.body.nicheDefaults, nothing);
  assert.ok(app.signals.getNiche('repartidores-plataforma')!.redditQueries.length > 0);
  assert.deepEqual(app.signals.getNiche('piso-compartido'), kept);
  // The dropped niche is off, not gone, and its problem is where it was.
  // Being off, its problem leaves the list and the counts and is counted apart as inactive (2026-11-16).
  assert.deepEqual([app.signals.getNiche('mayores-tramites-digitales')!.enabled, app.signals.getCluster(problem)!.nicheId, app.signals.getCluster(problem)!.signalCount,
    adopted.body.clusterTotals.all, adopted.body.clusterTotals.inactive], [false, 'mayores-tramites-digitales', 3, 0, 1]);
  // Repeating it changes nothing and says so, also after the owner deletes a default.
  assert.equal((await post('/api/signals/niches/hojas-de-calculo-apano/delete', {})).status, 200);
  const again = await post('/api/signals/niches/defaults', { retire: true });
  assert.deepEqual([again.status, again.body.defaults, again.body.message, again.body.nicheDefaults, again.body.niches.some((niche: any) => niche.id === 'hojas-de-calculo-apano')],
    [200, { added: [], updated: [], retired: [], kept: [] }, 'Los nichos de ejemplo ya estaban al día.', nothing, false]);
});

test('POST /api/signals/reclassify con «onlyPending» revisa solo lo que no tiene quién puede resolverlo, y lo rechaza si no queda nada', async t => {
  const context = await fixture(t, { script: { classify: reclassifying({ pendiente: ['unmet_need', true, 'owner_only'], decidido: ['pricing', false, 'owner_only'] }) } });
  const { app, get, post, configure, onlyNiche, model } = context;
  await configure();
  await onlyNiche();
  const decided = storedProblem(app, 'decidido', 3, 'unmet_need', { solver: 'third_party' });
  const pending = storedProblem(app, 'pendiente', 3, 'unmet_need', { captive: true });
  for (const onlyPending of ['sí', 1, []]) {
    const refused = await post('/api/signals/reclassify', { onlyPending });
    assert.deepEqual([refused.status, refused.body.error], [400, '«onlyPending» debe ser verdadero o falso.'], JSON.stringify(onlyPending));
  }
  const accepted = await post('/api/signals/reclassify', { onlyPending: true });
  assert.equal(accepted.status, 202, accepted.body.error);
  await finishJobs(app);
  // Only the pending one travelled: the decided one was neither paid for again nor given another verdict.
  const sent = reclassifications(model).flatMap(request => request.material.clusters.map(keyOf));
  assert.deepEqual(sent, ['pendiente']);
  assert.deepEqual([app.signals.getCluster(pending)!.solver, app.signals.getCluster(decided)!.solver, app.signals.getCluster(decided)!.nature], ['owner_only', 'third_party', 'unmet_need']);
  const view = (await get('/api/signals')).body;
  assert.deepEqual([view.runs[0].summary.clustersDue, view.runs[0].summary.clustersReviewed, view.clusterTotals.solverPending], [1, 1, 0]);
  // Nothing pending is left: asking again for the pending ones spends nothing; asking for all still works.
  const none = await post('/api/signals/reclassify', { onlyPending: true });
  assert.deepEqual([none.status, none.body.error], [400, 'No queda ningún problema pendiente de revisar.']);
  assert.equal(reclassifications(model).length, 1);
  assert.equal((await post('/api/signals/reclassify', { onlyPending: false })).status, 400);
  assert.equal(reclassifications(model).length, 1);
  assert.equal((await post('/api/signals/reclassify', {
    scope: 'all', planToken: view.classificationPlan.token, confirmAll: true, includeInactive: false,
  })).status, 202);
  await finishJobs(app);
  assert.deepEqual(reclassifications(model).at(-1)!.material.clusters.map(keyOf).sort(), ['decidido', 'pendiente']);
});

// ---- Stack Exchange source and the sources of the daily search (2026-11-15) ----

const STACK_QUESTIONS: [number, number, string, string][] = [
  [92001, 70001, 'Tool to let staff swap shifts', '<p>I am looking for a tool where the staff of a small bar can swap shifts on their own.</p>'],
  [92002, 70002, 'Is there an app for trading shifts?', '<p>Is there an app that lets a small team trade shifts without calling the manager?</p>\n<pre><code>no code here</code></pre>'],
  [92003, 70003, 'Shift swap board for a cafe', '<p>Why is there no simple board where my cafe staff can offer and take shifts?</p>'],
];

/** A stand-in network with every public source, Stack Exchange among them; each call is recorded. */
function stackFetch() {
  const base = fixtureFetch();
  const fetchImpl = (async (input: any, init: any) => {
    const url = new URL(String(input));
    if (url.hostname !== 'api.stackexchange.com') return base.fetchImpl(input, init);
    base.urls.push(url.href);
    return new Response(JSON.stringify({ has_more: false, quota_max: 300, quota_remaining: 280, items: STACK_QUESTIONS.map(([id, user, title, body]) => ({
      question_id: id, title, body, creation_date: 1762000000, link: `https://softwarerecs.stackexchange.com/questions/${id}/slug`,
      owner: { user_id: user, account_id: user + 5_000_000, display_name: `Persona ${user}`, user_type: 'registered' },
    })) }));
  }) as typeof fetch;
  const hosts = () => [...new Set(base.urls.map(url => new URL(url).hostname))].sort();
  return { fetchImpl, urls: base.urls, hosts };
}

test('un nicho guarda sus consultas de Stack Exchange por la API, y un sitio que no es un nombre válido se rechaza sin guardar nada', async t => {
  const { get, post } = await fixture(t);
  const seeded = (await get('/api/signals')).body.niches;
  assert.ok(seeded.every((niche: any) => Array.isArray(niche.stackQueries) && niche.stackQueries.length >= 3));
  const created = await post('/api/signals/niches', { name: 'Gimnasios de barrio', language: 'es', country: 'es', stackQueries: ['gym membership management', 'webapps: class booking small gym'] });
  assert.equal(created.status, 200, created.body.error);
  assert.deepEqual(created.body.niche.stackQueries, ['gym membership management', 'webapps: class booking small gym']);
  // Editing another field keeps them; sending the list replaces it.
  const edited = await post('/api/signals/niches', { id: 'gimnasios-de-barrio', webQueries: ['quejas de gimnasios'] });
  assert.deepEqual([edited.body.niche.stackQueries.length, edited.body.niche.webQueries], [2, ['quejas de gimnasios']]);
  assert.deepEqual((await post('/api/signals/niches', { id: 'gimnasios-de-barrio', stackQueries: ['android: gym tracker'] })).body.niche.stackQueries, ['android: gym tracker']);
  for (const stackQueries of [Array.from({ length: 9 }, (_, index) => `query ${index}`), 'webapps: gym', [{ $ne: 1 }], ['x'], ['a'.repeat(121)],
    ['webapps&key=robada: gym'], ['a/b: gym'], ['../x: gym'], ['webapps?filter=x: gym'], ['web_apps: gym']]) {
    const refused = await post('/api/signals/niches', { id: 'gimnasios-de-barrio', stackQueries });
    assert.equal(refused.status, 400, JSON.stringify(stackQueries));
    assert.match(refused.body.error, /^Consultas de Stack Exchange: /);
  }
  assert.deepEqual((await get('/api/signals')).body.niches.find((niche: any) => niche.id === 'gimnasios-de-barrio').stackQueries, ['android: gym tracker']);
});

test('una búsqueda con Stack Exchange no necesita credenciales, crea la ficha con el enlace de cada pregunta y no guarda nada de sus autores', async t => {
  const network = stackFetch();
  const { app, get, post, configure, onlyNiche, run, cards } = await fixture(t, { fetchImpl: network.fetchImpl });
  await configure();
  await onlyNiche({ stackQueries: ['shift swap small business'] });
  const view = await run({ nicheIds: ['turnos'], sources: ['stack_exchange'] });
  const summary = view.runs[0].summary;
  assert.deepEqual([view.runs[0].status, summary.sources, summary.itemsBySource.stack_exchange, summary.signals, summary.opportunitiesCreated, summary.errors],
    ['completed', ['stack_exchange'], 3, 3, 1, []]);
  assert.deepEqual(network.hosts(), ['api.stackexchange.com']);
  assert.equal(network.urls.length, 1);
  const [cluster] = view.clusters;
  assert.deepEqual([cluster.signalCount, cluster.independentOrigins, cluster.signals.every((signal: any) => signal.source === 'stack_exchange' && /^stack:[0-9a-f]{64}$/.test(signal.originKey))], [3, 3, true]);
  const [card] = (await cards()).filter(item => item.provenance?.realSignal);
  // CC BY-SA: every quote keeps the address of its question, on the card too.
  assert.ok(card.signalEvidence.length === 3 && card.signalEvidence.every((evidence: any) => evidence.source === 'stack_exchange'
    && /^https:\/\/softwarerecs\.stackexchange\.com\/questions\/9200[123]\/slug$/.test(evidence.url) && !/[<>]/.test(evidence.quote)));
  const everything = JSON.stringify([view, await cards(), app.signals.overview(), app.signals.recentRuns(5)]);
  assert.equal(/Persona 7000|"70001"|:70001|5070001/.test(everything), false);
  // The source asked for something else is still refused by name.
  assert.equal((await post('/api/signals/run', { sources: ['stackexchange'] })).status, 400);
  assert.equal((await get('/api/signals')).body.runs.length, 1);
});

test('las fuentes de la búsqueda diaria son por defecto las que no gastan al bajar, se guardan con la programación y una fuente inválida se rechaza sin cambiar nada', async t => {
  const { app, get, post, configure } = await fixture(t);
  const sources = async () => (await get('/api/signals')).body.scheduleSources;
  // Nothing saved: Hacker News and Stack Exchange. Neither the web scout nor App Store until the owner ticks them.
  let view = (await get('/api/signals')).body;
  assert.deepEqual([view.schedule, view.scheduleSources], ['off', ['hacker_news', 'stack_exchange']]);
  assert.equal(app.signals.getSetting('schedule.sources'), null);
  // With the credentials of Reddit saved, Reddit joins the default; without them it leaves again.
  await configure({ redditClientId: REDDIT_ID, redditClientSecret: REDDIT_SECRET });
  assert.deepEqual(await sources(), ['hacker_news', 'reddit', 'stack_exchange']);
  await configure({ redditClear: true });
  assert.deepEqual(await sources(), ['hacker_news', 'stack_exchange']);

  // The switch alone does not turn the default into a saved choice.
  const on = await post('/api/signals/schedule', { schedule: 'daily' });
  assert.deepEqual([on.status, on.body.schedule, on.body.scheduleSources, app.signals.getSetting('schedule.sources')], [200, 'daily', ['hacker_news', 'stack_exchange'], null]);
  // The list alone does not touch the switch; it comes back in one fixed order, without repeats.
  const chosen = await post('/api/signals/schedule', { sources: ['web_scout', 'stack_exchange', 'app_store', 'stack_exchange'] });
  assert.deepEqual([chosen.status, chosen.body.schedule, chosen.body.scheduleSources], [200, 'daily', ['app_store', 'web_scout', 'stack_exchange']]);
  assert.equal(app.signals.getSetting('schedule.sources'), '["app_store","web_scout","stack_exchange"]');
  // Both at once.
  const both = await post('/api/signals/schedule', { schedule: 'off', sources: ['reddit'] });
  assert.deepEqual([both.body.schedule, both.body.scheduleSources], ['off', ['reddit']]);
  // A saved choice is the owner's: credentials coming or going do not rewrite it.
  await configure({ redditClientId: REDDIT_ID, redditClientSecret: REDDIT_SECRET });
  assert.deepEqual(await sources(), ['reddit']);
  // An empty list is a choice too: the daily search then only analyses what is waiting.
  assert.deepEqual((await post('/api/signals/schedule', { sources: [] })).body.scheduleSources, []);
  assert.deepEqual((await post('/api/signals/schedule', { sources: ['hacker_news', 'app_store'] })).body.scheduleSources, ['app_store', 'hacker_news']);

  // Nothing invalid is saved, whichever field carries it: the other one is not written either.
  const refusals: [Record<string, unknown>, RegExp][] = [
    [{ sources: ['mastodon'] }, /^Fuente desconocida para la búsqueda diaria\. Usa app_store, hacker_news, web_scout, reddit, stack_exchange, github_issues o discourse\.$/],
    [{ sources: ['manual'] }, /^Fuente desconocida para la búsqueda diaria/],
    [{ sources: 'hacker_news' }, /^Fuente desconocida para la búsqueda diaria/],
    [{ sources: [['hacker_news']] }, /^Fuente desconocida para la búsqueda diaria/],
    [{ sources: [7, null] }, /^Fuente desconocida para la búsqueda diaria/],
    [{ sources: { 0: 'hacker_news' } }, /^Fuente desconocida para la búsqueda diaria/],
    [{ sources: Array(8).fill('hacker_news') }, /^Fuente desconocida para la búsqueda diaria/],
    [{ schedule: 'daily', sources: ['mastodon'] }, /^Fuente desconocida para la búsqueda diaria/],
    [{ schedule: 'weekly', sources: ['web_scout'] }, /^La programación admite «off» o «daily»\.$/],
    [{ schedule: 'weekly' }, /^La programación admite «off» o «daily»\.$/],
    [{}, /^La programación admite «schedule»/],
    [{ schedule: null, sources: null }, /^La programación admite «schedule»/],
  ];
  for (const [body, message] of refusals) {
    const refused = await post('/api/signals/schedule', body);
    assert.equal(refused.status, 400, JSON.stringify(body));
    assert.match(refused.body.error, message, JSON.stringify(body));
  }
  view = (await get('/api/signals')).body;
  assert.deepEqual([view.schedule, view.scheduleSources, app.signals.getSetting('schedule.sources')], ['off', ['app_store', 'hacker_news'], '["app_store","hacker_news"]']);
  // A setting damaged by hand reads as not saved.
  for (const damaged of ['{"a":1}', 'no es json', '["mastodon"]', '"hacker_news"']) {
    app.signals.setSetting('schedule.sources', damaged);
    assert.deepEqual(await sources(), ['hacker_news', 'reddit', 'stack_exchange'], damaged);
  }
});

test('la búsqueda programada usa exactamente las fuentes elegidas para ella; la que lanza el dueño no cambia', async t => {
  const network = stackFetch();
  const { app, clock, get, post, configure, onlyNiche, model } = await fixture(t, { fetchImpl: network.fetchImpl });
  await configure();
  // A niche with something for every source.
  await onlyNiche({ appStoreTerms: ['turnos trabajo'], hnQueries: ['shift swap'], stackQueries: ['shift swap small business'], webQueries: ['quejas cuadrante de turnos'],
    redditQueries: ['"is there an app" shifts'] });
  assert.equal((await post('/api/signals/schedule', { schedule: 'daily' })).status, 200);
  const scheduled = async () => {
    network.urls.length = 0;
    const scouted = model.calls.scout;
    assert.equal(await app.runScheduledSignals(), true);
    await finishJobs(app);
    const run = (await get('/api/signals')).body.runs[0];
    return { sources: run.summary.sources, hosts: network.hosts(), scout: model.calls.scout - scouted, status: run.status, notes: run.summary.notes as string[] };
  };

  // By default: Hacker News and Stack Exchange. No paid web search, no App Store, and Reddit is not even tried.
  assert.deepEqual(await scheduled(), { sources: ['hacker_news', 'stack_exchange'], hosts: ['api.stackexchange.com', 'hn.algolia.com'], scout: 0, status: 'completed', notes: [] });

  // What the owner ticks is what runs, and nothing else.
  for (const [sources, hosts, scout] of [
    [['web_scout'], [], 1],
    [['app_store'], ['itunes.apple.com'], 0],
    [['stack_exchange'], ['api.stackexchange.com'], 0],
    [['app_store', 'hacker_news', 'web_scout', 'stack_exchange'], ['api.stackexchange.com', 'hn.algolia.com', 'itunes.apple.com'], 1],
    [[], [], 0],
  ] as [string[], string[], number][]) {
    assert.equal((await post('/api/signals/schedule', { sources })).status, 200);
    clock.now += 25 * HOUR;
    const run = await scheduled();
    assert.deepEqual([run.sources, run.hosts, run.scout, run.status], [(await get('/api/signals')).body.scheduleSources, hosts, scout, 'completed'], JSON.stringify(sources));
    assert.deepEqual([...run.sources].sort(), [...sources].sort());
  }
  // Reddit ticked without credentials: the search runs, asks Reddit nothing and says why once.
  assert.equal((await post('/api/signals/schedule', { sources: ['reddit', 'hacker_news'] })).status, 200);
  clock.now += 25 * HOUR;
  const withoutCredentials = await scheduled();
  assert.deepEqual([withoutCredentials.sources, withoutCredentials.hosts, withoutCredentials.status], [['hacker_news', 'reddit'], ['hn.algolia.com'], 'completed']);
  assert.equal(withoutCredentials.notes.filter(note => /Reddit/.test(note)).length, 1);

  // A search the owner starts is not bound by that list: without `sources` it downloads from every one.
  network.urls.length = 0;
  const before = model.calls.scout;
  assert.equal((await post('/api/signals/run', {})).status, 202);
  await finishJobs(app);
  const manual = (await get('/api/signals')).body.runs[0];
  assert.deepEqual(manual.summary.sources, ['app_store', 'hacker_news', 'reddit', 'stack_exchange', 'web_scout']);
  assert.deepEqual([network.hosts(), model.calls.scout - before], [['api.stackexchange.com', 'hn.algolia.com', 'itunes.apple.com'], 1]);
  assert.deepEqual((await get('/api/signals')).body.scheduleSources, ['hacker_news', 'reddit']);
});

// ---- Uniting related problems ---------------------------------------------------

const uniteAll = (material: any) => ({ groups: [{ problemIds: material.problems.map((entry: any) => entry.problemId), title: 'Cambiar turnos sin pasar por el jefe',
  problem: 'Quien organiza turnos no tiene dónde confirmar los cambios', solution: 'Un tablón de cambios de turno', reason: 'La misma encargada haciendo el mismo cuadrante', sure: true }] });

test('POST /api/signals/merge-related une en segundo plano, la ficha nace por el camino normal y queda registrado con kind merge; separar lo deshace entero y gratis', async t => {
  const context = await fixture(t, { script: { merge: uniteAll }, costs: { merge: 0.004 } });
  const { app, get, post, configure, onlyNiche, model, cards } = context;
  await configure();
  await onlyNiche();
  const a = storedProblem(app, 'cuadrante', 2, 'unmet_need', { solver: 'third_party', kinds: ['request', 'complaint'] });
  const b = storedProblem(app, 'permuta', 1, 'unmet_need', { kinds: ['workaround'] });
  const fixed = storedProblem(app, 'app-oficial', 3, 'app_defect', { captive: true, solver: 'owner_only' });
  let view = (await get('/api/signals')).body;
  // Two problems a third party could solve; the one only its owner can fix is not counted and will not travel.
  assert.deepEqual([view.mergeCandidates, view.clusters.length, view.clusters.every((cluster: any) => Array.isArray(cluster.merges) && cluster.merges.length === 0)], [2, 3, true]);

  const accepted = await post('/api/signals/merge-related', {});
  assert.deepEqual([accepted.status, accepted.body.accepted, accepted.body.running, accepted.body.runningKind, accepted.body.message],
    [202, true, true, 'merge', 'Unión de problemas iniciada; puedes seguir usando el panel.']);
  await finishJobs(app);
  view = (await get('/api/signals')).body;
  const [run] = view.runs;
  assert.deepEqual([run.kind, run.status, run.summary.errors, view.running, view.runningKind], ['merge', 'completed', [], false, null]);
  assert.deepEqual([run.summary.problemsConsidered, run.summary.merges, run.summary.problemsMerged, run.summary.mergeCards, run.summary.opportunitiesCreated, run.summary.costUsd], [2, 1, 2, 1, 1, 0.004]);
  // One paid call, of the classification model and from the research line of the budget; nothing else was asked.
  assert.deepEqual([model.merging.calls, model.requests.length], [1, 0]);
  const [asked] = model.merging.requests;
  assert.deepEqual([asked.input.category, asked.input.model, asked.input.webSearch, asked.input.purpose], ['research', LIFE_MODEL, undefined, 'Señales: unir (Turnos)']);
  assert.deepEqual(asked.material.problems.map((entry: any) => [entry.title, entry.origins]), [['Problema cuadrante', 2], ['Problema permuta', 1]]);

  // The problem with more origins stayed and holds everything; origins, requests and workarounds are counted over all of it.
  const united = view.clusters.find((cluster: any) => cluster.merges.length);
  assert.deepEqual(view.clusters.map((cluster: any) => cluster.id).sort(), [a, fixed].sort());
  assert.deepEqual([united.id, united.title, united.signalCount, united.independentOrigins, united.requestCount, united.workaroundCount, united.researchPriority, united.opportunityId],
    [a, 'Cambiar turnos sin pasar por el jefe', 3, 3, 1, 1, 'high', `signal-${a}`]);
  const [merge] = united.merges;
  assert.deepEqual([merge.solution, merge.reason, merge.runId, merge.undoneAt], ['Un tablón de cambios de turno', 'La misma encargada haciendo el mismo cuadrante', run.id, null]);
  assert.deepEqual(merge.members.map((member: any) => [member.id, member.title, member.signalCount, member.survivor, member.signalIds]), [[a, 'Problema cuadrante', 2, true, undefined], [b, 'Problema permuta', 1, false, undefined]]);
  // A real ficha, made of the three real quotes by the same step a search uses.
  let stored = await cards();
  assert.deepEqual(stored.map(card => [card.id, card.title, card.status, card.synthetic, card.provenance.realSignal, card.signalEvidence.length, card.signalIds.length, card.researchPriority]),
    [[`signal-${a}`, 'Cambiar turnos sin pasar por el jefe', 'candidate', false, true, 3, 3, 'high']]);
  assert.equal(view.mergeCandidates, 0);

  // «Separar»: free, immediate, and the ficha born of the union leaves with it because nobody had touched it.
  const undone = await post(`/api/signals/merges/${merge.id}/undo`, {});
  assert.deepEqual([undone.status, undone.body.undone, undone.body.restored, undone.body.card], [200, merge.id, [b], 'removed']);
  assert.equal(undone.body.message, 'Problema separado: vuelve a la lista como estaba. La ficha que nació de la unión se retira: sin ella no llega al umbral.');
  assert.equal(model.merging.calls, 1);
  const back = Object.fromEntries(undone.body.clusters.map((cluster: any) => [cluster.id, cluster]));
  assert.deepEqual([back[a].title, back[a].problem, back[a].signalCount, back[a].independentOrigins, back[a].requestCount, back[a].opportunityId, back[a].merges],
    ['Problema cuadrante', 'Descripción de cuadrante', 2, 2, 1, null, []]);
  assert.deepEqual([back[b].title, back[b].signalCount, back[b].workaroundCount, back[b].nature, back[b].natureReason, back[b].opportunityId], ['Problema permuta', 1, 1, 'unmet_need', 'Motivo anterior de permuta.', null]);
  assert.deepEqual([await cards(), undone.body.mergeCandidates], [[], 2]);

  let refused = await post(`/api/signals/merges/${merge.id}/undo`, {});
  assert.deepEqual([refused.status, refused.body.error], [400, 'Esa unión ya estaba separada.']);
  refused = await post('/api/signals/merges/00000000-0000-4000-8000-000000000000/undo', {});
  assert.deepEqual([refused.status, refused.body.error], [404, 'Unión no encontrada.']);

  // The owner separated them: asked again, the model proposes the same and nothing is united.
  assert.equal((await post('/api/signals/merge-related', { nicheIds: ['turnos'] })).status, 202);
  await finishJobs(app);
  view = (await get('/api/signals')).body;
  assert.deepEqual([view.runs[0].kind, view.runs[0].summary.merges, view.runs[0].summary.notes, view.clusters.length, model.merging.calls],
    ['merge', 0, ['No hay problemas que resolvería un mismo producto: no se unió ninguno.'], 3, 2]);
  assert.deepEqual(await cards(), []);
});

test('un problema con ficha absorbe a otro sin perder su título, y al separar la ficha se queda solo con las citas de su problema', async t => {
  const context = await fixture(t, { script: { merge: uniteAll } });
  const { app, get, post, configure, onlyNiche, card } = context;
  await configure();
  await onlyNiche();
  const a = storedProblem(app, 'cuadrante', 3, 'unmet_need');
  const b = storedProblem(app, 'permuta', 2, 'unmet_need');
  assert.equal((await post(`/api/signals/clusters/${a}/promote`, {})).status, 200);
  const own = (await card(`signal-${a}`)).signalIds.slice().sort();
  assert.equal(own.length, 3);

  assert.equal((await post('/api/signals/merge-related', {})).status, 202);
  await finishJobs(app);
  let view = (await get('/api/signals')).body;
  assert.deepEqual([view.runs[0].summary.merges, view.runs[0].summary.mergeCards, view.runs[0].summary.opportunitiesCreated, view.runs[0].summary.opportunitiesUpdated], [1, 0, 0, 1]);
  // The ficha keeps the statement its report would be about; the union is told beside it.
  const [united] = view.clusters;
  assert.deepEqual([united.id, united.title, united.signalCount, united.merges[0].title, united.merges[0].retitled], [a, 'Problema cuadrante', 5, 'Cambiar turnos sin pasar por el jefe', false]);
  let stored = await card(`signal-${a}`);
  assert.deepEqual([stored.title, stored.signalEvidence.length, stored.signalIds.length], ['Problema cuadrante', 5, 5]);

  const undone = await post(`/api/signals/merges/${united.merges[0].id}/undo`, {});
  assert.deepEqual([undone.status, undone.body.card, undone.body.message], [200, 'kept', 'Problema separado: vuelve a la lista como estaba. La ficha se queda con las citas de su problema.']);
  stored = await card(`signal-${a}`);
  assert.deepEqual([stored.signalIds.slice().sort(), stored.signalEvidence.map((item: any) => item.id).sort(), stored.status], [own, own, 'candidate']);
  assert.match(stored.limitations[0], /^Se apoya en 3 citas de 3 orígenes independientes/);
  view = (await get('/api/signals')).body;
  assert.deepEqual(view.clusters.map((cluster: any) => [cluster.id, cluster.signalCount, cluster.opportunityId]).sort(), [[a, 3, `signal-${a}`], [b, 2, null]].sort());
  assert.equal(app.signals.cardSyncPending(a), false);
});

test('la ficha que nació de una unión y ya está investigada no se retira al separar: se queda con las citas de su problema', async t => {
  const context = await fixture(t, { script: { merge: uniteAll } });
  const { app, get, post, configure, onlyNiche, card } = context;
  await configure();
  await onlyNiche();
  const a = storedProblem(app, 'cuadrante', 2, 'unmet_need');
  storedProblem(app, 'permuta', 1, 'unmet_need');
  assert.equal((await post('/api/signals/merge-related', {})).status, 202);
  await finishJobs(app);
  const [united] = (await get('/api/signals')).body.clusters;
  assert.equal((await post(`/api/opportunities/signal-${a}/research`, {})).status, 202);
  await finishJobs(app);
  assert.equal(typeof (await card(`signal-${a}`)).research, 'object');

  const undone = await post(`/api/signals/merges/${united.merges[0].id}/undo`, {});
  assert.deepEqual([undone.status, undone.body.card], [200, 'kept']);
  const stored = await card(`signal-${a}`);
  assert.deepEqual([stored.signalIds.length, stored.signalEvidence.length, typeof stored.research, app.signals.getCluster(a)!.opportunityId], [2, 2, 'object', `signal-${a}`]);
});

for (const manual of ['contrast', 'related']) test(`separar conserva el trabajo manual de una candidata sin informe (${manual})`, async t => {
  const { app, get, post, configure, onlyNiche, card } = await fixture(t, { script: { merge: uniteAll } });
  await configure();
  await onlyNiche();
  const a = storedProblem(app, 'cuadrante', 2, 'unmet_need');
  storedProblem(app, 'permuta', 1, 'unmet_need');
  assert.equal((await post('/api/signals/merge-related', {})).status, 202);
  await finishJobs(app);
  const [united] = (await get('/api/signals')).body.clusters;
  const id = `signal-${a}`;
  const candidate = await card(id);
  assert.equal(candidate.status, 'candidate');
  if (manual === 'related') {
    await app.engine.mutate(world => {
      const source = world.opportunities.find(item => item.id === id)!;
      world.opportunities.push({ ...source, id: 'target', clusterId: 'target', signalIds: [], signalEvidence: [] });
    });
  }
  const body = manual === 'related' ? { targetId: 'target', linked: true }
    : { version: contrastVersion(candidate), outcome: 'waiting', criterion: 'Esperar a otro bar' };
  assert.equal((await post(`/api/opportunities/${id}/${manual}`, body)).status, 200);
  const undone = await post(`/api/signals/merges/${united.merges[0].id}/undo`, {});
  assert.deepEqual([undone.status, undone.body.card], [200, 'kept']);
  const stored = await card(id);
  assert.equal(stored.signalEvidence.length, 2);
  if (manual === 'related') assert.deepEqual(stored.relatedIds, ['target']);
  else assert.equal(stored.contrastTests[0].criterion, 'Esperar a otro bar');
});

test('la unión publica los nichos comparados y los pendientes aunque no haya ninguna unión', async t => {
  const first = Promise.withResolvers<void>();
  const second = Promise.withResolvers<void>();
  const context = await fixture(t, { script: { merge: async (_material, _input, call) => {
    await (call === 1 ? first.promise : second.promise);
    return { groups: [] };
  } } });
  const { app, configure, get, model, onlyNiche, post } = context;
  await configure();
  await onlyNiche();
  for (const id of ['facturas', 'sin-pareja']) {
    assert.equal((await post('/api/signals/niches', { id, name: id, language: 'es', country: 'es', enabled: false })).status, 200);
  }
  for (const nicheId of ['turnos', 'facturas', 'sin-pareja']) {
    storedProblem(app, `${nicheId}-a`, 1, 'unmet_need', { nicheId });
    storedProblem(app, `${nicheId}-b`, 1, 'unmet_need', { nicheId, ...(nicheId === 'sin-pareja' ? { solver: 'owner_only' } : {}) });
  }
  const progress = (completed: number) => ({ kind: 'merge', phase: 'compare', unit: 'niches', completed, total: 2, pending: 2 - completed });
  try {
    const started = await post('/api/signals/merge-related?brief=niches', {});
    assert.equal(started.status, 202);
    assert.deepEqual(started.body.jobProgress, progress(0));
    first.resolve();
    for (let attempt = 0; model.merging.calls < 2; attempt++) {
      assert.ok(attempt < 5000, 'la segunda comparación no llegó a empezar');
      await new Promise(resolve => setImmediate(resolve));
    }
    assert.deepEqual((await get('/api/signals?filter=all&limit=1')).body.jobProgress, progress(1));
  } finally { first.resolve(); second.resolve(); }
  await finishJobs(app);
  const done = (await get('/api/signals')).body;
  assert.equal(done.jobProgress, null);
  assert.deepEqual([done.runs[0].status, done.runs[0].summary.problemsConsidered, done.runs[0].summary.merges], ['completed', 4, 0]);
});

test('unir exige Claude disponible, respeta la barrera del piloto, rechaza peticiones inválidas y ocupa el trabajo único de señales', async t => {
  let release!: () => void;
  let gate: Promise<void> | null = null;
  const context = await fixture(t, { script: { merge: async material => { if (gate) await gate; return uniteAll(material); } } });
  const { app, get, post, configure, onlyNiche, model } = context;
  await onlyNiche();
  const a = storedProblem(app, 'cuadrante', 2, 'unmet_need');
  // One problem alone, or one a third party cannot solve beside it: nothing to compare.
  storedProblem(app, 'app-oficial', 3, 'app_defect', { solver: 'owner_only' });
  let refused = await post('/api/signals/merge-related', {});
  assert.deepEqual([refused.status, refused.body.error], [400, 'No hay problemas que unir: hace falta un nicho con al menos dos problemas abordables.']);
  storedProblem(app, 'permuta', 1, 'unmet_need');

  refused = await post('/api/signals/merge-related', {});
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /clave de API/);
  await configure({ pilotEnabled: true });
  refused = await post('/api/signals/merge-related', {});
  assert.deepEqual([refused.status, refused.body.error], [400, 'Durante el piloto de 5 USD se comprueba la vida y la memoria. Revisa sus resultados y desactiva el piloto en Configuración para unir problemas relacionados.']);
  await configure({ pilotEnabled: false });
  for (const nicheIds of ['turnos', [], [7], ['../otro'], Array.from({ length: 41 }, (_, index) => `n-${index}`), {}]) {
    refused = await post('/api/signals/merge-related', { nicheIds });
    assert.deepEqual([refused.status, refused.body.error], [400, 'Elige entre 1 y 40 nichos válidos.'], JSON.stringify(nicheIds));
  }
  refused = await post('/api/signals/merge-related', { nicheIds: ['no-existe'] });
  assert.deepEqual([refused.status, refused.body.error], [400, 'El nicho «no-existe» no existe.']);
  assert.deepEqual([(await get('/api/signals')).body.runs, model.merging.calls], [[], 0]);

  gate = new Promise<void>(resolve => { release = resolve; });
  try {
    assert.equal((await post('/api/signals/merge-related', {})).status, 202);
    for (let attempt = 0; model.merging.calls < 1; attempt++) {
      assert.ok(attempt < 5000, 'la unión no llegó a llamar al modelo');
      await new Promise(resolve => setImmediate(resolve));
    }
    const view = (await get('/api/signals')).body;
    assert.deepEqual([view.running, view.runningKind], [true, 'merge']);
    for (const path of ['/api/signals/run', '/api/signals/reclassify', '/api/signals/merge-related']) {
      refused = await post(path, path.endsWith('run') ? { sources: [] } : {});
      assert.deepEqual([refused.status, refused.body.error], [400, 'Ya hay una unión de problemas en curso.'], path);
    }
    refused = await post(`/api/signals/clusters/${a}/nature`, { nature: 'pricing', captive: false });
    assert.equal(refused.body.error, 'Espera a que termine la unión de problemas antes de corregir la clasificación de un problema.');
    refused = await post('/api/signals/merges/00000000-0000-4000-8000-000000000000/undo', {});
    assert.deepEqual([refused.status, refused.body.error], [400, 'Espera a que termine la unión de problemas antes de separar problemas.']);
    assert.equal(await app.runScheduledSignals(), false);
  } finally { release(); }
  await finishJobs(app);
  const view = (await get('/api/signals')).body;
  assert.deepEqual([view.runs.map((run: any) => run.kind), view.runs[0].summary.merges, view.runningKind], [['merge'], 1, null]);
});

test('la búsqueda programada une solo cuando el máximo de la siguiente llamada cabe en su tope', async t => {
  const texts = COMPLAINTS.slice(0, 3);
  const split = (material: any) => ({ assignments: [], newClusters: ['cuadrante', 'permuta'].map((key, index) => ({
    semanticKey: key, title: `Problema ${key}`, problem: `Descripción de ${key}`,
    signalIds: material.signals.filter((_: unknown, position: number) => Math.min(position, 1) === index).map((signal: any) => signal.signalId),
    nature: 'unmet_need', captive: false, solver: 'third_party', natureReason: 'Lo hacen a mano.',
  })) });
  // Extraction fits. Grouping and therefore the later union are left for a subsequent run.
  const capped = await fixture(t, { script: { cluster: split, merge: uniteAll }, costs: { extract: 0.6, cluster: 0.6 }, reserveCosts: true });
  await capped.configure();
  await capped.onlyNiche();
  for (const text of texts) await capped.paste(text);
  assert.equal((await capped.post('/api/signals/schedule', { schedule: 'daily', sources: [] })).status, 200);
  assert.equal(await capped.app.runScheduledSignals(), true);
  await finishJobs(capped.app);
  let view = (await capped.get('/api/signals')).body;
  assert.deepEqual([view.runs[0].kind, view.runs[0].status, view.runs[0].summary.costUsd], ['search', 'stopped', 0.6]);
  assert.match(view.runs[0].summary.stopReason, /próxima reserva no cabe en el tope de 1,00 USD/i);
  assert.deepEqual([view.runs[0].summary.merges, capped.model.merging.calls, capped.model.calls.cluster, view.clusters.length], [0, 0, 0, 0]);

  // With room left, the same scheduled search unites them and the ficha is born in that same run.
  const roomy = await fixture(t, { script: { cluster: split, merge: uniteAll }, costs: { extract: 0.3, cluster: 0.3, merge: 0.2 }, reserveCosts: true });
  await roomy.configure();
  await roomy.onlyNiche();
  for (const text of texts) await roomy.paste(text);
  assert.equal((await roomy.post('/api/signals/schedule', { schedule: 'daily', sources: [] })).status, 200);
  assert.equal(await roomy.app.runScheduledSignals(), true);
  await finishJobs(roomy.app);
  view = (await roomy.get('/api/signals')).body;
  assert.deepEqual([view.runs[0].status, view.runs[0].summary.merges, view.runs[0].summary.problemsMerged, view.runs[0].summary.mergeCards, view.runs[0].summary.opportunitiesCreated, view.runs[0].summary.costUsd],
    ['completed', 1, 2, 1, 1, 0.8]);
  assert.deepEqual([roomy.model.merging.calls, view.clusters.length, view.clusters[0].independentOrigins, (await roomy.cards()).length], [1, 1, 3, 1]);
});

test('lo que dice el barrio no entra en una unión: solo viajan problemas hechos de citas reales, y la ficha unida sigue siendo señal real', async t => {
  const context = await fixture(t, { script: { merge: uniteAll } });
  const { app, get, post, configure, onlyNiche, cards } = context;
  await configure();
  await onlyNiche();
  storedProblem(app, 'cuadrante', 2, 'unmet_need');
  storedProblem(app, 'permuta', 1, 'unmet_need');
  const synthetic = (await cards()).filter(card => !card.provenance?.realSignal).length;
  assert.equal((await post('/api/signals/merge-related', {})).status, 202);
  await finishJobs(app);
  const [asked] = context.model.merging.requests;
  // The request is built from the signal tables alone: no resident, event or synthetic card is in it.
  assert.deepEqual(Object.keys(asked.material).sort(), ['niche', 'problems']);
  assert.equal(/Puerto Claro|sint[eé]tic|residente/i.test(asked.input.messages[0].content), false);
  const after = await cards();
  assert.equal(after.filter(card => !card.provenance?.realSignal).length, synthetic);
  const born = after.filter(card => card.provenance?.realSignal);
  assert.deepEqual(born.map(card => [card.synthetic, card.confidenceLabel, card.agentIds, card.evidenceIds, card.signalEvidence.every((item: any) => item.verification === 'verbatim')]), [[false, 'Señal real', [], [], true]]);
  assert.equal((await get('/api/signals')).body.clusters[0].independentOrigins, 3);
});

// ---- The neighbourhood proposes where to look and the street confirms (2026-11-15) ----

const askedEvents = (app: App, id: string) => app.engine.getState().events.filter(event => event.data?.opportunityId === id);
/** Everything a synthetic answer must leave as it was: what makes the card real, what orders it and what gates its stages. */
const realSide = (card: any) => ({
  status: card.status, title: card.title, problem: card.problem, signalEvidence: card.signalEvidence, signalIds: card.signalIds,
  clusterId: card.clusterId, nicheId: card.nicheId, signalNature: card.signalNature, captive: card.captive, solver: card.solver,
  researchPriority: card.researchPriority, evidenceIds: card.evidenceIds, agentIds: card.agentIds, counterEvidenceIds: card.counterEvidenceIds,
  confidenceLabel: card.confidenceLabel, synthetic: card.synthetic, provenance: card.provenance, limitations: card.limitations,
  research: card.research, idea: card.idea, lab: card.lab,
  eligibility: Object.fromEntries(Object.entries(card.eligibility).filter(([key]) => !/eighborhood/.test(key))),
});

test('preguntar al barrio: un trabajo con su reserva y su liquidación, la respuesta en la ficha, una pregunta en el barrio y nada real cambia', async t => {
  let release!: () => void;
  const gate = new Promise<void>(accept => { release = accept; });
  const context = await fixture(t, { costs: { neighborhood: 0.03 }, script: {
    extract: material => ({ items: material.items.map((item: any, index: number) => ({
      itemId: item.itemId, relevant: true, kind: 'complaint', builderPromo: false, problem: 'No puede cambiar turnos', who: index === 1 ? 'camarero de fin de semana' : 'encargada de bar',
      currentTool: '', failureMode: 'no deja intercambiar', workaround: '', frequency: 'unknown', intensity: 3, quote: quotePrefix(item.text, 90),
    })) }),
    neighborhood: async (material, _input, call) => {
      if (call === 1) await gate;
      const [first, second, third] = material.residents;
      return neighborhoodAnswer(material, {
        evidenceType: 'Demanda validada', signalsAtAsk: 99, originsAtAsk: 99,
        respondents: [first, { id: 'vecino-inventado' }, second, third].map((resident: any) => ({ residentId: resident.id, resemblance: 'Trabaja a turnos.', answer: `RESPUESTA_DEL_BARRIO ${call}: lo apunto en una hoja.`, saysItAs: 'LO_DIRIA_ASI: cómo cambio un turno' })),
        suggestedQueries: ['cambiar turno sin llamar al jefe', 'Turnos BAR', 'softwarerecs shift swap', 'cambiar turno sin llamar al jefe', 'https://reddit.com/r/bartenders', 'cuadrante en una hoja impresa'],
      });
    },
  } });
  const { app, get, post, card, model, paste, run } = context;
  const id = await realCard(context);
  assert.equal((await post('/api/signals/niches', { id: 'turnos', hnQueries: ['turnos bar'], stackQueries: ['softwarerecs: shift swap'] })).status, 200);
  const before = await card(id);
  const signalsBefore = (await get('/api/signals')).body;
  const researchBefore = app.ledger.summary().categories.research;
  assert.deepEqual([before.eligibility.canAskNeighborhood, before.eligibility.neighborhoodBlockedReason, before.signalCounts], [true, null, undefined]);

  // No research and no idea are needed: a fresh candidate can ask.
  const accepted = await post(`/api/opportunities/${id}/neighborhood`, {});
  assert.deepEqual([accepted.status, accepted.body.accepted], [202, true]);
  for (let attempt = 0; attempt < 5000 && model.asking.calls === 0; attempt++) await new Promise(resolve => setImmediate(resolve));
  let current = await card(id);
  assert.deepEqual([current.neighborhoodStatus, current.neighborhoodError, current.neighborhood], ['building', null, undefined]);
  assert.deepEqual(app.snapshot().system.activeJobs, [id]);
  // While it runs, the research share holds the reservation and the card takes no other job.
  assert.equal(app.ledger.summary().categories.research.reservedUsd, researchBefore.reservedUsd + NEIGHBORHOOD_RESERVE_USD);
  const second = await post(`/api/opportunities/${id}/neighborhood`, {});
  assert.deepEqual([second.status, second.body.error], [400, 'Esta oportunidad ya tiene un encargo en curso.']);
  assert.match((await post(`/api/opportunities/${id}/dismiss`, { reason: 'Mientras pregunta no se revisa.' })).body.error, /Espera a que termine el encargo/);
  release();
  await finishJobs(app);

  // One call, to the research share and with the research model, as the lab; no web search.
  assert.equal(model.asking.calls, 1);
  const [asked] = model.asking.requests;
  assert.deepEqual([asked.input.category, asked.input.model, asked.input.webSearch, asked.input.effort], ['research', undefined, undefined, 'medium']);
  assert.match(asked.input.purpose, /^Barrio: /);
  assert.deepEqual(Object.keys(asked.material), ['opportunity', 'signalEvidence', 'whoSuffers', 'language', 'knownQueries', 'residents']);
  // Who suffers it comes from the real signals of the problem, most frequent first.
  assert.deepEqual(asked.material.whoSuffers, ['encargada de bar', 'camarero de fin de semana']);
  assert.equal(asked.material.signalEvidence.length, 3);
  assert.deepEqual(asked.material.knownQueries, ['turnos bar', 'softwarerecs: shift swap']);
  assert.equal(asked.material.residents.length, 16);
  assert.deepEqual(Object.keys(asked.material.residents[0]), ['id', 'name', 'age', 'occupation', 'bio', 'goals', 'interests']);
  const research = app.ledger.summary().categories.research;
  assert.equal(research.reservedUsd, researchBefore.reservedUsd);
  assert.equal(Math.round((research.spentUsd - researchBefore.spentUsd) * 1000) / 1000, 0.03);
  const logged = (await get('/api/state')).body.budget.recent.find((entry: any) => String(entry.purpose).startsWith('Barrio: '));
  assert.deepEqual([logged.status, logged.category, logged.actualUsd, logged.maxUsd], ['settled', 'research', 0.03, NEIGHBORHOOD_RESERVE_USD]);

  // The answer is stored on the card like an idea or a rehearsal.
  current = await card(id);
  const world = app.engine.getState();
  const expected = world.agents.slice(0, 3);
  assert.deepEqual([current.neighborhoodStatus, current.neighborhoodError], ['ready', null]);
  assert.deepEqual(Object.keys(current.neighborhood).sort(), ['costUsd', 'createdAt', 'evidenceType', 'fit', 'fitReason', 'originsAtAsk', 'respondents', 'signalsAtAsk', 'suggestedQueries']);
  assert.deepEqual([current.neighborhood.evidenceType, current.neighborhood.fit, current.neighborhood.costUsd, current.neighborhood.createdAt],
    ['Respuestas sintéticas del barrio; no cuentan como origen ni validan demanda', 'close', 0.03, NOW]);
  // The invented resident is gone, and who the others are comes from the world.
  assert.deepEqual(current.neighborhood.respondents.map((item: any) => [item.residentId, item.name, item.occupation]), expected.map(agent => [agent.id, agent.name, agent.occupation]));
  // Without the repeated one, the two the niche already searches with and the address.
  assert.deepEqual(current.neighborhood.suggestedQueries, ['cambiar turno sin llamar al jefe', 'cuadrante en una hoja impresa']);
  // The counts are the real ones of the moment, whatever the model said.
  assert.deepEqual([current.neighborhood.signalsAtAsk, current.neighborhood.originsAtAsk, current.signalCounts], [3, 3, { signals: 3, origins: 3, sinceAsk: { signals: 0, origins: 0 } }]);

  // The neighbourhood remembers: one question, for those who answered, tied to the card.
  let events = askedEvents(app, id);
  assert.equal(events.length, 1);
  assert.deepEqual([events[0].source, events[0].kind, events[0].interventionKind, events[0].agentIds, events[0].data],
    ['intervention', 'intervention', 'question', expected.map(agent => agent.id), { neighborhoodAsk: true, opportunityId: id }]);
  assert.match(events[0].description, /^Problema que cuentan personas reales: /);
  // Those who answered remember that they were asked, never the problem: what they do next does reach the observer.
  for (const agent of expected) {
    assert.deepEqual(world.agents.find(item => item.id === agent.id)!.memories.filter(memory => memory.eventId === events[0].id).map(memory => memory.text),
      ['Me preguntaron por un problema de una ficha real y ya respondí.']);
    assert.doesNotMatch(JSON.stringify(app.engine.getObservation(agent.id)), /Problema que cuentan personas reales|Os pasa|intercambiar turnos/i);
  }
  assert.ok(!world.agents[5].memories.some(memory => memory.eventId === events[0].id));
  // The observer never gets it, so it cannot come back as a synthetic copy of the real problem.
  const observerCalls = model.calls.observer;
  await app.runObservation();
  assert.equal(model.calls.observer, observerCalls + 1);
  const observed = model.requests.filter(request => request.stage === 'observer').at(-1)!;
  assert.ok(!observed.material.events.some((event: any) => event.id === events[0].id));
  assert.doesNotMatch(observed.input.messages[0].content, /Problema que cuentan personas reales|RESPUESTA_DEL_BARRIO/);
  assert.deepEqual((await context.cards()).filter(item => !item.provenance?.realSignal), []);

  // Nothing real moved: no quote, signal, origin, nature, priority, stage or gate; no item and no new card.
  assert.deepEqual(realSide(current), realSide(before));
  const signalsAfter = (await get('/api/signals')).body;
  for (const key of ['clusters', 'unclustered', 'pendingItems', 'errorItems', 'funnel', 'clusterTotals']) assert.deepEqual(signalsAfter[key], signalsBefore[key], key);
  assert.equal((await context.cards()).length, 1);
  assert.equal(app.signals.listSignals({ limit: 2000 }).length, 3);
  assert.equal(JSON.stringify(app.signals.listSignals({ limit: 2000 })).includes('RESPUESTA_DEL_BARRIO'), false);

  // The street: a fourth real complaint arrives later. The card counts it as new; what was stored when asking stays.
  context.clock.now += HOUR;
  await paste(COMPLAINTS[3]);
  await run();
  current = await card(id);
  assert.deepEqual([current.signalCounts, current.neighborhood.signalsAtAsk, current.neighborhood.originsAtAsk, current.neighborhoodStatus],
    [{ signals: 4, origins: 4, sinceAsk: { signals: 1, origins: 1 } }, 3, 3, 'ready']);
  assert.equal(current.signalEvidence.length, 4);

  // Research, idea and lab are built from the card and never carry what the neighbourhood said.
  for (const action of ['research', 'idea', 'lab']) {
    if (action === 'lab') assert.equal((await post('/api/opportunities/' + id + '/idea-selection',
      { choice: 'tool', caseVersion: (await card(id)).caseVersion })).status, 200);
    assert.equal((await post(`/api/opportunities/${id}/${action}`, {})).status, 202, action);
    await finishJobs(app);
  }
  const stages = model.requests.filter(request => ['research', 'idea', 'lab'].includes(request.stage));
  assert.deepEqual(stages.map(request => request.stage), ['research', 'idea', 'lab']);
  for (const request of stages) {
    assert.doesNotMatch(request.input.messages[0].content, /RESPUESTA_DEL_BARRIO|LO_DIRIA_ASI|neighborhood|respondents|suggestedQueries|Respuestas sintéticas del barrio/, request.stage);
    assert.doesNotMatch(String(request.input.system), /RESPUESTA_DEL_BARRIO/, request.stage);
  }
  assert.deepEqual(stages[0].material.evidenceSummary, { verifiedQuotes: 4, independentOrigins: 4 });
  current = await card(id);
  assert.match(current.research.evidenceType, /^Señal real/);
  assert.match(current.idea.evidenceType, /^Idea sobre señal real \(4 citas\)/);

  // Asking again replaces the answer, keeps the previous one in the history and leaves one more question, never two.
  const first = current.neighborhood;
  assert.equal((await post(`/api/opportunities/${id}/neighborhood`, {})).status, 202);
  await finishJobs(app);
  current = await card(id);
  assert.deepEqual([current.neighborhood.signalsAtAsk, current.neighborhood.originsAtAsk, current.neighborhood.respondents[0].answer], [4, 4, 'RESPUESTA_DEL_BARRIO 2: lo apunto en una hoja.']);
  const replaced = current.reviewHistory.filter((entry: any) => entry.kind === 'neighborhood_replaced');
  assert.deepEqual(replaced.map((entry: any) => entry.neighborhoodSnapshot), [first]);
  events = askedEvents(app, id);
  assert.equal(events.length, 2);
  assert.equal(model.asking.calls, 2);
});

test('una ficha sintética o descartada no puede preguntar al barrio, y la petición dice por qué', async t => {
  const context = await fixture(t);
  const { app, post, card, model } = context;
  const id = await realCard(context);
  await app.engine.mutate(world => { world.opportunities.push({
    id: 'hipotesis-del-barrio', title: 'Caso sintético', problem: 'Problema de prueba', status: 'candidate', agentIds: ['lucia'], evidenceIds: [], counterEvidenceIds: [],
    createdAt: world.simTime, updatedAt: world.simTime, confidenceLabel: 'Hipótesis sintética', synthetic: true, limitations: [],
    provenance: { initial: false, intervention: false, execution: true },
  }); });
  const synthetic = await post('/api/opportunities/hipotesis-del-barrio/neighborhood', {});
  assert.deepEqual([synthetic.status, synthetic.body.error], [400, 'Al barrio solo se le pregunta por fichas de señal real: una hipótesis sintética ya salió de él.']);
  const missing = await post('/api/opportunities/no-existe/neighborhood', {});
  assert.deepEqual([missing.status, missing.body.error], [400, 'Oportunidad no encontrada.']);

  assert.equal((await post(`/api/opportunities/${id}/dismiss`, { reason: 'No me interesa este sector por ahora.' })).status, 200);
  const dismissed = await post(`/api/opportunities/${id}/neighborhood`, {});
  assert.deepEqual([dismissed.status, dismissed.body.error], [400, 'La ficha está descartada. Reábrela antes de preguntar al barrio.']);
  assert.deepEqual([(await card(id)).eligibility.canAskNeighborhood, (await card('hipotesis-del-barrio')).eligibility.canAskNeighborhood], [false, false]);
  // Refused before anything starts: no call, no job, no mark on either card and no question in the neighbourhood.
  assert.equal(model.asking.calls, 0);
  assert.deepEqual(app.snapshot().system.activeJobs, []);
  for (const cardId of [id, 'hipotesis-del-barrio']) {
    const stored = await card(cardId);
    assert.deepEqual([stored.neighborhoodStatus, stored.neighborhoodError, stored.neighborhood], [undefined, undefined, undefined], cardId);
    assert.deepEqual(askedEvents(app, cardId), []);
  }
  // Reopened, the same card can ask.
  assert.equal((await post(`/api/opportunities/${id}/reopen`, { reason: 'Han llegado más quejas del mismo problema.', evidenceNote: 'Dos citas nuevas de orígenes distintos tras el descarte.' })).status, 200);
  assert.equal((await post(`/api/opportunities/${id}/neighborhood`, {})).status, 202);
  await finishJobs(app);
  assert.deepEqual([(await card(id)).neighborhoodStatus, model.asking.calls], ['ready', 1]);
});

test('si el modelo falla o no trae vecinos reales, la ficha queda en «failed» con su error, sin pregunta en el barrio y sin perder la respuesta anterior', async t => {
  let mode: 'throw' | 'invented' | 'ok' = 'throw';
  const context = await fixture(t, { script: { neighborhood: material => {
    if (mode === 'throw') throw new Error('Fallo simulado del modelo; no se reintenta.');
    if (mode === 'invented') return neighborhoodAnswer(material, { respondents: ['fantasma-1', 'fantasma-2', 'fantasma-3'].map(residentId => ({ residentId, resemblance: 'x', answer: 'RESPUESTA_DEL_BARRIO inventada.', saysItAs: 'x' })) });
    return undefined;
  } } });
  const { app, post, card, model } = context;
  const id = await realCard(context);
  const before = await card(id);
  const reserved = app.ledger.summary().categories.research.reservedUsd;
  const ask = async () => { assert.equal((await post(`/api/opportunities/${id}/neighborhood`, {})).status, 202); await finishJobs(app); return card(id); };

  let current = await ask();
  assert.deepEqual([current.neighborhoodStatus, current.neighborhoodError, current.neighborhood], ['failed', 'Fallo simulado del modelo; no se reintenta.', undefined]);
  assert.deepEqual(askedEvents(app, id), []);
  assert.equal(app.ledger.summary().categories.research.reservedUsd, reserved);
  assert.deepEqual(realSide(current), realSide(before));

  // A paid answer with nobody from the world in it is not an answer: its cost stays, nothing else does.
  mode = 'invented';
  const spent = app.ledger.summary().categories.research.spentUsd;
  current = await ask();
  assert.equal(current.neighborhoodStatus, 'failed');
  assert.match(current.neighborhoodError, /La respuesta del barrio llegó incompleta: no responde ningún vecino del barrio y hacen falta al menos 3\. El consumo de la llamada quedó registrado/);
  assert.equal(current.neighborhood, undefined);
  assert.deepEqual(askedEvents(app, id), []);
  assert.ok(app.ledger.summary().categories.research.spentUsd > spent);

  // A good answer clears the error; a later failure keeps that answer and adds no question.
  mode = 'ok';
  current = await ask();
  assert.deepEqual([current.neighborhoodStatus, current.neighborhoodError, current.neighborhood.respondents.length], ['ready', null, 3]);
  assert.equal(askedEvents(app, id).length, 1);
  const kept = current.neighborhood;
  mode = 'throw';
  current = await ask();
  assert.deepEqual([current.neighborhoodStatus, current.neighborhoodError, current.neighborhood], ['failed', 'Fallo simulado del modelo; no se reintenta.', kept]);
  assert.equal(askedEvents(app, id).length, 1);
  assert.equal(model.asking.calls, 4);
  assert.deepEqual(app.snapshot().system.activeJobs, []);
});

test('si ningún vecino se parece, se guarda tal cual y no se pregunta a nadie en el barrio', async t => {
  const context = await fixture(t, { script: { neighborhood: material => neighborhoodAnswer(material, { fit: 'none', fitReason: 'Nadie en el barrio trabaja a turnos.', respondents: [] }) } });
  const { app, post, card } = context;
  const id = await realCard(context);
  const events = app.engine.getState().events.length;
  assert.equal((await post(`/api/opportunities/${id}/neighborhood`, {})).status, 202);
  await finishJobs(app);
  const current = await card(id);
  assert.deepEqual([current.neighborhoodStatus, current.neighborhood.fit, current.neighborhood.fitReason, current.neighborhood.respondents], ['ready', 'none', 'Nadie en el barrio trabaja a turnos.', []]);
  assert.equal(current.neighborhood.suggestedQueries.length, 3);
  // A question with no addressee would reach every resident: none is recorded.
  assert.equal(app.engine.getState().events.length, events);
});

test('una ficha nacida de una unión a la que ya respondió el barrio no se retira al separar: el trabajo pagado se conserva y sigue sin contar como origen', async t => {
  const context = await fixture(t, { script: { merge: uniteAll } });
  const { app, get, post, configure, onlyNiche, card } = context;
  await configure();
  await onlyNiche();
  const a = storedProblem(app, 'cuadrante', 2, 'unmet_need');
  storedProblem(app, 'permuta', 1, 'unmet_need');
  assert.equal((await post('/api/signals/merge-related', {})).status, 202);
  await finishJobs(app);
  const [united] = (await get('/api/signals')).body.clusters;
  assert.equal((await post(`/api/opportunities/signal-${a}/neighborhood`, {})).status, 202);
  await finishJobs(app);
  // Signals stored without «who» leave that part of the material empty; the card's cluster still gives the counts.
  assert.deepEqual(context.model.asking.requests[0].material.whoSuffers, []);
  assert.deepEqual([(await card(`signal-${a}`)).neighborhood.signalsAtAsk, (await card(`signal-${a}`)).neighborhood.originsAtAsk], [3, 3]);

  const undone = await post(`/api/signals/merges/${united.merges[0].id}/undo`, {});
  assert.deepEqual([undone.status, undone.body.card], [200, 'kept']);
  const stored = await card(`signal-${a}`);
  // The problem is back to its own two origins: the answer of the neighbourhood added none.
  assert.deepEqual([stored.signalIds.length, stored.signalEvidence.length, stored.neighborhoodStatus, stored.signalCounts, app.signals.getCluster(a)!.independentOrigins],
    [2, 2, 'ready', { signals: 2, origins: 2, sinceAsk: { signals: 0, origins: 0 } }, 2]);
});

test('la calle cuenta por fecha: unir después de preguntar no trae señales nuevas, y separar no esconde la que entra después', async t => {
  // Whatever arrives joins the problem of the card, never the one that is united and separated around it.
  const context = await fixture(t, { script: { merge: uniteAll, cluster: material => {
    const own = material.clusters.find((cluster: any) => cluster.title !== 'Problema permuta');
    return own ? { assignments: material.signals.map((signal: any) => ({ signalId: signal.signalId, clusterId: own.clusterId })), newClusters: [] } : undefined;
  } } });
  const { app, clock, get, post, card, paste, run } = context;
  const id = await realCard(context);
  // Two complaints about a related problem, stored before the question: they are not news whatever happens to them later.
  const other = storedProblem(app, 'permuta', 2, 'unmet_need');
  clock.now += HOUR;
  assert.equal((await post(`/api/opportunities/${id}/neighborhood`, {})).status, 202);
  await finishJobs(app);
  let current = await card(id);
  assert.deepEqual([current.neighborhood.signalsAtAsk, current.neighborhood.originsAtAsk, current.signalCounts], [3, 3, { signals: 3, origins: 3, sinceAsk: { signals: 0, origins: 0 } }]);

  // A union moves those two complaints to the problem of the card. Its totals grow; nothing came from the street.
  clock.now += HOUR;
  assert.equal((await post('/api/signals/merge-related', {})).status, 202);
  await finishJobs(app);
  const [united] = (await get('/api/signals')).body.clusters;
  assert.deepEqual([united.opportunityId, united.merges.length, app.signals.getCluster(other)], [id, 1, null]);
  current = await card(id);
  assert.deepEqual(current.signalCounts, { signals: 5, origins: 5, sinceAsk: { signals: 0, origins: 0 } });
  assert.equal(current.signalEvidence.length, 5);

  // A real complaint arrives while they are united, from someone already heard before the question: a signal, not an origin.
  clock.now += HOUR;
  const [again] = app.signals.insertRawItems([{ source: 'manual', externalId: 'permuta-otra-vez', nicheId: 'turnos', url: testSource('permuta-0'), originKey: 'manual:permuta-0', title: '',
    text: 'Otra semana igual: para cambiar un turno tengo que perseguir a tres personas por el grupo.', fetchedAt: clock.now }]).inserted;
  const [repeat] = app.signals.insertSignals([{ itemId: again.id, kind: 'complaint', problem: 'Problema permuta', who: '', currentTool: '', failureMode: '', workaround: '',
    frequency: 'unknown', intensity: 3, quote: 'para cambiar un turno tengo que perseguir a tres personas', verification: 'verbatim' }]);
  app.signals.assignSignals(united.id, [repeat.id]);
  assert.deepEqual((await card(id)).signalCounts, { signals: 6, origins: 5, sinceAsk: { signals: 1, origins: 0 } });

  // «Separar» takes the two old complaints back and the totals fall below those of the question.
  clock.now += HOUR;
  assert.equal((await post(`/api/signals/merges/${united.merges[0].id}/undo`, {})).status, 200);
  current = await card(id);
  assert.deepEqual([current.signalCounts.signals, current.signalCounts.origins, app.signals.getCluster(other)!.signalCount], [4, 4, 2]);
  // The complaint that arrived after the union stayed with the card's problem, and it is still the one new signal;
  // its author is now a new origin for this problem, which no longer holds the earlier complaint of that person.
  assert.deepEqual(current.signalCounts.sinceAsk, { signals: 1, origins: 1 });

  // And one more from the street, from someone new: two since the question, however the totals moved meanwhile.
  clock.now += HOUR;
  await paste(COMPLAINTS[3]);
  await run();
  current = await card(id);
  assert.deepEqual([current.signalCounts, current.neighborhood.signalsAtAsk], [{ signals: 5, origins: 5, sinceAsk: { signals: 2, origins: 2 } }, 3]);
});

// ---- Weekly pass of the web scout -------------------------------------------------

test('la pasada semanal busca solo con el explorador web en los nichos activos marcados, cada 7 días, y no mueve el reloj de la búsqueda diaria', async t => {
  const network = stackFetch();
  const context = await fixture(t, { fetchImpl: network.fetchImpl });
  const { app, clock, get, post, configure, onlyNiche, model } = context;
  const DAY = 24 * HOUR;
  await configure();
  await onlyNiche({ hnQueries: ['shift swap'], stackQueries: ['shift swap small business'], webQueries: ['quejas cuadrante de turnos'] });
  for (const niche of [{ id: 'viajes', name: 'Viajes', webQueries: ['gastos de un viaje en grupo foro'] },
    { id: 'mesa', name: 'Juegos de mesa', webQueries: ['board game night app forum'], enabled: false }]) {
    assert.equal((await post('/api/signals/niches', { language: 'es', country: 'es', ...niche })).status, 200);
  }

  // Off by default, with nothing ticked and nothing to start.
  let view = (await get('/api/signals')).body;
  assert.deepEqual(view.weekly, { schedule: 'off', niches: [], sources: ['web_scout'], lastAt: null, nextAt: null });
  assert.equal(await app.runScheduledSignals(), false);

  // What is invalid is refused whole, and nothing is written.
  for (const body of [{ weekly: 'daily' }, { weekly: true }, { weeklyNiches: 'viajes' }, { weeklyNiches: ['no-existe'] }, { weeklyNiches: ['Mal'] },
    { weekly: 'weekly', weeklyNiches: ['no-existe'] }, { weekly: 'weekly', sources: ['otra'] }]) {
    assert.equal((await post('/api/signals/schedule', body)).status, 400, JSON.stringify(body));
  }
  assert.deepEqual([app.signals.getSetting('weekly'), app.signals.getSetting('weekly.niches')], [null, null]);

  // Switched on with no niche ticked, it has nothing to search and records no attempt.
  assert.equal((await post('/api/signals/schedule', { weekly: 'weekly' })).body.weekly.schedule, 'weekly');
  assert.equal(await app.runScheduledSignals(), false);
  assert.equal(app.signals.getSetting('weekly.last_attempt'), null);

  // Ticked niches are saved in the order of the list. An inactive one stays ticked and is not searched.
  view = (await post('/api/signals/schedule', { weeklyNiches: ['mesa', 'viajes', 'viajes'] })).body;
  assert.deepEqual(view.weekly.niches, ['viajes', 'mesa']);
  assert.equal(await app.runScheduledSignals(), true);
  await finishJobs(app);
  let run = (await get('/api/signals')).body.runs[0];
  assert.deepEqual([run.summary.sources, run.summary.niches, run.status], [['web_scout'], ['viajes'], 'completed']);
  assert.equal(model.calls.scout, 1);
  assert.deepEqual(network.urls, [], 'la pasada semanal no descarga de ninguna API');
  view = (await get('/api/signals')).body;
  assert.deepEqual([view.weekly.lastAt, view.weekly.nextAt], [NOW, NOW + 7 * DAY]);

  // The daily search does not take the weekly pass for its last search: switched on now, it starts at once.
  assert.equal((await post('/api/signals/schedule', { schedule: 'daily' })).status, 200);
  assert.equal(await app.runScheduledSignals(), true);
  await finishJobs(app);
  run = (await get('/api/signals')).body.runs[0];
  assert.deepEqual([run.summary.sources, run.summary.niches], [['hacker_news', 'stack_exchange'], ['turnos', 'viajes']]);
  assert.equal(model.calls.scout, 1);

  // Not before seven days. When both are due, the daily search goes first and the pass right after it.
  clock.now += 6 * DAY;
  assert.equal(await app.runScheduledSignals(), true, 'la diaria sí toca');
  await finishJobs(app);
  assert.equal(await app.runScheduledSignals(), false, 'faltan horas para los 7 días');
  clock.now += DAY;
  assert.equal(await app.runScheduledSignals(), true);
  await finishJobs(app);
  assert.deepEqual((await get('/api/signals')).body.runs[0].summary.sources, ['hacker_news', 'stack_exchange']);
  const dailyAt = clock.now;
  clock.now += 2 * HOUR;
  assert.equal(await app.runScheduledSignals(), true);
  await finishJobs(app);
  assert.deepEqual((await get('/api/signals')).body.runs[0].summary.sources, ['web_scout']);
  assert.equal(model.calls.scout, 2);
  const health = (await get('/api/health')).body;
  assert.equal(health.daily.nextAt, dailyAt + DAY);
  assert.equal(health.weekly.nextAt, clock.now + 7 * DAY);
  const signalClock = (await get('/api/signals?filter=play')).body.searchClock;
  assert.deepEqual(signalClock, { daily: health.daily, weekly: health.weekly });
  // The next daily search counts from the daily one, not from the pass two hours later.
  clock.now = dailyAt + DAY;
  assert.equal(await app.runScheduledSignals(), true);
  await finishJobs(app);
  assert.deepEqual((await get('/api/signals')).body.runs[0].summary.sources, ['hacker_news', 'stack_exchange']);

  // Without Claude nothing starts and no attempt is recorded; switched off it stops; the settings survive a restart.
  clock.now += 8 * DAY;
  assert.equal((await post('/api/signals/schedule', { schedule: 'off' })).status, 200);
  await configure({ pilotEnabled: true });
  const attempt = app.signals.getSetting('weekly.last_attempt');
  assert.equal(await app.runScheduledSignals(), false);
  assert.equal(app.signals.getSetting('weekly.last_attempt'), attempt);
  await configure({ pilotEnabled: false });
  assert.equal((await post('/api/signals/schedule', { weekly: 'off' })).body.weekly.schedule, 'off');
  assert.equal(await app.runScheduledSignals(), false);
  assert.equal((await post('/api/signals/schedule', { weekly: 'weekly' })).status, 200);
  await app.close();
  const restored = await createApplication({ dataDir: context.directory, tickEnabled: false, fetchImpl: offline, clientFactory: () => brain().client });
  try {
    assert.deepEqual([restored.signals.getSetting('weekly'), JSON.parse(restored.signals.getSetting('weekly.niches') ?? 'null')], ['weekly', ['viajes', 'mesa']]);
  } finally { await restored.close(); }
});

test('la pasada semanal tiene el mismo tope por ejecución y la misma reserva de investigación que la búsqueda diaria', async t => {
  const queries = ['gastos de un viaje en grupo foro', 'repartir gastos viaje amigos', 'app viaje en grupo opiniones', 'organizar viaje en grupo quejas'];
  const { app, clock, get, post, configure, onlyNiche, model } = await fixture(t, { costs: { scout: 0.6 }, reserveCosts: true });
  await configure();
  await onlyNiche({ webQueries: queries });
  assert.equal((await post('/api/signals/schedule', { weekly: 'weekly', weeklyNiches: ['turnos'] })).status, 200);
  assert.equal(await app.runScheduledSignals(), true);
  await finishJobs(app);
  let view = (await get('/api/signals')).body;
  assert.equal(model.calls.scout, 1);
  assert.deepEqual([view.runs[0].status, view.runs[0].summary.costUsd], ['stopped', 0.6]);
  assert.match(view.runs[0].summary.stopReason, /próxima reserva no cabe en el tope de 1,00 USD/i);

  // Down to the research reserve, it waits without recording an attempt, and resumes when there is room.
  const research = app.ledger.summary().categories.research;
  const hold = Math.round((research.remainingUsd - view.scheduleLimits.reserveUsd + 0.5) * 100) / 100;
  app.ledger.reserve({ id: 'retenida', category: 'research', model: LIFE_MODEL, purpose: 'Reserva de prueba', maxUsd: hold });
  clock.now += 8 * 24 * HOUR;
  const attempt = app.signals.getSetting('weekly.last_attempt');
  assert.equal(await app.runScheduledSignals(), false);
  assert.equal(app.signals.getSetting('weekly.last_attempt'), attempt);
  app.ledger.release('retenida');
  assert.equal(await app.runScheduledSignals(), true);
  await finishJobs(app);
});

// ---- A new ficha against the decided ones -------------------------------------------

const OTHER_WORDING = [
  'Para permutar un turno con un compañero tengo que pedirlo por escrito y esperar días a que alguien lo confirme.',
  'En la tienda cambiamos turnos por WhatsApp porque la app del trabajo no deja hacer permutas entre empleados.',
  'Nadie sabe qué cambios de turno están confirmados: los apuntamos en un papel en el almacén.',
];
/** Grouping that sends the complaints worded differently to a new problem instead of the one that has the ficha. */
const newProblem = (material: any) => ({ assignments: [], newClusters: [{ semanticKey: 'permutas-por-escrito', title: 'Permutar turnos sin papel ni WhatsApp',
  problem: 'Los cambios de turno se piden por escrito o por mensajes y nadie sabe cuáles están confirmados', signalIds: material.signals.map((signal: any) => signal.signalId),
  nature: 'unmet_need', captive: false, natureReason: 'Coordinan los cambios a mano.' }] });

test('una posible coincidencia enlaza la decisión anterior sin descartar la ficha nueva', async t => {
  const context = await fixture(t, { script: { cluster: (material: any, _input: any, call: number) => call === 1 ? undefined : newProblem(material),
    similar: (material: any) => ({ matchRef: material.decided[0].ref, sure: true, reason: 'La misma encargada, el mismo cambio de turno que nadie confirma.' }) } });
  const { app, clock, paste, run, post, card, cards, model } = context;
  const first = await realCard(context);
  assert.equal(model.comparing.calls, 0, 'sin fichas decididas no hay nada con qué comparar');
  const original = await card(first);
  assert.equal((await post(`/api/opportunities/${first}/dismiss`, { reason: 'No me interesa este sector por ahora.' })).status, 200);

  clock.now += HOUR;
  for (const text of OTHER_WORDING) await paste(text);
  const view = await run();
  assert.equal(model.comparing.calls, 1);
  const { input, material } = model.comparing.requests[0];
  assert.deepEqual([input.category, input.effort, input.webSearch], ['research', 'low', undefined]);
  assert.equal(material.problem.title, 'Permutar turnos sin papel ni WhatsApp');
  assert.equal(material.problem.quotes.length, 3);
  assert.deepEqual(material.decided.map((entry: any) => [entry.ref, entry.decision, entry.title, entry.detail]),
    [['f1', 'dismissed', original.title, 'No me interesa este sector por ahora.']]);
  // No stored id leaves the server: the model answers with a short reference.
  assert.equal(input.messages[0].content.includes(first), false);

  const born = (await cards()).find(item => item.id !== first && item.synthetic === false);
  assert.ok(born, 'la ficha nace, para que sus citas no se pierdan');
  assert.equal(born.status, 'candidate');
  assert.equal(born.dismissalReason, undefined);
  assert.deepEqual(born.similarTo, { id: first, title: original.title, decision: 'dismissed', reason: 'La misma encargada, el mismo cambio de turno que nadie confirma.' });
  assert.equal(born.manualResearchOnly, true);
  assert.ok(view.runs[0].summary.notes.some((line: string) => /posible coincidencia con «.+».*revisión manual/.test(line)));
  assert.equal(view.runs[0].summary.opportunitiesCreated, 1);
  assert.equal(model.calls.research, 0);

  // The earlier decision stands and the new evidence can be researched manually.
  assert.equal((await card(first)).status, 'dismissed');
  assert.equal(born.eligibility.canInvestigate, true);
  // A ficha that already exists is never compared again.
  clock.now += HOUR;
  await paste(COMPLAINTS[3]);
  await run();
  assert.equal(model.comparing.calls, 1);
  assert.equal(app.engine.getState().opportunities.filter(item => item.synthetic === false).length, 2);
});

test('una ficha nueva que es el mismo problema que una ya investigada nace marcada y no se investiga sola; la duda del modelo no cuenta', async t => {
  let sure = true;
  const context = await fixture(t, { script: { cluster: (material: any, _input: any, call: number) => call === 1 ? undefined : newProblem(material),
    similar: (material: any) => ({ matchRef: material.decided[0].ref, sure, reason: 'El mismo cambio de turno.' }) } });
  const { clock, paste, run, post, card, cards, model } = context;
  const first = await realCard(context);
  assert.equal((await post(`/api/opportunities/${first}/research`, {})).status, 202);
  await finishJobs(context.app);
  assert.ok((await card(first)).research);
  const researchCalls = model.calls.research;

  clock.now += HOUR;
  for (const text of OTHER_WORDING) await paste(text);
  await run({ sources: [], autoResearch: 1 });
  const born = (await cards()).find(item => item.id !== first && item.synthetic === false);
  assert.equal(born.status, 'candidate');
  assert.deepEqual([born.similarTo.id, born.similarTo.decision, born.manualResearchOnly], [first, 'researched', true]);
  assert.equal(model.calls.research, researchCalls, 'no se paga otra vez la misma investigación');
  assert.match(model.comparing.requests[0].material.decided[0].detail, /^Explorar\. Hay alternativas/);

  // When the model is not sure, the new ficha is born as any other.
  sure = false;
  await post(`/api/signals/niches`, { id: 'otro', name: 'Otro', language: 'es', country: 'es' });
  for (const text of ['Cada vez que alguien pide un cambio de turno lo tengo que apuntar en una libreta y avisar a todos.',
    'Los cambios de turno de la cocina los llevamos en un grupo de mensajes y siempre se pierde alguno.',
    'No hay manera de que el equipo vea qué cambios de turno se han aprobado esta semana.']) {
    assert.equal((await post('/api/signals/manual', { nicheId: 'otro', text, url: testSource(text) })).status, 200);
  }
  await run({ sources: [], nicheIds: ['otro'] });
  const plain = (await cards()).find(item => item.nicheId === 'otro');
  assert.deepEqual([plain.status, plain.similarTo, plain.manualResearchOnly], ['candidate', undefined, undefined]);
});

test('si la comparación con las fichas decididas no se puede hacer, la ficha espera a la siguiente ejecución en vez de nacer sin comparar', async t => {
  let failing = true;
  const context = await fixture(t, { script: { cluster: (material: any, _input: any, call: number) => call === 1 ? undefined : newProblem(material),
    similar: () => { if (failing) throw new Error('fallo de red simulado'); return { matchRef: '', sure: false, reason: 'Ninguna.' }; } } });
  const { clock, paste, run, post, cards } = context;
  const first = await realCard(context);
  assert.equal((await post(`/api/opportunities/${first}/dismiss`, { reason: 'No me interesa este sector por ahora.' })).status, 200);
  clock.now += HOUR;
  for (const text of OTHER_WORDING) await paste(text);
  let view = await run();
  assert.equal((await cards()).filter(item => item.synthetic === false).length, 1);
  assert.ok(view.runs[0].summary.errors.some((line: string) => /pendiente: no se pudo comparar con las fichas ya decididas \(fallo de red simulado\)\. Se intenta en la siguiente ejecución/.test(line)));
  failing = false;
  view = await run();
  const born = (await cards()).find(item => item.id !== first && item.synthetic === false);
  assert.deepEqual([born?.status, born?.similarTo], ['candidate', undefined]);
  assert.equal(view.runs[0].summary.opportunitiesCreated, 1);
});

// ---- Screening against the tools that exist (2026-11-21) ---------------------

const COVERED = { verdict: 'covered', sure: true, tools: ['Turnario', 'Cuadrantes Pro'], gap: '', reason: 'Las citas preguntan cómo cambiar un turno, y esas apps ya dejan intercambiarlos.' };

test('la criba sin búsqueda guarda una sugerencia de cobertura sin descartar la ficha', async t => {
  const context = await fixture(t, { costs: { coverage: 0.008 }, script: { coverage: () => COVERED } });
  const { model, get } = context;
  const id = await realCard(context);
  const born = await context.card(id);
  // Before it is born it is checked once, with the research model, its niche and its real quotes.
  assert.equal(model.checking.calls, 1);
  const [{ input, material }] = model.checking.requests;
  assert.deepEqual([input.model, input.category, input.effort, input.outputSchema.required], ['claude-sonnet-5-5', 'research', 'low', ['verdict', 'sure', 'tools', 'gap', 'reason']]);
  assert.equal(material.problem.niche.name, 'Turnos');
  assert.equal(material.problem.quotes.length, 3);
  assert.ok(material.problem.quotes.every((quote: any) => COMPLAINTS.slice(0, 3).some(text => text.includes(quote.quote))));
  assert.equal(born.status, 'candidate');
  assert.equal(born.dismissalReason, undefined);
  assert.equal(born.reviewHistory, undefined);
  assert.deepEqual([born.coverage.verdict, born.coverage.sure, born.coverage.tools, born.coverage.origins, born.coverage.model], ['covered', true, ['Turnario', 'Cuadrantes Pro'], 3, 'claude-sonnet-5-5']);
  assert.equal(born.newSignalsSinceDismissal, undefined);
  const view = (await get('/api/signals')).body;
  const summary = view.runs[0].summary;
  assert.deepEqual([summary.opportunitiesCreated, summary.coveredDismissed, summary.lowPriorityDismissed, summary.errors], [1, 0, 0, []]);
  assert.ok(summary.notes.includes('[Turnos] Ficha de «Intercambiar turnos sin llamar al jefe»: posible cobertura con Turnario y Cuadrantes Pro, pendiente de comprobar.'));
  // The check is paid and counted with the run.
  assert.ok(summary.costUsd >= 0.008);
  // Nothing to repeat: the next run with no new origin does not check it again.
  await context.run();
  assert.equal(model.checking.calls, 1);
});

test('con dudas, la ficha sigue abierta y guarda lo que se sabe de las herramientas que hay', async t => {
  const context = await fixture(t, { script: { coverage: () => ({ ...COVERED, sure: false }) } });
  const id = await realCard(context);
  const born = await context.card(id);
  assert.deepEqual([born.status, born.dismissalReason, born.coverage.verdict, born.coverage.sure, born.coverage.tools], ['candidate', undefined, 'covered', false, ['Turnario', 'Cuadrantes Pro']]);
  assert.equal((await context.get('/api/signals')).body.runs[0].summary.coveredDismissed, 0);
});

test('una ficha descartada por la criba vuelve si llegan quejas nuevas que muestran un hueco; si después la decide el dueño, la criba no la toca', async t => {
  const answers = [COVERED, { verdict: 'underserved', sure: true, tools: ['Turnario'], gap: 'Turnario no deja permutar turnos desde el móvil.', reason: 'La cita nueva dice que sigue con WhatsApp.' }];
  const context = await fixture(t, { script: { coverage: (_material, _input, call) => answers[Math.min(call, answers.length) - 1] } });
  const { app, model, paste, run, post, card } = context;
  const id = await realCard(context);
  // Fixture of a legacy automatic dismissal. Saving a new coverage suggestion does not create one.
  await app.engine.mutate(world => {
    const historical = world.opportunities.find(item => item.id === id)!;
    Object.assign(historical, { status: 'dismissed', dismissalReason: 'Herramientas conocidas.', reviewHistory: [
      { kind: 'dismiss', actor: 'system', rule: 'coverage', previousStatus: 'candidate' },
    ] });
  });
  assert.equal((await card(id)).status, 'dismissed');
  // A fourth origin: checked again with every quote, and the gap brings it back.
  await paste(COMPLAINTS[3]);
  let view = await run();
  assert.equal(model.checking.calls, 2);
  assert.equal(model.checking.requests[1].material.problem.quotes.length, 4);
  let now = await card(id);
  assert.deepEqual([now.status, now.dismissalReason, now.newSignalsSinceDismissal, now.coverage.verdict, now.coverage.origins], ['candidate', null, 0, 'underserved', 4]);
  assert.deepEqual([now.reviewHistory.at(-1).kind, now.reviewHistory.at(-1).actor, now.reviewHistory.at(-1).reason],
    ['screen_reopen', 'system', 'Las citas nuevas cambian la revisión de cobertura. Turnario no deja permutar turnos desde el móvil.']);
  assert.ok(view.runs[0].summary.notes.includes('[Turnos] Ficha de «Intercambiar turnos sin llamar al jefe» reabierta: las quejas nuevas muestran un hueco: Turnario no deja permutar turnos desde el móvil.'));
  // The owner dismisses it: their decision stands, however many origins arrive.
  assert.equal((await post(`/api/opportunities/${id}/dismiss`, { reason: 'No me interesa este sector.' })).status, 200);
  await paste(COMPLAINTS[4]);
  view = await run();
  now = await card(id);
  assert.equal(model.checking.calls, 2);
  assert.deepEqual([now.status, now.dismissalReason, now.newSignalsSinceDismissal], ['dismissed', 'No me interesa este sector.', 1]);
});

test('una ficha nueva enlaza un descarte automático histórico sin heredarlo', async t => {
  const context = await fixture(t, { script: {
    coverage: () => COVERED,
    similar: (material: any) => ({ matchRef: material.decided[0].ref, sure: true, reason: 'La misma persona y el mismo cambio de turno.' }),
  } });
  const { app, model, card } = context;
  const first = await realCard(context);
  await app.engine.mutate(world => {
    const historical = world.opportunities.find(item => item.id === first)!;
    Object.assign(historical, { status: 'dismissed', dismissalReason: 'Cobertura de una revisión anterior.', reviewHistory: [
      { kind: 'dismiss', actor: 'system', rule: 'coverage', previousStatus: 'candidate' },
    ] });
  });
  const twin = await card(first);
  // A second problem, already at the threshold, reaches the card step through a reclassification.
  storedProblem(app, 'gemelo', 3, 'app_defect');
  assert.equal((await context.post('/api/signals/reclassify', {})).status, 202);
  await finishJobs(app);
  const born = (await context.cards()).find(item => item.provenance?.realSignal && item.id !== first);
  assert.ok(born, 'el problema gemelo debe tener ficha');
  assert.equal(born.status, 'candidate');
  assert.equal(born.dismissalReason, undefined);
  assert.deepEqual([born.similarTo.id, born.similarTo.decision, born.manualResearchOnly], [twin.id, 'dismissed', true]);
  // Same as a decided one: nothing left to check.
  assert.equal(model.checking.calls, 1);
});

test('las fichas de prioridad baja que nadie tocó pasan a descartadas sin pagar nada; lo que el dueño promueve o decide no se toca', async t => {
  const context = await fixture(t);
  const { app, model, post, run, cards, configure, onlyNiche } = context;
  await configure();
  await onlyNiche();
  // Three low problems with a ficha from before the screening, and one the owner promoted by hand.
  const owner = storedProblem(app, 'del-dueno', 3, 'app_defect', { solver: 'owner_only' });
  const covered = storedProblem(app, 'consejo', 3, 'covered');
  const price = storedProblem(app, 'precio', 3, 'pricing');
  const kept = storedProblem(app, 'mano', 1, 'pricing');
  for (const id of [owner, covered, price]) {
    const ficha = await post(`/api/signals/clusters/${id}/promote`, {});
    assert.equal(ficha.status, 200, ficha.body.error);
  }
  // Promoted by hand they would be the owner's; without the mark they stand for fichas born before the screening.
  await app.engine.mutate(world => { for (const item of world.opportunities) if (item.provenance?.realSignal) delete item.promotedBy; });
  const promoted = await post(`/api/signals/clusters/${kept}/promote`, {});
  assert.equal(promoted.status, 200, promoted.body.error);
  const view = await run();
  const summary = view.runs[0].summary;
  assert.equal(model.checking.calls, 0);
  assert.deepEqual([summary.lowPriorityDismissed, summary.coveredDismissed, summary.opportunitiesUpdated, summary.errors], [2, 0, 0, []]);
  assert.ok(summary.notes.includes('[Turnos] 2 fichas de prioridad baja pasan a descartadas: solo las arregla su dueño, ya hay herramientas o son el fallo o el precio de una app que se puede cambiar. Se pueden reabrir.'));
  const reasons = Object.fromEntries((await cards()).filter(item => item.provenance?.realSignal).map(item => [item.title.replace('Problema ', ''), [item.status, String(item.dismissalReason ?? '')]]));
  assert.deepEqual(Object.keys(reasons).sort(), ['consejo', 'del-dueno', 'mano', 'precio']);
  assert.match(reasons['del-dueno'][1], /^Solo lo arregla su dueño: un producto independiente no puede quitarlo\. Motivo anterior de del-dueno\.$/);
  assert.equal(reasons.consejo[1], '');
  assert.match(reasons.precio[1], /^Es el fallo o el precio de una app que se puede cambiar por otra\. Motivo anterior de precio\.$/);
  assert.deepEqual([reasons.mano[0], reasons['del-dueno'][0], reasons.consejo[0], reasons.precio[0]], ['candidate', 'dismissed', 'candidate', 'dismissed']);
  // A second run has nothing left to do.
  const again = (await run()).runs[0].summary;
  assert.deepEqual([again.lowPriorityDismissed, model.checking.calls, model.calls.classify, again.costUsd], [0, 0, 0, 0]);
});

test('al arrancar, la regla de prioridad descarta también lo investigado que solo arregla su dueño; lo que el dueño mantuvo o reabrió se queda', async t => {
  const context = await fixture(t);
  const { app, post, card, directory } = context;
  const id = await realCard(context);
  assert.equal((await post(`/api/opportunities/${id}/research`, {})).status, 202);
  await finishJobs(app);
  assert.equal((await card(id)).status, 'researched');
  // Two more researched fichas from the same niche: one the owner kept against a suggestion, one reopened by the owner.
  const kept = storedProblem(app, 'mantenida', 3, 'unmet_need');
  const reopened = storedProblem(app, 'reabierta', 3, 'unmet_need');
  const ids: Record<string, string> = {};
  for (const [key, cluster] of [['mantenida', kept], ['reabierta', reopened]] as const) {
    const promoted = await post(`/api/signals/clusters/${cluster}/promote`, {});
    ids[key] = promoted.body.opportunityId;
  }
  await app.engine.mutate(world => {
    for (const item of world.opportunities) {
      if (item.id === ids.mantenida) Object.assign(item, { promotedBy: undefined, status: 'observing', research: { recommendation: 'resolved' },
        reviewHistory: [{ kind: 'resolution_kept', actor: 'observer', realTime: NOW, simTime: NOW, previousStatus: 'observing' }] });
      if (item.id === ids.reabierta) Object.assign(item, { promotedBy: undefined, status: 'observing',
        reviewHistory: [{ kind: 'dismiss', actor: 'observer', reason: 'x' }, { kind: 'reopen', actor: 'observer', reason: 'Hay evidencia nueva de verdad.' }] });
    }
  });
  // Stored as an earlier run left them: all three problems are now only their owner's to fix.
  const clusterOf = async (opportunityId: string) => (await card(opportunityId)).clusterId as string;
  for (const opportunityId of [id, ids.mantenida, ids.reabierta]) app.signals.setClusterNature(await clusterOf(opportunityId), { nature: 'unmet_need', captive: true, solver: 'owner_only', reason: 'Solo la administración da citas.', source: 'model' });
  await app.close();
  const restored = await createApplication({ dataDir: directory, tickEnabled: false, fetchImpl: offline, clientFactory: () => brain().client });
  try {
    const read = (opportunityId: string) => restored.engine.getState().opportunities.find(item => item.id === opportunityId)!;
    const swept = read(id);
    assert.deepEqual([swept.status, (swept.research as any).recommendation, (swept.reviewHistory as any[]).at(-1).rule], ['dismissed', 'explore', 'priority']);
    assert.equal(swept.dismissalReason, 'Solo lo arregla su dueño: un producto independiente no puede quitarlo. Solo la administración da citas.');
    // The card's own copy of the classification waits for the next run, as always.
    assert.equal(swept.solver, null);
    assert.deepEqual([read(ids.mantenida).status, read(ids.reabierta).status], ['observing', 'observing']);
  } finally { await restored.close(); }
});

test('un mercado saturado y una alternativa sin cita decisiva quedan pendientes; la reapertura protege la decisión del dueño', async t => {
  const answer = (patch: Record<string, unknown>) => ({ summary: 'Hay alternativas consolidadas.', alternatives: [
    { name: 'Alternativa de prueba', url: RESEARCH_URL, fit: 'Cubre el caso.', limitations: '', complaints: '' },
    { name: 'Shiftbase', url: '', fit: 'También lo cubre.', limitations: '', complaints: '' }],
  pain: { intensity: 'medium', frequency: '', currentWorkaround: '', whoPays: '' }, uncertainties: [], counterEvidence: [], nextTest: 'Entrevistar a cinco encargadas.', ...patch });
  let reply: Record<string, unknown> = answer({ recommendation: 'insufficient_evidence', saturation: 'contested' });
  const context = await fixture(t, { script: { research: () => reply, additionalCitations: [{
    title:'Comparativa',url:'https://comparison.example.test/turnos',citedText:'Hay varios productos consolidados para organizar turnos.'
  }] } });
  const { app, post, card } = context;
  const id = await realCard(context);
  const research = async () => { const started = await post(`/api/opportunities/${id}/research`, {}); assert.equal(started.status, 202, started.body.error); await finishJobs(app); return card(id); };
  // Inconclusive in a contested market: still open.
  let now = await research();
  assert.deepEqual([now.status, now.resolutionSuggested], ['observing', false]);
  // The number of competitors does not establish that one solves the task.
  reply = answer({ recommendation: 'insufficient_evidence', saturation: 'crowded' });
  now = await research();
  assert.deepEqual([now.status, now.research.saturation, now.resolutionSuggested, now.reviewHistory.at(-1).kind], ['observing', 'crowded', false, 'research_replaced']);
  reply = answer({ recommendation: 'resolved', saturation: 'crowded' });
  now = await research();
  assert.deepEqual([now.status, now.research.assessment, now.resolutionSuggested], ['observing', 'provisional', false]);
  // A later search does not turn a provisional verdict into a dismissal.
  await context.run();
  assert.equal((await card(id)).status, 'observing');
  assert.equal((await post(`/api/opportunities/${id}/dismiss`, { reason: 'Dejo esta ficha para otra revisión.' })).status, 200);
  // The owner reopens it: from then on a report only suggests.
  const reopened = await post(`/api/opportunities/${id}/reopen`, { reason: 'Quiero mirarla otra vez.' });
  assert.equal(reopened.status, 200, reopened.body.error);
  reply = answer({ recommendation: 'resolved', saturation: 'crowded', decisiveEvidence: RESEARCH_COVERED });
  now = await research();
  assert.deepEqual([now.status, now.resolutionSuggested], ['observing', true]);
});

test('la investigación cierra la ficha con una alternativa y cita decisivas salvo si la promovió el dueño', async t => {
  const reply = { summary: 'Hay una alternativa que cubre el caso.', alternatives: [{ name: 'Alternativa de prueba', url: RESEARCH_URL, fit: 'Cubre el caso.', limitations: '', complaints: '' }],
    pain: { intensity: 'low', frequency: '', currentWorkaround: '', whoPays: '' }, saturation: 'contested', uncertainties: [], counterEvidence: [], nextTest: 'Comprobar el flujo.', recommendation: 'resolved', decisiveEvidence: RESEARCH_COVERED };
  const context = await fixture(t, { script: { research: () => reply } });
  const { app, post, card } = context;
  const id = await realCard(context);
  const promoted = (await post(`/api/signals/clusters/${storedProblem(app, 'del-dueno', 3, 'unmet_need')}/promote`, {})).body.opportunityId as string;
  for (const target of [id, promoted]) assert.equal((await post(`/api/opportunities/${target}/research`, {})).status, 202);
  await finishJobs(app);
  const closed = await card(id);
  assert.deepEqual([closed.status, closed.reviewHistory.at(-1).rule, closed.dismissalReason], ['dismissed', 'research', `La investigación cita a Alternativa de prueba como solución. ${RESEARCH_COVERED.criterion}`]);
  const chosen = await card(promoted);
  assert.deepEqual([chosen.status, chosen.resolutionSuggested, chosen.promotedBy], ['observing', true, 'owner']);
});

test('al arrancar, las conclusiones antiguas sin cita decisiva no crean descartes nuevos', async t => {
  const context = await fixture(t);
  const { app, post, card, directory } = context;
  const id = await realCard(context);
  assert.equal((await post(`/api/opportunities/${id}/research`, {})).status, 202);
  await finishJobs(app);
  assert.equal((await card(id)).status, 'researched');
  const unsourced = (await post(`/api/signals/clusters/${storedProblem(app, 'sin-fuente', 3, 'unmet_need')}/promote`, {})).body.opportunityId as string;
  // Stored as before the rule: an inconclusive report in a crowded market, and one that consulted no source.
  await app.engine.mutate(world => {
    for (const item of world.opportunities) {
      if (item.id === id) Object.assign(item, { status: 'observing', research: { ...(item.research as any), recommendation: 'insufficient_evidence', saturation: 'crowded' } });
      if (item.id === unsourced) Object.assign(item, { promotedBy: undefined, status: 'observing', research: { recommendation: 'resolved', saturation: 'crowded', sources: [], alternatives: [] } });
    }
  });
  await app.close();
  const restored = await createApplication({ dataDir: directory, tickEnabled: false, fetchImpl: offline, clientFactory: () => brain().client });
  try {
    const read = (opportunityId: string) => restored.engine.getState().opportunities.find(item => item.id === opportunityId)!;
    assert.equal(read(id).status, 'observing');
    assert.equal(read(id).dismissalReason, undefined);
    assert.equal(read(unsourced).status, 'observing');
  } finally { await restored.close(); }
});

test('la diaria migra sin investigación, se frena tras dos informes sin citas y exige reactivación explícita', async t => {
  const context = await fixture(t, { costs: { research: 0.1 }, reserveCosts: true });
  const { app, get, post, clock, model } = context;
  await realCard(context);
  const daily = async () => {
    clock.now += 24 * HOUR;
    assert.equal(await app.runScheduledSignals(), true);
    await finishJobs(app);
    return (await get('/api/signals')).body;
  };
  const path = '/api/signals/schedule';
  const saved = await post(path, { schedule: 'daily', sources: [] });
  assert.deepEqual(saved.body.dailyResearch, { limit: 0, configured: false, consecutive: 0, paused: false });
  await daily();
  assert.equal(model.calls.research, 0);
  for (const suffix of ['segunda', 'tercera']) {
    const id = storedProblem(app, suffix, 3, 'unmet_need');
    assert.equal((await post(`/api/signals/clusters/${id}/promote`, {})).status, 200);
  }
  for (const dailyResearch of [-1, 0.5, 4, '1', null]) {
    assert.equal((await post(path, { dailyResearch, schedule: 'off' })).status, 400);
  }
  assert.equal((await post(path, { dailyResearch: 3 })).body.schedule, 'daily');
  const complete = model.client.complete;
  model.client.complete = async input => {
    const output = await complete(input);
    return output.sources.length ? { ...output, citations: [] } : output;
  };
  const paused = await daily();
  assert.deepEqual(paused.dailyResearch, { limit: 3, configured: true, consecutive: 2, paused: true });
  assert.equal(model.calls.research, 2);
  assert.match(paused.lastAutoResearch.stoppedBy, /ninguna cita admitida/);
  assert.equal(paused.activity[0].cost.byPhase.auto_research.knownUsd, 0.2);
  assert.equal((await post(path, { dailyResearch: 2 })).body.dailyResearch.paused, true);
  assert.equal((await post('/api/signals/run', { autoResearch: 1 })).status, 400);
  await daily();
  assert.equal(model.calls.research, 2);
  model.client.complete = complete;
  assert.equal((await post(path, { resumeResearch: true })).body.dailyResearch.paused, false);
  assert.equal((await daily()).dailyResearch.consecutive, 0);
  assert.equal(model.calls.research, 3);
});

test('la captación manual respeta el tope confirmado y repetir diaria rechaza configuraciones desfasadas', async t => {
  const { configure, onlyNiche, run, model, post } = await fixture(t, { reserveCosts: true, costs: { scout: 0.6 } });
  await configure();
  await onlyNiche({ webQueries: ['primera consulta', 'segunda consulta'] });
  const path = '/api/signals/run';
  for (const captureCapUsd of [-1, 0, 0.001, '1', null, 100000]) {
    assert.equal((await post(path, { captureCapUsd })).status, 400);
  }
  const manual = await run({ sources: ['web_scout'], captureCapUsd: 0.75 });
  assert.equal(model.calls.scout, 1);
  assert.equal(manual.activity[0].cost.byPhase.capture.knownUsd, 0.6);
  assert.match(manual.activity[0].detail, /tope.*0,75/);
  await post('/api/signals/schedule', { sources: ['web_scout'], dailyResearch: 1 });
  for (const changes of [{ sources: [] }, { captureCapUsd: 5 }, { autoResearch: 3 }]) {
    assert.equal((await post(path, { repeatDaily: true, ...changes })).status, 400);
  }
  const repeated = await run({ repeatDaily: true, sources: ['web_scout'], autoResearch: 1 });
  assert.equal(model.calls.scout, 2);
  assert.equal(repeated.schedule, 'off');
  assert.match(repeated.activity[0].detail, /tope.*1,00/);
});

test('desactivar un nicho con la diaria en marcha evita el siguiente cargo y conserva la candidata', async t => {
  let disableNext: () => Promise<void>;
  const context = await fixture(t, { script: { research: async (_material, _input, call) => {
    if (call === 1) await disableNext();
  } } });
  const { app, configure, onlyNiche, post, clock, model, card } = context;
  await configure();
  await onlyNiche();
  assert.equal((await post('/api/signals/niches', { id: 'horarios', name: 'Horarios', language: 'es', country: 'es' })).status, 200);
  const a = storedProblem(app, 'primero', 5, 'unmet_need');
  const b = storedProblem(app, 'segundo', 3, 'unmet_need', { nicheId: 'horarios' });
  const promote = async (id: string) => (await post('/api/signals/clusters/' + id + '/promote', {})).body.opportunityId;
  const first = await promote(a), second = await promote(b);
  disableNext = async () => {
    assert.equal((await post('/api/signals/niches', { id: 'horarios', enabled: false })).status, 200);
  };
  assert.equal((await post('/api/signals/schedule', { schedule: 'daily', dailyResearch: 2 })).status, 200);
  clock.now += 24 * HOUR;
  assert.equal(await app.runScheduledSignals(), true);
  await finishJobs(app);
  const last = JSON.parse(app.signals.getSetting('auto_research.last')!);
  assert.deepEqual(last.started, [first]);
  assert.match(last.stoppedBy, /nicho está inactivo/);
  assert.equal(model.calls.research, 1);
  assert.equal((await card(first)).status, 'researched');
  assert.deepEqual([(await card(second)).status, (await card(second)).autoResearchAttemptedAt], ['candidate', undefined]);
});

test('la búsqueda diaria investiga sola las fichas que pasaron la criba, también las de búsquedas anteriores, y se para en la reserva de investigación', async t => {
  let hold: (() => void) | null = null;
  const context = await fixture(t, { costs: { research: 0.2 }, reserveCosts: true, script: { cluster: () => { hold?.(); hold = null; return undefined; } } });
  const { app, clock, get, post, card, model, paste } = context;
  const first = await realCard(context);
  assert.deepEqual([(await card(first)).status, model.calls.research], ['candidate', 0]);
  assert.equal((await post('/api/signals/schedule', { schedule: 'daily', dailyResearch: 3 })).status, 200);
  clock.now += 24 * HOUR;
  assert.equal(await app.runScheduledSignals(), true);
  await finishJobs(app);
  const researched = await card(first);
  assert.deepEqual([researched.status, typeof researched.autoResearchAttemptedAt, model.calls.research], ['researched', 'number', 1]);
  assert.deepEqual(JSON.parse(app.signals.getSetting('auto_research.last')!).started, [first]);

  // There is still money above the floor, but the next maximum would cross it.
  const second = (await post(`/api/signals/clusters/${storedProblem(app, 'otra', 3, 'unmet_need')}/promote`, {})).body.opportunityId as string;
  const { reserveUsd } = (await get('/api/signals')).body.scheduleLimits;
  const otherJob = new BudgetLedger(app.storage, { now: () => clock.now });
  hold = () => {
    const remaining = app.ledger.summary().categories.research.remainingUsd;
    otherJob.reserve({ id: 'retenida', category: 'research', model: LIFE_MODEL, purpose: 'Reserva de prueba', maxUsd: Math.round((remaining - reserveUsd - 0.1) * 100) / 100 });
  };
  await paste(COMPLAINTS[3]);
  clock.now += 24 * HOUR;
  assert.equal(await app.runScheduledSignals(), true);
  await finishJobs(app);
  assert.equal(hold, null, 'la agrupación de la queja nueva tuvo que llamar al modelo');
  assert.deepEqual([(await card(second)).status, (await card(second)).autoResearchAttemptedAt, model.calls.research], ['candidate', undefined, 1]);
  const last = JSON.parse(app.signals.getSetting('auto_research.last')!);
  assert.deepEqual(last.results.map((result: any) => [result.id, result.status, result.knownUsd]), [[second, 'partial', 0]]);
  assert.match(last.stoppedBy, /reserva .* USD para investigación manual/);
  app.ledger.release('retenida');
});

test('GET /api/signals cuenta las pestañas de Señales sobre todo lo guardado: en juego, en espera y decididos', async t => {
  const context = await fixture(t);
  const { app, get, post } = context;
  const id = await realCard(context);
  storedProblem(app, 'una-queja', 1, 'unmet_need');
  storedProblem(app, 'lista', 3, 'unmet_need');
  storedProblem(app, 'baja', 3, 'app_defect');
  const stages = async () => (await get('/api/signals')).body.clusterStages;
  // The ficha is open and the other ready problem has none yet: both in play; one complaint waits; low priority is counted apart.
  assert.deepEqual(await stages(), { play: 2, waiting: 1, decided: 0 });
  assert.equal((await post(`/api/opportunities/${id}/dismiss`, { reason: 'No es una oportunidad.' })).status, 200);
  assert.deepEqual(await stages(), { play: 1, waiting: 1, decided: 1 });
});

test('un envío sin cambios conserva el criterio automático, y volver a él restaura la explicación sin llamadas', async t => {
  const { app, post, onlyNiche, model, configure } = await fixture(t);
  await configure();
  await onlyNiche();
  const id = storedProblem(app, 'choque', 2, 'missing_feature', { solver: 'third_party' });
  const route = `/api/signals/clusters/${id}/nature`;
  const prior = app.signals.getCluster(id)!;
  const same = await post(route, { nature: 'missing_feature', captive: false, solver: 'third_party' });
  assert.deepEqual([same.status, same.body.cluster.natureSource, same.body.cluster.natureReason], [200, 'model', prior.natureReason]);
  const changed = await post(route, { nature: 'covered', captive: true });
  assert.equal(changed.body.cluster.natureSource, 'owner');
  const restored = await post(route, { automatic: true });
  assert.deepEqual(restored.body.cluster, prior);
  assert.equal(model.requests.length, 0);
});

test('vincular una nota y asignarla desde la página actualiza su ficha sin duplicar la cita ni volver a extraer', async t => {
  const context = await fixture(t);
  const { app, post, card } = context;
  const id = await realCard(context);
  const cluster = app.signals.listClusters('turnos')[0];
  const text = 'Tengo que coordinar el turno nocturno cada martes en papel y telefonear a toda la plantilla.';
  const saved = await post('/api/signals/manual', { nicheId: 'turnos', text });
  const [signal] = app.signals.insertSignals([{ itemId: saved.body.itemId, kind: 'workaround', problem: 'Cambios en papel',
    who: 'Encargada', workaround: 'Avisar por teléfono', currentTool: '', failureMode: '', intensity: 5, frequency: 'weekly',
    quote: text, verification: 'verbatim' }]);
  const route = `/api/signals/clusters/${cluster.id}/assign`;
  assert.equal((await post(route, { signalId: signal.id })).status, 200);
  assert.equal((await post(route, { signalId: signal.id })).status, 400);
  const url = 'https://turnos.example/prueba';
  const reply = await post('/api/signals/manual', { itemId: signal.itemId, url });
  assert.deepEqual([reply.status, reply.body.saved, reply.body.itemId], [200, true, signal.itemId]);
  const evidence = (await card(id)).signalEvidence.filter((entry: any) => entry.id === signal.id);
  assert.deepEqual(evidence.map((entry: any) => [entry.url, entry.frequency, entry.workaround]), [[url, 'weekly', 'Avisar por teléfono']]);
  assert.equal(app.signals.getCluster(cluster.id)!.independentOrigins, cluster.independentOrigins + 1);
});

const minute = 60_000;
async function threeNiches(ctx: Awaited<ReturnType<typeof fixture>>) {
  const {configure, onlyNiche, post, paste} = ctx;
  await configure();
  await onlyNiche();
  for (const id of ['viajes','cocina']) {
    assert.equal((await post('/api/signals/niches', {id, name:id, country:'es',language:'es'})).status, 200);
  }
  for (const [i,id] of ['turnos','viajes','cocina'].entries()) await paste(COMPLAINTS[i], id);
  await post('/api/signals/schedule', {schedule:'daily', sources:[]});
}

test('la diaria continúa tras un corte sin repetir el nicho terminado ni conceder otro dólar', async t => {
  const ctx=await fixture(t, {reserveCosts:true, costs:{extract:0.35}, script:{
    extract: (_data,_input,n) => { if(n===2) throw new ClaudeError('not_sent','Sin conexión'); },
  }});
  await threeNiches(ctx);
  const {app, clock, model, get}=ctx;
  assert.equal(await app.runScheduledSignals(),true);
  await finishJobs(app);
  const first=(await get('/api/signals')).body.searchClock.daily.coverage;
  assert.deepEqual([first.completed,first.pending,first.total,first.resumeAt],[1,2,3,NOW+5*minute]);
  clock.now+=5*minute-1;
  assert.equal(await app.runScheduledSignals(),false);
  clock.now++;
  assert.equal(await app.runScheduledSignals(),true);
  assert.equal(await app.runScheduledSignals(),false);
  await finishJobs(app);
  const [last,initial]=app.operations.history({trigger:'daily'});
  assert.ok(last.groupId);
  assert.equal(last.groupId,initial.groupId);
  assert.deepEqual(app.ledger.operationCost(last.groupId!).byPhase.capture,{knownUsd:0.7,reservedUsd:0});
  assert.equal(model.calls.extract,3);
  assert.match(last.detail!,/tope de 1,00/);
  const result=(await get('/api/signals')).body;
  const [done,unsent]=result.runs[1].summary.niches;
  assert.ok(result.runs[0].summary.niches.includes(unsent));
  assert.deepEqual([...result.runs[0].summary.niches,done].sort(),['cocina','turnos','viajes']);
  assert.equal(result.searchClock.daily.coverage.completed,2);
  assert.equal(result.searchClock.daily.coverage.resumeAt,null);
  clock.now+=2*HOUR;
  assert.equal(await app.runScheduledSignals(),false);
});

test('el cargo incierto queda aislado entre reinicios y turnos hasta conciliarlo, incluso si se libera la reserva', async t => {
  const ctx=await fixture(t);
  await threeNiches(ctx);
  const {app, clock, model, get, post, directory}=ctx;
  const original=model.client.complete;
  let calls=0;
  model.client.complete=async input=>{
    if (input.purpose.startsWith('Señales: extraer') && ++calls===2) {
      app.ledger.reserve({id:'corte',purpose:input.purpose,model:LIFE_MODEL,category:'research',maxUsd:0.25,trackDispatch:true});
      app.ledger.markDispatched('corte');
      app.ledger.recordProviderReceipt('corte',{cause:'connection_error'});
      throw new ClaudeError('uncertain_charge','Respuesta perdida',{reservationId:'corte'});
    }
    return original(input);
  };
  assert.equal(await app.runScheduledSignals(),true);
  await finishJobs(app);
  const data=(await get('/api/signals')).body;
  const [completed,held]=data.runs[0].summary.niches;
  const remaining=['turnos','viajes','cocina'].find(id=>id!==held&&id!==completed)!;
  assert.deepEqual(data.heldNiches,[held]);
  const coverage=data.searchClock.daily.coverage;
  assert.deepEqual([coverage.completed,coverage.interrupted,coverage.pending,coverage.resumeAt],[1,1,1,NOW+5*minute]);
  assert.equal((await post('/api/signals/run',{nicheIds:[held],sources:[]})).status,400);
  const group=app.operations.history({trigger:'daily'})[0].groupId!;
  await app.close();
  const restored=await createApplication({dataDir:directory, now:()=>clock.now, tickEnabled:false,fetchImpl:offline,clientFactory:()=>brain().client});
  try {
    clock.now+=5*minute;
    assert.equal(await restored.runScheduledSignals(),true);
    await finishJobs(restored);
    assert.deepEqual(restored.signals.recentRuns(1)[0].summary.niches,[remaining]);
    assert.equal(restored.operations.history({trigger:'daily'})[0].groupId,group);
    assert.equal(restored.ledger.operationCost(group).reservedUsd,0.25);
    assert.equal(restored.signals.pendingCount(held),1);
    restored.ledger.releaseByObserver('corte','Importe todavía por verificar');
    clock.now+=24*HOUR;
    assert.equal(await restored.runScheduledSignals(),true);
    await finishJobs(restored);
    assert.ok(!(restored.signals.recentRuns(1)[0].summary.niches as string[]).includes(held));
    restored.ledger.reconcile('corte',0,'Proveedor confirma cargo nulo');
    clock.now+=24*HOUR;
    assert.equal(await restored.runScheduledSignals(),true);
    await finishJobs(restored);
    assert.equal(restored.signals.pendingCount(held),0);
  } finally {await restored.close();}
});

test('la recuperación respeta la pausa, limita los intentos y no añade nichos durante una pasada', async t=>{
  const ctx=await fixture(t,{script:{extract:()=>{throw new ClaudePreflightError('Error de conexión');}}});
  await threeNiches(ctx);
  const {app,clock,post,model,get}=ctx;
  await app.runScheduledSignals();
  await finishJobs(app);
  await post('/api/signals/schedule',{schedule:'off'});
  clock.now+=5*minute;
  assert.equal(await app.runScheduledSignals(),false);
  await post('/api/signals/schedule',{schedule:'daily'});
  await post('/api/signals/niches',{id:'nuevo',name:'Nuevo',country:'es',language:'es'});
  for(const delay of [15,60,0]){
    assert.equal(await app.runScheduledSignals(),true);
    await finishJobs(app);
    const {coverage}=(await get('/api/health')).body.daily;
    assert.equal(coverage.total,3);
    assert.equal(coverage.resumeAt,delay?clock.now+delay*minute:null);
    assert.equal(await app.runScheduledSignals(),false);
    clock.now+=delay*minute;
  }
  clock.now+=HOUR;
  assert.equal(await app.runScheduledSignals(),false);
  assert.equal(model.calls.extract,4);
});

test('un cierre brusco entre el envío y la respuesta solo deja que continúen los nichos aún sin tocar', async t=>{
  const ctx=await fixture(t);
  await threeNiches(ctx);
  const {app, clock, directory}=ctx;
  const {newPass,ScheduledSearches}=await import('../src/signals/schedule.ts');
  const searches=new ScheduledSearches(app.signals,app.ledger,()=>clock.now);
  const pass=newPass('daily',[],0,['turnos','viajes','cocina'],3);
  const operationId=app.operations.begin({kind:'search',trigger:'daily',groupId:pass.group});
  searches.begin(pass);
  searches.checkpoint(pass,'turnos','done');
  searches.checkpoint(pass,'viajes','start');
  app.ledger.withOperation({operationId,groupId:pass.group,phase:'capture',nicheId:'viajes'},()=>{
    app.ledger.reserve({id:'cierre',maxUsd:0.19,purpose:'Agrupación',model:LIFE_MODEL,category:'research',trackDispatch:true});
    app.ledger.markDispatched('cierre');
  });
  await app.close();
  const restored=await createApplication({dataDir:directory, now:()=>clock.now, tickEnabled:false,fetchImpl:offline,clientFactory:()=>brain().client});
  try {
    assert.equal(restored.operations.get(operationId)?.status,'interrupted');
    assert.equal(await restored.runScheduledSignals(),false);
    clock.now+=5*minute;
    assert.equal(await restored.runScheduledSignals(),true);
    await finishJobs(restored);
    assert.deepEqual(restored.signals.recentRuns(1)[0].summary.niches,['cocina']);
    assert.equal(restored.ledger.operationCost(pass.group).reservedUsd,0.19);
    assert.equal(restored.signals.pendingCount('viajes'),1);
    assert.equal(restored.signals.pendingCount('turnos'),1);
  } finally {await restored.close();}
});

test('una reserva anterior a la migración se identifica por el propósito y no vuelve a enviarse',async t=>{
  const ctx=await fixture(t);
  await threeNiches(ctx);
  const {app,get,post,model}=ctx;
  const operationId=app.operations.begin({kind:'search',trigger:'daily'});
  app.ledger.withOperation({operationId,phase:'capture'},()=>{
    app.ledger.reserve({id:'anterior',purpose:'Señales: agrupar (Turnos)',model:LIFE_MODEL,category:'research',maxUsd:0.01});
    app.ledger.recordProviderReceipt('anterior',{cause:'connection_error'});
  });
  app.operations.finish(operationId,{status:'partial'});
  const data=(await get('/api/signals?filter=play')).body;
  assert.deepEqual(data.heldNiches,['turnos']);
  assert.equal((await post('/api/signals/run',{repeatDaily:true})).status,400);
  assert.equal((await post('/api/signals/run',{repeatDaily:true,nicheIds:['viajes','cocina']})).status,202);
  await finishJobs(app);
  assert.equal(model.calls.extract,2);
  assert.equal(app.signals.pendingCount('turnos'),1);
});

test('la recuperación semanal usa solo los nichos elegidos y no retrasa la diaria',async t=>{
  const ctx=await fixture(t,{script:{scout: (_m,_i,n)=>{if(n===1)throw new ClaudeError('not_sent','Sin conexión');}}});
  const {app,post,configure,onlyNiche,clock,get,model}=ctx;
  await configure();
  await onlyNiche({webQueries:['problemas con el cuadrante de turnos']});
  await post('/api/signals/schedule',{schedule:'daily',sources:[],weekly:'weekly',weeklyNiches:['turnos']});
  await app.runScheduledSignals();
  await finishJobs(app);
  clock.now+=HOUR;
  await app.runScheduledSignals();
  await finishJobs(app);
  const health=(await get('/api/health')).body;
  assert.equal(health.weekly.coverage.resumeAt,clock.now+5*minute);
  clock.now+=5*minute;
  assert.equal(await app.runScheduledSignals(),true);
  await finishJobs(app);
  assert.equal(model.calls.scout,2);
  const after=(await get('/api/health')).body;
  assert.equal(after.weekly.coverage.state,'complete');
  assert.equal(after.daily.nextAt,NOW+24*HOUR);
});

test('una búsqueda manual intermedia evita volver a analizar ese nicho al reanudar',async t=>{
  const ctx=await fixture(t,{script:{extract: (_m,_i,n)=>{if(n===1)throw new ClaudeError('not_sent','Sin conexión');}}});
  await threeNiches(ctx);
  const {app,clock,run}=ctx;
  await app.runScheduledSignals();
  await finishJobs(app);
  await run({sources:[],nicheIds:['viajes']});
  clock.now+=5*minute;
  assert.equal(await app.runScheduledSignals(),true);
  await finishJobs(app);
  assert.deepEqual((app.signals.recentRuns(1)[0].summary.niches as string[]).sort(),['cocina','turnos']);
});

test('la lectura gratuita repite un fallo de red, pero respeta la espera de la fuente y el cierre',async()=>{
  const {readSource}=await import('../src/retry.ts');
  const controller=new AbortController();
  let calls=0;
  const response=await readSource(async()=>{
    if(!calls++) throw new TypeError('fetch failed',{cause:Object.assign(new Error(),{code:'ECONNRESET'})});
    return new Response('ok');
  },controller.signal);
  assert.equal(await response.text(),'ok');
  assert.equal(calls,2);
  for(const status of [429,503]){
    const limited=await readSource(async()=>{calls++;return new Response(null,{status,headers:{'retry-after':'90'}});},controller.signal);
    assert.equal(limited.status,status);
  }
  assert.equal(calls,4);
  await assert.rejects(readSource(async()=>{
    controller.abort();
    calls++;
    return new Response(null,{status:502});
  },controller.signal),{name:'AbortError'});
  assert.equal(calls,5);
});

test('la continuación cancela el plan si cambian las fuentes y no adelanta el siguiente ciclo',async t=>{
  const ctx=await fixture(t,{script:{extract:()=>{throw new ClaudeError('not_sent','Sin conexión');}}});
  await threeNiches(ctx);
  const {app,post,clock,get,model}=ctx;
  await app.runScheduledSignals();
  await finishJobs(app);
  assert.equal((await get('/api/health')).body.daily.nextAt,NOW+5*minute);
  await post('/api/signals/schedule',{sources:['web_scout']});
  clock.now+=5*minute;
  assert.equal(await app.runScheduledSignals(),false);
  assert.equal((await get('/api/health')).body.daily.nextAt,NOW+24*HOUR);
  assert.equal(model.calls.extract,1);
  assert.equal(model.calls.scout,0);
});
