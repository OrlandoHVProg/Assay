import { prototypeScenario } from './stage-fixtures.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, stat, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { allowedOrigins, createApplication } from '../src/server.ts';
import { canAutoInvestigate } from '../src/opportunities.ts';
import { ACTION_KINDS } from '../src/simulation/engine.ts';
import { ANTHROPIC_API_VERSION, ClaudeClient } from '../src/claude.ts';

// This machine may have OpenCLI installed, which makes Reddit available without credentials: no test depends on it.
process.env.ASSAY_OPENCLI_PATH = '/nonexistent/assay-tests/opencli';

async function fixture(t: any, options: any = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'ideas-http-'));
  const app = await createApplication({ dataDir: directory, tickEnabled: false, ...options });
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  // Exercise the actual Node request handler without opening a socket. This works
  // in restricted development environments as well as on the user's Mac.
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
      end(value?: string | Buffer) {
        const text = value === undefined ? '' : value.toString();
        accept({ status: this.status, headers: new Headers(this.headers), json: async () => JSON.parse(text), text: async () => text });
      },
    };
    const running = app.handler(incoming, outgoing);
    incoming.end(init.body || '');
    const result = await complete; await running; return result;
  };
  const post = async (path: string, body: unknown, headers: Record<string, string> = {}) => {
    const response = await request(path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() as any };
  };
  return { app, request, post, directory };
}

test('el ritmo reciente incluye una espera en curso y se reinicia al cambiar controles', async t => {
  let now = Date.parse('2026-11-11T09:00:00Z');
  const { app, post } = await fixture(t, { now: () => now });
  const start = app.engine.getState().simTime;
  await app.engine.mutate(world => {
    for (const resident of world.agents) resident.nextDecisionAt = start + (resident.id === 'lucia' ? 144_000 : 600_000);
  });
  let finish!: () => void;
  let entered!: () => void;
  const waiting = new Promise<void>(resolve => { entered = resolve; });
  const response = new Promise<void>(resolve => { finish = resolve; });
  app.engine.setDecisionProvider(async () => {
    entered();
    await response;
    return { kind: 'wait', minutes: 15 };
  });
  app.engine.control({ action: 'mode', mode: 'claude' });
  assert.equal((await post('/api/control', { action: 'speed', speed: 48 })).body.system.effectiveSpeed, null);
  now += 3_000;
  assert.equal(app.snapshot().system.effectiveSpeed, 0);
  const pending = app.engine.tick(now);
  await waiting;
  try {
    assert.equal(app.snapshot().system.effectiveSpeed, 0);
    now += 1_000;
    assert.equal(app.snapshot().system.effectiveSpeed, 36);
    now += 5_000;
    assert.equal(app.snapshot().system.effectiveSpeed, 16);
  } finally {
    finish();
    await pending;
  }
  assert.equal((await post('/api/control', { action: 'speed', speed: 12 })).body.system.effectiveSpeed, null);
  assert.equal((await post('/api/control', { action: 'pause' })).body.system.effectiveSpeed, 0);
});

test('la decisión cotidiana envía contexto compacto y conserva las memorias completas', async t => {
  let now = Date.parse('2026-11-11T09:00:00Z');
  const calls: any[] = [];
  const { app, post } = await fixture(t, { now: () => now, clientFactory: () => ({
    setModels() {},
    async complete(input: any) {
      calls.push(input);
      const text = JSON.stringify({ kind: 'note', minutes: 5, payload: [
        { key: 'text', value: 'Ideas para dibujar' }, { key: 'text', value: 'Ideas para dibujar' },
      ] });
      return { text, sources: [], usage: {}, costUsd: 0 };
    },
  }) });
  await post('/api/settings', { apiKey: 'sk-ant-only-fake-test-key', billingCycleStart: '2026-11-01', billingCycleEnd: '2026-12-01' });
  await app.engine.mutate(world => {
    for (const resident of world.agents) resident.nextDecisionAt = world.simTime + (resident.id === 'lucia' ? 0 : 600_000);
    const lucia = world.agents.find(resident => resident.id === 'lucia')!;
    for (let index = 0; index < 8; index++) lucia.memories.push({
      id: `memory-test-${index}`, eventId: `event-test-${index}`, kind: 'observed', text: `Recuerdo ${index}: ${'contenido '.repeat(50)}`, simTime: world.simTime,
    });
  });
  assert.equal((await post('/api/control', { action: 'mode', mode: 'claude' })).status, 200);
  await app.engine.tick(now += 3_000);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].maxTokens, 768);
  assert.equal(calls[0].directAnswer, true);
  const context = JSON.parse(calls[0].messages[0].content);
  assert.equal(context.resident.id, 'lucia');
  assert.equal(context.memories.length, 4);
  assert.ok(context.memories.every((memory: any) => memory.text.length <= 250));
  assert.ok(context.actionsAvailable.some((action: any) => action.kind === 'travel'));
  const schema = calls[0].outputSchema;
  assert.equal(schema.type, 'object');
  assert.equal(schema.additionalProperties, false);
  assert.deepEqual([...schema.required].sort(), ['kind', 'minutes', 'payload']);
  assert.deepEqual(schema.properties.kind.enum, ACTION_KINDS);
  assert.ok(!context.actionsAvailable.some((action: any) => action.kind === 'work'));
  assert.equal(schema.properties.minutes.type, 'integer');
  assert.equal(schema.properties.destination.type, 'string');
  assert.equal(schema.properties.payload.type, 'array');
  assert.equal(schema.properties.payload.items.additionalProperties, false);
  assert.deepEqual(schema.properties.payload.items.required, ['key', 'value']);
  assert.match(context.localTime, /2026/);
  assert.equal(typeof context.environment.weather.label, 'string');
  assert.ok(context.leisureOptions.length > 0);
  const lucia = app.engine.getState().agents.find(resident => resident.id === 'lucia')!;
  assert.ok(lucia.memories.some(memory => memory.id === 'memory-test-0' && memory.text.length > 250));
  assert.ok(lucia.notes.some(note => note.text === 'Ideas para dibujar'));
});

test('un turno cotidiano cobrado y sin JSON se resuelve localmente sin repetir la llamada', async t => {
  let now = Date.parse('2026-11-11T09:00:00Z');
  const decisions: { decisionId: string; simTime: number }[] = [];
  const { app, post } = await fixture(t, { now: () => now, clientFactory: ({ ledger }) => ({
    setModels() {},
    async complete(input: any) {
      const { decisionId, simTime } = JSON.parse(input.messages[0].content);
      decisions.push({ decisionId, simTime });
      const id = `test-claude-${decisions.length}`;
      const costUsd = 0.001;
      const usage = { input_tokens: 3000, output_tokens: 120, stop_reason: 'end_turn' };
      ledger.reserve({ id, category: 'life', model: input.model, purpose: input.purpose, maxUsd: 0.002 });
      ledger.settle(id, { actualUsd: costUsd, usage });
      const text = decisions.length === 1 ? 'Voy a esperar unos minutos.' : JSON.stringify({ kind: 'wait', minutes: 120, payload: [] });
      return { text, sources: [], usage, costUsd };
    },
  }) });
  assert.equal((await post('/api/settings', { apiKey: 'sk-ant-only-fake-test-key', billingCycleStart: '2026-11-01', billingCycleEnd: '2026-12-01' })).status, 200);
  const start = app.engine.getState().simTime;
  await app.engine.mutate(world => {
    for (const resident of world.agents) resident.nextDecisionAt = start + (resident.id === 'dani' ? 0 : 3 * 3_600_000);
    world.agents.find(resident => resident.id === 'dani')!.social = 100;
  });
  assert.equal((await post('/api/control', { action: 'mode', mode: 'claude' })).status, 200);
  assert.equal((await post('/api/control', { action: 'speed', speed: 48 })).status, 200);
  await app.engine.tick(now += 3_000);

  assert.equal(decisions.length, 1);
  const failed = decisions[0];
  const recovered = app.engine.getState();
  assert.equal(recovered.status, 'running');
  assert.equal(recovered.pendingDecision, null);
  const diagnostics = recovered.events.filter(event => event.kind === 'decision_format');
  assert.equal(diagnostics.length, 1);
  assert.deepEqual(diagnostics[0].agentIds, ['dani']);
  assert.equal(diagnostics[0].data?.reason, 'json');
  assert.notEqual(diagnostics[0].directEvidence, true);
  const fallback = recovered.events.filter(event => event.actionId === failed.decisionId && event.outcome === 'applied');
  assert.equal(fallback.length, 1);
  assert.equal(fallback[0].source, 'local');
  assert.equal(app.ledger.summary().spentUsd, 0.001);
  assert.equal(app.ledger.summary().reservedUsd, 0);

  for (let tick = 0; tick < 21; tick++) await app.engine.tick(now += 3_000);
  assert.ok(app.engine.getState().simTime >= failed.simTime + 50 * 60_000);
  assert.equal(decisions.length, 1);
  assert.ok(app.engine.getState().events.filter(event => event.source === 'local' && event.outcome === 'applied' && event.agentIds[0] === 'dani').length > 1);
  assert.equal(app.ledger.summary().spentUsd, 0.001);

  for (let tick = 0; tick < 30 && decisions.length === 1; tick++) await app.engine.tick(now += 3_000);
  assert.equal(decisions.length, 2);
  assert.notEqual(decisions[1].decisionId, failed.decisionId);
  assert.ok(decisions[1].simTime >= failed.simTime + 60 * 60_000);
  const resumed = app.engine.getState().events.find(event => event.actionId === decisions[1].decisionId);
  assert.equal(resumed?.outcome, 'applied');
  assert.equal(resumed?.source, 'claude');
  assert.equal(app.ledger.summary().spentUsd, 0.002);
});

test('el servidor admite datos repetidos equivalentes y recupera solo el turno con datos contradictorios', async t => {
  let now = Date.parse('2026-11-11T09:00:00Z');
  const calls = new Map<string, string>();
  const { app, post } = await fixture(t, { now: () => now, clientFactory: ({ ledger }) => ({
    setModels() {},
    async complete(input: any) {
      assert.match(input.purpose, /^Decisión cotidiana:/);
      const { decisionId, simTime, resident } = JSON.parse(input.messages[0].content);
      assert.ok(!calls.has(resident.id));
      calls.set(resident.id, decisionId);
      const proposals: Record<string, unknown> = {
        dani: { kind: 'consult', minutes: 10, payload: [
          { key: 'query', value: '¿Cómo mejorar la composición de una foto?' },
          { key: 'query', value: '¿Cómo decidir qué estudiar?' },
          { key: 'mentorId', value: 'socrates' },
        ] },
        diego: { kind: 'leisure', minutes: 30, content: 'Ensayar en casa', destination: ' ', payload: [
          { key: 'text', value: 'practicar' }, { key: 'text', value: 'descansar' },
        ] },
        julia: { kind: 'calendar', minutes: 5, payload: [
          { key: 'title', value: 'Practicar cerámica' }, { key: 'location', value: 'plaza' },
          { key: 'startAt', value: simTime + 3_600_000 }, { key: 'endAt', value: simTime + 7_200_000 },
          { key: 'participantIds', value: ['ines'] }, { key: 'participantIds', value: ['ines'] },
        ] },
      };
      const id = `test-claude-${decisionId}`;
      const costUsd = 0.001;
      const usage = { input_tokens: 3000, output_tokens: 120, stop_reason: 'end_turn' };
      ledger.reserve({ id, category: 'life', model: input.model, purpose: input.purpose, maxUsd: 0.002 });
      ledger.settle(id, { actualUsd: costUsd, usage });
      return { text: JSON.stringify(proposals[resident.id]), sources: [], usage, costUsd };
    },
  }) });
  assert.equal((await post('/api/settings', { apiKey: 'sk-ant-only-fake-test-key', billingCycleStart: '2026-11-01', billingCycleEnd: '2026-12-01' })).status, 200);
  await app.engine.mutate(world => {
    for (const resident of world.agents) resident.nextDecisionAt = world.simTime + (['dani', 'diego', 'julia'].includes(resident.id) ? 0 : 3_600_000);
    world.agents.find(resident => resident.id === 'dani')!.social = 100;
  });
  assert.equal((await post('/api/control', { action: 'mode', mode: 'claude' })).status, 200);
  await app.engine.tick(now += 3_000);

  const world = app.engine.getState();
  assert.deepEqual([...calls.keys()], ['dani', 'diego', 'julia']);
  assert.equal(world.status, 'running');
  assert.equal(world.mode, 'claude');
  assert.equal(world.pendingDecision, null);
  const diagnostics = world.events.filter(event => event.kind === 'decision_format');
  assert.equal(diagnostics.length, 1);
  assert.equal(diagnostics[0].data?.reason, 'conflicting_payload');
  assert.deepEqual(diagnostics[0].agentIds, ['dani']);
  const applied = (residentId: string) => world.events.find(event => event.actionId === calls.get(residentId) && event.outcome === 'applied');
  assert.equal(applied('dani')?.source, 'local');
  assert.equal(applied('diego')?.source, 'claude');
  assert.equal(applied('diego')?.action?.kind, 'leisure');
  assert.equal(applied('julia')?.source, 'claude');
  assert.equal(applied('julia')?.action?.kind, 'calendar');
  const commitment = world.agents.find(resident => resident.id === 'julia')!.commitments[0];
  assert.deepEqual(commitment?.participantIds, ['julia', 'ines']);
  assert.equal(app.ledger.summary().spentUsd, 0.003);
  assert.equal(app.ledger.summary().reservedUsd, 0);
});

test('las decisiones recuperan el texto, leen el mensaje correcto y compran solo un artículo identificable', async t => {
  let now = Date.parse('2026-11-11T09:00:00Z');
  const calls = new Map<string, string>();
  const readPayload = (id?: string) => [
    { key: 'toolId', value: 'messages' }, { key: 'operation', value: 'read' },
    { key: 'text', value: 'Revisar el buzón antes de responder' },
    ...(id ? [{ key: 'messageId', value: id }] : []),
  ];
  const proposals: Record<string, unknown> = {
    amina: { kind: 'reflect', minutes: 15, payload: [{ key: 'text', value: 'Quiero comparar horarios del curso.' }] },
    dani: { kind: 'note', minutes: 10, payload: readPayload() },
    diego: { kind: 'note', minutes: 10, payload: readPayload('diego-second') },
    elena: { kind: 'shop', minutes: 20, payload: [
      { key: 'operation', value: 'buy' }, { key: 'productId', value: 'meal-pack' }, { key: 'quantity', value: '1' },
    ] },
    lucia: { kind: 'talk', minutes: 20, targetId: 'marcos', payload: [{ key: 'text', value: '¿Revisamos juntos la despensa?' }] },
    nora: { kind: 'note', minutes: 10, payload: readPayload() },
    tania: { kind: 'talk', minutes: 5, targetId: 'ines', payload: [
      { key: 'toolId', value: 'messages' }, { key: 'operation', value: 'send' },
    ] },
  };
  const { app, post } = await fixture(t, { now: () => now, clientFactory: () => ({
    setModels() {},
    async complete(input: any) {
      const context = JSON.parse(input.messages[0].content);
      const { id } = context.resident;
      assert.ok(Object.hasOwn(proposals, id));
      assert.ok(!calls.has(id));
      calls.set(id, context.decisionId);
      return { text: JSON.stringify(proposals[id]), sources: [], usage: {}, costUsd: 0 };
    },
  }) });
  assert.equal((await post('/api/settings', { apiKey: 'sk-ant-only-fake-test-key', billingCycleStart: '2026-11-01', billingCycleEnd: '2026-12-01' })).status, 200);
  await app.engine.mutate(world => {
    world.simTime = now;
    for (const resident of world.agents) {
      resident.nextDecisionAt = now + (Object.hasOwn(proposals, resident.id) ? 0 : 3_600_000);
      if (resident.id === 'elena') {
        resident.location = 'mercado';
        resident.shoppingList.push({ id: 'pending-meal-pack', name: 'Paquete de comidas', productId: 'meal-pack', quantity: 1, done: false });
      }
      if (['dani', 'diego', 'nora'].includes(resident.id)) {
        const ids = resident.id === 'dani' ? ['dani-only'] : [`${resident.id}-first`, `${resident.id}-second`];
        resident.inbox = ids.map(id => ({ id, fromId: 'marcos', toId: resident.id, text: 'Hola', simTime: now, read: false }));
      }
      if (['nora', 'tania'].includes(resident.id)) resident.energy = 12;
    }
  });
  assert.equal((await post('/api/control', { action: 'mode', mode: 'claude' })).status, 200);
  await app.engine.tick(now += 3_000);

  const world = app.engine.getState();
  const resident = (id: string) => world.agents.find(person => person.id === id)!;
  const applied = (id: string) => world.events.find(event => event.actionId === calls.get(id) && event.outcome === 'applied');
  assert.equal(calls.size, Object.keys(proposals).length);
  assert.equal(world.status, 'running');
  assert.equal(world.pendingDecision, null);
  assert.equal(applied('lucia')?.source, 'claude');
  assert.equal(applied('lucia')?.action?.content, '¿Revisamos juntos la despensa?');
  assert.deepEqual(applied('lucia')?.agentIds, ['lucia', 'marcos']);
  assert.equal(applied('amina')?.source, 'claude');
  assert.equal(applied('amina')?.action?.content, 'Quiero comparar horarios del curso.');
  assert.ok(resident('amina').memories.some(memory => memory.kind === 'reflection' && memory.eventId === applied('amina')?.id));
  assert.equal(applied('dani')?.source, 'claude');
  assert.equal(applied('dani')?.data?.messageId, 'dani-only');
  assert.equal(resident('dani').inbox[0].read, true);
  assert.equal(applied('diego')?.source, 'claude');
  assert.equal(applied('diego')?.data?.messageId, 'diego-second');
  assert.deepEqual(resident('diego').inbox.map(message => message.read), [false, true]);
  assert.equal(applied('elena')?.source, 'claude');
  assert.equal(applied('elena')?.data?.itemId, 'pending-meal-pack');
  assert.equal(resident('elena').shoppingList[0].done, true);
  assert.equal(applied('nora')?.source, 'local');
  assert.equal(applied('nora')?.action?.kind, 'rest');
  assert.ok(resident('nora').inbox.every(message => !message.read));
  assert.equal(applied('tania')?.source, 'local');
  assert.equal(applied('tania')?.action?.kind, 'rest');
  assert.ok(!resident('ines').inbox.some(message => message.fromId === 'tania'));
  assert.equal(world.events.filter(event => event.kind === 'decision_format').length, 2);
});

async function addResearchCase(app: Awaited<ReturnType<typeof createApplication>>, id: string, rejected = false) {
  await app.engine.mutate(world => {
    const evidenceIds = [`${id}-one`, `${id}-two`];
    world.events.push(...evidenceIds.map((eventId, index) => ({
      id: eventId, simTime: world.simTime, realTime: Date.now(),
      title: rejected ? 'Intento de comer rechazado' : 'Experiencia cotidiana de prueba',
      description: rejected ? 'El motor no permite comer aquí.' : 'La experiencia sintética expresa una dificultad por contrastar.',
      source: 'claude' as const, agentIds: ['lucia'],
      kind: index ? 'conversation' : 'reflection',
      outcome: rejected ? 'rejected' as const : 'applied' as const,
    })));
    world.opportunities.push({ id, title: 'Caso para comprobar', problem: 'Hipótesis de prueba', status: 'candidate', agentIds: ['lucia'], evidenceIds, counterEvidenceIds: [], createdAt: world.simTime, updatedAt: world.simTime, confidenceLabel: 'Hipótesis sintética', synthetic: true, limitations: [] });
  });
}

async function finishJobs(app: Awaited<ReturnType<typeof createApplication>>) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (app.snapshot().system.activeJobs.length === 0) return;
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.fail('El encargo de prueba no terminó.');
}

async function configureResearch(post: Awaited<ReturnType<typeof fixture>>['post']) {
  const now = new Date();
  const result = await post('/api/settings', {
    apiKey: 'sk-ant-only-fake-test-key',
    billingCycleStart: new Date(now.getFullYear(), now.getMonth(), 1).toISOString(),
    billingCycleEnd: new Date(now.getFullYear(), now.getMonth() + 1, 1).toISOString(),
    pilotEnabled: false,
  });
  assert.equal(result.status, 200);
}

test('descartar y reabrir son revisiones locales gratuitas que conservan historia al reiniciar', async t => {
  let calls = 0;
  const { app, post, request, directory } = await fixture(t, { clientFactory: () => ({ setModels() {}, async complete() { calls++; throw new Error('Una revisión manual no usa IA.'); } }) });
  await addResearchCase(app, 'local-review');
  const initial = await (await request('/api/state')).json();
  const original = initial.world.opportunities.find((item: any) => item.id === 'local-review');
  assert.equal(initial.budget.configured, false);
  assert.equal(initial.world.mode, 'local');
  assert.equal(original.eligibility.canDismiss, true);
  assert.equal(original.eligibility.canReopen, false);
  const reason = 'Las alternativas existentes ya cubren el problema descrito en esta prueba.';
  const dismissed = await post('/api/opportunities/local-review/dismiss', { reason });
  assert.equal(dismissed.status, 200, dismissed.body.error);
  const closed = dismissed.body.world.opportunities.find((item: any) => item.id === 'local-review');
  assert.equal(closed.status, 'dismissed');
  assert.equal(closed.eligibility.canDismiss, false);
  assert.equal(closed.eligibility.canReopen, true);
  assert.deepEqual(closed.evidenceIds, original.evidenceIds);
  assert.ok(closed.reviewHistory.some((review: any) => review.reason === reason));

  const fresh = await app.engine.act('marcos', { kind: 'reflect', minutes: 5, content: 'Observación sintética nueva para revisar la hipótesis con cautela.' }, 'fresh-review-evidence');
  const withEvidence = await (await request('/api/state')).json();
  assert.ok(withEvidence.world.opportunities.find((item: any) => item.id === 'local-review').eligibility.newEvidenceIds.includes(fresh.id));
  const reopened = await post('/api/opportunities/local-review/reopen', { reason: 'Una experiencia adicional justifica volver a contrastar esta hipótesis.', evidenceIds: [fresh.id] });
  assert.equal(reopened.status, 200, reopened.body.error);
  const active = reopened.body.world.opportunities.find((item: any) => item.id === 'local-review');
  assert.notEqual(active.status, 'dismissed');
  assert.equal(active.reviewRequired, true);
  assert.equal(active.manualResearchOnly, true);
  assert.equal(active.eligibility.canPrototype, false);
  assert.ok(active.evidenceIds.includes(fresh.id));
  assert.ok(!active.eligibility.newEvidenceIds.includes(fresh.id));
  assert.equal(canAutoInvestigate(active, reopened.body.world.events), false);
  assert.equal(reopened.body.world.mode, 'local');
  assert.equal(reopened.body.budget.spentUsd, 0);
  assert.equal(reopened.body.budget.reservedUsd, 0);
  assert.equal(calls, 0);

  await app.close();
  const restored = await createApplication({ dataDir: directory, tickEnabled: false });
  try {
    const saved = restored.snapshot().world.opportunities.find(item => item.id === 'local-review')!;
    assert.deepEqual(saved.evidenceIds, active.evidenceIds);
    assert.deepEqual(saved.reviewHistory, active.reviewHistory);
    assert.equal(saved.manualResearchOnly, true);
    assert.equal(saved.reviewRequired, true);
    assert.equal(restored.snapshot().budget.spentUsd, 0);
  } finally { await restored.close(); }
});

test('la revisión manual funciona con ciclo vencido, piloto agotado y sin clave', async t => {
  let clock = Date.parse('2026-11-11T12:00:00Z');
  let calls = 0;
  const { app, post } = await fixture(t, { now: () => clock, clientFactory: () => ({ setModels() {}, async complete() { calls++; throw new Error('La revisión no puede usar IA.'); } }) });
  assert.equal((await post('/api/settings', { billingCycleStart: '2026-10-16', billingCycleEnd: '2026-11-16' })).status, 200);
  app.ledger.reserve({ id: 'exhausted-review-pilot', category: 'life', maxUsd: 5, model: 'test-model', purpose: 'Obligación de prueba del piloto' });
  await addResearchCase(app, 'expired-review');
  clock = Date.parse('2026-11-20T12:00:00Z');
  assert.equal(app.ledger.summary().cycleActive, false);
  assert.equal(app.ledger.summary().pilot.exhausted, true);
  assert.equal((await post('/api/opportunities/expired-review/dismiss', { reason: 'La alternativa existente es suficiente según la revisión manual de prueba.' })).status, 200);
  const reopened = await post('/api/opportunities/expired-review/reopen', { reason: 'Contrastar una nueva observación aportada por el observador.', evidenceNote: 'Observación manual de prueba: hay una circunstancia adicional que requiere contraste humano.', sourceUrl: 'https://example.test/nueva-observacion' });
  assert.equal(reopened.status, 200, reopened.body.error);
  assert.equal(reopened.body.budget.cycleActive, false);
  assert.equal(reopened.body.budget.pilot.exhausted, true);
  assert.equal(reopened.body.budget.reservedUsd, 5);
  assert.equal(reopened.body.budget.spentUsd, 0);
  assert.equal(reopened.body.world.mode, 'local');
  assert.equal(calls, 0);
});

test('la revisión rechaza motivos o evidencia inválidos y otros orígenes sin mutación parcial', async t => {
  const { app, post, request } = await fixture(t);
  await addResearchCase(app, 'validated-review');
  const path = '/api/opportunities/validated-review';
  const unchangedAfter = async (action: 'dismiss' | 'reopen', body: any, expectedStatus = 400, headers = {}) => {
    const before = app.engine.getState();
    const result = await post(`${path}/${action}`, body, headers);
    assert.equal(result.status, expectedStatus, JSON.stringify(body));
    assert.deepEqual(app.engine.getState(), before);
  };
  for (const reason of [undefined, '', ' ', 42, {}, 'x'.repeat(8000)]) await unchangedAfter('dismiss', { reason });
  await unchangedAfter('dismiss', { reason: 'Motivo manual válido.' }, 403, { Origin: 'https://otro-sitio.example' });
  const beforePlain = app.engine.getState();
  assert.equal((await request(`${path}/dismiss`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: 'Motivo manual válido.' })).status, 400);
  assert.deepEqual(app.engine.getState(), beforePlain);
  await unchangedAfter('reopen', { reason: 'Todavía no se ha descartado este caso.', evidenceNote: 'Una observación manual nueva y concreta.' });
  assert.equal((await post(`${path}/dismiss`, { reason: 'Descartar temporalmente para contrastar las alternativas.' })).status, 200);
  await unchangedAfter('dismiss', { reason: 'No debe duplicarse una decisión ya registrada.' });
  await app.engine.mutate(world => { world.events.push({ id: 'fresh-rejected-review', simTime: world.simTime, realTime: Date.now(), title: 'Acción rechazada', description: 'Una restricción del simulador no es nueva evidencia.', source: 'claude', agentIds: ['lucia'], kind: 'action', outcome: 'rejected' }); });
  for (const evidenceIds of [['missing-evidence'], ['initial-community'], ['validated-review-one'], ['fresh-rejected-review'], 'not-an-array', [123]]) {
    await unchangedAfter('reopen', { reason: 'Nueva circunstancia que requiere revisar la decisión.', evidenceIds });
  }
  await unchangedAfter('reopen', { reason: '', evidenceNote: 'Una observación nueva suficientemente detallada.' });
  await unchangedAfter('reopen', { reason: 'Nueva evidencia manual para revisión.', evidenceNote: 'Una observación nueva suficientemente detallada.', sourceUrl: 'javascript:alert(1)' });
  await unchangedAfter('reopen', { reason: 'Nueva evidencia manual para revisión.', evidenceNote: 'Una observación nueva suficientemente detallada.' }, 403, { Origin: 'https://otro-sitio.example' });
});

test('no se puede revisar una oportunidad con investigación o prototipo en curso', async t => {
  const researchResponse = { text: JSON.stringify({ summary: 'Conviene contrastar una hipótesis concreta.', alternatives: [], uncertainties: ['Demanda por validar.'], counterEvidence: [], nextTest: 'Prueba con personas reales.', recommendation: 'explore' }), sources: [{ title: 'Documento consultado de prueba', url: 'https://example.test/consultada' }], usage: {}, costUsd: 0.01 };
  const prototypeResponse = { text: JSON.stringify({ scenario: prototypeScenario, html: '<!doctype html><html lang="es"><head><title>Prototipo de prueba</title></head><body><h1>Datos ficticios de ejemplo</h1><button>Probar interacción local</button></body></html>', notes: 'Prototipo de prueba.' }), sources: [], usage: {}, costUsd: 0.01 };
  let finishResearch!: (value: any) => void;
  let finishPrototype!: (value: any) => void;
  const researchGate = new Promise(resolve => { finishResearch = resolve; });
  const prototypeGate = new Promise(resolve => { finishPrototype = resolve; });
  const calls: string[] = [];
  t.after(() => { finishResearch(researchResponse); finishPrototype(prototypeResponse); });
  const { app, post, request } = await fixture(t, { clientFactory: () => ({ setModels() {}, async complete(input: any) { calls.push(input.category); return input.category === 'research' ? researchGate : prototypeGate; } }) });
  await configureResearch(post);
  await addResearchCase(app, 'busy-review');
  const assertBlockedReview = async () => {
    const before = app.engine.getState();
    for (const action of ['dismiss', 'reopen']) {
      const result = await post(`/api/opportunities/busy-review/${action}`, { reason: 'La revisión espera a que termine el encargo.', evidenceNote: 'Una observación manual nueva que se revisará después.' });
      assert.equal(result.status, 400);
      assert.match(result.body.error, /encargo.*curso/i);
      assert.deepEqual(app.engine.getState(), before);
    }
  };
  assert.equal((await post('/api/opportunities/busy-review/research', {})).status, 202);
  await assertBlockedReview();
  assert.deepEqual(calls, ['research']);
  finishResearch(researchResponse);
  await finishJobs(app);
  await app.engine.mutate(world => {
    const opportunity = world.opportunities.find(item => item.id === 'busy-review')!;
    (opportunity.research as any).auditMarker = 'Informe anterior que debe conservarse';
    opportunity.idea = { oneLiner: 'Idea de prueba para el prototipo.' };
    opportunity.ideaResearchRevision = opportunity.researchRevision;
  });
  assert.equal((await post('/api/opportunities/busy-review/prototype', {})).status, 202);
  await assertBlockedReview();
  assert.deepEqual(calls, ['research', 'margin']);
  finishPrototype(prototypeResponse);
  await finishJobs(app);
  const previousPrototype = app.engine.getState().opportunities.find(item => item.id === 'busy-review')!.prototype as any;

  assert.equal((await post('/api/opportunities/busy-review/dismiss', { reason: 'Revisar otra circunstancia antes de continuar el prototipo.' })).status, 200);
  const reopened = await post('/api/opportunities/busy-review/reopen', { reason: 'Hay una circunstancia nueva que necesita investigación.', evidenceNote: 'Observación manual nueva de prueba que cuestiona la investigación anterior.' });
  assert.equal(reopened.status, 200, reopened.body.error);
  const opportunity = reopened.body.world.opportunities.find((item: any) => item.id === 'busy-review');
  assert.equal(opportunity.reviewRequired, true);
  assert.equal(opportunity.prototypeStale, true);
  assert.equal(opportunity.eligibility.canPrototype, false);
  assert.equal(canAutoInvestigate(opportunity, reopened.body.world.events), false);
  assert.equal((await post('/api/opportunities/busy-review/prototype', {})).status, 400);
  assert.deepEqual(calls, ['research', 'margin']);
  assert.equal((await post('/api/opportunities/busy-review/research', {})).status, 202);
  await finishJobs(app);
  const reviewedState = await (await request('/api/state')).json();
  const reviewed = reviewedState.world.opportunities.find((item: any) => item.id === 'busy-review');
  assert.equal(reviewed.reviewRequired, false);
  assert.equal(reviewed.researchReviewRequired, false);
  assert.equal(reviewed.prototypeStale, true);
  assert.deepEqual(reviewed.prototype, previousPrototype);
  assert.ok(reviewed.reviewHistory.some((entry: any) => entry.kind === 'research_replaced' && entry.researchSnapshot?.auditMarker === 'Informe anterior que debe conservarse'));
  assert.equal(reviewed.eligibility.canPrototype, false);
  assert.equal(reviewed.ideaStale, true);
  assert.equal((await post('/api/opportunities/busy-review/prototype', {})).status, 400);
  await app.engine.mutate(world => {
    const card = world.opportunities.find(item => item.id === 'busy-review')!;
    card.ideaStale = false;
    card.ideaResearchRevision = card.researchRevision;
  });
  assert.equal((await post('/api/opportunities/busy-review/prototype', {})).status, 202);
  await finishJobs(app);
  assert.equal(app.engine.getState().opportunities.find(item => item.id === 'busy-review')!.prototypeStale, false);
  assert.notEqual((app.engine.getState().opportunities.find(item => item.id === 'busy-review')!.prototype as any).id, previousPrototype.id);
  assert.deepEqual(calls, ['research', 'margin', 'research', 'margin']);
});

test('la revisión vuelve a comprobar encargos al entrar en la cola de mutaciones', async t => {
  let releaseQueue!: () => void;
  const queueGate = new Promise<void>(resolve => { releaseQueue = resolve; });
  t.after(() => { releaseQueue(); });
  let calls = 0;
  const { app, post } = await fixture(t, { clientFactory: () => ({ setModels() {}, async complete() {
    calls++;
    return { text: JSON.stringify({ summary: 'Hay una hipótesis concreta por contrastar.', alternatives: [], uncertainties: [], counterEvidence: [], nextTest: 'Contraste humano.', recommendation: 'explore' }), sources: [{ title: 'Fuente de prueba', url: 'https://example.test/consultada' }], usage: {}, costUsd: 0.01 };
  } }) });
  await configureResearch(post);
  await addResearchCase(app, 'queued-review');
  const blockedQueue = app.engine.serialOperation(async () => { await queueGate; });
  const review = post('/api/opportunities/queued-review/dismiss', { reason: 'Esta revisión debe esperar a entrar en la cola.' });
  await new Promise(resolve => setImmediate(resolve));
  const research = post('/api/opportunities/queued-review/research', {});
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(app.snapshot().system.activeJobs.includes('queued-review'));
  releaseQueue();
  await blockedQueue;
  const [reviewResult, researchResult] = await Promise.all([review, research]);
  assert.equal(reviewResult.status, 400);
  assert.match(reviewResult.body.error, /encargo.*curso/i);
  assert.equal(researchResult.status, 202);
  await finishJobs(app);
  assert.equal(calls, 1);
  assert.equal(app.engine.getState().opportunities.find(item => item.id === 'queued-review')!.reviewHistory, undefined);
});

test('salud, estado completo y estado compacto indican la versión del paquete instalado', async t => {
  const { request } = await fixture(t);
  const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  const lock = JSON.parse(await readFile(new URL('../package-lock.json', import.meta.url), 'utf8'));
  assert.match(version, /^\d+\.\d+\.\d+/);
  assert.equal(lock.version, version);
  assert.equal(lock.packages[''].version, version);
  const health = await (await request('/api/health')).json();
  assert.equal(health.version, version);
  for (const path of ['/api/state', '/api/state?view=budget']) {
    const state = await (await request(path)).json();
    assert.equal(state.system.version, version, path);
  }
});

test('sirve una comunidad real persistida, con gasto cero y configuración pendiente', async t => {
  const { request } = await fixture(t);
  const response = await request('/api/state');
  const state = await response.json() as any;
  assert.equal(response.status, 200);
  assert.equal(state.world.agents.length, 16);
  assert.equal(state.world.opportunities.length, 0);
  assert.equal(state.world.mode, 'local');
  assert.equal(state.budget.limitUsd, 85);
  assert.equal(state.budget.spentUsd, 0);
  assert.equal(state.budget.configured, false);
});

test('pausa, velocidad e intervención sobreviven al recorrido HTTP', async t => {
  const { post } = await fixture(t);
  assert.equal((await post('/api/control', { action: 'pause' })).body.world.status, 'paused');
  assert.equal((await post('/api/control', { action: 'speed', speed: 12 })).body.world.speed, 12);
  const result = await post('/api/interventions', { kind: 'event', title: 'Cambio de horario', description: 'La actividad del centro cívico empieza mañana una hora antes.', agentIds: ['lucia'] });
  assert.equal(result.status, 200);
  const event = result.body.world.events.at(-1);
  assert.equal(event.source, 'intervention');
  assert.deepEqual(event.agentIds, ['lucia']);
  assert.equal((await post('/api/control', { action: 'speed', speed: 1000 })).status, 400);
  assert.equal((await post('/api/control', { action: 'mode', mode: 'claude' })).status, 400);
});

test('la configuración conserva la clave en privado y nunca la devuelve al navegador', async t => {
  const { post, request, directory } = await fixture(t);
  const fakeKey = 'sk-ant-not-a-real-key-used-only-in-tests';
  const today = new Date();
  const begin = new Date(today.getFullYear(), today.getMonth(), 1).toISOString();
  const end = new Date(today.getFullYear(), today.getMonth() + 1, 1).toISOString();
  const result = await post('/api/settings', { apiKey: fakeKey, billingCycleStart: begin, billingCycleEnd: end, monthlyLimitUsd: 85, allocations: { life: 55, research: 20, margin: 10 } });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.connection.configured, true);
  assert.equal(result.body.budget.configured, true);
  assert.ok(!JSON.stringify(result.body).includes(fakeKey));
  assert.ok((await readFile(join(directory, 'settings.json'), 'utf8')).includes(fakeKey));
  // Windows uses ACLs inherited from the user profile. The mode bits below are POSIX-only.
  if (process.platform !== 'win32') assert.equal((await stat(join(directory, 'settings.json'))).mode & 0o777, 0o600);
  assert.equal((await request('/data/settings.json')).status, 404);
});

test('el catálogo consulta todas las páginas de la clave elegida y nunca guarda la candidata ni llama a un modelo', async t => {
  const saved = 'sk-ant-fake-saved-for-catalogue';
  const candidate = 'sk-ant-fake-candidate-for-catalogue';
  const canonical = { id: 'claude-haiku-4-5-20251001', display_name: 'Claude Haiku 4.5' };
  const calls: Array<{ after: string | null; key: string | null }> = [];
  const { app, post, directory } = await fixture(t, {
    fetchImpl: async (target: string, init: RequestInit) => {
      const url = new URL(target);
      assert.equal(url.origin + url.pathname, 'https://api.anthropic.com/v1/models');
      assert.equal(url.searchParams.get('limit'), '100');
      assert.equal(init.method, 'GET');
      assert.equal(init.redirect, 'error');
      assert.equal(init.body, undefined);
      assert.equal(init.signal instanceof AbortSignal, true);
      const headers = new Headers(init.headers);
      assert.equal(headers.get('anthropic-version'), ANTHROPIC_API_VERSION);
      const after = url.searchParams.get('after_id'), key = headers.get('x-api-key');
      calls.push({ after, key });
      if (key === saved) return Response.json({ data: [canonical], has_more: false, last_id: canonical.id });
      assert.equal(key, candidate);
      if (!after) return Response.json({ data: [canonical, { id: 'claude-other', display_name: 'Claude sin tarifa registrada' }], has_more: true, last_id: 'claude-other' });
      return Response.json({ data: [canonical, { id: 'claude-sonnet-5-5', display_name: 'Claude Sonnet 5.5',
        capabilities: { structured_outputs: { supported: false } } },
      { id: 'claude-haiku-5-5', display_name: candidate }, { id: candidate, display_name: 'No debe exponerse' },
      { id: 'claude-retired', display_name: 'Retirado', lifecycle: 'retired' }], has_more: false });
    },
  });
  assert.equal((await post('/api/settings', { apiKey: saved })).status, 200);
  const before = app.snapshot();
  const listed = await post('/api/settings/models', { apiKey: ` ${candidate} ` });
  assert.equal(listed.status, 200);
  assert.deepEqual(listed.body, { models: [
    { id: canonical.id, name: canonical.display_name, supported: true },
    { id: 'claude-other', name: 'Claude sin tarifa registrada', supported: false },
    { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', supported: false },
    { id: 'claude-haiku-5-5', name: 'claude-haiku-5-5', supported: true },
  ] });
  assert.deepEqual((await post('/api/settings/models', {})).body, { models: [listed.body.models[0]] });
  assert.deepEqual(calls, [{ after: null, key: candidate }, { after: 'claude-other', key: candidate }, { after: null, key: saved }]);
  assert.deepEqual(JSON.parse(await readFile(join(directory, 'settings.json'), 'utf8')), { apiKey: saved });
  const after = app.snapshot();
  assert.deepEqual(after.budget, before.budget);
  assert.deepEqual(after.connection, before.connection);
});

test('el catálogo exige JSON del panel y devuelve errores de Anthropic sin sus textos o credenciales', async t => {
  const key = 'sk-ant-fake-never-echo-this';
  let fetches = 0, mode: 'status' | 'network' | 'invalid' | 'oversize' | 'cycle' = 'status', status = 401;
  const { post, request } = await fixture(t, {
    fetchImpl: async () => {
      fetches++;
      if (mode === 'network') throw new Error(`Red con clave ${key}`);
      if (mode === 'invalid') return Response.json({ data: {}, has_more: false });
      if (mode === 'oversize') return new Response(' '.repeat(512 * 1024 + 1));
      if (mode === 'cycle') return Response.json({ data: [], has_more: true, last_id: 'claude-duplicado' });
      return Response.json({ error: { message: key } }, { status });
    },
  });
  const path = '/api/settings/models';
  assert.equal((await request(path)).status, 404);
  assert.equal((await post(path, { apiKey: key }, { Origin: 'https://otro-sitio.example' })).status, 403);
  assert.equal((await post(path, { apiKey: key }, { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.equal((await request(path, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ apiKey: key }) })).status, 400);
  for (const apiKey of [null, 123, 'corta', `${key}\nx-inyectado`, 'a'.repeat(4097)]) {
    assert.equal((await post(path, { apiKey })).status, 400);
  }
  assert.equal(fetches, 0);
  for (const expected of [401, 403, 429, 502]) {
    status = expected === 502 ? 503 : expected;
    const result = await post(path, { apiKey: key });
    assert.equal(result.status, expected);
    assert.match(result.body.error, /Anthropic/);
    assert.equal(JSON.stringify(result.body).includes(key), false);
  }
  for (const failure of ['network', 'invalid', 'oversize', 'cycle'] as const) {
    mode = failure;
    const result = await post(path, { apiKey: key });
    assert.equal(result.status, 502);
    assert.match(result.body.error, /Anthropic/);
    assert.equal(JSON.stringify(result.body).includes(key), false);
  }
  assert.equal(fetches, 9);
});

test('un fallo de disco durante los ajustes no aplica cambios de modelos, ciclo o piloto', async t => {
  const { app, post, directory } = await fixture(t);
  const blocker = join(directory, 'settings.json.tmp');
  await mkdir(blocker);
  const rejected = await post('/api/settings', {
    apiKey: 'sk-ant-synthetic-value-only', billingDay: 16, pilotEnabled: false, lifeModel: 'claude-sonnet-5-5',
  });
  assert.equal(rejected.status, 400);
  assert.match(rejected.body.error, /credenciales/);
  assert.deepEqual([app.snapshot().connection.lifeModel, app.ledger.summary().configured, app.ledger.summary().pilot.enabled],
    ['claude-haiku-5-5', false, true]);
  // Preferences alone do not need to touch the credential file.
  const saved = await post('/api/settings', { billingDay: 16, pilotEnabled: false, lifeModel: 'claude-sonnet-5-5' });
  assert.equal(saved.status, 200);
  await app.close();
  const restored = await createApplication({ dataDir: directory, tickEnabled: false });
  try {
    assert.deepEqual([restored.snapshot().connection.lifeModel, restored.ledger.summary().billingDay, restored.ledger.summary().pilot.enabled],
      ['claude-sonnet-5-5', 16, false]);
  } finally { await restored.close(); }
});

test('una sola instancia puede recuperar trabajos y reservas interrumpidos de un directorio', async t => {
  const now = () => Date.parse('2026-11-18T12:00:00Z');
  const { app, directory } = await fixture(t, { now });
  const reopen = () => createApplication({ dataDir: directory, tickEnabled: false, now,
    clientFactory: () => ({ setModels() {}, async complete() { assert.fail('Nada debe reintentarse al arrancar.'); } }) });
  await assert.rejects(reopen, /ya está abierto.*directorio/i);
  app.ledger.configure({ billingDay: 16, pilotEnabled: false });
  const daily = app.operations.begin({ kind: 'search', trigger: 'daily', sources: ['hacker_news'] });
  app.operations.progress(daily, 'Agrupación');
  const research = app.operations.begin({ kind: 'research', trigger: 'manual', subjectId: 'stopped-card', previousStatus: 'researched' });
  await app.engine.mutate(world => world.opportunities.push({
    id: 'stopped-card', title: 'Ficha de prueba', problem: 'Se perdió la respuesta', status: 'researching', ideaStatus: 'building',
    research: { recommendation: 'explore', summary: 'Informe previo' }, agentIds: [], evidenceIds: [], createdAt: world.simTime, updatedAt: world.simTime,
  } as any));
  app.ledger.withOperation({ operationId: research, phase: 'manual' }, () => {
    app.ledger.reserve({ id: 'sin-salir', category: 'research', maxUsd: 0.2, model: 'test-model', purpose: 'Preparada', trackDispatch: true });
    app.ledger.reserve({ id: 'enviada', category: 'research', maxUsd: 2.105, model: 'test-model', purpose: 'Enviada', trackDispatch: true });
    app.ledger.markDispatched('enviada');
    app.ledger.recordProviderHeader('enviada', { requestId: 'req_a010', httpStatus: 200, model: 'test-model' });
  });
  await app.close();
  const restored = await reopen();
  try {
    assert.deepEqual(restored.operations.history().map(row => [row.id, row.status]), [[research, 'interrupted'], [daily, 'interrupted']]);
    assert.equal(restored.operations.get(daily)?.detail, 'Agrupación');
    assert.deepEqual(restored.operations.get(daily)?.sources, ['hacker_news']);
    const [card] = restored.engine.getState().opportunities;
    assert.deepEqual([card.status, card.ideaStatus, card.research.summary], ['researched', 'failed', 'Informe previo']);
    assert.match(String(card.researchError), /interrumpida/);
    assert.deepEqual(restored.ledger.uncertainReservations().map(row => [row.id, row.requestId]), [['enviada', 'req_a010']]);
    assert.equal(restored.ledger.operationCost(research).reservedUsd, 2.105);
    assert.deepEqual(restored.snapshot().system.activeJobs, []);
  } finally { await restored.close(); }
});

test('la cotización de una ficha no gasta y el máximo confirmado se comprueba antes del primer envío', async t => {
  let charged = 0;
  const verification = '2026-11-15T12:00:00Z';
  const { app, request, post } = await fixture(t, { now: () => Date.parse(verification), clientFactory: (options: ConstructorParameters<typeof ClaudeClient>[0]) => new ClaudeClient({
    ...options,
    async fetchImpl(url) {
      if (String(url).endsWith('/count_tokens')) return Response.json({ input_tokens: 1000 });
      charged++;
      return Response.json({
        stop_reason: 'end_turn', usage: { input_tokens: 1000, output_tokens: 100, server_tool_use: { web_search_requests: 0 } },
        content: [{ type: 'text', text: JSON.stringify({ summary: 'Faltan datos reales.', nextTest: 'Leer una reseña.', alternatives: [] }) }],
      });
    },
  }) });
  await post('/api/settings', { apiKey: 'sk-ant-synthetic-value-only', billingDay: 16, pilotEnabled: false });
  await app.engine.mutate(world => world.opportunities.push({
    id: 'quoted-card', title: 'Una oportunidad', problem: 'Necesidad de prueba', status: 'candidate', provenance: { realSignal: true },
    signalEvidence: [{ id: 'one-quote', url: 'https://example.test/queja', quote: 'Necesito una herramienta más simple para organizar el turno.', verification: 'verbatim' }],
    agentIds: [], evidenceIds: [], createdAt: world.simTime, updatedAt: world.simTime,
  } as any));
  const response = await request('/api/opportunities/quoted-card/research/quote');
  assert.equal(response.status, 200);
  const quote = await response.json() as { maxUsd: number; scope: string };
  assert.equal(quote.scope, 'first_request');
  assert.equal(charged, 0);
  assert.equal(app.ledger.summary().reservedUsd, 0);
  const stale = await post('/api/opportunities/quoted-card/research', { maxUsd: quote.maxUsd / 2 });
  assert.equal(stale.status, 202);
  await finishJobs(app);
  assert.equal(charged, 0);
  assert.match(String(app.operations.get(stale.body.operationId)?.detail), /reserva ha cambiado/);
  const confirmed = await post('/api/opportunities/quoted-card/research', { maxUsd: quote.maxUsd });
  assert.equal(confirmed.status, 202);
  await finishJobs(app);
  assert.equal(charged, 1);
  assert.equal(app.operations.get(confirmed.body.operationId)?.status, 'completed');
  assert.equal(app.ledger.operationCost(confirmed.body.operationId).knownUsd, 0.003);
});

test('migrar al día 16 y renovar por HTTP conserva obligaciones, piloto e historia sin activar IA', async t => {
  let clock = Date.parse('2026-11-11T12:00:00Z');
  let paidCalls = 0;
  const { app, post, request } = await fixture(t, {
    now: () => clock,
    clientFactory: () => ({ setModels() {}, async complete() { paidCalls++; throw new Error('No debe llamar a IA al renovar.'); } }),
  });
  const configured = await post('/api/settings', { billingCycleStart: '2026-10-16', billingCycleEnd: '2026-11-16' });
  assert.equal(configured.status, 200);
  app.ledger.reserve({ id: 'monthly-settled', category: 'life', maxUsd: 2, model: 'test-model', purpose: 'Uso anterior a renovación' });
  app.ledger.settle('monthly-settled', { actualUsd: 1.25, usage: {} });
  app.ledger.reserve({ id: 'monthly-pending', category: 'life', maxUsd: 0.5, model: 'test-model', purpose: 'Obligación pendiente' });
  app.ledger.recordPilotActiveMs(7_200_000);
  await post('/api/control', { action: 'pause' });
  await post('/api/interventions', { kind: 'event', title: 'Historia que debe conservarse', description: 'La renovación del ciclo no reinicia la comunidad.', agentIds: ['lucia'] });
  const before = (await (await request('/api/state')).json()).world;

  const migrated = await post('/api/settings', { billingDay: 16 });
  assert.equal(migrated.status, 200, migrated.body.error);
  assert.equal(migrated.body.budget.billingDay, 16);
  assert.equal(migrated.body.budget.cycleStart, '2026-10-16T00:00:00.000Z');
  assert.equal(migrated.body.budget.cycleEnd, '2026-11-16T00:00:00.000Z');
  assert.equal(migrated.body.budget.spentUsd, 1.25);
  assert.equal(migrated.body.budget.reservedUsd, 0.5);
  assert.equal(migrated.body.budget.pilot.spentUsd, 1.25);
  assert.equal(migrated.body.budget.pilot.activeMs, 7_200_000);
  assert.deepEqual(migrated.body.world, before);

  clock = Date.parse('2026-11-16T00:00:00Z');
  const renewed = await (await request('/api/state')).json();
  assert.equal(renewed.budget.billingDay, 16);
  assert.equal(renewed.budget.cycleStart, '2026-11-16T00:00:00.000Z');
  assert.equal(renewed.budget.cycleEnd, '2026-12-16T00:00:00.000Z');
  assert.equal(renewed.budget.cycleActive, true);
  assert.equal(renewed.budget.limitUsd, 85);
  assert.deepEqual(Object.fromEntries(Object.entries(renewed.budget.categories).map(([key, value]: [string, any]) => [key, value.limitUsd])), { life: 55, research: 20, margin: 10 });
  assert.equal(renewed.budget.spentUsd, 0);
  assert.equal(renewed.budget.reservedUsd, 0.5);
  assert.equal(renewed.budget.remainingUsd, 84.5);
  assert.equal(renewed.budget.pilot.enabled, true);
  assert.equal(renewed.budget.pilot.limitUsd, 5);
  assert.equal(renewed.budget.pilot.limitMs, 86_400_000);
  assert.equal(renewed.budget.pilot.spentUsd, 1.25);
  assert.equal(renewed.budget.pilot.reservedUsd, 0.5);
  assert.equal(renewed.budget.pilot.activeMs, 7_200_000);
  assert.equal(renewed.budget.recentRequests.find((entry: any) => entry.id === 'monthly-settled').originCycleStart, '2026-10-16T00:00:00.000Z');
  assert.deepEqual(renewed.world, before);
  assert.equal(renewed.connection.enabled, false);
  assert.equal(paidCalls, 0);
});

test('el día mensual rechaza formatos inválidos y mezclar fechas sin configurar parcialmente', async t => {
  const { post, request } = await fixture(t, { now: () => Date.parse('2026-11-11T12:00:00Z') });
  for (const billingDay of [0, 32, -1, 16.5, '16', true, {}, []]) {
    const result = await post('/api/settings', { billingDay });
    assert.equal(result.status, 400, `Se aceptó billingDay=${JSON.stringify(billingDay)}`);
    assert.match(result.body.error, /día|entero|renovación/i);
  }
  const conflict = await post('/api/settings', { billingDay: 16, billingCycleStart: '2026-10-16', billingCycleEnd: '2026-11-16' });
  assert.equal(conflict.status, 400);
  const state = await (await request('/api/state')).json();
  assert.equal(state.budget.configured, false);
  assert.equal(state.budget.billingDay, null);
  assert.equal(state.budget.cycleStart, null);
  assert.equal(state.budget.cycleEnd, null);
  assert.equal(state.world.mode, 'local');
});

test('omitir billingDay conserva renovación y null la desactiva sin borrar fechas ni reservas', async t => {
  let clock = Date.parse('2026-11-11T12:00:00Z');
  const { app, post, request } = await fixture(t, { now: () => clock });
  const configured = await post('/api/settings', { billingDay: 16 });
  assert.equal(configured.status, 200);
  app.ledger.reserve({ id: 'disabled-renewal-pending', category: 'life', maxUsd: 1, model: 'test-model', purpose: 'Conservar reserva al desactivar renovación' });
  const unchanged = await post('/api/settings', { monthlyLimitUsd: 85 });
  assert.equal(unchanged.status, 200);
  assert.equal(unchanged.body.budget.billingDay, 16);
  const disabled = await post('/api/settings', { billingDay: null });
  assert.equal(disabled.status, 200);
  assert.equal(disabled.body.budget.billingDay, null);
  assert.equal(disabled.body.budget.cycleStart, '2026-10-16T00:00:00.000Z');
  assert.equal(disabled.body.budget.cycleEnd, '2026-11-16T00:00:00.000Z');
  assert.equal(disabled.body.budget.reservedUsd, 1);
  clock = Date.parse('2026-11-16T00:00:00Z');
  const expired = await (await request('/api/state')).json();
  assert.equal(expired.budget.cycleActive, false);
  assert.equal(expired.budget.cycleEnd, disabled.body.budget.cycleEnd);
  assert.equal(expired.budget.reservedUsd, 1);
  assert.equal(expired.world.mode, 'local');
});

test('cambiar a un día solapado no reinicia el gasto del ciclo fijo vigente', async t => {
  const { app, post, request } = await fixture(t, { now: () => Date.parse('2026-11-11T12:00:00Z') });
  assert.equal((await post('/api/settings', { billingCycleStart: '2026-11-01', billingCycleEnd: '2026-12-01' })).status, 200);
  app.ledger.reserve({ id: 'overlap-settled', category: 'life', maxUsd: 1, model: 'test-model', purpose: 'Gasto que no puede reiniciarse' });
  app.ledger.settle('overlap-settled', { actualUsd: 1, usage: {} });
  const result = await post('/api/settings', { billingDay: 16 });
  assert.equal(result.status, 400);
  const state = await (await request('/api/state')).json();
  assert.equal(state.budget.billingDay, null);
  assert.equal(state.budget.cycleStart, '2026-11-01T00:00:00.000Z');
  assert.equal(state.budget.cycleEnd, '2026-12-01T00:00:00.000Z');
  assert.equal(state.budget.spentUsd, 1);
  assert.equal(state.budget.pilot.spentUsd, 1);
});

test('rechaza mutaciones de otro origen y cuerpos que no sean JSON', async t => {
  const { post, request } = await fixture(t);
  assert.equal((await post('/api/control', { action: 'pause' }, { Origin: 'https://otro-sitio.example' })).status, 403);
  const response = await request('/api/control', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '{"action":"pause"}' });
  assert.equal(response.status, 400);
  assert.equal((await post('/api/interventions', { kind: 'event', title: 'Evento de prueba', description: 'Texto', agentIds: ['inexistente'] })).status, 400);
});

test('prototipos se sirven aislados y las rutas no permiten leer fuera de public', async t => {
  const { request, directory } = await fixture(t);
  const response = await request('/');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('Content-Security-Policy') || '', /frame-ancestors 'none'/);
  assert.equal((await request('/src/server.ts')).status, 404);
  assert.equal((await request('/api/inexistente')).status, 404);
  const id = '12345678-1234-1234-1234-123456789012';
  await mkdir(join(directory, 'prototypes', id), { recursive: true });
  await writeFile(join(directory, 'prototypes', id, 'index.html'), '<!doctype html><html><body>Prueba</body></html>');
  const prototype = await request(`/prototypes/${id}/index.html`);
  assert.equal(prototype.status, 200);
  assert.match(prototype.headers.get('Content-Security-Policy'), /sandbox allow-scripts;/);
  assert.ok(!prototype.headers.get('Content-Security-Policy').includes('allow-same-origin'));
});

test('encargos concurrentes se deduplican y el cierre espera el trabajo completo', async t => {
  let finish!: (result: any) => void;
  const gate = new Promise(resolve => { finish = resolve; });
  let calls = 0;
  let prompt = '';
  const { app, post } = await fixture(t, { clientFactory: () => ({
    setModels() {},
    async complete(input: any) { calls++; prompt = input.messages[0].content; return gate; },
  }) });
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
  const end = new Date(now.getFullYear(), now.getMonth() + 1, 1).toISOString();
  await post('/api/settings', { apiKey: 'sk-ant-only-fake-test-key', billingCycleStart: start, billingCycleEnd: end, pilotEnabled: false });
  await app.engine.serialOperation(() => app.engine.intervene({ kind: 'event', title: 'Contraevidencia de prueba', description: 'Una herramienta existente resolvió otro intento; hay que considerar ese resultado.', agentIds: ['lucia'] }));
  await addResearchCase(app, 'review-case');
  await app.engine.mutate(world => { world.opportunities.find(item => item.id === 'review-case')!.counterEvidenceIds = [world.events[1].id]; });
  const results = await Promise.all([post('/api/opportunities/review-case/research', {}), post('/api/opportunities/review-case/research', {})]);
  assert.deepEqual(results.map(value => value.status).sort(), [202, 400]);
  assert.equal(calls, 1);
  assert.ok(JSON.parse(prompt).syntheticEvidence.some((item: any) => item.evidenceRole === 'counter_evidence'));
  await app.engine.serialOperation(() => app.engine.updateOpportunity('review-case', { resolved: true, status: 'dismissed' }));
  let closed = false;
  const closing = app.close().then(() => { closed = true; });
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(closed, false);
  finish({ text: JSON.stringify({ summary: 'Informe sintético', alternatives: [], uncertainties: [], counterEvidence: [], nextTest: 'Contrastar con personas reales', recommendation: 'explore' }), sources: [{ title: 'Fuente consultada de prueba', url: 'https://example.test/consultada' }], usage: {}, costUsd: 0 });
  await closing;
  assert.equal(closed, true);
  assert.equal(app.engine.getState().opportunities[0].status, 'dismissed');
});

test('rechazos del simulador no permiten investigar ni gastar desde una candidata antigua', async t => {
  let calls = 0;
  const { app, post, request } = await fixture(t, { clientFactory: () => ({
    setModels() {}, async complete() { calls++; throw new Error('La candidata debe bloquearse antes de llamar a Claude.'); },
  }) });
  await configureResearch(post);
  await addResearchCase(app, 'food-access-old-case', true);
  let state = await (await request('/api/state')).json();
  const opportunity = state.world.opportunities.find((item: any) => item.id === 'food-access-old-case');
  assert.equal(opportunity.eligibility.canInvestigate, false);
  assert.equal(opportunity.eligibility.canPrototype, false);
  assert.ok(opportunity.eligibility.researchBlockedReason);
  const result = await post('/api/opportunities/food-access-old-case/research', {});
  assert.equal(result.status, 400);
  assert.ok(result.body.error);
  state = await (await request('/api/state')).json();
  assert.equal(state.budget.spentUsd, 0);
  assert.equal(state.budget.reservedUsd, 0);
  assert.equal(calls, 0);
  assert.deepEqual(state.system.activeJobs, []);
});

test('un informe insuficiente se conserva en observación y bloquea el prototipo sin otra llamada', async t => {
  const categories: string[] = [];
  const { app, post, request } = await fixture(t, { clientFactory: () => ({
    setModels() {}, async complete(input: any) {
      categories.push(input.category);
      return {
        text: JSON.stringify({ summary: 'No hay evidencia suficiente para justificar la hipótesis.', alternatives: [], uncertainties: ['Falta contraste humano y documentación externa.'], counterEvidence: [], nextTest: 'Aclarar el problema antes de construir.', recommendation: 'insufficient_evidence' }),
        sources: [], usage: {}, costUsd: 0.01,
      };
    },
  }) });
  await configureResearch(post);
  await addResearchCase(app, 'insufficient-case');
  const before = await (await request('/api/state')).json();
  assert.equal(before.world.opportunities.find((item: any) => item.id === 'insufficient-case').eligibility.canInvestigate, true);
  assert.equal((await post('/api/opportunities/insufficient-case/research', {})).status, 202);
  await finishJobs(app);
  const state = await (await request('/api/state')).json();
  const opportunity = state.world.opportunities.find((item: any) => item.id === 'insufficient-case');
  assert.equal(opportunity.status, 'observing');
  assert.equal(opportunity.research.recommendation, 'insufficient_evidence');
  assert.equal(opportunity.eligibility.canPrototype, false);
  assert.ok(opportunity.eligibility.prototypeBlockedReason);
  assert.equal((await post('/api/opportunities/insufficient-case/prototype', {})).status, 400);
  assert.deepEqual(categories, ['research']);
  assert.equal(app.engine.getState().opportunities.find(item => item.id === 'insufficient-case')!.prototype, undefined);
});

test('una investigación que da el caso por resuelto no descarta: sugiere y el dueño decide', async t => {
  let recommendation = 'resolved';
  let calls = 0;
  const { app, post, request } = await fixture(t, { clientFactory: () => ({
    setModels() {}, async complete() {
      calls++;
      return {
        text: JSON.stringify({ summary: `Informe ${calls} de prueba.`, alternatives: [{ name: 'Alternativa consolidada', url: 'https://example.test/consultada', fit: 'Cubre el caso.', limitations: '', complaints: '' }], uncertainties: [], counterEvidence: [], nextTest: 'Comprobar con personas reales.', recommendation }),
        sources: [{ title: 'Fuente consultada de prueba', url: 'https://example.test/consultada' }], usage: {}, costUsd: 0.01,
      };
    },
  }) });
  await configureResearch(post);
  const card = async (id: string) => (await (await request('/api/state')).json()).world.opportunities.find((item: any) => item.id === id);

  await addResearchCase(app, 'solved-case');
  assert.equal((await post('/api/opportunities/solved-case/research', {})).status, 202);
  await finishJobs(app);
  let opportunity = await card('solved-case');
  assert.equal(opportunity.status, 'observing');
  assert.equal(opportunity.research.recommendation, 'resolved');
  assert.equal(opportunity.resolutionSuggested, true);
  assert.equal(opportunity.dismissalReason, undefined);
  assert.equal(opportunity.eligibility.canDismiss, true);
  assert.equal(opportunity.eligibility.canIdea, false);

  // Keeping the card is free and leaves a trace; it cannot be repeated without a pending suggestion.
  const kept = await post('/api/opportunities/solved-case/keep', {});
  assert.equal(kept.status, 200, kept.body.error);
  opportunity = kept.body.world.opportunities.find((item: any) => item.id === 'solved-case');
  assert.equal(opportunity.status, 'observing');
  assert.equal(opportunity.resolutionSuggested, false);
  assert.equal(opportunity.reviewHistory.at(-1).kind, 'resolution_kept');
  assert.equal((await post('/api/opportunities/solved-case/keep', {})).status, 400);
  assert.equal(calls, 1);

  // A new investigation raises the suggestion again, and a later one that no longer says "resolved" clears it.
  assert.equal((await post('/api/opportunities/solved-case/research', {})).status, 202);
  await finishJobs(app);
  assert.equal((await card('solved-case')).resolutionSuggested, true);
  recommendation = 'explore';
  assert.equal((await post('/api/opportunities/solved-case/research', {})).status, 202);
  await finishJobs(app);
  opportunity = await card('solved-case');
  assert.equal(opportunity.status, 'researched');
  assert.equal(opportunity.resolutionSuggested, false);

  // Dismissing is the owner's decision and settles the suggestion.
  recommendation = 'resolved';
  await addResearchCase(app, 'dismissed-by-owner');
  assert.equal((await post('/api/opportunities/dismissed-by-owner/research', {})).status, 202);
  await finishJobs(app);
  assert.equal((await card('dismissed-by-owner')).resolutionSuggested, true);
  const dismissed = await post('/api/opportunities/dismissed-by-owner/dismiss', { reason: 'La alternativa consolidada ya cubre el caso.' });
  assert.equal(dismissed.status, 200, dismissed.body.error);
  opportunity = dismissed.body.world.opportunities.find((item: any) => item.id === 'dismissed-by-owner');
  assert.equal(opportunity.status, 'dismissed');
  assert.equal(opportunity.resolutionSuggested, false);
  assert.equal(opportunity.reviewHistory.at(-1).actor, 'observer');
});

test('un veredicto de resuelto sin fuentes consultadas tampoco descarta ni sugiere nada', async t => {
  const { app, post, request } = await fixture(t, { clientFactory: () => ({
    setModels() {}, async complete() {
      return { text: JSON.stringify({ summary: 'El modelo afirma que ya existe una solución.', alternatives: [], uncertainties: [], counterEvidence: [], nextTest: 'Buscar fuentes.', recommendation: 'resolved' }), sources: [], usage: {}, costUsd: 0.01 };
    },
  }) });
  await configureResearch(post);
  await addResearchCase(app, 'unsourced-verdict');
  assert.equal((await post('/api/opportunities/unsourced-verdict/research', {})).status, 202);
  await finishJobs(app);
  const opportunity = (await (await request('/api/state')).json()).world.opportunities.find((item: any) => item.id === 'unsourced-verdict');
  assert.equal(opportunity.status, 'observing');
  assert.equal(opportunity.research.recommendation, 'insufficient_evidence');
  assert.equal(opportunity.resolutionSuggested, false);
});

test('una investigación con fuentes y recomendación de explorar permite el prototipo elegido cuando hay idea', async t => {
  const categories: string[] = [];
  const { app, post, request } = await fixture(t, { clientFactory: () => ({
    setModels() {}, async complete(input: any) {
      categories.push(input.category);
      return input.category === 'research' ? {
        text: JSON.stringify({ summary: 'La documentación permite explorar una hipótesis concreta.', alternatives: [{ name: 'Alternativa de prueba', url: 'https://example.test/consultada', fit: 'Cubre parte del problema.', limitations: 'Falta contraste humano.' }], uncertainties: ['Demanda sin validar.'], counterEvidence: [], nextTest: 'Probar una interacción con personas del segmento.', recommendation: 'explore' }),
        sources: [{ title: 'Fuente consultada de prueba', url: 'https://example.test/consultada' }], usage: {}, costUsd: 0.01,
      } : {
        text: JSON.stringify({ scenario: prototypeScenario, html: '<!doctype html><html lang="es"><head><title>Prototipo sintético</title></head><body><h1>Ejemplo con datos ficticios</h1><button>Probar interacción local</button></body></html>', notes: 'Prototipo de prueba.' }),
        sources: [], usage: {}, costUsd: 0.01,
      };
    },
  }) });
  await configureResearch(post);
  await addResearchCase(app, 'explore-case');
  assert.equal((await post('/api/opportunities/explore-case/research', {})).status, 202);
  await finishJobs(app);
  const state = await (await request('/api/state')).json();
  const opportunity = state.world.opportunities.find((item: any) => item.id === 'explore-case');
  assert.equal(opportunity.status, 'researched');
  assert.equal(opportunity.resolutionSuggested, false);
  // The prototype is ordered from an idea: research alone unlocks the idea stage, not the prototype.
  assert.equal(opportunity.eligibility.canIdea, true);
  assert.equal(opportunity.eligibility.canPrototype, false);
  assert.match(opportunity.eligibility.prototypeBlockedReason, /idea/i);
  const early = await post('/api/opportunities/explore-case/prototype', {});
  assert.equal(early.status, 400);
  assert.match(early.body.error, /idea/i);
  assert.deepEqual(categories, ['research']);
  await app.engine.mutate(world => {
    const card = world.opportunities.find(item => item.id === 'explore-case')!;
    card.idea = { oneLiner: 'Idea de prueba para el prototipo.' };
    card.ideaResearchRevision = card.researchRevision;
  });
  const ready = (await (await request('/api/state')).json()).world.opportunities.find((item: any) => item.id === 'explore-case');
  assert.equal(ready.eligibility.canPrototype, true);
  assert.equal(ready.eligibility.prototypeBlockedReason, null);
  assert.equal((await post('/api/opportunities/explore-case/prototype', {})).status, 202);
  await finishJobs(app);
  assert.deepEqual(categories, ['research', 'margin']);
  assert.equal(app.engine.getState().opportunities.find(item => item.id === 'explore-case')!.prototypeStatus, 'ready');
  const details = async () => (await (await request('/api/opportunities/explore-case')).json()).card;
  const generated = await details();
  assert.equal(generated.prototype.status, 'generated');
  assert.deepEqual(generated.prototype.scenario, prototypeScenario);
  const record = (data: object) => post('/api/opportunities/explore-case/prototype-test', {
    caseVersion: generated.caseVersion, prototypeId: generated.prototype.id, kind: 'human', outcome: 'failed',
    note: 'No encontró el control.', ...data,
  });
  for (const invalid of [{ prototypeId: 'otro' }, { outcome: 'passed' }, { note: '  ' }, { caseVersion: 'vieja' }])
    assert.equal((await record(invalid)).status, 400);
  assert.equal((await record({})).status, 200);
  assert.equal((await record({})).status, 400);
  const tested = await details();
  assert.deepEqual(tested.prototype.checks.map((check: any) => [check.kind, check.outcome]), [['human', 'failed']]);
  assert.deepEqual(categories, ['research', 'margin']);
});

test('regenerar un prototipo conserva su referencia anterior y ambos artefactos tras reiniciar', async t => {
  let calls = 0;
  const { app, post, directory } = await fixture(t, { clientFactory: () => ({ setModels() {}, async complete(input: any) {
    assert.equal(input.category, 'margin');
    calls++;
    return { text: JSON.stringify({ scenario: prototypeScenario, html: `<!doctype html><html lang="es"><head><title>Variante ${calls}</title></head><body><h1>Ejemplo ficticio de variante ${calls}</h1><button>Probar interacción local</button></body></html>`, notes: `Variante de prueba ${calls}.` }), sources: [], usage: {}, costUsd: 0.01 };
  } }) });
  await configureResearch(post);
  await addResearchCase(app, 'regenerated-prototype');
  await app.engine.mutate(world => {
    const opportunity = world.opportunities.find(item => item.id === 'regenerated-prototype')!;
    opportunity.status = 'researched';
    opportunity.research = { summary: 'Investigación de prueba.', recommendation: 'explore', sources: [{ title: 'Fuente de prueba', url: 'https://example.test/consultada' }] };
    opportunity.idea = { oneLiner: 'Idea de prueba para el prototipo.' };
  });
  const path = '/api/opportunities/regenerated-prototype/prototype';
  assert.equal((await post(path, {})).status, 202);
  await finishJobs(app);
  const first = app.engine.getState().opportunities.find(item => item.id === 'regenerated-prototype')!.prototype as any;
  const firstHtml = await readFile(join(directory, 'prototypes', first.id, 'index.html'), 'utf8');
  assert.equal((app.engine.getState().opportunities.find(item => item.id === 'regenerated-prototype')!.reviewHistory as any[] | undefined)?.length ?? 0, 0);
  assert.equal((await post(path, {})).status, 202);
  await finishJobs(app);
  const opportunity = app.engine.getState().opportunities.find(item => item.id === 'regenerated-prototype')!;
  const second = opportunity.prototype as any;
  assert.notEqual(second.id, first.id);
  assert.equal(second.notes, 'Variante de prueba 2.');
  const replacement = (opportunity.reviewHistory as any[]).filter(item => item.kind === 'prototype_replaced');
  assert.equal(replacement.length, 1);
  assert.deepEqual(replacement[0].prototypeSnapshot, first);
  assert.equal(replacement[0].actor, 'system');
  assert.equal(typeof replacement[0].realTime, 'number');
  assert.equal(replacement[0].simTime, app.engine.getState().simTime);
  assert.equal(await readFile(join(directory, 'prototypes', first.id, 'index.html'), 'utf8'), firstHtml);
  assert.match(await readFile(join(directory, 'prototypes', second.id, 'index.html'), 'utf8'), /variante 2/);
  assert.equal(calls, 2);

  await app.close();
  const restored = await createApplication({ dataDir: directory, tickEnabled: false });
  try {
    const saved = restored.snapshot().world.opportunities.find(item => item.id === 'regenerated-prototype')!;
    assert.deepEqual(saved.prototype, second);
    assert.deepEqual((saved.reviewHistory as any[]).find(item => item.kind === 'prototype_replaced').prototypeSnapshot, first);
  } finally { await restored.close(); }
});

test('un fallo de investigación manual queda registrado para evitar reintentos automáticos', async t => {
  let calls = 0;
  const { app, post, request } = await fixture(t, { clientFactory: () => ({
    setModels() {}, async complete() { calls++; throw new Error('Fallo de transporte simulado; no se reintenta.'); },
  }) });
  await configureResearch(post);
  await addResearchCase(app, 'manual-failure');
  assert.equal((await post('/api/opportunities/manual-failure/research', {})).status, 202);
  await finishJobs(app);
  const state = await (await request('/api/state')).json();
  const opportunity = state.world.opportunities.find((item: any) => item.id === 'manual-failure');
  assert.equal(opportunity.status, 'candidate');
  assert.equal(typeof opportunity.researchAttemptedAt, 'number');
  assert.ok(opportunity.researchError);
  assert.equal(opportunity.autoResearchAttemptedAt, undefined);
  assert.equal(calls, 1);
});

test('los habitantes aprenden en la web y consultan mentores mediante la categoría de vida', async t => {
  const calls: any[] = [];
  const { app, post, request } = await fixture(t, { clientFactory: () => ({
    setModels() {}, async complete(input: any) {
      calls.push(input);
      return { text: JSON.stringify({ summary: 'Una alternativa que conviene probar con cautela.' }), sources: [{ title: 'Documentación consultada de prueba', url: 'https://example.test/consultada' }], usage: {}, costUsd: 0.001 };
    },
  }) });
  const now = new Date();
  assert.equal((await post('/api/settings', { apiKey: 'sk-ant-only-fake-learning-key', billingCycleStart: new Date(now.getFullYear(), now.getMonth(), 1).toISOString(), billingCycleEnd: new Date(now.getFullYear(), now.getMonth() + 1, 1).toISOString() })).status, 200);
  let state = await (await request('/api/state')).json();
  assert.equal(state.world.capabilities.publicWebSearch, false);
  assert.equal(state.world.capabilities.councilConsultation, false);
  assert.ok(state.world.councilMentors.some((mentor: any) => mentor.id === 'socrates' && mentor.fictional));
  assert.equal((await post('/api/control', { action: 'mode', mode: 'claude' })).status, 200);

  const search = await app.engine.act('lucia', { kind: 'web_search', minutes: 10, payload: { query: 'Cómo organizar una lista de compra compartida' } }, 'resident-search-case');
  assert.equal(search.outcome, 'applied');
  const consultation = await app.engine.act('marcos', { kind: 'consult', minutes: 10, payload: { query: 'Cómo practicar una receta sin desperdiciar ingredientes', mentorId: 'socrates' } }, 'resident-consult-case');
  assert.equal(consultation.outcome, 'applied');
  assert.deepEqual(calls.map(call => [call.category, call.webSearch]), [['life', true], ['life', false]]);
  assert.deepEqual(calls.map(call => JSON.parse(call.messages[0].content).context.resident.id), ['lucia', 'marcos']);
  assert.ok(calls.every(call => !JSON.stringify(call).includes('sk-ant-only-fake-learning-key')));
  state = await (await request('/api/state')).json();
  assert.equal(state.world.capabilities.publicWebSearch, true);
  assert.equal(state.world.capabilities.councilConsultation, true);
  assert.equal(state.world.capabilities.externalAccess, 'read_only');
  assert.equal(state.world.capabilities.installsApps, false);
  assert.equal(state.world.capabilities.sendsExternalMessages, false);
  assert.equal(state.budget.limitUsd, 85);
  assert.equal(state.budget.pilot.enabled, true);
  assert.equal(state.budget.pilot.limitUsd, 5);
});

test('el aprendizaje de un habitante respeta el piloto agotado antes de llamar a Claude', async t => {
  let calls = 0;
  const { app, post } = await fixture(t, { clientFactory: () => ({
    setModels() {}, async complete() { calls++; throw new Error('No debe llamar a Claude con el piloto agotado.'); },
  }) });
  const now = new Date();
  assert.equal((await post('/api/settings', { apiKey: 'sk-ant-only-fake-pilot-key', billingCycleStart: new Date(now.getFullYear(), now.getMonth(), 1).toISOString(), billingCycleEnd: new Date(now.getFullYear(), now.getMonth() + 1, 1).toISOString() })).status, 200);
  assert.equal((await post('/api/control', { action: 'mode', mode: 'claude' })).status, 200);
  app.ledger.reserve({ id: 'full-pilot-reservation', category: 'life', maxUsd: 5, model: 'test-model', purpose: 'Piloto reservado por otra actividad' });
  await assert.rejects(app.engine.act('lucia', { kind: 'web_search', minutes: 10, payload: { query: 'Cómo compartir tareas de la compra' } }, 'blocked-learning'), /piloto|presupuesto/i);
  assert.equal(calls, 0);
  assert.equal(app.ledger.summary().pilot.remainingUsd, 0);
  assert.equal(app.ledger.summary().reservedUsd, 5);
  assert.equal(app.ledger.summary().spentUsd, 0);
  assert.notEqual(app.engine.getState().status, 'running');
});

test('el reloj del piloto cuenta esperas activas y excluye suspensión durante una decisión pendiente', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  let clock = Date.parse('2026-11-11T12:00:00Z');
  let finish!: (value: any) => void;
  const gate = new Promise(resolve => { finish = resolve; });
  let calls = 0;
  const response = { text: JSON.stringify({ kind: 'wait', minutes: 15, payload: [] }), sources: [], usage: {}, costUsd: 0.001 };
  // Unblock before the fixture's close hook, including on assertion failures.
  t.after(() => { finish(response); });
  const { app, post } = await fixture(t, { tickEnabled: true, now: () => clock, clientFactory: () => ({
    setModels() {}, async complete() { calls++; return gate; },
  }) });
  assert.equal((await post('/api/settings', { apiKey: 'sk-ant-only-fake-clock-key', billingDay: 16 })).status, 200);
  assert.equal((await post('/api/control', { action: 'mode', mode: 'claude' })).status, 200);
  for (let index = 0; index < 3; index++) { clock += 1000; t.mock.timers.tick(1000); }
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 1, JSON.stringify({ mode: app.engine.getState().mode, status: app.engine.getState().status, pauseReason: app.engine.getState().pauseReason, time: app.ledger.summary().pilot.activeMs }));
  assert.ok(app.engine.getState().pendingDecision);
  assert.equal(app.ledger.summary().pilot.activeMs, 3000);
  for (let index = 0; index < 3; index++) { clock += 1000; t.mock.timers.tick(1000); }
  assert.equal(app.ledger.summary().pilot.activeMs, 6000);

  clock += 8 * 3_600_000;
  t.mock.timers.tick(1000);
  assert.equal(app.ledger.summary().pilot.activeMs, 6000);
  clock += 1000;
  t.mock.timers.tick(1000);
  assert.equal(app.ledger.summary().pilot.activeMs, 7000);
  finish(response);
  for (let attempt = 0; attempt < 100 && app.engine.getState().pendingDecision; attempt++) await new Promise(resolve => setImmediate(resolve));
  assert.equal(app.engine.getState().pendingDecision, null);
  assert.equal(app.ledger.summary().pilot.activeMs, 7000);
  assert.equal((await post('/api/control', { action: 'pause' })).status, 200);
  clock += 2000;
  t.mock.timers.tick(2000);
  assert.equal(app.ledger.summary().pilot.activeMs, 7000);
});

test('el observador incorpora aspiraciones ejecutadas como candidatas sintéticas trazables', async t => {
  let evidence: string[] = [];
  let chargedCategory = '';
  const { app, post } = await fixture(t, { clientFactory: () => ({
    setModels() {},
    async complete(input: any) {
      chargedCategory = input.category;
      return { text: JSON.stringify({ candidates: [{ semanticKey: 'actividades-en-comun', title: 'Coordinar una afición compartida', problem: 'Dos experiencias expresan una aspiración; hay que investigar las soluciones disponibles.', evidenceIds: evidence, limitations: ['Falta contrastar con personas reales'] }], counterEvidence: [] }), usage: {}, sources: [], costUsd: 0.001 };
    },
  }) });
  const now = new Date();
  await post('/api/settings', { apiKey: 'sk-ant-fake-observer-key', billingCycleStart: new Date(now.getFullYear(), now.getMonth(), 1).toISOString(), billingCycleEnd: new Date(now.getFullYear(), now.getMonth() + 1, 1).toISOString() });
  const one = await app.engine.act('lucia', { kind: 'reflect', minutes: 2, content: 'Me gustaría encontrar tiempo para una actividad con otras personas del barrio.' });
  const two = await app.engine.act('marcos', { kind: 'reflect', minutes: 2, content: 'Quiero coordinar una afición compartida y comprobar qué grupos existen.' });
  evidence = [one.id, two.id];
  await app.runObservation();
  const candidate = app.engine.getState().opportunities.find(item => item.semanticKey === 'actividades-en-comun');
  assert.ok(candidate);
  assert.equal(candidate.status, 'candidate');
  assert.equal(candidate.synthetic, true);
  assert.deepEqual(candidate.evidenceIds, evidence);
  assert.equal(chargedCategory, 'life');
  assert.ok(candidate.limitations.some(item => item.includes('sintética')));
});

test('una curiosidad de ocio conserva su hilo desde la reflexión hasta una carencia concreta', async t => {
  let now = Date.parse('2026-11-11T09:00:00Z');
  let turns = 0, searches = 0, observations = 0;
  const question = 'Quiero practicar cerámica con otras personas después del trabajo sin comprar un torno.';
  const gap = 'Los talleres que encontré acaban antes de que salga del trabajo. Probaría una sesión compartida por la tarde con material prestado.';
  const result = (body: unknown, sources: { title: string; url: string }[] = []) =>
    ({ text: JSON.stringify(body), sources, usage: {}, costUsd: 0.001 });
  const { app, post } = await fixture(t, { now: () => now, clientFactory: () => ({
    setModels() {},
    async complete(input: any) {
      const material = JSON.parse(input.messages[0].content);
      if (input.webSearch) {
        searches++;
        assert.match(material.query, /cerámica.*tarde/);
        return result({ summary: 'El centro ofrece material prestado, pero los turnos publicados son de mañana.', webFit: 'partial' },
          [{ title: 'Horario del taller de prueba', url: 'https://example.org/ceramica' }]);
      }
      if (input.purpose === 'Observación de la comunidad') {
        observations++;
        const learning = material.events.find((event: any) => event.action === 'web_search');
        const followUp = material.events.find((event: any) => event.description.includes(gap));
        assert.equal(learning?.webFit, 'partial');
        assert.ok(followUp);
        return result({ candidates: [{ semanticKey: 'taller-ceramica-tarde', title: 'Cerámica en grupo después del trabajo',
          problem: 'Una vecina busca material prestado y un turno compatible.', evidenceIds: [learning.id, followUp.id], limitations: [] }], counterEvidence: [] });
      }
      turns++;
      assert.equal(material.resident.id, 'julia');
      if (turns <= 3) return result({ kind: 'leisure', minutes: 1, content: 'Cerámica', payload: [] });
      if (turns === 4) {
        // The interest named as content reads as its activity, in the gerund: never the key.
        assert.match(material.repeatedLeisure, /Haciendo cerámica/);
        return result({ kind: 'reflect', minutes: 1, content: question, payload: [] });
      }
      if (turns === 5) {
        assert.ok(material.recentReflections.some((entry: any) => entry.text.includes(question)));
        assert.ok(material.actionsAvailable.some((action: any) => action.kind === 'web_search'));
        return result({ kind: 'web_search', minutes: 5, payload: [{ key: 'query', value: 'Taller de cerámica por la tarde con material prestado' }] });
      }
      assert.equal(turns, 6);
      assert.ok(material.recentKnowledge.some((entry: any) => entry.webFit === 'partial'));
      assert.ok(!material.actionsAvailable.some((action: any) => action.kind === 'web_search'));
      return result({ kind: 'reflect', minutes: 30, content: gap, payload: [] });
    },
  }) });
  await post('/api/settings', { apiKey: 'sk-ant-only-fake-discovery-key', billingDay: 16 });
  await app.engine.mutate(world => {
    for (const resident of world.agents) resident.nextDecisionAt = world.simTime + (resident.id === 'julia' ? 0 : 3_600_000);
  });
  await post('/api/control', { action: 'mode', mode: 'claude' });
  await post('/api/control', { action: 'speed', speed: 20 });
  for (let tick = 0; tick < 10 && turns < 6; tick++) await app.engine.tick(now += 3_000);
  assert.equal(app.engine.getState().status, 'running');
  assert.equal(turns, 6);
  assert.equal(searches, 1);
  await app.runObservation();
  assert.equal(observations, 1);
  const candidate = app.engine.getState().opportunities.find(item => item.semanticKey === 'taller-ceramica-tarde');
  assert.ok(candidate?.synthetic);
  assert.equal(candidate.evidenceIds.length, 2);
});

test('el panel acepta además los orígenes configurados, como la dirección de la tailnet, y ninguno más', async t => {
  const tailnet = 'https://mac.ejemplo-tailnet.ts.net:8446';
  const { request, post } = await fixture(t, { allowedOrigins: [tailnet, 'javascript:alert(1)', 'https://otra.example/ruta'] });
  const from = async (host: string, origin?: string) => (await request('/api/state', { headers: { Host: host, ...(origin ? { Origin: origin } : {}) } })).status;
  assert.equal(await from('mac.ejemplo-tailnet.ts.net:8446', tailnet), 200);
  assert.equal(await from('mac.ejemplo-tailnet.ts.net:8446'), 200);
  assert.equal(await from('127.0.0.1:4317', tailnet), 200);
  // Its Host without its port, another Origin, or an address given with a path: none of them.
  assert.equal(await from('mac.ejemplo-tailnet.ts.net'), 403);
  assert.equal(await from('mac.ejemplo-tailnet.ts.net:8446', 'https://otro-sitio.example'), 403);
  assert.equal(await from('otra.example'), 403);
  // What changes things works from there too.
  assert.equal((await post('/api/control', { action: 'pause' }, { Host: 'mac.ejemplo-tailnet.ts.net:8446', Origin: tailnet })).status, 200);
  assert.deepEqual(allowedOrigins(` ${tailnet} , http://a.example:80/, ftp://x.example, https://u:p@h.example, https://b.example/?q=1, ${tailnet}`),
    [{ origin: tailnet, host: 'mac.ejemplo-tailnet.ts.net:8446' }, { origin: 'http://a.example', host: 'a.example' }]);
  assert.deepEqual([allowedOrigins(undefined), allowedOrigins(''), allowedOrigins('no es una dirección')], [[], [], []]);
});

test('un enlace desde otra app abre el panel y las demos estáticas, y conserva la protección de la API', async t => {
  const tailnet = 'https://mac.ejemplo-tailnet.ts.net:8446';
  const { request, post } = await fixture(t, { allowedOrigins: [tailnet] });
  // What Chrome sends when the link is tapped in another app (a Custom Tab) or clicked on another site.
  const link = { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document' };
  for (const host of ['mac.ejemplo-tailnet.ts.net:8446', '127.0.0.1:4317']) {
    for (const path of ['/', '/propuestas/mesa.html', '/propuestas/tablero.html?prueba=1']) {
      const page = await request(path, { headers: { Host: host, ...link } });
      assert.equal(page.status, 200, `${host}${path}`);
      assert.match(page.headers.get('content-type') ?? '', /text\/html/);
      assert.match(page.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/);
    }
    assert.equal((await request('/index.html', { method: 'HEAD', headers: { Host: host, ...link } })).status, 200, host);
  }
  // Only the page, only as a navigation, only from a Host it answers to.
  assert.equal((await request('/', { headers: { Host: 'otra.example', ...link } })).status, 403);
  assert.equal((await request('/', { headers: { Host: '127.0.0.1:4317', 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'no-cors', 'Sec-Fetch-Dest': 'script' } })).status, 403);
  assert.equal((await request('/', { headers: { Host: '127.0.0.1:4317', 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'iframe' } })).status, 403);
  for (const path of ['/api/state', '/%61pi/state', '/app.js', '/propuestas/demo.js', '/propuestas/mesa.css',
    '/propuestas/borrador.html', '/prototypes/00000000-0000-4000-8000-000000000000/index.html'])
    assert.equal((await request(path, { headers: { Host: '127.0.0.1:4317', ...link } })).status, 403, path);
  assert.equal((await request('/propuestas/mesa.html', { headers: { Host: 'otra.example', ...link } })).status, 403);
  assert.equal((await request('/propuestas/mesa.html', { headers: { Host: '127.0.0.1:4317', Origin: 'https://otro-sitio.example', ...link } })).status, 403);
  assert.equal((await request('/propuestas/tablero.html', { headers: { Host: '127.0.0.1:4317', ...link, 'Sec-Fetch-Dest': 'iframe' } })).status, 403);
  assert.equal((await request('/propuestas/tablero.html', { method: 'POST', headers: { Host: '127.0.0.1:4317', ...link } })).status, 403);
  assert.equal((await post('/api/control', { action: 'pause' }, { Host: '127.0.0.1:4317', ...link })).status, 403);
  assert.equal((await request('/', { method: 'POST', headers: { Host: '127.0.0.1:4317', ...link } })).status, 403);
});

test('sin orígenes configurados, el panel solo responde a 127.0.0.1 y localhost', async t => {
  const { request } = await fixture(t, { allowedOrigins: [] });
  assert.equal((await request('/api/state', { headers: { Host: 'mac.ejemplo-tailnet.ts.net:8446' } })).status, 403);
  assert.equal((await request('/api/state', { headers: { Host: 'localhost:4317' } })).status, 200);
});
