import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { createApplication } from '../src/server.ts';

const day = 86_400_000;
const epoch = Date.parse('2026-12-12T12:00:00Z');
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const path = '/api/signals?filter=all&limit=2';

async function fixture(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'assay-panel-http-'));
  let now = epoch;
  const app = await createApplication({
    dataDir: directory, tickEnabled: false, now: () => now, openCli: { path: null },
    fetchImpl: async () => { throw Error('Se esperaba una lectura sin red externa.'); },
  });
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  const address = await app.listen(0);
  const get = (path: string, etag = '', encoding = 'gzip') => fetch(address + path, { headers: {
    'Accept-Encoding': encoding, ...(etag ? { 'If-None-Match': etag } : {}),
  } });
  const read = async (path: string) => {
    const response = await get(path);
    assert.equal(response.status, 200);
    return response.json();
  };
  app.ledger.configure({ billingDay: 16, pilotEnabled: false });
  app.signals.saveNiche({ id: 'horarios', name: 'Horarios', language: 'es', country: 'es' });
  const db = app.storage.db;
  const cluster = db.prepare(`INSERT INTO signal_clusters
    (id, niche_id, semantic_key, title, problem, nature, solver, created_at, updated_at)
    VALUES (?, 'horarios', ?, ?, 'Cambio de turno', 'unmet_need', 'third_party', 1, 2)`);
  const signal = db.prepare(`INSERT INTO signal_signals
    (id,item_id,niche_id,source,url,origin_key,kind,problem,who,current_tool,failure_mode,workaround,
      frequency,intensity,quote,verification,cluster_id,created_at)
    VALUES (?,?,'horarios','manual',?,?,'request','Cambio de turno','Operaria','','','','weekly',2,?,'verbatim',?,?)`);
  for (let n = 1; n <= 4; n++) {
    cluster.run(id(n), 'turno-' + n, 'Turno ' + n);
    for (let i = 0; i < 3; i++) {
      const key = `${n}-${i}`;
      const at = n === 1 ? epoch - 7 * day : n === 2 ? epoch + 10 : epoch;
      signal.run('s' + key, 'i' + key, 'https://test.example/' + key, key,
        'Necesito cambiar el turno desde mi teléfono. '.repeat(5), id(n), at);
    }
  }
  return { app, get, read, db, directory, setTime: (time: number) => { now = time; } };
}

test('la bandeja adjunta solo el detalle solicitado dentro de la página y comparte el resumen entre filtros', async t => {
  const { app, read } = await fixture(t);
  const overview = t.mock.method(app.signals, 'overview');
  const pages = t.mock.method(app.signals, 'panelPage');
  const details = t.mock.method(app.signals, 'clusterDetail');
  const ordinary = await read(path);
  assert(!('leadDetail' in ordinary));
  assert.equal(ordinary.clusters.length, 2);
  assert(ordinary.clusters.every(cluster => cluster.signals.length === 1));
  assert.equal((await read(path + '&detail=first')).leadDetail.id, id(1));
  const selected = await read(path + '&detail=' + id(2));
  assert.equal(selected.leadDetail.id, id(2));
  assert.equal(selected.leadDetail.signals.length, 3);
  assert.equal(pages.mock.callCount(), 1);
  assert.equal((await read(path + '&offset=2&detail=' + id(2))).leadDetail.id, id(3));
  assert.equal((await read(path + '&q=inexistente&detail=first')).leadDetail, null);
  assert.equal((await read('/api/signals?brief=niches')).clusters.length, 0);
  assert.equal(overview.mock.callCount(), 1);
  assert.deepEqual(details.mock.calls.map(call => call.arguments[0]), [id(1), id(2), id(3)]);
  assert.deepEqual(selected.leadDetail, await read('/api/signals/clusters/' + id(2)));
});

test('ETag distingue gzip de identidad y detecta cambios locales, externos y deshechos en SQLite', async t => {
  const { get, app, directory, db } = await fixture(t);
  const url = path + '&detail=first';
  const initial = await get(url);
  const etag = initial.headers.get('etag')!;
  assert.ok(etag);
  assert.equal(initial.headers.get('content-encoding'), 'gzip');
  assert.match(initial.headers.get('vary') ?? '', /Accept-Encoding/);
  const uncompressed = await get(url, etag, 'gzip;q=0, identity');
  assert.equal(uncompressed.status, 200);
  assert.equal(uncompressed.headers.get('content-encoding'), null);
  assert.notEqual(uncompressed.headers.get('etag'), etag);
  assert.deepEqual(await uncompressed.json(), await initial.json());
  const unchanged = await get(url, etag);
  assert.equal(unchanged.status, 304);
  assert.equal(await unchanged.text(), '');
  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM signal_clusters WHERE id = ?').run(id(1));
    assert.equal(app.signals.overview({ brief: true }).clusterTotals.all, 3);
  } finally { db.exec('ROLLBACK'); }
  assert.equal((await get(url, etag)).status, 304);
  db.prepare('UPDATE signal_clusters SET title = ? WHERE id = ?').run('Editado', id(1));
  const local = await get(url, etag);
  assert.equal((await local.json()).leadDetail.title, 'Editado');
  const other = new DatabaseSync(join(directory, 'world.sqlite'));
  try { other.prepare('UPDATE signal_niches SET enabled = 0 WHERE id = ?').run('horarios'); }
  finally { other.close(); }
  const changed = await get(url, local.headers.get('etag')!);
  assert.equal(changed.status, 200);
  const result = await changed.json();
  assert.equal(result.clusterTotals.inactive, 4);
  assert.equal(result.page.total, 0);
  assert.equal(result.leadDetail, null);
});

test('una eliminación externa entre la selección y la lectura repite la página completa una sola vez', async t => {
  const { read, app, directory } = await fixture(t);
  const pages = t.mock.method(app.signals, 'panelPage');
  const getCluster = app.signals.getCluster.bind(app.signals);
  t.mock.method(app.signals, 'getCluster', (chosen: string) => {
    const other = new DatabaseSync(join(directory, 'world.sqlite'));
    try { other.prepare('DELETE FROM signal_clusters WHERE id = ?').run(chosen); }
    finally { other.close(); }
    return getCluster(chosen);
  }, { times: 1 });
  const result = await read(path + '&detail=first');
  assert.equal(pages.mock.callCount(), 2);
  assert.equal(result.page.total, 3);
  assert.equal(result.clusterTotals.all, 3);
  assert.deepEqual(result.clusters.map(cluster => cluster.id), [id(2), id(3)]);
  assert.equal(result.leadDetail.id, id(2));
});

test('los periodos de Nichos caducan al milisegundo al avanzar o corregir el reloj sin escrituras', async t => {
  const { get, read, setTime } = await fixture(t);
  const url = '/api/signals?brief=niches';
  const first = await get(url);
  assert.deepEqual((await first.json()).nicheReport.horarios.extracted[7], { current: 9, previous: 0 });
  setTime(epoch + 1);
  const next = await get(url, first.headers.get('etag')!);
  assert.equal(next.status, 200);
  assert.deepEqual((await next.json()).nicheReport.horarios.extracted[7], { current: 6, previous: 3 });
  setTime(epoch + 10);
  assert.deepEqual((await read(url)).nicheReport.horarios.extracted[7], { current: 9, previous: 3 });
  setTime(epoch);
  assert.deepEqual((await read(url)).nicheReport.horarios.extracted[7], { current: 9, previous: 0 });
});

test('las observaciones de 30 días esperan a su fecha y a la de la extracción tras corregir el reloj', async t => {
  const { read, db, setTime } = await fixture(t);
  const raw = db.prepare(`INSERT INTO signal_raw_items (id, niche_id, source, external_id, url, origin_key, title, text, fetched_at, status)
    VALUES (?, 'horarios', 'manual', ?, '', ?, 'Horario', 'Turnos', ?, 'extracted')`);
  const observation = db.prepare(`INSERT INTO signal_item_observations (item_id, niche_id, first_seen_at, last_seen_at)
    VALUES (?, 'horarios', ?, ?)`);
  for (const [item, seen] of [['i1-0', epoch], ['i2-0', epoch], ['i3-0', epoch + 20]] as const) {
    raw.run(item, item, item, epoch - 60 * day);
    observation.run(item, epoch - 60 * day, seen);
  }
  // An old extraction observed again today still counts in this metric, unlike the extraction cohorts.
  db.prepare("UPDATE signal_signals SET created_at = ? WHERE item_id = 'i1-0'").run(epoch - 60 * day);
  const counts = async (now: number) => {
    setTime(now);
    const niche = (await read('/api/signals?brief=niches')).nicheReport.horarios;
    return [niche.observed30d, niche.signals30d];
  };
  assert.deepEqual(await counts(epoch + 20), [3, 3]);
  assert.deepEqual(await counts(epoch + 9), [2, 1]);
  assert.deepEqual(await counts(epoch + 10), [2, 2]);
  assert.deepEqual(await counts(epoch + 20), [3, 3]);
  assert.deepEqual(await counts(epoch + 30 * day), [3, 3]);
  assert.deepEqual(await counts(epoch + 30 * day + 1), [1, 1]);
});

test('304 de estado evita reconstruir tarjetas y refleja reservas, liquidación, renovación y cambios de ficha', async t => {
  const { get, read, app, setTime } = await fixture(t);
  const snapshots = t.mock.method(app.engine, 'getState');
  const demands = t.mock.method(app.signals, 'cardDemand');
  const url = '/api/state?view=opportunities';
  const response = await get(url);
  const saved = await response.json();
  const etag = response.headers.get('etag')!;
  assert.equal((await get(url, etag)).status, 304);
  assert.equal(demands.mock.callCount(), 1);
  app.ledger.reserve({ id: 'test', category: 'research', model: 'claude-haiku-5-5', purpose: 'Prueba', maxUsd: 1.25 });
  const held = await get(url, etag);
  assert.equal(held.status, 200);
  assert.equal((await held.json()).budget.reservedUsd, 1.25);
  assert.equal((await read(path)).captureBudget.research.reservedUsd, 1.25);
  app.ledger.settle('test', { actualUsd: 0.125, usage: {} });
  assert.equal((await read(url)).budget.spentUsd, 0.125);
  setTime(Date.parse(saved.budget.cycleEnd));
  const cycle = (await read(url)).budget;
  assert.equal(cycle.cycleStart, saved.budget.cycleEnd);
  assert.equal(cycle.spentUsd, 0);
  await app.engine.mutate(world => world.opportunities.push({
    id: 'case-1', title: 'Horario', problem: 'Avisos', status: 'candidate', createdAt: 1, updatedAt: 2,
    agentIds: [], evidenceIds: [], limitations: [], synthetic: true, confidenceLabel: 'Hipótesis sintética',
  }));
  assert.equal((await read(url)).world.opportunities[0].title, 'Horario');
  const detail = await get('/api/opportunities/case-1');
  assert.equal((await detail.json()).card.title, 'Horario');
  assert.equal((await get('/api/opportunities/case-1', detail.headers.get('etag')!)).status, 304);
  assert.equal(snapshots.mock.callCount(), 0);
});

test('Señales detecta un trabajo terminado entre sondeos incluso si comparte fecha con otro', async t => {
  const { get, read, app } = await fixture(t);
  const path = '/api/state?view=signals';
  assert.equal((await read(path)).system.lastSignalRun, null);
  const run = () => app.signals.recordRun({ startedAt: epoch - 1, finishedAt: epoch, status: 'completed', summary: {} });
  const first = run();
  const response = await get(path);
  assert.equal((await response.json()).system.lastSignalRun, first.id);
  await app.engine.control({ action: 'speed', speed: 12 });
  assert.equal((await read(path)).system.lastSignalRun, first.id);
  const next = run();
  const changed = await get(path, response.headers.get('etag')!);
  assert.equal(changed.status, 200);
  assert.equal((await changed.json()).system.lastSignalRun, next.id);
  assert(!('lastSignalRun' in (await read('/api/state?view=budget')).system));
});
