import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createApplication } from '../src/server.ts';
import { appStoreRotationKey, manualItem, webOrigin } from '../src/signals/sources.ts';
import { capturePlan, normalizeSignals, renderRunPanel } from '../public/signals-view.js';

const nicheId = 'cocina';
const text = 'Al cambiar el menú tenemos que rehacer la lista de compra con una hoja de cálculo.';
const url = 'https://foro.example.test/hilo/845';

async function fixture(t: TestContext) {
  const dataDir = await mkdtemp(join(tmpdir(), 'assay-signals-http-'));
  let now = Date.UTC(2026, 11, 12);
  const calls: string[] = [];
  const start = () => createApplication({
    dataDir, tickEnabled: false, now: () => now, openCli: { path: null },
    fetchImpl: async () => { throw new Error('No se permiten llamadas externas.'); },
    clientFactory: () => ({ setModels() {}, complete: async ({ purpose }: { purpose: string }) => {
      calls.push(purpose);
      throw new Error('Se intentó hacer una llamada de pago.');
    } }),
  });
  let app = await start();
  t.after(async () => { await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  let base = await app.listen(0);
  const request = async (path: string, body?: unknown, expected = 200) => {
    const response = await fetch(base + '/api/' + path, body === undefined ? {} : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const result = await response.json() as any;
    assert.equal(response.status, expected, result.error);
    return result;
  };
  for (const niche of app.signals.listNiches()) app.signals.deleteNiche(niche.id);
  app.signals.saveNiche({ id: nicheId, name: 'Cocina', language: 'es', country: 'es' });
  return {
    get app() { return app; }, request, calls, advance: () => { now += 86_400_000; },
    async reopen() {
      await app.close();
      now += 1_000;
      app = await start();
      base = await app.listen(0);
    },
  };
}

test('HTTP · aviso antes de una segunda cita de la misma procedencia, doble envío y enlace único', async t => {
  const { request, app, calls } = await fixture(t);
  const manual = (data: object, status = 200) => request('signals/manual?brief=niches', data, status);
  const input = { nicheId, text, url, checkOverlap: true };
  const replies = await Promise.all([manual(input), manual(input)]);
  assert.deepEqual(replies.map(result => result.saved).sort(), [false, true]);
  const different = { ...input, text: 'Tengo que descontar de nuevo todos los ingredientes cuando cambio de receta.', url: url + '?utm_source=test' };
  const warning = await manual(different);
  assert.equal(warning.possibleDuplicate, true);
  assert.equal(app.signals.pendingCount(), 1);
  assert.equal((await manual({ ...different, checkOverlap: false })).saved, true);
  const note = await manual({ nicheId, text: 'El domingo cambio la lista y olvido apuntar la leche.' });
  assert.equal((await manual({ itemId: note.itemId, url })).saved, true);
  await manual({ itemId: note.itemId, url: 'https://otra.example.test/' }, 400);
  assert.equal(app.signals.getItem(note.itemId)?.url, url);
  assert.equal(new Set(app.signals.pendingItems().map(item => item.originKey)).size, 1);
  assert.deepEqual(calls, []);
});

test('HTTP · al arrancar se corrigen las copias de citas sin perder historial ni investigar con dos orígenes', async t => {
  const state = await fixture(t);
  const { request, app, calls } = state;
  const manual = manualItem({ text, url, nicheId }, 1);
  const rows = app.signals.insertRawItems([
    manual, { ...manual, source: 'web_scout', externalId: 'web-845', originKey: webOrigin(new URL(url)) },
    manualItem({ text: 'El arroz se descuenta dos veces cuando corrijo la comida.', url: 'https://otra.example.test/', nicheId }, 2),
  ]).inserted;
  const quotes = app.signals.insertSignals(rows.map(item => ({
    itemId: item.id, kind: 'workaround', problem: text, who: 'Quien cocina', currentTool: '', failureMode: '',
    workaround: 'Apuntar las compras en papel', frequency: 'weekly', intensity: 3, quote: item.text,
    verification: item.source === 'web_scout' ? 'cited' : 'verbatim',
  })));
  const { cluster } = app.signals.upsertCluster({ nicheId, semanticKey: 'menu', title: 'Cambio de menú', problem: text });
  app.signals.assignSignals(cluster.id, quotes.map(quote => quote.id));
  app.signals.setClusterNature(cluster.id, { nature: 'unmet_need', captive: false, solver: 'third_party', source: 'owner' });
  // Reproduce the historical storage format before building the snapshot.
  app.storage.db.prepare('UPDATE signal_raw_items SET origin_key = ? WHERE id = ?').run(manual.originKey, rows[0].id);
  app.storage.db.prepare('UPDATE signal_signals SET origin_key = ? WHERE item_id = ?').run(manual.originKey, rows[0].id);
  const { opportunityId } = await request('signals/clusters/' + cluster.id + '/promote', {});
  const read = () => state.app.engine.getState().opportunities.find(card => card.id === opportunityId)!;
  const count = () => new Set(read().signalEvidence?.map(item => item.originKey)).size;
  const approval = { ready: true, note: 'Hay tres procedencias independientes.',
    reviewedAt: 1, evidenceIds: quotes.map(quote => quote.id), stale: false };
  await app.engine.mutate(world => {
    const card = world.opportunities.find(item => item.id === opportunityId)!;
    card.interviewReview = approval;
    card.reviewHistory = [...(card.reviewHistory ?? []), { ...approval, kind: 'interview_review',
      actor: 'observer', realTime: 1, simTime: world.simTime, previousStatus: card.status }];
  });
  const history = structuredClone(read().reviewHistory);
  assert.equal(count(), 3);
  await state.reopen();
  assert.equal(count(), 2);
  assert.equal(read().signalEvidence?.length, 3);
  assert.deepEqual(read().interviewReview, { ...approval, stale: true });
  assert.deepEqual(read().reviewHistory, history);
  const revision = read().signalsUpdatedAt;
  // Even when a later approval exists, a second startup must not invalidate
  // it merely for enriching metadata, nor touch the evidence timestamp.
  await state.app.engine.mutate(world => {
    const card = world.opportunities.find(item => item.id === opportunityId)!;
    card.interviewReview = { ...approval, ready: false, note: 'Falta otra persona.' };
    delete card.signalEvidence![0].sourceGrade;
  });
  await state.reopen();
  assert.equal(read().signalsUpdatedAt, revision);
  assert.equal(read().interviewReview?.stale, false);
  assert.ok(read().signalEvidence?.[0].sourceGrade);
  assert.deepEqual(read().reviewHistory, history);
  assert.equal(count(), 2);
  assert.equal(state.app.signals.getCluster(cluster.id)?.independentOrigins, 2);
  await state.app.engine.mutate(world => {
    const card = world.opportunities.find(item => item.id === opportunityId)!;
    delete card.interviewReview;
    delete card.reviewHistory;
  });
  await request('settings', { apiKey: 'sk-ant-only-fake-test-key', billingCycleStart: '2026-12-01', billingCycleEnd: '2027-01-01', pilotEnabled: false });
  await request('signals/schedule', { sources: [], schedule: 'daily', dailyResearch: 3 });
  assert.equal(await state.app.runScheduledSignals(), true);
  for (let attempt = 0; attempt < 100 && state.app.snapshot().system.activeJobs.length; ++attempt) await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(state.app.snapshot().system.activeJobs, []);
  const automatic = JSON.parse(state.app.signals.getSetting('auto_research.last') ?? '{}');
  assert.equal(automatic.requested, 3);
  assert.deepEqual(automatic.started, []);
  assert.deepEqual(calls, []);
});

test('HTTP · el análisis pendiente pide tope y las consultas cambiadas invalidan la confirmación', async t => {
  const { request, calls, app, advance } = await fixture(t);
  await request('settings', { apiKey: 'sk-ant-only-fake-test-key', billingCycleStart: '2026-12-01', billingCycleEnd: '2027-01-01', pilotEnabled: false });
  app.signals.insertRawItems(Array.from({ length: 119 }, (_, i) => manualItem({ nicheId, text: text + i }, i)));
  const data = normalizeSignals(await request('signals?filter=all'));
  const plan = capturePlan(data, {}, false, true);
  assert.equal(plan.blockedReason, null);
  assert.equal(plan.pendingInBatch, 40);
  assert.deepEqual(plan.body.sources, []);
  assert.equal(plan.body.autoResearch, 0);
  const html = renderRunPanel(data, { confirmRun: plan });
  assert.match(html, /79 entradas para otra pasada/);
  assert.match(html, /40 entradas pendientes/);
  assert.match(html, /name="captureCapUsd"/);
  advance();
  await request('signals/niches', { id: nicheId, webQueries: ['recetas para una sola persona'] });
  const error = await request('signals/run', { ...plan.body, captureCapUsd: 1 }, 400);
  assert.match(error.error, /consultas han cambiado/);
  assert.deepEqual(calls, []);
});

test('HTTP · 40 nichos caben en la semanal y un identificador reutilizado no hereda el gasto', async t => {
  const state = await fixture(t);
  const { request, app } = state;
  const ids = Array.from({ length: 39 }, (_, i) => 'nicho-' + String(i).padStart(58, '0'));
  for (const id of ids) app.signals.saveNiche({ id, name: id, language: 'es', country: 'es' });
  await request('signals/schedule', { weekly: 'weekly', weeklyNiches: [nicheId, ...ids], dailyResearch: 1 });
  assert.throws(() => app.signals.setSettings({ 'schedule.research': '3', 'invalid/key': '0' }));
  assert.equal(app.signals.getSetting('schedule.research'), '1');
  app.signals.setSetting(appStoreRotationKey(nicheId), '123456');
  await state.reopen();
  assert.equal((await request('signals?brief=niches')).weekly.niches.length, 40);
  await request('signals/niches/' + nicheId + '/delete', {});
  await request('signals/niches', { id: nicheId, name: 'Cocina nueva', language: 'es', country: 'es' });
  assert.deepEqual((await request('signals?brief=niches')).weekly.niches, ids);
  assert.equal(state.app.signals.getSetting(appStoreRotationKey(nicheId)), null);
  assert.deepEqual(state.calls, []);
});
