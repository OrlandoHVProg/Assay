import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { RESEARCH_PRIORITY_RANK_SQL, SignalStore } from '../src/signals/store.ts';
import { DEFAULT_NICHES } from '../src/signals/niches.ts';
import { SignalInputError, parseStackQuery, researchPriority } from '../src/signals/types.ts';
import type { NicheInput, RawItemDraft, SignalDraft } from '../src/signals/types.ts';

function open(start = 1_000) {
  let now = start;
  const db = new DatabaseSync(':memory:');
  const store = new SignalStore(db, { now: () => now });
  return { db, store, tick: (ms = 1) => { now += ms; return now; } };
}

function item(overrides: Partial<RawItemDraft> = {}): RawItemDraft {
  return {
    source: 'app_store', externalId: '100:1', nicheId: 'turnos', url: 'https://apps.apple.com/es/app/id100',
    originKey: 'app_store:aaaa', title: 'Reseña de Turnos: Fatal', text: 'Fatal\nSe me borran los turnos cada vez que actualizo la aplicación.',
    rating: 1, publishedAt: 500, fetchedAt: 900, ...overrides,
  };
}

function signal(itemId: string, overrides: Partial<SignalDraft> = {}): SignalDraft {
  return {
    itemId, kind: 'complaint', problem: 'La app borra los turnos al actualizar', who: 'personal a turnos', currentTool: 'Turnos',
    failureMode: 'pierde datos', workaround: '', frequency: 'unknown', intensity: 4,
    quote: 'Se me borran los turnos cada vez que actualizo', verification: 'verbatim', ...overrides,
  };
}

function withNiche() {
  const context = open();
  context.store.saveNiche({ id: 'turnos', name: 'Turnos', language: 'es', country: 'es' });
  return context;
}

test('el esquema se crea una sola vez y convive con otras tablas de la base', () => {
  const { db } = open();
  db.exec('CREATE TABLE world_snapshot (id INTEGER PRIMARY KEY, snapshot TEXT)');
  const again = new SignalStore(db);
  assert.deepEqual(again.listNiches(), []);
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all().map(row => row.name);
  assert.deepEqual(tables, ['signal_card_sync', 'signal_classifications', 'signal_cluster_merges', 'signal_cluster_skips', 'signal_clusters', 'signal_item_observations', 'signal_niches', 'signal_raw_items', 'signal_runs', 'signal_settings', 'signal_signals', 'world_snapshot']);
  const indexes = db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'signal_%'").all().map(row => row.name);
  assert.ok(indexes.includes('signal_raw_items_niche_status'));
  assert.ok(indexes.includes('signal_signals_niche_cluster'));
  assert.throws(() => new SignalStore(null as any), /SQLite/);
});

test('los nichos por defecto se siembran solo en una tabla vacía y son válidos', () => {
  const { store } = open();
  assert.equal(store.seedDefaultNiches(), 9);
  assert.equal(store.seedDefaultNiches(), 0);
  const niches = store.listNiches();
  assert.deepEqual(niches.map(niche => niche.id), DEFAULT_NICHES.map(niche => niche.id));
  assert.ok(niches.every(niche => niche.enabled && niche.createdAt === 1_000));
  const english = niches.filter(niche => niche.language === 'en');
  assert.equal(english.length, 2);
  assert.ok(english.every(niche => niche.hnQueries.length > 0));
  store.deleteNiche(niches[0].id);
  assert.equal(store.seedDefaultNiches(), 0);
  assert.equal(store.listNiches().length, 8);
});

test('guardar un nicho valida, normaliza y al editar conserva lo que no se envía', () => {
  const { store, tick } = open();
  const created = store.saveNiche({ name: '  Autónomos y facturas  ', language: 'es', country: 'ES', appStoreTerms: ['facturas', 'Facturas', ' gastos '], appStoreIds: ['1523513035'] });
  assert.equal(created.id, 'autonomos-y-facturas');
  assert.equal(created.name, 'Autónomos y facturas');
  assert.equal(created.country, 'es');
  assert.deepEqual(created.appStoreTerms, ['facturas', 'gastos']);
  assert.deepEqual(created.hnQueries, []);
  assert.equal(created.enabled, true);
  assert.equal(store.saveNiche({ name: 'Autónomos y facturas', language: 'es', country: 'es' }).id, 'autonomos-y-facturas-2');
  tick(50);
  const edited = store.saveNiche({ id: created.id, enabled: false, webQueries: ['quejas de facturación'] });
  assert.equal(edited.enabled, false);
  assert.equal(edited.name, 'Autónomos y facturas');
  assert.deepEqual(edited.appStoreIds, ['1523513035']);
  assert.deepEqual(edited.webQueries, ['quejas de facturación']);
  assert.equal(edited.createdAt, 1_000);
  assert.equal(edited.updatedAt, 1_050);

  const invalid: any[] = [
    null, [], { name: 'x', language: 'es', country: 'es' }, { name: 'Nicho', language: 'fr', country: 'es' },
    { name: 'Nicho', language: 'es', country: 'esp' }, { name: 'Nicho', language: 'es', country: 'es', id: 'Con Espacios' },
    { name: 'Nicho', language: 'es', country: 'es', appStoreIds: ['abc'] },
    { name: 'Nicho', language: 'es', country: 'es', appStoreTerms: 'facturas' },
    { name: 'Nicho', language: 'es', country: 'es', webQueries: Array.from({ length: 9 }, (_, index) => `consulta ${index}`) },
    { name: 'Nicho', language: 'es', country: 'es', hnQueries: ['a'.repeat(121)] },
    { name: 'Nicho\u0000oculto', language: 'es', country: 'es' },
    { name: 'Nicho', language: 'es', country: 'es', enabled: 'sí' },
    { name: 'Nicho', language: 'es', country: 'es', description: 'd'.repeat(601) },
  ];
  for (const input of invalid) assert.throws(() => store.saveNiche(input), SignalInputError);
  assert.equal(store.listNiches().length, 2);
});

test('el texto hostil se guarda como dato y no altera el esquema', () => {
  const { db, store } = open();
  const name = "Nicho'); DROP TABLE signal_niches;--";
  const saved = store.saveNiche({ id: 'hostil', name, language: 'es', country: 'es', webQueries: ['" OR 1=1 --'] });
  assert.equal(saved.name, name);
  assert.equal(store.getNiche("hostil' OR '1'='1"), null);
  assert.equal(db.prepare('SELECT COUNT(*) AS total FROM signal_niches').get()?.total, 1);
  assert.equal(store.deleteNiche("x' OR '1'='1"), false);
  assert.equal(store.listNiches().length, 1);
});

test('hay un máximo de nichos', () => {
  const { store } = open();
  for (let index = 0; index < 40; index++) store.saveNiche({ id: `n-${index}`, name: `Nicho ${index}`, language: 'es', country: 'es' });
  assert.throws(() => store.saveNiche({ name: 'Uno más', language: 'es', country: 'es' }), /más de 40/);
  assert.equal(store.saveNiche({ id: 'n-0', enabled: false }).enabled, false);
});

test('los ítems crudos se deduplican por fuente e identificador externo', () => {
  const { store } = withNiche();
  const first = store.insertRawItems([item(), item({ externalId: '100:2', originKey: 'app_store:bbbb' }), item()]);
  assert.equal(first.inserted.length, 2);
  assert.equal(first.duplicates, 1);
  assert.equal(first.invalid, 0);
  assert.equal(first.inserted[0].status, 'new');
  assert.match(first.inserted[0].id, /^[0-9a-f-]{36}$/);
  assert.equal(first.inserted[0].rating, 1);
  const second = store.insertRawItems([item({ text: 'Otro texto distinto pero con el mismo identificador externo.' }), item({ externalId: '100:2' })]);
  assert.deepEqual({ inserted: second.inserted.length, duplicates: second.duplicates }, { inserted: 0, duplicates: 2 });
  // The same external id under another source is a different item.
  const other = store.insertRawItems([item({ source: 'hacker_news', originKey: 'hn:cccc', url: 'https://news.ycombinator.com/item?id=1', rating: undefined })]);
  assert.equal(other.inserted.length, 1);
  assert.equal('rating' in other.inserted[0], false);
  assert.equal(store.pendingCount(), 3);
  assert.equal(store.getItem(first.inserted[0].id)?.text, item().text);
});

test('los ítems mal formados se cuentan como inválidos y no se guardan', () => {
  const { store } = withNiche();
  const result = store.insertRawItems([
    item({ externalId: 'a', url: 'https://usuario:clave@example.test/x' }),
    item({ externalId: 'b', url: 'javascript:alert(1)' }),
    item({ externalId: 'c', url: 'ftp://example.test/x' }),
    item({ externalId: 'd', nicheId: 'no-existe' }),
    item({ externalId: 'e', text: 'x'.repeat(4001) }),
    item({ externalId: 'f', text: '   ' }),
    item({ externalId: 'g', source: 'mastodon' as any }),
    item({ externalId: 'h', originKey: 'autor:Nombre Real' }),
    item({ externalId: 'i', rating: 9 }),
    item({ externalId: 'j', fetchedAt: -1 }),
    item({ externalId: 'k', url: '' }),
    item({ externalId: 'l', text: 'texto con un carácter de control \u0007 dentro' }),
    null as any,
    item({ externalId: 'm', source: 'manual', url: '', originKey: 'manual:dddd', rating: undefined }),
  ]);
  assert.equal(result.invalid, 13);
  assert.equal(result.inserted.length, 1);
  assert.equal(result.inserted[0].source, 'manual');
  assert.equal(result.inserted[0].url, '');
  assert.throws(() => store.insertRawItems('x' as any), SignalInputError);
});

test('los pendientes salen con lo pegado a mano primero y marcarlos los retira', () => {
  const { store } = withNiche();
  store.saveNiche({ id: 'otro', name: 'Otro nicho', language: 'es', country: 'es' });
  const { inserted } = store.insertRawItems([
    item({ externalId: 'a', fetchedAt: 10 }), item({ externalId: 'b', fetchedAt: 5 }),
    item({ externalId: 'c', source: 'manual', url: '', originKey: 'manual:eeee', fetchedAt: 99 }),
    item({ externalId: 'd', nicheId: 'otro' }),
  ]);
  assert.deepEqual(store.pendingItems('turnos').map(entry => entry.externalId), ['c', 'b', 'a']);
  assert.deepEqual(store.pendingItems('turnos', 2).map(entry => entry.externalId), ['c', 'b']);
  assert.equal(store.pendingItems().length, 4);
  assert.equal(store.markItems([inserted[0].id, inserted[0].id, 'no-existe'], 'irrelevant'), 1);
  assert.equal(store.markItems([inserted[1].id], 'error'), 1);
  assert.deepEqual(store.pendingItems('turnos').map(entry => entry.externalId), ['c']);
  assert.equal(store.pendingCount('turnos'), 1);
  assert.throws(() => store.markItems([inserted[0].id], 'borrado' as any), SignalInputError);
  assert.throws(() => store.pendingItems('turnos', 0), SignalInputError);
});

test('una señal solo se guarda con una cita literal del texto recibido', () => {
  const { store } = withNiche();
  const { inserted: [raw, web] } = store.insertRawItems([
    item(),
    item({ source: 'web_scout', externalId: 'w1', url: 'https://foro.example.test/hilo/1', originKey: 'web:foro.example.test/hilo/1', rating: undefined, publishedAt: undefined }),
  ]);
  for (const draft of [
    signal(raw.id, { quote: 'Se me borran los turnos cada vez que actualizo la app' }),
    signal(raw.id, { quote: 'se me borran los turnos cada vez que actualizo' }),
    signal(raw.id, { quote: ' Se me borran los turnos cada vez que actualizo' }),
    signal(raw.id, { quote: 'Se me borran' }),
    signal('no-existe'),
    signal(raw.id, { kind: 'praise' as any }),
    signal(raw.id, { intensity: 6 as any }),
    signal(raw.id, { frequency: 'siempre' as any }),
    signal(raw.id, { verification: 'cited' }),
    signal(web.id, { verification: 'verbatim' }),
    signal(raw.id, { problem: '' }),
  ]) assert.throws(() => store.insertSignals([draft]), SignalInputError);
  assert.equal(store.listSignals().length, 0);
  assert.equal(store.getItem(raw.id)?.status, 'new');

  const [saved] = store.insertSignals([signal(raw.id)]);
  assert.equal(saved.quote, 'Se me borran los turnos cada vez que actualizo');
  assert.ok(raw.text.includes(saved.quote));
  // Source, URL, origin and dates come from the stored item, not from the caller.
  assert.deepEqual([saved.source, saved.url, saved.originKey, saved.publishedAt, saved.nicheId, saved.clusterId],
    ['app_store', raw.url, 'app_store:aaaa', 500, 'turnos', null]);
  assert.equal(store.getItem(raw.id)?.status, 'extracted');
  // One signal per item: extracting the same item again adds nothing.
  assert.deepEqual(store.insertSignals([signal(raw.id, { intensity: 5 })]), []);
  assert.equal(store.listSignals().length, 1);
  const [cited] = store.insertSignals([signal(web.id, { verification: 'cited' })]);
  assert.equal(cited.verification, 'cited');
  assert.equal('publishedAt' in cited, false);
  assert.equal(store.getSignal(cited.id)?.id, cited.id);
});

test('un lote de señales con una inválida no deja nada a medias', () => {
  const { store } = withNiche();
  const { inserted: [a, b] } = store.insertRawItems([item(), item({ externalId: '100:2' })]);
  assert.throws(() => store.insertSignals([signal(a.id), signal(b.id, { quote: 'cita inventada que no está en el texto' })]), /literal/);
  assert.equal(store.listSignals().length, 0);
  assert.equal(store.getItem(a.id)?.status, 'new');
});

function seedSignals(store: SignalStore, count: number, extra: (index: number) => Partial<RawItemDraft> = () => ({})) {
  const { inserted } = store.insertRawItems(Array.from({ length: count }, (_, index) => item({
    externalId: `100:${index}`, originKey: `app_store:${String(index).padStart(4, '0')}`, publishedAt: 1_000 + index, ...extra(index),
  })));
  return store.insertSignals(inserted.map((raw, index) => signal(raw.id, { intensity: ((index % 5) + 1) as any })));
}

test('los clústeres se crean una vez por clave y cuentan orígenes independientes', () => {
  const { store, tick } = withNiche();
  store.saveNiche({ id: 'otro', name: 'Otro nicho', language: 'es', country: 'es' });
  const signals = seedSignals(store, 4, index => ({ originKey: index < 2 ? 'app_store:mismo' : `app_store:otro${index}` }));
  const foreign = store.insertSignals([signal(store.insertRawItems([item({ externalId: 'x', nicheId: 'otro' })]).inserted[0].id)])[0];
  const first = store.upsertCluster({ nicheId: 'turnos', semanticKey: 'turnos-borrados', title: 'La app borra los turnos', problem: 'Al actualizar se pierden los turnos guardados' });
  assert.equal(first.created, true);
  assert.deepEqual([first.cluster.signalCount, first.cluster.independentOrigins, first.cluster.opportunityId], [0, 0, null]);
  const again = store.upsertCluster({ nicheId: 'turnos', semanticKey: 'turnos-borrados', title: 'Otro título', problem: 'Otro problema distinto' });
  assert.equal(again.created, false);
  assert.equal(again.cluster.id, first.cluster.id);
  assert.equal(again.cluster.title, 'La app borra los turnos');
  // The same key in another niche is another cluster.
  assert.equal(store.upsertCluster({ nicheId: 'otro', semanticKey: 'turnos-borrados', title: 'Otro nicho', problem: 'Mismo nombre de clave' }).created, true);

  tick(10);
  assert.equal(store.assignSignals(first.cluster.id, [signals[0].id, signals[1].id, signals[0].id, 'no-existe', foreign.id]), 2);
  let cluster = store.getCluster(first.cluster.id)!;
  assert.deepEqual([cluster.signalCount, cluster.independentOrigins, cluster.updatedAt], [2, 1, 1_010]);
  assert.equal(store.getSignal(foreign.id)?.clusterId, null);
  assert.equal(store.assignSignals(first.cluster.id, [signals[2].id, signals[3].id]), 2);
  cluster = store.getCluster(first.cluster.id)!;
  assert.deepEqual([cluster.signalCount, cluster.independentOrigins], [4, 3]);
  // A signal that already has a cluster does not move.
  const second = store.upsertCluster({ nicheId: 'turnos', semanticKey: 'otra-cosa', title: 'Otra cosa', problem: 'Un problema diferente' }).cluster;
  assert.equal(store.assignSignals(second.id, [signals[0].id]), 0);
  assert.equal(store.listSignals({ clusterId: first.cluster.id }).length, 4);
  assert.equal(store.listSignals({ nicheId: 'turnos', unclustered: true }).length, 0);
  assert.equal(store.listClusters('turnos').length, 2);
  assert.equal(store.listClusters().length, 3);

  assert.equal(store.linkOpportunity(first.cluster.id, 'opp-1').opportunityId, 'opp-1');
  assert.equal(store.linkOpportunity(first.cluster.id, null).opportunityId, null);
  for (const attempt of [
    () => store.upsertCluster({ nicheId: 'no-existe', semanticKey: 'k', title: 'Título', problem: 'Problema' }),
    () => store.upsertCluster({ nicheId: 'turnos', semanticKey: 'Con Mayúsculas', title: 'Título', problem: 'Problema' }),
    () => store.upsertCluster({ nicheId: 'turnos', semanticKey: 'k', title: '', problem: 'Problema' }),
    () => store.assignSignals('no-existe', [signals[0].id]),
    () => store.assignSignals(first.cluster.id, 'x' as any),
    () => store.linkOpportunity('no-existe', 'opp-1'),
    () => store.linkOpportunity(first.cluster.id, 'id con espacios'),
  ]) assert.throws(attempt, SignalInputError);
});

test('las ejecuciones y los ajustes se guardan y se leen', () => {
  const { store } = open();
  assert.deepEqual(store.recentRuns(), []);
  store.recordRun({ id: 'run-1', startedAt: 10, finishedAt: 20, status: 'completed', summary: { signals: 3, notes: ['una nota'] } });
  store.recordRun({ startedAt: 30, finishedAt: 40, status: 'stopped', summary: { stopReason: 'presupuesto' } });
  const runs = store.recentRuns();
  assert.deepEqual(runs.map(run => run.status), ['stopped', 'completed']);
  assert.deepEqual(runs[1], { id: 'run-1', kind: 'search', startedAt: 10, finishedAt: 20, status: 'completed', summary: { signals: 3, notes: ['una nota'] } });
  assert.equal(store.recentRuns(1).length, 1);
  for (const run of [
    { startedAt: 50, finishedAt: 40, status: 'completed', summary: {} },
    { startedAt: 1, finishedAt: 2, status: 'a medias', summary: {} },
    { startedAt: 1, finishedAt: 2, status: 'completed', summary: [] },
    { startedAt: 1, finishedAt: 2, status: 'completed', summary: { text: 'x'.repeat(70_000) } },
    { id: 'run-1', startedAt: 1.5, finishedAt: 2, status: 'completed', summary: {} },
  ] as any[]) assert.throws(() => store.recordRun(run), SignalInputError);
  assert.throws(() => store.recordRun({ id: 'run-1', startedAt: 1, finishedAt: 2, status: 'completed', summary: {} }));
  assert.equal(store.recentRuns().length, 2);

  assert.equal(store.getSetting('schedule'), null);
  store.setSetting('schedule', 'daily');
  store.setSetting('schedule', 'off');
  assert.equal(store.getSetting('schedule'), 'off');
  assert.throws(() => store.setSetting('Clave Rara', 'x'), SignalInputError);
  assert.throws(() => store.setSetting('schedule', 5 as any), SignalInputError);
  assert.throws(() => store.setSetting('schedule', 'x'.repeat(2001)), SignalInputError);
});

test('la vista general devuelve lo que necesita la API', () => {
  const { store } = withNiche();
  const signals = seedSignals(store, 12);
  const cluster = store.upsertCluster({ nicheId: 'turnos', semanticKey: 'turnos-borrados', title: 'La app borra los turnos', problem: 'Al actualizar se pierden los turnos' }).cluster;
  store.assignSignals(cluster.id, signals.slice(0, 10).map(entry => entry.id));
  const small = store.upsertCluster({ nicheId: 'turnos', semanticKey: 'vacio', title: 'Sin señales', problem: 'Clúster todavía vacío' }).cluster;
  store.insertRawItems([item({ externalId: 'pendiente' })]);
  store.recordRun({ startedAt: 1, finishedAt: 2, status: 'completed', summary: { signals: 12 } });

  const overview = store.overview();
  assert.deepEqual(Object.keys(overview).sort(), ['classificationStalled', 'clusterTotals', 'clusters', 'errorItems', 'nicheStats', 'niches', 'pendingByNiche', 'pendingItems', 'runs', 'unclustered']);
  assert.equal(overview.niches.length, 1);
  assert.equal(overview.pendingItems, 1);
  assert.equal(overview.runs.length, 1);
  assert.deepEqual(overview.clusters.map(entry => entry.id), [cluster.id, small.id]);
  const shown = overview.clusters[0];
  assert.deepEqual([shown.signalCount, shown.independentOrigins, shown.signals.length], [10, 10, 8]);
  // Strongest first; among equals, the most recent.
  assert.deepEqual(shown.signals.map(entry => entry.intensity), [5, 5, 4, 4, 3, 3, 2, 2]);
  assert.ok(shown.signals[0].publishedAt! > shown.signals[1].publishedAt!);
  assert.deepEqual(overview.clusters[1].signals, []);
  assert.deepEqual(overview.unclustered.map(entry => entry.id).sort(), signals.slice(10).map(entry => entry.id).sort());
  assert.deepEqual(JSON.parse(JSON.stringify(overview)), overview);
});

test('los totales de la criba cuentan todo lo guardado: ítems por estado y señales dentro y fuera de un problema', () => {
  const { store, db } = withNiche();
  assert.deepEqual(store.funnelTotals(), { items: 0, itemsPending: 0, itemsIrrelevant: 0, itemsError: 0, signals: 0, signalsUnclustered: 0, problems: 0, problemsOwnerOnly: 0 });
  const signals = seedSignals(store, 12);
  const cluster = store.upsertCluster({ nicheId: 'turnos', semanticKey: 'turnos-borrados', title: 'La app borra los turnos', problem: 'Al actualizar se pierden los turnos' }).cluster;
  store.assignSignals(cluster.id, signals.slice(0, 10).map(entry => entry.id));
  const loose = store.insertRawItems(['pendiente', 'sin-queja', 'sin-queja-2', 'rota'].map(externalId => item({ externalId }))).inserted;
  db.prepare("UPDATE signal_raw_items SET status = 'irrelevant' WHERE id IN (?, ?)").run(loose[1].id, loose[2].id);
  db.prepare("UPDATE signal_raw_items SET status = 'error' WHERE id = ?").run(loose[3].id);
  const totals = store.funnelTotals();
  assert.deepEqual(totals, { items: 16, itemsPending: 1, itemsIrrelevant: 2, itemsError: 1, signals: 12, signalsUnclustered: 2, problems: 1, problemsOwnerOnly: 0 });
  // What the meshes hold back adds up: every item is a signal, pending, irrelevant or failed.
  assert.equal(totals.items - totals.signals, totals.itemsPending + totals.itemsIrrelevant + totals.itemsError);
  assert.equal(totals.itemsPending, store.pendingCount());
  assert.equal(totals.itemsError, store.errorCount());
  // The lists of the overview are capped; these counts are not, and the overview keeps its own keys.
  assert.ok(!('funnel' in store.overview()));
  assert.deepEqual(JSON.parse(JSON.stringify(totals)), totals);
});

test('eliminar un nicho retira sus ítems, señales y clústeres, y nada de los demás', () => {
  const { store } = withNiche();
  store.saveNiche({ id: 'otro', name: 'Otro nicho', language: 'es', country: 'es' });
  const signals = seedSignals(store, 3);
  const cluster = store.upsertCluster({ nicheId: 'turnos', semanticKey: 'k', title: 'Título', problem: 'Problema' }).cluster;
  store.assignSignals(cluster.id, signals.map(entry => entry.id));
  const kept = store.insertRawItems([item({ externalId: 'otro-1', nicheId: 'otro' })]).inserted[0];
  assert.equal(store.deleteNiche('turnos'), true);
  assert.equal(store.deleteNiche('turnos'), false);
  assert.equal(store.getNiche('turnos'), null);
  assert.deepEqual([store.listSignals().length, store.listClusters().length, store.pendingCount()], [0, 0, 1]);
  assert.equal(store.getItem(kept.id)?.nicheId, 'otro');
});

test('el almacén funciona dentro de una transacción ajena y respeta su reversión', () => {
  const { db, store } = withNiche();
  db.exec('BEGIN');
  store.insertRawItems([item()]);
  assert.throws(() => store.saveNiche({ name: 'x', language: 'es', country: 'es' }), SignalInputError);
  assert.equal(db.isTransaction, true);
  db.exec('ROLLBACK');
  assert.equal(store.pendingCount(), 0);
  assert.equal(store.insertRawItems([item()]).inserted.length, 1);
  assert.equal(db.isTransaction, false);
});

// ---- Review round of 2026-11-13 ---------------------------------------------

test('los nichos por defecto se siembran una sola vez: borrarlos todos no los devuelve', () => {
  const { db, store } = open();
  assert.equal(store.seedDefaultNiches(), 9);
  for (const niche of store.listNiches()) store.deleteNiche(niche.id);
  assert.equal(store.seedDefaultNiches(), 0);
  // A restart builds a new store over the same database.
  assert.equal(new SignalStore(db).seedDefaultNiches(), 0);
  assert.deepEqual(store.listNiches(), []);
  // A database that already had niches before the mark existed is never seeded again either.
  const older = open();
  older.store.saveNiche({ id: 'propio', name: 'Nicho propio', language: 'es', country: 'es' });
  assert.equal(older.store.seedDefaultNiches(), 0);
  older.store.deleteNiche('propio');
  assert.equal(older.store.seedDefaultNiches(), 0);
  assert.deepEqual(older.store.listNiches(), []);
});

test('los ítems con error se cuentan, se pueden reintentar y volver a pegar una queja fallida la reactiva', () => {
  const { store } = withNiche();
  store.saveNiche({ id: 'otro', name: 'Otro nicho', language: 'es', country: 'es' });
  const manual = item({ externalId: 'm1', source: 'manual', url: '', originKey: 'manual:eeee', rating: undefined });
  const { inserted } = store.insertRawItems([manual, item({ externalId: 'a' }), item({ externalId: 'b', nicheId: 'otro' })]);
  assert.equal(store.errorCount(), 0);
  store.markItems(inserted.map(entry => entry.id), 'error');
  assert.deepEqual([store.errorCount(), store.errorCount('turnos'), store.pendingCount()], [3, 2, 0]);
  assert.equal(store.overview().errorItems, 3);

  // Pasting the same complaint again is the owner asking for another try.
  const again = store.insertRawItems([manual]);
  assert.deepEqual([again.inserted.length, again.duplicates, again.reactivated.length], [0, 0, 1]);
  assert.equal(again.reactivated[0].id, inserted[0].id);
  assert.equal(store.getItem(inserted[0].id)!.status, 'new');
  // A download never reactivates on its own: that would pay again for the same failure on every run.
  const downloaded = store.insertRawItems([item({ externalId: 'a' })]);
  assert.deepEqual([downloaded.duplicates, downloaded.reactivated.length], [1, 0]);
  assert.equal(store.getItem(inserted[1].id)!.status, 'error');
  // A pasted complaint that is pending or already analysed stays a duplicate.
  assert.deepEqual([store.insertRawItems([manual]).duplicates, store.insertRawItems([manual]).reactivated.length], [1, 0]);

  assert.equal(store.retryErrors('turnos'), 1);
  assert.deepEqual([store.errorCount(), store.pendingCount('turnos')], [1, 2]);
  assert.equal(store.retryErrors(), 1);
  assert.deepEqual([store.errorCount(), store.pendingCount()], [0, 3]);
  assert.equal(store.retryErrors(), 0);
});

test('la vista general reparte los pendientes por nicho', () => {
  const { store } = withNiche();
  store.saveNiche({ id: 'otro', name: 'Otro nicho', language: 'es', country: 'es', enabled: false });
  store.insertRawItems([item({ externalId: 'a' }), item({ externalId: 'b' }), item({ externalId: 'c', nicheId: 'otro' })]);
  assert.deepEqual(store.pendingByNiche(), { turnos: 2, otro: 1 });
  const overview = store.overview();
  assert.deepEqual([overview.pendingItems, overview.pendingByNiche], [3, { turnos: 2, otro: 1 }]);
});

test('un clúster con señales nuevas queda pendiente de llevar a su ficha hasta que se confirma', () => {
  const { db, store } = withNiche();
  const signals = seedSignals(store, 3);
  const cluster = store.upsertCluster({ nicheId: 'turnos', semanticKey: 'k', title: 'Título', problem: 'Problema' }).cluster;
  assert.equal(store.cardSyncPending(cluster.id), false);
  store.assignSignals(cluster.id, [signals[0].id]);
  assert.equal(store.cardSyncPending(cluster.id), true);
  // The mark survives a restart: it lives in the database, not in the run.
  assert.equal(new SignalStore(db).cardSyncPending(cluster.id), true);
  store.markCardSynced(cluster.id);
  assert.equal(store.cardSyncPending(cluster.id), false);
  // An assignment that moves nothing leaves no mark.
  store.assignSignals(cluster.id, [signals[0].id]);
  assert.equal(store.cardSyncPending(cluster.id), false);
  store.assignSignals(cluster.id, [signals[1].id]);
  // Linking a card means it was just built from every signal of the cluster.
  store.linkOpportunity(cluster.id, 'opp-1');
  assert.equal(store.cardSyncPending(cluster.id), false);
  store.assignSignals(cluster.id, [signals[2].id]);
  store.deleteNiche('turnos');
  assert.equal(Number(db.prepare('SELECT COUNT(*) AS total FROM signal_card_sync').get()!.total), 0);
});

test('un texto ya guardado desde otra fuente presta su origen: es la misma persona', () => {
  const { store } = withNiche();
  store.saveNiche({ id: 'otro', name: 'Otro nicho', language: 'es', country: 'es' });
  const comment = 'I ended up writing my own invoicing script because every tool wants a monthly fee for three invoices.';
  store.insertRawItems([
    item({ source: 'hacker_news', externalId: '4242', url: 'https://news.ycombinator.com/item?id=4242', originKey: 'hn:alice', text: comment, rating: undefined }),
    item({ source: 'web_scout', externalId: 'w0', url: 'https://foro.example.test/a', originKey: 'web:foro.example.test/a', text: 'Otra cita web distinta que no debe prestar su origen a nadie más.', rating: undefined }),
  ]);
  const fragment = 'every tool wants a monthly fee for three invoices';
  // The quoted text is part of a stored comment.
  assert.equal(store.statementOrigin({ nicheId: 'turnos', url: 'https://blog.example.test/post', text: fragment }), 'hn:alice');
  // The page is the stored Hacker News item, even when the quote was reflowed.
  assert.equal(store.statementOrigin({ nicheId: 'turnos', url: 'https://news.ycombinator.com/item?id=4242', text: 'every tool wants  a monthly fee' }), 'hn:alice');
  // Unknown text, another niche, another web quote or a fragment too short to identify anyone.
  assert.equal(store.statementOrigin({ nicheId: 'turnos', url: 'https://blog.example.test/post', text: 'Un texto que nadie ha escrito antes en este nicho.' }), null);
  assert.equal(store.statementOrigin({ nicheId: 'otro', url: 'https://blog.example.test/post', text: fragment }), null);
  assert.equal(store.statementOrigin({ nicheId: 'turnos', url: 'https://x.example.test/', text: 'Otra cita web distinta que no debe prestar' }), null);
  assert.equal(store.statementOrigin({ nicheId: 'turnos', url: 'https://x.example.test/', text: 'every tool wants' }), null);
  assert.equal(store.statementOrigin({ nicheId: 'turnos', url: 'no es una url', text: fragment }), 'hn:alice');
});

test('una cita web de una pregunta de Stack Exchange es quien la hizo, lea como lea el fragmento y llegue antes o después que la pregunta', () => {
  const { store } = withNiche();
  store.saveNiche({ id: 'otro', name: 'Otro nicho', language: 'es', country: 'es' });
  const page = 'https://softwarerecs.stackexchange.com/questions/92003/tool-to-swap-shifts';
  const text = 'Tool to let staff swap shifts\nI am looking for a tool where the staff of a small bar can swap shifts on their own.\nToday I keep the rota in a spreadsheet and a group chat.';
  const question = (overrides: Partial<RawItemDraft> = {}) => item({ source: 'stack_exchange', externalId: 'softwarerecs.stackexchange.com:92003', url: page, originKey: 'stack:asker', text, rating: undefined, ...overrides });
  store.insertRawItems([question()]);
  // The page says whose words they are: a sentence, two paragraphs joined by a space, the title with the first line,
  // a fragment too short to identify anyone by its text, one with a doubled space. None of them is a second origin.
  for (const quote of [
    'I am looking for a tool where the staff of a small bar can swap shifts on their own.',
    'swap shifts on their own. Today I keep the rota in a spreadsheet',
    'Tool to let staff swap shifts I am looking for a tool where the staff',
    'I am looking for a tool where the staff',
    'I am looking for a tool  where the staff of a small bar can swap',
    'An answer somebody else wrote on that very page, which is still that page.',
  ]) assert.equal(store.statementOrigin({ nicheId: 'turnos', url: `${page}?utm_source=x#answer-1`, text: quote }), 'stack:asker', quote);
  assert.equal(store.statementOrigin({ nicheId: 'turnos', url: 'https://softwarerecs.stackexchange.com/questions/92003', text: 'Tool to let staff swap shifts I am' }), 'stack:asker');
  // Another question, another site, another niche, a page that is not a question, or one outside the network: nothing to lend.
  for (const [nicheId, url] of [
    ['turnos', 'https://softwarerecs.stackexchange.com/questions/92004/other'], ['turnos', 'https://webapps.stackexchange.com/questions/92003/x'],
    ['otro', page], ['turnos', 'https://softwarerecs.stackexchange.com/users/92003/someone'], ['turnos', 'https://softwarerecs.stackexchange.com/questions/920030/x'],
    ['turnos', 'http://softwarerecs.stackexchange.com/questions/92003/x'], ['turnos', 'https://softwarerecs.stackexchange.com.evil.example/questions/92003/x'],
    ['turnos', 'https://evil.example/questions/92003/x'],
  ]) assert.equal(store.statementOrigin({ nicheId, url, text: 'Tool to let staff swap shifts I am' }), null, url);

  // The other order: the web search quoted the page in an earlier search, and the question arrives now.
  const late = 'https://webapps.stackexchange.com/questions/555/split-rent';
  const quoted = store.insertRawItems([
    item({ source: 'web_scout', externalId: 'w1', url: late, originKey: 'web:webapps.stackexchange.com/questions/555/split-rent', text: 'Is there a web app to split rent and bills between four people?', rating: undefined }),
    item({ source: 'web_scout', externalId: 'w2', url: `${late}?page=2`, originKey: 'web:webapps.stackexchange.com/questions/555/split-rent?page=2', text: 'Nothing I tried handles uneven shares of the rent.', rating: undefined }),
    item({ source: 'web_scout', externalId: 'w3', url: 'https://webapps.stackexchange.com/questions/555', originKey: 'web:webapps.stackexchange.com/questions/555', text: 'We are four people and we use a spreadsheet today.', rating: undefined }),
    // Not that page: a longer number, another site, another niche, and a quote that already took the origin of another source.
    item({ source: 'web_scout', externalId: 'w4', url: 'https://webapps.stackexchange.com/questions/5551/x', originKey: 'web:webapps.stackexchange.com/questions/5551/x', text: 'Una cita de otra pregunta cuyo número empieza igual.', rating: undefined }),
    item({ source: 'web_scout', externalId: 'w5', url: 'https://superuser.com/questions/555/x', originKey: 'web:superuser.com/questions/555/x', text: 'Una cita de la pregunta con ese número en otro sitio.', rating: undefined }),
    item({ source: 'web_scout', externalId: 'w6', nicheId: 'otro', url: late, originKey: 'web:webapps.stackexchange.com/questions/555/split-rent', text: 'La misma página citada desde otro nicho distinto.', rating: undefined }),
    item({ source: 'web_scout', externalId: 'w7', url: late, originKey: 'hn:alice', text: 'Una cita de esa página que ya era de otra persona.', rating: undefined }),
  ]).inserted;
  assert.equal(quoted.length, 7);
  const cited = store.insertSignals(quoted.slice(0, 4).map(raw => signal(raw.id, { quote: raw.text.slice(0, 40), verification: 'cited' })));
  const { cluster } = store.upsertCluster({ nicheId: 'turnos', semanticKey: 'repartir-alquiler', title: 'Repartir el alquiler', problem: 'No hay forma de repartir el alquiler' });
  store.assignSignals(cluster.id, cited.map(entry => entry.id));
  // Until the question is stored, each address the web search gave for that page is an origin of its own, plus the other question.
  assert.equal(store.getCluster(cluster.id)!.independentOrigins, 4);
  store.markCardSynced(cluster.id);
  const asked = store.insertRawItems([question({ externalId: 'webapps.stackexchange.com:555', url: late, originKey: 'stack:flatmate', text: 'Split rent between flatmates\nIs there a web app to split rent and bills between four people?' })]).inserted;
  // The problem that held those quotes is marked: its card copies the corrected evidence on the next run.
  assert.equal(store.cardSyncPending(cluster.id), true);
  const [own] = store.insertSignals([signal(asked[0].id, { quote: 'Is there a web app to split rent and bills', kind: 'request' })]);
  store.assignSignals(cluster.id, [own.id]);
  const origins = (ids: string[]) => ids.map(id => store.getItem(id)!.originKey);
  assert.deepEqual(origins(quoted.map(raw => raw.id)), ['stack:flatmate', 'stack:flatmate', 'stack:flatmate',
    'web:webapps.stackexchange.com/questions/5551/x', 'web:superuser.com/questions/555/x', 'web:webapps.stackexchange.com/questions/555/split-rent', 'hn:alice']);
  // Their signals follow, so the page and its question count once: the asker and the other question.
  assert.deepEqual(store.listSignals({ nicheId: 'turnos' }).filter(entry => entry.source === 'web_scout').map(entry => entry.originKey).sort(),
    ['stack:flatmate', 'stack:flatmate', 'stack:flatmate', 'web:webapps.stackexchange.com/questions/5551/x']);
  assert.deepEqual([store.getCluster(cluster.id)!.signalCount, store.getCluster(cluster.id)!.independentOrigins], [5, 2]);
  // A question downloaded again is a duplicate and moves nothing.
  assert.deepEqual(store.insertRawItems([question({ externalId: 'webapps.stackexchange.com:555', url: late, originKey: 'stack:someone-else' })]).duplicates, 1);
  assert.equal(store.getItem(quoted[0].id)!.originKey, 'stack:flatmate');
});

test('borrar un nicho olvida hasta dónde se leyó cada consulta de Stack Exchange, y nada más de los ajustes', () => {
  const { store } = withNiche();
  store.saveNiche({ id: 'otro', name: 'Otro nicho', language: 'es', country: 'es' });
  store.setSetting('stack.cursor.0123456789abcdef0123456789abcdef', '{"newest":1762000000,"before":1761000000,"floor":1600000000}');
  store.setSetting('stack.cursor.fedcba9876543210fedcba9876543210', '{"newest":1762000000,"before":null,"floor":0}');
  store.setSetting('schedule', 'daily');
  store.setSetting('schedule.sources', '["stack_exchange"]');
  // Its questions go with it: a position that says «already read» would keep a niche created again from ever seeing them.
  assert.equal(store.deleteNiche('otro'), true);
  assert.equal(store.getSetting('stack.cursor.0123456789abcdef0123456789abcdef'), null);
  assert.equal(store.getSetting('stack.cursor.fedcba9876543210fedcba9876543210'), null);
  assert.deepEqual([store.getSetting('schedule'), store.getSetting('schedule.sources')], ['daily', '["stack_exchange"]']);
});

test('las citas de foros y de la web se analizan antes que las reseñas, aunque lleguen después', () => {
  const { store } = withNiche();
  store.insertRawItems([
    item({ externalId: 'r1', fetchedAt: 100 }),
    item({ externalId: 'r2', fetchedAt: 200 }),
    item({ source: 'web_scout', externalId: 'w1', url: 'https://example.org/hilo', originKey: 'web:example.org/hilo', fetchedAt: 300 }),
    item({ source: 'hacker_news', externalId: 'h1', url: 'https://news.ycombinator.com/item?id=1', originKey: 'hn:bbbb', fetchedAt: 400 }),
    item({ source: 'manual', externalId: 'm1', originKey: 'manual:cccc', fetchedAt: 500 }),
  ]);
  assert.deepEqual(store.pendingItems('turnos').map(entry => entry.externalId), ['m1', 'w1', 'h1', 'r1', 'r2']);
});

// ---- Nature filter (2026-11-14) ----------------------------------------------

// The exact signal_clusters definition the real database was created with, before the nature columns.
const LEGACY_CLUSTERS = `
  CREATE TABLE IF NOT EXISTS signal_clusters (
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
  CREATE INDEX IF NOT EXISTS signal_clusters_niche ON signal_clusters (niche_id, updated_at);
`;
const LEGACY_COLUMNS = ['id', 'niche_id', 'semantic_key', 'title', 'problem', 'opportunity_id', 'created_at', 'updated_at'];
const NATURE_COLUMNS = [
  { name: 'nature', type: 'TEXT', notnull: 0, dflt_value: null },
  { name: 'captive', type: 'INTEGER', notnull: 1, dflt_value: '0' },
  { name: 'nature_source', type: 'TEXT', notnull: 0, dflt_value: null },
  { name: 'automatic_nature', type: 'TEXT', notnull: 0, dflt_value: null },
  { name: 'classification_hash', type: 'TEXT', notnull: 0, dflt_value: null },
  { name: 'nature_reason', type: 'TEXT', notnull: 1, dflt_value: "''" },
  { name: 'nature_attempts', type: 'INTEGER', notnull: 1, dflt_value: '0' },
  { name: 'solver', type: 'TEXT', notnull: 0, dflt_value: null },
];

function legacyRows(db: DatabaseSync, count: number) {
  const insert = db.prepare('INSERT INTO signal_clusters (id, niche_id, semantic_key, title, problem, opportunity_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  for (let index = 0; index < count; index++) {
    insert.run(`00000000-0000-4000-8000-${String(index).padStart(12, '0')}`, 'turnos', `clave-${index}`, `Problema ${index}`,
      `Descripción del problema ${index}`, index % 4 === 0 ? `signal-ficha-${index}` : null, 100 + index, 200 + index);
  }
  return db.prepare('SELECT * FROM signal_clusters ORDER BY id').all().map(row => ({ ...row }));
}

function natureColumns(db: DatabaseSync) {
  return db.prepare('PRAGMA table_info(signal_clusters)').all().map(row => ({ name: row.name, type: row.type, notnull: Number(row.notnull), dflt_value: row.dflt_value }));
}

test('una base con el esquema anterior de problemas se migra sin perder filas, y abrirla otra vez no cambia nada', () => {
  const directory = mkdtempSync(join(tmpdir(), 'ideas-migracion-'));
  try {
    const path = join(directory, 'world.sqlite');
    let db = new DatabaseSync(path);
    db.exec(LEGACY_CLUSTERS);
    const before = legacyRows(db, 271);
    assert.deepEqual(natureColumns(db).map(column => column.name), LEGACY_COLUMNS);
    db.close();

    for (let opening = 1; opening <= 2; opening++) {
      db = new DatabaseSync(path);
      const store = new SignalStore(db, { now: () => 9_000 });
      const columns = natureColumns(db);
      assert.deepEqual(columns.map(column => column.name), [...LEGACY_COLUMNS, ...NATURE_COLUMNS.map(column => column.name)], `apertura ${opening}`);
      assert.deepEqual(columns.slice(LEGACY_COLUMNS.length), NATURE_COLUMNS);
      // Every old column of every row is exactly as it was.
      const after = db.prepare(`SELECT ${LEGACY_COLUMNS.join(', ')} FROM signal_clusters ORDER BY id`).all().map(row => ({ ...row }));
      assert.deepEqual(after, before);
      const clusters = store.listClusters();
      assert.equal(clusters.length, 271);
      const untouched = clusters.filter(cluster => cluster.id !== before[7].id);
      assert.ok(untouched.every(cluster => cluster.nature === null && cluster.captive === false && cluster.natureSource === null
        && cluster.natureReason === '' && cluster.solver === null && cluster.researchPriority === 'medium'));
      assert.equal(clusters.filter(cluster => cluster.opportunityId !== null).length, 68);
      const seventh = store.getCluster(String(before[7].id))!;
      assert.deepEqual([seventh.title, seventh.problem, seventh.semanticKey, seventh.createdAt, seventh.updatedAt], ['Problema 7', 'Descripción del problema 7', 'clave-7', 107, 207]);
      if (opening === 1) {
        assert.equal(store.unclassifiedClusters('turnos', 2000).length, 271);
        // A classification written after the migration survives the next opening.
        assert.equal(store.setClusterNature(seventh.id, { nature: 'pricing', captive: true, reason: 'Se quejan de la cuota.', source: 'model' }).applied, true);
      } else {
        assert.deepEqual([seventh.nature, seventh.captive, seventh.natureSource, seventh.natureReason, seventh.researchPriority],
          ['pricing', true, 'model', 'Se quejan de la cuota.', 'medium']);
        assert.equal(store.unclassifiedClusters('turnos', 2000).length, 270);
      }
      db.close();
    }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('una migración que se quedó a medias se completa: solo se añaden las columnas que faltan', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(LEGACY_CLUSTERS);
  legacyRows(db, 3);
  db.exec("ALTER TABLE signal_clusters ADD COLUMN nature TEXT; UPDATE signal_clusters SET nature = 'unmet_need' WHERE semantic_key = 'clave-1'");
  const store = new SignalStore(db);
  assert.deepEqual(natureColumns(db).slice(LEGACY_COLUMNS.length), NATURE_COLUMNS);
  assert.deepEqual(store.listClusters().map(cluster => [cluster.semanticKey, cluster.nature, cluster.captive, cluster.researchPriority]).sort(),
    [['clave-0', null, false, 'medium'], ['clave-1', 'unmet_need', false, 'high'], ['clave-2', null, false, 'medium']]);
  // A value nobody could have written through the store reads as unclassified instead of leaking out.
  db.exec("UPDATE signal_clusters SET nature = 'robar-datos', nature_source = 'intruso', captive = 7 WHERE semantic_key = 'clave-2'");
  const odd = store.listClusters().find(cluster => cluster.semanticKey === 'clave-2')!;
  assert.deepEqual([odd.nature, odd.captive, odd.natureSource, odd.researchPriority], [null, false, null, 'medium']);
});

test('un problema nuevo nace sin clasificar y la clasificación se guarda validada', () => {
  const { store, tick } = withNiche();
  const cluster = store.upsertCluster({ nicheId: 'turnos', semanticKey: 'k', title: 'Título', problem: 'Problema' }).cluster;
  assert.deepEqual([cluster.nature, cluster.captive, cluster.natureSource, cluster.natureReason, cluster.researchPriority], [null, false, null, '', 'medium']);
  tick(40);
  const result = store.setClusterNature(cluster.id, { nature: 'app_defect', captive: false, reason: '  La app se cierra al abrir el cuadrante.  ', source: 'model' });
  assert.equal(result.applied, true);
  assert.deepEqual([result.cluster.nature, result.cluster.captive, result.cluster.natureSource, result.cluster.natureReason, result.cluster.researchPriority],
    ['app_defect', false, 'model', 'La app se cierra al abrir el cuadrante.', 'low']);
  // Classifying is not new evidence: the cluster keeps its place among the known ones.
  assert.equal(result.cluster.updatedAt, cluster.updatedAt);
  const hostile = "x'); DROP TABLE signal_clusters; --";
  assert.equal(store.setClusterNature(cluster.id, { nature: 'app_defect', captive: true, reason: hostile, source: 'model' }).cluster.natureReason, hostile);
  assert.equal(store.listClusters().length, 1);

  const stored = () => { const now = store.getCluster(cluster.id)!; return [now.nature, now.captive, now.natureSource, now.natureReason]; };
  const before = stored();
  for (const attempt of [
    () => store.setClusterNature(cluster.id, { nature: 'otra-cosa' as any, captive: false, reason: '', source: 'model' }),
    () => store.setClusterNature(cluster.id, { nature: null as any, captive: false, reason: '', source: 'owner' }),
    () => store.setClusterNature(cluster.id, { nature: 'pricing', captive: 1 as any, reason: '', source: 'model' }),
    () => store.setClusterNature(cluster.id, { nature: 'pricing', captive: 'true' as any, reason: '', source: 'owner' }),
    () => store.setClusterNature(cluster.id, { nature: 'pricing', captive: false, reason: 'x'.repeat(201), source: 'model' }),
    () => store.setClusterNature(cluster.id, { nature: 'pricing', captive: false, reason: 'dos\nlíneas', source: 'model' }),
    () => store.setClusterNature(cluster.id, { nature: 'pricing', captive: false, reason: 7 as any, source: 'model' }),
    () => store.setClusterNature(cluster.id, { nature: 'pricing', captive: false, reason: '', source: 'sistema' as any }),
    () => store.setClusterNature(cluster.id, null as any),
    () => store.setClusterNature('no-existe', { nature: 'pricing', captive: false, reason: '', source: 'owner' }),
  ]) assert.throws(attempt, SignalInputError);
  assert.deepEqual(stored(), before);
});

test('la clasificación del dueño nunca la sobrescribe el modelo; el dueño sí puede corregirse', () => {
  const { store } = withNiche();
  const cluster = store.upsertCluster({ nicheId: 'turnos', semanticKey: 'k', title: 'Título', problem: 'Problema' }).cluster;
  store.setClusterNature(cluster.id, { nature: 'app_defect', captive: false, reason: 'Falla al abrir.', source: 'model' });
  // The model may revise its own verdict.
  assert.equal(store.setClusterNature(cluster.id, { nature: 'pricing', captive: false, reason: 'Hablan de la cuota.', source: 'model' }).applied, true);
  const owned = store.setClusterNature(cluster.id, { nature: 'unmet_need', captive: true, source: 'owner' });
  assert.equal(owned.applied, true);
  assert.deepEqual([owned.cluster.nature, owned.cluster.captive, owned.cluster.natureSource, owned.cluster.natureReason, owned.cluster.researchPriority],
    ['unmet_need', true, 'owner', '', 'high']);
  const refused = store.setClusterNature(cluster.id, { nature: 'app_defect', captive: false, reason: 'El modelo insiste.', source: 'model' });
  assert.equal(refused.applied, false);
  assert.deepEqual([refused.cluster.nature, refused.cluster.captive, refused.cluster.natureSource, refused.cluster.natureReason], ['unmet_need', true, 'owner', '']);
  // A cluster the owner classified is never offered to the model again.
  assert.deepEqual(store.unclassifiedClusters('turnos', 10), []);
  const corrected = store.setClusterNature(cluster.id, { nature: 'missing_feature', captive: false, source: 'owner' });
  assert.deepEqual([corrected.applied, corrected.cluster.nature, corrected.cluster.natureSource, corrected.cluster.researchPriority], [true, 'missing_feature', 'owner', 'medium']);

  // Confirming exactly what the model said is still the owner's word: it becomes theirs and the model cannot touch it.
  const agreed = store.upsertCluster({ nicheId: 'turnos', semanticKey: 'confirmado', title: 'Título', problem: 'Problema' }).cluster;
  store.setClusterNature(agreed.id, { nature: 'pricing', captive: true, reason: 'Hablan de la cuota.', source: 'model' });
  const confirmed = store.setClusterNature(agreed.id, { nature: 'pricing', captive: true, source: 'owner' });
  assert.deepEqual([confirmed.applied, confirmed.cluster.nature, confirmed.cluster.captive, confirmed.cluster.natureSource], [true, 'pricing', true, 'owner']);
  const pushed = store.setClusterNature(agreed.id, { nature: 'app_defect', captive: false, reason: 'El modelo insiste.', source: 'model' });
  assert.equal(pushed.applied, false);
  assert.deepEqual([pushed.cluster.nature, pushed.cluster.captive, pushed.cluster.natureSource], ['pricing', true, 'owner']);
});

test('cambiar la naturaleza marca la ficha para sincronizar; repetir el mismo valor no', () => {
  const { store } = withNiche();
  const cluster = store.upsertCluster({ nicheId: 'turnos', semanticKey: 'k', title: 'Título', problem: 'Problema' }).cluster;
  store.linkOpportunity(cluster.id, 'opp-1');
  assert.equal(store.cardSyncPending(cluster.id), false);
  store.setClusterNature(cluster.id, { nature: 'pricing', captive: false, reason: 'Cuota.', source: 'model' });
  assert.equal(store.cardSyncPending(cluster.id), true);
  store.markCardSynced(cluster.id);
  // Same nature and captive: the card already says so.
  store.setClusterNature(cluster.id, { nature: 'pricing', captive: false, reason: 'Otra frase.', source: 'model' });
  store.setClusterNature(cluster.id, { nature: 'pricing', captive: false, source: 'owner' });
  assert.equal(store.cardSyncPending(cluster.id), false);
  store.setClusterNature(cluster.id, { nature: 'pricing', captive: true, source: 'owner' });
  assert.equal(store.cardSyncPending(cluster.id), true);
  store.markCardSynced(cluster.id);
  // A refused model verdict changes nothing, so it leaves no mark either.
  store.setClusterNature(cluster.id, { nature: 'unmet_need', captive: false, reason: '', source: 'model' });
  assert.equal(store.cardSyncPending(cluster.id), false);
});

test('los problemas sin clasificar salen por nicho, primero los que tienen más orígenes, y con límite', () => {
  const { store } = withNiche();
  store.saveNiche({ id: 'otro', name: 'Otro nicho', language: 'es', country: 'es' });
  const signals = seedSignals(store, 6);
  const make = (key: string, nicheId = 'turnos') => store.upsertCluster({ nicheId, semanticKey: key, title: `Título ${key}`, problem: `Problema ${key}` }).cluster;
  const [one, three, two, done] = [make('uno'), make('tres'), make('dos'), make('hecho')];
  make('ajeno', 'otro');
  store.assignSignals(one.id, [signals[0].id]);
  store.assignSignals(three.id, [signals[1].id, signals[2].id, signals[3].id]);
  store.assignSignals(two.id, [signals[4].id, signals[5].id]);
  store.setClusterNature(done.id, { nature: 'unmet_need', captive: false, reason: '', source: 'model' });
  assert.deepEqual(store.unclassifiedClusters('turnos', 90).map(cluster => cluster.semanticKey), ['tres', 'dos', 'uno']);
  assert.deepEqual(store.unclassifiedClusters('turnos', 2).map(cluster => cluster.semanticKey), ['tres', 'dos']);
  assert.deepEqual(store.unclassifiedClusters('otro', 90).map(cluster => cluster.semanticKey), ['ajeno']);
  assert.deepEqual(store.unclassifiedClusters('no-existe', 90), []);
  for (const limit of [0, -1, 1.5, 5000, '3' as any]) assert.throws(() => store.unclassifiedClusters('turnos', limit), SignalInputError);
});

test('la vista general lleva la naturaleza, el cautivo, el origen, el motivo y la prioridad de cada problema', () => {
  const { store } = withNiche();
  const make = (key: string) => store.upsertCluster({ nicheId: 'turnos', semanticKey: key, title: `Título ${key}`, problem: `Problema ${key}` }).cluster;
  const [defect, need, plain] = [make('fallo'), make('necesidad'), make('sin-clasificar')];
  store.setClusterNature(defect.id, { nature: 'app_defect', captive: false, reason: 'Se cierra sola.', source: 'model' });
  store.setClusterNature(need.id, { nature: 'unmet_need', captive: true, source: 'owner' });
  const view = Object.fromEntries(store.overview().clusters.map(cluster => [cluster.semanticKey,
    [cluster.nature, cluster.captive, cluster.natureSource, cluster.natureReason, cluster.researchPriority]]));
  assert.deepEqual(view, {
    fallo: ['app_defect', false, 'model', 'Se cierra sola.', 'low'],
    necesidad: ['unmet_need', true, 'owner', '', 'high'],
    'sin-clasificar': [null, false, null, '', 'medium'],
  });
  assert.equal(store.getCluster(plain.id)!.researchPriority, 'medium');
  assert.deepEqual(JSON.parse(JSON.stringify(store.overview())), store.overview());
});

test('un problema sin veredicto tras dos intentos deja de ofrecerse al modelo; los que llevan menos intentos van primero', () => {
  const { store, tick } = withNiche();
  const signals = seedSignals(store, 6);
  const make = (key: string) => store.upsertCluster({ nicheId: 'turnos', semanticKey: key, title: `Título ${key}`, problem: `Problema ${key}` }).cluster;
  const [three, two, one, done] = [make('tres'), make('dos'), make('uno'), make('hecho')];
  store.assignSignals(three.id, [signals[0].id, signals[1].id, signals[2].id]);
  store.assignSignals(two.id, [signals[3].id, signals[4].id]);
  store.assignSignals(one.id, [signals[5].id]);
  store.setClusterNature(done.id, { nature: 'unmet_need', captive: false, source: 'model' });
  assert.deepEqual([three.natureAttempts, three.natureStalled], [0, false]);
  const before = store.getCluster(three.id)!.updatedAt;
  tick(50);

  // A classified cluster is never counted; unknown ids and repeats are ignored.
  assert.equal(store.recordNatureAttempts([three.id, three.id, done.id, 'no-existe']), 1);
  assert.deepEqual([store.getCluster(three.id)!.natureAttempts, store.getCluster(done.id)!.natureAttempts, store.getCluster(three.id)!.updatedAt], [1, 0, before]);
  // One failed attempt sends it behind the ones never tried, whatever its origins.
  assert.deepEqual(store.unclassifiedClusters('turnos', 90).map(cluster => cluster.semanticKey), ['dos', 'uno', 'tres']);
  assert.equal(store.overview().classificationStalled, 0);

  assert.equal(store.recordNatureAttempts([three.id, two.id]), 2);
  const stalled = store.getCluster(three.id)!;
  assert.deepEqual([stalled.natureAttempts, stalled.natureStalled, stalled.nature, stalled.researchPriority], [2, true, null, 'medium']);
  assert.deepEqual(store.unclassifiedClusters('turnos', 90).map(cluster => cluster.semanticKey), ['uno', 'dos']);
  const overview = store.overview();
  assert.equal(overview.classificationStalled, 1);
  assert.deepEqual(overview.clusters.find(cluster => cluster.id === three.id)!.natureStalled, true);

  // The owner asks again: the stalled ones start over, the rest keep their count.
  assert.equal(store.retryClassification(), 1);
  assert.deepEqual([store.getCluster(three.id)!.natureAttempts, store.getCluster(two.id)!.natureAttempts, store.overview().classificationStalled], [0, 1, 0]);
  assert.deepEqual(store.unclassifiedClusters('turnos', 90).map(cluster => cluster.semanticKey), ['tres', 'uno', 'dos']);
  assert.equal(store.retryClassification(), 0);

  // Once classified, by anyone, it is not stalled however many attempts it took.
  store.recordNatureAttempts([two.id]);
  assert.equal(store.getCluster(two.id)!.natureStalled, true);
  store.setClusterNature(two.id, { nature: 'pricing', captive: false, source: 'owner' });
  assert.deepEqual([store.getCluster(two.id)!.natureStalled, store.overview().classificationStalled], [false, 0]);
  for (const ids of [null, 'x', [7], Array.from({ length: 2001 }, () => 'x')]) assert.throws(() => store.recordNatureAttempts(ids as any), SignalInputError);
});

test('la vista general cuenta todos los problemas por prioridad aunque la lista vaya recortada', () => {
  const { db, store } = withNiche();
  const insert = db.prepare(`INSERT INTO signal_clusters (id, niche_id, semantic_key, title, problem, opportunity_id, created_at, updated_at, nature, captive)
    VALUES (?, 'turnos', ?, ?, 'Descripción', NULL, 1, ?, ?, ?)`);
  // 271 like the real database, and then past the cap of the list.
  const natures = ['app_defect', 'pricing', 'missing_feature', 'unmet_need', null];
  const add = (from: number, to: number) => {
    for (let index = from; index < to; index++) insert.run(`00000000-0000-4000-8000-${String(index).padStart(12, '0')}`, `clave-${index}`, `Problema ${index}`, index, natures[index % 5], index % 10 === 0 ? 1 : 0);
  };
  add(0, 271);
  let overview = store.overview();
  assert.equal(overview.clusters.length, 271);
  // Per 10 clusters: app_defect twice (one captive) and pricing twice are the only candidates for low priority.
  const low = store.listClusters().filter(cluster => cluster.researchPriority === 'low').length;
  assert.deepEqual(overview.clusterTotals, { all: 271, needs: 271 - low, defects: low, ownerOnly: 0, solverPending: 0, ready: 0, covered: 0, inactive: 0 });
  assert.equal(low, 81);

  add(271, 1010);
  // A stored value nobody could have written through the store counts as unclassified, like everywhere else.
  db.exec("UPDATE signal_clusters SET nature = 'robar-datos', captive = 7 WHERE semantic_key = 'clave-1'");
  overview = store.overview();
  const all = store.listClusters();
  const defects = all.filter(cluster => cluster.researchPriority === 'low').length;
  assert.equal(overview.clusters.length, 1000);
  assert.deepEqual(overview.clusterTotals, { all: 1010, needs: 1010 - defects, defects, ownerOnly: 0, solverPending: 0, ready: 0, covered: 0, inactive: 0 });
  assert.deepEqual(JSON.parse(JSON.stringify(overview.clusterTotals)), overview.clusterTotals);
});

// ---- Second version of the rules, bulk reclassification and order (2026-11-14, section 5) ----

test('cada ejecución lleva su tipo: búsqueda por defecto o reclasificación, y se pueden pedir solo las de un tipo', () => {
  const { store } = open();
  store.recordRun({ id: 'busqueda-1', startedAt: 10, finishedAt: 20, status: 'completed', summary: { signals: 3 } });
  store.recordRun({ id: 'reclasificacion-1', kind: 'reclassify', startedAt: 30, finishedAt: 40, status: 'completed', summary: { clustersReviewed: 12 } });
  store.recordRun({ id: 'busqueda-2', kind: 'search', startedAt: 50, finishedAt: 60, status: 'stopped', summary: {} });
  store.recordRun({ id: 'reclasificacion-2', kind: 'reclassify', startedAt: 70, finishedAt: 80, status: 'failed', summary: {} });
  assert.deepEqual(store.recentRuns().map(run => [run.id, run.kind]),
    [['reclasificacion-2', 'reclassify'], ['busqueda-2', 'search'], ['reclasificacion-1', 'reclassify'], ['busqueda-1', 'search']]);
  assert.deepEqual(store.recentRuns(10, 'search').map(run => run.id), ['busqueda-2', 'busqueda-1']);
  assert.deepEqual(store.recentRuns(1, 'search').map(run => run.id), ['busqueda-2']);
  assert.deepEqual(store.recentRuns(1, 'reclassify'), [{ id: 'reclasificacion-2', kind: 'reclassify', startedAt: 70, finishedAt: 80, status: 'failed', summary: {} }]);
  assert.deepEqual(store.overview().runs.map(run => run.kind), ['reclassify', 'search', 'reclassify', 'search']);
  for (const kind of ['otra', '', null, 7]) {
    assert.throws(() => store.recordRun({ kind: kind as any, startedAt: 1, finishedAt: 2, status: 'completed', summary: {} }), SignalInputError);
    assert.throws(() => store.recentRuns(5, kind as any), SignalInputError);
  }
  assert.equal(store.recentRuns().length, 4);
});

const LEGACY_RUNS = `
  CREATE TABLE IF NOT EXISTS signal_runs (
    id TEXT PRIMARY KEY,
    started_at INTEGER NOT NULL,
    finished_at INTEGER NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('completed', 'stopped', 'failed')),
    summary TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS signal_runs_finished ON signal_runs (finished_at);
`;
const LEGACY_RUN_COLUMNS = ['id', 'started_at', 'finished_at', 'status', 'summary'];

test('una base con ejecuciones del esquema anterior se migra sin perderlas: todas pasan a ser búsquedas, y abrirla otra vez no cambia nada', () => {
  const directory = mkdtempSync(join(tmpdir(), 'ideas-migracion-runs-'));
  try {
    const path = join(directory, 'world.sqlite');
    let db = new DatabaseSync(path);
    db.exec(LEGACY_RUNS);
    const insert = db.prepare('INSERT INTO signal_runs (id, started_at, finished_at, status, summary) VALUES (?, ?, ?, ?, ?)');
    for (let index = 0; index < 12; index++) {
      insert.run(`run-${String(index).padStart(2, '0')}`, 100 + index, 200 + index, ['completed', 'stopped', 'failed'][index % 3],
        JSON.stringify({ signals: index, opportunitiesCreated: index % 2, notes: [`nota ${index}`] }));
    }
    const before = db.prepare('SELECT * FROM signal_runs ORDER BY id').all().map(row => ({ ...row }));
    const columns = () => db.prepare('PRAGMA table_info(signal_runs)').all().map(row => ({ name: row.name, type: row.type, notnull: Number(row.notnull), dflt_value: row.dflt_value }));
    assert.deepEqual(columns().map(column => column.name), LEGACY_RUN_COLUMNS);
    db.close();

    for (let opening = 1; opening <= 2; opening++) {
      db = new DatabaseSync(path);
      const store = new SignalStore(db, { now: () => 9_000 });
      assert.deepEqual(columns().map(column => column.name), [...LEGACY_RUN_COLUMNS, 'kind', 'held_ids'], `apertura ${opening}`);
      assert.deepEqual(columns().at(-1), { name: 'held_ids', type: 'TEXT', notnull: 0, dflt_value: null });
      assert.deepEqual(columns().at(-2), { name: 'kind', type: 'TEXT', notnull: 1, dflt_value: "'search'" });
      // Every old column of every row is exactly as it was.
      const after = db.prepare(`SELECT ${LEGACY_RUN_COLUMNS.join(', ')} FROM signal_runs WHERE id LIKE 'run-%' ORDER BY id`).all().map(row => ({ ...row }));
      assert.deepEqual(after, before);
      const old = store.recentRuns(200).filter(run => run.id.startsWith('run-'));
      assert.equal(old.length, 12);
      assert.ok(old.every(run => run.kind === 'search'));
      assert.deepEqual(old[0], { id: 'run-11', kind: 'search', startedAt: 111, finishedAt: 211, status: 'failed', summary: { signals: 11, opportunitiesCreated: 1, notes: ['nota 11'] } });
      if (opening === 1) {
        // A reclassification written after the migration survives the next opening.
        store.recordRun({ id: 'reclasificacion', kind: 'reclassify', startedAt: 300, finishedAt: 400, status: 'completed', summary: { clustersReviewed: 271 } });
      } else {
        assert.deepEqual(store.recentRuns(1, 'reclassify').map(run => [run.id, run.summary.clustersReviewed]), [['reclasificacion', 271]]);
        assert.equal(store.recentRuns(1, 'search')[0].id, 'run-11');
      }
      db.close();
    }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('un tipo de ejecución que nadie pudo escribir por el almacén se lee como búsqueda', () => {
  const { db, store } = open();
  store.recordRun({ id: 'rara', startedAt: 1, finishedAt: 2, status: 'completed', summary: {} });
  db.exec("UPDATE signal_runs SET kind = 'borrar-todo' WHERE id = 'rara'");
  assert.deepEqual(store.recentRuns().map(run => run.kind), ['search']);
});

test('los problemas que una reclasificación puede tocar son los del modelo y los que están sin clasificar, nunca los del dueño', () => {
  const { store, tick } = withNiche();
  store.saveNiche({ id: 'otro', name: 'Otro nicho', language: 'es', country: 'es' });
  const signals = seedSignals(store, 6);
  const make = (key: string, nicheId = 'turnos') => { tick(); return store.upsertCluster({ nicheId, semanticKey: key, title: `Título ${key}`, problem: `Problema ${key}` }).cluster; };
  const [model, owner, plain, stalled, big] = [make('modelo'), make('dueno'), make('sin-clasificar'), make('agotado'), make('con-origenes')];
  make('ajeno', 'otro');
  store.assignSignals(big.id, signals.slice(0, 3).map(entry => entry.id));
  store.assignSignals(plain.id, [signals[3].id]);
  store.setClusterNature(model.id, { nature: 'app_defect', captive: false, reason: 'Se cierra.', source: 'model' });
  store.setClusterNature(owner.id, { nature: 'unmet_need', captive: true, source: 'owner' });
  store.setClusterNature(big.id, { nature: 'pricing', captive: false, source: 'model' });
  // Out of attempts for a normal search: asking for a reclassification is an explicit request and takes it anyway.
  store.recordNatureAttempts([stalled.id]);
  store.recordNatureAttempts([stalled.id]);
  assert.equal(store.getCluster(stalled.id)!.natureStalled, true);
  assert.deepEqual(store.unclassifiedClusters('turnos', 90).map(cluster => cluster.semanticKey), ['sin-clasificar']);

  // More independent origins first: if the budget ends the run early, what matters most is already done.
  assert.deepEqual(store.reclassifiableClusters('turnos').map(cluster => cluster.semanticKey), ['con-origenes', 'sin-clasificar', 'modelo', 'agotado']);
  assert.deepEqual(store.reclassifiableClusters('otro').map(cluster => cluster.semanticKey), ['ajeno']);
  assert.deepEqual(store.reclassifiableClusters('no-existe'), []);
  // Reading them changes nothing: neither the attempts nor the stored classification.
  assert.deepEqual([store.getCluster(stalled.id)!.natureAttempts, store.getCluster(model.id)!.nature, store.getCluster(owner.id)!.natureSource], [2, 'app_defect', 'owner']);
  // More than one search's worth and more than a batch: none is left out.
  for (let index = 0; index < 120; index++) make(`extra-${index}`);
  assert.equal(store.reclassifiableClusters('turnos').length, 124);
});

test('la prioridad calculada en SQL coincide con la función para todas las combinaciones de naturaleza, cautivo y quién puede resolverlo', () => {
  const { db, store } = withNiche();
  const insert = db.prepare(`INSERT INTO signal_clusters (id, niche_id, semantic_key, title, problem, opportunity_id, created_at, updated_at, nature, captive, solver)
    VALUES (?, 'turnos', ?, 'Título', 'Descripción', NULL, 1, 1, ?, ?, ?)`);
  // Every known nature, unclassified, and values nobody could write through the store. The column only admits the two solvers or none.
  const natures = ['app_defect', 'pricing', 'missing_feature', 'unmet_need', null, 'otra-cosa', '', 'UNMET_NEED'];
  const captives = [0, 1, 2, 7, -1];
  const solvers = [null, 'third_party', 'owner_only'];
  let index = 0;
  for (const nature of natures) for (const captive of captives) for (const solver of solvers) {
    insert.run(`00000000-0000-4000-8000-${String(index).padStart(12, '0')}`, `clave-${index++}`, nature, captive, solver);
  }
  const ranks = db.prepare(`SELECT c.id, c.nature, c.captive, c.solver, ${RESEARCH_PRIORITY_RANK_SQL} AS priority_rank FROM signal_clusters c ORDER BY c.id`).all();
  assert.equal(ranks.length, natures.length * captives.length * solvers.length);
  const NAMES = ['high', 'medium', 'low'];
  const seen = new Set<string>();
  for (const row of ranks) {
    const cluster = store.getCluster(String(row.id))!;
    const expected = researchPriority(cluster.nature, cluster.captive, cluster.solver);
    assert.equal(cluster.solver, row.solver);
    assert.equal(cluster.researchPriority, expected);
    assert.equal(NAMES[Number(row.priority_rank)], expected, `nature=${row.nature} captive=${row.captive} solver=${row.solver}`);
    // Whatever only its owner can fix is low; an undecided solver counts exactly like a third party.
    if (cluster.solver === 'owner_only') assert.equal(expected, 'low');
    else assert.equal(expected, researchPriority(cluster.nature, cluster.captive));
    seen.add(`${cluster.nature}:${cluster.captive}:${cluster.solver}:${expected}`);
  }
  // The eight real combinations and the unclassified one, for each solver, each with the agreed priority.
  const previous = ['app_defect:false:low', 'app_defect:true:medium', 'missing_feature:false:medium', 'missing_feature:true:high',
    'null:false:medium', 'null:true:medium', 'pricing:false:low', 'pricing:true:medium', 'unmet_need:false:high', 'unmet_need:true:high'];
  const withSolver = (solver: string, priority?: string) => previous.map(entry => {
    const [nature, captive, level] = entry.split(':');
    return `${nature}:${captive}:${solver}:${priority ?? level}`;
  });
  assert.deepEqual([...seen].sort(), [...withSolver('null'), ...withSolver('third_party'), ...withSolver('owner_only', 'low')].sort());
});

test('la vista general y la lista paginada ordenan por orígenes independientes antes de prioridad y fecha', () => {
  const { store, tick } = withNiche();
  const signals = seedSignals(store, 20);
  let next = 0;
  const make = (key: string, origins: number, nature: [string, boolean] | null) => {
    tick(10);
    const cluster = store.upsertCluster({ nicheId: 'turnos', semanticKey: key, title: `Título ${key}`, problem: `Problema ${key}` }).cluster;
    if (origins) store.assignSignals(cluster.id, signals.slice(next, next += origins).map(entry => entry.id));
    if (nature) store.setClusterNature(cluster.id, { nature: nature[0] as any, captive: nature[1], source: 'model' });
    return cluster;
  };
  // Created in an order that no single criterion would produce.
  make('baja-con-muchos-origenes', 5, ['app_defect', false]);
  make('media-antigua', 2, ['missing_feature', false]);
  make('alta-con-un-origen', 1, ['unmet_need', false]);
  make('baja-precio', 1, ['pricing', false]);
  make('media-sin-clasificar', 3, null);
  make('alta-con-tres-origenes', 3, ['missing_feature', true]);
  make('media-reciente', 2, ['app_defect', true]);
  make('alta-reciente-con-un-origen', 1, ['unmet_need', true]);
  make('media-sin-citas', 0, ['pricing', true]);
  const clusters = store.overview().clusters;
  assert.deepEqual(clusters.map(cluster => [cluster.semanticKey, cluster.researchPriority, cluster.independentOrigins]), [
    ['baja-con-muchos-origenes', 'low', 5],
    ['alta-con-tres-origenes', 'high', 3],
    ['media-sin-clasificar', 'medium', 3],
    ['media-reciente', 'medium', 2],
    ['media-antigua', 'medium', 2],
    ['alta-reciente-con-un-origen', 'high', 1],
    ['alta-con-un-origen', 'high', 1],
    ['baja-precio', 'low', 1],
    ['media-sin-citas', 'medium', 0],
  ]);
  const page = { filter: 'all' as const, limit: 3, niche: '', query: '', cards: new Map<string, boolean>() };
  const paged = [0, 3, 6].flatMap(offset => store.overview({ page: { ...page, offset } }).clusters.map(cluster => cluster.id));
  assert.deepEqual(paged, clusters.map(cluster => cluster.id));
  // Changing the verdict updates the priority while keeping the observed origins.
  const [low] = clusters;
  store.setClusterNature(low.id, { nature: 'unmet_need', captive: false, source: 'owner' });
  const [corrected] = store.overview().clusters;
  assert.deepEqual([corrected.id, corrected.researchPriority, corrected.independentOrigins], [low.id, 'high', 5]);
});

test('el recorte llega después de ordenar y aplica la prioridad cuando todos tienen los mismos orígenes', () => {
  const { db, store } = withNiche();
  const insert = db.prepare(`INSERT INTO signal_clusters (id, niche_id, semantic_key, title, problem, opportunity_id, created_at, updated_at, nature, captive)
    VALUES (?, 'turnos', ?, ?, 'Descripción', NULL, 1, ?, ?, 0)`);
  // The low-priority ones are the most recently updated: ordering by date alone would keep them and drop the needs.
  const natures = ['unmet_need', 'missing_feature', null, 'app_defect', 'pricing'];
  for (let index = 0; index < 1010; index++) {
    insert.run(`00000000-0000-4000-8000-${String(index).padStart(12, '0')}`, `clave-${index}`, `Problema ${index}`, 10_000 + (index % 5) * 1_000 + index, natures[index % 5]);
  }
  const overview = store.overview();
  assert.equal(overview.clusters.length, 1000);
  assert.deepEqual(overview.clusterTotals, { all: 1010, needs: 606, defects: 404, ownerOnly: 0, solverPending: 0, ready: 0, covered: 0, inactive: 0 });
  const shown = new Set(overview.clusters.map(cluster => cluster.id));
  const left = store.listClusters().filter(cluster => !shown.has(cluster.id));
  assert.deepEqual([left.length, left.every(cluster => cluster.researchPriority === 'low')], [10, true]);
  // Every high and medium problem is in the list, high first.
  const priorities = overview.clusters.map(cluster => cluster.researchPriority);
  assert.deepEqual([priorities.filter(value => value === 'high').length, priorities.filter(value => value === 'medium').length, priorities.filter(value => value === 'low').length], [202, 404, 394]);
  assert.deepEqual(priorities, [...priorities].sort((a, b) => ['high', 'medium', 'low'].indexOf(a) - ['high', 'medium', 'low'].indexOf(b)));
  // Within the low ones the oldest updates are the ones cut.
  const cut = Math.max(...left.map(cluster => cluster.updatedAt));
  assert.ok(overview.clusters.filter(cluster => cluster.researchPriority === 'low').every(cluster => cluster.updatedAt > cut));
});

// ---- Third version of the rules: who can solve it (2026-11-15, section 6) ----

// The clusters table as the second version of the rules left it: every nature column and no `solver`.
const V2_CLUSTERS = `${LEGACY_CLUSTERS}
  ALTER TABLE signal_clusters ADD COLUMN nature TEXT;
  ALTER TABLE signal_clusters ADD COLUMN captive INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE signal_clusters ADD COLUMN nature_source TEXT;
  ALTER TABLE signal_clusters ADD COLUMN nature_reason TEXT NOT NULL DEFAULT '';
  ALTER TABLE signal_clusters ADD COLUMN nature_attempts INTEGER NOT NULL DEFAULT 0;
`;
const V2_COLUMNS = [...LEGACY_COLUMNS, 'nature', 'captive', 'nature_source', 'nature_reason', 'nature_attempts'];

test('una base clasificada con las reglas v2 gana la columna «solver» sin perder nada: todo queda sin decidir y con la prioridad que tenía', () => {
  const directory = mkdtempSync(join(tmpdir(), 'ideas-migracion-v3-'));
  try {
    const path = join(directory, 'world.sqlite');
    let db = new DatabaseSync(path);
    db.exec(V2_CLUSTERS);
    legacyRows(db, 271);
    // 271 problems like the real database: most classified by the model, a few by the owner, a few by nobody, some out of attempts.
    const natures = ['app_defect', 'pricing', 'missing_feature', 'unmet_need'];
    const classify = db.prepare('UPDATE signal_clusters SET nature = ?, captive = ?, nature_source = ?, nature_reason = ?, nature_attempts = ? WHERE semantic_key = ?');
    for (let index = 0; index < 271; index++) {
      if (index % 20 === 19) classify.run(null, 0, null, '', index % 40 === 39 ? 2 : 0, `clave-${index}`);
      else classify.run(natures[index % 4], index % 3 === 0 ? 1 : 0, index % 25 === 0 ? 'owner' : 'model', index % 25 === 0 ? '' : `Motivo ${index}.`, 0, `clave-${index}`);
    }
    const before = db.prepare(`SELECT ${V2_COLUMNS.join(', ')} FROM signal_clusters ORDER BY id`).all().map(row => ({ ...row }));
    assert.deepEqual(natureColumns(db).map(column => column.name), V2_COLUMNS);
    const modelClassified = before.filter(row => row.nature !== null && row.nature_source === 'model').length;
    assert.deepEqual([before.filter(row => row.nature === null).length, before.filter(row => row.nature_source === 'owner').length, modelClassified], [13, 11, 247]);
    db.close();

    let priorities: unknown[] = [];
    for (let opening = 1; opening <= 2; opening++) {
      db = new DatabaseSync(path);
      const store = new SignalStore(db, { now: () => 9_000 });
      assert.deepEqual(natureColumns(db).map(column => column.name), [...V2_COLUMNS, 'automatic_nature', 'classification_hash', 'solver'], `apertura ${opening}`);
      assert.deepEqual(natureColumns(db).at(-1), { name: 'solver', type: 'TEXT', notnull: 0, dflt_value: null });
      // Every column of every row is exactly as the second version left it; the second opening only differs in the row written below.
      const stored = db.prepare(`SELECT ${V2_COLUMNS.join(', ')} FROM signal_clusters ORDER BY id`).all().map(row => ({ ...row }));
      const rewritten = (row: Record<string, unknown>) => opening === 2 && row.semantic_key === 'clave-8';
      assert.deepEqual(stored.filter(row => !rewritten(row)), before.filter(row => !rewritten(row)));
      assert.equal(stored.length, before.length);
      const clusters = store.listClusters();
      assert.equal(clusters.length, 271);
      const eighth = clusters.find(cluster => cluster.semanticKey === 'clave-8')!;
      if (opening === 1) {
        // Nobody has decided who can solve anything yet, so every priority is the one the second version gave.
        assert.ok(clusters.every(cluster => cluster.solver === null));
        assert.ok(clusters.every(cluster => cluster.researchPriority === researchPriority(cluster.nature, cluster.captive)));
        priorities = clusters.map(cluster => [cluster.id, cluster.researchPriority]);
        // All the model classified wait for a reclassification; the owner's and the unclassified ones do not count.
        assert.equal(store.solverPendingCount(), modelClassified);
        assert.equal(store.solverPendingCount('turnos'), modelClassified);
        assert.equal(store.solverPendingCount('otro'), 0);
        assert.deepEqual(store.overview().clusterTotals.solverPending, modelClassified);
        assert.equal(store.reclassifiableClusters('turnos').length, 271 - 11);
        assert.equal(store.stalledClassificationCount(), 6);
        // A solver written after the migration survives the next opening.
        assert.deepEqual([eighth.nature, eighth.natureSource], ['app_defect', 'model']);
        assert.equal(store.setClusterNature(eighth.id, { nature: 'unmet_need', captive: true, solver: 'owner_only', reason: 'No hay citas.', source: 'model' }).applied, true);
      } else {
        assert.deepEqual([eighth.nature, eighth.captive, eighth.solver, eighth.researchPriority], ['unmet_need', true, 'owner_only', 'low']);
        assert.equal(store.solverPendingCount(), modelClassified - 1);
        assert.deepEqual(clusters.filter(cluster => cluster.id !== eighth.id).map(cluster => [cluster.id, cluster.researchPriority]),
          priorities.filter(entry => (entry as string[])[0] !== eighth.id));
      }
      // The column only admits the two solvers or none, whoever writes.
      assert.throws(() => db.exec("UPDATE signal_clusters SET solver = 'nadie' WHERE semantic_key = 'clave-1'"), /CHECK constraint failed/);
      db.close();
    }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('quién puede resolverlo se guarda validado con la clasificación: omitirlo lo conserva y null lo deja sin decidir', () => {
  const { store } = withNiche();
  const cluster = store.upsertCluster({ nicheId: 'turnos', semanticKey: 'k', title: 'Título', problem: 'Problema' }).cluster;
  assert.deepEqual([cluster.solver, cluster.requestCount, cluster.workaroundCount], [null, 0, 0]);
  const read = () => { const now = store.getCluster(cluster.id)!; return [now.nature, now.captive, now.solver, now.natureSource, now.researchPriority]; };
  store.setClusterNature(cluster.id, { nature: 'unmet_need', captive: true, solver: 'owner_only', reason: 'No hay citas.', source: 'model' });
  assert.deepEqual(read(), ['unmet_need', true, 'owner_only', 'model', 'low']);
  // A verdict that does not say who can solve it keeps what was stored.
  store.setClusterNature(cluster.id, { nature: 'missing_feature', captive: true, reason: 'Falta una función.', source: 'model' });
  assert.deepEqual(read(), ['missing_feature', true, 'owner_only', 'model', 'low']);
  store.setClusterNature(cluster.id, { nature: 'missing_feature', captive: true, solver: undefined, source: 'model' });
  assert.deepEqual(read(), ['missing_feature', true, 'owner_only', 'model', 'low']);
  store.setClusterNature(cluster.id, { nature: 'missing_feature', captive: true, solver: 'third_party', source: 'model' });
  assert.deepEqual(read(), ['missing_feature', true, 'third_party', 'model', 'high']);
  // Null is an answer: back to undecided, which counts like a third party.
  store.setClusterNature(cluster.id, { nature: 'missing_feature', captive: true, solver: null, source: 'owner' });
  assert.deepEqual(read(), ['missing_feature', true, null, 'owner', 'high']);

  const before = read();
  for (const solver of ['owner', 'OWNER_ONLY', '', 'nadie', 1, true, {}, []]) {
    assert.throws(() => store.setClusterNature(cluster.id, { nature: 'pricing', captive: false, solver: solver as any, source: 'owner' }), SignalInputError);
    assert.throws(() => store.setClusterNature(cluster.id, { nature: 'pricing', captive: false, solver: solver as any, source: 'model' }), SignalInputError);
  }
  assert.deepEqual(read(), before);
  assert.deepEqual(JSON.parse(JSON.stringify(store.getCluster(cluster.id))), store.getCluster(cluster.id));
});

test('el modelo no pisa quién puede resolverlo cuando lo ha dicho el dueño, ni al clasificar ni al reclasificar', () => {
  const { store } = withNiche();
  const cluster = store.upsertCluster({ nicheId: 'turnos', semanticKey: 'k', title: 'Título', problem: 'Problema' }).cluster;
  store.setClusterNature(cluster.id, { nature: 'unmet_need', captive: true, solver: 'owner_only', reason: 'No hay citas.', source: 'model' });
  // The owner disagrees: a third party can help with this one.
  const owned = store.setClusterNature(cluster.id, { nature: 'unmet_need', captive: true, solver: 'third_party', source: 'owner' });
  assert.deepEqual([owned.applied, owned.cluster.solver, owned.cluster.natureSource, owned.cluster.researchPriority], [true, 'third_party', 'owner', 'high']);
  for (const verdict of [
    { nature: 'unmet_need', captive: true, solver: 'owner_only' },
    { nature: 'app_defect', captive: false, solver: 'owner_only' },
    { nature: 'app_defect', captive: false },
    { nature: 'unmet_need', captive: true, solver: null },
  ] as const) {
    const refused = store.setClusterNature(cluster.id, { ...verdict, reason: 'El modelo insiste.', source: 'model' });
    assert.equal(refused.applied, false);
    assert.deepEqual([refused.cluster.nature, refused.cluster.captive, refused.cluster.solver, refused.cluster.natureSource, refused.cluster.natureReason, refused.cluster.researchPriority],
      ['unmet_need', true, 'third_party', 'owner', '', 'high']);
  }
  // Neither kind of run offers it to the model, and it is not waiting for the new rules.
  assert.deepEqual([store.unclassifiedClusters('turnos', 10), store.reclassifiableClusters('turnos')], [[], []]);
  assert.equal(store.solverPendingCount(), 0);

  // The owner correcting only nature and captive, as the panel did before the solver existed, keeps the stored solver...
  const kept = store.setClusterNature(cluster.id, { nature: 'missing_feature', captive: false, source: 'owner' });
  assert.deepEqual([kept.cluster.nature, kept.cluster.solver, kept.cluster.researchPriority], ['missing_feature', 'third_party', 'medium']);
  // ...and may take the opposite view at any time: their own word is the only one that moves it.
  const changed = store.setClusterNature(cluster.id, { nature: 'missing_feature', captive: false, solver: 'owner_only', source: 'owner' });
  assert.deepEqual([changed.applied, changed.cluster.solver, changed.cluster.researchPriority], [true, 'owner_only', 'low']);

  // The model's own solver becomes the owner's when the owner confirms the classification without touching it.
  const other = store.upsertCluster({ nicheId: 'turnos', semanticKey: 'otro', title: 'Título', problem: 'Problema' }).cluster;
  store.setClusterNature(other.id, { nature: 'pricing', captive: false, solver: 'owner_only', source: 'model' });
  store.setClusterNature(other.id, { nature: 'pricing', captive: false, source: 'owner' });
  assert.equal(store.setClusterNature(other.id, { nature: 'pricing', captive: false, solver: 'third_party', source: 'model' }).applied, false);
  assert.deepEqual([store.getCluster(other.id)!.solver, store.getCluster(other.id)!.natureSource], ['owner_only', 'owner']);
});

test('cambiar quién puede resolverlo marca la ficha para sincronizar; repetir el mismo valor no', () => {
  const { store } = withNiche();
  const cluster = store.upsertCluster({ nicheId: 'turnos', semanticKey: 'k', title: 'Título', problem: 'Problema' }).cluster;
  store.setClusterNature(cluster.id, { nature: 'unmet_need', captive: true, source: 'model' });
  store.linkOpportunity(cluster.id, 'opp-1');
  assert.equal(store.cardSyncPending(cluster.id), false);
  // Same nature and captive, a solver for the first time: the card must learn that its priority fell.
  store.setClusterNature(cluster.id, { nature: 'unmet_need', captive: true, solver: 'owner_only', source: 'model' });
  assert.equal(store.cardSyncPending(cluster.id), true);
  store.markCardSynced(cluster.id);
  store.setClusterNature(cluster.id, { nature: 'unmet_need', captive: true, solver: 'owner_only', reason: 'Otra frase.', source: 'model' });
  store.setClusterNature(cluster.id, { nature: 'unmet_need', captive: true, source: 'model' });
  store.setClusterNature(cluster.id, { nature: 'unmet_need', captive: true, source: 'owner' });
  assert.equal(store.cardSyncPending(cluster.id), false);
  store.setClusterNature(cluster.id, { nature: 'unmet_need', captive: true, solver: 'third_party', source: 'owner' });
  assert.equal(store.cardSyncPending(cluster.id), true);
  store.markCardSynced(cluster.id);
  store.setClusterNature(cluster.id, { nature: 'unmet_need', captive: true, solver: null, source: 'owner' });
  assert.equal(store.cardSyncPending(cluster.id), true);
  store.markCardSynced(cluster.id);
  // A refused model verdict changes nothing, so it leaves no mark either.
  store.setClusterNature(cluster.id, { nature: 'unmet_need', captive: true, solver: 'owner_only', source: 'model' });
  assert.equal(store.cardSyncPending(cluster.id), false);
});

test('una reclasificación revisa primero lo que aún no dice quién puede resolverlo, y los recuentos lo cuentan', () => {
  const { store, tick } = withNiche();
  const signals = seedSignals(store, 9);
  const make = (key: string) => { tick(); return store.upsertCluster({ nicheId: 'turnos', semanticKey: key, title: `Título ${key}`, problem: `Problema ${key}` }).cluster; };
  const [done, doneBig, pending, pendingBig, plain, owner, ownerOnly] = ['hecho', 'hecho-con-origenes', 'pendiente', 'pendiente-con-origenes', 'sin-clasificar', 'dueno', 'del-dueno-del-servicio'].map(make);
  store.assignSignals(doneBig.id, signals.slice(0, 4).map(entry => entry.id));
  store.assignSignals(pendingBig.id, signals.slice(4, 7).map(entry => entry.id));
  store.assignSignals(ownerOnly.id, signals.slice(7, 9).map(entry => entry.id));
  store.setClusterNature(done.id, { nature: 'missing_feature', captive: false, solver: 'third_party', source: 'model' });
  store.setClusterNature(doneBig.id, { nature: 'unmet_need', captive: false, solver: 'third_party', source: 'model' });
  store.setClusterNature(ownerOnly.id, { nature: 'unmet_need', captive: true, solver: 'owner_only', source: 'model' });
  store.setClusterNature(pending.id, { nature: 'app_defect', captive: false, source: 'model' });
  store.setClusterNature(pendingBig.id, { nature: 'unmet_need', captive: true, source: 'model' });
  store.setClusterNature(owner.id, { nature: 'unmet_need', captive: true, source: 'owner' });
  // Without a solver first (the unclassified one included), each group by independent origins; the owner's never.
  assert.deepEqual(store.reclassifiableClusters('turnos').map(cluster => cluster.semanticKey),
    ['pendiente-con-origenes', 'pendiente', 'sin-clasificar', 'hecho-con-origenes', 'del-dueno-del-servicio', 'hecho']);
  // Pending are the model's verdicts from before the solver: not the unclassified one, not the owner's.
  assert.equal(store.solverPendingCount(), 2);
  const overview = store.overview();
  // `ownerOnly` is part of `defects`: only its owner can fix it, so it is low whatever its nature.
  assert.deepEqual(overview.clusterTotals, { all: 7, needs: 5, defects: 2, ownerOnly: 1, solverPending: 2, ready: 2, covered: 0, inactive: 0 });
  assert.deepEqual(overview.clusters.filter(cluster => cluster.researchPriority === 'low').map(cluster => [cluster.semanticKey, cluster.nature, cluster.solver]).sort(),
    [['del-dueno-del-servicio', 'unmet_need', 'owner_only'], ['pendiente', 'app_defect', null]]);
  assert.deepEqual([store.funnelTotals().problems, store.funnelTotals().problemsOwnerOnly], [7, 1]);
  // The owner saying so counts the same.
  store.setClusterNature(owner.id, { nature: 'unmet_need', captive: true, solver: 'owner_only', source: 'owner' });
  assert.deepEqual(store.overview().clusterTotals, { all: 7, needs: 4, defects: 3, ownerOnly: 2, solverPending: 2, ready: 2, covered: 0, inactive: 0 });
  assert.equal(store.funnelTotals().problemsOwnerOnly, 2);
  store.setClusterNature(pending.id, { nature: 'app_defect', captive: false, solver: 'owner_only', source: 'model' });
  store.setClusterNature(pendingBig.id, { nature: 'unmet_need', captive: true, solver: 'third_party', source: 'model' });
  assert.deepEqual(store.overview().clusterTotals, { all: 7, needs: 4, defects: 3, ownerOnly: 3, solverPending: 0, ready: 2, covered: 0, inactive: 0 });
});

test('las peticiones y los apaños desempatan entre problemas con los mismos orígenes y prioridad', () => {
  const { store, tick } = withNiche();
  const raws = store.insertRawItems(Array.from({ length: 30 }, (_, index) => item({
    source: 'hacker_news', externalId: `200${index}`, url: `https://news.ycombinator.com/item?id=200${index}`, rating: undefined,
    originKey: `hn:${String(index).padStart(4, '0')}`, publishedAt: 1_000 + index,
  }))).inserted;
  const reviews = store.insertRawItems(Array.from({ length: 4 }, (_, index) => item({
    externalId: `300:${index}`, originKey: `app_store:${String(index).padStart(4, '0')}`, publishedAt: 2_000 + index,
  }))).inserted;
  let next = 0;
  let nextReview = 0;
  const make = (key: string, kinds: string, verdict: [string, boolean, string | null] | null) => {
    tick(10);
    const cluster = store.upsertCluster({ nicheId: 'turnos', semanticKey: key, title: `Título ${key}`, problem: `Problema ${key}` }).cluster;
    // One letter per signal: c complaint, r request, w workaround, R a request made in an App Store review. Each has its own origin.
    const drafts = [...kinds].map(letter => signal(letter === 'R' ? reviews[nextReview++].id : raws[next++].id,
      { kind: letter === 'r' || letter === 'R' ? 'request' : letter === 'w' ? 'workaround' : 'complaint' }));
    if (drafts.length) store.assignSignals(cluster.id, store.insertSignals(drafts).map(entry => entry.id));
    if (verdict) store.setClusterNature(cluster.id, { nature: verdict[0] as any, captive: verdict[1], solver: verdict[2] as any, source: 'model' });
    return cluster;
  };
  make('alta-solo-quejas-5', 'ccccc', ['unmet_need', false, 'third_party']);
  make('alta-una-peticion', 'rc', ['unmet_need', false, null]);
  make('alta-peticion-y-apano', 'rw', ['missing_feature', true, 'third_party']);
  make('alta-dos-apanos-3', 'wwc', ['unmet_need', false, 'third_party']);
  make('media-sin-demanda-3', 'ccc', null);
  make('media-con-apano', 'w', ['missing_feature', false, 'third_party']);
  make('baja-con-tres-peticiones', 'rrr', ['unmet_need', true, 'owner_only']);
  make('baja-fallo', 'cc', ['app_defect', false, 'owner_only']);
  make('alta-sin-senales', '', ['unmet_need', false, 'third_party']);
  make('alta-resenas-que-piden', 'RRRc', ['unmet_need', false, 'third_party']);
  const view = store.overview().clusters.map(cluster => [cluster.semanticKey, cluster.researchPriority, cluster.requestCount, cluster.workaroundCount, cluster.independentOrigins]);
  assert.deepEqual(view, [
    ['alta-solo-quejas-5', 'high', 0, 0, 5],
    // Reviews that request a feature still count as origins without being requests for a tool.
    ['alta-resenas-que-piden', 'high', 0, 0, 4],
    ['alta-dos-apanos-3', 'high', 0, 2, 3],
    ['media-sin-demanda-3', 'medium', 0, 0, 3],
    ['baja-con-tres-peticiones', 'low', 3, 0, 3],
    ['alta-peticion-y-apano', 'high', 1, 1, 2],
    ['alta-una-peticion', 'high', 1, 0, 2],
    ['baja-fallo', 'low', 0, 0, 2],
    ['media-con-apano', 'medium', 0, 1, 1],
    ['alta-sin-senales', 'high', 0, 0, 0],
  ]);
  // The counts are derived on every read, by every reader, and never stored.
  const listed = Object.fromEntries(store.listClusters().map(cluster => [cluster.semanticKey, [cluster.requestCount, cluster.workaroundCount, cluster.signalCount]]));
  assert.deepEqual([listed['alta-peticion-y-apano'], listed['baja-con-tres-peticiones'], listed['alta-sin-senales']], [[1, 1, 2], [3, 0, 3], [0, 0, 0]]);
  assert.ok(store.reclassifiableClusters('turnos').every(cluster => Number.isInteger(cluster.requestCount) && Number.isInteger(cluster.workaroundCount)));
  // The signals shown with each problem keep their own order; counting them is independent of the 8 that travel.
  const shown = store.overview().clusters.find(cluster => cluster.semanticKey === 'baja-con-tres-peticiones')!;
  assert.deepEqual(shown.signals.map(entry => entry.kind), ['request', 'request', 'request']);
  // The signals of the reviews keep their kind: only the count of the proof of demand leaves them out.
  const asked = store.overview().clusters.find(cluster => cluster.semanticKey === 'alta-resenas-que-piden')!;
  assert.deepEqual([asked.signals.filter(entry => entry.kind === 'request').length, asked.requestCount, asked.signalCount], [3, 0, 4]);
});

// ---- Reddit source and discovery niches (2026-11-15) --------------------------

// The exact definitions the real database was created with, before Reddit was a source: the CHECK on `source`
// knows four values, and niches have no Reddit queries.
const LEGACY_SOURCE_SCHEMA = `
  CREATE TABLE IF NOT EXISTS signal_niches (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    language TEXT NOT NULL CHECK (language IN ('es', 'en')),
    country TEXT NOT NULL,
    app_store_terms TEXT NOT NULL,
    app_store_ids TEXT NOT NULL,
    hn_queries TEXT NOT NULL,
    web_queries TEXT NOT NULL,
    enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS signal_raw_items (
    id TEXT PRIMARY KEY,
    source TEXT NOT NULL CHECK (source IN ('app_store', 'hacker_news', 'web_scout', 'manual')),
    external_id TEXT NOT NULL,
    niche_id TEXT NOT NULL,
    url TEXT NOT NULL,
    origin_key TEXT NOT NULL,
    title TEXT NOT NULL,
    text TEXT NOT NULL,
    rating INTEGER CHECK (rating IS NULL OR rating BETWEEN 1 AND 5),
    published_at INTEGER,
    fetched_at INTEGER NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('new', 'extracted', 'irrelevant', 'error')),
    UNIQUE (source, external_id)
  );
  CREATE INDEX IF NOT EXISTS signal_raw_items_niche_status ON signal_raw_items (niche_id, status, fetched_at);
  CREATE INDEX IF NOT EXISTS signal_raw_items_status ON signal_raw_items (status);
  CREATE TABLE IF NOT EXISTS signal_signals (
    id TEXT PRIMARY KEY,
    item_id TEXT NOT NULL UNIQUE,
    niche_id TEXT NOT NULL,
    source TEXT NOT NULL CHECK (source IN ('app_store', 'hacker_news', 'web_scout', 'manual')),
    url TEXT NOT NULL,
    origin_key TEXT NOT NULL,
    published_at INTEGER,
    kind TEXT NOT NULL CHECK (kind IN ('complaint', 'request', 'workaround')),
    problem TEXT NOT NULL,
    who TEXT NOT NULL,
    current_tool TEXT NOT NULL,
    failure_mode TEXT NOT NULL,
    workaround TEXT NOT NULL,
    frequency TEXT NOT NULL CHECK (frequency IN ('daily', 'weekly', 'monthly', 'occasional', 'unknown')),
    intensity INTEGER NOT NULL CHECK (intensity BETWEEN 1 AND 5),
    quote TEXT NOT NULL,
    verification TEXT NOT NULL CHECK (verification IN ('verbatim', 'cited')),
    cluster_id TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS signal_signals_niche_cluster ON signal_signals (niche_id, cluster_id);
  CREATE INDEX IF NOT EXISTS signal_signals_cluster ON signal_signals (cluster_id, intensity);
`;
const SOURCE_INDEXES = ['signal_raw_items_niche_status', 'signal_raw_items_status', 'signal_signals_cluster', 'signal_signals_niche_cluster'];

/** Fills a legacy database: 2 niches, 300 raw items of the four old sources and 120 signals, with gaps in the rowids. */
function legacySourceRows(db: DatabaseSync) {
  const niche = db.prepare('INSERT INTO signal_niches VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  niche.run('turnos', 'Turnos', 'Cuadrantes', 'es', 'es', '["turnos trabajo"]', '["100001"]', '[]', '["quejas de turnos"]', 1, 10, 20);
  niche.run('indie', 'Indie', '', 'en', 'us', '[]', '[]', '["is there a tool"]', '[]', 0, 11, 21);
  const sources = ['app_store', 'hacker_news', 'web_scout', 'manual'];
  const statuses = ['new', 'extracted', 'irrelevant', 'error'];
  const item = db.prepare('INSERT INTO signal_raw_items VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  // Ids go against insertion order, so the primary-key order is not the rowid order.
  for (let index = 0; index < 300; index++) {
    const source = sources[index % 4];
    item.run(`item-${String(999 - index).padStart(4, '0')}`, source, `ext-${index}`, index % 5 === 0 ? 'indie' : 'turnos',
      source === 'manual' ? '' : `https://example.test/p/${index}`, `${source === 'hacker_news' ? 'hn' : source === 'web_scout' ? 'web' : source}:${index % 40}`,
      index % 7 === 0 ? '' : `Título ${index}`, `Texto de la queja número ${index}, con «comillas», saltos\ny un emoji 🙂.`,
      source === 'app_store' ? 1 + (index % 3) : null, index % 3 === 0 ? null : 1_000 + index, 2_000 + index, statuses[index % 4 === 1 ? 1 : index % 4]);
  }
  const signal = db.prepare('INSERT INTO signal_signals VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  const kinds = ['complaint', 'request', 'workaround'];
  for (let index = 0; index < 120; index++) {
    const source = sources[index % 4];
    signal.run(`signal-${String(500 - index).padStart(4, '0')}`, `item-${String(999 - index).padStart(4, '0')}`, index % 5 === 0 ? 'indie' : 'turnos', source,
      source === 'manual' ? '' : `https://example.test/p/${index}`, `origen:${index % 40}`, index % 3 === 0 ? null : 1_000 + index, kinds[index % 3],
      `Problema ${index}`, 'quien escribe', index % 2 ? 'Excel' : '', '', index % 3 === 2 ? 'lo apunta en una libreta' : '', 'unknown', 1 + (index % 5),
      `queja número ${index}, con «comillas»`, source === 'web_scout' ? 'cited' : 'verbatim', index % 6 === 0 ? null : `cluster-${index % 9}`, 3_000 + index);
  }
  // Deleted rows leave gaps: the copy must keep each rowid, not renumber.
  db.exec("DELETE FROM signal_raw_items WHERE external_id IN ('ext-150', 'ext-151', 'ext-299'); DELETE FROM signal_signals WHERE id = 'signal-0440'");
}

const allRows = (db: DatabaseSync, table: string) => db.prepare(`SELECT rowid AS row_number, * FROM ${table} ORDER BY rowid`).all().map(row => ({ ...row }));
const tableSql = (db: DatabaseSync, table: string) => String(db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get(table)!.sql);
const signalTables = (db: DatabaseSync) => db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'signal_%' ORDER BY name").all().map(row => row.name);

test('una base anterior a Reddit se reconstruye para admitir la fuente sin perder ni reordenar una fila, y abrirla otra vez no cambia nada', () => {
  const directory = mkdtempSync(join(tmpdir(), 'ideas-migracion-reddit-'));
  try {
    const path = join(directory, 'world.sqlite');
    let db = new DatabaseSync(path);
    db.exec(LEGACY_SOURCE_SCHEMA);
    legacySourceRows(db);
    const before = { items: allRows(db, 'signal_raw_items'), signals: allRows(db, 'signal_signals'), niches: allRows(db, 'signal_niches') };
    assert.deepEqual([before.items.length, before.signals.length, before.niches.length], [297, 119, 2]);
    assert.throws(() => db.prepare("INSERT INTO signal_raw_items VALUES ('x', 'reddit', 'e', 'turnos', 'https://example.test/', 'reddit:a', '', 'texto', NULL, NULL, 1, 'new')").run(), /CHECK/);
    db.close();

    let definitions: string[] = [];
    for (let opening = 1; opening <= 2; opening++) {
      db = new DatabaseSync(path);
      const store = new SignalStore(db, { now: () => 9_000 });
      assert.equal(db.isTransaction, false);
      // Both tables now admit Reddit, with every other constraint and index as before.
      for (const table of ['signal_raw_items', 'signal_signals']) {
        assert.match(tableSql(db, table), /source TEXT NOT NULL CHECK \(source IN \('app_store', 'hacker_news', 'web_scout', 'reddit', 'stack_exchange', 'github_issues', 'discourse', 'manual'\)\)/, `apertura ${opening}`);
      }
      assert.deepEqual(signalTables(db), ['signal_card_sync', 'signal_classifications', 'signal_cluster_merges', 'signal_cluster_skips', 'signal_clusters', 'signal_item_observations', 'signal_niches', 'signal_raw_items', 'signal_runs', 'signal_settings', 'signal_signals']);
      const indexes = db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'signal_raw_items_%' OR name LIKE 'signal_signals_%' ORDER BY name").all().map(row => row.name);
      assert.deepEqual(indexes, SOURCE_INDEXES);
      if (opening === 1) definitions = ['signal_raw_items', 'signal_signals', 'signal_niches'].map(table => tableSql(db, table));
      else assert.deepEqual(['signal_raw_items', 'signal_signals', 'signal_niches'].map(table => tableSql(db, table)), definitions);

      // Every row is where it was, value by value, rowid included.
      const stored = { items: allRows(db, 'signal_raw_items'), signals: allRows(db, 'signal_signals') };
      assert.deepEqual(stored.items.slice(0, 297), before.items);
      assert.deepEqual(stored.signals.slice(0, 119), before.signals);
      // Niches are not rebuilt. New query lists start empty.
      assert.deepEqual(allRows(db, 'signal_niches'), before.niches.map(row => ({ ...row, reddit_queries: '[]', stack_queries: '[]', github_repos: '[]', discourse_feeds: '[]' })));
      assert.deepEqual(store.listNiches().map(niche => [niche.id, niche.appStoreTerms, niche.hnQueries, niche.webQueries, niche.redditQueries, niche.enabled]), [
        ['turnos', ['turnos trabajo'], [], ['quejas de turnos'], [], true], ['indie', [], ['is there a tool'], [], [], false],
      ]);
      // The constraints that are not about Reddit still hold.
      assert.throws(() => db.prepare("INSERT INTO signal_raw_items VALUES ('x', 'mastodon', 'e', 'turnos', 'https://example.test/', 'web:a', '', 'texto', NULL, NULL, 1, 'new')").run(), /CHECK/);
      assert.throws(() => db.prepare("INSERT INTO signal_raw_items VALUES ('x', 'app_store', 'ext-0', 'turnos', 'https://example.test/', 'app_store:a', '', 'texto', NULL, NULL, 1, 'new')").run(), /UNIQUE/);
      assert.throws(() => db.prepare("INSERT INTO signal_raw_items VALUES ('x', 'app_store', 'nuevo', 'turnos', 'https://example.test/', 'app_store:a', '', 'texto', 9, NULL, 1, 'new')").run(), /CHECK/);
      assert.throws(() => db.prepare("UPDATE signal_signals SET item_id = 'item-0999' WHERE id = 'signal-0499'").run(), /UNIQUE/);
      // The Reddit post of the first opening was analysed there, so the pending ones are the old ones both times.
      assert.equal(store.pendingCount(), before.items.filter(row => row.status === 'new').length);

      if (opening === 1) {
        // What the migration is for: a Reddit post is stored and becomes a signal.
        const { inserted, invalid } = store.insertRawItems([item({ source: 'reddit', externalId: 'abc123', url: 'https://www.reddit.com/r/spain/comments/abc123/turnos/',
          originKey: 'reddit:ffff', rating: undefined, text: '¿Alguna app para cuadrar turnos? Lo llevo en un Excel porque ninguna me sirve.' })]);
        assert.deepEqual([inserted.length, invalid, inserted[0].source], [1, 0, 'reddit']);
        const [stored] = store.insertSignals([signal(inserted[0].id, { kind: 'request', quote: 'Lo llevo en un Excel porque ninguna me sirve' })]);
        assert.deepEqual([stored.source, stored.originKey, stored.kind, stored.verification], ['reddit', 'reddit:ffff', 'request', 'verbatim']);
        // New rows continue after the highest old rowid.
        assert.ok(Number(allRows(db, 'signal_raw_items').at(-1)!.row_number) > Number(before.items.at(-1)!.row_number));
      } else {
        assert.equal(stored.items.length, 298);
        assert.equal(stored.signals.length, 120);
        assert.deepEqual([stored.items.at(-1)!.source, stored.signals.at(-1)!.source], ['reddit', 'reddit']);
      }
      db.close();
    }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('si una tabla no tiene las columnas esperadas, la reconstrucción no empieza y no se toca nada', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(LEGACY_SOURCE_SCHEMA);
  legacySourceRows(db);
  // Someone added a column by hand: copying the known ones would lose it.
  db.exec("ALTER TABLE signal_signals ADD COLUMN extra TEXT; UPDATE signal_signals SET extra = 'dato que no se debe perder'");
  const before = { items: allRows(db, 'signal_raw_items'), signals: allRows(db, 'signal_signals'), sql: [tableSql(db, 'signal_raw_items'), tableSql(db, 'signal_signals')] };
  assert.throws(() => new SignalStore(db), /No se pudo actualizar la tabla signal_signals: sus columnas no son las esperadas\. No se ha cambiado nada\./);
  assert.equal(db.isTransaction, false);
  // One transaction covers both tables: the first one, already copied, is back as it was.
  assert.deepEqual([tableSql(db, 'signal_raw_items'), tableSql(db, 'signal_signals')], before.sql);
  assert.deepEqual(allRows(db, 'signal_raw_items'), before.items);
  assert.deepEqual(allRows(db, 'signal_signals'), before.signals);
  assert.equal(signalTables(db).some(name => String(name).endsWith('_rebuilt')), false);
  assert.equal(db.prepare("SELECT COUNT(*) AS total FROM sqlite_master WHERE type = 'index' AND name LIKE 'signal_raw_items_%'").get()!.total, 2);
});

test('una base nueva nace admitiendo Reddit y no reconstruye nada', () => {
  const { db, store } = withNiche();
  assert.match(tableSql(db, 'signal_raw_items'), /'reddit'/);
  assert.match(tableSql(db, 'signal_signals'), /'reddit'/);
  const { inserted } = store.insertRawItems([
    item({ source: 'reddit', externalId: 'r1', url: 'https://www.reddit.com/r/spain/comments/r1/x/', originKey: 'reddit:aaaa', rating: undefined }),
    item({ source: 'reddit', externalId: 'r1', url: 'https://www.reddit.com/r/spain/comments/r1/x/', originKey: 'reddit:aaaa', rating: undefined }),
    item({ source: 'reddit', externalId: 'r2', url: 'https://www.reddit.com/r/spain/comments/r2/x/', originKey: 'reddit:Nombre Real', rating: undefined }),
    item({ source: 'reddit', externalId: 'r3', url: '', originKey: 'reddit:bbbb', rating: undefined }),
  ]);
  // Same post twice is one item; an origin that is not a hash-like token, or a missing URL, is refused.
  assert.deepEqual(inserted.map(entry => entry.externalId), ['r1']);
  const sql = [tableSql(db, 'signal_raw_items'), tableSql(db, 'signal_signals')];
  new SignalStore(db);
  assert.deepEqual([tableSql(db, 'signal_raw_items'), tableSql(db, 'signal_signals')], sql);
  assert.equal(store.pendingCount('turnos'), 1);
});

test('las publicaciones de Reddit se analizan con las citas de foros y de la web, antes que las reseñas', () => {
  const { store } = withNiche();
  store.insertRawItems([
    item({ externalId: 'r1', fetchedAt: 100 }),
    item({ source: 'reddit', externalId: 'd1', url: 'https://www.reddit.com/r/spain/comments/d1/x/', originKey: 'reddit:aaaa', rating: undefined, fetchedAt: 600 }),
    item({ source: 'web_scout', externalId: 'w1', url: 'https://example.org/hilo', originKey: 'web:example.org/hilo', fetchedAt: 300 }),
    item({ source: 'hacker_news', externalId: 'h1', url: 'https://news.ycombinator.com/item?id=1', originKey: 'hn:bbbb', fetchedAt: 400 }),
    item({ source: 'manual', externalId: 'm1', originKey: 'manual:cccc', fetchedAt: 700 }),
    item({ source: 'reddit', externalId: 'd2', url: 'https://www.reddit.com/r/spain/comments/d2/x/', originKey: 'reddit:cccc', rating: undefined, fetchedAt: 200 }),
  ]);
  assert.deepEqual(store.pendingItems('turnos').map(entry => entry.externalId), ['m1', 'd2', 'w1', 'h1', 'd1', 'r1']);
});

test('un nicho guarda hasta 8 consultas de Reddit, con su sintaxis de búsqueda, y al editar conserva las que no se envían', () => {
  const { store } = open();
  const created = store.saveNiche({ name: 'Peticiones', language: 'es', country: 'es',
    redditQueries: ['subreddit:spain "alguna app para"', '  "ojalá existiera una app"  ', 'SUBREDDIT:SPAIN "ALGUNA APP PARA"', 'title:excel OR selftext:"hoja de cálculo"'] });
  assert.deepEqual(created.redditQueries, ['subreddit:spain "alguna app para"', '"ojalá existiera una app"', 'title:excel OR selftext:"hoja de cálculo"']);
  // Missing on edit keeps them; the other lists do not touch them; an empty list clears them.
  assert.deepEqual(store.saveNiche({ id: created.id, hnQueries: ['is there an app'], enabled: false }).redditQueries, created.redditQueries);
  assert.deepEqual(store.saveNiche({ id: created.id, redditQueries: ['"no encuentro ninguna app"'] }).redditQueries, ['"no encuentro ninguna app"']);
  assert.deepEqual(store.getNiche(created.id)!.hnQueries, ['is there an app']);
  assert.deepEqual(store.saveNiche({ id: created.id, redditQueries: [] }).redditQueries, []);
  assert.deepEqual(store.saveNiche({ name: 'Sin Reddit', language: 'es', country: 'es' }).redditQueries, []);
  const eight = Array.from({ length: 8 }, (_, index) => `consulta ${index}`);
  assert.deepEqual(store.saveNiche({ id: created.id, redditQueries: eight }).redditQueries, eight);

  const invalid: unknown[] = [
    [...eight, 'una más'], 'subreddit:spain', [7], [null], [['anidada']], ['x'], ['a'.repeat(121)], ['con salto\nde línea'], ['con control \u0007'], { 0: 'objeto' },
  ];
  for (const redditQueries of invalid) {
    assert.throws(() => store.saveNiche({ id: created.id, redditQueries: redditQueries as any }), (error: unknown) =>
      error instanceof SignalInputError && /^Consultas de Reddit: /.test(error.message), JSON.stringify(redditQueries));
  }
  assert.throws(() => store.saveNiche({ id: created.id, redditQueries: [...eight, 'una más'] }), /Consultas de Reddit: admite como máximo 8 elementos\./);
  assert.deepEqual(store.getNiche(created.id)!.redditQueries, eight);
});

test('los nichos por defecto buscan problemas que un tercero puede resolver: sin trámites públicos, con Reddit y con tres nichos de descubrimiento', () => {
  assert.deepEqual(DEFAULT_NICHES.map(niche => niche.id), [
    'turnos-pequeno-negocio', 'autonomos-facturacion', 'piso-compartido', 'repartidores-plataforma', 'cuidadores-familiares', 'indie-dev-tools',
    'peticiones-app-sin-respuesta', 'unanswered-tool-requests', 'hojas-de-calculo-apano',
  ]);
  const { store } = open();
  store.seedDefaultNiches();
  const niches = store.listNiches();
  const byId = new Map(niches.map(niche => [niche.id, niche]));
  // The seeded niche is the default one, field by field: nothing is dropped or reshaped by validation.
  for (const seed of DEFAULT_NICHES) {
    const { createdAt, updatedAt, ...stored } = byId.get(seed.id)!;
    assert.deepEqual(stored, { ...seed, githubRepos: [], discourseFeeds: [] });
  }
  // What the owner types is what runs: every list fits what a niche can store.
  for (const niche of niches) {
    for (const list of [niche.appStoreTerms, niche.hnQueries, niche.webQueries, niche.redditQueries, niche.stackQueries]) assert.ok(list.length <= 8, niche.id);
    assert.ok(niche.redditQueries.length >= 3, niche.id);
    // The free source where people ask for a tool: every niche has queries for it, each one valid as stored.
    assert.ok(niche.stackQueries.length >= 3, niche.id);
    for (const query of niche.stackQueries) assert.ok(parseStackQuery(query), `${niche.id}: ${query}`);
    assert.ok(niche.webQueries.length >= 1, niche.id);
  }
  // No niche looks for public paperwork or for complaints about the platform someone works for: only their owner can fix those.
  assert.equal(byId.has('mayores-tramites-digitales'), false);
  const everyQuery = niches.flatMap(niche => [niche.name, ...niche.appStoreTerms, ...niche.hnQueries, ...niche.webQueries, ...niche.redditQueries, ...niche.stackQueries]).join('\n');
  assert.doesNotMatch(everyQuery, /tr[aá]mite|cita previa|certificado digital|dependencia|seguridad social|cl@ve|administraci[oó]n|app de la plataforma|quejas de repartidores/i);

  const carers = byId.get('cuidadores-familiares')!;
  assert.match(carers.description, /medicación, citas médicas y turnos entre hermanos/);
  assert.match(carers.description, /No interesan los trámites/);
  const riders = byId.get('repartidores-plataforma')!;
  assert.ok(riders.webQueries.some(query => /ingresos, kilómetros y gastos/.test(query)));
  assert.match(riders.description, /no las quejas sobre la plataforma/);

  // Discovery niches: no fixed topic, no App Store (a review is a complaint about that app), and the wording people use when nothing exists.
  const discovery = ['peticiones-app-sin-respuesta', 'unanswered-tool-requests', 'hojas-de-calculo-apano'].map(id => byId.get(id)!);
  assert.deepEqual(discovery.map(niche => [niche.name, niche.language, niche.country]), [
    ['Peticiones de app sin respuesta', 'es', 'es'], ['Unanswered tool requests', 'en', 'us'], ['Hojas de cálculo como apaño', 'es', 'es'],
  ]);
  for (const niche of discovery) {
    assert.deepEqual([niche.appStoreTerms, niche.appStoreIds], [[], []], niche.id);
    assert.match(niche.description, /^(Sin tema fijo|No fixed topic)\./);
  }
  const wording = (id: string) => { const niche = byId.get(id)!; return [...niche.webQueries, ...niche.hnQueries, ...niche.redditQueries].join('\n'); };
  for (const phrase of ['alguna app para', 'ojalá existiera una app', 'no encuentro ninguna app']) assert.ok(wording('peticiones-app-sin-respuesta').includes(phrase), phrase);
  for (const phrase of ['is there an app that', 'why is there no', 'I still use a spreadsheet for', "I'd pay for"]) assert.ok(wording('unanswered-tool-requests').includes(phrase), phrase);
  assert.ok(wording('hojas-de-calculo-apano').includes('lo llevo en un Excel porque'));
  assert.ok(byId.get('unanswered-tool-requests')!.hnQueries.length >= 3);
  assert.deepEqual([byId.get('peticiones-app-sin-respuesta')!.hnQueries, byId.get('hojas-de-calculo-apano')!.hnQueries], [[], []]);
});

// ---- Adopting the second list of default niches (2026-11-15) ------------------

// The seven niches the real database was seeded with, as the first list defined them: none has Reddit queries.
const FIRST_LIST: NicheInput[] = [
  { id: 'turnos-pequeno-negocio', name: 'Turnos en pequeño negocio', description: 'Bares, tiendas y pequeños equipos que cuadran turnos, cambios y vacaciones a mano o con apps de calendario.', language: 'es', country: 'es',
    appStoreTerms: ['turnos trabajo', 'cuadrante turnos', 'horario empleados'], webQueries: ['quejas de apps de cuadrante de turnos en hostelería y comercio', 'problemas al organizar turnos y cambios de turno en un negocio pequeño foro'] },
  { id: 'autonomos-facturacion', name: 'Autónomos: facturación e impuestos', description: 'Autónomos en España que facturan, guardan gastos y presentan impuestos trimestrales por su cuenta.', language: 'es', country: 'es',
    appStoreTerms: ['facturas autónomos', 'facturación autónomos', 'gastos autónomo'], webQueries: ['quejas de programas de facturación para autónomos', 'autónomo problemas con la declaración trimestral del IVA foro'] },
  { id: 'piso-compartido', name: 'Piso compartido: gastos y convivencia', description: 'Personas que comparten piso y reparten alquiler, facturas, compras y tareas de casa.', language: 'es', country: 'es',
    appStoreTerms: ['gastos compartidos', 'dividir gastos piso', 'tareas del hogar'], webQueries: ['problemas al repartir gastos en un piso compartido foro', 'quejas de apps para dividir gastos entre compañeros de piso'] },
  { id: 'repartidores-plataforma', name: 'Repartidores y trabajo por plataforma', description: 'Repartidores y conductores que trabajan para plataformas y controlan ingresos, kilómetros, gastos y horas.', language: 'es', country: 'es',
    appStoreTerms: ['repartidor', 'control kilómetros', 'ingresos repartidor'], webQueries: ['quejas de repartidores sobre la app de la plataforma', 'repartidor autónomo problemas para llevar la cuenta de ingresos y gastos foro'] },
  { id: 'cuidadores-familiares', name: 'Cuidadores familiares y dependencia', description: 'Familiares que cuidan de una persona dependiente: medicación, citas, turnos entre hermanos y papeleo de la dependencia.', language: 'es', country: 'es',
    appStoreTerms: ['cuidador familiar', 'recordatorio medicación', 'cuidado de mayores'], webQueries: ['cuidadores familiares problemas para coordinarse entre hermanos foro', 'quejas sobre los trámites de la ley de dependencia'] },
  { id: 'mayores-tramites-digitales', name: 'Mayores y trámites digitales', description: 'Personas mayores, y quienes las ayudan, ante la cita previa, el certificado digital, la banca y la sanidad en línea.', language: 'es', country: 'es',
    appStoreTerms: ['cita previa', 'certificado digital', 'salud cita médica'], webQueries: ['personas mayores problemas con la cita previa por internet', 'quejas sobre el certificado digital y los trámites en línea de la administración'] },
  { id: 'indie-dev-tools', name: 'Missing tools for independent developers', description: 'Solo developers and tiny teams describing a tool they need, pay too much for, or patch together themselves.', language: 'en', country: 'us',
    hnQueries: ['"I wish there was" tool', '"is there a tool" solo developer', '"I ended up writing my own"', '"too expensive" indie alternative'], webQueries: ['indie developers complaining about a tool they pay for and want to replace'] },
];

/** A database as the first version left it: the seven niches seeded at once, with stored problems in two of them. */
function seededWithFirstList() {
  const context = open();
  for (const niche of FIRST_LIST) context.store.saveNiche(niche);
  context.store.setSetting('niches.seeded', '1');
  const { store } = context;
  for (const [nicheId, key] of [['mayores-tramites-digitales', 'cita-previa'], ['cuidadores-familiares', 'ley-dependencia'], ['piso-compartido', 'reparto']] as const) {
    const raws = store.insertRawItems([0, 1].map(index => item({ nicheId, externalId: `${key}:${index}`, originKey: `app_store:${key}${index}` }))).inserted;
    const cluster = store.upsertCluster({ nicheId, semanticKey: key, title: `Título de ${key}`, problem: `Problema de ${key}` }).cluster;
    store.assignSignals(cluster.id, store.insertSignals(raws.map(raw => signal(raw.id))).map(entry => entry.id));
    store.setClusterNature(cluster.id, { nature: 'unmet_need', captive: true, source: 'model' });
  }
  return context;
}

const names = (list: { id: string }[]) => list.map(entry => entry.id);

test('una base sembrada con la primera lista adopta la segunda sin perder un problema: añade los que faltan, reescribe los no editados y deja los editados', () => {
  const { store, db, tick } = seededWithFirstList();
  // Seeding again never brings the new list: that is why adopting it is its own gesture.
  assert.equal(store.seedDefaultNiches(), 0);
  assert.equal(store.listNiches().length, 7);
  tick(5_000);
  // The owner edited two: one renamed, one only switched off.
  store.saveNiche({ id: 'autonomos-facturacion', name: 'Autónomos (mi versión)' });
  store.saveNiche({ id: 'piso-compartido', enabled: false });
  tick(5_000);
  const rows = () => Object.fromEntries(['signal_clusters', 'signal_signals', 'signal_raw_items', 'signal_card_sync'].map(table => [table, allRows(db, table)]));
  const before = rows();
  const edited = [store.getNiche('autonomos-facturacion'), store.getNiche('piso-compartido'), store.getNiche('mayores-tramites-digitales')];

  // Said before anything changes, and saying it changes nothing.
  const plan = store.defaultNichesPlan();
  assert.deepEqual(names(plan.add), ['peticiones-app-sin-respuesta', 'unanswered-tool-requests', 'hojas-de-calculo-apano']);
  assert.deepEqual(names(plan.update), ['turnos-pequeno-negocio', 'repartidores-plataforma', 'cuidadores-familiares', 'indie-dev-tools']);
  assert.deepEqual(plan.edited, [{ id: 'autonomos-facturacion', name: 'Autónomos (mi versión)' }, { id: 'piso-compartido', name: 'Piso compartido: gastos y convivencia' }]);
  assert.deepEqual(plan.retire, [{ id: 'mayores-tramites-digitales', name: 'Mayores y trámites digitales' }]);
  assert.equal(store.listNiches().length, 7);

  const applied = store.applyDefaultNiches();
  assert.deepEqual(applied, { added: names(plan.add), updated: names(plan.update), retired: [], kept: ['autonomos-facturacion', 'piso-compartido'] });
  assert.equal(store.listNiches().length, 10);
  // Every default the owner had not touched is now the second definition, Reddit queries and new focus included.
  for (const seed of DEFAULT_NICHES.filter(entry => !applied.kept.includes(entry.id))) {
    const { createdAt, updatedAt, ...stored } = store.getNiche(seed.id)!;
    assert.deepEqual(stored, { ...seed, githubRepos: [], discourseFeeds: [] }, seed.id);
    // Still «never edited»: a later list can rewrite it again, and the owner's first edit ends that.
    assert.equal(createdAt, updatedAt, seed.id);
  }
  assert.equal(store.getNiche('cuidadores-familiares')!.name, 'Cuidadores familiares: coordinación y medicación');
  assert.ok(store.getNiche('repartidores-plataforma')!.redditQueries.length > 0);
  // What the owner edited is exactly as it was, and so is the niche the list dropped: retiring it was not asked.
  assert.deepEqual([store.getNiche('autonomos-facturacion'), store.getNiche('piso-compartido'), store.getNiche('mayores-tramites-digitales')], edited);
  // The new niche context changes only its fingerprint, leaving every original field intact.
  const after = rows();
  const changed = after.signal_clusters.filter((row, i) => row.classification_hash !== before.signal_clusters[i].classification_hash);
  assert.deepEqual(changed.map(row => row.niche_id), ['cuidadores-familiares']);
  assert.deepEqual(after, { ...before, signal_clusters: before.signal_clusters.map((row, i) =>
    ({ ...row, classification_hash: after.signal_clusters[i].classification_hash })) });
  assert.deepEqual(store.listClusters().map(cluster => cluster.nicheId).sort(), ['cuidadores-familiares', 'mayores-tramites-digitales', 'piso-compartido']);

  // The offer is made once: the database is on the list now, and repeating it does nothing, with or without the option.
  const nothing = { add: [], update: [], edited: [], retire: [] };
  const snapshot = allRows(db, 'signal_niches');
  assert.deepEqual(store.defaultNichesPlan(), nothing);
  for (const options of [undefined, {}, { retire: true }]) assert.deepEqual(store.applyDefaultNiches(options), { added: [], updated: [], retired: [], kept: [] });
  assert.deepEqual(allRows(db, 'signal_niches'), snapshot);
  // What the owner does afterwards is the owner's choice, not a list waiting to be applied: a deleted default is not offered back.
  tick(1_000);
  assert.equal(store.deleteNiche('unanswered-tool-requests'), true);
  store.saveNiche({ id: 'indie-dev-tools', hnQueries: ['"my own query"'] });
  assert.deepEqual(store.defaultNichesPlan(), nothing);
  assert.deepEqual(store.applyDefaultNiches({ retire: true }).added, []);
  assert.equal(store.getNiche('unanswered-tool-requests'), null);
  // Opening the database again keeps it that way.
  assert.equal(new SignalStore(db).seedDefaultNiches(), 0);
  assert.deepEqual(new SignalStore(db).defaultNichesPlan(), nothing);

  // Retiring is its own explicit option, taken with the adoption: the niche is switched off, never deleted, and its problems stay.
  const other = seededWithFirstList();
  const otherRows = () => Object.fromEntries(['signal_clusters', 'signal_signals', 'signal_raw_items'].map(table => [table, allRows(other.db, table)]));
  const kept = otherRows();
  const adopted = other.store.applyDefaultNiches({ retire: true });
  assert.deepEqual([adopted.added.length, adopted.updated.length, adopted.retired, adopted.kept], [3, 6, ['mayores-tramites-digitales'], []]);
  const retired = other.store.getNiche('mayores-tramites-digitales')!;
  assert.deepEqual([retired.enabled, retired.createdAt === retired.updatedAt], [false, true]);
  const retiredRows = otherRows();
  assert.deepEqual(retiredRows.signal_clusters.filter((row, i) =>
    row.classification_hash !== kept.signal_clusters[i].classification_hash).map(row => row.niche_id), ['cuidadores-familiares']);
  assert.deepEqual(retiredRows, { ...kept, signal_clusters: kept.signal_clusters.map((row, i) =>
    ({ ...row, classification_hash: retiredRows.signal_clusters[i].classification_hash })) });
  assert.equal(other.store.listClusters('mayores-tramites-digitales').length, 1);
  assert.deepEqual(other.store.applyDefaultNiches({ retire: true }), { added: [], updated: [], retired: [], kept: [] });
});

test('adoptar la lista nunca apaga un nicho que el dueño tocó, no pasa del tope de nichos y rechaza opciones inválidas', () => {
  const { store, tick } = seededWithFirstList();
  tick(1_000);
  // Switching it off and on again is an edit: the owner decided about this niche.
  store.saveNiche({ id: 'mayores-tramites-digitales', enabled: false });
  store.saveNiche({ id: 'mayores-tramites-digitales', enabled: true });
  assert.deepEqual(store.defaultNichesPlan().retire, []);
  assert.deepEqual(store.applyDefaultNiches({ retire: true }).retired, []);
  assert.equal(store.getNiche('mayores-tramites-digitales')!.enabled, true);
  for (const options of [null, [], 'todo', { retire: 'sí' }, { retire: 1 }]) {
    assert.throws(() => store.applyDefaultNiches(options as any), SignalInputError, JSON.stringify(options));
  }
  // A full table refuses the whole adoption instead of adding some.
  const full = seededWithFirstList();
  for (let index = 0; index < 32; index++) full.store.saveNiche({ name: `Nicho propio ${index}`, language: 'es', country: 'es' });
  const stored = full.store.listNiches();
  assert.throws(() => full.store.applyDefaultNiches(), (error: unknown) => error instanceof SignalInputError && /No se admiten más de 40 nichos/.test(error.message));
  assert.deepEqual(full.store.listNiches(), stored);
  // A database seeded with the current list has nothing to adopt, also after the owner deletes or edits a default.
  const fresh = open();
  fresh.store.seedDefaultNiches();
  const nothing = { add: [], update: [], edited: [], retire: [] };
  assert.deepEqual(fresh.store.defaultNichesPlan(), nothing);
  fresh.tick(1_000);
  fresh.store.deleteNiche('indie-dev-tools');
  fresh.store.saveNiche({ id: 'piso-compartido', name: 'Mi piso' });
  assert.deepEqual(fresh.store.defaultNichesPlan(), nothing);
  assert.deepEqual(fresh.store.applyDefaultNiches({ retire: true }), { added: [], updated: [], retired: [], kept: [] });
  assert.equal(fresh.store.getNiche('indie-dev-tools'), null);
  // One seeded by a version that did not record its list is recognised at the next start, while it still matches.
  const unmarked = open();
  unmarked.store.seedDefaultNiches();
  unmarked.db.exec("DELETE FROM signal_settings WHERE key = 'niches.defaults'");
  assert.equal(new SignalStore(unmarked.db).seedDefaultNiches(), 0);
  assert.equal(unmarked.store.getSetting('niches.defaults'), '3');
  // The database of the first list is not: its offer stands until the owner takes it.
  const first = seededWithFirstList();
  assert.equal(new SignalStore(first.db).seedDefaultNiches(), 0);
  assert.equal(first.store.getSetting('niches.defaults'), null);
  assert.equal(first.store.defaultNichesPlan().add.length, 3);
});

test('reclassifiableClusters con «onlyPending» deja fuera lo que ya tiene naturaleza y quién puede resolverlo, y nunca devuelve lo del dueño', () => {
  const { store } = withNiche();
  const make = (key: string, verdict: { nature: any; solver?: any; source: 'model' | 'owner' } | null) => {
    const cluster = store.upsertCluster({ nicheId: 'turnos', semanticKey: key, title: `Título ${key}`, problem: `Problema ${key}` }).cluster;
    if (verdict) store.setClusterNature(cluster.id, { nature: verdict.nature, captive: false, solver: verdict.solver, source: verdict.source });
    return cluster.id;
  };
  make('decidido', { nature: 'unmet_need', solver: 'third_party', source: 'model' });
  make('solo-su-dueno', { nature: 'app_defect', solver: 'owner_only', source: 'model' });
  make('sin-solver', { nature: 'unmet_need', source: 'model' });
  make('sin-clasificar', null);
  make('del-dueno-sin-solver', { nature: 'unmet_need', source: 'owner' });
  const keys = (options?: { onlyPending?: boolean }) => store.reclassifiableClusters('turnos', options).map(cluster => cluster.semanticKey).sort();
  assert.deepEqual(keys(), ['decidido', 'sin-clasificar', 'sin-solver', 'solo-su-dueno']);
  assert.deepEqual(keys({ onlyPending: false }), keys());
  assert.deepEqual(keys({ onlyPending: true }), ['sin-clasificar', 'sin-solver']);
});

// ---- Stack Exchange source (2026-11-15) ---------------------------------------

// The database as it is today: both tables already admit Reddit and niches already have their Reddit queries.
const CURRENT_SOURCE_SCHEMA = LEGACY_SOURCE_SCHEMA.replaceAll("'web_scout', 'manual'", "'web_scout', 'reddit', 'manual'");

/** The rows of the legacy fixture plus what a database with Reddit holds: its queries, its posts and their signals. */
function currentSourceRows(db: DatabaseSync) {
  legacySourceRows(db);
  // The column arrived the way the store adds it: appended to the table that already had its rows.
  db.exec(`ALTER TABLE signal_niches ADD COLUMN reddit_queries TEXT NOT NULL DEFAULT '[]';
    UPDATE signal_niches SET reddit_queries = '["subreddit:smallbusiness employee schedule"]' WHERE id = 'turnos'`);
  const item = db.prepare('INSERT INTO signal_raw_items VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  const signal = db.prepare('INSERT INTO signal_signals VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  for (let index = 0; index < 40; index++) {
    item.run(`reddit-item-${index}`, 'reddit', `post${index}`, 'turnos', `https://www.reddit.com/r/smallbusiness/comments/post${index}/x/`, `reddit:${index % 9}`,
      `r/smallbusiness: Pregunta ${index}`, `Is there an app that lets staff swap shifts? Número ${index}.`, null, 5_000 + index, 6_000 + index, index % 2 ? 'extracted' : 'new');
    if (index % 2) signal.run(`reddit-signal-${index}`, `reddit-item-${index}`, 'turnos', 'reddit', `https://www.reddit.com/r/smallbusiness/comments/post${index}/x/`, `reddit:${index % 9}`,
      5_000 + index, 'request', `Problema de Reddit ${index}`, 'quien escribe', '', '', '', 'unknown', 3, `Is there an app that lets staff swap shifts? Número ${index}.`, 'verbatim', null, 7_000 + index);
  }
}

test('la base actual, con Reddit y sin Stack Exchange, se reconstruye para admitir la fuente con los mismos recuentos y las mismas filas, y abrirla otra vez no cambia nada', () => {
  const directory = mkdtempSync(join(tmpdir(), 'ideas-migracion-stack-'));
  try {
    const path = join(directory, 'world.sqlite');
    let db = new DatabaseSync(path);
    db.exec(CURRENT_SOURCE_SCHEMA);
    currentSourceRows(db);
    const counts = (database: DatabaseSync) => Object.fromEntries(['signal_raw_items', 'signal_signals', 'signal_niches'].map(table =>
      [table, Number(database.prepare(`SELECT COUNT(*) AS total FROM ${table}`).get()!.total)]));
    const bySource = (database: DatabaseSync, table: string) => database.prepare(`SELECT source, COUNT(*) AS total FROM ${table} GROUP BY source ORDER BY source`).all().map(row => [row.source, Number(row.total)]);
    const before = { items: allRows(db, 'signal_raw_items'), signals: allRows(db, 'signal_signals'), niches: allRows(db, 'signal_niches'), counts: counts(db),
      itemsBySource: bySource(db, 'signal_raw_items'), signalsBySource: bySource(db, 'signal_signals') };
    assert.deepEqual(before.counts, { signal_raw_items: 337, signal_signals: 139, signal_niches: 2 });
    assert.deepEqual(before.itemsBySource.map(([source]) => source), ['app_store', 'hacker_news', 'manual', 'reddit', 'web_scout']);
    // Today's tables refuse the new source.
    assert.throws(() => db.prepare("INSERT INTO signal_raw_items VALUES ('x', 'stack_exchange', 'e', 'turnos', 'https://example.test/', 'stack:a', '', 'texto', NULL, NULL, 1, 'new')").run(), /CHECK/);
    db.close();

    let definitions: string[] = [];
    for (let opening = 1; opening <= 3; opening++) {
      db = new DatabaseSync(path);
      const store = new SignalStore(db, { now: () => 9_000 });
      assert.equal(db.isTransaction, false);
      for (const table of ['signal_raw_items', 'signal_signals']) {
        assert.match(tableSql(db, table), /source TEXT NOT NULL CHECK \(source IN \('app_store', 'hacker_news', 'web_scout', 'reddit', 'stack_exchange', 'github_issues', 'discourse', 'manual'\)\)/, `apertura ${opening}`);
      }
      assert.deepEqual(signalTables(db), ['signal_card_sync', 'signal_classifications', 'signal_cluster_merges', 'signal_cluster_skips', 'signal_clusters', 'signal_item_observations', 'signal_niches', 'signal_raw_items', 'signal_runs', 'signal_settings', 'signal_signals']);
      const indexes = db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'signal_raw_items_%' OR name LIKE 'signal_signals_%' ORDER BY name").all().map(row => row.name);
      assert.deepEqual(indexes, SOURCE_INDEXES);
      // The second and third openings find nothing to do: the definitions are the ones the first one left.
      if (opening === 1) definitions = ['signal_raw_items', 'signal_signals', 'signal_niches'].map(table => tableSql(db, table));
      else assert.deepEqual(['signal_raw_items', 'signal_signals', 'signal_niches'].map(table => tableSql(db, table)), definitions);

      // Every row is where it was, value by value, rowid included; the counts per source are the same.
      const stored = { items: allRows(db, 'signal_raw_items'), signals: allRows(db, 'signal_signals') };
      assert.deepEqual(stored.items.slice(0, 337), before.items);
      assert.deepEqual(stored.signals.slice(0, 139), before.signals);
      const extra = opening === 1 ? 0 : 1;
      assert.deepEqual(counts(db), { signal_raw_items: 337 + extra, signal_signals: 139 + extra, signal_niches: 2 });
      assert.deepEqual(bySource(db, 'signal_raw_items').filter(([source]) => source !== 'stack_exchange'), before.itemsBySource);
      assert.deepEqual(bySource(db, 'signal_signals').filter(([source]) => source !== 'stack_exchange'), before.signalsBySource);
      // Niches keep their Reddit queries. New query lists start empty.
      assert.deepEqual(allRows(db, 'signal_niches'), before.niches.map(row => ({ ...row, stack_queries: '[]', github_repos: '[]', discourse_feeds: '[]' })));
      assert.deepEqual(store.listNiches().map(niche => [niche.id, niche.redditQueries, niche.stackQueries]), [
        ['turnos', ['subreddit:smallbusiness employee schedule'], []], ['indie', [], []],
      ]);
      // The constraints that are not about the new source still hold.
      assert.throws(() => db.prepare("INSERT INTO signal_raw_items VALUES ('x', 'mastodon', 'e', 'turnos', 'https://example.test/', 'web:a', '', 'texto', NULL, NULL, 1, 'new')").run(), /CHECK/);
      assert.throws(() => db.prepare("INSERT INTO signal_raw_items VALUES ('x', 'reddit', 'post0', 'turnos', 'https://example.test/', 'reddit:a', '', 'texto', NULL, NULL, 1, 'new')").run(), /UNIQUE/);
      assert.throws(() => db.prepare("UPDATE signal_signals SET item_id = 'reddit-item-1' WHERE id = 'reddit-signal-3'").run(), /UNIQUE/);
      assert.equal(store.pendingCount(), before.items.filter(row => row.status === 'new').length);

      if (opening === 1) {
        // What the migration is for: a question is stored and becomes a signal.
        const { inserted, invalid } = store.insertRawItems([item({ source: 'stack_exchange', externalId: 'softwarerecs.stackexchange.com:92001',
          url: 'https://softwarerecs.stackexchange.com/questions/92001/tool-to-swap-shifts', originKey: 'stack:ffff', rating: undefined,
          text: 'Tool to swap shifts\nI am looking for a tool where the staff of a small bar can swap shifts on their own.' })]);
        assert.deepEqual([inserted.length, invalid, inserted[0].source], [1, 0, 'stack_exchange']);
        const [stored] = store.insertSignals([signal(inserted[0].id, { kind: 'request', quote: 'I am looking for a tool where the staff of a small bar can swap shifts' })]);
        assert.deepEqual([stored.source, stored.originKey, stored.kind, stored.verification], ['stack_exchange', 'stack:ffff', 'request', 'verbatim']);
        assert.ok(Number(allRows(db, 'signal_raw_items').at(-1)!.row_number) > Number(before.items.at(-1)!.row_number));
        // A niche can now hold its queries.
        assert.deepEqual(store.saveNiche({ id: 'indie', stackQueries: ['self-hosted alternative'] }).stackQueries, ['self-hosted alternative']);
        db.exec("UPDATE signal_niches SET stack_queries = '[]', updated_at = 21 WHERE id = 'indie'");
      } else {
        assert.deepEqual([stored.items.at(-1)!.source, stored.signals.at(-1)!.source], ['stack_exchange', 'stack_exchange']);
      }
      db.close();
    }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('una base anterior a Reddit llega de una vez al esquema actual, con las dos fuentes nuevas y sin perder una fila', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(LEGACY_SOURCE_SCHEMA);
  legacySourceRows(db);
  const before = { items: allRows(db, 'signal_raw_items'), signals: allRows(db, 'signal_signals') };
  const store = new SignalStore(db);
  assert.deepEqual([allRows(db, 'signal_raw_items'), allRows(db, 'signal_signals')], [before.items, before.signals]);
  for (const table of ['signal_raw_items', 'signal_signals']) assert.match(tableSql(db, table), /'reddit', 'stack_exchange', 'github_issues', 'discourse', 'manual'/);
  assert.deepEqual(store.listNiches().map(niche => [niche.redditQueries, niche.stackQueries]), [[[], []], [[], []]]);
  assert.equal(signalTables(db).some(name => String(name).endsWith('_rebuilt')), false);
});

test('una base nueva nace admitiendo Stack Exchange, y sus preguntas se analizan con las citas de foros, antes que las reseñas', () => {
  const { db, store } = withNiche();
  assert.match(tableSql(db, 'signal_raw_items'), /'stack_exchange'/);
  assert.match(tableSql(db, 'signal_signals'), /'stack_exchange'/);
  const question = (id: string, overrides: Partial<RawItemDraft> = {}) => item({ source: 'stack_exchange', externalId: `softwarerecs.stackexchange.com:${id}`,
    url: `https://softwarerecs.stackexchange.com/questions/${id}/x`, originKey: 'stack:aaaa', rating: undefined, ...overrides });
  const { inserted, duplicates, invalid } = store.insertRawItems([
    question('1', { fetchedAt: 600 }), question('1', { fetchedAt: 600 }),
    // An origin that is not a hash-like token, or a missing address, is refused.
    question('2', { originKey: 'stack:Nombre Real' }), question('3', { url: '' }), question('4', { originKey: 'stackexchange:aaaa' }),
    item({ externalId: 'r1', fetchedAt: 100 }),
    item({ source: 'hacker_news', externalId: 'h1', url: 'https://news.ycombinator.com/item?id=1', originKey: 'hn:bbbb', fetchedAt: 400 }),
    item({ source: 'manual', externalId: 'm1', originKey: 'manual:cccc', fetchedAt: 700 }),
    question('5', { originKey: 'stack:cccc', fetchedAt: 200 }),
  ]);
  assert.deepEqual([inserted.length, duplicates, invalid], [5, 1, 3]);
  // Pasted text first, then questions and forum posts by age, and reviews last.
  assert.deepEqual(store.pendingItems('turnos').map(entry => entry.externalId), ['m1', 'softwarerecs.stackexchange.com:5', 'h1', 'softwarerecs.stackexchange.com:1', 'r1']);
  const sql = [tableSql(db, 'signal_raw_items'), tableSql(db, 'signal_signals')];
  new SignalStore(db);
  assert.deepEqual([tableSql(db, 'signal_raw_items'), tableSql(db, 'signal_signals')], sql);
  // A request found there counts as proof of demand, unlike one made in a review of an app.
  const cluster = store.upsertCluster({ nicheId: 'turnos', semanticKey: 'cambios', title: 'Cambiar turnos', problem: 'No pueden cambiar turnos' }).cluster;
  const asked = store.insertSignals([signal(inserted.find(entry => entry.externalId.endsWith(':1'))!.id, { kind: 'request' }), signal(inserted.find(entry => entry.externalId === 'r1')!.id, { kind: 'request' })]);
  store.assignSignals(cluster.id, asked.map(entry => entry.id));
  assert.deepEqual([store.getCluster(cluster.id)!.requestCount, store.getCluster(cluster.id)!.signalCount], [1, 2]);
});

test('un nicho guarda hasta 8 consultas de Stack Exchange, con el sitio delante si lo llevan, y rechaza un sitio que no sea un nombre válido', () => {
  const { store } = open();
  const created = store.saveNiche({ name: 'Peticiones', language: 'en', country: 'us',
    stackQueries: ['shift scheduling small business', '  webapps: split expenses  ', 'SHIFT SCHEDULING SMALL BUSINESS', 'es.stackoverflow: herramienta turnos', 'looking for an offline tool'] });
  assert.deepEqual(created.stackQueries, ['shift scheduling small business', 'webapps: split expenses', 'es.stackoverflow: herramienta turnos', 'looking for an offline tool']);
  // Missing on edit keeps them; the other lists do not touch them; an empty list clears them.
  assert.deepEqual(store.saveNiche({ id: created.id, redditQueries: ['"is there an app"'], enabled: false }).stackQueries, created.stackQueries);
  assert.deepEqual(store.saveNiche({ id: created.id, stackQueries: ['android: is there an app'] }).stackQueries, ['android: is there an app']);
  assert.deepEqual(store.getNiche(created.id)!.redditQueries, ['"is there an app"']);
  assert.deepEqual(store.saveNiche({ id: created.id, stackQueries: [] }).stackQueries, []);
  assert.deepEqual(store.saveNiche({ name: 'Sin Stack Exchange', language: 'es', country: 'es' }).stackQueries, []);
  const eight = Array.from({ length: 8 }, (_, index) => `query number ${index}`);
  assert.deepEqual(store.saveNiche({ id: created.id, stackQueries: eight }).stackQueries, eight);

  const invalid: unknown[] = [
    [...eight, 'one more'], 'webapps: rota', [7], [null], [['nested']], ['x'], ['a'.repeat(121)], ['with a line\nbreak'], ['with control \u0007'], { 0: 'object' },
    // The site is letters, digits, dots and hyphens: nothing that could add a parameter or a path to the address.
    ['webapps&key=x: rota'], ['a/b: rota'], ['site?x=1: rota'], ['../etc: rota'], ['web_apps: rota'], ['-webapps: rota'], ['webapps:'], ['webapps: x'], ['"quoted: phrase" rota'],
    // A colon is only the mark of the site: a misspelt site with spaces is not saved as words to search, and an address is not a query.
    ['Web Apps!: split expenses'], ['looking for a tool: offline'], ['Bad Site!: abc'], ['http://x.com: abc'],
  ];
  for (const stackQueries of invalid) {
    assert.throws(() => store.saveNiche({ id: created.id, stackQueries: stackQueries as any }), (error: unknown) =>
      error instanceof SignalInputError && /^Consultas de Stack Exchange: /.test(error.message), JSON.stringify(stackQueries));
  }
  assert.throws(() => store.saveNiche({ id: created.id, stackQueries: [...eight, 'one more'] }), /Consultas de Stack Exchange: admite como máximo 8 elementos\./);
  assert.throws(() => store.saveNiche({ id: created.id, stackQueries: ['webapps&key=x: rota'] }),
    /^SignalInputError: Consultas de Stack Exchange: «webapps&key=x: rota» no nombra un sitio válido o no tiene qué buscar\. El sitio es una sola palabra, sin espacios, y va delante con dos puntos: «webapps: split expenses»\.$/);
  // A rejected list changes nothing.
  assert.deepEqual(store.getNiche(created.id)!.stackQueries, eight);
});

test('una base que ya estaba en la lista anterior de nichos recibe la oferta de la nueva, que solo añade las consultas de Stack Exchange a los que nadie editó', () => {
  // The database as the second list left it: the nine niches, none with Stack Exchange queries, and the retired one switched off.
  const { store, db, tick } = open();
  for (const seed of DEFAULT_NICHES) store.saveNiche({ ...seed, stackQueries: [] });
  store.saveNiche({ id: 'mayores-tramites-digitales', name: 'Mayores y trámites digitales', language: 'es', country: 'es', enabled: false });
  store.setSetting('niches.seeded', '1');
  store.setSetting('niches.defaults', '2');
  const raws = store.insertRawItems([0, 1].map(index => item({ nicheId: 'piso-compartido', externalId: `piso:${index}`, originKey: `app_store:piso${index}` }))).inserted;
  const cluster = store.upsertCluster({ nicheId: 'piso-compartido', semanticKey: 'reparto', title: 'Reparto', problem: 'Reparto de gastos' }).cluster;
  store.assignSignals(cluster.id, store.insertSignals(raws.map(raw => signal(raw.id))).map(entry => entry.id));
  tick(5_000);
  store.saveNiche({ id: 'autonomos-facturacion', enabled: false });
  tick(5_000);
  const rows = () => Object.fromEntries(['signal_clusters', 'signal_signals', 'signal_raw_items'].map(table => [table, allRows(db, table)]));
  const before = rows();
  const edited = store.getNiche('autonomos-facturacion');

  const plan = store.defaultNichesPlan();
  assert.deepEqual([plan.add, plan.retire], [[], []]);
  assert.deepEqual(names(plan.update), DEFAULT_NICHES.map(seed => seed.id).filter(id => id !== 'autonomos-facturacion'));
  assert.deepEqual(names(plan.edited), ['autonomos-facturacion']);
  const applied = store.applyDefaultNiches({ retire: true });
  assert.deepEqual([applied.added, applied.updated.length, applied.retired, applied.kept], [[], 8, [], ['autonomos-facturacion']]);
  for (const seed of DEFAULT_NICHES.filter(entry => entry.id !== 'autonomos-facturacion')) {
    const { createdAt, updatedAt, ...stored } = store.getNiche(seed.id)!;
    assert.deepEqual(stored, { ...seed, githubRepos: [], discourseFeeds: [] }, seed.id);
    assert.equal(createdAt, updatedAt, seed.id);
  }
  // What the owner edited is exactly as it was, and no problem, signal or item changed.
  assert.deepEqual(store.getNiche('autonomos-facturacion'), edited);
  assert.deepEqual(rows(), before);
  assert.equal(store.getNiche('mayores-tramites-digitales')!.enabled, false);
  // Offered once.
  assert.equal(store.getSetting('niches.defaults'), '3');
  assert.deepEqual(store.defaultNichesPlan(), { add: [], update: [], edited: [], retire: [] });
});

// ---- Signals grouping left out ----------------------------------------------

test('una señal que la agrupación dejó fuera sigue sin agrupar pero deja de ofrecerse, hasta que se libera o encuentra su problema', () => {
  const { db, store, tick } = withNiche();
  store.saveNiche({ id: 'otro', name: 'Otro', language: 'es', country: 'es' });
  const texts = ['uno', 'dos', 'tres', 'cuatro'].map(word => `Queja número ${word}. Se me borran los turnos cada vez que actualizo la aplicación.`);
  const items = store.insertRawItems([
    ...texts.map((text, index) => item({ externalId: `100:${index}`, originKey: `app_store:${index}`, text })),
    item({ externalId: '200:1', nicheId: 'otro', originKey: 'app_store:z', text: texts[0] }),
  ]).inserted;
  // Strongest first: the two the model will leave out are the ones that would always lead the batch.
  const stored = store.insertSignals(items.map((entry, index) => signal(entry.id, { intensity: ([5, 5, 2, 1, 3] as const)[index] })));
  const [first, second, third, fourth, foreign] = stored.map(entry => entry.id);
  const offered = (nicheId = 'turnos', limit = 2) => store.listSignals({ nicheId, unexamined: true, limit }).map(entry => entry.id);
  assert.deepEqual(offered().sort(), [first, second].sort());

  tick();
  // Unknown ids, repeats and a signal that already has a problem are not marked.
  const { cluster } = store.upsertCluster({ nicheId: 'turnos', semanticKey: 'turnos-borrados', title: 'Turnos borrados', problem: 'La app borra los turnos' });
  store.assignSignals(cluster.id, [fourth]);
  assert.equal(store.skipSignals([first, second, first, 'no-existe', fourth]), 2);
  assert.equal(store.skipSignals([first]), 0);
  // With the two strongest out of the way, the batch of two reaches the weaker one: nothing hides it any more.
  assert.deepEqual(offered(), [third]);
  // They are still unclustered for every other reader, and counted as such.
  assert.deepEqual(store.listSignals({ nicheId: 'turnos', unclustered: true }).map(entry => entry.id).sort(), [first, second, third].sort());
  assert.equal(store.funnelTotals().signalsUnclustered, 4);
  assert.deepEqual(db.prepare('SELECT signal_id, niche_id, skipped_at FROM signal_cluster_skips ORDER BY signal_id').all().map(row => ({ ...row })),
    [first, second].sort().map(id => ({ signal_id: id, niche_id: 'turnos', skipped_at: 1_001 })));
  // The signals themselves are untouched: the mark lives in its own table.
  assert.deepEqual(store.getSignal(first), stored[0]);

  // A signal that finds its problem stops being one that was left out.
  store.assignSignals(cluster.id, [first]);
  assert.equal(Number(db.prepare('SELECT COUNT(*) AS total FROM signal_cluster_skips').get()!.total), 1);

  // Releasing one niche leaves the others alone; releasing all empties the table.
  store.skipSignals([foreign]);
  assert.deepEqual(offered('otro'), []);
  assert.equal(store.releaseSkippedSignals('turnos'), 1);
  assert.deepEqual([offered().sort(), offered('otro')], [[second, third].sort(), []]);
  assert.equal(store.releaseSkippedSignals(), 1);
  assert.deepEqual(offered('otro'), [foreign]);
  assert.equal(store.releaseSkippedSignals(), 0);

  // Deleting a niche takes its marks with it.
  store.skipSignals([second, foreign]);
  store.deleteNiche('turnos');
  assert.deepEqual(db.prepare('SELECT signal_id FROM signal_cluster_skips').all().map(row => row.signal_id), [foreign]);
  assert.throws(() => store.skipSignals('x' as any), SignalInputError);
});

test('una base con señales guardadas antes de este paso gana la tabla de las dejadas fuera sin tocar una fila', () => {
  const directory = mkdtempSync(join(tmpdir(), 'ideas-migracion-fuera-'));
  try {
    const path = join(directory, 'world.sqlite');
    let db = new DatabaseSync(path);
    let store = new SignalStore(db, { now: () => 1_000 });
    store.saveNiche({ id: 'turnos', name: 'Turnos', language: 'es', country: 'es' });
    const [stored] = store.insertRawItems([item()]).inserted;
    const [kept] = store.insertSignals([signal(stored.id)]);
    // As it was before the step existed.
    db.exec('DROP TABLE signal_cluster_skips');
    const before = db.prepare('SELECT rowid AS row_number, * FROM signal_signals').all().map(row => ({ ...row }));
    db.close();
    for (let opening = 1; opening <= 2; opening++) {
      db = new DatabaseSync(path);
      store = new SignalStore(db, { now: () => 2_000 });
      assert.deepEqual(db.prepare('SELECT rowid AS row_number, * FROM signal_signals').all().map(row => ({ ...row })), before);
      assert.deepEqual(store.listSignals({ unexamined: true }).map(entry => entry.id), opening === 1 ? [kept.id] : []);
      if (opening === 1) assert.equal(store.skipSignals([kept.id]), 1);
      db.close();
    }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('lo que llega a un problema desde un momento se cuenta por la fecha de cada señal, y un origen solo es nuevo si nadie anterior lo tenía', () => {
  const { store, tick } = withNiche();
  const add = (index: number, originKey: string) => {
    const [stored] = store.insertRawItems([item({ externalId: `100:${index}`, originKey })]).inserted;
    return store.insertSignals([signal(stored.id)])[0].id;
  };
  const { cluster } = store.upsertCluster({ nicheId: 'turnos', semanticKey: 'turnos-borrados', title: 'Turnos borrados', problem: 'La app borra los turnos' });
  const { cluster: other } = store.upsertCluster({ nicheId: 'turnos', semanticKey: 'otro', title: 'Otro problema', problem: 'Otra cosa distinta' });
  store.assignSignals(cluster.id, [add(1, 'app_store:a'), add(2, 'app_store:b')]);
  store.assignSignals(other.id, [add(3, 'app_store:c')]);
  const asked = tick(10);
  assert.deepEqual(store.arrivedSince(cluster.id, asked), { signals: 0, origins: 0 });
  // Stored in the very millisecond of the question: not after it.
  store.assignSignals(cluster.id, [add(4, 'app_store:d')]);
  assert.deepEqual(store.arrivedSince(cluster.id, asked), { signals: 0, origins: 0 });
  tick(10);
  // One from someone already heard, two from the same new person: three signals, one new origin.
  store.assignSignals(cluster.id, [add(5, 'app_store:a'), add(6, 'app_store:z'), add(7, 'app_store:z')]);
  assert.deepEqual(store.arrivedSince(cluster.id, asked), { signals: 3, origins: 1 });
  // A union brings a signal that existed before the question: the totals grow, what arrived does not.
  store.mergeClusters({ survivorId: cluster.id, absorbedIds: [other.id], title: 'Turnos borrados', problem: 'La app borra los turnos', solution: 'Una copia de los turnos' });
  assert.deepEqual([store.getCluster(cluster.id)!.signalCount, store.arrivedSince(cluster.id, asked)], [7, { signals: 3, origins: 1 }]);
  assert.deepEqual(store.arrivedSince(other.id, asked), { signals: 0, origins: 0 });
  for (const since of [NaN, Infinity, '5' as any, undefined as any]) assert.deepEqual(store.arrivedSince(cluster.id, since), { signals: 0, origins: 0 });
  assert.deepEqual(store.arrivedSince(7 as any, asked), { signals: 0, origins: 0 });
});

test('la vista lleva las diez últimas ejecuciones y, detrás, la última de cada tipo que haya quedado más atrás', () => {
  const { store } = open();
  const record = (id: string, kind: 'search' | 'reclassify' | 'merge', finishedAt: number) =>
    store.recordRun({ id, kind, startedAt: finishedAt - 1, finishedAt, status: 'completed', summary: { kind } });
  record('reclasificacion-vieja', 'reclassify', 10);
  record('reclasificacion', 'reclassify', 20);
  record('union', 'merge', 30);
  // Among the ten most recent, nothing is added.
  for (let index = 0; index < 8; index++) record(`busqueda-${index}`, 'search', 100 + index);
  assert.deepEqual(store.overview().runs.map(run => run.id), [...Array.from({ length: 8 }, (_, index) => `busqueda-${7 - index}`), 'union', 'reclasificacion']);
  // A daily search pushes them out of the ten: each kind still brings its last one, the newest first, and only that one.
  for (let index = 8; index < 14; index++) record(`busqueda-${index}`, 'search', 100 + index);
  const runs = store.overview().runs;
  assert.deepEqual(runs.map(run => run.id), [...Array.from({ length: 10 }, (_, index) => `busqueda-${13 - index}`), 'union', 'reclasificacion']);
  assert.deepEqual(runs.slice(10).map(run => [run.kind, run.finishedAt]), [['merge', 30], ['reclassify', 20]]);
  // The other way round: ten unions in a row do not hide the last search.
  for (let index = 0; index < 10; index++) record(`union-${index}`, 'merge', 200 + index);
  assert.deepEqual(store.overview().runs.slice(10).map(run => run.id), ['busqueda-13', 'reclasificacion']);
  // recentRuns itself is what it was.
  assert.equal(store.recentRuns(10).length, 10);
  // A database with no run of a kind adds nothing for it.
  assert.deepEqual(open().store.overview().runs, []);
});

test('la vista general deja fuera los problemas de nichos inactivos y los cuenta aparte; cuenta los que llegan al umbral y los que ya tienen herramientas', () => {
  const { store, tick } = withNiche();
  store.saveNiche({ id: 'apagado', name: 'Apagado', language: 'es', country: 'es' });
  // Each signal comes from an item of its own niche, with its own origin.
  const raws = (niche: string, base: string) => store.insertRawItems(Array.from({ length: 8 }, (_, index) => item({
    source: 'hacker_news', nicheId: niche, externalId: `${base}${index}`, url: `https://news.ycombinator.com/item?id=${base}${index}`, rating: undefined,
    originKey: `hn:${niche}${String(index).padStart(4, '0')}`, publishedAt: 1_000 + index,
  }))).inserted;
  const pool: Record<string, any[]> = { turnos: raws('turnos', '9001'), apagado: raws('apagado', '9002') };
  const make = (niche: string, key: string, origins: number, nature: string, solver = 'third_party') => {
    tick(10);
    const cluster = store.upsertCluster({ nicheId: niche, semanticKey: key, title: `Título ${key}`, problem: `Problema ${key}` }).cluster;
    const drafts = Array.from({ length: origins }, () => signal(pool[niche].shift().id));
    if (drafts.length) store.assignSignals(cluster.id, store.insertSignals(drafts).map(entry => entry.id));
    store.setClusterNature(cluster.id, { nature: nature as any, captive: false, solver: solver as any, source: 'model' });
    return cluster;
  };
  make('turnos', 'llega-al-umbral', 3, 'unmet_need');
  make('turnos', 'espera-origenes', 1, 'missing_feature');
  make('turnos', 'ya-hay-herramientas', 2, 'covered');
  make('turnos', 'herramientas-y-dueno', 1, 'covered', 'owner_only');
  make('apagado', 'de-nicho-apagado', 3, 'unmet_need');
  store.saveNiche({ id: 'apagado', enabled: false });
  const overview = store.overview();
  // `covered` is low however many origins it has; one only its owner can fix counts as the owner's, not as covered.
  assert.deepEqual(overview.clusterTotals, { all: 4, needs: 2, defects: 2, ownerOnly: 1, solverPending: 0, ready: 1, covered: 1, inactive: 1 });
  assert.deepEqual(overview.clusters.map(cluster => [cluster.semanticKey, cluster.researchPriority]), [
    ['llega-al-umbral', 'high'], ['ya-hay-herramientas', 'low'], ['espera-origenes', 'medium'], ['herramientas-y-dueno', 'low'],
  ]);
  // Switched back on, its problem is listed and counted again: nothing was deleted.
  store.saveNiche({ id: 'apagado', enabled: true });
  assert.deepEqual([store.overview().clusterTotals.all, store.overview().clusterTotals.ready, store.overview().clusterTotals.inactive], [5, 2, 0]);
  // What each niche yields, active or not, for the Nichos view: free counts of what is stored.
  assert.deepEqual(store.overview().nicheStats, {
    turnos: { problems: 4, needs: 2, ready: 1, ownerOnly: 1, signals: 7, items: 8, bySource: { hacker_news: 7 } },
    apagado: { problems: 1, needs: 1, ready: 1, ownerOnly: 0, signals: 3, items: 8, bySource: { hacker_news: 3 } },
  });
});

test('el rendimiento compara dos periodos sin volver a contar señales redescubiertas', () => {
  const { store, tick, db } = withNiche();
  try {
    const [raw] = store.insertRawItems([item()]).inserted;
    store.insertSignals([signal(raw.id)]);
    tick(8 * 86_400_000);
    store.insertRawItems([item()]);
    const [other] = store.insertRawItems([item({ externalId: '100:2' })]).inserted;
    store.insertSignals([signal(other.id)]);
    const cohorts = store.nicheReport().turnos.extracted;
    assert.deepEqual(cohorts[7], {current: 1, previous: 1});
    assert.deepEqual(cohorts[30], {current: 2, previous: 0});
    assert.deepEqual(cohorts[90], {current: 2, previous: 0});
    assert.equal(store.lastRedditCheck(), null);
    for(const [checkedAt,received] of [[100,2],[200,0]]){
      store.recordRun({startedAt:checkedAt-1,finishedAt:checkedAt,status:'completed',summary:{sourceChecks:{reddit:{checkedAt,received,notes:1}}}});
    }
    assert.deepEqual(store.lastRedditCheck(), {checkedAt:200,received:0,notes:1,lastSuccessAt:100});
  } finally { db.close(); }
});
