import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApplication } from '../src/server.ts';

async function fixture(t: import('node:test').TestContext, now?: () => number) {
  const directory = await mkdtemp(join(tmpdir(), 'assay-secondary-http-'));
  const start = () => createApplication({
    dataDir: directory, tickEnabled: Boolean(now), now, openCli: { path: null },
    fetchImpl: async () => { throw Error('Sin red externa.'); },
  });
  let app = await start();
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  let address = await app.listen(0);
  const post = (path: string, body: unknown) => fetch(address + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const read = async (path: string) => {
    const response = await fetch(address + path);
    assert.equal(response.status, 200);
    return response.json();
  };
  const restart = async () => { await app.close(); app = await start(); address = await app.listen(0); };
  return { app, address, post, read, restart };
}

test('Configuración concurrente conserva el límite, rechaza la edición obsoleta y persiste el cambio de ciclo', async t => {
  const { post, read, restart } = await fixture(t);
  const path = '/api/settings?brief=1';
  const state = () => read('/api/state?view=budget');
  const initial = await state();
  const settingsRevision = initial.connection.settingsRevision;
  assert.equal(typeof settingsRevision, 'string');
  const allocations = { life: 30, research: 45, margin: 10 };
  const results = await Promise.all([5, 16].map(billingDay => post(path, { settingsRevision, allocations, billingDay })));
  assert.deepEqual(results.map(response => response.status).sort(), [200, 400]);
  const saved = results.findIndex(response => response.status === 200);
  assert.deepEqual(await results[saved].json(), { saved: true });
  assert.match((await results[1 - saved].json()).error, /configuración cambió/);
  const next = await state();
  assert.equal(next.budget.billingDay, [5, 16][saved]);
  assert.equal(next.budget.limitUsd, 85);
  assert.notEqual(next.connection.settingsRevision, settingsRevision);
  const overlap = await post(path, { settingsRevision: next.connection.settingsRevision, billingDay: 20 });
  assert.equal(overlap.status, 400);
  assert.match((await overlap.json()).error, /solapadas/);
  const end = new Date(Date.parse(next.budget.cycleEnd) + 31 * 86400000).toISOString();
  const update = await post(path, {
    settingsRevision: next.connection.settingsRevision,
    billingCycleStart: next.budget.cycleEnd, billingCycleEnd: end,
  });
  assert.equal(update.status, 200);
  await restart();
  const after = await state();
  assert.equal(after.budget.cycleStart, next.budget.cycleEnd);
  assert.equal(after.budget.cycleEnd, end);
  assert.equal(after.budget.limitUsd, 85);
  assert.equal(after.budget.categories.research.limitUsd, 45);
  assert.equal((await post(path, { settingsRevision: next.connection.settingsRevision, billingDay: 6 })).status, 400);
});

test('dos conciliaciones concurrentes solo cobran una vez y conservan los seis decimales al reiniciar', async t => {
  const { app, post, read, restart } = await fixture(t);
  app.ledger.configure({ billingDay: 16, pilotEnabled: false });
  const id = 'receipt-test';
  app.ledger.reserve({ id, maxUsd: 1.75, model: 'claude-haiku-5-5', category: 'research', purpose: 'Prueba' });
  app.ledger.recordProviderReceipt(id, { cause: 'connection_error' });
  const path = '/api/budget/reservations/' + id + '/reconcile?brief=1';
  const save = () => post(path, { reason: 'Confirmado por el proveedor', actualUsd: 0.000123 });
  const results = await Promise.all([save(), save()]);
  assert.deepEqual(results.map(response => response.status).sort(), [200, 404]);
  await restart();
  const { budget } = await read('/api/state?view=budget');
  assert.equal(budget.spentUsd, 0.000123);
  assert.equal(budget.recent[0].actualUsd, 0.000123);
  assert.equal(budget.reservedUsd, 0);
  assert.equal(budget.uncertainReservations.length, 0);
  assert.equal((await save()).status, 404);
});

test('Actividad pagina por evento aunque el barrio avance y respeta el día local y las conversaciones', async t => {
  const { address, app, read } = await fixture(t);
  const time = Date.parse('2026-03-29T22:15:00Z');
  const event = (i: number) => ({
    id: 'item-' + i, agentIds: ['lucia'], kind: 'action', source: 'local' as const,
    title: 'Evento ' + i, description: 'Prueba', simTime: i === 0 ? time - 3600000 : time,
    realTime: Date.now(), action: { kind: i % 2 ? 'talk' as const : 'wait' as const, minutes: 5 },
  });
  await app.engine.mutate(world => {
    world.events = Array.from({ length: 83 }, (_, i) => event(i));
  });
  const { world } = await read('/api/state?view=conversations');
  assert.deepEqual(world.events, []);
  const first = await read('/api/activity');
  assert.equal(first.version, world.activityVersion);
  assert.equal(first.next, 3);
  assert.equal(first.entries.length, 80);
  const before = first.entries.at(-1).id;
  await app.engine.mutate(world => { world.events.push(event(83)); });
  const second = await read('/api/activity?before=' + before);
  assert.notEqual(second.version, first.version);
  assert.deepEqual(second.entries.map(item => item.id), ['item-2', 'item-1', 'item-0']);
  assert.equal(second.next, 0);
  const local = await read('/api/activity?section=days&day=2026-03-29');
  assert.deepEqual(local.days, ['2026-03-30', '2026-03-29']);
  assert.deepEqual(local.entries.map(item => item.id), ['item-0']);
  assert.equal((await read('/api/activity?section=talks')).entries.length, 42);
  for (const invalid of ['section=bad', 'section=all&day=2026-03-29', 'section=days&day=2026-03-32', 'before=missing']) {
    assert.equal((await fetch(address + '/api/activity?' + invalid)).status, 400);
  }
});

test('el temporizador del barrio conserva el avance local y la pausa sin clonar el historial completo', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  let now = Date.parse('2026-12-12T12:00:00Z');
  const { app } = await fixture(t, () => now);
  const advance = async () => {
    now += 3000;
    t.mock.timers.tick(3000);
    await new Promise(resolve => setImmediate(resolve));
  };
  await app.engine.control({ action: 'pause' });
  await advance();
  const clock = () => app.engine.project(world => world.simTime);
  const initial = clock();
  const fullCopy = t.mock.method(app.engine, 'getState');
  await advance();
  assert.equal(clock(), initial);
  await app.engine.control({ action: 'resume' });
  await advance();
  assert.ok(clock() > initial);
  assert.equal(fullCopy.mock.callCount(), 0);
});
