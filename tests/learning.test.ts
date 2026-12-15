import assert from 'node:assert/strict';
import test from 'node:test';
import type { CompleteInput, CompleteResult } from '../src/claude.ts';
import { COUNCIL_MENTORS, getMentor } from '../src/council.ts';
import { performResidentLearning } from '../src/learning.ts';
import type { ResidentLearningInput } from '../src/learning.ts';
import { SimulationEngine } from '../src/simulation/engine.ts';
import { Storage } from '../src/storage.ts';

function request(kind: 'web_search' | 'consult' = 'web_search'): ResidentLearningInput {
  return {
    actionId: 'learning:lucia:1', action: { kind, payload: { query: 'Cómo organizar los turnos', ...(kind === 'consult' ? { mentorId: 'socrates' } : {}) } },
    simTime: 1_000_000,
    context: {
      resident: { id: 'lucia', name: 'Lucía', occupation: 'Atención por turnos', personality: ['curiosa'], goals: ['Descansar'], interests: ['pintura'], knownTools: ['notes'] },
      observations: [{ id: 'event:lucia', title: 'Un turno cambió', description: 'Me avisaron ayer', agentIds: ['lucia'], source: 'claude' }],
      memories: [{ id: 'memory:lucia', eventId: 'event:lucia', kind: 'observed', text: 'Avisar con tiempo sí ayudó' }],
      knownTools: [{ id: 'notes', name: 'Notas', description: 'Apuntes genéricos locales' }],
    },
  };
}

function fake(overrides: Partial<CompleteResult> = {}) {
  const calls: CompleteInput[] = [];
  return {
    calls,
    async complete(input: CompleteInput): Promise<CompleteResult> {
      calls.push(input);
      return { text: JSON.stringify({ summary: 'Prueba un aviso sencillo y observa si ayuda.' }), sources: [], usage: {}, costUsd: 0.001, ...overrides };
    },
  };
}

test('los cuatro mentores son adaptaciones ficticias explícitas, trazables e inmutables', () => {
  assert.deepEqual(COUNCIL_MENTORS.map(mentor => mentor.id), ['socrates', 'feynman', 'meadows', 'aurelius']);
  for (const mentor of COUNCIL_MENTORS) {
    assert.equal(getMentor(mentor.id), mentor);
    assert.equal(mentor.fictional, true);
    assert.match(mentor.inspiration, /inspirado|inspirada/);
    assert.match(mentor.inspiration, /ficticio/);
    assert.ok(mentor.method.length > 100);
    assert.ok(mentor.biases.length >= 2);
    assert.equal(mentor.sourceFile, `council-${mentor.id}.md`);
    assert.ok(Object.isFrozen(mentor));
    assert.ok(Object.isFrozen(mentor.biases));
    assert.equal('prompt' in mentor, false);
  }
  assert.ok(Object.isFrozen(COUNCIL_MENTORS));
  for (const unknown of ['__proto__', 'inventado', '', 1, null]) assert.equal(getMentor(unknown), undefined);
});

test('la búsqueda cotidiana usa vida y una sola llamada con fuentes del cliente, no URLs escritas en JSON', async () => {
  const client = fake({
    text: JSON.stringify({ summary: 'Hay una opción para comprobar.', sources: [{ title: 'Inventada', url: 'https://inventada.test/' }] }),
    sources: [{ title: 'Ayuda oficial', url: 'https://oficial.test/ayuda' }], costUsd: 0.013,
  });
  const result = await performResidentLearning(client, request());
  assert.equal(client.calls.length, 1);
  const call = client.calls[0];
  assert.equal(call.category, 'life');
  assert.equal(call.model, undefined, 'usa el modelo de vida configurado por el cliente');
  assert.equal(call.webSearch, true);
  assert.equal(call.maxTokens, 4096);
  assert.match(call.system, /fuentes primarias/);
  assert.match(call.system, /una sola búsqueda/);
  assert.match(call.system, /app, actividad, comunidad o alternativa sin software/);
  assert.match(call.system, /criterios concretos de acceso, coste o uso/);
  assert.equal(result.kind, 'web_search');
  assert.equal(result.costUsd, 0.013);
  assert.equal(result.confidence, 'consulted_sources');
  assert.deepEqual(result.sources, [{ title: 'Ayuda oficial', url: 'https://oficial.test/ayuda' }]);
  assert.equal(result.mentorId, undefined);
});

test('una búsqueda sin fuentes consultadas conserva la incertidumbre y no inventa verificación', async () => {
  const client = fake({ text: JSON.stringify({ summary: 'Una idea todavía por contrastar.', webFit: 'no_fit_in_sources', sources: [{ url: 'https://inventada.test/' }] }) });
  const result = await performResidentLearning(client, request());
  assert.equal(result.confidence, 'unverified');
  assert.deepEqual(result.sources, []);
  assert.match(result.summary, /^Sin fuentes verificadas:/);
  assert.equal(result.webFit, 'inconclusive');
  assert.equal(result.costUsd, 0.001);
});

test('el encaje se conserva con fuentes consultadas y las conclusiones negativas se acotan', async () => {
  const sources = [{ title: 'Funciones y condiciones', url: 'https://oficial.test/funciones' }];
  for (const [supplied, expected] of [
    ['fits', 'fits'], ['partial', 'partial'], ['no_fit_in_sources', 'no_fit_in_sources'],
    ['nothing_exists', 'inconclusive'], [undefined, 'inconclusive'],
  ] as const) {
    const client = fake({ text: JSON.stringify({ summary: 'La opción revisada exige conexión.', webFit: supplied }), sources });
    const result = await performResidentLearning(client, request());
    assert.equal(result.webFit, expected);
    assert.equal(client.calls.length, 1);
    if (expected === 'no_fit_in_sources') assert.match(result.summary, /^Alcance limitado a las fuentes consultadas\./);
  }
});

test('las fuentes se acotan, deduplican y rechazan esquemas o credenciales inseguros', async () => {
  const sources = [
    { title: 'Código', url: 'javascript:alert(1)' }, { title: 'Local', url: 'file:///tmp/no' },
    { title: 'Con clave', url: 'https://usuario:clave@ejemplo.test/' },
    { title: 'Datos', url: 'data:text/html,hello' }, { title: 'Inválida', url: 'no-es-url' },
    { title: 'Primera', url: 'https://ejemplo.test' }, { title: 'La misma', url: 'https://ejemplo.test/' },
    ...Array.from({ length: 20 }, (_, i) => ({ title: `Fuente ${i}`, url: `https://fuente${i}.test/` })),
  ];
  const result = await performResidentLearning(fake({ sources }), request());
  assert.equal(result.sources.length, 8);
  assert.equal(result.sources.filter(source => source.url === 'https://ejemplo.test/').length, 1);
  for (const source of result.sources) {
    assert.ok(['http:', 'https:'].includes(new URL(source.url).protocol));
    assert.equal(new URL(source.url).username, '');
  }
});

test('cada consejo usa su método, reconoce ficción y no simula búsqueda ni autoridad real', async () => {
  const methods = ['tres preguntas', 'prueba observable', 'cadena causal', 'costes hundidos'];
  for (const [index, mentor] of COUNCIL_MENTORS.entries()) {
    const client = fake({
      sources: [{ title: 'No se consultó', url: 'https://ignorada.test/' }],
      text: JSON.stringify({ summary: 'Revisa lo que ya intentaste.', webFit: 'fits' }),
    });
    const input = request('consult');
    input.action.payload!.mentorId = mentor.id;
    const result = await performResidentLearning(client, input);
    assert.equal(client.calls.length, 1);
    const call = client.calls[0];
    assert.equal(call.category, 'life');
    assert.equal(call.maxTokens, 2048);
    assert.equal(call.webSearch, false);
    assert.match(call.system, /mentor ficticio/);
    assert.match(call.system, /no la persona real/);
    assert.match(call.system, /no tienes autoridad/i);
    assert.match(call.system, /no accedes a la web ni a secretos/);
    assert.ok(call.system.includes(methods[index]));
    assert.equal(result.mentorId, mentor.id);
    assert.equal(result.kind, 'consult');
    assert.equal(result.confidence, 'fictional_advice');
    assert.equal(result.webFit, undefined);
    assert.deepEqual(result.sources, []);
  }
});

test('las consultas reciben solo campos accesibles; no se serializan mundo, claves, buzones ni registros ajenos', async () => {
  const input = request('consult');
  input.context.world = { agents: [{ id: 'diego', inbox: ['foreign-world-secret'] }] };
  input.context.apiKey = 'fake-api-secret';
  input.context.resident = {
    ...(input.context.resident as object), apiKey: 'fake-resident-secret', inbox: ['own-inbox-not-requested'],
    extra: { owner: 'foreign-nested-secret' },
  };
  (input.context.observations as unknown[]).push({ id: 'private', description: 'foreign-observation-secret', agentIds: ['diego'] });
  (input.context.memories as unknown[]).push({ id: 'foreign', agentId: 'diego', text: 'foreign-memory-secret' });
  input.context.knowledge = [
    { agentId: 'diego', summary: 'foreign-knowledge-secret' },
    { agentId: 'lucia', summary: 'Conocimiento propio', extra: 'foreign-extra-secret' },
  ];
  (input.context.knownTools as unknown[]).push({ id: 'calendar', description: 'unknown-tool-secret' });
  const client = fake();
  await performResidentLearning(client, input);
  const serialized = client.calls[0].messages[0].content;
  assert.doesNotMatch(serialized, /secret|own-inbox-not-requested|apiKey|world/);
  const material = JSON.parse(serialized);
  assert.equal(material.context.resident.id, 'lucia');
  assert.equal(material.context.observations.length, 1);
  assert.equal(material.context.memories[0].text, 'Avisar con tiempo sí ayudó');
  assert.equal(material.context.knowledge.length, 1);
  assert.equal(material.context.knownTools[0].id, 'notes');
});

test('valida consulta, identidad y mentor antes de cualquier petición; normaliza espacios y controles', async () => {
  const client = fake();
  for (const query of [undefined, null, 42, '', '  ', 'ab', '\u0000x\n', 'x'.repeat(401)]) {
    const input = request();
    input.action.payload!.query = query;
    await assert.rejects(performResidentLearning(client, input), /consulta/i);
  }
  const unknownMentor = request('consult');
  unknownMentor.action.payload!.mentorId = 'inventado';
  await assert.rejects(performResidentLearning(client, unknownMentor), /mentor/i);
  const noIdentity = request();
  noIdentity.context = { resident: {} };
  await assert.rejects(performResidentLearning(client, noIdentity), /identidad/i);
  assert.equal(client.calls.length, 0);
  const sanitized = request();
  sanitized.action.payload!.query = '  Cómo\n\torganizar\u0000 turnos  ';
  await performResidentLearning(client, sanitized);
  assert.equal(JSON.parse(client.calls[0].messages[0].content).query, 'Cómo organizar turnos');
});

test('las consultas posteriores reciben recentKnowledge del motor con su confianza y fuentes acotadas', async () => {
  const input = request('consult');
  input.context.recentKnowledge = [
    { kind: 'web_search', query: 'Aprender a coordinar', summary: 'Un consejo por contrastar', confidence: 'consulted_sources',
      webFit: 'partial', sources: [{ title: 'Guía consultada', url: 'https://oficial.test/guia' }], extra: 'no-relay-extra' },
    { kind: 'consult', summary: 'Consejo privado ajeno', ownerId: 'diego' },
  ];
  const client = fake();
  await performResidentLearning(client, input);
  const context = JSON.parse(client.calls[0].messages[0].content).context;
  assert.equal(context.knowledge.length, 1);
  assert.equal(context.knowledge[0].confidence, 'consulted_sources');
  assert.equal(context.knowledge[0].webFit, 'partial');
  assert.deepEqual(context.knowledge[0].sources, [{ title: 'Guía consultada', url: 'https://oficial.test/guia' }]);
  assert.doesNotMatch(client.calls[0].messages[0].content, /privado ajeno|no-relay-extra/);
});

test('el motor conserva la valoración web en actividad y conocimiento y recupera solo reflexiones recientes propias', async t => {
  const storage = new Storage(':memory:');
  t.after(() => storage.close());
  const engine = new SimulationEngine(storage, { decisionProvider: async () => ({ kind: 'wait', minutes: 5 }) });
  engine.control({ action: 'mode', mode: 'claude' });
  const client = fake({ text: JSON.stringify({ summary: 'La agenda cubre los recordatorios y requiere conexión.', webFit: 'partial' }),
    sources: [{ title: 'Guía consultada', url: 'https://oficial.test/guia' }] });
  engine.setExternalActionProvider(input => performResidentLearning(client, input as ResidentLearningInput));
  const event = await engine.act('lucia', { kind: 'web_search', minutes: 10, payload: { query: 'Avisos de turnos sin conexión' } }, 'learning:lucia:fit');
  assert.equal(event.data?.webFit, 'partial');
  assert.equal(engine.getState().agents.find(agent => agent.id === 'lucia')?.knowledge?.at(-1)?.webFit, 'partial');
  await engine.mutate(world => {
    const lucia = world.agents.find(agent => agent.id === 'lucia')!;
    for (const [id, hours] of [['expired', 25], ['older', 3], ['recent', 2], ['latest', 1]] as const) {
      lucia.memories.push({ id, eventId: id, kind: 'reflection', text: 'Una reflexión propia'.repeat(70), simTime: world.simTime - hours * 3_600_000 });
    }
    for (let index = 0; index < 10; index++) {
      lucia.memories.push({ id: `ordinary-${index}`, eventId: `event-${index}`, kind: 'observed', text: 'Una rutina', simTime: world.simTime });
    }
  });
  const observation = engine.getObservation('lucia');
  const reflections = observation.recentReflections as { eventId: string; text: string }[];
  assert.deepEqual(reflections.map(memory => memory.eventId), ['recent', 'latest']);
  assert.ok(reflections.every(memory => memory.text.length <= 280));
  assert.deepEqual(engine.getObservation('dani').recentReflections, []);
  assert.equal((observation.recentKnowledge as { webFit?: string }[]).at(-1)?.webFit, 'partial');
  assert.ok((observation.observations as { id: string; actionKind?: string }[]).some(item => item.id === event.id && item.actionKind === 'web_search'));
});

test('los resúmenes y el contexto están acotados antes de guardar o enviar', async () => {
  for (const [kind, limit] of [['web_search', 1200], ['consult', 1000]] as const) {
    const input = request(kind);
    input.context.memories = Array.from({ length: 100 }, (_, id) => ({ id: String(id), text: 'a'.repeat(10_000) }));
    const client = fake({ text: JSON.stringify({ summary: 'x'.repeat(10_000) }) });
    const result = await performResidentLearning(client, input);
    assert.equal(result.summary.length, limit);
    const context = JSON.parse(client.calls[0].messages[0].content).context;
    assert.equal(context.memories.length, 8);
    assert.ok(context.memories.every((memory: any) => memory.text.length <= 450));
  }
});

test('los fallos pagados o resultados inválidos no provocan reintentos ni recuerdos inventados', async () => {
  const paidFailure = new Error('Respuesta truncada; consumo ya contabilizado');
  let attempts = 0;
  const failed = { async complete(): Promise<CompleteResult> { attempts++; throw paidFailure; } };
  await assert.rejects(performResidentLearning(failed, request()), error => error === paidFailure);
  assert.equal(attempts, 1);
  for (const text of ['texto sin JSON', 'null', '[]', '{}', '{"summary":42}', '{"summary":"  "}', JSON.stringify({ summary: '\u0000' })]) {
    const client = fake({ text });
    await assert.rejects(performResidentLearning(client, request()), /consumo permanece contabilizado/);
    assert.equal(client.calls.length, 1);
  }
  for (const costUsd of [-1, NaN, Infinity]) {
    const client = fake({ costUsd });
    await assert.rejects(performResidentLearning(client, request()), /consumo válido/);
    assert.equal(client.calls.length, 1);
  }
});
