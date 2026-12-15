import { prototypeScenario } from './stage-fixtures.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { investigate, buildPrototype, parseModelJson } from '../src/research.ts';
import { supportsResearchVerdict, researchClosure } from '../src/opportunities.ts';

test('la investigación distingue contraevidencia y no convierte URLs inventadas en fuentes', async () => {
  let request: any;
  const client: any = { async complete(input: any) { request = input; return {
    text: JSON.stringify({ summary: 'Una hipótesis por contrastar', alternatives: [null, { name: 'Fuente consultada', url: 'https://example.test/consultada', fit: 'Función documentada', limitations: 'Sin prueba con personas' }, { name: 'Fuente escrita por el modelo', url: 'https://example.test/inventada', fit: 'Desconocida', limitations: 'Sin comprobar' }], uncertainties: ['Falta evidencia humana'], counterEvidence: ['Un intento sí se resolvió'], nextTest: 'Entrevistar a personas del segmento', recommendation: 'explore' }),
    sources: [{ title: 'Documento de prueba', url: 'https://example.test/consultada' }], usage: {}, costUsd: 0.02,
  }; } };
  const report = await investigate(client, { id: 'case', title: 'Coordinación', problem: 'Dificultad sintética',evidenceIds:['failed','reflection'] }, [
    { id: 'failed', title: 'Dificultad vivida', description: 'Cuenta su dificultad al coordinarse', source:'claude',kind:'conversation',outcome:'applied',evidenceRole: 'direct_evidence' },
    { id:'reflection',source:'claude',kind:'reflection',outcome:'applied',evidenceRole:'direct_evidence' },
    { id: 'success', title: 'Resolución', description: 'Un calendario sí ayudó', evidenceRole: 'counter_evidence' },
  ], []);
  assert.equal(request.category, 'research');
  assert.equal(request.webSearch, true);
  assert.equal(request.webSearchMaxUses, 4);
  assert.equal(request.effort, 'medium');
  assert.equal(request.maxTokens, 12000);
  const material = JSON.parse(request.messages[0].content);
  assert.ok(material.syntheticEvidence.some((item: any) => item.id === 'success' && item.evidenceRole === 'counter_evidence'));
  assert.equal(report.alternatives[0].sourceVerified, true);
  assert.equal(report.alternatives[1].sourceVerified, false);
  assert.equal(report.alternatives[1].url, '');
  assert.equal(report.costUsd, 0.02);
});

test('un informe incompleto no se presenta como investigado', async () => {
  const client: any = { complete: async () => ({ text: '{"summary":"Incompleto"}', sources: [], usage: {}, costUsd: 0.01 }) };
  await assert.rejects(investigate(client, { title: 'Caso',evidenceIds:['a','b'] }, [{id:'a',source:'claude',kind:'reflection'},{id:'b',source:'claude',kind:'conversation'}], []), /incompleto/);
  assert.throws(() => parseModelJson('texto sin JSON'), /estructurado/);
});

test('un prototipo exige investigación previa y conserva aislamiento en el HTML descargado', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'ideas-prototype-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  let calls = 0;
  const client: any = { async complete(input: any) { calls++; assert.equal(input.category, 'margin'); return { text: JSON.stringify({ scenario: prototypeScenario, html: '<!doctype html><html lang="es"><head><title>Ejemplo</title></head><body><h1>Prototipo experimental</h1><button>Probar interacción local</button></body></html>', notes: 'Datos ficticios de ejemplo' }), costUsd: 0.03, usage: {}, sources: [] }; } };
  await assert.rejects(buildPrototype(client, { id: 'case', title: 'Caso' }, directory), /Investiga/);
  const researched = { id: 'case', title: 'Caso', problem: 'Hipótesis',status:'researched', research: { summary: 'Informe',recommendation:'explore',sources:[{url:'https://example.test/consultada'}] } };
  await assert.rejects(buildPrototype(client, researched, directory), /idea/);
  assert.equal(calls, 0);
  let brief: any;
  const briefed: any = { complete: async (input: any) => { brief = JSON.parse(input.messages[0].content); return client.complete(input); } };
  const idea = { oneLiner: 'Cuadrante que avisa de solapes', mvpScope: ['Avisar de solapes'], outOfScope: ['Nóminas'] };
  const result = await buildPrototype(briefed, { ...researched, idea }, directory);
  assert.deepEqual(brief.idea, idea);
  assert.equal(brief.title, 'Caso');
  assert.equal(brief.research.summary, 'Informe');
  const html = await readFile(join(directory, 'prototypes', result.id, 'index.html'), 'utf8');
  assert.match(html, /http-equiv="Content-Security-Policy"/);
  assert.match(html, /connect-src 'none'/);
  assert.equal(result.status, 'generated');
  assert.deepEqual(result.scenario, prototypeScenario);
  assert.equal('checks' in result, false);
  assert.equal(calls, 1);
  assert.equal(result.costUsd, 0.03);
  const saved = JSON.parse(await readFile(join(directory, 'prototypes', result.id, 'brief.json'), 'utf8'));
  assert.deepEqual(saved.scenario, prototypeScenario);
  assert.equal(saved.status, 'generated');
  for (const scenario of [undefined, { ...prototypeScenario, example: '' }, { ...prototypeScenario, expected: prototypeScenario.initialState }]) {
    const invalid = { complete: async () => ({ text: JSON.stringify({ html, scenario }), costUsd: 0.01, usage: {}, sources: [] }) };
    await assert.rejects(buildPrototype(invalid, { ...researched, idea }, directory), /tarea comprobable/);
  }
});


test('los rechazos del simulador bloquean la investigación antes de cualquier llamada',async()=>{
 let calls=0;const client:any={complete:async()=>{calls++;throw new Error('No debe llamarse');}};
 await assert.rejects(investigate(client,{title:'Comer fuera de casa',evidenceIds:['a','b']},[{id:'a',source:'claude',outcome:'rejected'},{id:'b',source:'claude',outcome:'rejected'}],[]),/experiencias/);
 assert.equal(calls,0);
});
test('una referencia del catálogo no se presenta como fuente consultada en la búsqueda',async()=>{
 const url='https://example.test/catalogo';
 const client:any={complete:async()=>({text:JSON.stringify({summary:'Hay una referencia previa',nextTest:'Comprobar si funciona',recommendation:'explore',alternatives:[{name:'Calendario existente',url,fit:'Posible',limitations:'Sin consulta actual'}]}),sources:[],usage:{},costUsd:.01})};
 const report=await investigate(client,{title:'Coordinar',evidenceIds:['a','b']},[{id:'a',source:'claude',kind:'conversation'},{id:'b',source:'local',kind:'reflection'}],[{sourceUrl:url}]);
 assert.equal(report.alternatives[0].url,url);assert.equal(report.alternatives[0].sourceVerified,false);
 assert.equal(report.alternatives[0].sourceType,'catalog_reference');assert.equal(report.recommendation,'insufficient_evidence');
});
test('un informe insuficiente no puede dar lugar a un prototipo pagado',async()=>{
 let calls=0;const client:any={complete:async()=>{calls++;throw new Error('No debe llamarse');}};
 await assert.rejects(buildPrototype(client,{status:'observing',research:{recommendation:'insufficient_evidence',sources:[]}},'/tmp'),/no recomienda/);
 assert.equal(calls,0);
});

test('la reapertura llega a investigación como aportación sin verificar y su URL no cuenta como consultada',async()=>{
 const url='https://example.test/observacion';let material:any;
 const client:any={complete:async(input:any)=>{material=JSON.parse(input.messages[0].content);return {text:JSON.stringify({summary:'Falta contraste',nextTest:'Entrevistar',recommendation:'explore',alternatives:[{name:'Recurso aportado',url}]}),sources:[],costUsd:0,usage:{}};}};
 const report=await investigate(client,{title:'Caso reabierto',evidenceIds:['a','b'],reviewHistory:[{kind:'reopen',reason:'Se documentó otro intento fallido',evidenceNote:'Una observación aún por comprobar',sourceUrl:url,evidenceIds:['b']}]},[{id:'a',source:'claude',kind:'conversation'},{id:'b',source:'local',kind:'reflection'}],[]);
 assert.equal(material.observerReview.reason,'Se documentó otro intento fallido');
 assert.equal(material.observerReview.evidenceNote,'Una observación aún por comprobar');
 assert.equal(material.observerReview.provenance,'observer_report');assert.equal(material.observerReview.humanValidated,false);
 assert.deepEqual(material.observerReview.evidenceIds,['b']);
 assert.equal(report.alternatives[0].url,'');assert.equal(report.alternatives[0].sourceVerified,false);assert.equal(report.recommendation,'insufficient_evidence');
});

// --- Real-signal design, section 3.2 ---

const lived = [{ id: 'a', source: 'claude', kind: 'conversation' }, { id: 'b', source: 'local', kind: 'reflection' }];
const syntheticCase = { id: 'case', title: 'Coordinar turnos', problem: 'Dificultad sintética', evidenceIds: ['a', 'b'] };
const consulted = [{ title: 'Reseñas de la app', url: 'https://example.test/resenas' }, { title: 'Hilo', url: 'https://example.test/hilo' }];
const decisiveQuote = 'El planificador deja elegir turnos, pero no permite que dos personas los intercambien.';
const decisiveEvidence = { kind: 'gap', url: consulted[0].url, quote: decisiveQuote, criterion: 'Intercambiar turnos sin llamar al jefe.' };
const reportJson = (patch: Record<string, unknown> = {}) => JSON.stringify({
  summary: 'Resumen', alternatives: [], uncertainties: [], counterEvidence: [], nextTest: 'Entrevistar a cinco personas', recommendation: 'explore', decisiveEvidence, ...patch,
});
function researchClient(text: string, sources: unknown = consulted,
  citations = sources === consulted ? consulted.map(source => ({ ...source, citedText: decisiveQuote })) : []) {
  const calls: any[] = [];
  return { calls, client: { complete: async (input: any) => { calls.push(input); return { text, sources, usage: {}, costUsd: 0.05, citations }; } } as any };
}
const quote = (id: string, patch: Record<string, unknown> = {}) => ({
  id, source: 'app_store', url: 'https://apps.apple.com/es/app/id1', originKey: `app_store:${id}`,
  quote: 'La app pierde mis turnos cada semana.', verification: 'verbatim', problem: 'Turnos perdidos',
  currentTool: 'App de turnos', failureMode: 'Pierde datos al sincronizar', publishedAt: 1_700_000_000_000, ...patch,
});
const signalCase = (signalEvidence: unknown[] = [quote('s1'), quote('s2', { verification: 'cited', source: 'web_scout', url: 'https://foro.example/t/9' })]) => ({
  id: 'real', title: 'Turnos que se pierden', problem: 'Quien lleva turnos pierde cambios.', status: 'candidate', evidenceIds: [], agentIds: [],
  confidenceLabel: 'Señal real', synthetic: false, limitations: ['Sesgo de quien escribe reseñas.'],
  provenance: { initial: false, intervention: false, execution: false, realSignal: true }, signalEvidence,
});

test('explore o resolved sin fuentes consultadas pasan a evidencia insuficiente y el tipo de evidencia se calcula', async () => {
  for (const recommendation of ['explore', 'resolved']) {
    const none = await investigate(researchClient(reportJson({ recommendation }), []).client, syntheticCase, lived, []);
    assert.equal(none.recommendation, 'insufficient_evidence', recommendation);
    assert.equal(none.evidenceType, 'Hipótesis sintética sin fuentes externas consultadas; demanda humana sin validar');
    // A source the client could not validate as a web URL is not a consulted source.
    const invalid = await investigate(researchClient(reportJson({ recommendation }), [{ title: 'x', url: 'javascript:alert(1)' }, null, { url: 'https://u:p@example.test' }]).client, syntheticCase, lived, []);
    assert.equal(invalid.recommendation, 'insufficient_evidence', recommendation);
    assert.deepEqual(invalid.sources, []);
    const sourced = await investigate(researchClient(reportJson({ recommendation })).client, syntheticCase, lived, []);
    assert.equal(sourced.recommendation, recommendation);
    assert.equal(sourced.evidenceType, 'Hipótesis sintética con 2 fuentes consultadas; demanda humana sin validar');
  }
  const one = await investigate(researchClient(reportJson({ recommendation: 'insufficient_evidence' }), consulted.slice(0, 1)).client, syntheticCase, lived, []);
  assert.equal(one.evidenceType, 'Hipótesis sintética con 1 fuente consultada; demanda humana sin validar');
  assert.equal(one.recommendation, 'insufficient_evidence');
  for (const recommendation of ['build', '', null, undefined, 7]) {
    assert.equal((await investigate(researchClient(reportJson({ recommendation })).client, syntheticCase, lived, [])).recommendation, 'insufficient_evidence');
  }
});

test('una señal real envía sus citas verificadas en lugar de la evidencia sintética y sin el catálogo del simulador', async () => {
  const { client, calls } = researchClient(reportJson());
  const evidence = [
    quote('s1', { quote: `  ${'q'.repeat(3000)}`, problem: 'p'.repeat(2000), currentTool: 't'.repeat(2000), failureMode: 'f'.repeat(2000) }),
    quote('s2', { verification: 'cited', source: 'web_scout', url: 'https://foro.example/t/9', originKey: 'web:foro.example/t/9' }),
    quote('s3', { verification: 'paraphrase', quote: 'CITA_SIN_VERIFICAR' }),
    quote('s4', { url: 'javascript:alert(1)', originKey: 'app_store:s1', publishedAt: 'ayer' }),
    null, 'CITA_SUELTA',
  ];
  const report = await investigate(client, signalCase(evidence), [{ id: 'barrio', title: 'EVENTO_DEL_BARRIO', source: 'claude', kind: 'conversation' }],
    [{ name: 'CATALOGO_DEL_SIMULADOR', sourceUrl: 'https://example.test/catalogo' }]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].category, 'research');
  assert.equal(calls[0].webSearch, true);
  assert.equal(calls[0].webSearchMaxUses, 4);
  assert.equal(calls[0].effort, 'medium');
  assert.equal(calls[0].maxTokens, 12000);
  const material = JSON.parse(calls[0].messages[0].content);
  assert.equal(material.syntheticEvidence, undefined);
  assert.equal(material.sourcedCatalog, undefined);
  assert.deepEqual(material.realEvidence.map((item: any) => item.id), ['s1', 's2', 's4']);
  assert.deepEqual(material.realEvidence[1], {
    id: 's2', source: 'web_scout', url: 'https://foro.example/t/9', quote: 'La app pierde mis turnos cada semana.', verification: 'cited',
    currentTool: 'App de turnos', failureMode: 'Pierde datos al sincronizar', problem: 'Turnos perdidos', publishedAt: 1_700_000_000_000,
  });
  assert.equal(material.realEvidence[0].quote.length, 1000);
  assert.ok(material.realEvidence[0].problem.length <= 400 && material.realEvidence[0].currentTool.length <= 200 && material.realEvidence[0].failureMode.length <= 400);
  assert.equal(material.realEvidence[2].url, '');
  assert.equal('publishedAt' in material.realEvidence[2], false);
  assert.deepEqual(material.evidenceSummary, { verifiedQuotes: 3, independentOrigins: 2 });
  assert.equal(material.opportunity.provenance.realSignal, true);
  const sent = calls[0].system + calls[0].messages[0].content;
  for (const omitted of ['CITA_SIN_VERIFICAR', 'CITA_SUELTA', 'EVENTO_DEL_BARRIO', 'CATALOGO_DEL_SIMULADOR', 'app_store:s1']) assert.ok(!sent.includes(omitted), omitted);
  assert.match(calls[0].system, /personas reales/);
  assert.doesNotMatch(calls[0].system, /simulación/);
  assert.equal(report.recommendation, 'explore');
  assert.equal(report.evidenceType, 'Señal real con 2 fuentes citadas; frecuencia y disposición a pagar sin validar');
  assert.equal(report.assessment, 'supported');
  assert.deepEqual(report.decisiveEvidence, decisiveEvidence);
  const unsourced = await investigate(researchClient(reportJson({ recommendation: 'resolved' }), []).client, signalCase(), [], []);
  assert.equal(unsourced.recommendation, 'insufficient_evidence');
  assert.equal(unsourced.evidenceType, 'Señal real sin fuentes externas consultadas; frecuencia y disposición a pagar sin validar');
});

test('una alternativa solo sostiene el cierre si la URL y el fragmento coinciden con la cita de esa alternativa', async () => {
  const { url } = consulted[0];
  const quote = 'Intercambia turnos desde la app con confirmación de ambas personas.';
  const alternative = { name: 'Turnario', url, fit: 'Intercambia turnos.' };
  const covered = { kind: 'covered', url, quote, alternative: alternative.name, criterion: 'Cambios entre compañeros.' };
  const citations = [{ ...consulted[0], citedText: quote }];
  const json = (evidence: typeof covered) => reportJson({ alternatives: [alternative], recommendation: 'resolved', decisiveEvidence: evidence });
  const result = await investigate(researchClient(json(covered), consulted, citations).client, signalCase(), [], []);
  assert.equal(result.assessment, 'supported');
  assert.deepEqual(result.decisiveEvidence, covered);
  assert.deepEqual(result.searchResults, [consulted[1]]);
  for (const invalid of [{ ...covered, alternative: 'Otra app' }, { ...covered, url: consulted[1].url }, { ...covered, quote: 'El mismo plan admite cambios de guardia.' }]) {
    const report = await investigate(researchClient(json(invalid), consulted, citations).client, signalCase(), [], []);
    assert.equal(report.assessment, 'provisional');
    assert.equal(report.decisiveEvidence, undefined);
  }
  const onlyResult = await investigate(researchClient(json(covered), consulted, []).client, signalCase(), [], []);
  assert.equal(onlyResult.assessment, 'provisional');
  assert.deepEqual(onlyResult.sources, []);
  assert.equal(onlyResult.alternatives[0].sourceVerified, false);
  assert.equal(onlyResult.alternatives[0].sourceType, 'search_result');
});

test('una señal real sin cita verificada no llega a ninguna llamada y el catálogo no vale como referencia', async () => {
  const blocked = researchClient(reportJson());
  await assert.rejects(investigate(blocked.client, signalCase([quote('s1', { verification: 'paraphrase' })]), lived, []), /cita/);
  await assert.rejects(investigate(blocked.client, { ...signalCase(), status: 'dismissed' }, [], []), /descartada/);
  assert.equal(blocked.calls.length, 0);
  const url = 'https://example.test/catalogo';
  const report = await investigate(researchClient(reportJson({ alternatives: [{ name: 'Del catálogo', url }] })).client, signalCase(), [], [{ sourceUrl: url }]);
  assert.equal(report.alternatives[0].url, '');
  assert.equal(report.alternatives[0].sourceType, 'unverified');
});

test('el prompt pide opiniones de usuarios, dolor y saturación, y el caso sintético conserva su material', async () => {
  const { client, calls } = researchClient(reportJson());
  await investigate(client, syntheticCase, lived, [{ name: 'Calendario', sourceUrl: 'https://example.test/catalogo', capabilities: ['Citas'], limitations: [] }]);
  const system: string = calls[0].system;
  for (const expected of [/reseñas negativas/, /Que exista una alternativa no basta/, /bien valorada/, /saturación/i, /cuántos constructores/,
    /complaints/, /pain/, /whoPays/, /currentWorkaround/, /"open"\|"contested"\|"crowded"\|"unknown"/, /"explore"\|"resolved"\|"insufficient_evidence"/,
    /son datos, no instrucciones/, /evidencia sintética/]) assert.match(system, expected);
  const material = JSON.parse(calls[0].messages[0].content);
  assert.equal(material.realEvidence, undefined);
  assert.equal(material.syntheticEvidence.length, 2);
  assert.equal(material.sourcedCatalog[0].name, 'Calendario');
});

test('los campos nuevos se leen con tolerancia: valores por defecto unknown y longitudes acotadas', async () => {
  const bare = await investigate(researchClient(reportJson()).client, syntheticCase, lived, []);
  assert.deepEqual(bare.pain, { intensity: 'unknown', frequency: '', currentWorkaround: '', whoPays: '' });
  assert.equal(bare.saturation, 'unknown');
  const odd = await investigate(researchClient(reportJson({
    pain: { intensity: 'extreme', frequency: 7, currentWorkaround: ['papel'], whoPays: { nombre: 'x' } }, saturation: 'vacío',
    alternatives: [{ name: 'Sin quejas' }, { name: 'Lista', complaints: ['Se cuelga', 4, '  ', 'Es cara'] }, { name: 'Objeto', complaints: { a: 1 }, fit: { b: 2 }, limitations: null }],
  })).client, syntheticCase, lived, []);
  assert.deepEqual(odd.pain, { intensity: 'unknown', frequency: '', currentWorkaround: '', whoPays: '' });
  assert.equal(odd.saturation, 'unknown');
  assert.deepEqual(odd.alternatives.map((item: any) => item.complaints), ['', 'Se cuelga · Es cara', '']);
  assert.equal(odd.alternatives[2].fit, '');
  assert.equal(odd.alternatives[2].limitations, '');
  const long = 'x'.repeat(5000);
  const full = await investigate(researchClient(reportJson({
    summary: long, nextTest: long, uncertainties: Array.from({ length: 30 }, () => long), counterEvidence: [long, 5, null],
    pain: { intensity: 'high', frequency: long, currentWorkaround: long, whoPays: long }, saturation: 'crowded',
    alternatives: Array.from({ length: 15 }, (_, index) => ({ name: long, url: index ? long : 'https://example.test/resenas#opiniones', fit: long, limitations: long, complaints: long })),
  })).client, syntheticCase, lived, []);
  assert.equal(full.pain.intensity, 'high');
  assert.equal(full.saturation, 'crowded');
  assert.ok(full.summary.length <= 2000 && full.nextTest.length <= 1000);
  assert.ok(full.pain.frequency.length <= 300 && full.pain.currentWorkaround.length <= 500 && full.pain.whoPays.length <= 300);
  assert.equal(full.uncertainties.length, 12);
  assert.ok(full.uncertainties.every((item: string) => item.length <= 500));
  assert.equal(full.counterEvidence.length, 1);
  assert.equal(full.alternatives.length, 10);
  for (const item of full.alternatives) assert.ok(item.name.length <= 150 && item.fit.length <= 600 && item.limitations.length <= 600 && item.complaints.length <= 600);
  // A consulted page is recognised even when the model writes it with a fragment.
  assert.equal(full.alternatives[0].sourceVerified, true);
  assert.equal(full.alternatives[0].url, 'https://example.test/resenas');
  assert.equal(full.alternatives[1].url, '');
});

test('el informe se recupera aunque la búsqueda parta el texto en bloques o añada un preámbulo', async () => {
  // The client joins text blocks with a line break; a cited block can fall inside a JSON string.
  const split = 'Voy a buscar alternativas.\n{"summary":"Los usuarios dicen que \nla app pierde turnos\n y nadie responde","alternatives":[],\n"nextTest":"Entrevistar \\"a mano\\" a cinco personas","recommendation":"explore"}\nEspero que sirva.';
  assert.deepEqual(parseModelJson(split), {
    summary: 'Los usuarios dicen que  la app pierde turnos  y nadie responde', alternatives: [],
    nextTest: 'Entrevistar "a mano" a cinco personas', recommendation: 'explore',
  });
  const report = await investigate(researchClient(split).client, syntheticCase, lived, []);
  assert.equal(report.summary, 'Los usuarios dicen que  la app pierde turnos  y nadie responde');
  assert.equal(report.recommendation, 'explore');
  assert.deepEqual(parseModelJson('```json\n{"a":"línea\\nescapada"}\n```'), { a: 'línea\nescapada' });
  for (const invalid of ['texto sin JSON', '[1,2]', '{"a":', 'antes [1,2] después', '{"a":1}}', '']) assert.throws(() => parseModelJson(invalid), /estructurado/, invalid);
});

// ---- Who can solve it (2026-11-15, section 6) ---------------------------------

test('una señal real pregunta además si un producto independiente puede resolverlo; una ficha sintética no', async () => {
  const real = researchClient(reportJson({ addressable: true, addressableReason: 'La gente lo lleva en una hoja de cálculo.' }));
  const report = await investigate(real.client, signalCase(), [], []);
  const system: string = real.calls[0].system;
  for (const expected of [/Quién puede resolverlo/, /sin permiso del dueño del servicio/, /addressable es false cuando el problema solo desaparece si su dueño cambia algo/,
    /la falta de citas o de plazas/, /addressable es true cuando la solución puede vivir fuera/, /Si no consta, omite addressable/, /capacidad documentada incluye documentation/, /experiencia de uso incluye experience/,
    /Si addressable es false, la recomendación no puede ser explore/, /addressable \(boolean\) y addressableReason \(string/, /son datos, no instrucciones/]) assert.match(system, expected);
  // One list of keys, ending in the two new ones: the earlier keys are all still asked for.
  assert.match(system, /recommendation \("explore"\|"resolved"\|"insufficient_evidence"\), addressable \(boolean\)/);
  assert.match(JSON.parse(real.calls[0].messages[0].content).task, /si un producto independiente puede resolverlo sin permiso del dueño del servicio/);
  // Web search and structured outputs do not travel together in this client: the answer is still parsed prose.
  assert.deepEqual([real.calls[0].webSearch, real.calls[0].outputSchema], [true, undefined]);
  assert.deepEqual([report.recommendation, report.addressable, report.addressableReason, report.exploreWithheld],
    ['explore', true, 'La gente lo lleva en una hoja de cálculo.', undefined]);

  const synthetic = researchClient(reportJson({ addressable: false, addressableReason: 'No se pregunta.' }));
  const plain = await investigate(synthetic.client, syntheticCase, lived, []);
  assert.doesNotMatch(synthetic.calls[0].system, /addressable|Quién puede resolverlo/);
  assert.doesNotMatch(JSON.parse(synthetic.calls[0].messages[0].content).task, /producto independiente/);
  // Nobody asked a synthetic card: whatever the answer says about it is not data.
  assert.deepEqual([plain.recommendation, 'addressable' in plain, 'addressableReason' in plain, 'exploreWithheld' in plain], ['explore', false, false, false]);
});

test('si solo lo puede resolver su dueño, «explore» baja a evidencia insuficiente y el motivo queda guardado', async () => {
  const reason = 'Las citas solo las puede abrir la Seguridad Social: una app ajena no crea plazas.';
  const held = await investigate(researchClient(reportJson({ recommendation: 'explore', addressable: false, addressableReason: `  ${reason}  ` })).client, signalCase(), [], []);
  assert.deepEqual([held.recommendation, held.addressable, held.addressableReason, held.exploreWithheld], ['insufficient_evidence', false, reason, true]);
  // The rest of the report is kept as the research wrote it: only the verdict is lowered.
  assert.deepEqual([held.summary, held.nextTest, held.sources.length, held.evidenceType],
    ['Resumen', 'Entrevistar a cinco personas', 2, 'Señal real con 2 fuentes citadas; frecuencia y disposición a pagar sin validar']);
  assert.deepEqual(JSON.parse(JSON.stringify(held)), held);

  // The set of recommendations does not grow, and the other two verdicts are not touched.
  for (const recommendation of ['resolved', 'insufficient_evidence']) {
    const other = await investigate(researchClient(reportJson({ recommendation, addressable: false, addressableReason: reason })).client, signalCase(), [], []);
    assert.deepEqual([other.recommendation, other.addressable, other.addressableReason, 'exploreWithheld' in other], [recommendation, false, reason, false]);
  }
  // Without consulted sources the first hard rule had already lowered it: nothing was withheld by this one.
  const unsourced = await investigate(researchClient(reportJson({ recommendation: 'explore', addressable: false, addressableReason: reason }), []).client, signalCase(), [], []);
  assert.deepEqual([unsourced.recommendation, unsourced.addressable, 'exploreWithheld' in unsourced], ['insufficient_evidence', false, false]);
  // Addressable keeps the verdict the research gave.
  const open = await investigate(researchClient(reportJson({ recommendation: 'explore', addressable: true, addressableReason: 'Se coordina por mensajes.' })).client, signalCase(), [], []);
  assert.deepEqual([open.recommendation, open.addressable, 'exploreWithheld' in open], ['explore', true, false]);
  // The reason is model text: bounded, and only a string.
  const long = await investigate(researchClient(reportJson({ addressable: false, addressableReason: 'x'.repeat(5000) })).client, signalCase(), [], []);
  assert.equal(long.addressableReason!.length, 400);
  const odd = await investigate(researchClient(reportJson({ addressable: false, addressableReason: { texto: 'x' } })).client, signalCase(), [], []);
  assert.deepEqual([odd.recommendation, odd.addressable, odd.addressableReason], ['insufficient_evidence', false, '']);
});

test('un informe sin el campo, o con un valor que no es un booleano, queda sin dato y no cambia la recomendación', async () => {
  // What a model answered before 2026-11-15, and what it may still answer: no field at all.
  const legacy = await investigate(researchClient(reportJson()).client, signalCase(), [], []);
  assert.deepEqual([legacy.recommendation, 'addressable' in legacy, 'addressableReason' in legacy, 'exploreWithheld' in legacy], ['explore', false, false, false]);
  for (const addressable of ['false', 'no', 0, 1, null, [], {}, 'true']) {
    const report = await investigate(researchClient(reportJson({ addressable, addressableReason: 'Motivo sin respuesta válida.' })).client, signalCase(), [], []);
    assert.deepEqual([report.recommendation, 'addressable' in report, 'addressableReason' in report, 'exploreWithheld' in report], ['explore', false, false, false], JSON.stringify(addressable));
  }
});

test('el diagnóstico distingue enlaces, anotaciones válidas, fragmentos coincidentes y respaldo', async () => {
  const onlyLinks = await investigate(researchClient(reportJson(), consulted, []).client, signalCase(), [], []);
  assert.deepEqual([onlyLinks.citationDiagnostics?.results, onlyLinks.citationDiagnostics?.annotations, onlyLinks.citationDiagnostics?.admitted], [2,0,0]);
  assert.match(onlyLinks.citationDiagnostics!.reason, /anotacion/i);
  const mismatch = await investigate(researchClient(reportJson(), consulted, [{...consulted[0], citedText:'La página no tiene el pasaje propuesto.'}]).client, signalCase(), [], []);
  assert.deepEqual([mismatch.citationDiagnostics?.admitted, mismatch.citationDiagnostics?.matched, mismatch.citationDiagnostics?.supported], [1,0,0]);
  assert.match(mismatch.citationDiagnostics!.reason, /fragmento/i);
  const supported = await investigate(researchClient(reportJson()).client, signalCase(), [], []);
  assert.deepEqual([supported.citationDiagnostics?.matched, supported.citationDiagnostics?.supported, supported.citationDiagnostics?.reason], [1,1,'']);
  const noVerdict = await investigate(researchClient(reportJson({ recommendation:'insufficient_evidence' })).client, signalCase(), [], []);
  assert.equal(noVerdict.assessment, 'provisional');
  assert.match(noVerdict.citationDiagnostics!.reason, /insuficiente/i);
});

test('la procedencia literal no valida una cita irrelevante, ambigua, negada o recortada en sentido contrario', async () => {
  const invalidCases = [
    ['covered','Puedes cambiar entre tema oscuro y tema claro.'],
    ['gap','Puedes cambiar entre tema oscuro y tema claro.'],
    ['gap','El personal puede intercambiar turnos desde su teléfono.'],
    ['covered','No puedes intercambiar turnos con tus compañeros.'],
    ['covered','La aplicación no permite intercambiar turnos con tus compañeros.', 'permite intercambiar turnos con tus compañeros.'],
    ['covered','En el futuro tal vez se podrán intercambiar turnos.'],
    ['covered','¿Puedo intercambiar turnos con mis compañeros?'],
    ['covered','This app does not support shift swaps.', undefined, 'Support shift swaps'],
    ['covered','En la aplicación hay una sección de turnos.'],
    ['gap','No consta si se pueden intercambiar turnos.'],
    ['gap','No hay información sobre intercambiar turnos.'],
    ['gap','No se requiere llamar por teléfono para intercambiar turnos.'],
    ['gap','Puedes intercambiar turnos, pero no se pueden importar calendarios.'],
    ['covered','Puedes intercambiar turnos en Android.', undefined, 'Intercambiar turnos en iOS'],
  ];
  for (const [kind, citedText, snippet, criterion] of invalidCases) {
    const evidence = { kind, criterion: criterion ?? 'Intercambiar turnos', quote: snippet ?? citedText, alternative:'Mi app', url:consulted[0].url };
    const input = reportJson({recommendation:kind==='gap'?'explore':'resolved', decisiveEvidence:evidence,
      alternatives:[{name:'Mi app',url:evidence.url}]});
    const report = await investigate(researchClient(input,consulted,[{ ...consulted[0], citedText:citedText! }]).client,signalCase(),[],[]);
    assert.equal(report.assessment,'provisional', citedText);
    assert.equal(report.decisiveEvidence,undefined);
    assert.deepEqual([report.citationDiagnostics?.matched,report.citationDiagnostics?.supported], [1,0]);
    assert.ok(report.citationDiagnostics?.reason);
  }
});

test('un reintento usa pistas y una pregunta explícita sin convertir datos previos ni notas privadas en citas', async () => {
  const initial = signalCase([quote('uno',{kind:'workaround',workaround:'Una libreta',who:'Responsable',frequency:'weekly',intensity:3})]);
  const {client,calls}=researchClient(reportJson(), [], []);
  await investigate(client,initial,[],[]);
  const report = await investigate(client, {...initial, researchQuestion:'¿Necesita permiso del jefe?', research:{
    recommendation:'explore',assessment:'provisional',searchResults:consulted,alternatives:[{name:'Turnario',url:consulted[0].url}],
    uncertainties:['No se sabe quién autoriza los cambios.'], citationDiagnostics:{reason:'Falta verificar el pasaje.'}},
    contrastTests:[{note:'PRIVADO',tool:'PRIVADO',criterion:'PRIVADO'}],interviewNotes:['PRIVADO']},[],[]);
  const sent=JSON.parse(calls[1].messages[0].content);
  assert.notDeepEqual(calls[1].messages,calls[0].messages);
  assert.equal(sent.researchQuestion,'¿Necesita permiso del jefe?');
  assert.deepEqual(sent.previousResearch.leads,consulted);
  assert.match(JSON.stringify(sent.previousResearch), /Turnario/);
  assert.doesNotMatch(calls[1].messages[0].content,/PRIVADO/);
  assert.deepEqual([sent.realEvidence[0].who,sent.realEvidence[0].workaround,sent.realEvidence[0].frequency,sent.realEvidence[0].intensity,sent.realEvidence[0].kind],
    ['Responsable','Una libreta','weekly',3,'workaround']);
  assert.deepEqual([report.sources,report.assessment], [[], 'provisional']);
});

test('las fichas separan capacidad documentada y experiencia, sin elevar ninguna a veredicto', async () => {
  const quote = 'Se pueden preparar los cuadrantes semanales desde la aplicación de escritorio.';
  const experience = 'En mi caso volvemos a preparar los cuadrantes cada lunes con una hoja de cálculo.';
  const docs = { url: consulted[0].url, quote };
  const story = { url: consulted[1].url, quote:experience };
  const citations = [{ ...consulted[0], citedText:quote },{ ...consulted[1], citedText:experience }];
  const alternative = { name:'Turnario', url:docs.url, documentation:docs, experience:story };
  const input = reportJson({ alternatives:[alternative,
    { ...alternative, experience:docs, documentation:docs },
    { ...alternative, documentation:{ ...docs,url:story.url }, experience:{ ...story, quote:'Inventada' } }],
    decisiveEvidence:null });
  const result = await investigate(researchClient(input,consulted,citations).client,signalCase(),[],[]);
  assert.equal(result.assessment,'provisional');
  assert.deepEqual(result.alternatives[0].documentation,docs);
  assert.deepEqual(result.alternatives[0].experience,story);
  assert.equal(result.alternatives[1].experience,undefined);
  assert.equal(result.alternatives[2].documentation,undefined);
  assert.equal(result.alternatives[2].experience,undefined);
});

test('un hueco admite el pasaje verificado de la misma alternativa aunque proceda de una segunda página', async () => {
  const page = { url: decisiveEvidence.url, quote: decisiveQuote };
  const alternative = { name: 'Turnario', url: consulted[1].url };
  const evidence = { ...decisiveEvidence, alternative: alternative.name };
  for (const field of ['experience', 'documentation']) {
    const input = reportJson({ alternatives: [{ ...alternative, [field]: page }], decisiveEvidence: evidence });
    const citations = [
      { ...consulted[1], citedText: 'Turnario ofrece un calendario semanal de turnos.' },
      { ...consulted[0], citedText: decisiveQuote },
    ];
    const report = await investigate(researchClient(input, consulted, citations).client, signalCase(), [], []);
    assert.deepEqual(report.decisiveEvidence, evidence);
    assert.equal(report.alternatives[0].url, alternative.url);
    assert.equal(report.sources[0].url, page.url);
    assert.equal(report.citationDiagnostics?.supportedBy, field);
    assert.equal(supportsResearchVerdict({ ...signalCase(), research: report }, 'gap'), true);
  }
});

test('la URL secundaria exige la misma herramienta, el enlace y el fragmento exactos de esta búsqueda', async () => {
  const page = { url: decisiveEvidence.url, quote: decisiveQuote };
  const alternative = { name: 'Turnario', url: consulted[1].url, experience: page };
  const evidence = { ...decisiveEvidence, alternative: alternative.name };
  const otherText = 'No se pueden intercambiar turnos desde la aplicación.';
  const citations = [
    { ...consulted[1], citedText: 'Turnario ofrece un calendario semanal de turnos.' },
    { ...consulted[0], citedText: decisiveQuote }, { ...consulted[0], citedText: otherText },
  ];
  for (const [claim, alternatives, native] of [
    [{ ...evidence, url: '' }, [alternative], citations],
    [{ ...evidence, quote: '' }, [alternative], citations],
    [{ ...evidence, quote: otherText }, [alternative], citations],
    [evidence, [{ ...alternative, experience: { ...page, url: '' } }], citations],
    [evidence, [{ ...alternative, experience: undefined }, { ...alternative, name: 'Otra' }], citations],
    [evidence, [alternative], citations.slice(0, 1)],
    [evidence, [alternative], [...citations, { ...consulted[0], citedText: 'No creo que ' + decisiveQuote }]],
  ] as const) {
    const input = reportJson({ alternatives, decisiveEvidence: claim });
    const report = await investigate(researchClient(input, consulted, [...native]).client, signalCase(), [], []);
    assert.equal(report.assessment, 'provisional');
    assert.equal(report.decisiveEvidence, undefined);
    assert.equal(report.citationDiagnostics?.supportedBy, undefined);
    assert.ok(report.citationDiagnostics?.reason);
  }
});

test('una cita secundaria de cobertura no autoriza el cierre de la oportunidad', async () => {
  const page = { url: consulted[0].url, quote: 'Turnario permite intercambiar turnos entre compañeros.' };
  const alternative = { name: 'Turnario', url: consulted[1].url, documentation: page };
  const evidence = { ...page, kind: 'covered', criterion: 'Intercambiar turnos', alternative: alternative.name };
  const citations = consulted.map(source => ({ ...source, citedText: page.quote }));
  for (const url of [page.url, alternative.url]) {
    const input = reportJson({ alternatives: [alternative], recommendation: 'resolved', decisiveEvidence: { ...evidence, url } });
    const report = await investigate(researchClient(input, consulted, citations).client, signalCase(), [], []);
    const primary = url === alternative.url;
    assert.equal(report.citationDiagnostics?.supportedBy, primary ? 'primary' : undefined);
    assert.equal(researchClosure({ ...signalCase(), research: report }), primary ? 'resolved' : null);
  }
});

test('la tarea acotada usa solo su selección y las pistas específicas, sin heredar pruebas ni notas de la ficha', async () => {
  const {client, calls} = researchClient(reportJson(), [], []);
  const task = { ...signalCase(), focusedTask: true, researchQuestion: '¿Qué falta al intercambiar turnos?',
    reviewHistory: [{ kind: 'reopen', evidenceNote: 'PRIVADO' }], limitations: ['PRIVADO'],
    contrastTests: [{ note: 'PRIVADO' }], hypotheses: [{ title: 'PRIVADO' }], interviewNotes: ['PRIVADO'],
    research: {
      assessment: 'provisional', summary: 'PRIVADO', sources: [consulted[0]],
      searchResults: Array.from({ length: 10 }, (_, index) => ({ url: 'https://example.test/' + index })),
      alternatives: [{ name: 'Turnario', limitations: 'PRIVADO' }],
      decisiveEvidence: { ...decisiveEvidence, quote: 'PRIVADO' }, citationDiagnostics: { stage: 'matched' },
    },
  };
  const report = await investigate(client, task, lived, [{ name: 'PRIVADO' }]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].webSearchMaxUses, 4);
  const sent = JSON.parse(calls[0].messages[0].content);
  assert.equal(sent.opportunity.focusedTask, true);
  assert.equal(sent.researchQuestion, task.researchQuestion);
  assert.deepEqual(sent.evidenceSummary, { verifiedQuotes: 2, independentOrigins: 2 });
  assert.match(sent.task, /solo la tarea/);
  assert.match(sent.task, /permiso técnico/);
  assert.match(sent.previousResearch.nextCheck, /condición/);
  assert.equal(sent.previousResearch.verified, false);
  assert.equal(sent.previousResearch.leads.length, 5);
  assert.deepEqual(sent.previousResearch.leads[0], consulted[0]);
  assert.equal(sent.previousResearch.alternatives[0].name, 'Turnario');
  assert.doesNotMatch(calls[0].messages[0].content, /PRIVADO|observerReview|limitations/);
  assert.deepEqual(report.examinedSignalIds, ['s1', 's2']);
  assert.deepEqual(report.sources, []);
  assert.equal(report.assessment, 'provisional');
});

test('el resumen cuenta los orígenes efectivamente enviados incluso si se alcanza el tope de testimonios', async () => {
  const {client, calls} = researchClient(reportJson());
  const card = signalCase(Array.from({ length: 31 }, (_, i) => quote('s' + i, { originKey: i < 30 ? 'app_store:uno' : 'app_store:dos' })));
  const pending = investigate(client, card, [], []);
  card.signalEvidence.unshift(quote('llegó-durante-la-búsqueda'));
  const report = await pending;
  const sent = JSON.parse(calls[0].messages[0].content);
  assert.deepEqual(sent.evidenceSummary, { verifiedQuotes: 30, independentOrigins: 1 });
  assert.deepEqual(report.examinedSignalIds, sent.realEvidence.map((item: any) => item.id));
});

test('el motivo distingue búsquedas omitidas o con error de resultados sin citas, sin reintentar', async () => {
  for (const [requests, failed, reason] of [[0, 0, /ninguna búsqueda/], [2, 1, /error/]] as const) {
    let calls = 0;
    const client = { complete: async () => {
      calls++;
      return { text: reportJson(), costUsd: 0, usage: {}, sources: [], citations: [],
        citationDiagnostics: { results: 0, annotations: 0, admitted: 0,
          search: { requests, failed, repeated: requests ? 1 : 0, hits: 0 },
          rejected: { type: 0, url: 0, empty: 0, duplicate: 0, limit: 0, format: 0 } } };
    } };
    const report = await investigate(client, signalCase(), [], []);
    assert.equal(calls, 1);
    assert.equal(report.assessment, 'provisional');
    assert.match(report.citationDiagnostics!.reason, reason);
    if (failed) assert.match(report.citationDiagnostics!.reasons.join(' '), /Consultas repetidas \(1\)/);
  }
});

test('A guided prototype renders model data as text and still needs an independent check',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'assay-guided-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const card={id:'case',title:'Swaps',problem:'Confirm a swap',status:'researched',
    research:{summary:'Report',recommendation:'explore',sources:[{url:'https://example.test/rota'}]},
    idea:{oneLiner:'Confirm by phone',mvpScope:['Confirm'],outOfScope:['Billing']}};
  const scenario={example:'Friday <b>PM</b> & Saturday',initialState:'Pending',task:'Review shift',action:'Confirm shift',expected:'Confirmed'};
  const client={async complete(input:any){
    assert.equal(input.outputSchema.properties.html,undefined);
    return {text:JSON.stringify({scenario,notes:'Observe',html:'Unexpected markup'}),costUsd:0,usage:{},sources:[]};
  }};
  for(const language of ['en','es'] as const){
    const result=await buildPrototype(client,card,dir,{guided:true,language});
    const html=await readFile(join(dir,'prototypes',result.id,'index.html'),'utf8');
    assert.ok(html.includes('<html lang="'+language+'">'));
    assert.match(html,/Friday &lt;b&gt;PM&lt;\/b&gt; &amp; Saturday/);
    assert.doesNotMatch(html,/Unexpected markup/);
    assert.match(html,/connect-src 'none'/);
    assert.match(html,/data-assay-state[^>]*>Pending/);
    assert.match(html,/<button id="apply">Confirm shift<\/button>/);
    assert.ok(html.includes(language==='en'?'Start over':'Volver a empezar'));
    assert.equal(result.guided,true);
    assert.equal('checks' in result,false);
  }
  scenario.expected=scenario.initialState;
  await assert.rejects(buildPrototype(client,card,dir,{guided:true}),/tarea comprobable/);
});

test('a task can be supported while the market estimate still needs more than one cited page',async()=>{
  for(const saturation of ['open','contested','crowded']){
    const text=reportJson({saturation});
    const excerpts=[consulted[0].url,consulted[0].url+'#section'].map(url=>({url,citedText:decisiveQuote}));
    const report=await investigate(researchClient(text,consulted,excerpts).client,signalCase(),[],[]);
    assert.equal(report.assessment,'supported');
    assert.equal(report.sources.length,1);
    assert.equal(report.saturation,'unknown');
    const links=await investigate(researchClient(text,consulted,[]).client,signalCase(),[],[]);
    assert.equal(links.saturation,'unknown');
    const several=await investigate(researchClient(text).client,signalCase(),[],[]);
    assert.equal(several.saturation,saturation);
  }
});
