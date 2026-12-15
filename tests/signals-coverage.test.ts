import test from 'node:test';
import assert from 'node:assert/strict';
import { COVERAGE_SCHEMA, COVERAGE_SYSTEM, checkCoverage, coverageSuggestsCovered, coverageOf, toolList } from '../src/signals/coverage.ts';
import type { Coverage } from '../src/signals/coverage.ts';
import type { Cluster, Signal } from '../src/signals/types.ts';

const NOW = Date.UTC(2026, 10, 21, 12);
const CLUSTER = { id: 'c1', nicheId: 'n', semanticKey: 'recuperar', title: 'Recuperar archivos de un disco dañado', problem: 'No pueden recuperar fotos de un disco que no arranca',
  opportunityId: null, signalCount: 3, independentOrigins: 3, createdAt: NOW, updatedAt: NOW, nature: 'unmet_need', captive: false, natureSource: 'model',
  natureReason: '', solver: 'third_party', requestCount: 0, workaroundCount: 0, researchPriority: 'high', natureAttempts: 0, natureStalled: false } as Cluster;
const signal = (id: string, clusterId: string | null, patch: Partial<Signal> = {}): Signal => ({ id, itemId: `i-${id}`, nicheId: 'n', source: 'stack_exchange', url: `https://example.test/${id}`,
  originKey: `o-${id}`, kind: 'complaint', problem: 'p', who: 'usuario doméstico', currentTool: '', failureMode: '', workaround: '', frequency: 'unknown', intensity: 3,
  quote: `Cita ${id}`, verification: 'verbatim', clusterId, createdAt: NOW, ...patch });
const SIGNALS = [
  signal('a', 'c1', { currentTool: 'TestDisk', failureMode: 'no encuentra la partición', intensity: 5 }),
  signal('b', 'c1', { kind: 'request', workaround: 'llevarlo a una tienda' }),
  signal('c', 'c1'),
  signal('ajena', 'otro', { quote: 'Cita de otro problema' }),
];
const NICHE = { name: 'Preguntas sin respuesta', description: 'Preguntas técnicas que nadie contestó' };

function answering(answer: unknown) {
  const requests: any[] = [];
  return { requests, client: { async complete(input: any) {
    requests.push(input);
    if (answer instanceof Error) throw answer;
    return { text: typeof answer === 'string' ? answer : JSON.stringify(answer), costUsd: 0.008, usage: {}, sources: [], citations: [] };
  } } as any };
}

test('la comprobación viaja con el problema, su nicho y sus citas reales, y la hace el modelo de investigación sin buscar en internet', async () => {
  const { client, requests } = answering({ verdict: 'covered', sure: true, tools: ['TestDisk', 'PhotoRec'], gap: 'algo', reason: 'Preguntan cómo recuperar archivos; TestDisk y PhotoRec lo hacen.' });
  const coverage = await checkCoverage(client, CLUSTER, SIGNALS, NICHE, { now: NOW });
  assert.equal(requests.length, 1);
  const [input] = requests;
  assert.deepEqual([input.model, input.category, input.effort, input.webSearch, input.system], ['claude-sonnet-5-5', 'research', 'low', undefined, COVERAGE_SYSTEM]);
  assert.deepEqual(input.outputSchema, COVERAGE_SCHEMA);
  assert.match(input.purpose, /^Señales: ¿ya lo resuelven las herramientas que hay\? \(«Recuperar archivos de un disco dañado»\)$/);
  const { problem } = JSON.parse(input.messages[0].content);
  assert.deepEqual([problem.title, problem.niche, problem.who], [CLUSTER.title, NICHE, ['usuario doméstico']]);
  // Only its own quotes, the strongest first, each with the tool it names, what fails and the workaround.
  assert.deepEqual(problem.quotes.map((quote: any) => quote.quote), ['Cita a', 'Cita b', 'Cita c']);
  assert.deepEqual(problem.quotes[0], { quote: 'Cita a', kind: 'complaint', currentTool: 'TestDisk', failureMode: 'no encuentra la partición', workaround: '' });
  assert.deepEqual(problem.quotes[1].workaround, 'llevarlo a una tienda');
  // A covered verdict leaves no gap; the origins say when to check again.
  assert.deepEqual(coverage, { verdict: 'covered', sure: true, tools: ['TestDisk', 'PhotoRec'], gap: '', reason: 'Preguntan cómo recuperar archivos; TestDisk y PhotoRec lo hacen.',
    origins: 3, checkedAt: NOW, model: 'claude-sonnet-5-5' });
  assert.equal(coverageSuggestsCovered(coverage), true);
});

test('lo que vuelve del modelo se limpia: sin herramientas cuando no hay ninguna, sin repetidas ni más de cinco, y una respuesta ilegible no vale', async () => {
  const uncovered = await checkCoverage(answering({ verdict: 'uncovered', sure: true, tools: ['Inventada'], gap: ' Nadie avisa \n cuando caduca la garantía. ', reason: 'r' }).client, CLUSTER, SIGNALS, NICHE, { now: NOW, model: 'claude-haiku-5-5' });
  assert.deepEqual([uncovered?.tools, uncovered?.gap, uncovered?.model], [[], 'Nadie avisa cuando caduca la garantía.', 'claude-haiku-5-5']);
  const many = await checkCoverage(answering({ verdict: 'underserved', sure: false, tools: ['A', 'A', ' B ', '', 7, 'C', 'D', 'E', 'F'], gap: 'g', reason: 'r' }).client, CLUSTER, SIGNALS, NICHE, { now: NOW });
  assert.deepEqual(many?.tools, ['A', 'B', 'C', 'D', 'E']);
  for (const answer of ['no es json', { verdict: 'quizá', sure: true, tools: [], gap: '', reason: '' }, { verdict: 'covered', sure: 'sí', tools: ['A'], gap: '', reason: '' }, []]) {
    assert.equal(await checkCoverage(answering(answer).client, CLUSTER, SIGNALS, NICHE, { now: NOW }), null, JSON.stringify(answer));
  }
  // Without quotes of its own there is nothing to judge, and nothing is paid.
  const silent = answering({});
  assert.equal(await checkCoverage(silent.client, CLUSTER, [signal('x', 'otro')], NICHE, { now: NOW }), null);
  assert.equal(silent.requests.length, 0);
  // A failing call reaches the caller, which holds the ficha for the next run.
  await assert.rejects(checkCoverage(answering(new Error('fallo de red simulado')).client, CLUSTER, SIGNALS, NICHE, { now: NOW }), /fallo de red simulado/);
});

test('solo sugiere cobertura con nombre y sin dudas; el veredicto guardado se lee con cada campo comprobado', () => {
  const base: Coverage = { verdict: 'covered', sure: true, tools: ['TestDisk'], gap: '', reason: 'r', origins: 3, checkedAt: NOW, model: 'm' };
  assert.equal(coverageSuggestsCovered(base), true);
  assert.equal(coverageSuggestsCovered({ ...base, sure: false }), false);
  assert.equal(coverageSuggestsCovered({ ...base, tools: [] }), false);
  assert.equal(coverageSuggestsCovered({ ...base, verdict: 'underserved' }), false);
  assert.equal(coverageSuggestsCovered({ ...base, verdict: 'uncovered' }), false);
  assert.equal(coverageSuggestsCovered(null), false);
  assert.deepEqual([toolList([]), toolList(['A']), toolList(['A', 'B']), toolList(['A', 'B', 'C'])], ['', 'A', 'A y B', 'A, B y C']);
  assert.deepEqual(coverageOf(base), base);
  assert.deepEqual(coverageOf({ ...base, tools: ['A', '', 9], origins: -2, checkedAt: 'ayer', extra: true }), { ...base, tools: ['A'], origins: 0, checkedAt: 0 });
  for (const stored of [null, 'covered', { ...base, verdict: 'resuelto' }, { ...base, sure: 1 }]) assert.equal(coverageOf(stored), null);
});
