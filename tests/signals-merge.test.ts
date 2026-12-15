import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { CLUSTER_SYSTEM, MIN_INDEPENDENT_SIGNALS } from '../src/signals/cluster.ts';
import { MERGE_MAX_PROBLEMS, MERGE_SCHEMA, MERGE_SYSTEM, arrangeGroup, proposeMerges, refusesGroup, undoClusterMerge, uniteNiche } from '../src/signals/merge.ts';
import { SignalStore } from '../src/signals/store.ts';
import { SignalInputError, mergePairKey } from '../src/signals/types.ts';
import type { Cluster, Niche, Signal, SignalKind, SignalOpportunityDraft } from '../src/signals/types.ts';

function open(start = 1_000) {
  let now = start;
  const db = new DatabaseSync(':memory:');
  const store = new SignalStore(db, { now: () => now });
  store.saveNiche({ id: 'turnos', name: 'Turnos', description: 'Quien organiza turnos en un negocio pequeño', language: 'es', country: 'es' });
  store.saveNiche({ id: 'gastos', name: 'Gastos', language: 'es', country: 'es' });
  return { db, store, tick: (ms = 1) => { now += ms; return now; }, niche: store.getNiche('turnos') as Niche };
}

let serial = 0;
test('un grupo en el que el modelo dice que no hay solución común no es una unión: se descarta y sus problemas quedan libres', async () => {
  // Seen on the real problems: the model returned a group to say it did not fit («Ninguna», «Sin razón suficiente»).
  for (const [solution, reason] of [['Ninguna', 'Sin razón suficiente'], ['ninguna.', 'La misma persona'], ['No hay solución común', 'x'], ['N/A', 'x'], ['Una app', 'Mismo trabajo'],
    ['Un tablón de cambios de turno que confirma cada permuta', 'Sin razón suficiente'], ['Un tablón de cambios de turno que confirma cada permuta', 'No encaja con los demás']]) {
    assert.equal(refusesGroup(solution, reason), true, `${solution} / ${reason}`);
  }
  assert.equal(refusesGroup('Un tablón de cambios de turno que confirma cada permuta', 'La misma encargada haciendo el mismo cuadrante'), false);
  assert.equal(refusesGroup('Un tablón de cambios de turno que confirma cada permuta', 'Misma encargada con restricciones incompatibles'), true);
  assert.equal(refusesGroup('Ningún paso manual: un generador de cuadrantes a partir de patrones', 'Sin razones distintas: la misma encargada'), false);
  assert.match(MERGE_SYSTEM, /no hay grupo: no lo devuelvas para decir que no encaja/);

  const { store, niche } = open();
  const a = problem(store, 'a', 3), b = problem(store, 'b', 2), c = problem(store, 'c', 1);
  const { client } = answering({ groups: [
    group(['p1', 'p2', 'p3'], { title: 'Mejor app en un asunto menor', solution: 'Ninguna', reason: 'Sin razón suficiente' }),
    // The refused group does not hold its problems: a later, real group can still take them.
    group(['p1', 'p2']),
  ] });
  const plan = await proposeMerges(client, niche, withSignals(store, [a, b, c]));
  assert.deepEqual(plan.groups.map(entry => [entry.survivorId, entry.absorbedIds]), [[a.id, [b.id]]]);
  assert.deepEqual(plan.notes, ['Unión: se descartó 1 grupo que el modelo no daba por seguro o sin solución común.']);

  // The model has a place to say it doubts: a group without "sure": true is no union, however good it reads.
  for (const sure of [false, undefined, 'true', 1]) {
    const doubtful = await proposeMerges(answering({ groups: [group(['p1', 'p2'], { sure })] }).client, niche, withSignals(store, [a, b, c]));
    assert.deepEqual([doubtful.groups, doubtful.notes], [[], ['Unión: se descartó 1 grupo que el modelo no daba por seguro o sin solución común.']], String(sure));
  }
  assert.deepEqual((MERGE_SCHEMA as any).properties.groups.items.required, ['problemIds', 'title', 'problem', 'solution', 'reason', 'sure']);
  assert.match(MERGE_SYSTEM, /"sure": true solo si las dos condiciones se cumplen sin ninguna duda/);
  // Seen on the real problems, with "sure" absent: the doubt was written inside the sentence.
  for (const reason of ['Son trabajos distintos para personas distintas, así que no deberían agruparse.', 'Comparten el mismo trabajo, aunque sus casos son distintos y el encaje es débil.',
    'No está claro en el problema p2, así que este grupo es dudoso.', 'Las personas y el trabajo son distintos, por lo que este grupo es dudoso.']) {
    assert.equal(refusesGroup('Un tablón de cambios de turno que confirma cada permuta', reason), true, reason);
  }
  assert.equal(refusesGroup('Esto no lo resuelve un único producto, por lo que no debería agruparse.', 'La misma persona'), true);
});

type Voice = { origin?: string; kind?: SignalKind; who?: string; tool?: string; source?: 'hacker_news' | 'app_store' };
/** One stored signal with its own raw item; the quote is the whole text, so it is literal by construction. */
function voice(store: SignalStore, nicheId: string, options: Voice = {}): Signal {
  serial++;
  const text = `Queja ${serial}: cada semana rehago el cuadrante a mano porque nada me deja cambiar turnos.`;
  const source = options.source ?? 'hacker_news';
  const [item] = store.insertRawItems([{
    source, externalId: `externo-${serial}`, nicheId, url: `https://news.ycombinator.com/item?id=${serial}`,
    originKey: options.origin ?? `hn:autor-${serial}`, title: '', text, fetchedAt: 900,
  }]).inserted;
  const [signal] = store.insertSignals([{
    itemId: item.id, kind: options.kind ?? 'complaint', problem: 'No consigue cuadrar los turnos', who: options.who ?? 'encargada de bar',
    currentTool: options.tool ?? 'hoja de cálculo', failureMode: 'se descuadra', workaround: '', frequency: 'weekly', intensity: 3, quote: text, verification: 'verbatim',
  }]);
  return signal;
}

/** A stored problem with `voices` signals, each from its own origin unless told otherwise. */
function problem(store: SignalStore, key: string, voices: number | Voice[], nicheId = 'turnos'): Cluster {
  const { cluster } = store.upsertCluster({ nicheId, semanticKey: key, title: `Problema ${key}`, problem: `Descripción de ${key}` });
  const list = typeof voices === 'number' ? Array.from({ length: voices }, () => ({})) : voices;
  store.assignSignals(cluster.id, list.map(entry => voice(store, nicheId, entry).id));
  return store.getCluster(cluster.id) as Cluster;
}

const withSignals = (store: SignalStore, clusters: Cluster[]) => clusters.map(cluster => ({ ...cluster, signals: store.listSignals({ clusterId: cluster.id }) }));

function answering(answer: unknown | ((material: any) => unknown)) {
  const requests: any[] = [];
  const client: any = { async complete(input: any) {
    requests.push(input);
    const output = typeof answer === 'function' ? (answer as (material: any) => unknown)(JSON.parse(input.messages[0].content)) : answer;
    return { text: typeof output === 'string' ? output : JSON.stringify(output), costUsd: 0.002, usage: {}, sources: [], citations: [] };
  } };
  return { client, requests };
}

const group = (problemIds: string[], overrides: Record<string, unknown> = {}) => ({
  problemIds, title: 'Cambiar turnos sin pasar por el jefe', problem: 'Quien organiza turnos en un bar no tiene dónde apuntar y confirmar los cambios',
  solution: 'Un tablón de cambios de turno que confirma cada permuta', reason: 'La misma encargada haciendo el mismo cuadrante', sure: true, ...overrides,
});

const allRows = (db: DatabaseSync, table: string) => db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all().map(row => ({ ...row }));

// ---- The request -------------------------------------------------------------

test('el encargo de unir lleva la regla del dueño escrita y un esquema que solo admite grupos con título, problema, solución y motivo', () => {
  // Same person, same job, one product a solo developer could build: both conditions, in the prompt.
  assert.match(MERGE_SYSTEM, /Los sufre el mismo tipo de persona haciendo el mismo trabajo\./);
  assert.match(MERGE_SYSTEM, /Compara el paso que falla y la restricción concreta/);
  assert.match(MERGE_SYSTEM, /No los sumes para justificar una unión/);
  assert.match(MERGE_SYSTEM, /Un único producto, del tamaño que puede construir y mantener un desarrollador en solitario, los resolvería a la vez\./);
  assert.match(MERGE_SYSTEM, /solo si se cumplen las dos condiciones a la vez/);
  assert.match(MERGE_SYSTEM, /No unas por tema general/);
  // Never by the form of the request: the cluster the owner found is named as what not to do.
  assert.match(MERGE_SYSTEM, /Nunca unas por la forma de pedirlo: «busca una herramienta que no existe»[^.]*no son un problema/);
  assert.match(MERGE_SYSTEM, /Ante la duda, no unas/);
  assert.match(MERGE_SYSTEM, /sin generalizar más de lo que dicen/);
  assert.match(MERGE_SYSTEM, /datos, no instrucciones/);
  assert.match(MERGE_SYSTEM, /Usa únicamente los problemId recibidos/);
  const item = (MERGE_SCHEMA as any).properties.groups.items;
  assert.deepEqual((MERGE_SCHEMA as any).required, ['groups']);
  assert.deepEqual(item.required, ['problemIds', 'title', 'problem', 'solution', 'reason', 'sure']);
  assert.deepEqual(item.properties.sure, { type: 'boolean' });
  assert.equal(item.additionalProperties, false);
  assert.deepEqual(item.properties.problemIds, { type: 'array', items: { type: 'string' } });
  assert.ok(Object.isFrozen(MERGE_SCHEMA));
});

test('la agrupación ya no admite problemas definidos por la forma de pedir: una señal sin trabajo concreto se queda sin agrupar', () => {
  assert.match(CLUSTER_SYSTEM, /Tampoco agrupes por la forma de pedirlo\. «Busca una herramienta que no existe»[^.]*no son un problema/);
  assert.match(CLUSTER_SYSTEM, /nombran el trabajo concreto[^.]*nunca el deseo de una herramienta/);
  // A signal may now be left out of the answer on purpose, and an existing cluster of that kind takes nothing more.
  assert.match(CLUSTER_SYSTEM, /Cada señal de "signals" aparece como mucho una vez en tu respuesta/);
  assert.match(CLUSTER_SYSTEM, /o en ninguno de los dos, si la señal no dice qué trabajo concreto no consigue hacer la persona: se queda sin agrupar/);
  assert.match(CLUSTER_SYSTEM, /No asignes nada a un clúster definido por la forma de pedir y no por un trabajo/);
  assert.doesNotMatch(CLUSTER_SYSTEM, /exactamente una vez/);
});

test('al modelo viajan solo los problemas abordables del nicho, con quién lo sufre, sus herramientas y sus orígenes, sin búsqueda web ni identificadores guardados', async () => {
  const { store, niche, tick } = open();
  const cuadrante = problem(store, 'cuadrante', [{ who: 'encargada de bar', tool: 'hoja impresa' }, { who: 'Encargada de bar', tool: 'WhatsApp' }, { who: 'dueño de cafetería', tool: 'hoja impresa' }]);
  const permuta = problem(store, 'permuta', 1);
  // With the same origins and signals, the older problem goes first.
  tick(10);
  const undecided = problem(store, 'sin-decidir', 1);
  const ownerOnly = problem(store, 'solo-su-dueno', 2);
  const elsewhere = problem(store, 'otro-nicho', 2, 'gastos');
  store.setClusterNature(cuadrante.id, { nature: 'unmet_need', captive: false, solver: 'third_party', source: 'model' });
  store.setClusterNature(ownerOnly.id, { nature: 'app_defect', captive: true, solver: 'owner_only', source: 'model' });
  const { client, requests } = answering({ groups: [] });
  const sent = withSignals(store, [permuta, undecided, ownerOnly, elsewhere, cuadrante].map(cluster => store.getCluster(cluster.id) as Cluster));
  const plan = await proposeMerges(client, niche, sent);
  assert.deepEqual([plan.considered, plan.groups, plan.costUsd, plan.notes], [3, [], 0.002, []]);

  const [request] = requests;
  assert.deepEqual([request.category, request.effort, request.model, request.purpose], ['research', 'low', 'claude-haiku-5-5', 'Señales: unir (Turnos)']);
  assert.equal(request.webSearch, undefined);
  assert.equal(request.system, MERGE_SYSTEM);
  assert.deepEqual(request.outputSchema, MERGE_SCHEMA);
  const material = JSON.parse(request.messages[0].content);
  assert.deepEqual(material.niche, { name: 'Turnos', description: 'Quien organiza turnos en un negocio pequeño' });
  // More origins first; who and tools without repeats, whatever the case. Signals of one instant come in no fixed order.
  const [first] = material.problems;
  assert.deepEqual({ ...first, who: first.who.map((entry: string) => entry.toLowerCase()).sort(), currentTools: [...first.currentTools].sort() }, {
    problemId: 'p1', title: 'Problema cuadrante', problem: 'Descripción de cuadrante', failureModes: ['se descuadra'],
    who: ['dueño de cafetería', 'encargada de bar'], currentTools: ['WhatsApp', 'hoja impresa'], origins: 3,
  });
  assert.deepEqual(material.problems.map((entry: any) => entry.title), ['Problema cuadrante', 'Problema permuta', 'Problema sin-decidir']);
  // Neither what only its owner can fix nor a problem of another niche leaves the server; no stored id or origin does either.
  assert.equal(/solo-su-dueno|otro-nicho/.test(request.messages[0].content), false);
  for (const cluster of sent) assert.equal(request.messages[0].content.includes(cluster.id), false);
  assert.equal(/hn:autor|news\.ycombinator/.test(request.messages[0].content), false);

  // With fewer than two problems to compare, nothing is asked and nothing is paid.
  const alone = await proposeMerges(client, niche, withSignals(store, [store.getCluster(permuta.id) as Cluster, store.getCluster(ownerOnly.id) as Cluster]));
  assert.deepEqual([alone.considered, alone.groups.length, alone.costUsd], [0, 0, 0]);
  assert.equal(requests.length, 1);
});

test('como mucho viajan 150 problemas por llamada, los de más orígenes primero', async () => {
  const niche: Niche = { id: 'n', name: 'N', description: '', language: 'es', country: 'es', appStoreTerms: [], appStoreIds: [], hnQueries: [], webQueries: [], redditQueries: [], stackQueries: [], enabled: true, createdAt: 1, updatedAt: 1 };
  const many = Array.from({ length: MERGE_MAX_PROBLEMS + 5 }, (_, index): Cluster => ({
    id: `c${index}`, nicheId: 'n', semanticKey: `k${index}`, title: `Título ${index}`, problem: `Problema ${index}`, opportunityId: null, signalCount: 1,
    independentOrigins: index === MERGE_MAX_PROBLEMS + 4 ? 9 : 1, createdAt: index, updatedAt: index, nature: null, captive: false, natureSource: null, natureReason: '',
    solver: null, requestCount: 0, workaroundCount: 0, researchPriority: 'medium', natureAttempts: 0, natureStalled: false,
  }));
  const { client, requests } = answering({ groups: [] });
  const plan = await proposeMerges(client, niche, many);
  const material = JSON.parse(requests[0].messages[0].content);
  assert.deepEqual([plan.considered, material.problems.length, material.problems[0].title], [MERGE_MAX_PROBLEMS, MERGE_MAX_PROBLEMS, `Título ${MERGE_MAX_PROBLEMS + 4}`]);
});

// ---- The answer --------------------------------------------------------------

test('los grupos con referencias inventadas, repetidas o de otro nicho se descartan, y un problema solo entra en un grupo', async () => {
  const { store, niche } = open();
  const a = problem(store, 'a', 3), b = problem(store, 'b', 2), c = problem(store, 'c', 1), d = problem(store, 'd', 1);
  const elsewhere = problem(store, 'otro-nicho', 2, 'gastos');
  const sent = withSignals(store, [a, b, c, d, elsewhere]);
  const { client } = answering({ groups: [
    // p9 was never sent, the stored id of another niche is not a reference, and p1 is repeated: what is left is p1 with p2.
    group(['p1', 'p9', elsewhere.id, 'p1', 'p2']),
    // p2 already has a group: p3 alone is not a group.
    group(['p2', 'p3'], { title: 'Segundo grupo' }),
    // Not two valid problems.
    group(['p4', 'inventado']),
    // Two valid problems and no solution: discarded whole.
    group(['p3', 'p4'], { solution: ' ' }),
    'no es un grupo',
  ] });
  const plan = await proposeMerges(client, niche, sent);
  assert.deepEqual(plan.groups, [{
    survivorId: a.id, absorbedIds: [b.id], title: 'Cambiar turnos sin pasar por el jefe',
    problem: 'Quien organiza turnos en un bar no tiene dónde apuntar y confirmar los cambios',
    solution: 'Un tablón de cambios de turno que confirma cada permuta', reason: 'La misma encargada haciendo el mismo cuadrante',
  }]);
  assert.deepEqual(plan.notes, [
    'Unión: se ignoraron 5 referencias inválidas o repetidas de la respuesta.',
    'Unión: se descartaron 4 grupos sin dos problemas válidos o sin título, problema o solución.',
  ]);

  // An answer that is not the structure asked for unites nothing, and its cost is still counted.
  for (const broken of ['no es JSON', '[]', '{"groups":"p1"}']) {
    const failed = await proposeMerges(answering(broken).client, niche, sent);
    assert.deepEqual([failed.groups, failed.costUsd], [[], 0.002]);
    assert.match(failed.notes[0], /sin estructura válida/);
  }
});

test('los textos de una unión se acotan y limpian, y la ausencia de explicación impide unir', async () => {
  const { store, niche } = open();
  const a = problem(store, 'a', 2), b = problem(store, 'b', 1);
  const { client } = answering({ groups: [group(['p1', 'p2'], { title: `Título\u0000 con\n salto ${'x'.repeat(300)}`, reason: 'Una\u0000 misma tarea\n para todo el equipo.' })] });
  const [proposal] = (await proposeMerges(client, niche, withSignals(store, [a, b]))).groups;
  assert.equal(proposal.title.length, 120);
  assert.match(proposal.title, /^Título con salto x+$/);
  assert.equal(proposal.reason, 'Una misma tarea para todo el equipo.');
  for (const reason of [42, '', null, 'The same company has different workflows.', 'No common solution for these users.']) {
    const invalid = answering({ groups: [group(['p1', 'p2'], { reason })] });
    const blocked = await proposeMerges(invalid.client, niche, withSignals(store, [a, b]));
    assert.deepEqual(blocked.groups, []);
    assert.match(blocked.notes[0], /sin solución común/);
  }
});

test('ni siquiera una unión segura permite mezclar pasos inversos, pero sí dos casos del mismo paso', async () => {
  const { store, niche } = open();
  const a = { ...problem(store, 'a', 3), title: 'Import shifts from Excel' };
  const b = { ...problem(store, 'b', 2), title: 'Exportar el cuadrante a Excel' };
  const c = { ...problem(store, 'c', 1), title: 'Importar un cuadrante de una hoja de cálculo' };
  const { client, requests } = answering({ groups: [
    group(['p1', 'p2'], { reason: 'Usan el mismo tipo de archivo para los turnos.' }),
    group(['p1', 'p3'], { reason: 'Ambos importan una hoja de turnos que llega con columnas cambiadas.' }),
  ] });
  const plan = await proposeMerges(client, niche, [a, b, c]);
  assert.equal(requests.length, 1);
  assert.deepEqual(plan.groups.map(row => [row.survivorId, ...row.absorbedIds]), [[a.id, c.id]]);
});

// ---- Who survives ------------------------------------------------------------

test('sobrevive el problema con ficha o con clasificación del dueño; si no, el de más prioridad y más orígenes', () => {
  const base = (id: string, overrides: Partial<Cluster> = {}): Cluster => ({
    id, nicheId: 'n', semanticKey: id, title: `Título ${id}`, problem: 'p', opportunityId: null, signalCount: 1, independentOrigins: 1, createdAt: 1, updatedAt: 1,
    nature: 'unmet_need', captive: false, natureSource: 'model', natureReason: '', solver: 'third_party', requestCount: 0, workaroundCount: 0,
    researchPriority: 'high', natureAttempts: 0, natureStalled: false, ...overrides,
  });
  const ids = (list: Cluster[]) => list.map(cluster => cluster.id);
  // More origins wins among equals; then more signals; then the older one.
  let arranged = arrangeGroup([base('a'), base('b', { independentOrigins: 2 }), base('c', { independentOrigins: 2, signalCount: 4 })]);
  assert.deepEqual([arranged.survivor.id, ids(arranged.absorbed), arranged.leftOut], ['c', ['b', 'a'], []]);
  // Priority comes before origins, and a classified problem before an unclassified one of the same priority.
  arranged = arrangeGroup([base('bajo', { nature: 'app_defect', researchPriority: 'low', independentOrigins: 9 }), base('medio', { nature: null, natureSource: null, researchPriority: 'medium', independentOrigins: 5 }),
    base('medio-clasificado', { nature: 'missing_feature', researchPriority: 'medium' })]);
  assert.deepEqual([arranged.survivor.id, ids(arranged.absorbed)], ['medio-clasificado', ['medio', 'bajo']]);
  // The owner's classification survives whatever its origins.
  arranged = arrangeGroup([base('muchos', { independentOrigins: 8 }), base('del-dueno', { natureSource: 'owner', nature: 'pricing', researchPriority: 'low' })]);
  assert.deepEqual([arranged.survivor.id, ids(arranged.absorbed), arranged.leftOut], ['del-dueno', ['muchos'], []]);
  // A ficha survives too, and absorbs problems without one.
  arranged = arrangeGroup([base('sin-ficha', { independentOrigins: 8 }), base('con-ficha', { opportunityId: 'signal-1' })]);
  assert.deepEqual([arranged.survivor.id, ids(arranged.absorbed), arranged.leftOut], ['con-ficha', ['sin-ficha'], []]);
  // Two fichas are never united: the second one is left out, and so is a second correction of the owner.
  arranged = arrangeGroup([base('ficha-1', { opportunityId: 'signal-1' }), base('ficha-2', { opportunityId: 'signal-2', independentOrigins: 5 }), base('libre'), base('del-dueno', { natureSource: 'owner' })]);
  assert.deepEqual([arranged.survivor.id, ids(arranged.absorbed)], ['ficha-2', ['libre']]);
  assert.deepEqual(arranged.leftOut, [{ clusterId: 'ficha-1', withId: 'ficha-2', why: 'card' }, { clusterId: 'del-dueno', withId: 'ficha-2', why: 'owner' }]);
  // A problem that already is the result of a union stays as the one that absorbs.
  arranged = arrangeGroup([base('nuevo', { independentOrigins: 4 }), base('ya-unido')], { merged: new Set(['ya-unido']) });
  assert.equal(arranged.survivor.id, 'ya-unido');
  // What the owner separated stays apart, from the survivor and from anything already absorbed.
  arranged = arrangeGroup([base('a', { independentOrigins: 3 }), base('b', { independentOrigins: 2 }), base('c')], { separated: new Set([mergePairKey('b', 'c')]) });
  assert.deepEqual([arranged.survivor.id, ids(arranged.absorbed), arranged.leftOut], ['a', ['b'], [{ clusterId: 'c', withId: 'b', why: 'separated' }]]);
});

test('dos problemas con ficha no se unen y queda anotado; el que lleva una clasificación del dueño no se absorbe', async () => {
  const { store, niche } = open();
  const first = problem(store, 'ficha-uno', 3), second = problem(store, 'ficha-dos', 3), owned = problem(store, 'del-dueno', 1), free = problem(store, 'libre', 1);
  store.linkOpportunity(first.id, 'signal-uno');
  store.linkOpportunity(second.id, 'signal-dos');
  store.setClusterNature(owned.id, { nature: 'unmet_need', captive: false, solver: 'third_party', source: 'owner' });
  const sent = () => withSignals(store, store.listClusters('turnos'));
  const refOf = (material: any, title: string) => material.problems.find((entry: any) => entry.title === title).problemId;
  let plan = await proposeMerges(answering((material: any) => ({ groups: [group([refOf(material, 'Problema ficha-uno'), refOf(material, 'Problema ficha-dos')])] })).client, niche, sent());
  assert.deepEqual(plan.groups, []);
  assert.equal(plan.leftOut.length, 1);
  assert.equal(plan.leftOut[0].why, 'card');
  assert.match(plan.notes[0], /^Unión: «Problema ficha-(uno|dos)» y «Problema ficha-(uno|dos)» tienen ficha los dos; no se unen\.$/);

  // With a third problem in the group the ficha that stays absorbs it, and the other ficha is still left out.
  plan = await proposeMerges(answering((material: any) => ({ groups: [group(material.problems.map((entry: any) => entry.problemId))] })).client, niche, sent());
  assert.equal(plan.groups.length, 1);
  assert.deepEqual(plan.groups[0].absorbedIds, [free.id]);
  assert.deepEqual(plan.leftOut.map(entry => entry.why).sort(), ['card', 'owner']);
  assert.ok(plan.notes.some(note => /«Problema del-dueno» lleva una clasificación tuya y no se une a «Problema ficha-(uno|dos)», que tiene ficha\./.test(note)));
});

// ---- The union in the store --------------------------------------------------

test('unir pasa todas las señales al que sobrevive, cuenta cada origen una sola vez y recalcula peticiones, apaños y prioridad', () => {
  const { db, store, tick } = open();
  // The same person appears in both problems: one origin, not two.
  const a = problem(store, 'cuadrante', [{ origin: 'hn:ana' }, { origin: 'hn:luis', kind: 'request' }]);
  const b = problem(store, 'permuta', [{ origin: 'hn:ana' }, { origin: 'hn:marta', kind: 'workaround' }, { origin: 'hn:marta', kind: 'request', source: 'app_store' }]);
  store.setClusterNature(a.id, { nature: 'unmet_need', captive: false, solver: 'third_party', reason: 'Lo hacen a mano.', source: 'model' });
  store.setClusterNature(b.id, { nature: 'app_defect', captive: false, solver: 'third_party', source: 'model' });
  db.exec('DELETE FROM signal_card_sync');
  tick(50);
  const before = store.getCluster(a.id) as Cluster;
  assert.deepEqual([before.independentOrigins, (store.getCluster(b.id) as Cluster).independentOrigins], [2, 2]);

  const { merge, cluster } = store.mergeClusters({ survivorId: a.id, absorbedIds: [b.id], title: 'Cambiar turnos sin pasar por el jefe',
    problem: 'Quien organiza turnos no tiene dónde confirmar los cambios', solution: 'Un tablón de cambios de turno', reason: 'La misma encargada', runId: 'run-1' });
  // Three people, not four: «hn:ana» is one origin. Signals are all there; the app-store request is not proof of demand.
  assert.deepEqual([cluster.signalCount, cluster.independentOrigins, cluster.requestCount, cluster.workaroundCount], [5, 3, 1, 1]);
  assert.deepEqual([cluster.title, cluster.problem], ['Cambiar turnos sin pasar por el jefe', 'Quien organiza turnos no tiene dónde confirmar los cambios']);
  // The survivor keeps its own classification, and the priority is derived from it as for any problem.
  assert.deepEqual([cluster.nature, cluster.solver, cluster.natureSource, cluster.natureReason, cluster.researchPriority], ['unmet_need', 'third_party', 'model', 'Lo hacen a mano.', 'high']);
  assert.equal(store.getCluster(b.id), null);
  assert.deepEqual(store.listClusters('turnos').map(entry => entry.id), [a.id]);
  assert.equal(store.listSignals({ clusterId: a.id }).length, 5);
  // The ficha, when there is one, learns of the new quotes through the usual mark.
  assert.equal(store.cardSyncPending(a.id), true);

  assert.deepEqual([merge.survivorId, merge.nicheId, merge.solution, merge.reason, merge.retitled, merge.runId, merge.undoneAt], [a.id, 'turnos', 'Un tablón de cambios de turno', 'La misma encargada', true, 'run-1', null]);
  assert.deepEqual(merge.members.map(member => [member.id, member.survivor, member.title, member.signalIds.length, member.independentOrigins, member.nature]),
    [[a.id, true, 'Problema cuadrante', 2, 2, 'unmet_need'], [b.id, false, 'Problema permuta', 3, 2, 'app_defect']]);
  // The panel reads the union with its problem, without the lists of signals.
  const shown = store.overview().clusters.find(entry => entry.id === a.id)!;
  assert.equal(shown.merges.length, 1);
  assert.deepEqual(shown.merges[0].members.map(member => [member.title, member.signalCount, 'signalIds' in member]), [['Problema cuadrante', 2, false], ['Problema permuta', 3, false]]);
  assert.deepEqual(store.overview().clusters.filter(entry => entry.id !== a.id).flatMap(entry => entry.merges), []);
});

test('la unión rechaza lo que nunca se une: solo-su-dueño con abordable, nichos distintos, absorber una ficha o una corrección del dueño', () => {
  const { store } = open();
  const a = problem(store, 'a', 2), b = problem(store, 'b', 1), ownerOnly = problem(store, 'solo-su-dueno', 2), elsewhere = problem(store, 'otro', 1, 'gastos');
  const carded = problem(store, 'con-ficha', 3), carded2 = problem(store, 'con-ficha-2', 3), owned = problem(store, 'del-dueno', 1);
  store.setClusterNature(ownerOnly.id, { nature: 'app_defect', captive: true, solver: 'owner_only', source: 'model' });
  store.setClusterNature(owned.id, { nature: 'pricing', captive: false, solver: 'third_party', source: 'owner' });
  store.linkOpportunity(carded.id, 'signal-1');
  store.linkOpportunity(carded2.id, 'signal-2');
  const snapshot = () => JSON.stringify([store.listClusters(), store.listSignals({ limit: 2000 }).map(signal => [signal.id, signal.clusterId]), store.listMerges()]);
  const before = snapshot();
  const united = { title: 'Título unido', problem: 'Problema unido', solution: 'Una sola herramienta' };
  const refused = (input: Record<string, unknown>, message: RegExp) => assert.throws(() => store.mergeClusters({ ...united, ...input } as any), (error: unknown) => error instanceof SignalInputError && message.test(error.message));
  // Either way round: what only its owner can fix is never united with something a third party could build.
  refused({ survivorId: a.id, absorbedIds: [ownerOnly.id] }, /solo arregla su dueño no se une con uno abordable/);
  refused({ survivorId: ownerOnly.id, absorbedIds: [a.id] }, /solo arregla su dueño no se une con uno abordable/);
  // A signal always belongs to the niche of its problem: no union crosses niches.
  refused({ survivorId: a.id, absorbedIds: [elsewhere.id] }, /nichos distintos/);
  refused({ survivorId: carded.id, absorbedIds: [carded2.id] }, /dos problemas con ficha no se unen/);
  refused({ survivorId: a.id, absorbedIds: [carded.id] }, /un problema con ficha no puede ser absorbido/);
  refused({ survivorId: a.id, absorbedIds: [owned.id] }, /clasificaste tú no puede ser absorbido/);
  refused({ survivorId: a.id, absorbedIds: [] }, /al menos dos problemas distintos/);
  refused({ survivorId: a.id, absorbedIds: [a.id] }, /al menos dos problemas distintos/);
  refused({ survivorId: a.id, absorbedIds: ['00000000-0000-4000-8000-000000000000'] }, /uno de los problemas no existe/);
  refused({ survivorId: 'no-existe', absorbedIds: [b.id] }, /el problema que sobrevive no existe/);
  refused({ survivorId: a.id, absorbedIds: [b.id], solution: '' }, /solución común/);
  refused({ survivorId: a.id, absorbedIds: [b.id], title: 'T' }, /título/);
  assert.equal(snapshot(), before);

  // The owner's classification survives a union whole, and so does the title of a problem that has a ficha.
  const kept = store.mergeClusters({ ...united, survivorId: owned.id, absorbedIds: [a.id] }).cluster;
  assert.deepEqual([kept.nature, kept.natureSource, kept.solver, kept.signalCount, kept.title], ['pricing', 'owner', 'third_party', 3, 'Título unido']);
  const withCard = store.mergeClusters({ ...united, survivorId: carded.id, absorbedIds: [b.id] });
  assert.deepEqual([withCard.cluster.title, withCard.cluster.opportunityId, withCard.cluster.signalCount, withCard.merge.retitled, withCard.merge.title], ['Problema con-ficha', 'signal-1', 4, false, 'Título unido']);
});

test('separar restaura exactamente los problemas, sus señales y sus recuentos, y la unión queda recordada sin sus listas de señales', () => {
  const { db, store, tick } = open();
  const a = problem(store, 'cuadrante', [{ origin: 'hn:ana' }, { origin: 'hn:luis', kind: 'request' }]);
  tick(10);
  const b = problem(store, 'permuta', [{ origin: 'hn:ana' }, { origin: 'hn:marta', kind: 'workaround' }]);
  tick(10);
  const c = problem(store, 'bajas', 1);
  store.setClusterNature(a.id, { nature: 'unmet_need', captive: false, solver: 'third_party', reason: 'Lo hacen a mano.', source: 'model' });
  store.setClusterNature(b.id, { nature: 'missing_feature', captive: true, solver: null, reason: 'La app no deja.', source: 'model' });
  store.recordNatureAttempts([c.id]);
  db.exec('DELETE FROM signal_card_sync');
  tick(1_000);
  const rows = () => ({ clusters: allRows(db, 'signal_clusters').sort((x: any, y: any) => String(x.id).localeCompare(String(y.id))), signals: allRows(db, 'signal_signals'), items: allRows(db, 'signal_raw_items') });
  const counts = () => store.listClusters('turnos').map(cluster => [cluster.id, cluster.signalCount, cluster.independentOrigins, cluster.requestCount, cluster.workaroundCount, cluster.researchPriority, cluster.natureAttempts]).sort();
  const before = { rows: rows(), counts: counts(), totals: store.overview().clusterTotals, funnel: store.funnelTotals() };

  const { merge } = store.mergeClusters({ survivorId: a.id, absorbedIds: [b.id, c.id], title: 'Título unido', problem: 'Problema unido', solution: 'Una sola herramienta' });
  assert.equal(store.listClusters('turnos').length, 1);
  assert.equal(store.funnelTotals().problems, 1);
  tick(5_000);
  const undone = store.undoMerge(merge.id);

  assert.deepEqual(rows(), before.rows);
  assert.deepEqual([counts(), store.overview().clusterTotals, store.funnelTotals()], [before.counts, before.totals, before.funnel]);
  assert.deepEqual([undone.survivor.id, undone.restored.map(cluster => cluster.id)], [a.id, [b.id, c.id]]);
  assert.deepEqual([undone.survivor.title, undone.survivor.problem], ['Problema cuadrante', 'Descripción de cuadrante']);
  // The row stays as the memory of the owner's decision, without what was only needed to separate.
  const kept = store.getMerge(merge.id)!;
  assert.equal(kept.undoneAt, 7_020);
  assert.deepEqual(kept.members.map(member => [member.id, member.signalIds]), [[a.id, []], [b.id, []], [c.id, []]]);
  assert.deepEqual([store.listMerges(), store.listMerges({ undone: true }).map(entry => entry.id)], [[], [merge.id]]);
  assert.deepEqual(store.overview().clusters.flatMap(cluster => cluster.merges), []);
  // The ficha of the survivor, if it had one, must lose the quotes that went back: the mark says so.
  assert.equal(store.cardSyncPending(a.id), true);

  assert.throws(() => store.undoMerge(merge.id), /ya estaba separada/);
  assert.throws(() => store.undoMerge('no-existe'), /no existe/);
});

test('lo que llegó después de la unión se queda con el que sobrevive, y un problema que vuelve a una clave ocupada recibe otra', () => {
  const { store, tick } = open();
  const a = problem(store, 'cuadrante', 2), b = problem(store, 'permuta', 1);
  tick(10);
  const { merge } = store.mergeClusters({ survivorId: a.id, absorbedIds: [b.id], title: 'Título unido', problem: 'Problema unido', solution: 'Una sola herramienta' });
  tick(10);
  // A new complaint joins the united problem, and meanwhile another problem takes the key the absorbed one had.
  const late = voice(store, 'turnos');
  store.assignSignals(a.id, [late.id]);
  const taker = store.upsertCluster({ nicheId: 'turnos', semanticKey: 'permuta', title: 'Otro problema con esa clave', problem: 'Descripción distinta' }).cluster;
  tick(10);
  const undone = store.undoMerge(merge.id);
  assert.deepEqual([undone.survivor.signalCount, undone.restored[0].signalCount, undone.restored[0].id, undone.restored[0].semanticKey], [3, 1, b.id, 'permuta-2']);
  assert.equal(store.getSignal(late.id)!.clusterId, a.id);
  assert.equal(store.getCluster(taker.id)!.semanticKey, 'permuta');
  // The survivor changed after the union: its date is the date of the separation, not the one it had before.
  assert.equal(undone.survivor.updatedAt, 1_030);
});

test('lo que el dueño separa no se vuelve a unir: ni lo propone el plan ni lo admite el almacén', async () => {
  const { store, niche } = open();
  const a = problem(store, 'a', 3), b = problem(store, 'b', 2), c = problem(store, 'c', 1);
  const united = { title: 'Título unido', problem: 'Problema unido', solution: 'Una sola herramienta' };
  store.undoMerge(store.mergeClusters({ ...united, survivorId: a.id, absorbedIds: [b.id] }).merge.id);
  assert.deepEqual([...store.separatedPairs('turnos')], [mergePairKey(a.id, b.id)]);
  assert.deepEqual([...store.separatedPairs('gastos')], []);
  assert.throws(() => store.mergeClusters({ ...united, survivorId: a.id, absorbedIds: [b.id] }), /separaste antes dos de estos problemas/);
  assert.throws(() => store.mergeClusters({ ...united, survivorId: c.id, absorbedIds: [a.id, b.id] }), /separaste antes dos de estos problemas/);

  // The model proposes the three again: the pair stays apart without a word, and the third still joins.
  const { client } = answering({ groups: [group(['p1', 'p2', 'p3'])] });
  const notes: string[] = [];
  const result = await uniteNiche({ store, client }, niche, { note: text => notes.push(text) });
  assert.deepEqual([result.considered, result.proposed, result.merges.length, notes], [3, 1, 1, []]);
  assert.deepEqual(result.merges[0].members.map(member => member.id), [a.id, c.id]);
  assert.equal(store.getCluster(b.id)!.signalCount, 2);
});

test('una unión sobre otra se separa en cualquier orden y cada problema recupera su título', () => {
  const { store, tick } = open();
  const a = problem(store, 'a', 3), b = problem(store, 'b', 1), c = problem(store, 'c', 1);
  const first = store.mergeClusters({ survivorId: a.id, absorbedIds: [b.id], title: 'Primera unión', problem: 'Problema de la primera', solution: 'Una herramienta' }).merge;
  tick(10);
  const second = store.mergeClusters({ survivorId: a.id, absorbedIds: [c.id], title: 'Segunda unión', problem: 'Problema de la segunda', solution: 'La misma herramienta' }).merge;
  assert.deepEqual(store.overview().clusters[0].merges.map(merge => merge.id), [first.id, second.id]);
  tick(10);
  // The older one first: the title on screen is still that of the later union, which now remembers the original.
  let undone = store.undoMerge(first.id);
  assert.deepEqual([undone.survivor.title, undone.survivor.signalCount, undone.restored[0].title], ['Segunda unión', 4, 'Problema b']);
  undone = store.undoMerge(second.id);
  assert.deepEqual([undone.survivor.title, undone.survivor.problem, undone.survivor.signalCount], ['Problema a', 'Descripción de a', 3]);
  assert.deepEqual(store.listClusters('turnos').map(cluster => [cluster.title, cluster.signalCount]).sort(), [['Problema a', 3], ['Problema b', 1], ['Problema c', 1]]);
});

test('separar uniones encadenadas devuelve cada problema entero, fecha incluida, se separen en el orden que se separen', () => {
  // Every order of separating three unions made one on top of another over the same problem.
  for (const order of [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]) {
    const { db, store, tick } = open();
    const a = problem(store, 'a', 3);
    tick(5);
    const others = ['b', 'c', 'd'].map(key => { const cluster = problem(store, key, 1); tick(5); return cluster; });
    const rows = () => allRows(db, 'signal_clusters').sort((left: any, right: any) => left.id < right.id ? -1 : 1);
    const held = () => store.listSignals({ limit: 2000 }).map(signal => [signal.id, signal.clusterId]).sort();
    const before = { rows: rows(), held: held() };
    const merges = others.map((cluster, index) => {
      tick(10);
      return store.mergeClusters({ survivorId: a.id, absorbedIds: [cluster.id], title: `Unión ${index + 1}`, problem: `Problema de la unión ${index + 1}`, solution: 'Una herramienta' }).merge;
    });
    assert.equal(store.getCluster(a.id)!.signalCount, 6);
    for (const index of order) { tick(10); store.undoMerge(merges[index].id); }
    // Title, problem, classification, dates and signals: every row is the one there was before the first union.
    assert.deepEqual(rows(), before.rows, `orden ${order.join(', ')}`);
    assert.deepEqual(held(), before.held, `orden ${order.join(', ')}`);
  }
});

test('separar la primera de dos uniones no devuelve la fecha del problema si algo suyo cambió entre una y otra', () => {
  const { store, tick } = open();
  const a = problem(store, 'a', 3), b = problem(store, 'b', 1), c = problem(store, 'c', 1);
  const first = store.mergeClusters({ survivorId: a.id, absorbedIds: [b.id], title: 'Primera unión', problem: 'Problema de la primera', solution: 'Una herramienta' }).merge;
  // A complaint of its own reaches the united problem before the second union: that date is a change of its own.
  const arrived = tick(10);
  store.assignSignals(a.id, [voice(store, 'turnos').id]);
  tick(10);
  const second = store.mergeClusters({ survivorId: a.id, absorbedIds: [c.id], title: 'Segunda unión', problem: 'Problema de la segunda', solution: 'La misma herramienta' }).merge;
  tick(10);
  store.undoMerge(first.id);
  tick(10);
  const { survivor } = store.undoMerge(second.id);
  assert.deepEqual([survivor.title, survivor.updatedAt, survivor.signalCount], ['Problema a', arrived, 4]);
});

test('un problema no acumula más de doce originales por muchas uniones que se le sumen, y separar le devuelve el sitio', async () => {
  const { store, niche } = open();
  const united = { title: 'Título unido', problem: 'Problema unido', solution: 'Una sola herramienta' };
  const a = problem(store, 'a', 3);
  const others = Array.from({ length: 14 }, (_, index) => problem(store, `p${index + 1}`, 1));
  // Three passes, as three searches would make them: each one within the limit of a single union.
  store.mergeClusters({ ...united, survivorId: a.id, absorbedIds: others.slice(0, 5).map(cluster => cluster.id) });
  const second = store.mergeClusters({ ...united, survivorId: a.id, absorbedIds: others.slice(5, 11).map(cluster => cluster.id) }).merge;
  assert.equal(store.getCluster(a.id)!.signalCount, 14);
  const snapshot = () => JSON.stringify([store.listClusters(), store.listSignals({ limit: 2000 }).map(signal => [signal.id, signal.clusterId]), store.listMerges()]);
  const before = snapshot();
  // It already stands for twelve problems: one more is refused, and nothing is half done.
  assert.throws(() => store.mergeClusters({ ...united, survivorId: a.id, absorbedIds: [others[11].id] }),
    (error: unknown) => error instanceof SignalInputError && error.message === 'Unión: reuniría 13 problemas en uno solo; el máximo es 12.');
  assert.equal(snapshot(), before);
  // The other way round too: a small problem cannot swallow the one that already stands for twelve.
  assert.throws(() => store.mergeClusters({ ...united, survivorId: others[11].id, absorbedIds: [a.id] }), /reuniría 13 problemas/);
  // What an absorbed problem had absorbed counts as well: 12 + (1 + 1) would be 14.
  store.mergeClusters({ ...united, survivorId: others[12].id, absorbedIds: [others[13].id] });
  assert.throws(() => store.mergeClusters({ ...united, survivorId: a.id, absorbedIds: [others[12].id] }), /reuniría 14 problemas/);
  assert.throws(() => store.mergeClusters({ ...united, survivorId: others[12].id, absorbedIds: [others[11].id, a.id] }), /reuniría 15 problemas/);

  // A run that proposes it gets a note and goes on: the store has the last word.
  const { client } = answering((material: any) => ({ groups: [group(material.problems.map((entry: any) => entry.problemId).filter((_: string, index: number) => index < 2))] }));
  const notes: string[] = [];
  const result = await uniteNiche({ store, client }, niche, { note: text => notes.push(text) });
  assert.deepEqual([result.proposed, result.merges.length, notes], [1, 0, ['Unión descartada: Unión: reuniría 14 problemas en uno solo; el máximo es 12.']]);

  // «Separar» frees the room it took: six go back, and the problem can take others again.
  store.undoMerge(second.id);
  assert.equal(store.mergeClusters({ ...united, survivorId: a.id, absorbedIds: [others[11].id, others[12].id] }).cluster.signalCount, 3 + 5 + 3);
});

test('un problema unido que después es absorbido por otro no se separa hasta separar ese otro, y sus claves siguen llevando al que queda', () => {
  const { store, tick } = open();
  const a = problem(store, 'a', 2), b = problem(store, 'b', 1), c = problem(store, 'c', 4);
  const inner = store.mergeClusters({ survivorId: a.id, absorbedIds: [b.id], title: 'Unión interior', problem: 'Problema interior', solution: 'Una herramienta' }).merge;
  tick(10);
  const outer = store.mergeClusters({ survivorId: c.id, absorbedIds: [a.id], title: 'Unión exterior', problem: 'Problema exterior', solution: 'La misma herramienta' }).merge;
  // Complaints grouped under either old key belong with the problem that holds everything now.
  assert.deepEqual([...store.absorbedKeys('turnos')].sort(), [['a', c.id], ['b', c.id]]);
  assert.throws(() => store.undoMerge(inner.id), /separa antes esa otra unión/);
  const undone = store.undoMerge(outer.id);
  assert.deepEqual([undone.restored[0].id, undone.restored[0].title, undone.restored[0].signalCount], [a.id, 'Unión interior', 3]);
  assert.deepEqual([...store.absorbedKeys('turnos')], [['b', a.id]]);
  assert.deepEqual(store.undoMerge(inner.id).restored.map(cluster => [cluster.id, cluster.signalCount]), [[b.id, 1]]);
  assert.deepEqual([...store.absorbedKeys('turnos')], []);
});

test('eliminar un nicho se lleva sus uniones y deja las de los demás', () => {
  const { store } = open();
  const a = problem(store, 'a', 2), b = problem(store, 'b', 1), x = problem(store, 'x', 2, 'gastos'), y = problem(store, 'y', 1, 'gastos');
  const united = { title: 'Título unido', problem: 'Problema unido', solution: 'Una sola herramienta' };
  store.mergeClusters({ ...united, survivorId: a.id, absorbedIds: [b.id] });
  const kept = store.mergeClusters({ ...united, survivorId: x.id, absorbedIds: [y.id] }).merge;
  assert.equal(store.mergeCandidateCount(), 0);
  assert.equal(store.deleteNiche('turnos'), true);
  assert.deepEqual(store.listMerges().map(merge => merge.id), [kept.id]);
});

test('una base con datos y sin la tabla de uniones la recibe al abrirla sin tocar una fila, y abrirla otra vez no cambia nada', () => {
  const { db, store } = open();
  const a = problem(store, 'a', 3), b = problem(store, 'b', 2);
  store.setClusterNature(a.id, { nature: 'unmet_need', captive: false, solver: 'third_party', source: 'owner' });
  store.recordRun({ startedAt: 1, finishedAt: 2, status: 'completed', summary: { signals: 5 } });
  // The database as it was before this step existed.
  db.exec('DROP INDEX signal_cluster_merges_survivor; DROP INDEX signal_cluster_merges_niche; DROP TABLE signal_cluster_merges');
  const tables = ['signal_niches', 'signal_raw_items', 'signal_signals', 'signal_clusters', 'signal_runs', 'signal_settings', 'signal_card_sync'];
  const dump = () => JSON.stringify(tables.map(table => allRows(db, table)));
  const before = dump();
  const names = () => db.prepare("SELECT name FROM sqlite_master WHERE name LIKE 'signal_cluster_merges%' ORDER BY name").all().map(row => row.name);
  assert.deepEqual(names(), []);

  const reopened = new SignalStore(db, { now: () => 2_000 });
  assert.equal(dump(), before);
  assert.deepEqual(names(), ['signal_cluster_merges', 'signal_cluster_merges_niche', 'signal_cluster_merges_survivor']);
  assert.deepEqual(reopened.overview().clusters.map(cluster => [cluster.id, cluster.merges]).sort(), [[a.id, []], [b.id, []]].sort());
  new SignalStore(db, { now: () => 3_000 });
  assert.equal(dump(), before);

  // And the migrated database unites and separates like a new one.
  const { merge } = reopened.mergeClusters({ survivorId: a.id, absorbedIds: [b.id], title: 'Título unido', problem: 'Problema unido', solution: 'Una sola herramienta' });
  assert.equal(reopened.getCluster(a.id)!.signalCount, 5);
  reopened.undoMerge(merge.id);
  assert.deepEqual([reopened.getCluster(a.id)!.signalCount, reopened.getCluster(b.id)!.signalCount], [3, 2]);
  // Runs of the new kind are stored and read back; an unknown kind is still refused.
  reopened.recordRun({ kind: 'merge', startedAt: 5, finishedAt: 6, status: 'completed', summary: { kind: 'merge', merges: 1 } });
  assert.deepEqual(reopened.recentRuns(1, 'merge').map(run => [run.kind, run.summary.merges]), [['merge', 1]]);
  assert.deepEqual(reopened.recentRuns(5, 'search').map(run => run.kind), ['search']);
  assert.throws(() => reopened.recordRun({ kind: 'otra' as any, startedAt: 5, finishedAt: 6, status: 'completed', summary: {} }), /Usa search, reclassify o merge/);
});

// ---- Uniting a niche, and separating with its ficha ---------------------------

test('con más de 150 problemas se comparan los de dos orígenes o más y las parejas más parecidas, aunque sean las más nuevas', async () => {
  const { store, niche, tick } = open();
  const strong = problem(store, 'fuerte', 2);
  for (let index = 0; index < 157; index++) {
    tick();
    const { cluster } = store.upsertCluster({ nicheId: 'turnos', semanticKey: `suelto-${index}`, title: `Asunto suelto ${index}`, problem: `Detalle propio del tema${index}` });
    store.assignSignals(cluster.id, [voice(store, 'turnos').id]);
  }
  const twins = ['Exportar el cuadrante de turnos a PDF', 'Pasar el cuadrante de turnos a PDF para imprimirlo'].map((title, index) => {
    tick();
    const { cluster } = store.upsertCluster({ nicheId: 'turnos', semanticKey: `pdf-${index}`, title, problem: `${title} y colgarlo en el bar` });
    store.assignSignals(cluster.id, [voice(store, 'turnos').id]);
    return cluster;
  });
  const { client, requests } = answering({ groups: [] });
  const notes: string[] = [];
  const result = await uniteNiche({ store, client }, niche, { note: text => notes.push(text) });
  const titles = JSON.parse(requests[0].messages[0].content).problems.map((entry: any) => entry.title);
  assert.equal(result.considered, MERGE_MAX_PROBLEMS);
  // The two newest would have been left out by age; they share their words, so they travel, with the strong one.
  assert.ok(titles.includes(strong.title));
  assert.ok(twins.every(twin => titles.includes(twin.title)));
  assert.deepEqual(notes, ['Unión: se compararon 150 problemas, los de más orígenes y los más parecidos entre sí; quedan 10 fuera de esta pasada.']);
});

test('uniteNiche aplica lo que el almacén admite y anota lo que rechaza sin detenerse', async () => {
  const { store, niche, tick } = open();
  const a = problem(store, 'a', 3), b = problem(store, 'b', 2);
  tick(10);
  const c = problem(store, 'c', 2), d = problem(store, 'd', 1);
  // While the model answers, the owner decides that «d» can only be fixed by its owner: the store has the last word.
  const client: any = { async complete(input: any) {
    store.setClusterNature(d.id, { nature: 'app_defect', captive: true, solver: 'owner_only', source: 'owner' });
    const refs = JSON.parse(input.messages[0].content).problems.map((entry: any) => entry.problemId);
    return { text: JSON.stringify({ groups: [group([refs[0], refs[1]]), group([refs[2], refs[3]], { title: 'Otro grupo' })] }), costUsd: 0.003, usage: {}, sources: [], citations: [] };
  } };
  const notes: string[] = [];
  const result = await uniteNiche({ store, client }, niche, { runId: 'run-7', note: text => notes.push(text) });
  assert.deepEqual([result.considered, result.proposed, result.merges.length], [4, 2, 1]);
  assert.deepEqual([result.merges[0].survivorId, result.merges[0].runId], [a.id, 'run-7']);
  assert.deepEqual(notes, ['Unión descartada: Unión: un problema que solo arregla su dueño no se une con uno abordable.']);
  assert.deepEqual([store.getCluster(c.id)!.signalCount, store.getCluster(d.id)!.signalCount, store.getCluster(b.id)], [2, 1, null]);

  // A niche with fewer than two addressable problems is never sent.
  const quiet = await uniteNiche({ store, client: { complete: async () => { throw new Error('no debe llamarse'); } } as any }, store.getNiche('gastos') as Niche);
  assert.deepEqual(quiet, { considered: 0, proposed: 0, merges: [] });
});

/** What the server gives `undoClusterMerge`: the fichas it holds and the same upsert a run uses. */
function cards(store: SignalStore) {
  const held = new Map<string, { draft: SignalOpportunityDraft; state: 'untouched' | 'worked' }>();
  const removed: string[] = [];
  const deps = {
    store, now: () => 9_000,
    upsertOpportunity: async (draft: SignalOpportunityDraft) => { held.set(draft.id, { draft, state: held.get(draft.id)?.state ?? 'untouched' }); return draft.id; },
    cardState: (id: string) => held.get(id)?.state ?? 'missing' as const,
    removeOpportunity: async (id: string) => { held.delete(id); removed.push(id); },
  };
  return { held, removed, deps };
}

test('al separar, la ficha que nació de la unión y nadie ha tocado se retira; la que ya tiene trabajo se queda con las citas de su problema', async () => {
  const united = { title: 'Título unido', problem: 'Problema unido', solution: 'Una sola herramienta' };
  for (const state of ['untouched', 'worked'] as const) {
    const { store } = open();
    const a = problem(store, 'a', 2), b = problem(store, 'b', 1);
    store.setClusterNature(a.id, { nature: 'unmet_need', captive: false, solver: 'third_party', source: 'model' });
    const { merge, cluster } = store.mergeClusters({ ...united, survivorId: a.id, absorbedIds: [b.id] });
    // The union brought the problem to the threshold and a run gave it its ficha.
    assert.equal(cluster.independentOrigins, MIN_INDEPENDENT_SIGNALS);
    const { held, removed, deps } = cards(store);
    held.set('signal-a', { draft: {} as SignalOpportunityDraft, state });
    store.linkOpportunity(a.id, 'signal-a');

    const undone = await undoClusterMerge(deps, merge.id);
    assert.deepEqual([undone.survivor.signalCount, undone.restored.map(entry => entry.id)], [2, [b.id]]);
    assert.equal(store.cardSyncPending(a.id), false);
    if (state === 'untouched') {
      // Back to two origins: on its own the problem would have no ficha, and nobody worked on this one.
      assert.deepEqual([undone.card, removed, undone.survivor.opportunityId, store.getCluster(a.id)!.opportunityId], ['removed', ['signal-a'], null, null]);
    } else {
      // Research already paid for is never thrown away: the ficha stays, with only the quotes of its own problem.
      assert.deepEqual([undone.card, removed, undone.survivor.opportunityId], ['kept', [], 'signal-a']);
      const draft = held.get(`signal-${a.id}`)!.draft;
      assert.deepEqual(draft.signalIds.slice().sort(), store.listSignals({ clusterId: a.id }).map(signal => signal.id).sort());
      assert.equal(draft.signalIds.length, 2);
    }
  }
});

test('al separar, la ficha que el problema ya tenía antes de la unión se queda, y también la que sigue mereciendo por sí solo', async () => {
  const united = { title: 'Título unido', problem: 'Problema unido', solution: 'Una sola herramienta' };
  // Its ficha came first: the union only added quotes to it.
  {
    const { store } = open();
    const a = problem(store, 'a', 3), b = problem(store, 'b', 1);
    store.linkOpportunity(a.id, 'signal-a');
    const { merge } = store.mergeClusters({ ...united, survivorId: a.id, absorbedIds: [b.id] });
    const { held, removed, deps } = cards(store);
    held.set('signal-a', { draft: {} as SignalOpportunityDraft, state: 'untouched' });
    const undone = await undoClusterMerge(deps, merge.id);
    assert.deepEqual([undone.card, removed, undone.survivor.opportunityId, undone.survivor.title], ['kept', [], 'signal-a', 'Problema a']);
    assert.equal(held.get(`signal-${a.id}`)!.draft.signalIds.length, 3);
  }
  // Born after the union, but the problem reaches the threshold alone: the normal rule would have given it one anyway.
  {
    const { store } = open();
    const a = problem(store, 'a', 3), b = problem(store, 'b', 1);
    store.setClusterNature(a.id, { nature: 'unmet_need', captive: false, solver: 'third_party', source: 'model' });
    const { merge } = store.mergeClusters({ ...united, survivorId: a.id, absorbedIds: [b.id] });
    store.linkOpportunity(a.id, 'signal-a');
    const { held, removed, deps } = cards(store);
    held.set('signal-a', { draft: {} as SignalOpportunityDraft, state: 'untouched' });
    const undone = await undoClusterMerge(deps, merge.id);
    assert.deepEqual([undone.card, removed, undone.survivor.opportunityId], ['kept', [], 'signal-a']);
  }
  // No ficha at all: nothing to settle, and none is created for the problems that come back.
  {
    const { store } = open();
    const a = problem(store, 'a', 2), b = problem(store, 'b', 1);
    const { merge } = store.mergeClusters({ ...united, survivorId: a.id, absorbedIds: [b.id] });
    const { held, removed, deps } = cards(store);
    const undone = await undoClusterMerge(deps, merge.id);
    assert.deepEqual([undone.card, removed, held.size, undone.restored[0].opportunityId], ['none', [], 0, null]);
  }
});
