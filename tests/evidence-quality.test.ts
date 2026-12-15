import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { investigate } from '../src/research.ts';
import { citationConcern } from '../src/research-evidence.ts';
import { supportsResearchVerdict, taskEvidenceSelection } from '../src/opportunities.ts';
import { buildSignalOpportunity, clusterSignals, independentOrigins } from '../src/signals/cluster.ts';
import { extractSignals } from '../src/signals/extract.ts';
import { proposeMerges } from '../src/signals/merge.ts';
import { SignalStore } from '../src/signals/store.ts';
import { fetchWebScout, webOrigin } from '../src/signals/sources.ts';
import { statementKey } from '../src/signals/statement.ts';
import type { RawItemDraft, SignalKind } from '../src/signals/types.ts';

const testimony = 'Cuando cambio la guardia tengo que borrar el cuadrante entero y volver a introducir los datos del fin de semana.';
const page = (i: number) => 'https://forum.example.test/t/' + i;
const fake = (response: object) => ({ complete: async () => ({ text: JSON.stringify(response), sources: [], usage: {}, costUsd: 0 }) });

function fixture(t: TestContext) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  let now = 100;
  const store = new SignalStore(db, { now: () => now });
  const niche = store.saveNiche({ id: 'turnos', name: 'Turnos', language: 'es', country: 'es', webQueries: ['cuadrante'] });
  const group = (key = 'gestionar') => store.upsertCluster({ nicheId: niche.id, semanticKey: key,
    title: 'Gestionar turnos', problem: 'Gestionar turnos del equipo' }).cluster;
  const draft = (i: number, text: string): RawItemDraft => ({ source: 'web_scout', nicheId: niche.id, externalId: 'item-' + i,
    text, title: 'Cuadrante', url: page(i), originKey: webOrigin(new URL(page(i))), fetchedAt: now });
  const signal = (i: number, problem: string, quote = testimony, kind: SignalKind = 'request') => {
    const [item] = store.insertRawItems([draft(i, 'Entrada ' + i + '. ' + quote)]).inserted;
    return store.insertSignals([{ itemId: item.id, kind, problem, quote, who: 'Responsable', currentTool: '',
      frequency: 'weekly', intensity: 3, workaround: '', failureMode: '', verification: 'cited' }])[0];
  };
  return { db, store, niche, group, draft, signal, advance: () => ++now };
}

test('la extracción exige los dos extremos completos y conserva las negaciones en español e inglés', async t => {
  const { niche, draft } = fixture(t);
  const statement = 'I need another app to track my work shifts';
  const cases = [
    ["I don't think " + statement, statement],
    ['I don’t believe that ' + statement, statement],
    ['No creo que necesite otra aplicación para las guardias', 'necesite otra aplicación para las guardias'],
    ['No puedo imprimir el historial de compradores.', 'No puedo imprimir el historial de compra'],
    ['No consigo desinstalar esta aplicación de turnos.', 'instalar esta aplicación de turnos.'],
    ["I don't think " + statement, "I don't think " + statement],
    ["I don't think " + statement + '. Actually, ' + statement + '.', statement],
  ];
  const entries = cases.map(([, quote], index) => ({ itemId: 'i' + (index + 1), quote, problem: 'Turnos de trabajo',
    kind: 'complaint', relevant: true, builderPromo: false }));
  const items = cases.map(([text], index) => ({ ...draft(index, text), status: 'new' as const, id: String(index) }));
  const result = await extractSignals(fake({ items: entries }), niche, items);
  assert.deepEqual(result.outcomes.map(item => item.status), ['error', 'error', 'error', 'error', 'error', 'extracted', 'extracted']);
  assert.deepEqual(result.signals.map(item => item.quote), cases.slice(-2).map(([, quote]) => quote));
  assert.equal(result.rejectedQuotes, 0); // Each span was literal, five were clipped.
});

test('la agrupación comprueba el destino tras reunir asignaciones, propuestas repetidas, alias y tandas anteriores', async t => {
  const { signal, group, niche } = fixture(t);
  const cluster = group();
  const signals = [signal(1, 'Importar turnos'), signal(2, 'Exportar turnos')];
  const assign = (signalId: string) => ({ signalId, clusterId: 'c1' });
  const propose = (signalId: string) => ({ signalIds: [signalId], semanticKey: 'archivo', title: 'Gestionar CSV', problem: 'Gestionar turnos' });
  for (const [response, options] of [
    [{ assignments: [assign('s1'), assign('s2')], newClusters: [] }, {}],
    [{ assignments: [], newClusters: [propose('s1'), propose('s2')] }, {}],
    [{ assignments: [assign('s1')], newClusters: [propose('s2')] }, { absorbed: new Map([['archivo', cluster.id]]) }],
  ] as const) {
    const plan = await clusterSignals(fake(response), niche, signals, [cluster], options);
    assert.deepEqual([plan.assignments, plan.proposals, plan.skipped], [[], [], signals.map(item => item.id)]);
  }
  const plan = await clusterSignals(fake({ assignments: [assign('s1')], newClusters: [] }), niche, [signals[0]], [cluster],
    { previousSteps: () => ['Exportar turnos'] });
  assert.deepEqual(plan.skipped, [signals[0].id]);
});

test('un título genérico de una unión no enmascara dos testimonios con tareas contrarias', async t => {
  const { group, signal, niche } = fixture(t);
  const items = ['Importar', 'Exportar'].map((task, index) => {
    const cluster = group('tarea-' + index);
    return { ...cluster, signals: [{ ...signal(index, task + ' turnos'), clusterId: cluster.id }] };
  });
  const reply = fake({ groups: [{ sure: true, problemIds: ['p1', 'p2'], title: 'Turnos', problem: 'Errores con CSV',
    solution: 'Editor de turnos', reason: 'Una tarea' }] });
  const result = await proposeMerges(reply, niche, items);
  assert.deepEqual(result.groups, []);
});

test('las separaciones vetadas se mantienen aunque ambos problemas cambien de superviviente', t => {
  const { store, group } = fixture(t);
  const [a, b, c, d, e] = ['uno', 'dos', 'tres', 'cuatro', 'cinco'].map(key => group(key).id);
  const merge = (survivorId: string, ...absorbedIds: string[]) => store.mergeClusters({ survivorId, absorbedIds,
    title: 'Turnos', problem: 'Cambios de turno', solution: 'Una agenda' });
  store.undoMerge(merge(a, b).merge.id);
  merge(c, a);
  assert.throws(() => merge(c, b), /separaste/);
  merge(d, c);
  const side = merge(e, b);
  assert.throws(() => merge(d, e), /separaste/);
  store.undoMerge(side.merge.id);
  assert.throws(() => merge(d, b), /separaste/);
  assert.equal(store.listMerges().length, 2);
});

test('una republicación larga conserva sus enlaces y cuenta una vez en el lote y al llegar después', async t => {
  const { niche, store, draft } = fixture(t);
  assert.equal(statementKey('Texto común corto'), null);
  const citations = [1, 2, 3].map(i => ({ title: 'Turnos', url: page(i), citedText: testimony }));
  const scout = await fetchWebScout(niche, { client: { complete: async () => ({ text: '', citations, usage: {}, sources: [], costUsd: 0 }) }, now: () => 10 });
  assert.equal(scout.items.length, 3);
  assert.equal(independentOrigins(scout.items), 1);
  const saved = store.insertRawItems([draft(1, testimony), draft(2, testimony)]).inserted;
  assert.equal(store.statementOrigin(draft(7, testimony)), saved[0].originKey);
  const later = store.insertRawItems([draft(3, testimony.toUpperCase().replaceAll(' ', '  '))]).inserted;
  assert.equal(new Set([...saved, ...later].map(item => item.originKey)).size, 1);
  assert.equal(new Set([...saved, ...later].map(item => item.url)).size, 3);
  const altered = store.insertRawItems([draft(4, testimony.replace('tengo que', 'no tengo que'))]).inserted;
  assert.notEqual(altered[0].originKey, saved[0].originKey);
});

test('la proyección histórica evita el umbral falso sin cambiar ningún enlace, señal ni clave de origen', t => {
  const { db, store, group, signal, niche, advance } = fixture(t);
  const cluster = group();
  const quotes = [signal(1, 'Cambiar guardias'), signal(2, 'Cambiar guardias')];
  const since = advance();
  advance();
  quotes.push(signal(3, 'Cambiar guardias', testimony, 'workaround'));
  store.assignSignals(cluster.id, quotes.map(item => item.id));
  const before = db.prepare('SELECT total_changes() AS n').get();
  const read = new SignalStore(db);
  const view = read.getCluster(cluster.id)!;
  assert.deepEqual([view.signalCount, view.independentOrigins, view.requestCount, view.workaroundCount, view.demandCount], [3, 1, 1, 1, 1]);
  assert.deepEqual(read.arrivedSince(cluster.id, since), { signals: 1, origins: 0 });
  assert.equal(read.overview({ brief: true }).clusterTotals.ready, 0);
  assert.equal(read.panelPage({ cards: new Map(), query: '', filter: 'play', offset: 0, limit: 10, niche: niche.id }).page.total, 0);
  const saved = read.listSignals();
  const card = buildSignalOpportunity(view, saved, niche, 200);
  assert.equal(independentOrigins(saved), 1);
  assert.equal(taskEvidenceSelection(card, quotes.map(quote => quote.id)), null);
  assert.equal(new Set(saved.map(item => item.originKey)).size, 3);
  assert.deepEqual(saved.map(item => item.url).sort(), [1, 2, 3].map(page));
  assert.deepEqual(db.prepare('SELECT total_changes() AS n').get(), before);
});

test('solo se sugiere la omisión cercana a una tarea con una cita posterior y se recupera una a una', t => {
  const { store, group, signal, advance } = fixture(t);
  const issue = 'Exportar cuadrante de guardias para nóminas';
  const cluster = group();
  const earlier = signal(1, issue, 'Sigo pasando mi horario a la nómina de forma manual.');
  const skipped = signal(2, issue);
  const opposite = signal(3, issue.replace('Exportar', 'Importar'));
  store.assignSignals(cluster.id, [earlier.id]);
  store.skipSignals([skipped.id, opposite.id]);
  const page = () => store.panelPage({ filter: 'waiting', cards: new Map(), limit: 10, query: '', niche: 'turnos', offset: 0 }).unclusteredPage;
  assert.equal(page()?.recovery, undefined);
  advance();
  const newer = signal(4, issue, 'La encargada vuelve a copiar cada turno en el archivo de la asesoría.');
  store.assignSignals(cluster.id, [newer.id]);
  assert.deepEqual(page()?.recovery, [{ signalId: skipped.id, clusterId: cluster.id, title: cluster.title, sharedTerms: 4 }]);
  assert.deepEqual(store.listSignals({ unexamined: true }), []);
  assert.equal(store.releaseSkippedSignal(skipped.id), true);
  assert.equal(store.releaseSkippedSignal(skipped.id), false);
  assert.deepEqual(store.listSignals({ unexamined: true }).map(item => item.id), [skipped.id]);
  assert.deepEqual(page()?.skippedIds, [opposite.id]);
});

const topic = { title: 'Registrar cambios de turno sin otra cuenta', problem: 'El equipo intercambia turnos sin crear otra cuenta.' };
const english = 'You cannot swap shifts with coworkers who do not have an account.';

test('la cita bilingüe debe mencionar la tarea y su restricción con el sentido correcto', () => {
  for (const criterion of ['Swap shifts with coworkers', 'Intercambiar turnos sin otra cuenta']) {
    assert.equal(citationConcern('gap', english, criterion, english, topic), '');
    for (const wrong of [
      'You can swap shifts with coworkers who do not have an account.',
      'You cannot swap shifts with coworkers.',
      'You cannot swap themes without an account.',
      'You might not be able to swap shifts without an account.',
    ]) assert.ok(citationConcern('gap', wrong, criterion, wrong, topic), wrong);
  }
  assert.ok(citationConcern('gap', 'Configurar un cambio lleva horas y el personal sigue usando el grupo.',
    'Coordinar el cambio sin una instalación por persona.', undefined,
    { title: 'Cuadrar turnos en un bar pequeño', problem: 'Los cambios de turno se pierden entre mensajes.' }));
  assert.ok(citationConcern('covered', 'You can export shifts. You can import files offline.', 'Exportar turnos sin conexión'));
  assert.ok(citationConcern('gap', 'You cannot swap shifts. You need an account to see receipts.', 'Intercambiar turnos sin cuenta'));
  assert.ok(citationConcern('covered', 'You can swap shifts with coworkers who have an account.', 'Intercambiar turnos', undefined, topic));
  assert.equal(citationConcern('covered', 'You can swap shifts without an account.', 'Intercambiar turnos', undefined, topic), '');
  assert.ok(citationConcern('covered', 'You can export shifts offline on Android.', 'Exportar turnos en iOS sin conexión'));
  assert.equal(citationConcern('covered', 'You can export shifts offline on iOS.', 'Exportar turnos en iOS sin conexión'), '');
  assert.ok(citationConcern('gap', 'You cannot import shifts from CSV.', 'Import shifts from CSV', undefined, {title:'Exportar turnos',problem:'Exportar turnos'}));
});

test('el permiso técnico para leer datos no acredita que una tarea esté resuelta o sea una oportunidad', () => {
  const task = { title: 'Fusionar contactos duplicados', problem: 'Fusionar contactos duplicados' };
  for (const [kind, quote, criterion] of [
    ['covered', 'The permission lets an app read contacts.', 'Read contacts'],
    ['gap', 'El acceso a contactos requiere permiso de lectura.', 'Acceso a contactos'],
    ['gap', 'Third-party apps cannot access contacts.', 'Access contacts'],
  ] as const) {
    assert.match(citationConcern(kind, quote, criterion, quote, task), /acceso a los datos/);
  }
  assert.ok(citationConcern('covered', 'The app can display duplicate contacts.', 'Display duplicate contacts', undefined, task));
  assert.equal(citationConcern('gap', 'You cannot merge duplicate contacts from two accounts.', 'Merge duplicate contacts', undefined, task), '');
  assert.equal(citationConcern('covered', 'The app can merge duplicate contacts.', 'Fusionar contactos duplicados', undefined, task), '');
  assert.equal(citationConcern('covered', 'With read permission, you can merge duplicate contacts.', 'Merge duplicate contacts', undefined, task), '');
  assert.equal(citationConcern('gap', 'No puedo intercambiar turnos sin permiso del supervisor.', 'Intercambiar turnos'), '');
});

test('los diagnósticos discriminan cada etapa y conservan solo motivos acotados, sin incluir bloques del buscador', async () => {
  const url = page(1);
  const card = { ...topic, id: 'turnos', status: 'candidate', provenance: { realSignal: true },
    signalEvidence: [{ id: 'cita', url, originKey: 'web:turnos', quote: testimony, source: 'web_scout', verification: 'cited' }] };
  const criterion = 'Swap shifts with coworkers';
  const source = { title: 'Turnario', url };
  async function check(citedTexts: string[], quote = english, results = 1, empty = 0) {
    const client = { complete: async () => ({
      text: JSON.stringify({ summary: 'Pendiente', nextTest: 'Comprobar', recommendation: 'explore', alternatives: [],
        decisiveEvidence: { kind: 'gap', url, quote, criterion } }),
      citations: citedTexts.map(citedText => ({ ...source, citedText })), usage: {}, costUsd: 0, sources: results ? [source] : [],
      citationDiagnostics: { results, annotations: citedTexts.length + empty, admitted: citedTexts.length,
        rejected: { type: 0, url: 0, empty, duplicate: 0, limit: 0, format: 0 } },
    }) };
    return investigate(client, card, [], []);
  }
  for (const [result, stage] of [
    [await check([], english, 0), 'none'],
    [await check([]), 'results'],
    [await check([], english, 1, 2), 'annotations'],
    [await check(['Texto privado sin el fragmento indicado.']), 'admitted'],
    [await check(['You cannot swap shifts.'], 'You cannot swap shifts.'), 'matched'],
  ] as const) {
    assert.equal(result.assessment, 'provisional');
    assert.equal(result.citationDiagnostics?.stage, stage);
    assert.ok(result.citationDiagnostics?.reasons.length);
    assert.doesNotMatch(JSON.stringify(result.citationDiagnostics), /privado|https:/);
    if (stage === 'annotations') assert.match(result.citationDiagnostics!.reasons.join(' '), /vacío \(2\)/);
  }
  const supported = await check([english]);
  assert.equal(supported.citationDiagnostics?.stage, 'supported');
  assert.equal(supported.decisiveEvidence?.quote, english);
  assert.equal(supportsResearchVerdict({ ...card, research: supported }, 'gap'), true);
  const ambiguous = await check([english, "I don't think " + english]);
  assert.equal(ambiguous.assessment, 'provisional');
  assert.match(ambiguous.citationDiagnostics!.reason, /negación/);
});
