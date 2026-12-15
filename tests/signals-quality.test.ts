import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { SignalStore } from '../src/signals/store.ts';
import { manualItem, webOrigin } from '../src/signals/sources.ts';
import { buildSignalOpportunity, signalEvidenceOf } from '../src/signals/cluster.ts';
import type { RawItemDraft, ClusterQuery } from '../src/signals/types.ts';

const url = 'https://fabrica.example/hilo/847';
const text = 'Cada martes rehago el cuadrante en papel porque mi aplicación no permite intercambiar turnos.';
const nicheId = 'turnos';
const pasted = (link?: string, quote = text) => manualItem({ nicheId, text: quote, url: link }, 12);
const web: RawItemDraft = { ...pasted(url), url, source: 'web_scout', externalId: 'web-847', originKey: webOrigin(new URL(url)) };

function fixture() {
  const db = new DatabaseSync(':memory:');
  const store = new SignalStore(db, { now: () => 20 });
  const niche = store.saveNiche({ id: nicheId, name: 'Turnos', language: 'es', country: 'es' });
  const problem = (semanticKey: string) => store.upsertCluster({ nicheId, semanticKey,
    title: 'Cambios de turno ' + semanticKey, problem: 'El equipo rehace el cuadrante.' }).cluster;
  const signal = (draft: RawItemDraft) => {
    const originKey = draft.url ? store.statementOrigin(draft) ?? draft.originKey : draft.originKey;
    const [item] = store.insertRawItems([{ ...draft, originKey }]).inserted;
    return store.insertSignals([{ itemId: item.id, kind: 'workaround', problem: 'Cambiar turnos', who: 'La encargada',
      currentTool: 'Turnario', failureMode: 'Cambios sin sincronizar', workaround: 'Cuadrante de papel', frequency: 'weekly',
      intensity: 4, quote: item.text, verification: item.source === 'web_scout' ? 'cited' : 'verbatim' }])[0];
  };
  return { db, store, niche, problem, signal };
}

test('misma declaración web y manual en ambos órdenes conserva dos procedencias y cuenta un solo origen', () => {
  for (const drafts of [[web, pasted(url)], [pasted(url), web]]) {
    const { db, store, niche, problem, signal } = fixture();
    const group = problem('coordinar');
    const quotes = [...drafts, pasted('https://otro.example/cambio', 'Por la noche vuelvo a escribir todas las horas en una hoja cuadriculada.')].map(signal);
    store.assignSignals(group.id, quotes.map(quote => quote.id));
    const current = store.getCluster(group.id)!;
    assert.deepEqual([current.signalCount, current.independentOrigins, current.workaroundCount, current.workaroundQuotes], [3, 2, 2, 3]);
    const evidence = buildSignalOpportunity(current, store.listSignals(), niche, 42).signalEvidence.filter(item => item.quote === text);
    assert.deepEqual(evidence.map(entry => entry.source).sort(), ['manual', 'web_scout']);
    assert.ok(evidence.every(entry => entry.originKey === web.originKey && entry.workaround === 'Cuadrante de papel'
      && entry.who === 'La encargada' && entry.frequency === 'weekly'));
    db.close();
  }
});

test('la página pegada y la cita web cuentan como el autor de HN o Stack en ambos órdenes y tras migrar', () => {
  for (const [source, externalId, url, originKey] of [
    ['hacker_news', '845', 'https://news.ycombinator.com/item?id=845', 'hn:ana'],
    ['stack_exchange', 'stackoverflow.com:845', 'https://stackoverflow.com/questions/845/cuadrante', 'stack:ana'],
  ] as const) for (const ownerFirst of [true, false]) {
    const { db, store, problem, signal } = fixture();
    const group = problem('coordinar');
    const owner: RawItemDraft = { ...pasted(url), source, externalId, url, originKey };
    const page = webOrigin(new URL(url));
    const pastedCopy = pasted(url, 'No sé si la encargada ya ha asignado los turnos del viernes.');
    const webCopy = { ...web, url, originKey: page, text: 'Tengo que volver a empezar el cuadrante cuando alguien enferma.' };
    const quotes = (ownerFirst ? [owner, pastedCopy, webCopy] : [pastedCopy, webCopy, owner]).map(signal);
    store.assignSignals(group.id, quotes.map(quote => quote.id));
    assert.equal(store.getCluster(group.id)?.independentOrigins, 1);
    assert.deepEqual(store.listSignals().map(row => row.originKey), [originKey, originKey, originKey]);
    // Historical copies may already carry a canonical page key instead of the author's identity.
    db.prepare("UPDATE signal_raw_items SET origin_key = ? WHERE source IN ('manual', 'web_scout')").run(page);
    db.prepare("UPDATE signal_signals SET origin_key = ? WHERE source IN ('manual', 'web_scout')").run(page);
    const migrated = new SignalStore(db, { now: () => 40 });
    assert.equal(migrated.getCluster(group.id)?.independentOrigins, 1);
    assert.deepEqual(migrated.listSignals().map(row => row.originKey), [originKey, originKey, originKey]);
    assert.equal(migrated.cardSyncPending(group.id), true);
    db.close();
  }
});

test('añadir enlace conserva la señal, corrige el recuento y nunca reemplaza una fuente ya guardada', () => {
  const { db, store, problem, signal } = fixture();
  const group = problem('vincular'), note = signal(pasted());
  store.assignSignals(group.id, [note.id]);
  store.markCardSynced(group.id);
  assert.equal(store.getCluster(group.id)?.workaroundCount, 0);
  assert.equal(store.statementOrigin(web), null);
  const updated = store.insertRawItems([pasted(url)]);
  assert.equal(updated.linked?.[0].id, note.itemId);
  assert.equal(store.getSignal(note.id)?.url, url);
  assert.equal(signalEvidenceOf(store.getSignal(note.id)!).sourceGrade, 'manual_link');
  assert.equal(store.cardSyncPending(group.id), true);
  assert.deepEqual(store.clustersForItem(note.itemId), [group.id]);
  assert.equal(store.getCluster(group.id)?.workaroundCount, 1);
  assert.equal(store.insertRawItems([pasted('https://otro.example/p')]).duplicates, 1);
  assert.equal(store.getItem(note.itemId)?.url, url);
  assert.equal(store.pendingCount(), 0);
  db.close();
});

test('los filtros acotan cifras y señales sueltas, y un retenido conserva su identidad al cambiar de etapa', () => {
  const { db, store, problem, signal } = fixture();
  const group = problem('turnos'), other = problem('empresa');
  const rows = Array.from({ length: 14 }, (_, index) => signal(pasted(url, text + ' Día ' + index)));
  const extra = signal(pasted(url, 'Tengo dificultades para sincronizar distintas personas de una misma empresa.'));
  store.skipSignals([rows[0].id, rows[1].id, extra.id]);
  const page: ClusterQuery = { cards: new Map(), query: 'DIA', niche: nicheId, filter: 'all', offset: 0, limit: 4 };
  const initial = store.overview({ page });
  assert.equal(initial.unclusteredPage?.total, 14);
  assert.equal(initial.unclusteredPage?.skipped, 2);
  assert.equal(initial.unclustered.length, 10);
  const more = store.overview({ page: { ...page, looseOffset: 10 } });
  assert.equal(more.unclustered.length, 4);
  assert.equal(new Set([...initial.unclustered, ...more.unclustered].map(item => item.id)).size, 14);
  store.assignSignals(group.id, [rows[0].id]);
  assert.equal(store.overview({ page }).unclusteredPage?.skipped, 1);
  store.setClusterNature(other.id, { nature: 'pricing', captive: false, source: 'model', reason: 'Una suscripción' });
  const result = store.overview({ page: { ...page, query: 'empresa' } });
  assert.deepEqual({ ...result.page?.counts }, { play: 0, all: 1, defects: 1, waiting: 0, decided: 0 });
  assert.equal(store.overview({page: {...page, query:'', threshold:'needs'}}).page?.total, 1);
  assert.equal(store.overview({page: {...page, query:'', threshold:'ready'}}).page?.total, 0);
  const run = store.recordRun({ startedAt: 0, finishedAt: 1, status: 'completed', summary: { lowPriorityHeldIds: [other.id] } });
  store.setClusterNature(other.id, { nature: 'unmet_need', captive: true, source: 'owner' });
  assert.deepEqual(store.overview({ page: { ...page, query: '', heldRun: run.id } }).clusters.map(item => item.id), [other.id]);
  assert.equal(store.restoreClusterNature(other.id).natureReason, 'Una suscripción');
  db.close();
});

test('la apertura reconcilia claves manuales antiguas sin borrar la procedencia ni duplicar la migración', () => {
  const { db, problem, signal, store } = fixture();
  const group = problem('anterior');
  const one = signal(pasted(url)), two = signal(web);
  store.assignSignals(group.id, [one.id, two.id]);
  store.markCardSynced(group.id);
  db.prepare('UPDATE signal_raw_items SET origin_key = ? WHERE id = ?').run(pasted(url).originKey, one.itemId);
  db.prepare('UPDATE signal_signals SET origin_key = ? WHERE id = ?').run(pasted(url).originKey, one.id);
  assert.equal(store.getCluster(group.id)?.independentOrigins, 2);
  const reopened = new SignalStore(db);
  assert.equal(reopened.getCluster(group.id)?.independentOrigins, 1);
  assert.equal(reopened.getSignal(one.id)?.source, 'manual');
  assert.equal(reopened.getSignal(two.id)?.source, 'web_scout');
  assert.equal(reopened.cardSyncPending(group.id), true);
  reopened.markCardSynced(group.id);
  assert.equal(new SignalStore(db).cardSyncPending(group.id), false);
  db.close();
});
