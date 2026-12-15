import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Worker } from 'node:worker_threads';
import { BudgetLedger } from '../src/budget.ts';
import { Storage } from '../src/storage.ts';

const cycle = { cycleStart: '2026-11-01T00:00:00Z', cycleEnd: '2026-12-01T00:00:00Z' };
const nextCycle = { cycleStart: '2026-12-01T00:00:00Z', cycleEnd: '2027-01-01T00:00:00Z' };
const request = (id: string, maxUsd: number, category: 'life' | 'research' | 'margin' = 'life') => ({
  id, maxUsd, category, model: 'local-test-model', purpose: 'prueba',
});

function setup(options = {}) {
  const storage = new Storage(':memory:');
  let clock = Date.parse('2026-11-15T00:00:00Z');
  const budget = new BudgetLedger(storage, { now: () => clock });
  budget.configure({ ...cycle, ...options });
  return { storage, budget, setNow: (value: string) => { clock = Date.parse(value); } };
}

test('admite solamente dentro del intervalo del ciclo y comprueba el reloj en cada reserva', () => {
  const { storage, budget, setNow } = setup();
  try {
    setNow('2026-10-31T23:59:59.999Z');
    assert.throws(() => budget.reserve(request('too-early', 1)), /ciclo.*inicia|ciclo.*activo/i);
    assert.equal(budget.summary().cycleActive, false);
    assert.match(budget.summary().blockedReason ?? '', /ciclo/i);
    setNow(cycle.cycleStart);
    budget.reserve(request('boundary-start', 1));
    assert.equal(budget.summary().cycleActive, true);
    setNow(cycle.cycleEnd);
    assert.throws(() => budget.reserve(request('expired', 1)), /ciclo.*venc|ciclo.*activo/i);
    assert.equal(budget.summary().reservedUsd, 1);
    assert.equal(budget.summary().cycleActive, false);
    assert.match(budget.summary().blockedReason ?? '', /venc/i);
  } finally { storage.close(); }
});

test('comienza sin fechas inventadas y bloquea peticiones hasta configurar un ciclo', () => {
  const storage = new Storage(':memory:');
  try {
    const budget = new BudgetLedger(storage);
    const summary = budget.summary();
    assert.equal(summary.configured, false);
    assert.equal(summary.cycleStart, null);
    assert.equal(summary.cycleEnd, null);
    assert.equal(summary.limitUsd, 85);
    assert.equal(summary.categories.life.limitUsd, 55);
    assert.equal(summary.categories.research.limitUsd, 20);
    assert.equal(summary.categories.margin.limitUsd, 10);
    assert.equal(summary.pilot.limitUsd, 5);
    assert.throws(() => budget.reserve(request('blocked', 1)), /ciclo/i);
    assert.equal(budget.summary().reservedUsd, 0);
    budget.configure(cycle);
    assert.equal(budget.summary().configured, true);
  } finally { storage.close(); }
});

test('el piloto de 5 USD forma parte de vida y del límite global de 85 USD', () => {
  const { storage, budget } = setup();
  try {
    budget.reserve(request('pilot', 5));
    const summary = budget.summary();
    assert.equal(summary.limitUsd, 85);
    assert.equal(summary.reservedUsd, 5);
    assert.equal(summary.remainingUsd, 80);
    assert.equal(summary.categories.life.remainingUsd, 50);
    assert.equal(summary.pilot.remainingUsd, 0);
    assert.throws(() => budget.reserve(request('pilot-extra', 0.000001)), /piloto/i);
    budget.reserve(request('research', 20, 'research'));
    budget.reserve(request('margin', 10, 'margin'));
    assert.equal(budget.summary().reservedUsd, 35);
    assert.equal(budget.summary().pilot.reservedUsd, 5);
    assert.equal(budget.summary().recentRequests.length, 3);
  } finally { storage.close(); }
});

test('los 5 USD y las 24 horas activas del piloto no se reinician al renovar ni al deshabilitarlo', () => {
  const { storage, budget, setNow } = setup();
  try {
    budget.reserve(request('pilot-first', 4));
    budget.settle('pilot-first', { actualUsd: 4, usage: {} });
    budget.recordPilotActiveMs(86_399_000);
    budget.configure(nextCycle);
    setNow('2026-12-15T00:00:00Z');
    assert.equal(budget.summary().pilot.spentUsd, 4);
    assert.equal(budget.summary().pilot.remainingUsd, 1);
    assert.equal(budget.summary().pilot.activeMs, 86_399_000);
    assert.throws(() => budget.reserve(request('pilot-reset-would-overbook', 2)), /piloto/i);
    budget.recordPilotActiveMs(1000);
    assert.equal(budget.summary().pilot.timeExhausted, true);
    assert.equal(budget.summary().pilot.limitMs, 86_400_000);
    assert.throws(() => budget.reserve(request('pilot-time-expired', 0.1)), /tiempo|24 horas/i);
    budget.reserve(request('research-after-pilot', 1, 'research'));
    budget.configure({ pilotEnabled: false });
    budget.recordPilotActiveMs(5000);
    budget.reserve(request('life-after-pilot', 1));
    assert.equal(budget.summary().pilot.activeMs, 86_400_000);
    assert.equal(budget.summary().pilot.reservedUsd, 0);
    budget.configure({ pilotEnabled: true });
    assert.throws(() => budget.reserve(request('pilot-cannot-restart', 0.1)), /tiempo|24 horas/i);
    assert.equal(budget.summary().spentUsd, 0);
  } finally { storage.close(); }
});

test('el piloto contabiliza solo peticiones de vida admitidas durante el experimento', () => {
  const { storage, budget } = setup({ pilotEnabled: false });
  try {
    budget.reserve(request('regular-life', 3));
    budget.settle('regular-life', { actualUsd: 3, usage: {} });
    budget.recordPilotActiveMs(5000);
    assert.equal(budget.summary().pilot.activeMs, 0);
    budget.configure({ pilotEnabled: true });
    budget.reserve(request('pilot-life', 2));
    budget.settle('pilot-life', { actualUsd: 2, usage: {} });
    assert.equal(budget.summary().spentUsd, 5);
    assert.equal(budget.summary().pilot.spentUsd, 2);
    assert.equal(budget.summary().pilot.remainingUsd, 3);
    assert.equal(budget.summary().recentRequests.find(item => item.id === 'regular-life')?.isPilot, false);
    assert.equal(budget.summary().recentRequests.find(item => item.id === 'pilot-life')?.isPilot, true);
    assert.throws(() => budget.configure({ pilotLimitUsd: 1 }), /piloto/i);
  } finally { storage.close(); }
});

test('el tiempo activo del piloto persiste al reiniciar y rechaza duraciones inválidas', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ideas-pilot-time-'));
  const path = join(dir, 'budget.sqlite');
  try {
    const first = new Storage(path);
    const budget = new BudgetLedger(first, { now: () => Date.parse('2026-11-15T00:00:00Z') });
    budget.configure(cycle);
    budget.recordPilotActiveMs(1234.2);
    for (const value of [-1, NaN, Infinity]) assert.throws(() => budget.recordPilotActiveMs(value), /duración|tiempo/i);
    first.close();
    const reopened = new Storage(path);
    const restored = new BudgetLedger(reopened, { now: () => Date.parse('2026-11-15T00:00:00Z') });
    assert.equal(restored.summary().pilot.activeMs, 1235);
    assert.equal(restored.summary().spentUsd, 0);
    reopened.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('migrar el esquema anterior conserva gastos y reservas sin duplicar cargos', () => {
  const { storage, budget } = setup();
  try {
    budget.reserve(request('legacy-settled', 2));
    budget.settle('legacy-settled', { actualUsd: 1.5, usage: { input_tokens: 20 } });
    budget.reserve(request('legacy-pending', 1));
    // Reproduce the schema shipped before charge attribution and cumulative pilot accounting.
    storage.db.exec(`
      DROP INDEX budget_requests_charge_cycle;
      ALTER TABLE budget_requests DROP COLUMN charged_cycle_key;
      ALTER TABLE budget_requests DROP COLUMN charge_attribution;
      ALTER TABLE budget_requests DROP COLUMN charge_pending;
      ALTER TABLE budget_requests DROP COLUMN is_pilot;
      ALTER TABLE budget_config DROP COLUMN pilot_active_ms;
      ALTER TABLE budget_config DROP COLUMN billing_day;
    `);
    const migrated = new BudgetLedger(storage, { now: () => Date.parse('2026-11-15T00:00:00Z') });
    const summary = migrated.summary();
    assert.equal(summary.spentUsd, 1.5);
    assert.equal(summary.reservedUsd, 1);
    assert.equal(summary.pilot.spentUsd, 1.5);
    assert.equal(summary.pilot.reservedUsd, 1);
    assert.equal(summary.pilot.activeMs, 0);
    assert.equal(summary.billingDay, null);
    const settled = summary.recentRequests.find(item => item.id === 'legacy-settled');
    assert.equal(settled?.chargedCycleStart, new Date(cycle.cycleStart).toISOString());
    assert.equal(settled?.chargeAttribution, 'origin');
    assert.deepEqual(settled?.usage, { input_tokens: 20 });
    const secondMigration = new BudgetLedger(storage, { now: () => Date.parse('2026-11-15T00:00:00Z') });
    assert.equal(secondMigration.summary().spentUsd, 1.5);
    assert.equal(secondMigration.summary().reservedUsd, 1);
  } finally { storage.close(); }
});

test('las categorías y el límite global se aplican juntos y una reserva rechazada es atómica', () => {
  const { storage, budget } = setup({ pilotEnabled: false });
  try {
    budget.reserve(request('life', 55));
    assert.throws(() => budget.reserve(request('over-life', 1)), /vida|life|categoría/i);
    assert.equal(budget.summary().reservedUsd, 55);
    budget.reserve(request('research', 20, 'research'));
    budget.reserve(request('margin', 10, 'margin'));
    assert.equal(budget.summary().reservedUsd, 85);
    assert.equal(budget.summary().remainingUsd, 0);
    assert.equal(budget.summary().exhausted, true);
    assert.throws(() => budget.reserve(request('over-global', 1, 'research')), /global|presupuesto/i);
    assert.equal(budget.summary().recentRequests.length, 3);
  } finally { storage.close(); }
});

test('reserva y liquidación son idempotentes y liberar nunca elimina un gasto real', () => {
  const { storage, budget } = setup();
  try {
    budget.reserve(request('same', 2));
    budget.reserve(request('same', 2));
    assert.equal(budget.summary().reservedUsd, 2);
    assert.throws(() => budget.reserve(request('same', 3)), /identificador|distint/i);
    budget.settle('same', { actualUsd: 1.25, usage: { input_tokens: 10 } });
    budget.settle('same', { actualUsd: 1.25, usage: { input_tokens: 10 } });
    budget.release('same');
    assert.equal(budget.summary().spentUsd, 1.25);
    assert.equal(budget.summary().reservedUsd, 0);
    assert.throws(() => budget.settle('same', { actualUsd: 1.5, usage: {} }), /liquidad/i);
    budget.reserve(request('preflight', 2));
    budget.release('preflight');
    budget.release('preflight');
    assert.equal(budget.summary().reservedUsd, 0);
    assert.throws(() => budget.settle('missing', { actualUsd: 1, usage: {} }), /existe/i);
    assert.throws(() => budget.settle('preflight', { actualUsd: 1, usage: {} }), /liberad/i);
  } finally { storage.close(); }
});

test('un recibo conserva exposición y ciclo de la reserva y no sustituye filas cerradas', () => {
  const { storage, budget, setNow } = setup();
  try {
    budget.reserve(request('pending-receipt', 2, 'research'));
    const before = budget.summary();
    const receipt = { requestId: 'req_test_receipt', httpStatus: 200, cause: 'invalid_usage', usage: { input_tokens: 12, output_tokens: 3 } };
    budget.recordProviderReceipt('pending-receipt', receipt);
    const recorded = budget.summary();
    assert.deepEqual(recorded, {
      ...before,
      recentRequests: [{ ...before.recentRequests[0], usage: { providerReceipt: receipt } }],
    });

    budget.configure(nextCycle);
    setNow('2026-12-15T00:00:00Z');
    assert.equal(budget.summary().reservedUsd, 2);
    assert.equal(budget.summary().recentRequests[0].originCycleStart, '2026-11-01T00:00:00.000Z');
    assert.deepEqual(budget.summary().recentRequests[0].usage, { providerReceipt: receipt });

    budget.settle('pending-receipt', { actualUsd: .25, usage: { input_tokens: 12, output_tokens: 3 } });
    const settled = budget.summary();
    budget.recordProviderReceipt('pending-receipt', { requestId: 'req_late_receipt' });
    assert.deepEqual(budget.summary(), settled);

    budget.reserve(request('released-receipt', 1, 'research'));
    budget.release('released-receipt');
    const released = budget.summary();
    budget.recordProviderReceipt('released-receipt', receipt);
    assert.deepEqual(budget.summary(), released);
    assert.throws(() => budget.recordProviderReceipt('missing', receipt), /no existe/i);
  } finally { storage.close(); }
});

test('una liberación manual conserva la incertidumbre y permite conciliar el cargo posterior', () => {
  const { storage, budget, setNow } = setup();
  try {
    budget.reserve(request('uncertain', 2, 'research'));
    budget.reserve(request('other', 1));
    const receipt = { requestId: 'req_test_manual_release', cause: 'invalid_usage' };
    budget.recordProviderReceipt('uncertain', receipt);
    const before = budget.summary();
    assert.throws(() => budget.releaseByObserver('uncertain', '  '), /motivo/i);
    assert.throws(() => budget.releaseByObserver('missing', 'Revisión manual'), /no existe/i);
    assert.deepEqual(budget.summary(), before);

    setNow('2026-11-15T03:00:00Z');
    budget.releaseByObserver('uncertain', '  Autorización expresa con el cargo pendiente de confirmar.  ');
    const released = budget.summary();
    const row = released.recentRequests.find(item => item.id === 'uncertain')!;
    const marker = {
      actor: 'observer',
      reason: 'Autorización expresa con el cargo pendiente de confirmar.',
      releasedAt: '2026-11-15T03:00:00.000Z',
      reconciliationStatus: 'unconfirmed',
    };
    assert.equal(row.status, 'released');
    assert.equal(row.actualUsd, null);
    assert.equal(row.maxUsd, 2);
    assert.deepEqual(row.usage, { providerReceipt: receipt, observerRelease: marker });
    assert.equal(row.originCycleStart, '2026-11-01T00:00:00.000Z');
    assert.equal(released.reservedUsd, 1);
    assert.equal(released.spentUsd, 0);
    assert.equal(released.limitUsd, before.limitUsd);
    assert.deepEqual(released.recentRequests.find(item => item.id === 'other'), before.recentRequests.find(item => item.id === 'other'));
    setNow('2026-11-15T04:00:00Z');
    budget.releaseByObserver('uncertain', 'Otra pulsación del mismo control.');
    assert.deepEqual(budget.summary(), released);

    budget.reserve(request('automatic', 1, 'research'));
    budget.release('automatic');
    assert.throws(() => budget.releaseByObserver('automatic', 'Revisión de una petición ya cerrada.'), /liberada/i);
    assert.throws(() => budget.settle('automatic', { actualUsd: .25, usage: { observerRelease: marker } }), /liberada/i);

    budget.configure(nextCycle);
    setNow('2026-12-15T00:00:00Z');
    budget.settle('uncertain', { actualUsd: .25, usage: { input_tokens: 12, output_tokens: 3, observerRelease: { actor: 'replacement' }, providerReceipt: { requestId: 'replacement' } } });
    const confirmed = budget.summary();
    const settled = confirmed.recentRequests.find(item => item.id === 'uncertain')!;
    assert.equal(settled.status, 'settled');
    assert.equal(settled.actualUsd, .25);
    assert.equal(settled.originCycleStart, '2026-11-01T00:00:00.000Z');
    assert.equal(settled.chargedCycleStart, '2026-12-01T00:00:00.000Z');
    assert.deepEqual(settled.usage, {
      input_tokens: 12, output_tokens: 3, providerReceipt: receipt,
      observerRelease: { ...marker, reconciliationStatus: 'confirmed', reconciledAt: '2026-12-15T00:00:00.000Z' },
    });
    assert.equal(confirmed.spentUsd, .25);
    assert.equal(confirmed.reservedUsd, 1);
    assert.throws(() => budget.releaseByObserver('uncertain', 'Ya tiene un coste confirmado.'), /liquidada/i);
    budget.settle('uncertain', { actualUsd: .25, usage: {} });
    assert.deepEqual(budget.summary(), confirmed);
  } finally { storage.close(); }
});

test('dos conexiones comparten el límite y conservan reservas tras reiniciar', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ideas-budget-'));
  const path = join(dir, 'budget.sqlite');
  try {
    const first = new Storage(path);
    const firstBudget = new BudgetLedger(first, { now: () => Date.parse('2026-11-15T00:00:00Z') });
    firstBudget.configure(cycle);
    const second = new Storage(path);
    const secondBudget = new BudgetLedger(second, { now: () => Date.parse('2026-11-15T00:00:00Z') });
    firstBudget.reserve(request('first', 4));
    assert.throws(() => secondBudget.reserve(request('second', 2)), /piloto/i);
    assert.equal(secondBudget.summary().reservedUsd, 4);
    secondBudget.reserve(request('second', 1));
    first.close();
    second.close();
    const reopened = new Storage(path);
    const reopenedBudget = new BudgetLedger(reopened);
    assert.equal(reopenedBudget.summary().reservedUsd, 5);
    assert.equal(reopenedBudget.summary().recentRequests.length, 2);
    reopened.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('dos workers renuevan a la vez sin sobrepasar el piloto compartido', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ideas-budget-concurrent-'));
  const path = join(dir, 'budget.sqlite');
  const storage = new Storage(path);
  new BudgetLedger(storage, { now: () => Date.parse('2026-11-15T12:00:00Z') }).configure({ billingDay: 16 });
  storage.close();
  const workers: Worker[] = [];
  try {
    const ready: Promise<void>[] = [];
    const results: Promise<{ ok: boolean; error?: string }>[] = [];
    for (const id of ['left', 'right']) {
      const worker = new Worker(`
        const { parentPort, workerData } = require('node:worker_threads');
        (async () => {
          const { Storage } = await import(workerData.storageModule);
          const { BudgetLedger } = await import(workerData.budgetModule);
          const storage = new Storage(workerData.path);
          const budget = new BudgetLedger(storage, { now: () => Date.parse('2026-11-16T00:00:00Z') });
          parentPort.once('message', () => {
            try {
              budget.reserve({ id: workerData.id, category: 'life', maxUsd: 3, model: 'test', purpose: 'concurrencia' });
              parentPort.postMessage({ ok: true });
            } catch (error) {
              parentPort.postMessage({ ok: false, error: error.message });
            } finally {
              storage.close();
              parentPort.close();
            }
          });
          parentPort.postMessage({ ready: true });
        })().catch(error => { throw error; });
      `, {
        eval: true,
        workerData: {
          path, id,
          storageModule: new URL('../src/storage.ts', import.meta.url).href,
          budgetModule: new URL('../src/budget.ts', import.meta.url).href,
        },
      });
      workers.push(worker);
      ready.push(new Promise((resolve, reject) => {
        worker.on('message', message => { if (message.ready) resolve(); });
        worker.once('error', reject);
      }));
      results.push(new Promise((resolve, reject) => {
        worker.on('message', message => { if ('ok' in message) resolve(message); });
        worker.once('error', reject);
      }));
    }
    await Promise.all(ready);
    for (const worker of workers) worker.postMessage('reserve');
    const outcome = await Promise.all(results);
    assert.equal(outcome.filter(result => result.ok).length, 1);
    assert.match(outcome.find(result => !result.ok)?.error ?? '', /piloto/i);
    const reopened = new Storage(path);
    const current = new BudgetLedger(reopened, { now: () => Date.parse('2026-11-16T00:00:00Z') }).summary();
    assert.equal(current.reservedUsd, 3);
    assert.equal(current.cycleStart, '2026-11-16T00:00:00.000Z');
    assert.equal(reopened.db.prepare('SELECT count(*) AS count FROM budget_cycles').get()?.count, 2);
    reopened.close();
  } finally {
    await Promise.all(workers.map(worker => worker.terminate()));
    rmSync(dir, { recursive: true, force: true });
  }
});

test('renovar conserva exposición: cargos tardíos cargan al actual y conservan el origen', () => {
  const { storage, budget, setNow } = setup({ pilotEnabled: false });
  try {
    budget.reserve(request('old-settled', 40));
    budget.settle('old-settled', { actualUsd: 40, usage: {} });
    budget.reserve(request('unresolved', 10));
    budget.configure(nextCycle);
    setNow('2026-12-15T00:00:00Z');
    assert.equal(budget.summary().spentUsd, 0);
    assert.equal(budget.summary().reservedUsd, 10);
    assert.equal(budget.summary().remainingUsd, 75);
    assert.throws(() => budget.reserve(request('new-over', 46)), /categoría/i);
    budget.reserve(request('new', 45));
    budget.settle('unresolved', { actualUsd: 8, usage: {} });
    assert.equal(budget.summary().spentUsd, 8);
    assert.equal(budget.summary().reservedUsd, 45);
    assert.equal(budget.summary().remainingUsd, 32);
    assert.throws(() => budget.reserve(request('late-charge-was-not-free', 3)), /categoría/i);
    const old = budget.summary().recentRequests.find(item => item.id === 'unresolved');
    assert.equal(old?.cycleStart, new Date(cycle.cycleStart).toISOString());
    assert.equal(old?.originCycleStart, new Date(cycle.cycleStart).toISOString());
    assert.equal(old?.chargedCycleStart, new Date(nextCycle.cycleStart).toISOString());
    assert.equal(old?.chargeAttribution, 'current_conservative');
    assert.equal(old?.actualUsd, 8);
    budget.settle('unresolved', { actualUsd: 8, usage: {} });
    assert.equal(budget.summary().spentUsd, 8);
  } finally { storage.close(); }
});

test('liquidar tras vencimiento sin renovar imputa el gasto una sola vez al primer ciclo válido', () => {
  const { storage, budget, setNow } = setup();
  try {
    budget.reserve(request('expired-pending', 4));
    setNow('2026-12-02T00:00:00Z');
    budget.settle('expired-pending', { actualUsd: 3, usage: {} });
    budget.configure(nextCycle);
    assert.equal(budget.summary().spentUsd, 3);
    assert.equal(budget.summary().remainingUsd, 82);
    assert.equal(budget.summary().recentRequests[0].chargeAttribution, 'expired_conservative');
    assert.equal(budget.summary().recentRequests[0].chargePending, false);
    assert.equal(budget.summary().recentRequests[0].chargedCycleStart, new Date(nextCycle.cycleStart).toISOString());
    assert.throws(() => budget.reserve(request('would-overbook-pilot', 3)), /piloto/i);
    setNow('2027-01-16T00:00:00Z');
    budget.configure({ cycleStart: '2027-01-01', cycleEnd: '2027-02-01' });
    assert.equal(budget.summary().spentUsd, 0);
    setNow('2027-02-16T00:00:00Z');
    budget.configure({ cycleStart: '2027-02-01', cycleEnd: '2027-03-01' });
    assert.equal(budget.summary().spentUsd, 0);
  } finally { storage.close(); }
});

test('las reservas programadas comparten el tope de captación y dejan margen de investigación tras admitirlas', async () => {
  const { storage, budget } = setup({ pilotEnabled: false, allocations: { life: 30, research: 45, margin: 10 } });
  try {
    await budget.withOperation({ operationId: 'daily', phase: 'capture', capUsd: 1, researchFloorPercent: 25 }, async () => {
      budget.reserve(request('primera', 0.6));
      await Promise.resolve();
      assert.throws(() => budget.reserve(request('paralela', 0.6)), /tope.*1,00/);
      budget.settle('primera', { actualUsd: 0.6, usage: {} });
      assert.throws(() => budget.reserve(request('continuación', 0.6)), /tope.*1,00/);
      budget.reserve(request('segunda', 0.4));
      budget.settle('segunda', { actualUsd: 0.35, usage: {} });
    });
    budget.reserve(request('manual', 33.25, 'research'));
    budget.settle('manual', { actualUsd: 33.25, usage: {} });
    budget.withOperation({ operationId: 'ficha', groupId: 'daily', phase: 'auto_research', researchFloorPercent: 25 }, () => {
      assert.throws(() => budget.reserve(request('automática fuera', 0.6, 'research')), /reserva.*11,25/);
      budget.reserve(request('automática dentro', 0.5, 'research'));
      budget.settle('automática dentro', { actualUsd: 0.2, usage: {} });
    });
    assert.deepEqual(budget.operationCost('daily'), { knownUsd: 1.15, reservedUsd: 0, byPhase: {
      capture: { knownUsd: 0.95, reservedUsd: 0 }, auto_research: { knownUsd: 0.2, reservedUsd: 0 },
    } });
    assert.equal(budget.summary().limitUsd, 85);
    assert.equal(budget.summary().categories.research.remainingUsd, 11.55);
  } finally { storage.close(); }
});

test('al recuperar, solo se liberan peticiones sin enviar y se conserva el identificador de proveedor', () => {
  const { storage, budget } = setup();
  try {
    budget.reserve({ ...request('preparada', 0.6), trackDispatch: true });
    budget.reserve({ ...request('enviada', 0.6), trackDispatch: true });
    budget.markDispatched('enviada');
    budget.recordProviderHeader('enviada', { requestId: 'req_a0001', httpStatus: 200, model: 'test-model' });
    budget.reserve(request('antigua', 0.25));
    assert.equal(budget.uncertainReservations().length, 0);
    budget.recoverInterrupted();
    budget.recoverInterrupted();
    assert.equal(budget.summary().reservedUsd, 0.85);
    assert.deepEqual(budget.uncertainReservations().map(entry => [entry.id, entry.cause, entry.requestId]),
      [['antigua', 'interrupted', null], ['enviada', 'interrupted', 'req_a0001']]);
    budget.reconcile('enviada', 0.2, 'Importe verificado en el proveedor.');
    assert.equal(budget.summary().reservedUsd, 0.25);
    assert.equal(budget.summary().spentUsd, 0.2);
    assert.throws(() => budget.reconcile('enviada', 0.2, 'Ya conciliado.'), /reserva conciliable/);
  } finally { storage.close(); }
});

test('el sobrecoste real se conserva y pausa nuevas peticiones, incluso si llega en otro ciclo', () => {
  const { storage, budget, setNow } = setup();
  try {
    budget.reserve(request('unexpected', 1));
    budget.configure(nextCycle);
    setNow('2026-12-15T00:00:00Z');
    budget.settle('unexpected', { actualUsd: 90, usage: { uncertain: false } });
    const summary = budget.summary();
    assert.equal(summary.paused, true);
    assert.equal(summary.exhausted, true);
    assert.match(summary.blockedReason ?? '', /reserva|sobrecoste/i);
    assert.equal(summary.recentRequests[0].actualUsd, 90);
    assert.equal(summary.recentRequests[0].underReserved, true);
    assert.throws(() => budget.reserve(request('no-more', 0.01)), /pausad|sobrecoste|reserva/i);
    assert.throws(() => budget.configure({}), /límite global/i);
    assert.equal(budget.summary().paused, true);
  } finally { storage.close(); }
});

test('un cargo real por encima de todos los límites se registra completo y nunca da saldo negativo', () => {
  const { storage, budget } = setup();
  try {
    budget.reserve(request('large', 1));
    budget.settle('large', { actualUsd: 90, usage: {} });
    const summary = budget.summary();
    assert.equal(summary.spentUsd, 90);
    assert.equal(summary.remainingUsd, 0);
    assert.equal(summary.categories.life.spentUsd, 90);
    assert.equal(summary.categories.life.remainingUsd, 0);
    assert.equal(summary.pilot.remainingUsd, 0);
    assert.equal(summary.paused, true);
    assert.equal(summary.exhausted, true);
    assert.throws(() => budget.reserve(request('research-after-overrun', 1, 'research')), /pausad/i);
  } finally { storage.close(); }
});

test('cambiar solamente una fecha no reinicia el gasto del ciclo actual', () => {
  const { storage, budget } = setup();
  try {
    budget.reserve(request('spent', 5));
    budget.settle('spent', { actualUsd: 5, usage: {} });
    assert.throws(() => budget.configure({ cycleEnd: '2026-12-02T00:00:00Z' }), /solapad|ciclo actual/i);
    assert.equal(budget.summary().spentUsd, 5);
    assert.equal(budget.summary().cycleEnd, new Date(cycle.cycleEnd).toISOString());
  } finally { storage.close(); }
});

test('no reduce límites por debajo de gastos y reservas, ni acepta cifras o fechas inválidas', () => {
  const { storage, budget } = setup({ pilotEnabled: false });
  try {
    budget.reserve(request('obligation', 50));
    assert.throws(() => budget.configure({ limitUsd: 49 }), /límite|distribución/i);
    assert.throws(() => budget.configure({ allocations: { life: 49, research: 20, margin: 10 } }), /reservas|compromet/i);
    budget.configure({ pilotEnabled: true });
    assert.equal(budget.summary().pilot.spentUsd, 0);
    for (const value of [NaN, Infinity, -1]) {
      assert.throws(() => budget.reserve(request('bad', value)), /importe|finito|positivo/i);
      assert.throws(() => budget.configure({ limitUsd: value }), /importe|finito|negativo/i);
    }
    assert.throws(() => budget.configure({ cycleStart: 'invalid' }), /fecha/i);
    assert.throws(() => budget.configure({ cycleStart: cycle.cycleEnd }), /posterior|fecha/i);
    assert.throws(() => budget.configure({ allocations: { life: 56, research: 20, margin: 10 } }), /distribución|asignaciones/i);
    assert.equal(budget.summary().reservedUsd, 50);
    assert.equal(budget.summary().categories.life.limitUsd, 55);
  } finally { storage.close(); }
});

test('los importes fraccionarios redondean reservas hacia arriba sin permitir exposición oculta', () => {
  const { storage, budget } = setup();
  try {
    budget.reserve(request('tiny', 0.0000001));
    assert.equal(budget.summary().reservedUsd, 0.000001);
    budget.settle('tiny', { actualUsd: 0.0000001, usage: {} });
    assert.equal(budget.summary().spentUsd, 0.000001);
    assert.equal(budget.summary().reservedUsd, 0);
    assert.equal(budget.summary().paused, false);
  } finally { storage.close(); }
});

test('errores en uso conservan la reserva y una transacción ajena no se confirma por accidente', () => {
  const { storage, budget } = setup();
  try {
    budget.reserve(request('unknown', 2));
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    assert.throws(() => budget.settle('unknown', { actualUsd: 1, usage: circular }), /uso|JSON/i);
    assert.throws(() => budget.recordProviderReceipt('unknown', circular), /uso|JSON/i);
    assert.equal(budget.summary().reservedUsd, 2);
    storage.db.exec('BEGIN');
    assert.throws(() => budget.reserve(request('nested', 1)), /transacción/i);
    assert.equal(storage.db.isTransaction, true);
    storage.db.exec('ROLLBACK');
    assert.equal(budget.summary().reservedUsd, 2);
  } finally { storage.close(); }
});

test('activar mensual del 16 al 16 conserva el ciclo, gasto, reservas y piloto actuales', () => {
  const storage = new Storage(':memory:');
  const budget = new BudgetLedger(storage, { now: () => Date.parse('2026-11-11T12:00:00Z') });
  try {
    budget.configure({ cycleStart: '2026-10-16', cycleEnd: '2026-11-16' });
    budget.reserve(request('already-spent', 1));
    budget.settle('already-spent', { actualUsd: 0.75, usage: {} });
    budget.reserve(request('pending', 2));
    budget.recordPilotActiveMs(3456);
    const previous = budget.summary();
    budget.configure({ billingDay: 16 });
    budget.configure({ billingDay: 16 });
    const current = budget.summary();
    assert.equal(current.billingDay, 16);
    assert.equal(current.cycleStart, previous.cycleStart);
    assert.equal(current.cycleEnd, previous.cycleEnd);
    assert.equal(current.spentUsd, previous.spentUsd);
    assert.equal(current.reservedUsd, previous.reservedUsd);
    assert.deepEqual(current.pilot, previous.pilot);
    assert.equal(storage.db.prepare('SELECT count(*) AS count FROM budget_cycles').get()?.count, 1);
    assert.equal(current.limitUsd, 85);
    assert.equal(current.categories.life.limitUsd, 55);
  } finally { storage.close(); }
});

test('renueva exactamente el día mensual y conserva reservas, cargos tardíos y el piloto acumulado', () => {
  const storage = new Storage(':memory:');
  let now = Date.parse('2026-11-15T23:59:59.999Z');
  const budget = new BudgetLedger(storage, { now: () => now });
  try {
    budget.configure({ billingDay: 16 });
    budget.reserve(request('old-paid', 1));
    budget.settle('old-paid', { actualUsd: 1, usage: {} });
    budget.reserve(request('late', 3));
    budget.recordPilotActiveMs(1234);
    assert.equal(budget.summary().cycleStart, '2026-10-16T00:00:00.000Z');
    now += 1;
    // Settlement itself must renew without a preceding summary or configure call.
    budget.settle('late', { actualUsd: 2, usage: {} });
    const current = budget.summary();
    assert.equal(current.cycleStart, '2026-11-16T00:00:00.000Z');
    assert.equal(current.cycleEnd, '2026-12-16T00:00:00.000Z');
    assert.equal(current.spentUsd, 2);
    assert.equal(current.pilot.spentUsd, 3);
    assert.equal(current.pilot.activeMs, 1234);
    const late = current.recentRequests.find(item => item.id === 'late');
    assert.equal(late?.originCycleStart, '2026-10-16T00:00:00.000Z');
    assert.equal(late?.chargedCycleStart, current.cycleStart);
    assert.equal(late?.chargeAttribution, 'current_conservative');
    budget.reserve(request('complete-pilot', 2));
    assert.throws(() => budget.reserve(request('no-pilot-reset', 0.01)), /piloto/i);
    now = Date.parse('2027-03-20T00:00:00Z');
    const later = budget.summary();
    assert.equal(later.cycleStart, '2027-03-16T00:00:00.000Z');
    assert.equal(later.reservedUsd, 2);
    assert.equal(later.pilot.spentUsd, 3);
    assert.equal(later.pilot.activeMs, 1234);
    assert.equal(storage.db.prepare('SELECT count(*) AS count FROM budget_cycles').get()?.count, 3);
  } finally { storage.close(); }
});

test('reservar renueva sin consultar el panel y conserva el límite mensual compartido', () => {
  const storage = new Storage(':memory:');
  let now = Date.parse('2026-11-15T12:00:00Z');
  const budget = new BudgetLedger(storage, { now: () => now });
  try {
    budget.configure({ billingDay: 16, pilotEnabled: false });
    budget.reserve(request('last-month', 50));
    budget.settle('last-month', { actualUsd: 50, usage: {} });
    budget.reserve(request('uncertain', 5));
    now = Date.parse('2026-11-16T00:00:00Z');
    budget.reserve(request('current-month', 50));
    assert.throws(() => budget.reserve(request('over-life', 0.01)), /categoría/i);
    const summary = budget.summary();
    assert.equal(summary.spentUsd, 0);
    assert.equal(summary.reservedUsd, 55);
    assert.equal(summary.pilot.enabled, false);
    assert.equal(summary.recentRequests.find(item => item.id === 'current-month')?.cycleStart, '2026-11-16T00:00:00.000Z');
    // Moving the wall clock back must not reopen the old allowance.
    now = Date.parse('2026-11-15T12:00:00Z');
    assert.equal(budget.summary().cycleStart, '2026-11-16T00:00:00.000Z');
    assert.equal(budget.summary().cycleActive, false);
    assert.throws(() => budget.reserve(request('clock-back', 0.01)), /ciclo/i);
  } finally { storage.close(); }
});

test('el día 31 usa el último día de meses cortos y vuelve al 31 cuando existe', () => {
  const storage = new Storage(':memory:');
  let now = Date.parse('2027-01-31T00:00:00Z');
  const budget = new BudgetLedger(storage, { now: () => now });
  try {
    budget.configure({ billingDay: 31 });
    assert.equal(budget.summary().cycleEnd, '2027-02-28T00:00:00.000Z');
    now = Date.parse('2027-02-28T00:00:00Z');
    assert.equal(budget.summary().cycleStart, '2027-02-28T00:00:00.000Z');
    assert.equal(budget.summary().cycleEnd, '2027-03-31T00:00:00.000Z');
    now = Date.parse('2027-12-31T00:00:00Z');
    assert.equal(budget.summary().cycleEnd, '2028-01-31T00:00:00.000Z');
    now = Date.parse('2028-02-28T23:59:59Z');
    assert.equal(budget.summary().cycleStart, '2028-01-31T00:00:00.000Z');
    assert.equal(budget.summary().cycleEnd, '2028-02-29T00:00:00.000Z');
    now = Date.parse('2028-02-29T00:00:00Z');
    assert.equal(budget.summary().cycleEnd, '2028-03-31T00:00:00.000Z');
  } finally { storage.close(); }
});

test('validar el día mensual no permite borrar gasto cambiando el ciclo vigente', () => {
  const { storage, budget } = setup();
  try {
    budget.reserve(request('spent-before-recurring', 4));
    budget.settle('spent-before-recurring', { actualUsd: 4, usage: {} });
    for (const billingDay of [0, 32, 1.5, NaN, Infinity, '16']) {
      assert.throws(() => budget.configure({ billingDay } as any), /día|entero/i);
    }
    assert.throws(() => budget.configure({ billingDay: 16 }), /solapad|ciclo actual/i);
    assert.throws(() => budget.configure({ billingDay: 1, ...cycle }), /mensual|fijas/i);
    assert.equal(budget.summary().spentUsd, 4);
    assert.equal(budget.summary().billingDay, null);
    budget.configure({ billingDay: 1 });
    budget.configure({ ...cycle });
    assert.equal(budget.summary().billingDay, null);
    assert.equal(budget.summary().spentUsd, 4);
  } finally { storage.close(); }
});

test('la renovación mensual persiste y dos conexiones no crean ciclos ni reservas duplicados', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ideas-monthly-'));
  const path = join(dir, 'budget.sqlite');
  let now = Date.parse('2026-11-15T12:00:00Z');
  const first = new Storage(path);
  const second = new Storage(path);
  try {
    const left = new BudgetLedger(first, { now: () => now });
    left.configure({ billingDay: 16 });
    left.reserve(request('carry-pilot', 2));
    left.recordPilotActiveMs(7000);
    const right = new BudgetLedger(second, { now: () => now });
    assert.equal(right.summary().billingDay, 16);
    now = Date.parse('2026-11-16T00:00:00Z');
    left.reserve(request('new-left', 2));
    assert.throws(() => right.reserve(request('new-right', 2)), /piloto/i);
    assert.equal(right.summary().reservedUsd, 4);
    assert.equal(right.summary().pilot.activeMs, 7000);
    assert.equal(first.db.prepare('SELECT count(*) AS count FROM budget_cycles').get()?.count, 2);
    const reopened = new Storage(path);
    try {
      const restored = new BudgetLedger(reopened, { now: () => now });
      assert.equal(restored.summary().billingDay, 16);
      assert.equal(restored.summary().reservedUsd, 4);
      assert.equal(restored.summary().cycleStart, '2026-11-16T00:00:00.000Z');
      restored.configure({ billingDay: null });
      now = Date.parse('2026-12-16T00:00:00Z');
      assert.equal(restored.summary().cycleActive, false);
      assert.equal(restored.summary().billingDay, null);
      assert.equal(restored.summary().reservedUsd, 4);
    } finally { reopened.close(); }
  } finally {
    first.close(); second.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('una liberación histórica sigue conciliable y el coste cero explícito cierra la revisión', () => {
  const { storage, budget } = setup();
  try {
    budget.reserve(request('olvidada', 2, 'research'));
    budget.recordProviderReceipt('olvidada', { cause: 'missing_usage', requestId: 'req_abc' });
    budget.releaseByObserver('olvidada', 'Pendiente del extracto del proveedor.');
    budget.reserve(request('no-enviada', 1));
    budget.release('no-enviada');
    assert.equal(budget.summary().reservedUsd, 0);
    assert.deepEqual(budget.uncertainReservations(), []);
    assert.deepEqual(budget.unconfirmedReleases().map(r => [r.id, r.requestId, r.released, r.cycleStart]),
      [['olvidada', 'req_abc', true, '2026-11-01T00:00:00.000Z']]);
    assert.throws(() => budget.reconcile('no-enviada', 0, 'No enviada.'), /reserva conciliable/);
    budget.reconcile('olvidada', 0, 'Sin cargo, comprobado en el extracto.');
    assert.deepEqual(budget.unconfirmedReleases(), []);
    const settled = budget.summary().recentRequests.find(row => row.id === 'olvidada')!;
    assert.equal(settled.actualUsd, 0);
    assert.equal(settled.status, 'settled');
    assert.equal((settled.usage?.observerRelease as any)?.reconciliationStatus, 'confirmed');
  } finally { storage.close(); }
});
