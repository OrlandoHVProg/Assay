import test from 'node:test';
import assert from 'node:assert/strict';
import { renderHypotheses, suggestHypothesis } from '../public/hypotheses.js';

const quote = {
  id: 's1', source: 'app_store', originKey: 'one', verification: 'verbatim', url: 'https://example.org/a',
  quote: 'Quiero pasar mis clases al móvil nuevo.', problem: 'Quiere exportar la lista de clases.',
  currentTool: 'Agenda de clases',
};
const other = {
  ...quote, id: 's2', source: 'manual', originKey: 'two', url: '', quote: 'Sigo apuntando cada retraso.',
  problem: 'Registrar los retrasos del bus', currentTool: 'Libreta', workaround: 'apuntarlo al llegar',
  failureMode: 'olvida la hora exacta',
};
const card = { id: 'd1', status: 'candidate', caseVersion: 'v1', provenance: { realSignal: true }, signalEvidence: [quote, other] };
const draft = {
  id: 'h1', task: 'Exportar clases', question: '¿Se puede con una agenda?', solution: 'Borrador privado',
  test: 'Ensayo privado', evidenceIds: ['s1'], originCount: 1, canResearch: true,
};
const report = {
  summary: 'Una alternativa solo exporta nombres.', assessment: 'supported', recommendation: 'explore',
  sources: [{ title: 'Ayuda', url: 'https://example.org/help' }],
  decisiveEvidence: { kind: 'gap', criterion: 'Conservar los horarios', quote: 'No se incluyen los horarios.', url: 'https://example.org/help' },
  citationDiagnostics: { results: 3, annotations: 2, admitted: 1, matched: 1, supported: 1 },
};
const studied = { ...draft, id: 'h2', report, canActivate: true };

test('la exploración sin informe es local y no necesita enlaces ni disponibilidad del proveedor', () => {
  const html = renderHypotheses({ ...card, signalEvidence: [other] }, { canResearch: false });
  assert.match(html, /Explorar hipótesis/);
  assert.match(html, /sin IA ni coste/);
  assert.match(html, /class="button primary"/);
  assert.match(html, /data-case-version="v1"/);
  assert.doesNotMatch(html, /disabled|data-hypothesis-research/);
  assert.equal(renderHypotheses({ ...card, status: 'dismissed' }), '');
  assert.equal(renderHypotheses({ ...card, summaryOnly: true }), '');
  assert.equal(renderHypotheses({ ...card, provenance: {} }), '');
  const empty = renderHypotheses({ ...card, signalEvidence: [{ ...quote, verification: 'unverified' }] });
  assert.match(empty, /Falta una cita verificada/);
  assert.match(empty, /data-hypothesis-new="d1"[^>]+disabled/);
  assert.match(renderHypotheses(card, { locked: true }), /data-hypothesis-new="d1"[^>]+disabled/);
});

test('la exploración cede prioridad a la idea disponible, contradicciones, espera y decisiones pendientes', () => {
  for (const state of [{ eligibility: { canIdea: true } }, { idea: {} }, { conflict: true }, { waitingCondition: 'Aplazar' },
    { round: { completed: 5 } }, { round: { completed: 5, decision: 'stop' } }]) {
    const html = renderHypotheses({ ...card, ...state });
    assert.match(html, /data-hypothesis-new/);
    assert.doesNotMatch(html, /class="button primary"/);
  }
});

test('cada sugerencia parte de una sola tarea y ofrece un criterio de descarte sin atribuir pruebas a usuarios', () => {
  const first = suggestHypothesis(quote), second = suggestHypothesis(other);
  assert.equal(first.task, 'Exportar la lista de clases');
  assert.match(first.question, /Agenda de clases/);
  assert.match(first.solution, /traslado/);
  assert.match(first.test, /Descartar la propuesta si falta un elemento/);
  assert.match(second.solution, /apuntarlo al llegar/);
  assert.match(second.test, /olvida la hora exacta/);
  assert.doesNotMatch(JSON.stringify(second), /clases/);
  assert.equal(suggestHypothesis({ quote: 'Prueba sin problema extraído' }).task, 'Prueba sin problema extraído');
  assert.equal(suggestHypothesis().task, '');
  const long = suggestHypothesis({ problem: 'a'.repeat(158) + '😀'.repeat(20), currentTool: 'b'.repeat(600),
    workaround: 'c'.repeat(600), failureMode: 'd'.repeat(600) });
  for (const [key, value] of Object.entries(long)) {
    assert.ok(value.length <= (key === 'task' ? 160 : 500));
    assert.ok(value.isWellFormed());
  }
});

test('las citas se mantienen separadas por tarea y la confirmación de gasto aparece solo en su fila', () => {
  const second = { ...draft, id: 'h3', task: 'Medir retrasos', evidenceIds: ['s2'], originCount: 0,
    canResearch: false, reason: 'Se necesita una cita con enlace.' };
  const html = renderHypotheses({ ...card, hypotheses: [draft, second] }, {
    confirmId: 'h1', confirmHTML: '<p>Confirmar reserva</p>',
  });
  const [, first, next] = html.split('<article class="hypothesis-entry"');
  assert.match(first, /Confirmar reserva/);
  assert.match(first, /pasar mis clases/);
  assert.match(first, /href="https:\/\/example\.org\/a" target="_blank" rel="noopener noreferrer"/);
  assert.match(first, /data-hypothesis-edit="h1"/);
  assert.doesNotMatch(first, /retraso|data-hypothesis-research/);
  assert.match(next, /Sin enlace/);
  assert.match(next, /Se necesita una cita con enlace/);
  assert.match(next, /data-hypothesis-research="h3"[^>]+disabled/);
  assert.doesNotMatch(next, /pasar mis clases|Confirmar reserva/);
});

test('un informe conserva el diagnóstico, la cita enlazada y el historial sin permitir sobrescribir la hipótesis', () => {
  const h = { ...studied, history: [{ report: { summary: 'Búsqueda antigua', assessment: 'provisional' } }] };
  const html = renderHypotheses({ ...card, hypotheses: [h] });
  assert.match(html, /3 resultados · 2 anotaciones · 1 cita admitida · 1 coincidencia · 1 cita decisiva/);
  assert.match(html, /No se incluyen los horarios/);
  assert.match(html, /Conservar los horarios/);
  assert.match(html, /href="https:\/\/example\.org\/help"/);
  assert.match(html, /Informe anterior · Sin cita decisiva/);
  assert.match(html, /Búsqueda antigua/);
  assert.match(html, /data-hypothesis-copy="h2"/);
  assert.match(html, /data-hypothesis-activate="h2"/);
  assert.match(html, /Repetir investigación/);
  assert.doesNotMatch(html, /data-hypothesis-edit/);
});

test('un informe provisional explica el bloqueo y los activos, obsoletos y archivados respetan sus límites', () => {
  const pending = { ...studied, report: { assessment: 'provisional', citationDiagnostics: { reason: 'Sin coincidencia literal.' } },
    canActivate: false, activationReason: 'Falta una cita decisiva.' };
  const html = renderHypotheses({ ...card, hypotheses: [pending] }, { canResearch: false, reason: 'Sin conexión' });
  assert.match(html, /Sin coincidencia literal/);
  assert.match(html, /Falta una cita decisiva/);
  assert.match(html, /Sin conexión/);
  assert.doesNotMatch(html, /data-hypothesis-activate/);
  const active = renderHypotheses({ ...card, hypotheses: [{ ...studied, active: true }] });
  assert.match(active, /Elige otro informe/);
  assert.doesNotMatch(active, /data-hypothesis-archive=|data-hypothesis-activate/);
  const stale = renderHypotheses({ ...card, signalEvidence: [other], hypotheses: [studied] });
  assert.match(stale, /Citas modificadas/);
  assert.doesNotMatch(stale, /data-hypothesis-activate|Sigo apuntando/);
  const archived = renderHypotheses({ ...card, hypotheses: [{ ...studied, archived: true }] });
  assert.match(archived, /data-hypothesis-restore="h2"/);
  assert.doesNotMatch(archived, /data-hypothesis-(activate|copy|research|edit|archive)=/);
});

test('los textos, identificadores y enlaces externos se tratan como datos', () => {
  const payload = '"<img src=x onerror=alert(1)>';
  const bad = { ...draft, id: payload, question: payload, solution: payload, task: payload, test: payload, evidenceIds: ['s1', 's2'] };
  const html = renderHypotheses({ ...card, id: payload, caseVersion: payload, hypotheses: [bad],
    signalEvidence: [{ ...quote, quote: payload, url: 'javascript:alert(1)' }, { ...other, url: 'https://user:info@example.org/' }] });
  assert.match(html, /&quot;&lt;img/);
  assert.doesNotMatch(html, /<img|javascript:|user:info|href=/);
});

test('un intento fallido se explica sin perder la tarea cuyo informe anterior sigue vigente', () => {
  const html = renderHypotheses({ ...card, hypotheses: [{
    ...studied, active: false, inUse: true, researchError: '<prueba> falló',
  }] });
  assert.match(html, /class="form-error">&lt;prueba&gt; falló/);
  assert.match(html, /Informe anterior en uso/);
  assert.doesNotMatch(html, /data-hypothesis-archive=/);
  assert.match(html, /data-hypothesis-activate=/);
});

test('la selección puede apuntar a citas más allá de las primeras treinta', () => {
  const signalEvidence = Array.from({ length: 42 }, (_, i) => ({ ...quote, id: String(i), quote: `Cita número ${i}` }));
  const html = renderHypotheses({ ...card, signalEvidence, hypotheses: [{ ...draft, evidenceIds: ['41'] }] });
  assert.match(html, /«Cita número 41»/);
  assert.doesNotMatch(html, /Citas modificadas|«Cita número 0»/);
});

test('la tarea domina sobre términos incidentales de otras propuestas', () => {
  const forum = suggestHypothesis({ problem: 'Pregunta por qué no existe una app para leer los hilos del foro' });
  assert.match(forum.solution, /hilos/);
  const plan = suggestHypothesis({ problem: 'Crear recetas con los alimentos de la despensa', failureMode: 'Sin exportar la lista' });
  assert.match(plan.solution, /menú/);
  const contacts = suggestHypothesis({ problem: 'Migrar los contactos sin duplicados' });
  assert.match(contacts.test, /duplicado/);
  const boot = suggestHypothesis({ problem: 'El móvil no arranca y necesito recuperar las fotos' });
  assert.match(boot.solution, /copias/);
  assert.match(renderHypotheses({ ...card, research: { addressable: false } }), /Acotar la tarea/);
});

test('la privacidad del borrador distingue la demo, el conteo remoto, la web desactivada y los informes con buscador',async()=>{
  const {researchNotice}=await import('../public/hypotheses.js');
  assert.match(researchNotice({demo:true}),/sin IA/);
  assert.match(researchNotice({webProvider:'off'}),/desactivada/);
  assert.match(researchNotice({webProvider:'anthropic',webReady:true,providerLabel:'OpenAI'}),/Anthropic recibe/);
  for (const providerLabel of ['OpenAI','Gemini','Ollama']) {
    const connection={webReady:true,webProvider:'searxng',providerLabel,localModel:providerLabel==='Ollama'};
    const text=researchNotice(connection);
    assert.ok(text.includes(providerLabel)&&text.includes('SearXNG')&&text.includes('estimación es local'));
    assert.doesNotMatch(text,/Anthropic|Claude/);
    const html=renderHypotheses({...card,hypotheses:[draft]},{connection});
    assert.ok(html.includes(text));
  }
});
