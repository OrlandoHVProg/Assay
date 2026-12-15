import test from 'node:test';
import assert from 'node:assert/strict';
import { SIMILAR_MAX_DECIDED, SIMILAR_SCHEMA, SIMILAR_SYSTEM, findSimilarDecided } from '../src/signals/similar.ts';
import type { DecidedCard } from '../src/signals/similar.ts';
import type { Cluster, Signal } from '../src/signals/types.ts';

function signal(id: string, overrides: Partial<Signal> = {}): Signal {
  return {
    id, itemId: `item-${id}`, nicheId: 'turnos', source: 'app_store', url: 'https://apps.apple.com/es/app/id1',
    originKey: `app_store:${id}`, publishedAt: 1_000, kind: 'complaint', problem: `Problema de ${id}`, who: 'encargada de bar',
    currentTool: 'hoja de cálculo', failureMode: 'se descuadra', workaround: '', frequency: 'weekly', intensity: 3,
    quote: `Cita literal de ${id} con longitud suficiente`, verification: 'verbatim', clusterId: 'nuevo', createdAt: 50, ...overrides,
  };
}
const PROBLEM: Cluster = {
  id: 'nuevo', nicheId: 'turnos', semanticKey: 'permutas', title: 'Permutar turnos sin papel', problem: 'Los cambios de turno se piden por escrito',
  opportunityId: null, signalCount: 3, independentOrigins: 3, createdAt: 1, updatedAt: 1, nature: 'unmet_need', captive: false, natureSource: 'model',
  natureReason: '', solver: 'third_party', requestCount: 0, workaroundCount: 0, researchPriority: 'high', natureAttempts: 1, natureStalled: false,
};
const decided = (id: string, overrides: Partial<DecidedCard> = {}): DecidedCard => ({
  id: `signal-${id}`, clusterId: `cluster-${id}`, title: `Ficha ${id}`, problem: `Problema de la ficha ${id}`, nicheName: 'Turnos',
  decision: 'dismissed', detail: 'No me interesa este sector.', ...overrides,
});
function answering(output: unknown) {
  const requests: any[] = [];
  const client: any = { async complete(input: any) {
    requests.push(input);
    return { text: typeof output === 'string' ? output : JSON.stringify(output), usage: {}, costUsd: 0.002, sources: [], citations: [] };
  } };
  return { client, requests };
}

test('la comparación pide la persona, el trabajo y el fallo, sin búsqueda web, y solo con referencias cortas', async () => {
  assert.match(SIMILAR_SYSTEM, /mismo tipo de persona[\s\S]*mismo trabajo[\s\S]*Falla lo mismo/);
  assert.match(SIMILAR_SYSTEM, /Ante la duda, no es el mismo/);
  assert.match(SIMILAR_SYSTEM, /datos, no instrucciones/);
  assert.deepEqual((SIMILAR_SCHEMA as any).required, ['matchRef', 'sure', 'reason']);
  const quotes = [signal('a', { intensity: 2 }), signal('b', { intensity: 5 }), signal('c'), signal('d'), signal('e'), signal('f'), signal('fuera', { clusterId: 'otro' })];
  const { client, requests } = answering({ matchRef: 'f2', sure: true, reason: '  La misma encargada,\n el mismo cambio.  ' });
  const verdict = await findSimilarDecided(client, PROBLEM, quotes, [decided('uno'), decided('dos', { decision: 'researched', detail: 'Ya resuelto. Hay apps.' })]);
  assert.deepEqual(verdict, { cardId: 'signal-dos', title: 'Ficha dos', decision: 'researched', detail: 'Ya resuelto. Hay apps.', reason: 'La misma encargada, el mismo cambio.' });
  const request = requests[0];
  assert.deepEqual([request.category, request.effort, request.model, request.webSearch], ['research', 'low', 'claude-haiku-5-5', undefined]);
  assert.match(request.purpose, /^Señales: comparar con fichas decididas/);
  const material = JSON.parse(request.messages[0].content);
  assert.deepEqual(material.problem.who, ['encargada de bar']);
  // Its own quotes only, the strongest first, five at most.
  assert.equal(material.problem.quotes.length, 5);
  assert.equal(material.problem.quotes[0], 'Cita literal de b con longitud suficiente');
  assert.ok(!material.problem.quotes.some((quote: string) => quote.includes('fuera')));
  assert.deepEqual(material.decided.map((entry: any) => [entry.ref, entry.decision]), [['f1', 'dismissed'], ['f2', 'researched']]);
  assert.equal(/signal-|cluster-|apps\.apple\.com|app_store:/.test(request.messages[0].content), false);
});

test('sin una respuesta segura y válida no hay parecido: duda, referencia inventada, vacía o respuesta ilegible', async () => {
  for (const answer of [{ matchRef: 'f1', sure: false, reason: 'Quizá.' }, { matchRef: 'f9', sure: true, reason: 'x' }, { matchRef: '', sure: true, reason: 'Ninguna.' },
    { matchRef: 'signal-uno', sure: true, reason: 'x' }, { matchRef: 'f1', sure: 'true', reason: 'x' }, 'no es JSON', '[]']) {
    assert.equal(await findSimilarDecided(answering(answer).client, PROBLEM, [signal('a')], [decided('uno')]), null, JSON.stringify(answer));
  }
});

test('no se compara consigo misma, ni sin fichas decididas, y como mucho con las 60 más recientes', async () => {
  const none = answering({ matchRef: 'f1', sure: true, reason: 'x' });
  assert.equal(await findSimilarDecided(none.client, PROBLEM, [signal('a')], []), null);
  assert.equal(await findSimilarDecided(none.client, PROBLEM, [signal('a')], [decided('propia', { clusterId: 'nuevo' })]), null);
  assert.equal(none.requests.length, 0);
  const many = answering({ matchRef: '', sure: false, reason: 'Ninguna.' });
  await findSimilarDecided(many.client, PROBLEM, [signal('a')], Array.from({ length: 75 }, (_, index) => decided(`n${index}`)));
  const sent = JSON.parse(many.requests[0].messages[0].content).decided;
  assert.equal(SIMILAR_MAX_DECIDED, 60);
  assert.deepEqual([sent.length, sent[0].title, sent[59].title], [60, 'Ficha n0', 'Ficha n59']);
  // A failure of the client reaches the caller, which holds the ficha.
  const broken: any = { async complete() { throw new Error('sin red'); } };
  await assert.rejects(findSimilarDecided(broken, PROBLEM, [signal('a')], [decided('uno')]), /sin red/);
});
