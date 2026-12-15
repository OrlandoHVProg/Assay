import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ClaudeClient } from '../src/claude.ts';
import { createApplication } from '../src/server.ts';
import { caseVersion, projectWorld, searchOpportunities, waitingCondition } from '../src/panel-state.ts';
import { citationConcern } from '../src/research-evidence.ts';
import { nextStep } from '../public/decisions.js';
import { renderContrast } from '../public/contrast.js';
import type { Opportunity, WorldState } from '../src/simulation/types.ts';

function fixture(): Opportunity {
  return {
    id: 'shift-swap', title: 'Intercambiar turnos', problem: 'Falla al intercambiar turnos', status: 'candidate',
    confidenceLabel: 'Señal real', synthetic: false, limitations: [], createdAt: 1, updatedAt: 1,
    agentIds: [], evidenceIds: [], researchRevision: 'rev1', resolutionSuggested: true,
    provenance: { initial: false, intervention: false, execution: false, realSignal: true },
    research: { recommendation: 'resolved', summary: 'Funciona en el escritorio.', nextTest: 'Comprobar el teléfono',
      alternatives: [{ name: 'Turnario', fit: 'Los fines de semana', limitations: 'Requiere una suscripción', complaints: ['No tiene historial'] }] },
  };
}

test('la bandeja conserva una condición al mantener abierta la ficha, hasta cambiar la evidencia o la decisión', () => {
  const card = fixture();
  const summary = (view: 'signals' | 'opportunities') =>
    projectWorld({ opportunities: [card], agents: [] } as unknown as WorldState, view).opportunities[0];
  const before = caseVersion(card);
  card.resolutionSuggested = false;
  card.reviewHistory = [{ kind: 'resolution_kept', condition: 'Verificar <proveedor>', realTime: 50, researchRevision: 'rev1' }];
  const after = caseVersion(card);
  assert.notEqual(before, after);
  const condition = waitingCondition(card);
  assert.equal(condition, 'Verificar <proveedor>');
  assert.match(renderContrast({ ...card, waitingCondition: condition }), /Verificar &lt;proveedor&gt;/);
  for (const view of ['opportunities', 'signals'] as const) {
    const row = summary(view);
    assert.equal(nextStep(row), 'En espera');
    assert.doesNotMatch(JSON.stringify(row), /proveedor/);
  }
  assert.equal(searchOpportunities([card], 'proveedor').length, 0);
  assert.equal(searchOpportunities([card], 'turnario suscripcion telefono escritorio semana historial')[0]?.id, card.id);
  for (const change of [{ signalsUpdatedAt: 51 }, { researchRevision: 'rev2' }, { status: 'dismissed' },
    { contrastTests: [{ createdAt: 51 }] }, { reviewHistory: [{ kind: 'interview_review' }] }]) {
    assert.equal(waitingCondition({ ...card, ...change } as Opportunity), undefined);
  }
});

test('dos pestañas con la misma versión no pueden sobrescribir decisiones ni gastar tras un cambio', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'assay-dossier-test-'));
  const calls: string[] = [];
  const app = await createApplication({ dataDir, tickEnabled: false, openCli: { path: null },
    clientFactory: options => new ClaudeClient({ ...options, fetchImpl: async () => {
      calls.push('provider');
      throw new Error('No procede.');
    } }),
    fetchImpl: async () => { throw new Error('No se permiten solicitudes externas.'); } });
  try {
    await app.engine.control({ action: 'pause' });
    await app.engine.mutate(world => world.opportunities.push(fixture()));
    const address = await app.listen(0);
    const settings = await fetch(address + '/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ apiKey: 'sk-ant-synthetic-value-only', billingDay: 16, pilotEnabled: false }) });
    assert.equal(settings.status, 200);
    const url = address + '/api/opportunities/shift-swap';
    const read = async () => (await (await fetch(url)).json()).card;
    const before = await read();
    const write = (action: string, patch: object) => fetch(url + '/' + action + '?brief=1', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ caseVersion: before.caseVersion, ...patch }),
    });
    const decisions = await Promise.all(['primera', 'segunda'].map(note => write('interview-review', { ready: false, note })));
    assert.deepEqual(decisions.map(item => item.status).sort(), [200, 400]);
    const winner = decisions.findIndex(item => item.status === 200);
    assert.deepEqual(await decisions[winner].json(), { saved: true });
    const after = await read();
    assert.equal(after.reviewHistory.length, 1);
    assert.equal(after.interviewReview.note, ['primera', 'segunda'][winner]);
    assert.notEqual(before.caseVersion, after.caseVersion);
    for (const action of ['dismiss', 'keep', 'research', 'related']) {
      const response = await write(action, { reason: 'Una ficha antigua' });
      assert.equal(response.status, 400);
      assert.match(await response.text(), /ficha cambió/);
    }
    assert.equal((await read()).caseVersion, after.caseVersion);
    for (const view of ['signals', 'opportunities'] as const) {
      const world = projectWorld(app.engine.getState(), view);
      assert.doesNotMatch(JSON.stringify(world.opportunities), /primera|segunda/);
    }
    assert.deepEqual(await (await write('keep', { caseVersion: after.caseVersion, condition: 'Otra reseña' })).json(), { saved: true });
    assert.equal((await read()).waitingCondition, 'Otra reseña');
    const invalidQuote = await fetch(url + '/research/quote');
    assert.equal(invalidQuote.status, 400);
    assert.deepEqual(calls, []);
  } finally {
    await app.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('las menciones incidentales del tema y las negaciones de otra función no respaldan el veredicto', () => {
  const topic = { title: 'Menú semanal', problem: 'Generar menús según la despensa', nicheId: 'modo-oscuro' };
  const criterion = 'Elegir el modo oscuro';
  for (const kind of ['covered', 'gap'] as const) {
    const quote = 'En el menú semanal ' + (kind === 'gap' ? 'no ' : '') + 'se puede elegir el modo oscuro.';
    assert.ok(citationConcern(kind, quote, criterion, quote, topic));
  }
  assert.equal(citationConcern('gap', 'No se puede generar un menú semanal.', 'Generar menú semanal', undefined, topic), '');
  const task = 'Intercambiar turnos';
  for (const quote of [
    'Puedes intercambiar turnos, no puedes exportar calendarios.',
    'Puedes intercambiar turnos y no puedes exportar calendarios.',
    'No es cierto que no puedas intercambiar turnos.',
  ]) assert.ok(citationConcern('gap', quote, task), quote);
  assert.equal(citationConcern('gap', 'Puedes exportar calendarios, no puedes intercambiar turnos.', task), '');
});
