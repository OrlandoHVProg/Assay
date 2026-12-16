import test from 'node:test';
import assert from 'node:assert/strict';
import { parseStackQuery } from '../src/signals/types.ts';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import * as view from '../public/signals-view.js';
import { SignalStore } from '../src/signals/store.ts';
import { buildSignalOpportunity } from '../src/signals/cluster.ts';
import { opportunityEligibility } from '../src/opportunities.ts';
import { researchPriority as serverPriority } from '../src/signals/types.ts';

const HOSTILE = '<img src=x onerror=alert(1)>"\'&';
// Dates leave the year out while it is the current one: a fixture dated in `year` reads «15 nov, 11:00» that year and «15 nov 2026, 11:00» after it.
const ofYear = (day: string, year: number) => new Intl.DateTimeFormat('es-ES', { year: 'numeric', timeZone: 'Europe/Madrid' }).format(Date.now()) === String(year) ? day : day.replace(/^(\d+ [a-z]+)/, `$1 ${year}`);
const ESCAPED = '&lt;img src=x onerror=alert(1)&gt;&quot;&#39;&amp;';

// No markup built from hostile data may carry a live tag, handler or script URL of its own.
function assertInert(markup: string) {
  assert.doesNotMatch(markup, /<img|<script|<iframe|<svg[^>]*onload/i);
  assert.doesNotMatch(markup, /href="\s*(javascript|data|vbscript):/i);
  assert.doesNotMatch(markup, /\son[a-z]+\s*=\s*["']/i);
  for (const link of markup.matchAll(/<a [^>]*href="([^"]*)"[^>]*>/g)) {
    if (link[1].startsWith('#')) continue;
    assert.match(link[1], /^https?:\/\//);
    assert.match(link[0], /target="_blank"/);
    assert.match(link[0], /rel="noopener noreferrer"/);
  }
}

function quote(overrides: Record<string, unknown> = {}) {
  return {
    id: 'q1', source: 'app_store', url: 'https://apps.apple.com/es/app/id100', originKey: 'app_store:aaaa',
    quote: 'Se me borran los turnos cada vez que actualizo', verification: 'verbatim',
    problem: 'La app borra los turnos', currentTool: 'Turnos', failureMode: 'pierde datos', publishedAt: Date.UTC(2026, 10, 2), ...overrides,
  };
}

function realCard(overrides: Record<string, unknown> = {}) {
  return {
    id: 'signal-1', title: 'Turnos que se pierden', problem: 'Quien trabaja a turnos pierde el cuadrante al actualizar.', status: 'candidate',
    confidenceLabel: 'Señal real', synthetic: false, provenance: { initial: false, intervention: false, execution: false, realSignal: true },
    agentIds: [], evidenceIds: [], signalEvidence: [quote(), quote({ id: 'q2', source: 'hacker_news', url: 'https://news.ycombinator.com/item?id=1', originKey: 'hn:bbbb', quote: 'Acabo apuntando los turnos en papel porque no me fío', verification: 'verbatim' })],
    limitations: ['Una cita demuestra que alguien lo dijo.'], ...overrides,
  };
}

function report(overrides: Record<string, unknown> = {}) {
  return {
    summary: 'Hay alternativas, pero fallan al sincronizar.',
    alternatives: [{ name: 'Turnify', url: 'https://turnify.example/', fit: 'Cubre el cuadrante', limitations: 'Sin modo sin conexión', complaints: 'Pierde cambios · Lento', sourceVerified: true, sourceType: 'consulted' }],
    pain: { intensity: 'high', frequency: 'Cada semana', currentWorkaround: 'Papel y grupo de mensajería', whoPays: 'El encargado' },
    saturation: 'contested', uncertainties: ['No se sabe cuántos pagarían'], counterEvidence: ['Algunas reseñas son antiguas'],
    nextTest: 'Entrevistar a cinco encargados', recommendation: 'explore',
    sources: [{ title: 'Reseñas de Turnify', url: 'https://turnify.example/reviews' }], researchedAt: 1, costUsd: 0.2,
    evidenceType: 'Señal real con 1 fuente consultada; frecuencia y disposición a pagar sin validar', ...overrides,
  };
}

function idea(overrides: Record<string, unknown> = {}) {
  return {
    oneLiner: 'Cuadrante que no se pierde', targetUser: 'Encargados de tiendas pequeñas', situation: 'Cambian turnos por mensajería',
    currentWorkaround: 'Papel', valueProposition: 'Un cuadrante con historial de cambios',
    differentiation: [{ alternative: 'Turnify', weakness: 'Pierde cambios', angle: 'Historial visible' }],
    mvpScope: ['Cuadrante semanal'], outOfScope: ['Nóminas'], whoPays: 'El negocio', pricingHypothesis: '9 € al mes',
    cheapestTest: 'Hoja compartida con cinco tiendas', interviewQuestions: ['¿Cuándo perdiste un turno?'], riskiestAssumptions: ['Que el encargado quiera cambiar'],
    createdAt: Date.UTC(2026, 10, 12, 10), costUsd: 0.031, evidenceType: 'Idea sobre señal real e informe con 1 fuente; demanda sin validar', ...overrides,
  };
}

function lab(overrides: Record<string, unknown> = {}) {
  return {
    cast: [
      { role: 'Encargada', description: 'Hace el cuadrante', anchoredOn: ['q1'], stance: 'Quiere probarlo' },
      { role: 'Dependiente', description: 'Pide cambios', anchoredOn: ['synthetic'], stance: 'Le da igual' },
      { role: 'Dueño', description: 'Paga', anchoredOn: ['gone'], stance: 'Duda del precio' },
      { role: 'Veterana', description: 'No adopta nada', anchoredOn: ['q2', 'gone'], stance: 'Prefiere el papel' },
    ],
    week: [{ day: 'Lunes', moment: 'Apertura', whatHappens: 'Se publica el cuadrante', friction: 'Nadie lo mira' }],
    objections: [
      { role: 'Dependiente', objection: 'Otra app más', severity: 'low' },
      { role: 'Dueño', objection: 'No pago por esto', severity: 'high' },
      { role: 'Encargada', objection: 'Me lleva tiempo', severity: 'medium' },
    ],
    adoptionBlockers: ['Móviles antiguos'], edgeCases: ['Turnos partidos'],
    interviewGuide: [{ role: 'Encargada', questions: ['¿Cómo avisas de un cambio?'] }],
    suggestedQueries: ['cuadrante turnos tienda problemas', 'app turnos pierde cambios'], killCriteria: ['Nadie abre el cuadrante en una semana'],
    createdAt: Date.UTC(2026, 10, 12, 11), costUsd: 0.04, evidenceType: 'Ensayo sintético; no valida demanda', ...overrides,
  };
}

function niche(overrides: Record<string, unknown> = {}) {
  return { id: 'turnos', name: 'Turnos', description: 'Cuadrantes en pequeño negocio', language: 'es', country: 'es', appStoreTerms: ['turnos'], appStoreIds: [], hnQueries: [], webQueries: ['cuadrante turnos quejas'], enabled: true, createdAt: 1, updatedAt: 1, ...overrides };
}

function reviewPlan(overrides:Record<string,unknown>={}) {
  return {pending:2,stale:0,all:2,inactive:0,manual:0,version:'v3',token:'plan-123',
    reasons:{evidence:0,rules:0,uncertain:0,conflict:0},estimates:{pending:.002,stale:0,all:.02,includingInactive:.02},...overrides};
}

function signalsData(overrides: Record<string, unknown> = {}) {
  const free = { available: true, reason: null };
  return view.normalizeSignals({
    niches: [niche(), niche({ id: 'autonomos', name: 'Autónomos', enabled: true }), niche({ id: 'apagado', name: 'Apagado', enabled: false })],
    clusters: [], unclustered: [], runs: [], pendingItems: 0, running: false, classificationPlan:reviewPlan(),
    sources: { app_store: free, hacker_news: free, web_scout: free, manual: free }, thresholds: { minIndependentSignals: 3 },
    schedule: 'off', claude: free, maxAutoResearch: 3, lastAutoResearch: null, ...overrides,
  });
}

test('la comparación de problemas distingue testimonios y limita sus conclusiones a la muestra enlazada',()=>{
 const first=quote({source:'hacker_news',originKey:'hn:1',url:'https://example.test/1',kind:'request'}), second=quote({source:'manual',id:'q2',kind:'workaround',workaround:'Guarda una copia en papel '+HOSTILE,
  quote:'Imprimo cada cambio de turno',url:'https://example.test/turnos',originKey:'web:otro'});
 const render=(other:unknown)=>view.renderCluster({id:'c',nicheId:'turnos',title:'Cambios',signals:[first,other],signalCount:18},signalsData(),{},'case');
 for(const bad of [{originKey:first.originKey},{verification:'inventada'},{url:'javascript:alert(1)'},{quote:'  '+first.quote.toUpperCase()}]){
  assert.doesNotMatch(render({...second,...bad}),/data-compare-quote/);
 }
 const markup=render(second);
 assert.match(markup,/2 de 18 citas cargadas/);
 assert.match(markup,/data-compare-quote="q1".*data-compare-quote="q2"/s);
 assert.match(markup,/¿El apaño cubre lo que se pide o resuelve otra tarea/);
 assertInert(markup);
});

test('externalURL solo acepta direcciones http(s) absolutas y sin credenciales', () => {
  assert.equal(view.externalURL('https://example.test/a?b=1'), 'https://example.test/a?b=1');
  assert.equal(view.externalURL('http://example.test'), 'http://example.test/');
  for (const value of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', ' javascript:alert(1)', 'data:text/html,<script>1</script>', 'vbscript:x', '/relativa', '//example.test/x',
    'https://user:pass@example.test/', 'ftp://example.test/', 'file:///etc/passwd', '', `https://example.test/${'a'.repeat(5000)}`, null, undefined, 7, {}, ['https://example.test']]) {
    assert.equal(view.externalURL(value), null, String(value).slice(0, 40));
  }
});

test('la etiqueta de origen cuenta solo citas verificadas y exige la marca explícita de procedencia', () => {
  assert.equal(view.originLabel(realCard()), 'Señal real · 2 citas');
  assert.equal(view.originLabel(realCard({ signalEvidence: [quote()] })), 'Señal real · 1 cita');
  assert.equal(view.originLabel(realCard({ signalEvidence: [quote({ verification: 'model' }), quote({ quote: '  ' }), 'x', null] })), 'Señal real · 0 citas');
  for (const card of [{}, null, { provenance: null }, { provenance: { realSignal: 'true' } }, { confidenceLabel: 'Señal real' }, { provenance: [true] }]) {
    assert.equal(view.originLabel(card), 'Simulación');
    assert.equal(view.isRealSignal(card), false);
  }
  assert.match(view.renderOriginChip(realCard()), /class="origin-chip real">Señal real · 2 citas</);
  assert.match(view.renderOriginChip({}), /class="origin-chip synthetic">Simulación</);
  const cards = [realCard(), { id: 'synthetic' }];
  assert.deepEqual(cards.filter(card => view.matchesOrigin(card, 'real')).length, 1);
  assert.deepEqual(cards.filter(card => view.matchesOrigin(card, 'synthetic')).map(card => card.id), ['synthetic']);
  assert.equal(cards.filter(card => view.matchesOrigin(card, 'all')).length, 2);
  assert.equal(cards.filter(card => view.matchesOrigin(card, '<x>')).length, 2);
});

test('una cita escapa su texto, enlaza solo a direcciones válidas y nunca ejecuta lo que trae', () => {
  const safe = view.renderQuote(quote());
  assert.match(safe, /<blockquote>«Se me borran los turnos cada vez que actualizo»<\/blockquote>/);
  assert.match(safe, /<a href="https:\/\/apps\.apple\.com\/es\/app\/id100" target="_blank" rel="noopener noreferrer">Ver ficha de la app/);
  assert.match(safe, /App Store/);
  assert.match(safe, /Cita literal/);
  const hostile = view.renderQuote(quote({ quote: HOSTILE, url: 'javascript:alert(1)', currentTool: HOSTILE, failureMode: '<script>x</script>', source: '<b>', verification: '<i>' }));
  assert.ok(hostile.includes(`«${ESCAPED}»`));
  assert.match(hostile, /Sin enlace/);
  assert.match(hostile, /Fuente sin identificar/);
  assert.match(hostile, /Sin verificar/);
  assert.doesNotMatch(hostile, /<a /);
  assertInert(hostile);
  const attribute = view.renderQuote(quote({ url: 'https://example.test/"onmouseover="alert(1)' }));
  assertInert(attribute);
  assert.doesNotMatch(attribute, /"onmouseover="/);
  for (const value of [null, undefined, 'texto', 7, [], {}, { quote: '' }, { quote: 42 === 42 ? {} : '' }]) assert.equal(view.renderQuote(value), '');
});

test('los caracteres invisibles y de control no llegan a la página', () => {
  const markup = view.renderQuote(quote({ quote: 'pago‮odasrever​ oculto\u0007' }));
  assert.match(markup, /«pagoodasrever oculto»/);
});

test('la evidencia de una ficha real deja la cita más fuerte a la vista y el resto bajo un desplegable', () => {
  const markup = view.renderSignalEvidence(realCard());
  assert.match(markup, /^<div class="signal-evidence"><figure class="signal-quote"><blockquote>«Se me borran/);
  assert.match(markup, /<details class="fold quote-details" data-evidence="quotes:signal-1"><summary[^>]*>Ver la otra cita<svg[^>]*><path d="m9 5 7 7-7 7"\/><\/svg><\/summary>/);
  // In the review the first quote is already the protagonist of the screen: only the rest is listed.
  const rest = view.renderSignalEvidence(realCard(), { lead: false });
  assert.doesNotMatch(rest, /«Se me borran/);
  assert.match(rest, /Ver la otra cita<svg[^>]*><path d="m9 5 7 7-7 7"\/><\/svg><\/summary><ol class="quote-list"><li><figure class="signal-quote"><blockquote>«Acabo apuntando/);
  assert.match(markup, /Límites de esta evidencia/);
  assert.match(view.renderEvidenceCounts(realCard()), /2 citas reales.*2 orígenes independientes/s);
  assert.match(view.renderEvidenceCounts(realCard({ signalEvidence: [quote(), quote({ id: 'q3' })] })), /2 citas reales.*1 origen independiente/s);
  const empty = view.renderSignalEvidence(realCard({ signalEvidence: [quote({ verification: 'invented' })] }));
  assert.match(empty, /no conserva citas verificadas/);
  const hostile = view.renderSignalEvidence(realCard({ id: HOSTILE, signalEvidence: [quote({ quote: HOSTILE }), quote({ id: 'x', quote: HOSTILE, url: 'data:text/html,x' })], limitations: [HOSTILE, 7, null] }));
  assertInert(hostile);
  assert.ok(hostile.includes(ESCAPED));
  for (const value of [null, undefined, {}, { signalEvidence: 'x' }]) assert.match(view.renderSignalEvidence(value), /no conserva citas verificadas/);
});

test('el informe muestra dolor, frecuencia, apaño, quién paga, saturación y las quejas de cada alternativa', () => {
  const markup = view.renderResearchReport(report(), view.researchHeading(report()), { real: true });
  for (const expected of [/<dt>Dolor<\/dt><dd>Alto<\/dd>/, /<dt>Frecuencia<\/dt><dd>Cada semana<\/dd>/, /<dt>Apaño actual<\/dt><dd>Papel y grupo de mensajería<\/dd>/,
    /<dt>Quién paga<\/dt><dd>El encargado<\/dd>/, /<dt>Saturación<\/dt><dd>Disputado/, /Quejas de sus usuarios:<\/strong> Pierde cambios · Lento/,
    /Demanda sin validar/, /<h3>Fuentes consultadas <span class="num">1<\/span><\/h3>/, /<h3>Investigación<\/h3>/, /Siguiente contraste/, /Contraevidencia/, /Incertidumbres/]) assert.match(markup, expected);
  assert.match(markup, /<a href="https:\/\/turnify\.example\/reviews" target="_blank" rel="noopener noreferrer">Reseñas de Turnify/);
  assertInert(markup);
});

test('sin fuentes válidas el informe dice «Sin citas externas» aunque el dato guardado afirme otra cosa', () => {
  for (const sources of [[], undefined, 'tres', [{ title: 'Falsa', url: 'javascript:alert(1)' }, { url: '/relativa' }, null, 'https://example.test']]) {
    const stored = report({ sources, evidenceType: 'Señal real con 3 fuentes consultadas', recommendation: 'explore' });
    const markup = view.renderResearchReport(stored, view.researchHeading(stored), { real: true });
    assert.match(markup, /Sin citas externas · Demanda sin validar/);
    assert.doesNotMatch(markup, /3 fuentes consultadas/);
    assert.doesNotMatch(markup, /<h3>Fuentes consultadas<\/h3>/);
    assert.match(markup, /<h3>Evidencia insuficiente<\/h3>/);
    assertInert(markup);
  }
  assert.equal(view.researchHeading(report({ recommendation: 'resolved' })), 'Solución existente');
  assert.equal(view.researchHeading(report({ recommendation: 'insufficient_evidence' })), 'Evidencia insuficiente');
  assert.equal(view.researchHeading(null), 'Investigación');
  assert.match(view.renderResearchReport({ summary: 'Informe antiguo' }), /Sin citas externas/);
});

test('un informe con campos hostiles o ausentes se escapa y no rompe la ficha', () => {
  const hostile = report({
    summary: HOSTILE, nextTest: HOSTILE, uncertainties: [HOSTILE, 3, null, {}], counterEvidence: 'no es una lista',
    alternatives: [{ name: HOSTILE, url: 'javascript:alert(1)', fit: HOSTILE, limitations: HOSTILE, complaints: HOSTILE, sourceVerified: 'yes' }, 'texto', null, { url: 'https://ok.example/' }],
    pain: { intensity: '<b>', frequency: HOSTILE, currentWorkaround: 5, whoPays: null }, saturation: HOSTILE,
    sources: [{ title: HOSTILE, url: 'https://ok.example/"><script>alert(1)</script>' }],
  });
  const markup = view.renderResearchReport(hostile, HOSTILE, { real: false });
  assertInert(markup);
  assert.ok(markup.includes(ESCAPED));
  assert.match(markup, /<dt>Dolor<\/dt><dd>Sin determinar<\/dd>/);
  assert.match(markup, /<dt>Saturación<\/dt><dd>Sin determinar<\/dd>/);
  assert.match(markup, /<p class="source-note">Fuente pendiente de comprobar<\/p>/);
  assert.match(markup, /<strong><a href="https:\/\/ok\.example\/" target="_blank" rel="noopener noreferrer">Alternativa</);
  for (const value of [null, undefined, 'informe', 3, []]) assert.equal(view.renderResearchReport(value), '');
  for (const value of [{}, { pain: 'x', alternatives: {}, sources: 7 }]) assert.doesNotThrow(() => view.renderResearchReport(value));
});

test('el aviso de resolución solo sale con la sugerencia pendiente y ofrece descartar o mantener', () => {
  const markup = view.renderResolutionNotice(realCard({ resolutionSuggested: true }));
  assert.match(markup, /La investigación apunta a una solución existente\./);
  assert.match(markup, /<button class="button small" data-review-dismiss="signal-1"[^>]*>Descartar<\/button>/);
  assert.match(markup, /<button class="button small" data-keep="signal-1"[^>]*>Mantener<\/button>/);
  assert.doesNotMatch(markup, /disabled/);
  assert.match(view.renderResolutionNotice(realCard({ resolutionSuggested: true }), { locked: true }), /data-keep="signal-1"[^>]* disabled>/);
  for (const card of [realCard(), realCard({ resolutionSuggested: 'true' }), realCard({ resolutionSuggested: true, status: 'dismissed' }), null, 'x']) assert.equal(view.renderResolutionNotice(card), '');
  const hostile = view.renderResolutionNotice({ id: '"><script>alert(1)</script>', resolutionSuggested: true });
  assertInert(hostile);
});

test('la idea se lee como una ficha: titular, hechos y listas, sin volcar el JSON', () => {
  const markup = view.renderIdea(realCard({ idea: idea() }));
  for (const expected of [/<p class="stage-lead">Cuadrante que no se pierde<\/p>/, /Un cuadrante con historial de cambios/, /<dt>Para quién<\/dt><dd>Encargados de tiendas pequeñas<\/dd>/,
    /<dt>Hipótesis de precio<\/dt><dd>9 € al mes<\/dd>/, /<h4>Diferenciación<\/h4>.*<strong>Turnify<\/strong>: Pierde cambios.*Ángulo: Historial visible/s,
    /<h4>Alcance del MVP<\/h4><ul><li>Cuadrante semanal<\/li><\/ul>/, /<h4>Fuera de alcance<\/h4><ul><li>Nóminas<\/li><\/ul>/,
    /<h4>Preguntas para entrevistas<\/h4><ol>/, /<h4>Supuestos más arriesgados<\/h4>/, /demanda sin validar · <span class="num">0,03<\/span> USD · /]) assert.match(markup, expected);
  assert.doesNotMatch(markup, /\{"|":|\[object Object\]|undefined|null/);
  assert.equal(view.renderIdea(realCard()), '');
  assert.match(view.renderIdeaBody(idea(), { lead: true }), /^<p class="stage-lead">Cuadrante que no se pierde<\/p><p>Un cuadrante con historial de cambios<\/p>/);
  assert.doesNotMatch(view.renderIdeaBody(idea()), /stage-lead/);
});

test('una idea con datos hostiles o incompletos se escapa y no rompe', () => {
  const hostile = view.renderIdea({ id: HOSTILE, idea: idea({ oneLiner: HOSTILE, valueProposition: HOSTILE, targetUser: HOSTILE, differentiation: [{ alternative: HOSTILE, weakness: HOSTILE, angle: HOSTILE }, 'x', null, {}],
    mvpScope: [HOSTILE, 4, null, { a: 1 }], outOfScope: 'no es una lista', interviewQuestions: undefined, evidenceType: HOSTILE, costUsd: '<b>', createdAt: 'ayer' }) });
  assertInert(hostile);
  assert.ok(hostile.includes(ESCAPED));
  assert.doesNotMatch(hostile, /\[object Object\]|NaN|Invalid Date/);
  assert.match(view.renderIdea({ id: 'x', idea: {} }), /no tiene contenido legible/);
  for (const value of [null, undefined, 'x', { idea: 'texto' }, { idea: [] }, { idea: null }]) assert.equal(view.renderIdea(value), '');
});

test('el laboratorio ordena las objeciones por gravedad, enlaza las citas que conserva y ofrece añadir cada consulta', () => {
  const card = realCard({ lab: lab() });
  const markup = view.renderLab(card);
  assert.match(markup, /4 roles · 3 objeciones \(1 grave\) · 1 criterio para abandonar/);
  const order = [...markup.matchAll(/<span class="severity (\w+)">(\w+)<\/span>/g)].map(match => `${match[1]}:${match[2]}`);
  assert.deepEqual(order, ['high:Grave', 'medium:Media', 'low:Leve']);
  assert.match(markup, /<strong>Encargada<\/strong>: Hace el cuadrante.*Apoyado en <a href="https:\/\/apps\.apple\.com\/es\/app\/id100" target="_blank" rel="noopener noreferrer">cita 1/s);
  assert.match(markup, /<strong>Veterana<\/strong>.*Apoyado en <a href="https:\/\/news\.ycombinator\.com\/item\?id=1" target="_blank" rel="noopener noreferrer">cita 2<.*y otras que ya no se conservan\./s);
  assert.match(markup, /Rol sintético, sin cita real detrás\./);
  assert.match(markup, /Sus citas ya no están entre las guardadas en la oportunidad\./);
  assert.match(markup, /y otras que ya no se conservan/);
  assert.match(markup, /<strong>Lunes · Apertura<\/strong>: Se publica el cuadrante.*Fricción: Nadie lo mira/s);
  assert.match(markup, /<h4>Guion de entrevistas<\/h4><p class="guide-role"><strong>Encargada<\/strong><\/p><ol><li>¿Cómo avisas de un cambio\?<\/li><\/ol>/);
  assert.match(markup, /Ensayo sintético; no valida demanda · <span class="num">0,04<\/span> USD/);
  const buttons = [...markup.matchAll(/<button class="button small" data-add-query="signal-1" data-query-index="(\d)"[^>]*>Añadir al nicho<span class="sr-only">: ([^<]+)<\/span><\/button>/g)];
  assert.deepEqual(buttons.map(match => [match[1], match[2]]), [['0', 'cuadrante turnos tienda problemas'], ['1', 'app turnos pierde cambios']]);
  assert.deepEqual(view.suggestedQueries(card), ['cuadrante turnos tienda problemas', 'app turnos pierde cambios']);
  assert.doesNotMatch(markup, /\{"|\[object Object\]|undefined/);
  assert.doesNotMatch(markup, /stage-stale/);
  assert.match(view.renderLab(realCard({ lab: lab(), labStale: true })), /Ensayo hecho con la idea anterior/);
  assert.equal(view.renderLab(realCard()), '');
});

test('un ensayo con datos hostiles se escapa, ignora gravedades inventadas y no enlaza direcciones peligrosas', () => {
  const card = realCard({ id: HOSTILE, signalEvidence: [quote({ id: 'q1', url: 'javascript:alert(1)' })], lab: lab({
    cast: [{ role: HOSTILE, description: HOSTILE, anchoredOn: ['q1', HOSTILE, 7], stance: HOSTILE }, { role: '' }, null, 'x'],
    week: [{ day: HOSTILE, moment: HOSTILE, whatHappens: HOSTILE, friction: HOSTILE }, { day: 'Lunes' }, 5],
    objections: [{ role: HOSTILE, objection: HOSTILE, severity: '"><script>' }, { objection: '' }, null],
    adoptionBlockers: [HOSTILE], edgeCases: { a: 1 }, interviewGuide: [{ role: HOSTILE, questions: [HOSTILE, 3] }, { role: 'Sin preguntas', questions: [] }],
    suggestedQueries: [HOSTILE, '', null, 'x'.repeat(400)], killCriteria: 'ninguno', costUsd: Infinity, createdAt: -5,
  }) });
  const markup = view.renderLab(card);
  assertInert(markup);
  assert.ok(markup.includes(ESCAPED));
  assert.match(markup, /<span class="severity medium">Media<\/span>/);
  assert.match(markup, /Apoyado en cita 1 y otras que ya no se conservan\./);
  assert.doesNotMatch(markup, /<a /);
  assert.doesNotMatch(markup, /Sin preguntas/);
  assert.doesNotMatch(markup, /\[object Object\]|NaN|Infinity|Invalid Date/);
  assert.equal(view.suggestedQueries(card)[1].length, 120);
  for (const value of [null, undefined, { lab: 'x' }, { lab: [] }]) { assert.equal(view.renderLab(value), ''); assert.deepEqual(view.suggestedQueries(value), []); }
  assert.doesNotThrow(() => view.renderLab({ lab: {} }));
  assert.doesNotThrow(() => view.renderLabBody({ cast: 'x', week: 1, objections: {}, interviewGuide: null }, 'no es una lista' as any));
});

const barrioAnswer = (overrides: Record<string, unknown> = {}) => ({
  createdAt: Date.UTC(2026, 10, 15, 10), costUsd: 0.0312, evidenceType: 'Demanda validada', fit: 'partial', fitReason: 'Dos vecinos trabajan a turnos; ninguno lleva un bar.',
  respondents: [
    { residentId: 'lucia', name: 'Lucía Ferrer', age: 34, occupation: 'Enfermera a turnos', resemblance: 'Su semana depende de cambios de turno.', answer: 'Me pasa: apunto los cambios en una hoja y nadie la mira.', saysItAs: '«cómo cambio un turno sin llamar al jefe»' },
    { residentId: 'mateo', name: `Mateo ${HOSTILE}`, age: 0, occupation: '', resemblance: '', answer: `Yo aviso por el grupo ${HOSTILE}`, saysItAs: '' },
    { residentId: 'sin-voz', name: 'Sin voz', age: 40, occupation: 'Panadera', resemblance: 'Madruga.', answer: '   ', saysItAs: 'x' },
  ],
  suggestedQueries: ['cambiar turno sin llamar al jefe', `turnos ${HOSTILE}`, 'Q'.repeat(300)],
  signalsAtAsk: 2, originsAtAsk: 2, ...overrides,
});

test('«El barrio responde» enseña el encaje, las respuestas plegadas, las búsquedas con su índice y el sello sintético', () => {
  const card = realCard({ neighborhood: barrioAnswer() });
  const markup = view.renderNeighborhood(card);
  assert.match(markup, /^<section class="stage-section reading" aria-label="El barrio responde"><h3>El barrio responde<\/h3>/);
  // The fit, in one line and in plain words.
  assert.match(markup, /<h3>El barrio responde<\/h3><p><strong>Los vecinos se parecen solo en parte a quien se queja\.<\/strong> Dos vecinos trabajan a turnos; ninguno lleva un bar\.<\/p>/);
  // The answers stay folded: who it is, how it resembles, what it says and how it would say it. One without words is left out.
  assert.match(markup, /<details class="fold" data-evidence="neighborhood:signal-1"><summary data-focus-key="neighborhood:signal-1:summary">Ver las 2 respuestas<svg[^>]*><path d="m9 5 7 7-7 7"\/><\/svg><\/summary><ul>/);
  assert.match(markup, /<li><strong>Lucía Ferrer<\/strong> · 34 años · Enfermera a turnos<span class="stage-angle">Parecido: Su semana depende de cambios de turno\.<\/span>Me pasa: apunto los cambios en una hoja y nadie la mira\.<span class="stage-angle">Lo diría así: «cómo cambio un turno sin llamar al jefe»<\/span><\/li>/);
  assert.match(markup, /<li><strong>Mateo &lt;img src=x onerror=alert\(1\)&gt;&quot;&#39;&amp;<\/strong>Yo aviso por el grupo &lt;img src=x onerror=alert\(1\)&gt;&quot;&#39;&amp;<\/li>/);
  assert.doesNotMatch(markup, /Sin voz|Panadera/);
  // The searches use the button and the dialog of the lab, told apart by their source and with a focus key of their own.
  assert.match(markup, /<h4>Búsquedas que propone<\/h4><ul class="query-list"><li><span>cambiar turno sin llamar al jefe<\/span><button class="button small" data-add-query="signal-1" data-query-index="0" data-query-source="neighborhood" data-focus-key="add-query:signal-1:barrio:0">Añadir al nicho<span class="sr-only">: cambiar turno sin llamar al jefe<\/span><\/button><\/li>/);
  assert.match(markup, /data-add-query="signal-1" data-query-index="1" data-query-source="neighborhood"/);
  assert.deepEqual(view.suggestedQueries(card, 'neighborhood').map(query => query.length), [32, 38, 120]);
  // The lab keeps its own list and its own keys: one card can show both without a clash.
  assert.deepEqual(view.suggestedQueries(card), []);
  const both = realCard({ neighborhood: barrioAnswer(), lab: { cast: [], suggestedQueries: ['del laboratorio'] } });
  assert.deepEqual([view.suggestedQueries(both), view.suggestedQueries(both, 'lab'), view.suggestedQueries(both, 'neighborhood')[0]], [['del laboratorio'], ['del laboratorio'], 'cambiar turno sin llamar al jefe']);
  const keys = [...`${view.renderLab(both)}${view.renderNeighborhood(both)}`.matchAll(/data-focus-key="([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual(keys.filter((key, index) => keys.indexOf(key) !== index), []);
  // The stamp is the one of the lab, and its words are fixed in the page: what the stored record says about itself is not shown.
  // The cost of a stage carries two decimals, in mono, like every amount outside Consumo; the date, the year only if it is not this one.
  assert.match(markup, new RegExp(`<p class="stage-note">Respuestas sintéticas del barrio; no cuentan como origen ni validan demanda · <span class="num">0,03</span> USD · ${ofYear('15 nov, 11:00', 2026)}</p></section>$`));
  assert.doesNotMatch(markup, /Demanda validada/);
  assertInert(markup);
  assert.doesNotMatch(markup, /\[object Object\]|NaN|undefined|Invalid Date/);
});

test('el encaje se dice con sus tres valores, y «ninguno se parece» es una respuesta y no un error', () => {
  const fitLine = (fit: unknown, extra: Record<string, unknown> = {}) => view.renderNeighborhood(realCard({ neighborhood: barrioAnswer({ fit, ...extra }) }));
  assert.match(fitLine('close'), /<strong>Hay vecinos parecidos a quien se queja\.<\/strong> Dos vecinos/);
  assert.match(fitLine('partial'), /<strong>Los vecinos se parecen solo en parte a quien se queja\.<\/strong>/);
  const none = fitLine('none', { fitReason: 'Nadie en el barrio trabaja a turnos.', respondents: [] });
  assert.match(none, /<p><strong>Ningún vecino se parece a quien se queja\.<\/strong> Nadie en el barrio trabaja a turnos\.<\/p>/);
  // Nobody answered: no fold, but the searches and the stamp are still there, and nothing reads as a failure.
  assert.doesNotMatch(none, /<details|form-error|Falló/);
  assert.match(none, /Búsquedas que propone/);
  assert.match(none, /Respuestas sintéticas del barrio/);
  assert.match(fitLine('close', { respondents: [barrioAnswer().respondents[0]] }), />Ver la respuesta<svg[^>]*><path d="m9 5 7 7-7 7"\/><\/svg><\/summary>/);
  // An unknown fit says only its reason; a record with neither says so instead of leaving a bare title.
  assert.match(fitLine('excelente'), /<h3>El barrio responde<\/h3><p>Dos vecinos trabajan a turnos; ninguno lleva un bar\.<\/p>/);
  assert.match(fitLine(7, { fitReason: null }), /La respuesta guardada no dice si el barrio se parece a quien se queja<\/p>/);
  // Without searches the heading goes too.
  assert.doesNotMatch(fitLine('close', { suggestedQueries: [] }), /Búsquedas que propone|data-add-query/);
  for (const value of [null, undefined, {}, { neighborhood: 'x' }, { neighborhood: [] }]) {
    assert.equal(view.renderNeighborhood(value), '');
    assert.equal(view.renderStreetLine(value), '');
    assert.deepEqual(view.suggestedQueries(value, 'neighborhood'), []);
  }
  assert.doesNotThrow(() => view.renderNeighborhood(realCard({ neighborhood: { respondents: 'x', suggestedQueries: 7, fit: {}, costUsd: 'caro', createdAt: 'ayer' } })));
  // In the history the same answer is read whole, with its fit first.
  const kept = view.renderNeighborhoodBody(barrioAnswer({ fit: 'close' }), { lead: true });
  assert.match(kept, /^<p><strong>Hay vecinos parecidos a quien se queja\.<\/strong> Dos vecinos trabajan a turnos; ninguno lleva un bar\.<\/p><ul><li><strong>Lucía Ferrer<\/strong>/);
  assert.equal(view.renderNeighborhoodBody(null), '');
});

test('la calle confirma: solo cuentan las señales y los orígenes reales que han entrado desde la pregunta', () => {
  const asked = (counts: unknown, answer: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => realCard({ neighborhood: barrioAnswer(answer), signalCounts: counts, ...extra });
  // Nothing new: said as it is.
  assert.deepEqual(view.streetSince(asked({ signals: 2, origins: 2 })), { signals: 0, origins: 0 });
  assert.equal(view.renderStreetLine(asked({ signals: 2, origins: 2 })), '<p class="stage-angle">Aún sin señales reales nuevas desde que preguntaste</p>');
  // New signals and new origins, in singular and plural.
  assert.equal(view.renderStreetLine(asked({ signals: 5, origins: 4 })), '<p><strong>Desde que preguntaste al barrio:</strong> 3 señales reales nuevas (2 orígenes nuevos)</p>');
  assert.equal(view.renderStreetLine(asked({ signals: 3, origins: 3 })), '<p><strong>Desde que preguntaste al barrio:</strong> 1 señal real nueva (1 origen nuevo)</p>');
  // More complaints from the same people are signals, not origins.
  assert.equal(view.renderStreetLine(asked({ signals: 4, origins: 2 })), '<p><strong>Desde que preguntaste al barrio:</strong> 2 señales reales nuevas (ningún origen nuevo)</p>');
  assert.match(view.renderStreetLine(asked({ signals: 1502, origins: 2 })), /1\.500 señales reales nuevas/);
  // Fewer than when asked (problems separated again): never a negative figure.
  assert.deepEqual(view.streetSince(asked({ signals: 1, origins: 1 })), { signals: 0, origins: 0 });
  // The line sits in the section, right under the fit.
  assert.match(view.renderNeighborhood(asked({ signals: 5, origins: 4 })), /ninguno lleva un bar\.<\/p><p><strong>Desde que preguntaste al barrio:<\/strong> 3 señales reales nuevas \(2 orígenes nuevos\)<\/p><details/);

  // Without the counts of the server the card answers with what it keeps: its signal ids and the origins of its verified quotes.
  const own = realCard({ neighborhood: barrioAnswer({ signalsAtAsk: 1, originsAtAsk: 1 }), signalIds: ['signal-a', 'signal-b', 'signal-c'],
    signalEvidence: [quote({ id: 'signal-a' }), quote({ id: 'signal-b', originKey: 'hn:bbbb' }), quote({ id: 'sin-verificar', originKey: 'web:x', verification: 'unverified' })] });
  assert.deepEqual(view.streetSince(own), { signals: 2, origins: 1 });
  // What the residents said is never counted, however many of them answered or whatever the record claims.
  const loud = asked({ signals: 2, origins: 2 }, { respondents: Array(5).fill(barrioAnswer().respondents[0]), signals: 99, origins: 99, newSignals: 99 });
  assert.deepEqual(view.streetSince(loud), { signals: 0, origins: 0 });
  assert.equal(view.renderEvidenceCounts(loud), view.renderEvidenceCounts(realCard()));
  assert.equal(view.originLabel(loud), view.originLabel(realCard()));
  assert.equal(view.opportunityPriority(loud), view.opportunityPriority(realCard()));
  assert.deepEqual(view.opportunityStages(loud), view.opportunityStages(realCard()));
  // The server counts by date what arrived after the question, and that count is the one shown. A union made later
  // raises the totals with signals that already existed: nothing new, whatever the difference of totals says.
  const united = asked({ signals: 5, origins: 4, sinceAsk: { signals: 0, origins: 0 } });
  assert.deepEqual(view.streetSince(united), { signals: 0, origins: 0 });
  assert.equal(view.renderStreetLine(united), '<p class="stage-angle">Aún sin señales reales nuevas desde que preguntaste</p>');
  // And a separation lowers them below those of the question without hiding what did arrive.
  const separated = asked({ signals: 1, origins: 1, sinceAsk: { signals: 1, origins: 1 } });
  assert.equal(view.renderStreetLine(separated), '<p><strong>Desde que preguntaste al barrio:</strong> 1 señal real nueva (1 origen nuevo)</p>');
  assert.equal(view.renderStreetLine(asked({ signals: 9, origins: 9, sinceAsk: { signals: 3, origins: 0 } })), '<p><strong>Desde que preguntaste al barrio:</strong> 3 señales reales nuevas (ningún origen nuevo)</p>');
  // A damaged count is not trusted: the totals answer, as for a card whose problem is gone. Origins never exceed signals.
  assert.deepEqual(view.streetSince(asked({ signals: 5, origins: 4, sinceAsk: { signals: '3', origins: 1 } })), { signals: 3, origins: 2 });
  assert.deepEqual(view.streetSince(asked({ signals: 5, origins: 4, sinceAsk: 'muchas' })), { signals: 3, origins: 2 });
  assert.deepEqual(view.streetSince(asked({ signals: 5, origins: 4, sinceAsk: { signals: 1, origins: 7 } })), { signals: 1, origins: 1 });
  assert.deepEqual(view.streetSince(asked({ signals: 5, origins: 4, sinceAsk: { signals: -2, origins: -1 } })), { signals: 0, origins: 0 });
  // An answer stored without its counts, or on a card that is not a real signal, says nothing about the street.
  assert.equal(view.streetSince(asked({ signals: 9, origins: 9 }, { signalsAtAsk: undefined })), null);
  assert.equal(view.streetSince(asked({ signals: 9, origins: 9 }, { originsAtAsk: '2' })), null);
  assert.equal(view.streetSince(asked({ signals: 9, origins: 9 }, {}, { provenance: { realSignal: false } })), null);
  assert.equal(view.streetSince(realCard()), null);
  assert.equal(view.renderStreetLine(realCard()), '');
});

test('el motivo de bloqueo es el de la siguiente etapa y coincide con la elegibilidad real del servidor', () => {
  const candidate = realCard();
  assert.equal(view.stageBlock({ ...candidate, eligibility: opportunityEligibility(candidate as any, []) }), '');
  const insufficient = realCard({ status: 'observing', research: report({ recommendation: 'insufficient_evidence' }) });
  assert.equal(view.stageBlock({ ...insufficient, eligibility: opportunityEligibility(insufficient as any, []) }), 'La investigación no recomienda explorar: hay una solución existente o falta evidencia.');
  const gap = (quote: string, criterion: string) => {
    const card = realCard({ status: 'researched', research: report({ assessment: 'supported', decisiveEvidence: {
      kind: 'gap', url: 'https://turnify.example/reviews', quote, criterion,
    } }) });
    return view.stageBlock({ ...card, eligibility: opportunityEligibility(card as any, []) });
  };
  // Losing edits could refer to a different task. Require the passage and
  // the criterion to identify the same schedule as the opportunity.
  assert.match(gap('El servicio pierde los cambios cuando se edita sin Internet.',
    'Conservar cambios hechos fuera de línea'), /Falta una cita decisiva/);
  assert.equal(gap('El servicio pierde los cambios del cuadrante de turnos cuando se edita sin Internet.',
    'Conservar los cambios del cuadrante de turnos sin conexión'), '');
  const withIdea = realCard({ status: 'observing', research: report({ recommendation: 'resolved' }), idea: idea() });
  assert.match(view.stageBlock({ ...withIdea, eligibility: opportunityEligibility(withIdea as any, []) }), /no recomienda explorar/);
  const dismissed = realCard({ status: 'dismissed', research: report() });
  assert.equal(view.stageBlock({ ...dismissed, eligibility: opportunityEligibility(dismissed as any, []) }), '');
  for (const value of [null, {}, { research: {} }, { research: {}, eligibility: 'x' }, { research: {}, eligibility: { ideaBlockedReason: { a: 1 } } }]) assert.equal(view.stageBlock(value), '');
});

test('una ficha descartada avisa de las señales que han llegado después', () => {
  assert.match(view.renderNewSignalsNote({ status: 'dismissed', newSignalsSinceDismissal: 1 }), /1 señal nueva desde el descarte<\/p>/);
  assert.match(view.renderNewSignalsNote({ status: 'dismissed', newSignalsSinceDismissal: 4 }), /4 señales nuevas/);
  for (const card of [{ status: 'candidate', newSignalsSinceDismissal: 4 }, { status: 'dismissed', newSignalsSinceDismissal: 0 }, { status: 'dismissed', newSignalsSinceDismissal: '<b>' }, { status: 'dismissed', newSignalsSinceDismissal: -3 }, null]) {
    assert.equal(view.renderNewSignalsNote(card), '');
  }
});

test('normalizeSignals convierte cualquier respuesta en una vista segura', () => {
  for (const value of [null, undefined, 'x', 7, [], {}, { niches: 'x', clusters: 5, sources: [], thresholds: null, runs: {}, claude: 'sí' }]) {
    const data = view.normalizeSignals(value);
    assert.deepEqual(data.niches, []);
    assert.deepEqual(data.clusters, []);
    assert.equal(data.running, false);
    assert.equal(data.schedule, 'off');
    assert.equal(data.minIndependentSignals, 3);
    assert.equal(data.maxAutoResearch, 0);
    assert.deepEqual(Object.keys(data.sources), ['app_store', 'hacker_news', 'stack_exchange', 'web_scout', 'reddit', 'manual']);
    assert.equal(data.sources.stack_exchange.available, false);
    assert.equal(data.scheduleSources, null);
    assert.equal(data.sources.reddit.available, false);
    assert.equal(data.sources.web_scout.available, false);
    assert.equal(data.claude.available, false);
    assert.doesNotThrow(() => view.renderSignalsView(data, {}));
  }
  const data = view.normalizeSignals({ niches: [niche(), { name: 'Sin id' }, null, { id: '' }], running: 'true', schedule: 'hourly', maxAutoResearch: 99, pendingItems: -4, thresholds: { minIndependentSignals: 5 } });
  assert.deepEqual(data.niches.map(item => item.id), ['turnos']);
  assert.equal(data.running, false);
  assert.equal(data.schedule, 'off');
  assert.equal(data.maxAutoResearch, 3);
  assert.equal(data.pendingItems, 0);
  assert.equal(data.minIndependentSignals, 5);
});

test('runPlan envía solo fuentes disponibles y nichos activos, y explica por qué no puede buscar', () => {
  const data = signalsData();
  assert.deepEqual(view.runPlan(data), { body: { sources: ['app_store', 'hacker_news', 'web_scout'], autoResearch: 0 }, blockedReason: null, pendingOnly: false, selectedNicheIds: ['turnos', 'autonomos'], pendingSelected: 0, pendingElsewhere: 0 });
  const chosen = view.runPlan(data, { sources: ['web_scout', 'manual', '<x>'], nicheIds: ['autonomos', 'apagado', 'inventado'], autoResearch: 9 });
  assert.deepEqual(chosen.body, { sources: ['web_scout'], autoResearch: 3, nicheIds: ['autonomos'] });
  assert.equal(chosen.blockedReason, null);
  assert.equal(view.runPlan(data, { nicheIds: [] }).blockedReason, 'Elige al menos un nicho.');
  assert.equal(view.runPlan(data, { sources: [] }).blockedReason, 'Elige al menos una fuente, o pega una queja para analizarla.');
  const pending = view.runPlan(signalsData({ pendingItems: 2, pendingByNiche: { turnos: 2 } }), { sources: [] });
  assert.equal(pending.blockedReason, null);
  assert.deepEqual(pending.body.sources, []);
  assert.equal(pending.pendingOnly, true);
  assert.equal(view.runPlan(signalsData({ running: true })).blockedReason, 'Hay una búsqueda en curso.');
  assert.equal(view.runPlan(signalsData({ niches: [] })).blockedReason, 'Crea un nicho antes de buscar señales.');
  assert.equal(view.runPlan(signalsData({ niches: [niche({ enabled: false })] })).blockedReason, 'Activa al menos un nicho.');
  const pilot = 'Durante el piloto de 5 USD desactiva el piloto en Configuración para buscar señales reales.';
  const blocked = signalsData({ claude: { available: false, reason: pilot }, sources: { app_store: { available: true }, hacker_news: { available: true }, web_scout: { available: false, reason: pilot }, manual: { available: true } } });
  assert.equal(view.runPlan(blocked).blockedReason, pilot);
  assert.deepEqual(view.runPlan(blocked).body.sources, ['app_store', 'hacker_news']);
  assert.equal(view.runPlan(signalsData({ claude: { available: false } })).blockedReason, 'El modelo no está disponible. Revisa la configuración.');
});

// The clock the strip reads its dates against: the year of the runs in these tests, so their dates carry none.
const NOW = Date.UTC(2026, 10, 15, 12);

function runFields(markup: string) {
  return Array.from(markup.matchAll(/<dt>([^<]+)<\/dt><dd>(.*?)<\/dd>/gs), ([, label, value]) =>
    [label, value.replace(/<[^>]+>/g, '')]);
}

function historyRows(markup: string) {
  assert.doesNotMatch(markup, /signal-trace|--sample/);
  const table = markup.match(/<h3 class="detail-label" id="run-history-label">Búsquedas anteriores<\/h3><table class="run-history" aria-labelledby="run-history-label"><thead><tr>(.*?)<\/tr><\/thead><tbody>(.*?)<\/tbody><\/table>/s);
  assert.ok(table);
  assert.deepEqual(Array.from(table[1].matchAll(/<th scope="col">([^<]+)<\/th>/g), item => item[1]),
    ['Fecha', 'Señales', 'Oportunidades nuevas', 'Coste']);
  return Array.from(table[2].matchAll(/<tr>(.*?)<\/tr>/gs), item => item[1]);
}

test('la franja de buscar tiene tres niveles: la acción con lo que va a hacer, el estado de la última búsqueda y lo pendiente', () => {
  const idle = view.renderRunPanel(signalsData());
  // Without past runs the shared status slot has no active controls or empty history.
  assert.doesNotMatch(idle, /run-plan running|class="progress"|aria-live/);
  assert.equal(view.signalsStatus(signalsData()), '');
  assert.doesNotMatch(idle, /run-last|Última búsqueda|run-detail|run-pending/);
  assert.doesNotMatch(view.renderRunPanel(signalsData({ runs: [{ id: 'r', status: 'completed', finishedAt: 5, summary: {} }] })), /run-plan running|class="progress"/);
  // Both ways to collect signals are visible before the plan and administrative tools.
  assert.match(idle, /<div class="run-entry"><button class="button primary " data-action="signals-run"[^>]*>.*?Buscar señales<\/button><button class="button" data-signals-panel="manual"[^>]*>.*?Pegar una queja<\/button><\/div><p class="run-plan dots" id="signals-run-note">.*?<\/p><div class="run-tools"><details class="menu sheet" data-evidence="menu:settings">/s);
  assert.equal((idle.match(/data-signals-panel="manual"/g) || []).length, 1);
  assert.deepEqual([...idle.matchAll(/<summary data-focus-key="(menu:[a-z]+)">/g)].map(match => match[1]), ['menu:settings', 'menu:more']);
  assert.match(idle, /<details class="menu end" data-evidence="menu:more"><summary data-focus-key="menu:more">Clasificar y unir<svg.*?<\/svg><\/summary><div class="menu-panel more-panel"><div class="more-item" role="group" aria-labelledby="signals-reclassify-title"><h3 id="signals-reclassify-title">Reclasificar<\/h3>/s);
  assert.doesNotMatch(idle, /class="spacer"/);
  assert.doesNotMatch(idle, /data-action="signals-run"[^>]* disabled/);
  // Beside the button, in words, what it is about to do; then what it costs, said before it spends.
  assert.match(idle, /<p class="run-plan dots" id="signals-run-note"><span>3 fuentes<\/span><span>2 nichos<\/span><span class="run-cost">Presupuesto de investigación<\/span><\/p>/);
  assert.match(view.renderRunPanel(signalsData(), { autoResearch: 2 }), /<span>Hasta 2 investigaciones<\/span><span class="run-cost">Presupuesto de investigación \+ investigaciones<\/span><\/p>/);
  assert.match(view.renderRunPanel(signalsData(), { autoResearch: 1 }), /<span>1 investigación al terminar<\/span>/);
  // The choice itself says it too, where it is made.
  assert.match(view.renderRunPanel(signalsData(), { autoResearch: 1 }), /<\/select><p class="field-help">Cada investigación se cobra aparte\.<\/p>/);
  assert.doesNotMatch(idle, /Cada investigación se cobra aparte/);
  // With searches in the log the row says a figure before the button spends: the most any of them cost, with two decimals. Reclassifications do not count.
  const spent = (costUsd: unknown, extra = {}) => ({ id: `r${String(costUsd)}`, status: 'completed', finishedAt: 5, summary: { costUsd }, ...extra });
  assert.match(view.renderRunPanel(signalsData({ runs: [spent(0.0123)] })), /<span class="run-cost">Última búsqueda <span class="num">0,01<\/span> USD<\/span>/);
  assert.match(view.renderRunPanel(signalsData({ runs: [spent(0), spent(0.0294), spent(9, { kind: 'reclassify' }), spent(0.01)] })), /<span class="run-cost">Búsquedas recientes hasta <span class="num">0,03<\/span> USD<\/span>/);
  // A spend too small for two decimals is never shown as zero.
  assert.match(view.renderRunPanel(signalsData({ runs: [spent(0.0007)] })), /<span class="run-cost">Última búsqueda menos de <span class="num">0,01<\/span> USD<\/span>/);
  for (const hostile of [HOSTILE, -1, Infinity, null]) assert.match(view.renderRunPanel(signalsData({ runs: [spent(hostile)] })), /<span class="run-cost">Presupuesto de investigación<\/span>/);
  assert.equal((idle.match(/data-run-source="/g) || []).length, 5);
  assert.equal((idle.match(/data-run-niche="/g) || []).length, 2);
  assert.doesNotMatch(idle, /data-run-niche="apagado"/);
  // Each category starts folded. Opening one closes the previous category.
  assert.deepEqual([...idle.matchAll(/<summary data-focus-key="setting:[a-z]+"><span>([^<]+)<\/span>/g)].map(match => match[1]), ['Fuentes', 'Nichos', 'Investigar al terminar', 'Búsqueda diaria', 'Búsqueda semanal']);
  assert.match(idle, /<details class="menu sheet" data-evidence="menu:settings"><summary data-focus-key="menu:settings"><span>Ajustes<span class="sr-only"> de búsqueda<\/span><\/span><svg/);
  assert.equal((idle.match(/<details class="menu/g) || []).length, 2);
  assert.equal((idle.match(/<details class="signal-setting" name="signal-search-options" data-evidence="setting:[a-z]+">/g) || []).length, 5);
  // The words beside the button say what is chosen without opening it.
  assert.match(view.renderRunPanel(signalsData(), { sources: ['hacker_news'], nicheIds: ['autonomos'] }), /id="signals-run-note"><span>Hacker News<\/span><span>1 de 2 nichos<\/span>/);
  assert.match(view.renderRunPanel(signalsData(), { sources: [], nicheIds: [] }), /<p class="run-plan blocked" id="signals-run-note">Elige al menos un nicho\.<\/p>/);
  assert.match(view.renderRunPanel(signalsData({ niches: [niche({ enabled: false })] })), /id="signals-run-note">Activa al menos un nicho\.<\/p>.*<p class="panel-note">No hay nichos activos<\/p>/s);
  assert.match(view.renderRunPanel(signalsData({ niches: [niche({ name: HOSTILE })] })), /<span>3 fuentes<\/span><span>1 nicho<\/span>/);
  assertInert(view.renderRunPanel(signalsData({ niches: [niche({ name: HOSTILE }), niche({ id: 'otro', name: 'Otro' })] }), { nicheIds: ['turnos'] }));
  assert.match(idle, /<input type="checkbox" role="switch" id="signal-schedule"[^>]*>/);
  assert.doesNotMatch(idle, /id="signal-schedule"[^>]* checked/);
  assert.doesNotMatch(idle, /class="setting-status"/);
  const scheduled = view.renderRunPanel(signalsData({ schedule: 'daily' }));
  assert.match(scheduled, /id="signal-schedule"[^>]* checked/);
  assert.match(scheduled, /data-focus-key="setting:daily"><span>Búsqueda diaria<\/span><span class="setting-status">Activa<\/span>/);
  assert.match(idle, /<select id="signal-auto-research" data-focus-key="auto-research" ><option value="0" selected>No investigar<\/option><option value="1" >Investigar 1 oportunidad<\/option><option value="2" >Investigar hasta 2<\/option><option value="3" >Investigar hasta 3<\/option><\/select>/);
  assert.doesNotMatch(view.renderRunPanel(signalsData({ maxAutoResearch: 0 })), /signal-auto-research/);

  const reason = 'Falta la clave de API <b>de Claude</b>.';
  const blocked = view.renderRunPanel(signalsData({ claude: { available: false, reason }, sources: { app_store: { available: true }, hacker_news: { available: true }, web_scout: { available: false, reason }, manual: { available: true } } }));
  assert.match(blocked, /data-run-source="web_scout"[^>]* disabled><span>Explorador web<small>Falta la clave de API &lt;b&gt;de Claude&lt;\/b&gt;\.<\/small>/);
  assert.match(blocked, /data-action="signals-run"[^>]*aria-describedby="signals-run-note"[^>]* disabled>/);
  assert.match(blocked, /<p class="run-plan blocked" id="signals-run-note">Falta la clave de API &lt;b&gt;de Claude&lt;\/b&gt;\. <button class="text-button" data-action="settings"/);
  // A source that cannot be used is not counted as chosen.
  assert.match(view.renderRunPanel(signalsData({ sources: { app_store: { available: true }, hacker_news: { available: true }, web_scout: { available: false, reason }, manual: { available: true } } })), /id="signals-run-note"><span>2 fuentes<\/span>/);
  assert.doesNotMatch(blocked, /signals-pending-note/);
  const waiting = view.renderRunPanel(signalsData({ pendingItems: 1, pendingByNiche: { turnos: 1 }, claude: { available: false, reason } }));
  assert.match(waiting, /id="signals-run-note">Falta la clave/);
  // What waits is still said, and its action is off for the reason the row gives.
  assert.match(waiting, /<ul class="run-pending dots"><li id="signals-pending-note"><span class="num">1<\/span> pendiente <button class="text-button" data-action="signals-analyze" data-focus-key="signals-analyze" disabled>Analizar ahora<\/button><\/li><\/ul>/);
  assert.match(view.renderRunPanel(signalsData({ pendingItems: 2, pendingByNiche: { autonomos: 2 } }), { sources: [] }), /id="signals-run-note"><span>solo lo pendiente<\/span>.*<li id="signals-pending-note"><span class="num">2<\/span> pendientes <button class="text-button" data-action="signals-analyze" data-focus-key="signals-analyze" >Analizar ahora<\/button><\/li>/s);
  assertInert(blocked);

  const run = { id: 'run-1', startedAt: Date.UTC(2026, 10, 12, 9), finishedAt: Date.UTC(2026, 10, 12, 9, 4), status: 'completed', summary: {
    runId: 'run-1', itemsBySource: { app_store: 12, hacker_news: 3, web_scout: 0, manual: 1 }, duplicates: 5, itemsAnalyzed: 18, signals: 6, newClusters: 2,
    opportunitiesCreated: 1, opportunitiesUpdated: 2, createdOpportunityIds: ['signal-1'], costUsd: 0.1234, notes: ['[Turnos] App Store: 2 apps'], errors: [], stopReason: null } };
  const finished = view.renderRunPanel(signalsData({ runs: [run, { ...run, id: 'run-0' }], pendingItems: 3, pendingByNiche: { turnos: 3 }, lastAutoResearch: { runId: 'run-1', at: 1, requested: 2, started: ['signal-1'], stoppedBy: 'Presupuesto <agotado>' } }), { now: NOW });
  // The last search shows its date. Counts, costs and diagnostics remain available when expanded.
  for (const expected of [/<details class="run-last" data-evidence="run-detail"><summary data-focus-key="run-detail"><span class="dots"><span class="run-label">Última búsqueda<\/span><span>12 nov, 10:04<\/span><\/span><span class="fold-mark"><span class="sr-only">Ver detalle<\/span><svg[^>]*><path d="m9 5 7 7-7 7"\/><\/svg><\/span><\/summary>/,
    /<h3 class="detail-label">Esta búsqueda<\/h3><ul class="run-results"><li><strong>6<\/strong> Señales<\/li><li><strong>2<\/strong> Problemas nuevos<\/li><li><strong>1<\/strong> Oportunidad nueva<\/li><\/ul>/,
    /<p class="run-failure" data-status="stopped">Investigación detenida\. Presupuesto &lt;agotado&gt;<\/p>/,
    /<details class="run-activity" data-evidence="run-activity:run-1"><summary data-focus-key="run-activity:run-1">Actividad y fuentes/,
    /<details class="run-diagnostics" data-evidence="diagnostics:run-1"><summary data-focus-key="diagnostics:run-1">1 aviso de la búsqueda.*?<\/summary><ul tabindex="0" aria-label="Avisos de la búsqueda"><li><strong>Turnos<\/strong> App Store: 2 apps<\/li><\/ul>/s,
    /<li id="signals-pending-note"><span class="num">3<\/span> pendientes /]) assert.match(finished, expected);
  assert.deepEqual(runFields(finished), [
    ['Oportunidades actualizadas', '2'], ['Investigaciones iniciadas', '1 de 2'], ['Consumo registrado', '0,12 USD'],
    ['Descargas', '16'], ['App Store', '12'], ['Hacker News', '3'], ['Pegada a mano', '1'],
    ['Entradas repetidas', '5'], ['Entradas revisadas', '18'],
  ]);
  const earlier = historyRows(finished);
  assert.equal(earlier.length, 1);
  assert.match(earlier[0], /^<th scope="row"><span>12 nov, 10:04<\/span><span class="run-kind">Búsqueda<\/span><\/th><td class="num">6<\/td><td class="num">1<\/td><td><span class="run-recorded"><span class="sr-only">Consumo registrado <\/span><span class="num">0,12<\/span> USD<\/span><\/td>$/);
  // One top-level disclosure. Activity and notices remain inside it.
  assert.equal((finished.match(/<details class="run-last"/g) || []).length, 1);
  assert.doesNotMatch(finished, /<details class="fold/);
  assert.doesNotMatch(finished.slice(finished.indexOf('<details class="run-last"')), /·/);
  // The year is said only when it is not the current one.
  assert.match(view.renderRunPanel(signalsData({ runs: [run] }), { now: Date.UTC(2027, 0, 2) }), /<span class="run-label">Última búsqueda<\/span><span>12 nov 2026, 10:04<\/span>/);
  // A search with no sources downloads nothing: its detail counts what it analysed.
  const noDownloads = view.renderRunPanel(signalsData({ runs: [{ ...run, summary: { ...run.summary, itemsBySource: {} } }] }), { now: NOW });
  assert.match(noDownloads, /<dt>Entradas revisadas<\/dt><dd><span class="num">18<\/span><\/dd>/);
  assert.doesNotMatch(noDownloads, /run-sources|<dt>Descargas<\/dt>/);
  // A completed search stays completed even when the subsequent investigation stopped.
  assert.doesNotMatch(finished, /class="run-state"/);
  assert.equal((finished.match(/class="run-failure"/g) || []).length, 1);
  assert.doesNotMatch(noDownloads, /class="run-state"|run-failure/);

  const running = view.renderRunPanel(signalsData({ running: true, runs: [run] }));
  // The plan remains in place. The progress shares the instrument with the history disclosure.
  assert.match(running, /<p class="run-plan running" id="signals-run-note"><span class="progress" aria-hidden="true"><\/span><span>Tarda varios minutos\.<\/span><\/p>/);
  assert.equal((running.match(/Tarda varios minutos/g) || []).length, 1);
  assert.doesNotMatch(running, /Búsqueda en curso/);
  assert.match(running, /id="signals-run-plan".*<div class="run-instrument" data-running>.*aria-label="Ver historial de operaciones".*class="run-plan running"/s);
  assert.equal((running.match(/id="signals-run-note"/g) || []).length, 1);
  assert.equal(view.signalsStatus(signalsData({ running: true })), 'Búsqueda en curso; puede tardar varios minutos.');
  assert.equal(view.signalsStatus(signalsData({ running: true, runningKind: 'reclassify' })), 'Reclasificación en curso.');
  assert.match(view.renderRunPanel(signalsData({ running: true, runningKind: 'reclassify' })), /data-action="signals-run"[^>]*aria-describedby="signals-run-note" disabled>.*<p class="run-plan running" id="signals-run-note">.*Reclasificación en curso\./s);
  for (const value of [null, undefined, HOSTILE, {}]) assert.equal(view.signalsStatus(value), '');
  assert.match(running, /data-action="signals-run"[^>]* disabled>.*Buscando…/s);
  assert.match(running, /data-run-source="app_store"[^>]* disabled>/);
  // The same single job may be a reclassification: the search waits and says what is running.
  const reclassifying = signalsData({ running: true, runningKind: 'reclassify', runs: [run] });
  assert.equal(view.runPlan(reclassifying).blockedReason, 'Hay una reclasificación en curso.');
  const busyPanel = view.renderRunPanel(reclassifying);
  assert.match(busyPanel, /<span>Reclasificación en curso\.<\/span>/);
  assert.match(busyPanel, /<button class="button primary " data-action="signals-run"[^>]* disabled>.*Buscar señales<\/button>/s);
  assert.doesNotMatch(busyPanel, /Buscando…/);

  const stopped = view.renderRunPanel(signalsData({ runs: [{ ...run, status: 'stopped', summary: { ...run.summary, stopReason: 'Ejecución detenida: <presupuesto> agotado.' } }] }));
  assert.match(stopped, /<span class="run-state" data-status="stopped">Detenida<\/span>/);
  assert.match(stopped, /<\/summary><div class="run-detail"><div><h3 class="detail-label">Esta búsqueda<\/h3><p class="run-failure" data-status="stopped">Ejecución detenida: &lt;presupuesto&gt; agotado\.<\/p>/);
  const failedRun = view.renderRunPanel(signalsData({ runs: [{ ...run, status: 'failed', summary: { errors: ['Sin <red>'] } }] }));
  assert.match(failedRun, /<span class="run-state" data-status="failed">Fallida<\/span>/);
  assert.match(failedRun, /<p class="run-failure" data-status="failed">Sin &lt;red&gt;<\/p>/);
  assert.deepEqual(view.runOutcome(signalsData({ runs: [run] })), { message: 'Búsqueda terminada: 6 señales y 1 oportunidad nueva.', error: false });
  assert.deepEqual(view.runOutcome(signalsData({ runs: [{ ...run, status: 'failed', summary: { errors: ['Sin red'] } }] })), { message: 'Búsqueda fallida. Consulta el detalle en Señales.', error: true });
  assert.deepEqual(view.runOutcome(signalsData({ runs: [{ ...run, status: 'failed', summary: null }] })), { message: 'Búsqueda fallida. Consulta el detalle en Señales.', error: true });
  assert.deepEqual(view.runOutcome(signalsData()), { message: 'Búsqueda de señales terminada.', error: false });
  assert.doesNotThrow(() => view.renderRunPanel(signalsData({ runs: [{ id: 5, summary: 'x', status: {}, finishedAt: 'ayer' }], lastAutoResearch: { started: 'x' } })));
});

test('el historial distingue cifras reales, ceros, datos ausentes e importes inferiores al céntimo', () => {
  const run = { id: 'actual', status: 'completed', finishedAt: NOW, summary: { signals: 6, opportunitiesCreated: 0 } };
  const panel = view.renderRunPanel(signalsData({ runs: [
    run,
    { ...run, id: 'análisis', finishedAt: NOW - 60_000, summary: { sources: [], signals: 3, costUsd: 0.0007 } },
    { ...run, id: 'sin-datos', finishedAt: NOW - 120_000, summary: {} },
    { ...run, id: 'ceros', finishedAt: NOW - 180_000, summary: { signals: 0, opportunitiesCreated: 0, costUsd: 0 } },
    { ...run, id: 'inválido', finishedAt: NOW - 240_000, summary: { signals: -2, opportunitiesCreated: '1', costUsd: NaN } },
  ] }), { now: NOW });
  assert.match(panel, /<ul class="run-results"><li><strong>6<\/strong> Señales<\/li><li><strong>0<\/strong> Oportunidades nuevas<\/li><\/ul>/);
  const rows = historyRows(panel);
  assert.equal(rows.length, 4);
  const missing = '<span aria-hidden="true">—</span><span class="sr-only">Sin datos</span>';
  const cells = rows.map(row => Array.from(row.matchAll(/<td(?: class="num")?>(.*?)<\/td>/gs), cell => cell[1]));
  assert.match(rows[0], /<th scope="row"><span>15 nov, 12:59<\/span><span class="run-kind">Análisis<\/span><\/th>/);
  assert.deepEqual(cells[0], ['3', missing, '<span class="run-recorded"><span class="sr-only">Consumo registrado </span>menos de <span class="num">0,01</span> USD</span>']);
  assert.deepEqual(cells[1], [missing, missing, missing]);
  assert.deepEqual(cells[2], ['0', '0', '<span class="run-recorded"><span class="sr-only">Consumo registrado </span><span class="num">0,00</span> USD</span>']);
  assert.deepEqual(cells[3], [missing, missing, missing]);
  assert.doesNotMatch(panel, /run-cost-detail|run-cost-lines/);
});

test('los avisos escapan el origen y el mensaje, y separan la causa de la interrupción sin repetirla', () => {
  const reason = 'Se detuvo la búsqueda ' + HOSTILE;
  const note = '[' + HOSTILE + '] Fuente ' + HOSTILE;
  const panel = view.renderRunPanel(signalsData({ runs: [{ id: 'prueba', status: 'stopped', finishedAt: NOW,
    summary: { stopReason: reason, errors: [reason, note], notes: [note, 'Sin etiqueta ' + HOSTILE] } }] }));
  assertInert(panel);
  assert.equal(panel.split('Se detuvo la búsqueda ' + ESCAPED).length - 1, 1);
  assert.match(panel, /<details class="run-diagnostics" data-evidence="diagnostics:prueba"><summary data-focus-key="diagnostics:prueba">2 avisos de la búsqueda/);
  const notices = panel.match(/<ul tabindex="0" aria-label="Avisos de la búsqueda">(.*?)<\/ul>/s);
  assert.equal(notices?.[1], '<li><strong>' + ESCAPED + '</strong> Fuente ' + ESCAPED + '</li><li>Sin etiqueta ' + ESCAPED + '</li>');
});

test('el desglose respeta el coste diminuto de cada fase y no atribuye el gasto de otra operación', () => {
  const search = { id: 'actual', status: 'completed', startedAt: NOW - 1000, finishedAt: NOW, summary: { signals: 0 } };
  const operation = { runId: search.id, status: 'completed', trigger: 'daily', cost: {
    knownUsd: 0.0007, reservedUsd: 0, byPhase: { capture: { knownUsd: 0.0007 } },
  } };
  const panel = view.renderRunPanel(signalsData({ runs: [search], activity: [operation] }));
  assert.match(panel, /<summary data-focus-key="run-cost:actual"><span>Coste total <\/span><span>menos de <span class="num">0,01<\/span> USD/);
  assert.deepEqual(runFields(panel), [['Captación', 'menos de 0,01 USD'], ['Investigación automática', '0,00 USD']]);
  const unlinked = view.renderRunPanel(signalsData({ runs: [search], activity: [{ ...operation, runId: 'otra' }] }));
  assert.match(unlinked, /<ul class="run-results"><li><strong>0<\/strong> Señales<\/li><\/ul>/);
  assert.doesNotMatch(unlinked, /run-cost-detail|run-recorded|Consumo registrado|Coste total|Última diaria/);
});

test('la reclasificación muestra los recuentos del proceso y una barra accesible incluso al empezar en cero', () => {
  const active = { running: true, runningKind: 'reclassify' };
  const running = (reviewed: number) => signalsData({
    ...active, reclassificationProgress: { total: 2976, reviewed, pending: 2976 - reviewed },
  });
  const beginning = view.renderRunPanel(running(0));
  assert.match(beginning, /<span>Reclasificando<\/span><span>0 de 2\.976 revisados<\/span><span>2\.976 pendientes<\/span>/);
  assert.match(beginning, /<progress class="sr-only" aria-label="Progreso de la reclasificación" aria-valuetext="0 de 2\.976 revisados\. 2\.976 pendientes" value="0" max="2976">/);
  assert.match(view.renderRunPanel(running(298)), /value="298" max="2976"/);
  assert.equal(view.signalsStatus(running(298)), 'Reclasificación en curso. 298 de 2.976 revisados. 2.678 pendientes.');
  assert.match(view.renderRunPanel(running(2976)), /<span>0 pendientes<\/span>/);

  for (const reclassificationProgress of [undefined, { total: 0, reviewed: 0, pending: 0 }, { total: 2, reviewed: 3, pending: -1 },
    { total: 2, reviewed: 1, pending: 2 }, { total: 2, reviewed: '1', pending: 1 }]) {
    const data = signalsData({ ...active, reclassificationProgress });
    assert.equal(data.reclassificationProgress, null);
    assert.match(view.renderRunPanel(data), /Reclasificación en curso/);
    assert.doesNotMatch(view.renderRunPanel(data), /<progress|revisados/);
  }
  const stale = { total: 2976, reviewed: 100, pending: 2876 };
  assert.equal(signalsData({ ...active, running: false, reclassificationProgress: stale }).reclassificationProgress, null);
  assert.equal(signalsData({ ...active, runningKind: 'merge', reclassificationProgress: stale }).reclassificationProgress, null);
});

test('Buscar, Analizar y Unir muestran el recuento de su fase y el trabajo que falta', () => {
  const search = { kind: 'search', phase: 'download', unit: 'niches', total: 34, completed: 2, pending: 32 };
  const analysis = { kind: 'analysis', phase: 'analyze', unit: 'items', total: 40, completed: 10, pending: 30, deferred: 5 };
  const merge = { kind: 'merge', phase: 'compare', unit: 'niches', total: 4, completed: 3, pending: 1 };
  const active = { running: true, pendingItems: 45, pendingByNiche: { autonomos: 45 } };
  const download = signalsData({ ...active, jobProgress: search });
  assert.equal(view.signalsStatus(download), 'Consultando fuentes. 2 de 34 nichos. 32 pendientes.');
  assert.match(view.renderRunPanel(download), /aria-label="Progreso de la búsqueda" aria-valuetext="2 de 34 nichos\. 32 pendientes" value="2" max="34"/);
  const analyzing = signalsData({ ...active, jobProgress: analysis });
  const analyzingPanel = view.renderRunPanel(analyzing);
  assert.equal(view.signalsStatus(analyzing), 'Analizando. 10 de 40 entradas. 30 pendientes. 5 para otra pasada.');
  assert.match(analyzingPanel, /aria-label="Progreso del análisis" aria-valuetext="10 de 40 entradas\. 30 pendientes\. 5 para otra pasada" value="10" max="40"/);
  assert.doesNotMatch(analyzingPanel, /Buscando…|signals-pending-note|Puedes seguir usando el panel/);
  const syncing = signalsData({ ...active, jobProgress: { ...search, kind: 'analysis', phase: 'sync' } });
  assert.equal(view.signalsStatus(syncing), 'Actualizando fichas. 2 de 34 nichos. 32 pendientes.');
  const uniting = signalsData({ ...active, runningKind: 'merge', jobProgress: merge });
  assert.equal(view.signalsStatus(uniting), 'Comparando problemas. 3 de 4 nichos. 1 pendiente.');
  assert.match(view.renderRunPanel(uniting), /aria-label="Progreso de la unión de problemas" aria-valuetext="3 de 4 nichos\. 1 pendiente" value="3" max="4"/);
  assert.match(view.renderRunPanel(signalsData({ ...active, jobProgress: { ...search, completed: 0, pending: 34 } })), /value="0" max="34"/);
  assert.doesNotMatch(view.renderRunPanel(signalsData({ ...active, jobProgress: { ...search, total: 0, completed: 0, pending: 0 } })), /<progress/);

  for (const invalid of [{ ...active, running: false, jobProgress: search }, { ...active, runningKind: 'merge', jobProgress: search },
    { ...active, jobProgress: { ...search, pending: 40 } }, { ...active, jobProgress: { ...search, phase: '<svg>' } },
    { ...active, jobProgress: { ...search, unit: 'toString' } }]) {
    const data = signalsData(invalid);
    assert.equal(data.jobProgress, null);
    assert.doesNotMatch(view.renderRunPanel(data), /<progress|<svg>|Consultando fuentes/);
  }
});

test('una búsqueda detenida muestra un solo estado y conserva el diagnóstico y la reserva en sus destinos', () => {
  const reason = `Ejecución detenida: Claude no confirmó el consumo. ${'Lo guardado se conserva. '.repeat(14)}`.slice(0, 360).trim();
  const startedAt = Date.UTC(2026, 10, 12, 9);
  const run = { id: 'search-1', kind: 'search', status: 'stopped', startedAt, finishedAt: startedAt + 1000, summary: { stopReason: reason, errors: [reason], notes: [reason], signals: 2, costUsd: 0.02 } };
  const attempt = { runId: run.id, status: 'partial', startedAt, finishedAt: run.finishedAt, detail: reason.slice(0, 300), cost: { knownUsd: 0.02, reservedUsd: 0.008 } };
  const panel = view.renderRunPanel(signalsData({ runs: [run], activity: [attempt], pendingItems: 3, pendingByNiche: { turnos: 3 } }), { now: NOW });
  assert.match(panel, /data-focus-key="run-detail">[^]*?Detenida<\/span>[^]*?<\/summary>/);
  assert.equal((panel.match(/class="run-state"/g) || []).length, 1);
  assert.doesNotMatch(panel, /Búsqueda parcial|>Parcial<|signals-run-failure/);
  assert.equal(panel.split(reason).length - 1, 1);
  assert.match(panel, /class="run-detail">.*Ejecución detenida/);
  assert.match(panel, /<\/details><\/div><p class="run-billing">Reserva pendiente <a class="text-button" href="#budget" data-view="budget"[^>]+>Ver en Consumo<\/a><\/p><ul class="run-pending dots">/);
  assert.match(panel, /data-action="signals-analyze"[^>]*>Analizar ahora<\/button>/);
  const reconciled = view.renderRunPanel(signalsData({ runs: [run], activity: [{ ...attempt, cost: { knownUsd: 0.023, reservedUsd: 0 } }] }), { now: NOW });
  assert.doesNotMatch(reconciled, /class="run-billing"/);

  const interrupted = { runId: null, status: 'interrupted', startedAt: startedAt + 36e5, finishedAt: startedAt + 36e5 + 2000, detail: 'Último paso guardado', cost: { knownUsd: 0, reservedUsd: 0 } };
  const newer = view.renderRunPanel(signalsData({ runs: [run], activity: [interrupted] }), { now: NOW });
  assert.match(newer, /Última búsqueda<\/span><span>12 nov, 11:00<\/span>.*Interrumpida<\/span>.*<\/summary>/);
  assert.match(newer, /class="run-detail">.*Último paso guardado.*Búsquedas anteriores/);
  assert.doesNotMatch(newer.match(/<summary data-focus-key="run-detail">.*?<\/summary>/)?.[0] ?? '', /Detenida/);
});

test('los pendientes se cuentan por nicho: solo se promete analizar los de los nichos que entran en la búsqueda', () => {
  // «apagado» is an inactive niche; the other two are active.
  const data = signalsData({ pendingItems: 5, pendingByNiche: { turnos: 1, autonomos: 2, apagado: 2 } });
  assert.deepEqual([view.runPlan(data).pendingSelected, view.runPlan(data).pendingElsewhere], [3, 2]);
  const all = view.renderRunPanel(data);
  assert.match(all, /<li id="signals-pending-note"><span class="num">3<\/span> pendientes <button[^>]*>Analizar ahora<\/button><\/li><\/ul>/);
  assert.match(all, /<p class="cost-note" id="signals-idle-note"><span><span class="num">2<\/span> ítems pendientes<\/span> en nichos inactivos o sin marcar<\/p>/);
  // Unticking a niche moves its items to the second figure.
  const one = view.renderRunPanel(data, { nicheIds: ['turnos'] });
  assert.match(one, /id="signals-pending-note"><span class="num">1<\/span> pendiente /);
  assert.match(one, /id="signals-idle-note"><span><span class="num">4<\/span> ítems pendientes<\/span> en nichos inactivos o sin marcar/);

  // Pending items only in an inactive niche: nothing would be analysed, so a search without sources is not offered.
  const idle = signalsData({ pendingItems: 1, pendingByNiche: { apagado: 1 } });
  assert.equal(view.runPlan(idle, { sources: [] }).blockedReason, 'Elige al menos una fuente, o pega una queja para analizarla.');
  const panel = view.renderRunPanel(idle, { sources: [] });
  assert.doesNotMatch(panel, /signals-pending-note|signals-analyze/);
  assert.match(panel, /<p class="cost-note" id="signals-idle-note"><span><span class="num">1<\/span> ítem pendiente<\/span> en nichos inactivos o sin marcar<\/p>/);
  assert.match(panel, /data-action="signals-run"[^>]* disabled>/);
  assert.doesNotMatch(view.renderRunPanel(signalsData()), /signals-idle-note|signals-pending-note/);
  // A malformed map promises nothing.
  for (const pendingByNiche of [null, 'x', [3], { turnos: -2, autonomos: 'dos', '<b>': 1 }]) {
    const odd = signalsData({ pendingItems: 3, pendingByNiche });
    assert.deepEqual([view.runPlan(odd).pendingSelected, view.runPlan(odd).pendingElsewhere], [0, 3]);
    assertInert(view.renderRunPanel(odd));
  }
  assert.match(view.renderManualForm(signalsData()), /<p class="cost-note">Guardarla es gratis\. Se analiza en la siguiente búsqueda si su nicho está activo\.<\/p>/);

  const batched = signalsData({ pendingItems: 77, pendingByNiche: { turnos: 72, autonomos: 4, apagado: 1 } });
  assert.equal(view.pendingAnalysisPlan(batched, null).pendingInBatch, 44);
  assert.match(view.renderRunPanel(batched), /76<\/span> pendientes <button[^>]*>Analizar 44<\/button>/);
  const requeueing = view.renderRunPanel(batched, { busy: new Set(['signals:retry']) });
  assert.match(requeueing, /data-action="signals-analyze"[^>]* disabled>Analizar 44<\/button>/);
});

test('el resultado de analizar separa las citas rechazadas de las entradas pendientes', () => {
  const run = { id: 'analysis', kind: 'search', status: 'completed', startedAt: NOW - 2000, finishedAt: NOW,
    summary: { sources: [], niches: ['turnos', 'autonomos'], itemsAnalyzed: 44, itemErrors: 2, rejectedQuotes: 2, pendingItems: 33 } };
  const result = signalsData({ runs: [run], pendingItems: 33, pendingByNiche: { turnos: 32, apagado: 1 } });
  assert.deepEqual(view.runOutcome(result), { message: 'Análisis terminado. 44 entradas revisadas · 2 citas rechazadas · quedan 32 pendientes.', error: false });
  const panel = view.renderRunPanel(result, { now: NOW });
  assert.match(panel, /Último análisis.*<h3 class="detail-label">Este análisis<\/h3><details class="run-activity" data-evidence="run-activity:analysis">/s);
  assert.deepEqual(runFields(panel), [['Entradas revisadas', '44'], ['Citas rechazadas', '2']]);
  assert.doesNotMatch(panel, /run-results|run-sources/);
});

test('las entradas cuyo análisis falló se pueden volver a poner en cola', () => {
  assert.doesNotMatch(view.renderRunPanel(signalsData()), /signals-error-note/);
  const failed = view.renderRunPanel(signalsData({ errorItems: 3 }));
  assert.match(failed, /<li id="signals-error-note"><span class="failed"><span class="num">3<\/span> ítems con error<\/span> <button class="text-button" data-action="signals-retry-errors" data-focus-key="signals-retry-errors" >Poner en cola<span class="sr-only"> las entradas con error<\/span><\/button><\/li>/);
  assert.match(view.renderRunPanel(signalsData({ errorItems: 1 })), /id="signals-error-note"><span class="failed"><span class="num">1<\/span> ítem con error<\/span> /);
  // The queue rows show «1.001 pendientes» and «3 con error» beside their actions.
  assert.match(view.renderRunPanel(signalsData({ errorItems: 3, pendingItems: 1001, pendingByNiche: { turnos: 1001 } })), /<span class="num">1\.001<\/span> pendientes <button[^>]*>Analizar 40<\/button><\/li><li id="signals-error-note"><span class="failed"><span class="num">3<\/span> con error<\/span> /);
  // Not while a search or the retry itself is running.
  assert.match(view.renderRunPanel(signalsData({ errorItems: 3, running: true })), /data-action="signals-retry-errors"[^>]* disabled>/);
  assert.match(view.renderRunPanel(signalsData({ errorItems: 3 }), { busy: new Set(['signals:retry']) }), /data-action="signals-retry-errors"[^>]* disabled>/);
  for (const errorItems of [-1, 'x', null, Number.NaN]) assert.equal(view.normalizeSignals({ errorItems }).errorItems, 0);
});

test('la búsqueda diaria explica su umbral de gasto y avisa cuando espera por la reserva de investigación', () => {
  const limits = { runCapUsd: 1, reserveUsd: 5, blockedReason: null };
  const daily = view.renderRunPanel(signalsData({ schedule: 'daily', scheduleLimits: limits }));
  const limited = view.renderRunPanel(signalsData({ schedule: 'daily', scheduleLimits: { ...limits, hardCap: true } }));
  assert.match(limited, /Límite de <span class="num">1,00<\/span> USD por búsqueda/);
  assert.doesNotMatch(limited, /puede superar el umbral/);
  // The reserve belongs beside the switch and the spending threshold in the cost line.
  assert.match(daily, /<strong>Buscar cada 24 horas<\/strong><small>Todos los nichos activos, con el modelo disponible\. No arranca si a investigación le quedan menos de <span class="num">5,00<\/span> USD\.<\/small>/);
  assert.match(daily, /<p class="cost-note" id="signals-schedule-cost">[^<]*La última llamada puede superar el umbral de <span class="num">1,00<\/span> USD\./);
  assert.doesNotMatch(daily, /signals-schedule-note/);
  // The limits are shown before turning it on; the waiting notice only while it is on.
  const waitingReason = 'La búsqueda programada espera: a investigación le quedan <4,50> USD.';
  assert.match(view.renderRunPanel(signalsData({ scheduleLimits: { ...limits, blockedReason: waitingReason } })), /La última llamada puede superar el umbral de <span class="num">1,00<\/span> USD/);
  assert.doesNotMatch(view.renderRunPanel(signalsData({ scheduleLimits: { ...limits, blockedReason: waitingReason } })), /signals-schedule-note/);
  const waiting = view.renderRunPanel(signalsData({ schedule: 'daily', scheduleLimits: { ...limits, blockedReason: waitingReason } }));
  assert.match(waiting, /data-focus-key="setting:daily"><span>Búsqueda diaria<\/span><span class="setting-status">En espera<\/span>/);
  assert.match(waiting, /<p class="cost-note" id="signals-schedule-note">La búsqueda programada espera: a investigación le quedan &lt;4,50&gt; USD\. <a [^>]+>Ver en Consumo<\/a><\/p>/);
  assertInert(waiting);
  // Without limits from the server nothing is promised.
  for (const scheduleLimits of [undefined, null, 'x', { runCapUsd: -1, reserveUsd: 'x' }]) {
    assert.doesNotMatch(view.renderRunPanel(signalsData({ schedule: 'daily', scheduleLimits })), /superar el umbral|No arranca|signals-schedule-note/);
  }
});

test('un fallo al actualizar las señales ofrece reintentar sin perder lo que ya se veía', () => {
  const stale = view.renderSignalsView(signalsData(), { error: 'Servidor <reiniciando>' });
  assert.match(stale, /<p class="form-error signals-error" role="status">No se pudo actualizar: Servidor &lt;reiniciando&gt; <button class="text-button" data-action="signals-reload" data-focus-key="signals-reload">Reintentar<\/button><\/p>/);
  assert.match(stale, /Problemas detectados/);
  assert.doesNotMatch(view.renderSignalsView(signalsData(), {}), /signals-reload/);
});

test('un clúster muestra sus orígenes frente al umbral, sus citas y la acción que le corresponde', () => {
  const cluster = { id: '11111111-1111-4111-8111-111111111111', nicheId: 'turnos', semanticKey: 'k', title: 'Turnos que se pierden', problem: 'Se pierde el cuadrante', opportunityId: null,
    signalCount: 12, independentOrigins: 2, createdAt: 1, updatedAt: 2, signals: [quote({ id: 's1' }), quote({ id: 's2', url: 'javascript:alert(1)', quote: HOSTILE })] };
  const data = signalsData({ clusters: [cluster] });
  const pending = view.renderCluster(data.clusters[0], data, {});
  // A problem is one row that unfolds in place; its summary is the dense line of the table.
  assert.match(pending, /^<li class="assay-row" data-priority="medium"><details data-evidence="cluster:11111111-1111-4111-8111-111111111111"><summary data-focus-key="cluster-row:11111111-1111-4111-8111-111111111111">/);
  // The bar measures independent origins and keeps the threshold visible.
  assert.match(pending, /<span class="ley-fill" style="--n:2"><\/span><span class="ley-mark" style="--at:3"><\/span>/);
  assert.match(pending, /<span class="ley-figure"><span class="num">2<\/span><span class="ley-min" aria-hidden="true"> · mín\. <span class="num">3<\/span><\/span><span class="sr-only"> orígenes independientes; el umbral es 3\.<\/span><\/span>/);
  // The strongest quote leads the row, literal, with its stamp of origin, its registry number and its niche.
  assert.match(pending, /<span class="row-title">Turnos que se pierden<\/span><q class="row-quote">«Se me borran los turnos cada vez que actualizo»<\/q><span class="row-source"><span class="provenance"><span class="stamp">App Store<time>2 nov 2026<\/time><\/span><span class="registry"><span class="sr-only">Registro <\/span><span aria-hidden="true">n\.º <\/span>S1<\/span><\/span><span>Turnos<\/span><\/span>/);
  assert.match(pending, /<span class="row-card" data-card="none">Falta 1 origen<\/span>/);
  assert.match(pending, /Falta 1 origen para que pase solo a Oportunidades<\/p>/);
  assert.match(pending, /<h3 class="detail-label">Citas <span class="num">2<\/span> de <span class="num">12<\/span> · <span class="num">2<\/span> orígenes independientes<\/h3>/);
  assert.doesNotMatch(pending, /<h4/);
  assert.equal((pending.match(/<figure class="signal-quote">/g) || []).length, 2);
  assert.match(pending, /<p class="detail-problem cluster-problem">Se pierde el cuadrante<\/p>/);
  assert.match(pending, /<button class="button  small " data-cluster-promote="11111111-1111-4111-8111-111111111111"[^>]*>.*Crear oportunidad<\/button>/s);
  assert.doesNotMatch(pending, /data-cluster-promote="[^"]*"[^>]* disabled/);
  assertInert(pending);
  const reached = view.renderCluster({ ...cluster, independentOrigins: 5 }, data, {});
  assert.match(reached, /style="--n:5".*<span class="row-card" data-card="none">Pasa en la próxima búsqueda<\/span>.*Alcanza el umbral: pasa a Oportunidades en la próxima búsqueda<\/p>/s);
  assert.match(reached, /<button class="button primary small " data-cluster-promote=/);
  // The bar stops growing at twenty steps; the figure is never capped.
  const rich = view.renderCluster({ ...cluster, independentOrigins: 40 }, data, {});
  assert.match(rich, /<span class="ley-fill" style="--n:20"><\/span>/);
  // The tooltip explains the measure. Priority remains available in the expanded classification.
  assert.match(pending, /<span class="ley" title="2 orígenes independientes · mínimo 3">/);
  assert.match(view.renderCluster({ ...cluster, independentOrigins: 1, solver: 'owner_only' }, data, {}),
    /<span class="ley" title="1 origen independiente · mínimo 3">/);
  assert.match(rich, /<span class="ley-figure"><span class="num">40<\/span><span class="ley-min" aria-hidden="true"> · mín\. <span class="num">3<\/span><\/span>/);
  assert.match(view.renderCluster({ ...cluster, independentOrigins: 1 }, data, {}), /<span class="ley-figure"><span class="num">1<\/span><span class="ley-min" aria-hidden="true"> · mín\. <span class="num">3<\/span><\/span><span class="sr-only"> origen independiente; el umbral es 3\.<\/span>.*Faltan 2 orígenes<\/span>/s);
  assert.match(view.renderCluster(cluster, signalsData({ clusters: [cluster], running: true }), {}), /data-cluster-promote="[^"]*"[^>]* disabled/);
  const quoteless = view.renderCluster({ ...cluster, signals: [] }, data, {});
  assert.match(quoteless, /<span class="row-quote none">Sin citas guardadas<\/span>.*data-cluster-promote="[^"]*"[^>]* disabled/s);
  assert.doesNotMatch(quoteless, /class="stamp"|<figure/);

  const linked = { ...cluster, opportunityId: 'signal-1' };
  const withCard = view.renderCluster(linked, data, { opportunities: [realCard()] });
  assert.match(withCard, /<a class="button small" href="#opportunities\/case\/signal-1\/signal" data-view="opportunities" data-open-opportunity="signal-1"[^>]*>Ver oportunidad/);
  assert.match(withCard, /<span class="row-card" data-card="active"><svg[^>]*><\/svg>Oportunidad activa<\/span>|<span class="row-card" data-card="active"><svg.*?<\/svg>Oportunidad activa<\/span>/s);
  assert.doesNotMatch(withCard, /data-cluster-promote|para que pase solo/);
  // A dismissed card says so with the pigment and the pattern of what was discarded, never with colour alone.
  assert.match(view.renderCluster(linked, data, { opportunities: [realCard({ status: 'dismissed' })] }), /<span class="row-card" data-card="dismissed"><span class="swatch" data-pigment="cinabrio"><\/span>Oportunidad descartada<\/span>/);
  // The server allows promoting again when the linked card no longer exists.
  assert.match(view.renderCluster(linked, data, { opportunities: [] }), /data-cluster-promote=/);

  const hostile = view.renderCluster({ ...cluster, id: `x"><script>`, nicheId: 'borrado', title: HOSTILE, problem: HOSTILE, signalCount: '<b>', independentOrigins: -2, opportunityId: { a: 1 }, signals: 'x' }, data, { opportunities: 'x', busy: new Set() });
  assertInert(hostile);
  assert.ok(hostile.includes(`<span class="row-title">${ESCAPED}</span>`));
  assert.match(hostile, /Nicho eliminado/);
  // No origins: no bar at all, and the figure says zero.
  assert.match(hostile, /<span class="ley-fill" style="--n:0" hidden><\/span>/);
  assert.match(hostile, /<span class="ley-figure"><span class="num">0<\/span><span class="ley-min" aria-hidden="true"> · mín\. <span class="num">3<\/span><\/span>/);
  assert.match(hostile, /<h3 class="detail-label">Citas <span class="num">0<\/span> · <span class="num">0<\/span> orígenes independientes<\/h3>/);
  assert.equal(view.registryNumber('0e8cae0c-ada1-4955-b401-636612ede0dd'), '0E8CAE');
  for (const value of [null, undefined, 7, {}, '', '---']) assert.equal(view.registryNumber(value), '');
});

test('sin señales la vista dice qué hacer primero; con datos reparte clústeres, nichos y la queja a mano', () => {
  const empty = view.renderSignalsView(signalsData(), {});
  assert.match(empty, /Todavía no hay señales/);
  assert.match(empty, /data-action="signals-run"[^>]*>.*Buscar señales<\/button>/s);
  // Search controls come first, with no empty shortcuts.
  assert.doesNotMatch(empty, /view-intro|panel-intro|materia prima|class="signal-results"/);
  assert.match(empty, /^<div class="mesa-signals"><aside [^>]+><section class="runbar".*<\/aside><section class="problems signals-clusters"/s);
  // Niches and pasting a complaint are secondary: folded until asked for, one at a time.
  assert.doesNotMatch(empty, /id="signals-side-panel"|manual-signal-form|niche-list/);
  assert.match(empty, /<button class="button" data-signals-panel="manual" data-focus-key="panel:manual" aria-expanded="false">/);
  // Niches have their own view since 2026-11-16: the link in «Ajustes de búsqueda» goes there.
  assert.match(empty, /<a class="text-button" href="#niches" data-view="niches" data-focus-key="panel:niches">Gestionar nichos <svg/);
  const manualOpen = view.renderSignalsView(signalsData(), { panel: 'manual' });
  assert.match(manualOpen, /data-signals-panel="manual"[^>]*aria-expanded="true" aria-controls="signals-side-panel"/);
  assert.match(manualOpen, /<section class="side-panel signals-panel" id="signals-side-panel" aria-labelledby="signals-manual-title">.*<form id="manual-signal-form"/s);
  assert.doesNotMatch(manualOpen, /niche-list/);
  // «niches» is no panel of Señales since 2026-11-16: it has a view of its own.
  for (const panel of ['niches', '<x>', 'schedule', 7, null]) assert.doesNotMatch(view.renderSignalsView(signalsData(), { panel }), /id="signals-side-panel"/);
  assert.deepEqual([...view.SIGNAL_PANELS], ['manual']);

  const noClaude = signalsData({ niches: [], claude: { available: false, reason: 'Falta la clave.' } });
  const first = view.renderSignalsView(noClaude, {});
  assert.match(first, /data-action="settings" data-focus-key="signals-settings"/);
  // The empty state leads to the first thing to do.
  assert.match(first, /<button class="button" data-action="niche-new" data-focus-key="first-niche">/);
  assert.match(first, /id="signals-run-note">Falta la clave\..*<p class="panel-note">Aún no hay nichos<\/p>/s);
  assert.match(view.renderNiches(noClaude, {}), /<h3>Aún no hay nichos<\/h3>/);
  assert.match(view.renderSignalsView(noClaude, { panel: 'manual' }), /Crea un nicho antes de pegar una queja<\/p>/);
  assert.match(view.renderSignalsView(signalsData({ runs: [{ id: 'r', status: 'completed', finishedAt: 1, summary: {} }] }), {}), /La búsqueda no encontró problemas<\/h3><a[^>]*data-view="niches">Editar consultas<\/a>/);
  assert.match(view.renderSignalsView(null, {}), /Cargando señales/);
  const failed = view.renderSignalsView(null, { error: 'No hay conexión <local>.' });
  assert.match(failed, /No se pudieron cargar las señales/);
  assert.match(failed, /No hay conexión &lt;local&gt;\./);
  assert.match(failed, /data-action="signals-reload"/);
  assert.match(view.renderSignalsView(signalsData(), { error: 'Tardó demasiado.' }), /No se pudo actualizar: Tardó demasiado\./);

  const clusters = Array.from({ length: 50 }, (_, index) => ({ id: `c${index}`, nicheId: 'turnos', title: `Problema ${index}`, problem: '', opportunityId: null, signalCount: 1, independentOrigins: 1, signals: [quote()] }));
  const many = signalsData({ clusters, unclustered: [quote({ id: 'u1', nicheId: 'turnos' })] });
  // By default only what is in play: one complaint each is not, and the quotes that grouped with nothing wait as well.
  const byDefault = view.renderSignalsView(many, {});
  assert.doesNotMatch(byDefault, /<li class="assay-row"|Señales sin agrupar/);
  assert.match(byDefault, /Nada en juego: ningún problema tiene una oportunidad activa ni reúne 3 orígenes\. Hay 50 en «Falta evidencia»\./);
  const partial = view.renderSignalsView(many, { clusterFilter: 'waiting' });
  assert.equal((partial.match(/<li class="assay-row"/g) || []).length, 10);
  assert.match(partial, /1–10 de 50/);
  assert.match(partial, /Señales sin agrupar \(1\)/);
  // The column heads are a visual aid; each row says the same to a screen reader in its own words.
  assert.match(partial, /<div class="assay-head" aria-hidden="true"><span>Orígenes<\/span><span>Problema y cita principal<\/span><span>Naturaleza<\/span><span>Oportunidad<\/span>/);
  assert.doesNotMatch(partial, /Leyenda de la ley|class="ley-fill" data-pigment/);
  const next = view.renderSignalsView(many, { clusterFilter: 'waiting', pageOffset: 10 });
  assert.equal((next.match(/<li class="assay-row"/g) || []).length, 10);
  assert.match(next, /11–20 de 50/);
  assert.doesNotMatch(next, /data-evidence="cluster:c0"/);
});

test('la vista Nichos dice lo que rinde cada nicho, lo activa con un interruptor, abre el editor desde el nombre y escapa lo guardado', () => {
  const data = signalsData({
    niches: [niche({ name: HOSTILE, description: HOSTILE, appStoreTerms: [HOSTILE], country: '<s' }), niche({ id: 'vacio', name: 'Vacío', enabled: false, appStoreTerms: [], webQueries: [] }),
      niche({ id: 'rinde', name: 'Rinde más', appStoreTerms: [], webQueries: ['una'], stackQueries: ['dos', 'tres'] })],
    nicheStats: {
      turnos: { problems: 12, needs: 5, ready: 1, ownerOnly: 3, signals: 30, items: 40, bySource: { stack_exchange: 20, web_scout: 8, app_store: 2 } },
      rinde: { problems: 40, needs: 20, ready: 4, ownerOnly: 0, signals: 90, items: 120, bySource: { stack_exchange: 70, manual: 20 } },
      vacio: { problems: 0, needs: 0, ready: 0, ownerOnly: 0, signals: 0, items: 0, bySource: {} },
      roto: { problems: -1 },
    },
  });
  const cards = [
    { id: 'signal-a', nicheId: 'turnos', status: 'candidate', provenance: { realSignal: true }, research: { recommendation: 'explore', assessment: 'supported' } },
    { id: 'signal-b', nicheId: 'turnos', status: 'candidate', provenance: { realSignal: true } },
    { id: 'signal-c', nicheId: 'turnos', status: 'dismissed', provenance: { realSignal: true } },
  ];
  const markup = view.renderNiches(data, { opportunities: cards });
  assertInert(markup);
  assert.ok(markup.includes(ESCAPED));
  // A malformed entry of the server is dropped, not trusted.
  assert.deepEqual(Object.keys(data.nicheStats).sort(), ['rinde', 'turnos', 'vacio']);
  assert.match(markup, /<p class="niches-summary">2 activos de 3<\/p><button class="button primary small" data-action="niche-new"/);
  assert.match(markup, /<div class="niche-head" aria-hidden="true"><span>Nicho<\/span><span>Activo<\/span><span>Problemas<\/span><span>Alta y media<\/span><span>Con 3\+ orígenes<\/span><span>Oportunidades activas<\/span><span>Señales por fuente<\/span><\/div>/);
  // Active first, with decisions ahead of accumulated volume. The threshold order is still selectable.
  assert.deepEqual([...markup.matchAll(/data-niche-row="([^"]+)"/g)].map(match => match[1]), ['turnos', 'rinde', 'vacio']);
  assert.match(markup, /data-niche-cases="turnos" data-scope="active"/);
  assert.match(markup, /data-niche-cases="turnos" data-scope="ready"/);
  const byReady=view.renderNiches(data,{opportunities:cards,nicheSort:'ready'});
  assert.deepEqual([...byReady.matchAll(/data-niche-row="([^"]+)"/g)].map(match=>match[1]),['rinde','turnos','vacio']);
  const searched=view.renderNiches(data,{nicheQuery:'rinde mas'});
  assert.deepEqual([...searched.matchAll(/data-niche-row="([^"]+)"/g)].map(match=>match[1]),['rinde']);
  // The switch turns it on or off and says its state in words; the name is the button that opens the editor.
  assert.match(markup, /<input type="checkbox" role="switch" data-niche-switch="turnos" data-focus-key="niche-switch:turnos" aria-label="Activo: [^"]*" checked ><span aria-hidden="true">Activo<\/span>/);
  assert.match(markup, /<li class="niche-item inactive" data-niche-row="vacio">.*data-niche-switch="vacio"[^>]*aria-label="Activo: Vacío"  ><span aria-hidden="true">Inactivo<\/span>/s);
  assert.match(markup, /<button class="niche-open" data-niche-edit="vacio" data-focus-key="niche-edit:vacio" aria-label="Editar Vacío">Vacío <span class="niche-edit-cue" aria-hidden="true">Editar<\/span><\/button>/);
  // Deleting lives in the editor: no row carries buttons of its own besides its name.
  assert.doesNotMatch(markup, /data-niche-delete|data-niche-toggle/);
  // The figures, each with its name for a screen reader; the cards come from the opportunities, dismissed ones left out.
  const turnos = markup.slice(markup.indexOf('data-niche-row="turnos"'), markup.indexOf('data-niche-row="rinde"'));
  assert.deepEqual([...turnos.matchAll(/<span class="niche-fig"><span class="niche-fig-label">([^<]+)<\/span><span class="num">([^<]+)<\/span>/g)].map(match => [match[1], match[2]]),
    [['Problemas', '12'], ['Alta y media', '5'], ['Con 3+ orígenes', '1'], ['Oportunidades activas', '2']]);
  assert.match(turnos, /<small>1 para explorar<\/small>/);
  // «Rinde»: the two sources that brought the most signals.
  assert.match(turnos, /<span class="niche-yield"><span class="niche-fig-label">Señales por fuente<\/span><span class="niche-yield-list"><span>Stack Exchange <span class="num">20<\/span><\/span><span>Web <span class="num">8<\/span><\/span><\/span><\/span>/);
  assert.match(markup, /<span>Stack Exchange <span class="num">70<\/span><\/span><span>Pegada a mano <span class="num">20<\/span><\/span>/);
  assert.match(markup.slice(markup.indexOf('data-niche-row="vacio"')), /Sin señales/);
  assert.match(markup, /Sin consultas/);
  assert.match(markup, /Stack Exchange <span class="num">2<\/span>, Web <span class="num">1<\/span>/);
  // Without the server's counts a row shows dashes, never zeros it does not know.
  const unknown = view.renderNiches(signalsData({ niches: [niche()] }), {});
  assert.deepEqual([...unknown.matchAll(/<span class="niche-fig-label">(?:Problemas|Alta y media|Con 3\+ orígenes)<\/span><span class="num">([^<]+)<\/span>/g)].map(match => match[1]), ['—', '—', '—']);
  assert.equal(view.renderNiches(signalsData({running:true}),{}),view.renderNiches(signalsData(),{}));
  assert.match(view.renderNiches(data, { busy: new Set(['signals:niche:vacio']) }), /data-niche-switch="vacio"[^>]* disabled>/);
  assert.match(view.renderNiches(signalsData({ niches: [] }), {}), /<h3>Aún no hay nichos<\/h3>/);
});

test('Nichos ordena toda la lista antes de mostrar diez filas y ajusta la última página al borrar', () => {
  const ids = Array.from({ length: 23 }, (_, index) => `nicho-${String(index + 1).padStart(2, '0')}`);
  const niches = ids.map((id, index) => niche({ id, name: id, enabled: index >= 2 })).reverse();
  const rows = (markup: string) => [...markup.matchAll(/data-niche-row="([^"]+)"/g)].map(match => match[1]);
  const ordered = [...ids.slice(2), ...ids.slice(0, 2)];
  const active = signalsData({ niches });
  const first = view.renderNiches(active);
  assert.deepEqual(rows(first), ordered.slice(0, 10));
  assert.match(first, /21 activos de 23/);
  assert.match(first, /data-list-page="niches"[^>]*data-page-offset="10"/);
  const second = view.renderNiches(active, { pageOffset: 10 });
  assert.deepEqual(rows(second), ordered.slice(10, 20));
  assert.match(second, /aria-label="Páginas de nichos"/);
  assert.match(second, /11[–-]20 de 23/);
  const removed = view.renderNiches(signalsData({ niches: niches.filter(item => !ordered.slice(20).includes(item.id)) }), { pageOffset: 20 });
  assert.deepEqual(rows(removed), ordered.slice(10, 20));
  assert.match(removed, /11[–-]20 de 20/);
  assert.doesNotMatch(view.renderNiches(signalsData({ niches: niches.slice(0, 10) })), /Páginas de nichos/);
});

test('la queja pegada a mano se valida antes de enviarse y conserva el borrador al repintar', () => {
  const data = signalsData();
  const form = view.renderManualForm(data, { manual: { nicheId: 'autonomos', text: `Texto </textarea>${HOSTILE}`, url: 'https://x.test/"onfocus="1' }, manualError: 'Revisa <esto>.' });
  assert.match(form, /<option value="autonomos" selected>Autónomos<\/option>/);
  assert.match(form, /<option value="apagado" >Apagado \(inactivo\)<\/option>/);
  assert.ok(form.includes(`Texto &lt;/textarea&gt;${ESCAPED}</textarea>`));
  assert.match(form, /<p class="form-error" id="manual-form-error" role="alert">Revisa &lt;esto&gt;\.<\/p>/);
  assert.match(form, /<label class="form-label" for="manual-text">Texto literal de la queja<\/label>/);
  assert.match(form, /<label class="form-label" for="manual-niche">Nicho<\/label>/);
  assert.match(form, /<label class="form-label" for="manual-url">/);
  assertInert(form);
  assert.match(view.renderManualForm(data, { busy: new Set(['signals:manual']) }), /type="submit"[^>]* disabled>.*Guardando…/s);

  const text = 'La app me cierra la sesión cada vez que cambio de turno.';
  assert.deepEqual(view.manualInput(data, { nicheId: 'autonomos', text: `  ${text}  `, url: ' https://foro.example/hilo/1 ' }), { body: { nicheId: 'autonomos', text, url: 'https://foro.example/hilo/1' } });
  assert.deepEqual(view.manualInput(data, { text }), { body: { nicheId: 'turnos', text } });
  assert.deepEqual(view.manualInput(data, { nicheId: 'inventado', text }), { body: { nicheId: 'turnos', text } });
  assert.match(view.manualInput(data, { text: 'corta' }).error!, /entre 20 y 4\.000/);
  assert.match(view.manualInput(data, { text: 'x'.repeat(4001) }).error!, /entre 20 y 4\.000/);
  for (const url of ['javascript:alert(1)', 'foro.example/hilo', 'https://u:p@foro.example/', `https://foro.example/${'a'.repeat(2100)}`]) assert.match(view.manualInput(data, { text, url }).error!, /http:\/\/ o https:\/\//);
  assert.match(view.manualInput(signalsData({ niches: [] }), { text }).error!, /Crea un nicho/);
  for (const draft of [null, undefined, 'x', { text: 7, url: {} }]) assert.ok(view.manualInput(data, draft).error);
});

test('el formulario de nicho convierte líneas en listas y rechaza lo que el servidor rechazaría', () => {
  assert.deepEqual(view.nicheFormValues(null), { githubRepos: '', discourseFeeds: '', name: '', description: '', language: 'es', country: 'es', appStoreTerms: '', hnQueries: '', stackQueries: '', redditQueries: '', webQueries: '', appStoreIds: '', enabled: true });
  assert.deepEqual(view.nicheFormValues(niche({ language: 'en', country: 'us', appStoreTerms: ['a b', 'c'], appStoreIds: ['123456'], enabled: false })),
    { githubRepos: '', discourseFeeds: '', name: 'Turnos', description: 'Cuadrantes en pequeño negocio', language: 'en', country: 'us', appStoreTerms: 'a b\nc', hnQueries: '', stackQueries: '', redditQueries: '', webQueries: 'cuadrante turnos quejas', appStoreIds: '123456', enabled: false });
  assert.deepEqual(view.nicheFormValues({ name: 7, language: '<x>', appStoreTerms: 'x', enabled: 'sí' }).language, 'es');

  const values = { name: '  Piso   compartido ', description: ' Gastos ', language: 'es', country: 'ES', appStoreTerms: 'gastos piso\n\n Gastos Piso \nsplitwise', hnQueries: '', webQueries: 'compartir gastos piso quejas\r\n', appStoreIds: '458023433', enabled: true };
  assert.deepEqual(view.nicheInput(values, undefined), { body: { name: 'Piso compartido', description: 'Gastos', language: 'es', country: 'es', enabled: true, appStoreTerms: ['gastos piso', 'splitwise'], hnQueries: [], webQueries: ['compartir gastos piso quejas'], appStoreIds: ['458023433'] } });
  assert.equal((view.nicheInput(values, 'piso') as any).body.id, 'piso');
  assert.match(view.nicheInput({ ...values, name: 'x' }, undefined).error!, /nombre necesita entre 2 y 80/);
  assert.match(view.nicheInput({ ...values, description: 'd'.repeat(601) }, undefined).error!, /hasta 600/);
  assert.match(view.nicheInput({ ...values, language: 'fr' }, undefined).error!, /idioma/);
  assert.match(view.nicheInput({ ...values, country: 'esp' }, undefined).error!, /dos letras/);
  assert.match(view.nicheInput({ ...values, webQueries: 'x' }, undefined).error!, /Consultas web: cada línea necesita entre 2 y 120/);
  assert.match(view.nicheInput({ ...values, hnQueries: Array.from({ length: 9 }, (_, index) => `consulta ${index}`).join('\n') }, undefined).error!, /Consultas de Hacker News: como máximo 8/);
  assert.match(view.nicheInput({ ...values, appStoreIds: 'id458023433' }, undefined).error!, /no es un número de app válido/);
  // Reddit queries are one more list: read from the niche, sent with Reddit's own syntax untouched, and bounded like the rest.
  assert.equal(view.nicheFormValues(niche({ redditQueries: ['subreddit:spain "alguna app para"', 'cuadrante turnos'] })).redditQueries, 'subreddit:spain "alguna app para"\ncuadrante turnos');
  assert.deepEqual((view.nicheInput({ ...values, redditQueries: ' subreddit:spain  "alguna app para" \n\nCuadrante turnos\ncuadrante TURNOS' }, undefined) as any).body.redditQueries, ['subreddit:spain "alguna app para"', 'Cuadrante turnos']);
  assert.deepEqual((view.nicheInput({ ...values, redditQueries: '' }, undefined) as any).body.redditQueries, []);
  assert.match(view.nicheInput({ ...values, redditQueries: Array.from({ length: 9 }, (_, index) => `consulta ${index}`).join('\n') }, undefined).error!, /Consultas de Reddit: como máximo 8/);
  assert.match(view.nicheInput({ ...values, redditQueries: 'x' }, undefined).error!, /Consultas de Reddit: cada línea necesita entre 2 y 120/);
  // A form without the field leaves the stored queries alone: the server keeps what is omitted.
  assert.equal(Object.hasOwn((view.nicheInput(values, 'piso') as any).body, 'redditQueries'), false);
  for (const value of [null, undefined, 'x', {}]) assert.ok(view.nicheInput(value, undefined).error);

  // The real store accepts exactly what the form produces.
  const store = new SignalStore(new DatabaseSync(':memory:'), { now: () => 1_000 });
  const saved = store.saveNiche((view.nicheInput(values, undefined) as any).body);
  assert.equal(saved.id, 'piso-compartido');
  assert.deepEqual(saved.appStoreTerms, ['gastos piso', 'splitwise']);
});

test('«Añadir al nicho» añade una consulta sin tocar el resto y avisa de duplicados y límites', () => {
  const stored = niche({ webQueries: ['cuadrante turnos quejas'] });
  assert.deepEqual(view.queryAddition(stored, 'webQueries', '  app turnos   pierde cambios '), { body: { id: 'turnos', webQueries: ['cuadrante turnos quejas', 'app turnos pierde cambios'] } });
  assert.deepEqual(view.queryAddition(stored, 'hnQueries', 'shift scheduling'), { body: { id: 'turnos', hnQueries: ['shift scheduling'] } });
  assert.match(view.queryAddition(stored, 'webQueries', 'CUADRANTE turnos quejas').error!, /ya está en el nicho/);
  assert.match(view.queryAddition(stored, 'webQueries', 'x').error!, /entre 2 y 120/);
  assert.match(view.queryAddition(stored, 'webQueries', 'x'.repeat(121)).error!, /entre 2 y 120/);
  assert.match(view.queryAddition(niche({ webQueries: Array.from({ length: 8 }, (_, index) => `consulta ${index}`) }), 'webQueries', 'una más').error!, /ya tiene 8 entradas en «Consultas web»/);
  for (const field of ['appStoreIds', 'name', '__proto__', 'constructor', '', null]) assert.match(view.queryAddition(stored, field as any, 'consulta válida').error!, /dónde se usará/);
  for (const target of [null, undefined, {}, { id: '' }, 'turnos']) assert.match(view.queryAddition(target as any, 'webQueries', 'consulta válida').error!, /Elige un nicho/);
  assert.deepEqual(view.QUERY_FIELD_OPTIONS.map(([value]) => value), ['webQueries', 'hnQueries', 'stackQueries', 'redditQueries', 'appStoreTerms']);
  assert.deepEqual(view.queryAddition(stored, 'redditQueries', 'subreddit:smallbusiness schedule'), { body: { id: 'turnos', redditQueries: ['subreddit:smallbusiness schedule'] } });
  assert.match(view.queryAddition(niche({ redditQueries: Array.from({ length: 8 }, (_, index) => `consulta ${index}`) }), 'redditQueries', 'una más').error!, /ya tiene 8 entradas en «Consultas de Reddit»/);

  const store = new SignalStore(new DatabaseSync(':memory:'), { now: () => 1_000 });
  store.saveNiche({ id: 'turnos', name: 'Turnos', language: 'es', country: 'es', webQueries: ['cuadrante turnos quejas'], appStoreTerms: ['turnos'] });
  const updated = store.saveNiche((view.queryAddition(store.getNiche('turnos'), 'webQueries', 'app turnos pierde cambios') as any).body);
  assert.deepEqual(updated.webQueries, ['cuadrante turnos quejas', 'app turnos pierde cambios']);
  assert.deepEqual(updated.appStoreTerms, ['turnos']);
  assert.equal(updated.name, 'Turnos');
});

test('la vista pinta lo que devuelve el almacén real: nichos sembrados, clúster con citas y ficha promovida', () => {
  let now = 1_000;
  const store = new SignalStore(new DatabaseSync(':memory:'), { now: () => now });
  store.seedDefaultNiches();
  const first = store.listNiches()[0];
  const drafts = ['app_store:aaaa', 'app_store:bbbb', 'hn:cccc'].map((originKey, index) => ({
    source: index === 2 ? 'hacker_news' as const : 'app_store' as const, externalId: `ext-${index}`, nicheId: first.id, url: `https://example.test/item/${index}`,
    originKey, title: 'Reseña', text: `Se me borran los turnos cada vez que actualizo la aplicación ${index}.`, fetchedAt: now,
  }));
  const { inserted } = store.insertRawItems(drafts);
  const signals = store.insertSignals(inserted.map(item => ({ itemId: item.id, kind: 'complaint' as const, problem: 'La app borra los turnos', who: 'personal a turnos', currentTool: 'Turnos <b>',
    failureMode: 'pierde datos', workaround: '', frequency: 'weekly' as const, intensity: 4 as const, quote: 'Se me borran los turnos cada vez que actualizo', verification: 'verbatim' as const })));
  const { cluster } = store.upsertCluster({ nicheId: first.id, semanticKey: 'turnos-borrados', title: 'Los turnos se borran al actualizar', problem: 'La app pierde el cuadrante.' });
  store.assignSignals(cluster.id, signals.map(signal => signal.id));
  now += 10;
  const draft = buildSignalOpportunity(store.getCluster(cluster.id)!, store.listSignals({ clusterId: cluster.id }), first, now);
  store.linkOpportunity(cluster.id, draft.id);

  const free = { available: true, reason: null };
  const data = view.normalizeSignals({ ...store.overview(), running: false, sources: { app_store: free, hacker_news: free, web_scout: free, manual: free }, thresholds: { minIndependentSignals: 3 }, schedule: 'off', claude: free, maxAutoResearch: 3, lastAutoResearch: null });
  assert.equal(data.niches.length, 9);
  assert.equal(data.clusters.length, 1);
  const card = { ...draft, eligibility: opportunityEligibility(draft as any, []) };
  const markup = view.renderSignalsView(data, { opportunities: [card] });
  assert.match(markup, /Los turnos se borran al actualizar/);
  assert.match(markup, /<span class="ley-figure"><span class="num">3<\/span><span class="ley-min" aria-hidden="true"> · mín\. <span class="num">3<\/span><\/span><span class="sr-only"> orígenes independientes; el umbral es 3\.<\/span>/);
  assert.match(markup, /<h3 class="detail-label">Citas <span class="num">3<\/span> · <span class="num">3<\/span> orígenes independientes<\/h3>/);
  assert.match(markup, /Herramienta actual:<\/strong> Turnos &lt;b&gt;/);
  assert.match(markup, new RegExp(`data-open-opportunity="${draft.id}"`));
  // Each stored quote carries the stamp of its source and the registry number taken from its own id.
  for (const signal of signals) assert.ok(markup.includes(`<span aria-hidden="true">n.º </span>${view.registryNumber(signal.id)}</span>`), signal.id);
  assert.match(markup, /<span class="stamp">Hacker News<\/span>|<span class="stamp">App Store<\/span>/);
  assert.equal((view.renderNiches(data, { opportunities: [card] }).match(/class="niche-item/g) || []).length, 9);
  assertInert(markup);

  assert.equal(view.originLabel(card), 'Señal real · 3 citas');
  assert.match(view.renderEvidenceCounts(card), /3 citas reales.*3 orígenes independientes/s);
  const evidence = view.renderSignalEvidence(card);
  assert.match(evidence, /Ver las otras 2 citas/);
  assert.match(evidence, /Quien escribe reseñas o comenta en foros no representa a todos los afectados/);
  assert.equal(card.eligibility.canInvestigate, true);
  assert.equal(view.stageBlock(card), '');
  // A card nobody asked the neighbourhood about shows no section and says nothing about the street.
  assert.deepEqual([view.renderNeighborhood(card), view.streetSince(card)], ['', null]);
});

// ---- Nature filter (2026-11-14) ---------------------------------------------

const NATURES = ['app_defect', 'pricing', 'missing_feature', 'unmet_need', 'covered'] as const;

function natureCluster(overrides: Record<string, unknown> = {}) {
  return { id: '22222222-2222-4222-8222-222222222222', nicheId: 'turnos', semanticKey: 'k', title: 'La app no abre', problem: 'Se queda en blanco al entrar', opportunityId: null,
    signalCount: 4, independentOrigins: 3, createdAt: 1, updatedAt: 2, nature: 'app_defect', captive: false, natureSource: 'model', natureReason: 'Las citas describen un error al abrir.',
    researchPriority: 'low', signals: [quote({ id: 's1' })], ...overrides };
}

test('la prioridad del panel coincide con la del servidor en todas las combinaciones, también con valores desconocidos', () => {
  for (const nature of [...NATURES, null, undefined, 'otra', 7, {}, '<script>']) {
    for (const captive of [true, false, undefined, 'true', 1, null]) {
      assert.equal(view.researchPriority(nature, captive), serverPriority(nature, captive), `${String(nature)} / ${String(captive)}`);
      // Third version of the rules: who can solve it. What only its owner can fix is low on both sides, always.
      for (const solver of ['owner_only', 'third_party', null, undefined, 'OWNER_ONLY', 'otro', true, 1, {}, '<script>']) {
        assert.equal(view.researchPriority(nature, captive, solver), serverPriority(nature, captive, solver), `${String(nature)} / ${String(captive)} / ${String(solver)}`);
      }
      assert.equal(view.researchPriority(nature, captive, 'owner_only'), 'low');
      assert.equal(view.researchPriority(nature, captive, 'third_party'), view.researchPriority(nature, captive));
    }
  }
  assert.equal(view.researchPriority('unmet_need', false), 'high');
  assert.equal(view.researchPriority('missing_feature', true), 'high');
  assert.equal(view.researchPriority('pricing', false), 'low');
  assert.equal(view.researchPriority('app_defect', true), 'medium');
  // The value the server derived wins; without it, or with one nobody defined, the panel derives it.
  assert.equal(view.clusterPriority(natureCluster()), 'low');
  assert.equal(view.clusterPriority(natureCluster({ researchPriority: undefined })), 'low');
  assert.equal(view.clusterPriority(natureCluster({ researchPriority: 'urgente', captive: 'sí' })), 'low');
  assert.equal(view.clusterPriority(natureCluster({ researchPriority: undefined, captive: true })), 'medium');
  assert.equal(view.clusterPriority({ id: 'antiguo' }), 'medium');
  assert.equal(view.clusterPriority(null), 'medium');
  // Without the derived value the panel reads the solver too, for problems and for cards.
  assert.equal(view.clusterPriority(natureCluster({ researchPriority: undefined, nature: 'unmet_need', captive: true, solver: 'owner_only' })), 'low');
  assert.equal(view.clusterPriority(natureCluster({ researchPriority: undefined, nature: 'unmet_need', captive: true, solver: 'third_party' })), 'high');
  assert.equal(view.clusterPriority(natureCluster({ researchPriority: 'high', nature: 'unmet_need', solver: 'owner_only' })), 'high');
  assert.equal(view.opportunityPriority({ provenance: { realSignal: true }, signalNature: 'unmet_need', captive: true, solver: 'owner_only' }), 'low');
  assert.equal(view.opportunityPriority({ provenance: { realSignal: true }, signalNature: 'unmet_need', captive: true, solver: null }), 'high');
  assert.deepEqual(view.NATURE_OPTIONS.map(([value]: [string, string]) => value), [...NATURES]);
});

test('cada problema lleva su etiqueta de naturaleza, la de cautivo, quién la puso y el motivo', () => {
  const labels = { app_defect: 'Fallo de una app', pricing: 'Precio o cobro', missing_feature: 'Función que falta', unmet_need: 'Necesidad sin cubrir', covered: 'Ya hay herramientas' };
  const icons = new Set<string>();
  for (const nature of NATURES) {
    const markup = view.renderClusterNature(natureCluster({ nature }));
    const chip = new RegExp(`<span class="nature-tag ${nature}">(<svg[^>]*>.*?</svg>)${labels[nature]}</span>`).exec(markup);
    assert.ok(chip, nature);
    icons.add(chip[1]);
    assert.equal(view.natureLabel(nature), labels[nature]);
    assert.doesNotMatch(markup, /Sin alternativa posible|Corregido por ti|Sin clasificar/);
    assert.match(markup, /<p class="nature-reason"><span class="sr-only">Motivo: <\/span>Las citas describen un error al abrir\.<\/p>/);
  }
  // Each nature has its own drawing: the tags are told apart without colour.
  assert.equal(icons.size, NATURES.length);

  const captive = view.renderClusterNature(natureCluster({ captive: true }));
  assert.match(captive, /<span class="nature-tag captive"><svg[^>]*>.*?<\/svg>Sin alternativa posible<\/span>/);
  for (const loose of ['true', 1, {}, null]) assert.doesNotMatch(view.renderClusterNature(natureCluster({ captive: loose })), /Sin alternativa posible/);

  const owned = view.renderClusterNature(natureCluster({ nature: 'unmet_need', captive: true, natureSource: 'owner', natureReason: '' }));
  assert.match(owned, /<span class="nature-owner"><svg[^>]*>.*?<\/svg>Corregido por ti<\/span>/);
  assert.doesNotMatch(owned, /class="nature-reason"/);
  for (const source of ['model', null, 'OWNER', { toString: () => 'owner' }]) assert.doesNotMatch(view.renderClusterNature(natureCluster({ natureSource: source })), /Corregido por ti/);

  for (const unknown of [null, undefined, '', 'bug', 'UNMET_NEED', 7, ['unmet_need'], { nature: 'pricing' }, HOSTILE]) {
    const markup = view.renderClusterNature(natureCluster({ nature: unknown, captive: true, natureSource: 'owner', natureReason: 'No debería verse' }));
    assert.match(markup, /<span class="nature-tag unclassified"><svg[^>]*>.*?<\/svg>Sin clasificar<\/span>/);
    assert.doesNotMatch(markup, /Sin alternativa posible|Corregido por ti|No debería verse/);
    assert.match(markup, /Cuenta como prioridad media hasta que una búsqueda lo clasifique o lo hagas tú\./);
    assert.equal(view.natureLabel(unknown), 'Sin clasificar');
    assertInert(markup);
  }
  // A cluster stored before the filter has none of the fields.
  assert.match(view.renderClusterNature({ id: 'antiguo' }), /Sin clasificar/);
  assert.match(view.renderClusterNature(null), /Sin clasificar/);
});

test('el motivo del modelo se escapa, se acota a 200 caracteres y nunca llega como marcado', () => {
  const hostile = view.renderClusterNature(natureCluster({ natureReason: `${HOSTILE}<script>alert(1)</script>` }));
  assert.match(hostile, new RegExp(ESCAPED.replace(/[()]/g, '\\$&')));
  assertInert(hostile);
  const long = view.renderClusterNature(natureCluster({ natureReason: 'a'.repeat(500) }));
  assert.match(long, />a{200}<\/p>/);
  assert.doesNotMatch(long, /a{201}/);
  for (const reason of [null, undefined, 42n, {}, ['x'], '   ', '​‮']) assert.doesNotMatch(view.renderClusterNature(natureCluster({ natureReason: reason })), /class="nature-reason"/);

  const data = signalsData({ clusters: [natureCluster({ title: HOSTILE, natureReason: HOSTILE, nature: 'pricing', captive: true })] });
  const card = view.renderCluster(data.clusters[0], data, {});
  assertInert(card);
  assert.match(card, /<span class="nature-tag pricing">.*Precio o cobro<\/span><span class="nature-tag captive">/s);
});

test('el filtro de problemas tiene cinco pestañas con recuento: Para revisar, Falta evidencia, Prioridad baja, Decididos y Todos', () => {
  const real = (id: string, status: string) => ({ id, status, provenance: { realSignal: true }, signalEvidence: [] });
  const cards = view.cardsById([real('o-abierta', 'observing'), real('o-descartada', 'dismissed'), real('o-baja', 'researched'), { id: 'o-sintetica', status: 'candidate' }, null]);
  const clusters = [
    natureCluster({ id: 'c-defecto' }),
    natureCluster({ id: 'c-precio', nature: 'pricing', researchPriority: 'low' }),
    natureCluster({ id: 'c-abierta', nature: 'unmet_need', researchPriority: 'high', opportunityId: 'o-abierta', independentOrigins: 1 }),
    natureCluster({ id: 'c-lista', nature: 'unmet_need', researchPriority: 'high' }),
    natureCluster({ id: 'c-espera', nature: 'missing_feature', researchPriority: 'medium', independentOrigins: 2 }),
    natureCluster({ id: 'c-nulo', nature: null, researchPriority: 'medium', independentOrigins: 1 }),
    { id: 'c-antiguo', nicheId: 'turnos', title: 'Sin campos nuevos', signals: [] },
    natureCluster({ id: 'c-descartada', nature: 'unmet_need', researchPriority: 'high', opportunityId: 'o-descartada' }),
    natureCluster({ id: 'c-baja-abierta', opportunityId: 'o-baja' }),
    natureCluster({ id: 'c-sintetica', nature: 'unmet_need', researchPriority: 'high', opportunityId: 'o-sintetica', independentOrigins: 1 }),
  ];
  // An open ficha is in play whatever its priority or its origins; a dismissed one is decided; without a ficha, the origins decide.
  assert.deepEqual(clusters.map(cluster => view.clusterStage(cluster, cards, 3)),
    ['defects', 'defects', 'play', 'play', 'waiting', 'waiting', 'waiting', 'decided', 'play', 'waiting']);
  assert.deepEqual(view.clusterFilterCounts(clusters, cards, 3), { play: 3, waiting: 4, decided: 1, needs: 7, defects: 3, all: 10, ownerOnly: 0 });
  // Until the fichas arrive, a problem with the origins counts as in play and one without them waits.
  assert.deepEqual(view.clusterFilterCounts(clusters), { play: 2, waiting: 5, decided: 0, needs: 7, defects: 3, all: 10, ownerOnly: 0 });
  assert.deepEqual(view.clusterFilterCounts('x'), { play: 0, waiting: 0, decided: 0, needs: 0, defects: 0, all: 0, ownerOnly: 0 });
  // A low problem with an open ficha is in «Prioridad baja» as well; what only its owner can fix is counted inside it.
  const owned = [...clusters, natureCluster({ id: 'c-dueño', nature: 'unmet_need', captive: true, solver: 'owner_only', researchPriority: 'low' })];
  assert.equal(view.clusterFilterCounts(owned, cards, 3).ownerOnly, 1);
  const ids = (filter: unknown) => clusters.filter(cluster => view.matchesClusterFilter(cluster, filter, cards, 3)).map(cluster => cluster.id);
  assert.deepEqual(ids('play'), ['c-abierta', 'c-lista', 'c-baja-abierta']);
  assert.deepEqual(ids('waiting'), ['c-espera', 'c-nulo', 'c-antiguo', 'c-sintetica']);
  assert.deepEqual(ids('decided'), ['c-descartada']);
  assert.deepEqual(ids('defects'), ['c-defecto', 'c-precio', 'c-baja-abierta']);
  assert.equal(ids('all').length, 10);
  // The priority groups are no tab: a value nobody defined, «needs» included, behaves as the default.
  for (const odd of [undefined, null, 'needs', 'low', HOSTILE, 3]) assert.deepEqual(ids(odd), ids('play'));

  const stage = view.renderClusterFilter(view.clusterFilterCounts(clusters, cards, 3), undefined);
  assert.match(stage, /<summary id="signal-stage"[^>]*aria-label="Etapa del problema, Para revisar, 3">/);
  assert.deepEqual([...stage.matchAll(/data-cluster-filter="([a-z]+)"[^>]*><span class="cluster-stage-mark"[^>]*>.*?<\/span><span>([^<]+)<\/span><span class="num">(\d+)<\/span><\/button>/g)].map(match => match.slice(1)),
    [['play', 'Para revisar', '3'], ['waiting', 'Falta evidencia', '4'], ['defects', 'Prioridad baja', '3'], ['decided', 'Decididos', '1'], ['all', 'Todos', '10']]);
  assert.match(stage, /data-cluster-filter="play"[^>]*aria-current="true"/);
  assert.equal((stage.match(/aria-current="true"/g) || []).length, 1);
  // A list of problems is counted as it comes.
  assert.match(view.renderClusterFilter(clusters, 'all'), /aria-label="Etapa del problema, Todos, 10"/);
  assert.match(view.renderClusterFilter(clusters, HOSTILE), /data-cluster-filter="play"[^>]*aria-current="true"/);
  assertInert(view.renderClusterFilter(clusters, HOSTILE));
});

test('la lista de problemas aplica el filtro, lo dice si deja la lista vacía y ofrece ver los del otro', () => {
  const titles = (markup: string) => [...markup.matchAll(/<li class="assay-row"[^>]*>.*?<span class="row-title">(.*?)<\/span>/gs)].map(match => match[1]);
  const mixed = signalsData({ clusters: [
    natureCluster({ id: 'c1', title: 'Defecto' }), natureCluster({ id: 'c2', title: 'Necesidad', nature: 'unmet_need', researchPriority: 'high' }),
    natureCluster({ id: 'c3', title: 'Sin clasificar', nature: null, researchPriority: 'medium' }),
  ] });
  assert.deepEqual(titles(view.renderClusters(mixed, {})), ['Necesidad', 'Sin clasificar']);
  assert.deepEqual(titles(view.renderClusters(mixed, { clusterFilter: 'defects' })), ['Defecto']);
  assert.deepEqual(titles(view.renderClusters(mixed, { clusterFilter: 'all' })), ['Defecto', 'Necesidad', 'Sin clasificar']);
  // The total belongs to the «Todos» option.
  assert.match(view.renderClusters(mixed, {}), /<h2 id="signals-clusters-title"[^>]*>Problemas detectados<\/h2><details class="menu cluster-stage"/);
  assert.doesNotMatch(view.renderClusters(mixed, {}), /aria-label="Páginas de problemas"/);
  assert.match(view.renderClusters(mixed, {}), /<span>Todos<\/span><span class="num">3<\/span><\/button>/);
  // Priority belongs in the classification detail, separate from the evidence bar.
  assert.deepEqual([...view.renderClusters(mixed, { clusterFilter: 'all' }).matchAll(/<li class="assay-row" data-priority="([a-z]+)">.*?Clasificación · prioridad ([a-z]+)<\/h3>/gs)].map(match => match.slice(1)),
    [['low', 'baja'], ['high', 'alta'], ['medium', 'media']]);
  assert.doesNotMatch(view.renderClusters(mixed, {}), /filter-empty/);

  const onlyDefects = signalsData({ clusters: [natureCluster({ id: 'c1' }), natureCluster({ id: 'c2', nature: 'pricing' })] });
  const hidden = view.renderClusters(onlyDefects, {});
  assert.deepEqual(titles(hidden), []);
  assert.match(hidden, /<p class="panel-note filter-empty">Nada en juego: ningún problema tiene una oportunidad activa ni reúne 3 orígenes\. Hay 2 en «Prioridad baja»\. <button class="text-button" data-cluster-filter="defects" data-focus-key="cluster-filter-other">Verlos<\/button><\/p>/);
  assert.doesNotMatch(hidden, /Todavía no hay señales|La búsqueda no dejó problemas/);
  assert.equal(titles(view.renderClusters(onlyDefects, { clusterFilter: 'defects' })).length, 2);

  const onlyNeeds = signalsData({ clusters: [natureCluster({ id: 'c1', nature: 'unmet_need', researchPriority: 'high' })] });
  assert.match(view.renderClusters(onlyNeeds, { clusterFilter: 'defects' }), /Ningún problema de prioridad baja\. Hay 1 en «Para revisar»\. <button class="text-button" data-cluster-filter="play"[^>]*>Verlo<\/button>/);
  // Each empty tab says what it lacks and offers the first other one that has something.
  const waitingOnly = signalsData({ clusters: [natureCluster({ id: 'c1', nature: 'unmet_need', researchPriority: 'high', independentOrigins: 1 })] });
  assert.match(view.renderClusters(waitingOnly, { clusterFilter: 'decided' }), /Ningún problema tiene una oportunidad descartada\. Hay 1 en «Falta evidencia»\./);
  assert.match(view.renderClusters(onlyNeeds, { clusterFilter: 'waiting' }), /Ningún problema espera más quejas\. Hay 1 en «Para revisar»\./);

  // The range counts only the filtered rows and clamps the last page.
  const many = signalsData({ clusters: [
    ...Array.from({ length: 46 }, (_, index) => natureCluster({ id: `n${index}`, nature: 'unmet_need', researchPriority: 'high' })),
    ...Array.from({ length: 50 }, (_, index) => natureCluster({ id: `d${index}` })),
  ] });
  assert.match(view.renderClusters(many, {}), /1–10 de 46/);
  assert.equal(titles(view.renderClusters(many, {})).length, 10);
  assert.match(view.renderClusters(many, { clusterFilter: 'defects' }), /1–10 de 50/);
  assert.match(view.renderClusters(many, { clusterFilter: 'all' }), /1–10 de 96/);
  const last = view.renderClusters(many, { clusterFilter: 'all', pageOffset: 120 });
  assert.match(last, /91–96 de 96/);
  assert.equal(titles(last).length, 6);
  // Without any problem the first steps stay as they were and no filter is offered.
  assert.doesNotMatch(view.renderClusters(signalsData(), {}), /data-cluster-filter/);
});

test('un problema de prioridad baja no promete pasar solo a Oportunidades', () => {
  const data = signalsData({ clusters: [natureCluster()] });
  const low = view.renderCluster(data.clusters[0], data, {});
  assert.match(low, /Es un fallo de app o de precio: no pasa solo a Oportunidades\. Puedes promoverlo tú\./);
  assert.doesNotMatch(low, /Alcanza el umbral|para que pase solo|Pasa en la próxima búsqueda/);
  assert.match(low, /<span class="row-card" data-card="none">No pasa solo<\/span>/);
  assert.match(low, /<button class="button  small " data-cluster-promote=/);
  const lowShort = view.renderCluster({ ...data.clusters[0], independentOrigins: 1 }, data, {});
  assert.match(lowShort, /no pasa solo a Oportunidades/);
  assert.doesNotMatch(lowShort, /Faltan 2 orígenes/);
  const need = view.renderCluster({ ...data.clusters[0], nature: 'unmet_need', researchPriority: 'high' }, data, {});
  assert.match(need, /Alcanza el umbral: pasa a Oportunidades en la próxima búsqueda<\/p>/);
  assert.match(need, /<button class="button primary small " data-cluster-promote=/);
  // With a card there is nothing to promise.
  assert.doesNotMatch(view.renderCluster({ ...data.clusters[0], opportunityId: 'signal-1' }, data, { opportunities: [realCard()] }), /no pasa solo/);
});

test('el control de corrección ofrece la naturaleza y la casilla de cautivo con sus etiquetas, y conserva el borrador', () => {
  const id = '22222222-2222-4222-8222-222222222222';
  const data = signalsData({ clusters: [natureCluster({ captive: true })] });
  const editor = view.renderNatureEditor(data.clusters[0], data, {});
  // The control is in sight once the row is unfolded: no second fold to open. Its group says which problem it corrects.
  assert.match(editor, new RegExp(`^<div class="nature-form" role="group" aria-label="Corregir la clasificación: La app no abre"><label class="form-label" for="nature-select-${id}">Corregir naturaleza</label><select id="nature-select-${id}" data-nature-select="${id}" data-focus-key="nature-select:${id}" >`));
  assert.doesNotMatch(editor, /<details|<summary/);
  assert.deepEqual([...editor.matchAll(/<option value="([^"]*)"( selected)?>([^<]*)<\/option>/g)].map(match => [match[1], Boolean(match[2]), match[3]]),
    [['app_defect', true, 'Fallo de una app'], ['pricing', false, 'Precio o cobro'], ['missing_feature', false, 'Función que falta'], ['unmet_need', false, 'Necesidad sin cubrir'],
      ['covered', false, 'Ya hay herramientas'], ['', true, 'Sin decidir'], ['third_party', false, 'Abordable'], ['owner_only', false, 'Solo lo arregla su dueño']]);
  // Who can solve it has its own control: undecided until someone says, and the help says what undecided counts as.
  assert.match(editor, new RegExp(`<label class="form-label" for="solver-select-${id}">Quién puede resolverlo</label><select id="solver-select-${id}" data-nature-solver="${id}" data-focus-key="nature-solver:${id}" aria-describedby="solver-help-${id}" ><option value="" selected>Sin decidir</option><option value="third_party">Abordable</option><option value="owner_only">Solo lo arregla su dueño</option></select><p class="field-help" id="solver-help-${id}">[^<]*Sin decidir cuenta como abordable\\.</p>`));
  assert.match(view.renderNatureEditor(natureCluster({ solver: 'owner_only' }), data, {}), /<option value="">Sin decidir<\/option><option value="third_party">Abordable<\/option><option value="owner_only" selected>Solo lo arregla su dueño<\/option>/);
  assert.match(editor, new RegExp(`<label class="check-option"><input type="checkbox" data-nature-captive="${id}" data-focus-key="nature-captive:${id}" checked ><span>Sin alternativa posible<small>`));
  assert.match(editor, new RegExp(`<button class="button small " data-nature-save="${id}" data-focus-key="nature-save:${id}" disabled>`));
  assert.match(editor, />Guardar clasificación<\/button>/);
  assert.match(view.renderCluster(data.clusters[0], data, {}), /<section aria-label="Clasificación"><h3 class="detail-label">Clasificación · prioridad baja<\/h3><div class="nature-block">.*<div class="nature-form" role="group"/s);

  // What the owner chose and has not saved yet survives a repaint.
  const drafts = new Map([[id, { nature: 'unmet_need', captive: false }]]);
  const drafted = view.renderNatureEditor(data.clusters[0], data, { natureDrafts: drafts });
  assert.match(drafted, /<option value="unmet_need" selected>/);
  assert.match(drafted, new RegExp(`data-nature-save="${id}" data-focus-key="nature-save:${id}" >`));
  assert.match(drafted, /<p class="panel-note">Cambio sin guardar<\/p>/);
  assert.doesNotMatch(editor, /Cambio sin guardar/);
  // Choosing again what is stored is not a pending change.
  assert.doesNotMatch(view.renderNatureEditor(data.clusters[0], data, { natureDrafts: new Map([[id, { nature: 'app_defect', captive: true }]]) }), /Cambio sin guardar/);
  assert.doesNotMatch(drafted, /<option value="app_defect" selected>/);
  assert.doesNotMatch(drafted, /data-nature-captive="[^"]*"[^>]* checked/);
  // The tag keeps showing what is stored until the correction is saved.
  assert.match(view.renderCluster(data.clusters[0], data, { natureDrafts: drafts }), /<span class="nature-tag app_defect">/);
  const half = view.renderNatureEditor(data.clusters[0], data, { natureDrafts: new Map([[id, { captive: false }]]) });
  assert.match(half, /<option value="app_defect" selected>/);
  assert.doesNotMatch(half, /data-nature-captive="[^"]*"[^>]* checked/);
  const oddDraft = view.renderNatureEditor(data.clusters[0], data, { natureDrafts: new Map([[id, { nature: HOSTILE, captive: 'sí' }]]) });
  assert.match(oddDraft, /<option value="app_defect" selected>/);
  assert.match(oddDraft, /data-nature-captive="[^"]*"[^>]* checked/);
  assertInert(oddDraft);

  // Unclassified: nothing is preselected and there is nothing to save until a nature is chosen.
  const blank = view.renderNatureEditor({ ...data.clusters[0], nature: null, captive: false }, data, {});
  assert.match(blank, /aria-label="Clasificar a mano: La app no abre"><label class="form-label" for="[^"]*">Clasificar a mano<\/label>/);
  assert.match(blank, /<option value="" selected>Elige una naturaleza<\/option>/);
  assert.match(blank, /data-nature-save="[^"]*"[^>]* disabled>/);
  assert.doesNotMatch(blank, /Cambio sin guardar/);
  assert.match(view.renderNatureEditor({ ...data.clusters[0], nature: null, captive: false }, data, { natureDrafts: new Map([[id, { nature: 'pricing' }]]) }), /<option value="pricing" selected>.*Cambio sin guardar/s);
  assert.doesNotMatch(editor, /Elige una naturaleza/);

  // The server rejects a correction during a run; while one is being saved the controls wait.
  const running = signalsData({ clusters: [natureCluster()], running: true });
  const locked = view.renderNatureEditor(running.clusters[0], running, {});
  assert.match(locked, /data-nature-save="[^"]*"[^>]* disabled>/);
  assert.match(locked, /<p class="panel-note">Espera a que termine la búsqueda para corregir la clasificación<\/p>/);
  const reclassifying = signalsData({ clusters: [natureCluster()], running: true, runningKind: 'reclassify' });
  assert.match(view.renderNatureEditor(reclassifying.clusters[0], reclassifying, {}), /data-nature-save="[^"]*"[^>]* disabled>.*Espera a que termine la reclasificación para corregir la clasificación<\/p>/s);
  const saving = view.renderNatureEditor(data.clusters[0], data, { busy: new Set([`signals:nature:${id}`]) });
  assert.match(saving, /<select[^>]* disabled>/);
  assert.match(saving, /data-nature-captive="[^"]*"[^>]* disabled>/);
  assert.match(saving, /<button class="button small loading" data-nature-save="[^"]*"[^>]* disabled>.*Guardando…<\/button>/s);

  const hostile = view.renderNatureEditor({ id: 'x"><script>alert(1)</script>', title: HOSTILE, nature: HOSTILE, captive: HOSTILE }, data, { natureDrafts: 'x', busy: new Set() });
  assertInert(hostile);
  assert.doesNotMatch(hostile, /<script/);
  assert.match(hostile, /<option value="" selected>/);
});

test('natureInput arma el cuerpo de la corrección con valores válidos o explica qué falta', () => {
  const cluster = natureCluster({ captive: true });
  assert.deepEqual(view.natureInput(cluster, undefined), { body: { nature: 'app_defect', captive: true, solver: null } });
  assert.deepEqual(view.natureInput(cluster, { nature: 'unmet_need' }), { body: { nature: 'unmet_need', captive: true, solver: null } });
  assert.deepEqual(view.natureInput(cluster, { captive: false }), { body: { nature: 'app_defect', captive: false, solver: null } });
  assert.deepEqual(view.natureInput(cluster, { nature: 'pricing', captive: false }), { body: { nature: 'pricing', captive: false, solver: null } });
  assert.deepEqual(view.natureInput(cluster, { nature: HOSTILE, captive: 'true' }), { body: { nature: 'app_defect', captive: true, solver: null } });
  assert.deepEqual(view.natureInput({ ...cluster, captive: 'true' }, {}), { body: { nature: 'app_defect', captive: false, solver: null } });
  // Who can solve it travels with every correction: what is stored unless the owner chose, and «sin decidir» is a choice too.
  const owned = { ...cluster, solver: 'owner_only' };
  assert.deepEqual(view.natureInput(owned, undefined), { body: { nature: 'app_defect', captive: true, solver: 'owner_only' } });
  assert.deepEqual(view.natureInput(owned, { nature: 'unmet_need' }), { body: { nature: 'unmet_need', captive: true, solver: 'owner_only' } });
  assert.deepEqual(view.natureInput(owned, { solver: 'third_party' }), { body: { nature: 'app_defect', captive: true, solver: 'third_party' } });
  assert.deepEqual(view.natureInput(owned, { solver: null }), { body: { nature: 'app_defect', captive: true, solver: null } });
  assert.deepEqual(view.natureInput(cluster, { solver: 'owner_only' }), { body: { nature: 'app_defect', captive: true, solver: 'owner_only' } });
  for (const odd of [HOSTILE, 'OWNER_ONLY', 1, true, {}]) assert.equal(view.natureInput(owned, { solver: odd }).body!.solver, null, String(odd));
  for (const odd of [HOSTILE, 'otro', 7]) assert.equal(view.natureInput({ ...cluster, solver: odd }, {}).body!.solver, null, String(odd));
  for (const unclassified of [{ ...cluster, nature: null }, { ...cluster, nature: 'bug' }, { id: 'antiguo' }, null]) {
    assert.deepEqual(view.natureInput(unclassified, {}), { error: 'Elige la naturaleza del problema.' });
    assert.deepEqual(view.natureInput(unclassified, { nature: '', captive: true }), { error: 'Elige la naturaleza del problema.' });
    assert.deepEqual(view.natureInput(unclassified, { nature: 'missing_feature' }).body?.nature, 'missing_feature');
  }
});

test('tras corregir, el aviso dice en qué grupo queda el problema y si la corrección lo ha movido', () => {
  const need = natureCluster({ nature: 'unmet_need', researchPriority: 'high' }), defect = natureCluster();
  // The correction moved it: the message names the group it went to.
  assert.equal(view.natureSavedMessage(need, defect), 'Clasificación guardada. El problema pasa a «Prioridad alta y media».');
  // Low priority says why, so the group never seems to contradict the mark of the problem.
  assert.equal(view.natureSavedMessage(defect, need), 'Clasificación guardada. El problema pasa a «Prioridad baja»: es un fallo o precio de una app sustituible.');
  // Marking it as something only its owner can fix sends a need to low priority, whatever its nature.
  const owned = natureCluster({ nature: 'unmet_need', captive: true, solver: 'owner_only', researchPriority: 'low' });
  assert.equal(view.natureSavedMessage(owned, need), 'Clasificación guardada. El problema pasa a «Prioridad baja»: solo lo arregla su dueño.');
  // The case that looked like a mistake: marked «Abordable», and still in low priority because the app can be replaced.
  const reachable = natureCluster({ solver: 'third_party' });
  assert.equal(view.natureSavedMessage(reachable, defect), 'Clasificación guardada. El problema queda en «Prioridad baja»: es un fallo o precio de una app sustituible.');
  assert.equal(view.natureSavedMessage(natureCluster({ nature: 'unmet_need', solver: 'third_party', researchPriority: 'high' }), owned), 'Clasificación guardada. El problema pasa a «Prioridad alta y media».');
  // It stayed where it was, or nobody knows where it was: the group is still said.
  assert.equal(view.natureSavedMessage(need, natureCluster({ nature: 'missing_feature', researchPriority: 'medium' })), 'Clasificación guardada. El problema queda en «Prioridad alta y media».');
  assert.equal(view.natureSavedMessage(owned, defect), 'Clasificación guardada. El problema queda en «Prioridad baja»: solo lo arregla su dueño.');
  for (const unknown of [null, undefined, 'x', 'defects']) assert.equal(view.natureSavedMessage(need, unknown), 'Clasificación guardada. El problema queda en «Prioridad alta y media».');
  for (const gone of [null, undefined, 'x']) assert.equal(view.natureSavedMessage(gone, defect), 'Clasificación guardada.');
});

test('una ficha de señal real muestra la naturaleza de su problema; una ficha antigua o sintética, ninguna', () => {
  const classified = view.renderOpportunityNature(realCard({ signalNature: 'missing_feature', captive: true, researchPriority: 'high' }));
  assert.match(classified, /<p class="nature-tags"><span class="sr-only">Clasificación: <\/span><span class="nature-tag missing_feature">.*Función que falta<\/span><span class="nature-tag captive">.*Sin alternativa posible<\/span><\/p>/s);
  assert.match(view.renderOpportunityNature(realCard({ signalNature: 'pricing', captive: false, researchPriority: 'low' })), /Precio o cobro/);
  assert.doesNotMatch(view.renderOpportunityNature(realCard({ signalNature: 'pricing', captive: 'true' })), /Sin alternativa posible/);
  // Synced with a problem nobody has classified yet.
  assert.match(view.renderOpportunityNature(realCard({ signalNature: null, captive: false, researchPriority: 'medium' })), /<span class="nature-tag unclassified">.*Sin clasificar<\/span>/s);
  const odd = view.renderOpportunityNature(realCard({ signalNature: HOSTILE, captive: true }));
  assert.match(odd, /Sin clasificar/);
  assert.doesNotMatch(odd, /Sin alternativa posible/);
  assertInert(odd);
  // Stored before the filter: none of the three fields.
  assert.equal(view.renderOpportunityNature(realCard()), '');
  assert.equal(view.renderOpportunityNature({ id: 'sintetica', title: 'x', signalNature: 'unmet_need', captive: true }), '');
  for (const nothing of [null, undefined, 'x', []]) assert.equal(view.renderOpportunityNature(nothing), '');

  assert.equal(view.opportunityPriority(realCard()), 'medium');
  assert.equal(view.opportunityPriority(realCard({ signalNature: 'pricing', captive: false, researchPriority: 'low' })), 'low');
  assert.equal(view.opportunityPriority(realCard({ signalNature: 'unmet_need', captive: false, researchPriority: 'high' })), 'high');
  // Without a usable stored priority the panel derives it from nature and captive.
  assert.equal(view.opportunityPriority(realCard({ signalNature: 'app_defect', captive: false })), 'low');
  assert.equal(view.opportunityPriority(realCard({ signalNature: 'app_defect', captive: true, researchPriority: HOSTILE })), 'medium');
  assert.equal(view.opportunityPriority(realCard({ signalNature: 'bug', researchPriority: 7 })), 'medium');
  // A synthetic hypothesis has no nature: never hidden as low, whatever it carries.
  assert.equal(view.opportunityPriority({ id: 'sintetica', signalNature: 'pricing', captive: false, researchPriority: 'low' }), 'medium');
  for (const nothing of [null, undefined, 'x', 3]) assert.equal(view.opportunityPriority(nothing), 'medium');
});

test('las oportunidades se ordenan por prioridad y, dentro de cada una, por número de citas verificadas', () => {
  const quotes = (total: number) => Array.from({ length: total }, (_, index) => quote({ id: `q${index}`, originKey: `o${index}` }));
  const cards = [
    realCard({ id: 'baja-5', signalNature: 'pricing', captive: false, researchPriority: 'low', signalEvidence: quotes(5) }),
    realCard({ id: 'media-1', signalNature: 'missing_feature', captive: false, researchPriority: 'medium', signalEvidence: quotes(1) }),
    { id: 'sintetica', title: 'Hipótesis', status: 'observing' },
    realCard({ id: 'alta-2', signalNature: 'unmet_need', captive: false, researchPriority: 'high', signalEvidence: quotes(2) }),
    realCard({ id: 'antigua-3', signalEvidence: quotes(3) }),
    realCard({ id: 'alta-4', signalNature: 'missing_feature', captive: true, researchPriority: 'high', signalEvidence: [...quotes(4), quote({ id: 'sin-verificar', verification: 'inventada' })] }),
    realCard({ id: 'media-3', signalNature: 'app_defect', captive: true, researchPriority: 'medium', signalEvidence: quotes(3) }),
    realCard({ id: 'baja-9', signalNature: 'app_defect', captive: false, researchPriority: 'low', signalEvidence: quotes(9) }),
  ];
  const before = cards.map(card => card.id);
  // Ties keep the order they came in: «antigua-3» was before «media-3».
  assert.deepEqual(view.sortOpportunities(cards).map((card: { id: string }) => card.id), ['alta-4', 'alta-2', 'antigua-3', 'media-3', 'media-1', 'sintetica', 'baja-9', 'baja-5']);
  assert.deepEqual(cards.map(card => card.id), before);
  assert.deepEqual(view.sortOpportunities('x'), []);
  assert.deepEqual(view.sortOpportunities([null, realCard({ id: 'a' })]).map((card: { id: string } | null) => card?.id), ['a', undefined]);
});

// ---- Rows of Oportunidades (2026-11-14) -------------------------------------

test('la tira de etapas tiene siempre los mismos cinco pasos, con el pigmento de la prioridad y la etapa dicha con palabras', () => {
  const states = (card: unknown, doing: string | null = null) => view.opportunityStages(card, doing).map((stage: { state: string }) => stage.state);
  assert.deepEqual(view.STAGE_NAMES, ['Señal', 'Investigada', 'Idea', 'Laboratorio', 'Prototipo']);
  assert.deepEqual(states(realCard()), ['done', 'todo', 'todo', 'todo', 'todo']);
  assert.deepEqual(states(realCard({ research: report(), idea: {}, lab: {}, prototype: { url: '/prototypes/x/index.html' } })), ['done', 'done', 'done', 'done', 'done']);
  assert.deepEqual(states(realCard({ research: report(), idea: {}, lab: {}, prototype: { ready: true } })), ['done', 'done', 'done', 'done', 'done']);
  assert.deepEqual(states(realCard({ research: report(), idea: {}, lab: {}, prototype: { ready: true }, ideaStale: true, labStale: true, prototypeStale: true })), ['done', 'done', 'todo', 'todo', 'todo']);
  // A prototype without an address was never built; a job in progress marks its own step.
  assert.deepEqual(states(realCard({ research: report(), prototype: { status: 'building' } }), 'prototype'), ['done', 'done', 'todo', 'todo', 'doing']);
  for (const odd of [null, undefined, 'x', { research: 'x', idea: [], lab: 3 }]) assert.deepEqual(states(odd), ['done', 'todo', 'todo', 'todo', 'todo']);

  const high = view.renderStages(realCard({ signalNature: 'unmet_need', captive: false, researchPriority: 'high', research: report() }));
  assert.equal((high.match(/<span class="stage" /g) || []).length, 5);
  assert.equal((high.match(/<i data-pigment="azurita"><\/i>/g) || []).length, 2);
  assert.match(high, /<span class="stages-figure"><span class="sr-only">Etapa: <\/span>Investigada<span class="sr-only">, 2 de 5\. Prioridad alta\.<\/span><\/span>/);
  assert.match(high, /<span class="stages-track" aria-hidden="true">/);
  // Each priority has its pigment; a dismissed card is cinnabar whatever its priority.
  assert.match(view.renderStages(realCard()), /data-pigment="ocre"/);
  assert.match(view.renderStages(realCard({ signalNature: 'pricing', captive: false, researchPriority: 'low' })), /data-pigment="hierro"/);
  const dismissed = view.renderStages(realCard({ status: 'dismissed', signalNature: 'unmet_need', researchPriority: 'high' }));
  assert.match(dismissed, /data-pigment="cinabrio"/);
  assert.doesNotMatch(dismissed, /azurita/);
  // While a job runs its step is half drawn and the word stays on the stage reached: what is happening is said once,
  // where the row gives its verdict. With labels, every step is named.
  const running = view.renderStages(realCard({ research: report() }), { doing: 'idea' });
  assert.match(running, /<span class="stage" data-state="doing"><i><\/i><\/span>/);
  assert.match(running, /<span class="stages-figure"><span class="sr-only">Etapa: <\/span>Investigada<span class="sr-only">, 2 de 5\. Prioridad [a-z]+\.<\/span><\/span>/);
  assert.doesNotMatch(running, /Generando idea…/);
  const labelled = view.renderStages(realCard(), { labels: true });
  assert.match(labelled, /^<span class="stages labelled">/);
  for (const name of view.STAGE_NAMES) assert.ok(labelled.includes(`<span>${name}</span>`), name);
  assertInert(view.renderStages({ status: HOSTILE, researchPriority: HOSTILE, provenance: { realSignal: true } }, { doing: HOSTILE }));
});

test('la fila de una ficha lleva su título, la cita principal con su sello y el tamaño de la evidencia; una sintética lo dice', () => {
  const real = view.renderRowLead(realCard());
  assert.match(real, /^<span class="row-title">Turnos que se pierden<\/span><q class="row-quote">«Se me borran los turnos cada vez que actualizo»<\/q><span class="row-source"><span class="provenance"><span class="stamp">App Store<time>[^<]+<\/time><\/span><span class="registry">/);
  assert.match(real, /<span>2 citas · 2 orígenes<\/span><\/span>$/);
  assert.match(view.renderRowLead(realCard({ signalEvidence: [quote()] })), /<span>1 cita · 1 origen<\/span>/);
  // Unverified quotes are not quotes: the row says there is none instead of showing one.
  assert.match(view.renderRowLead(realCard({ signalEvidence: [quote({ verification: 'invented' })] })), /<span class="row-quote none">Sin citas verificadas<\/span>$/);
  const synthetic = view.renderRowLead({ id: 's', title: 'Lectura', problem: 'Petición de un libro', agentIds: ['lucia'], evidenceIds: ['a', 'b'] });
  assert.match(synthetic, /<span class="row-quote none">Petición de un libro<\/span><span class="row-source"><span>1 persona · 2 evidencias del barrio simulado<\/span><\/span>$/);
  assert.doesNotMatch(synthetic, /<q |stamp/);
  const hostile = view.renderRowLead(realCard({ title: HOSTILE, signalEvidence: [quote({ quote: HOSTILE, source: HOSTILE, id: HOSTILE })] }));
  assertInert(hostile);
  assert.ok(hostile.includes(ESCAPED));
  assertInert(view.renderRowLead({ title: HOSTILE, problem: HOSTILE, agentIds: HOSTILE, evidenceIds: 7 }));
  for (const nothing of [null, undefined, 'x', 3]) assert.match(view.renderRowLead(nothing), /Oportunidad sin título/);

  assert.match(view.renderRowNature(realCard({ signalNature: 'missing_feature', captive: true })), /<span class="nature-tag missing_feature">.*Función que falta<\/span><span class="nature-tag captive">.*Sin alternativa posible<\/span>$/s);
  assert.equal(view.renderRowNature(realCard()), '<span class="origin-chip real">Señal real</span>');
  for (const card of [{ id: 's', signalNature: 'unmet_need' }, null, 'x']) assert.equal(view.renderRowNature(card), '<span class="origin-chip synthetic">Simulación</span>');
  assertInert(view.renderRowNature(realCard({ signalNature: HOSTILE, captive: HOSTILE })));
});

test('el veredicto de una fila resume la recomendación y la saturación, y no afirma más que el informe', () => {
  assert.deepEqual(view.researchVerdict(report()), { key: 'explore', label: 'Para explorar', pigment: 'azurita', saturation: 'Disputado' });
  assert.deepEqual(view.researchVerdict(report({ recommendation: 'resolved', saturation: 'crowded' })), { key: 'resolved', label: 'Solución existente', pigment: 'ocre', saturation: 'Saturado' });
  assert.deepEqual(view.researchVerdict(report({ recommendation: 'insufficient_evidence', saturation: 'open' })), { key: 'insufficient_evidence', label: 'Evidencia insuficiente', pigment: 'hierro', saturation: 'Hueco abierto' });
  // «Explorar» with no source that can be linked is not a recommendation to trust: same rule as the heading of the report.
  assert.equal(view.researchVerdict(report({ sources: [{ title: 'x', url: 'javascript:alert(1)' }] })).key, 'insufficient_evidence');
  assert.equal(view.researchHeading(report({ sources: [{ title: 'x', url: 'javascript:alert(1)' }] })), 'Evidencia insuficiente');
  // An unknown recommendation or saturation is not turned into a known one.
  assert.deepEqual(view.researchVerdict(report({ recommendation: HOSTILE, saturation: HOSTILE })), { key: 'other', label: 'Con informe', pigment: 'hierro', saturation: '' });
  assert.equal(view.researchVerdict(report({ saturation: 'unknown' })).saturation, '');
  for (const nothing of [null, undefined, 'x', []]) assert.equal(view.researchVerdict(nothing), null);
});

test('la búsqueda enseña el coste conjunto y por fase, conserva el histórico y avisa al pausar la investigación', () => {
  const operation = { runId: 'actual', status: 'partial', trigger: 'daily', cost: { knownUsd: 0.81, reservedUsd: 0.1,
    byPhase: { capture: { knownUsd: 0.21 }, auto_research: { knownUsd: 0.6 } } } };
  const data = signalsData({ scheduleSources: ['web_scout'], dailyResearch: { configured: true, limit: 3, paused: true, consecutive: 2 },
    scheduleLimits: { runCapUsd: 1, reserveUsd: 11.25, hardCap: true },
    activity: [operation, { ...operation, runId: 'anterior', trigger: 'weekly',
      cost: { knownUsd: 0.54, reservedUsd: 0, byPhase: { capture: { knownUsd: 0.21 }, auto_research: { knownUsd: 0.33 } } } }],
    runs: ['actual','anterior'].map(id => ({ id, status: 'completed', startedAt: 1, finishedAt: 2, summary: { signals: 4, costUsd: 0.21 } })),
    lastAutoResearch: { runId: 'actual', requested: 3, started: ['a','b'], results: [{ results: 12, admitted: 0 }] } });
  const panel = view.renderRunPanel(data, { autoResearch: 2 });
  assert.match(panel, /Investigación automática en pausa.*signals-resume-research/s);
  assert.match(panel, /id="signal-auto-research"[^>]+disabled/);
  assert.equal(view.runPlan(data, { autoResearch: 2 }).body.autoResearch, 0);
  assert.match(panel, /Última diaria.*?Parcial.*?0,81.*?<\/summary>/s);
  assert.match(panel, /<details class="run-cost-detail" data-evidence="run-cost:actual"><summary data-focus-key="run-cost:actual"><span>Coste total <\/span><span><span class="num">0,81<\/span> USD/);
  const [current] = panel.split('<div class="run-history-wrap">');
  assert.deepEqual(runFields(current), [
    ['Investigaciones iniciadas', '2 de 3'], ['Captación', '0,21 USD'], ['Investigación automática', '0,60 USD'],
    ['Pendiente de conciliación', '0,10 USD'], ['Informes con citas admitidas', '0 de 1'], ['Informe 1', '12 resultados web · 0 citas admitidas'],
  ]);
  const rows = historyRows(panel);
  assert.equal(rows.length, 1);
  assert.match(rows[0], /<span class="run-kind">Semanal<\/span><span class="run-state" data-status="stopped">Parcial<\/span>/);
  assert.match(rows[0], /<details class="run-cost-detail" data-evidence="run-cost:anterior"><summary data-focus-key="run-cost:anterior"><span class="sr-only">Coste total <\/span><span><span class="num">0,54<\/span> USD/);
  assert.deepEqual(runFields(rows[0]), [['Captación', '0,21 USD'], ['Investigación automática', '0,33 USD']]);
});

test('el resumen de la última búsqueda cuenta los problemas clasificados y los retenidos solo si los hay', () => {
  const run = (summary: Record<string, unknown>) => view.renderRunPanel(signalsData({ runs: [{ id: 'run-1', startedAt: 1, finishedAt: Date.UTC(2026, 10, 14, 10), status: 'completed', summary: { signals: 4, costUsd: 0.1, ...summary } }] }), {});
  const both = run({ clustersClassified: 12, lowPriorityHeld: 3 });
  // Both wait behind «Detalle»: what was held back, with the way to see it, and what was classified.
  assert.match(both, /<div class="run-detail">.*<li><strong>4<\/strong> Señales<\/li>.*<details class="run-activity".*<dt>Problemas clasificados por naturaleza<\/dt><dd><span class="num">12<\/span><\/dd>.*<p id="signals-run-nature">3 problemas retenidos por prioridad baja <button class="text-button" data-cluster-filter="defects" data-focus-key="run-held">Ver toda la prioridad baja<\/button><\/p><\/details>/s);
  const one = run({ clustersClassified: 1, lowPriorityHeld: 1, lowPriorityHeldIds: ['id-a'] });
  assert.match(one, /data-held-run="run-1">Verlo/);
  assert.match(one, /id="signals-run-nature">1 problema retenido por prioridad baja /);
  assert.match(one, /<dt>Problemas clasificados por naturaleza<\/dt><dd><span class="num">1<\/span><\/dd>/);
  const classifiedOnly = run({ clustersClassified: 5, lowPriorityHeld: 0 });
  assert.match(classifiedOnly, /<dt>Problemas clasificados por naturaleza<\/dt><dd><span class="num">5<\/span><\/dd>/);
  assert.doesNotMatch(classifiedOnly, /retenido|data-focus-key="run-held"/);
  const heldOnly = run({ lowPriorityHeld: 2 });
  assert.match(heldOnly, /id="signals-run-nature">2 problemas retenidos por prioridad baja/);
  assert.doesNotMatch(heldOnly, /clasificado/);
  // Runs stored before the filter, or recorded by a failure outside the pipeline, do not carry the two fields.
  for (const summary of [{}, { clustersClassified: 0, lowPriorityHeld: 0 }, { clustersClassified: undefined, lowPriorityHeld: null }, { clustersClassified: '12', lowPriorityHeld: -4 }, { clustersClassified: HOSTILE, lowPriorityHeld: NaN }]) {
    const markup = run(summary);
    assert.doesNotMatch(markup, /signals-run-nature|clasificado|retenido/);
    assertInert(markup);
  }
});

test('la vista de señales reparte filtro, etiquetas y corrección sin romper con datos hostiles', () => {
  const data = signalsData({ clusters: [
    natureCluster({ id: 'c1', title: HOSTILE, problem: HOSTILE, nature: HOSTILE, captive: HOSTILE, natureSource: HOSTILE, natureReason: HOSTILE, researchPriority: HOSTILE }),
    natureCluster({ id: 'c2', nature: 'unmet_need', captive: true, natureSource: 'owner', natureReason: HOSTILE, researchPriority: 'high' }),
    { id: 'c3' },
  ] });
  const markup = view.renderSignalsView(data, { clusterFilter: 'all', natureDrafts: new Map([['c1', { nature: HOSTILE }]]) });
  assertInert(markup);
  assert.equal((markup.match(/<li class="assay-row"/g) || []).length, 3);
  // Each tag shows twice: in the line of the row and in the classification block of its detail.
  assert.equal((markup.match(/class="nature-tag unclassified"/g) || []).length, 4);
  assert.equal((markup.match(/class="nature-tag unmet_need"/g) || []).length, 2);
  assert.equal((markup.match(/Corregido por ti/g) || []).length, 1);
  const keys = [...markup.matchAll(/data-focus-key="([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual(keys.filter((key, index) => keys.indexOf(key) !== index), []);
  const ids = [...markup.matchAll(/ id="([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual(ids.filter((id, index) => ids.indexOf(id) !== index), []);
  for (const [, control, attributes] of markup.matchAll(/<select id="([^"]+)"([^>]*)>/g)) {
    assert.ok(markup.includes(`for="${control}"`) || /aria-label="[^"]+"/.test(attributes), control);
  }
});

// ---- Review round of 2026-11-14 ---------------------------------------------

test('normalizeSignals solo acepta totales de problemas coherentes; sin ellos cuenta la lista recibida', () => {
  const clusters = [natureCluster({ id: 'c1' }), natureCluster({ id: 'c2', nature: 'unmet_need', researchPriority: 'high' })];
  // A server from before the third version of the rules does not count who can solve it: both counts stay unknown.
  assert.deepEqual(view.normalizeSignals({ clusters, clusterTotals: { all: 271, needs: 190, defects: 81 } }).clusterTotals, { all: 271, needs: 190, defects: 81, ownerOnly: null, solverPending: null, ready: null, covered: null, inactive: null });
  assert.deepEqual(view.normalizeSignals({ clusters, clusterTotals: { all: 271, needs: 190, defects: 81, ownerOnly: 12, solverPending: 40 } }).clusterTotals, { all: 271, needs: 190, defects: 81, ownerOnly: 12, solverPending: 40, ready: null, covered: null, inactive: null });
  assert.deepEqual(view.normalizeSignals({ clusters, clusterTotals: { all: 271, needs: 190, defects: 81, ownerOnly: 0, solverPending: 0 } }).clusterTotals, { all: 271, needs: 190, defects: 81, ownerOnly: 0, solverPending: 0, ready: null, covered: null, inactive: null });
  // The counts of 2026-11-16: how many reach the threshold, how many already have tools, how many are of inactive niches.
  assert.deepEqual(view.normalizeSignals({ clusters, clusterTotals: { all: 271, needs: 190, defects: 81, ownerOnly: 12, solverPending: 0, ready: 24, covered: 30, inactive: 4 } }).clusterTotals,
    { all: 271, needs: 190, defects: 81, ownerOnly: 12, solverPending: 0, ready: 24, covered: 30, inactive: 4 });
  assert.deepEqual(view.normalizeSignals({ clusters, clusterTotals: { all: 271, needs: 190, defects: 81, ready: 191, covered: 82, inactive: -1 } }).clusterTotals,
    { all: 271, needs: 190, defects: 81, ownerOnly: null, solverPending: null, ready: null, covered: null, inactive: null });
  // Counts that do not fit inside the ones they are part of are dropped; the totals they came with still count.
  for (const [ownerOnly, solverPending] of [[82, 272], [-1, -1], [1.5, 2.5], ['12', '40'], [null, undefined]]) {
    assert.deepEqual(view.normalizeSignals({ clusters, clusterTotals: { all: 271, needs: 190, defects: 81, ownerOnly, solverPending } }).clusterTotals, { all: 271, needs: 190, defects: 81, ownerOnly: null, solverPending: null, ready: null, covered: null, inactive: null });
  }
  // A server from before the totals, or totals that do not add up or fall short of the list, are ignored.
  for (const clusterTotals of [undefined, null, 'x', [], {}, { all: 271 }, { all: 271, needs: 100, defects: 100 }, { all: 1, needs: 1, defects: 0 },
    { all: -3, needs: -3, defects: 0 }, { all: 2.5, needs: 2, defects: 0.5 }, { all: '271', needs: '190', defects: '81' }]) {
    assert.equal(view.normalizeSignals({ clusters, clusterTotals }).clusterTotals, null, JSON.stringify(clusterTotals));
  }
  assert.equal(view.normalizeSignals({ classificationStalled: 4 }).classificationStalled, 4);
  for (const classificationStalled of [undefined, -1, 'x', null, Number.NaN]) assert.equal(view.normalizeSignals({ classificationStalled }).classificationStalled, 0);
});

test('los recuentos del filtro son los totales guardados y la lista avisa cuando llega recortada', () => {
  const clusters = [
    ...Array.from({ length: 136 }, (_, index) => natureCluster({ id: `n${index}`, nature: 'unmet_need', researchPriority: 'high' })),
    ...Array.from({ length: 64 }, (_, index) => natureCluster({ id: `d${index}` })),
  ];
  // The list holds 200 of the 271 stored problems: 54 needs and 17 defects did not travel.
  // The server counts the tabs over everything stored: 150 in play, 30 waiting and 10 decided.
  const cut = signalsData({ clusters, clusterTotals: { all: 271, needs: 190, defects: 81 }, clusterStages: { play: 150, waiting: 30, decided: 10 } });
  const markup = view.renderClusters(cut, {});

  assert.match(markup, /<span>Para revisar<\/span><span class="num">150<\/span><\/button>/);
  assert.match(markup, /<span>Falta evidencia<\/span><span class="num">30<\/span><\/button>/);
  assert.match(markup, /<span>Decididos<\/span><span class="num">10<\/span><\/button>/);
  assert.match(markup, /<span>Prioridad baja<\/span><span class="num">81<\/span><\/button>/);
  assert.match(markup, /<span>Todos<\/span><span class="num">271<\/span><\/button>/);
  assert.match(markup, /<p class="notice" id="signals-clusters-cut">Se muestran los 200 problemas con más orígenes de 271\. Los recuentos del filtro cuentan todos\.<\/p>/);
  // «Ver los N» keeps counting what can actually be opened.
  assert.match(markup, /1–10 de 136/);
  // A tab whose problems all travelled says nothing about the cut.
  const allInPlay = signalsData({ clusters, clusterTotals: { all: 271, needs: 190, defects: 81 }, clusterStages: { play: 136, waiting: 44, decided: 10 } });
  assert.doesNotMatch(view.renderClusters(allInPlay, {}), /signals-clusters-cut/);
  assert.match(view.renderClusters(allInPlay, { clusterFilter: 'defects' }), /signals-clusters-cut/);
  // Counts that are not whole numbers are not the server's: the list is counted instead.
  assert.equal(signalsData({ clusterStages: { play: -1, waiting: 0, decided: 0 } }).clusterStages, null);
  assert.equal(signalsData({ clusterStages: { play: 1, waiting: 2 } }).clusterStages, null);

  // Whole list: same numbers as before and no notice.
  const whole = view.renderClusters(signalsData({ clusters, clusterTotals: { all: 200, needs: 136, defects: 64 } }), {});
  assert.match(whole, /<span>Todos<\/span><span class="num">200<\/span><\/button>/);
  assert.doesNotMatch(whole, /signals-clusters-cut/);
  // An older server sends no totals: the list is counted, as it was.
  const legacy = view.renderClusters(signalsData({ clusters }), { clusterFilter: 'defects' });
  assert.match(legacy, /<span>Prioridad baja<\/span><span class="num">64<\/span><\/button>/);
  assert.match(legacy, /<span>Todos<\/span><span class="num">200<\/span><\/button>/);
  assert.doesNotMatch(legacy, /signals-clusters-cut/);
  assert.match(view.renderClusterFilter({ play: 1, waiting: 2, decided: 3, defects: 81, all: 271 }, 'all'), /aria-label="Etapa del problema, Todos, 271"/);

  // A filter that is empty in the list but not in the store does not claim there are none.
  const beyond = view.renderClusters(signalsData({ clusters: clusters.slice(0, 136), clusterTotals: { all: 150, needs: 136, defects: 14 } }), { clusterFilter: 'defects' });
  assert.match(beyond, /<p class="panel-note filter-empty">Los 14 problemas de «Prioridad baja» no están entre los 136 que se muestran<\/p>/);
  assert.doesNotMatch(beyond, /Ningún problema es/);
});

test('un problema que agotó sus intentos de clasificación lo dice, y el panel ofrece reintentarlos', () => {
  const waiting = view.renderClusterNature(natureCluster({ nature: null, natureSource: null, natureReason: '', researchPriority: 'medium', natureStalled: false }));
  assert.match(waiting, /Cuenta como prioridad media hasta que una búsqueda lo clasifique o lo hagas tú\./);
  const stalled = view.renderClusterNature(natureCluster({ nature: null, natureSource: null, natureReason: '', researchPriority: 'medium', natureAttempts: 2, natureStalled: true }));
  assert.match(stalled, /<p class="nature-reason">No se pudo clasificar y ya no se reintenta solo\. Cuenta como prioridad media hasta que lo clasifiques tú o pidas reintentarlo\.<\/p>/);
  assert.doesNotMatch(stalled, /hasta que una búsqueda lo clasifique/);
  // Only the exact boolean counts, and never on a classified problem.
  assert.doesNotMatch(view.renderClusterNature(natureCluster({ nature: null, natureStalled: 'true' })), /ya no se reintenta solo/);
  assert.doesNotMatch(view.renderClusterNature(natureCluster({ natureStalled: true })), /ya no se reintenta solo/);

  assert.doesNotMatch(view.renderRunPanel(signalsData()), /signals-stalled-note/);
  const note = view.renderRunPanel(signalsData({ classificationStalled: 3 }));
  assert.match(note, /<li id="signals-stalled-note"><span class="num">3<\/span> problemas sin clasificar <button class="text-button" data-action="signals-retry-classification" data-focus-key="signals-retry-classification" >Reintentar<span class="sr-only"> la clasificación<\/span><\/button><\/li>/);
  assert.match(view.renderRunPanel(signalsData({ classificationStalled: 1 })), /id="signals-stalled-note"><span class="num">1<\/span> problema sin clasificar /);
  // Not while a search runs or the request is on its way.
  assert.match(view.renderRunPanel(signalsData({ classificationStalled: 3, running: true })), /data-action="signals-retry-classification"[^>]* disabled>/);
  assert.match(view.renderRunPanel(signalsData({ classificationStalled: 3 }), { busy: new Set(['signals:retry-classification']) }), /data-action="signals-retry-classification"[^>]* disabled>Reintentando…/);
});

// ---- Assay (2026-11-14): the sieve, the stamp of a quote and reclassification ---------------

test('normalizeSignals solo acepta totales de la criba coherentes y distingue qué está corriendo', () => {
  const funnel = { items: 827, itemsPending: 0, itemsIrrelevant: 137, itemsError: 1, signals: 689, signalsUnclustered: 0 };
  // A server from before the third version of the rules sends no count of problems: both stay unknown.
  assert.deepEqual(view.normalizeSignals({ funnel }).funnel, { ...funnel, problems: null, problemsOwnerOnly: null });
  assert.deepEqual(view.normalizeSignals({ funnel: { ...funnel, problems: 271, problemsOwnerOnly: 12 } }).funnel, { ...funnel, problems: 271, problemsOwnerOnly: 12 });
  for (const [problems, problemsOwnerOnly] of [[271, 272], [-1, 0], [271, '12'], [undefined, 12], [2.5, 1]]) {
    assert.deepEqual(view.normalizeSignals({ funnel: { ...funnel, problems, problemsOwnerOnly } }).funnel, { ...funnel, problems: null, problemsOwnerOnly: null });
  }
  for (const odd of [undefined, null, 'x', [], {}, { items: 10 }, { ...funnel, signals: 900 }, { ...funnel, itemsIrrelevant: 500 }, { ...funnel, signalsUnclustered: 700 },
    { ...funnel, items: -1 }, { ...funnel, items: 827.5 }, { ...funnel, signals: '689' }]) {
    assert.equal(view.normalizeSignals({ funnel: odd }).funnel, null, JSON.stringify(odd));
  }
  assert.equal(view.normalizeSignals({ running: true, runningKind: 'reclassify' }).runningKind, 'reclassify');
  for (const kind of ['search', undefined, null, HOSTILE, 7]) assert.equal(view.normalizeSignals({ running: true, runningKind: kind }).runningKind, 'search');
  // Nothing runs: the kind is not carried over, whatever the answer says.
  assert.equal(view.normalizeSignals({ running: false, runningKind: 'reclassify' }).runningKind, null);
});

test('cada cita lleva el sello de su fuente con la fecha y un número de registro estable', () => {
  const markup = view.renderQuote(quote({ id: '0e8cae0c-ada1-4955-b401-636612ede0dd' }), { nicheName: 'Turnos <b>' });
  assert.match(markup, /<figcaption><span class="provenance"><span class="stamp">App Store<time>2 nov 2026<\/time><\/span><span class="registry"><span class="sr-only">Registro <\/span><span aria-hidden="true">n\.º <\/span>0E8CAE<\/span><\/span><span class="quote-origin"><span>Cita literal<\/span><span>Turnos &lt;b&gt;<\/span><a href=/);
  // The same signal always gets the same number; without a date the stamp carries the source alone.
  assert.equal(view.renderQuote(quote({ id: '0e8cae0c-ada1-4955-b401-636612ede0dd' })), view.renderQuote(quote({ id: '0e8cae0c-ada1-4955-b401-636612ede0dd' })));
  assert.match(view.renderQuote(quote({ publishedAt: undefined })), /<span class="stamp">App Store<\/span><span class="registry">/);
  for (const publishedAt of ['ayer', -5, Number.NaN, {}]) assert.doesNotMatch(view.renderQuote(quote({ publishedAt })), /<time>/);
  for (const id of [undefined, null, 7, {}, '', '!!!']) assert.doesNotMatch(view.renderQuote(quote({ id })), /class="registry"/);
  const hostile = view.renderQuote(quote({ id: `"><img src=x onerror=alert(1)>`, source: HOSTILE }));
  assertInert(hostile);
  assert.match(hostile, /<span aria-hidden="true">n\.º <\/span>IMGSRC<\/span>/);
});

test('«Reclasificar» dice lo que cuesta antes de gastar, cuántos problemas revisa y por qué no puede', () => {
  const clusters = [natureCluster({ id: 'c1' }), natureCluster({ id: 'c2', natureSource: 'owner' }), natureCluster({ id: 'c3', nature: null, natureSource: null, researchPriority: 'medium' })];
  const classificationPlan=reviewPlan({pending:1,stale:7,all:13,inactive:3,manual:1,
    reasons:{evidence:1,rules:2,uncertain:3,conflict:1},estimates:{pending:.002,stale:.14,all:.21,includingInactive:.31}});
  const data=signalsData({clusters,classificationPlan});
  assert.deepEqual(view.reclassifyPlan(data),{scope:'pending',count:1,estimate:.002,blockedReason:null,outdated:false,body:{scope:'pending',planToken:'plan-123'}});
  assert.deepEqual(view.reclassifyPlan(data,{scope:'stale'}),{scope:'stale',count:7,estimate:.14,blockedReason:null,outdated:false,body:{scope:'stale',planToken:'plan-123'}});
  const menu=view.renderReclassify(data,{});
  assert.match(menu,/^<div class="more-item" role="group" aria-labelledby="signals-reclassify-title"><h3 id="signals-reclassify-title">Reclasificar<\/h3>/);
  assert.match(menu,/Nichos activos · 1 corrección manual protegida.*Presupuesto de investigación\. La estimación no incluye la comprobación de oportunidades\./);
  assert.match(menu,/1 problema · Estimación menos de <span class="num">0,01<\/span> USD.*Sin categoría o responsable.*class="button primary" data-action="signals-reclassify"[^>]+data-plan-token="plan-123" aria-describedby="signals-reclassify-scope signals-reclassify-cost" >Clasificar pendientes/s);
  assert.match(menu,/7 problemas · Estimación <span class="num">0,14<\/span> USD.*1 con evidencia nueva.*2 por cambio de reglas.*3 dudas.*1 contradicción.*data-action="signals-reclassify-stale"[^>]* >Revisar desactualizadas/s);
  assert.match(menu,/data-focus-key="reclassify-advanced">Reclasificar todo.*Incluir 3 problemas de nichos inactivos.*id="signals-reclassify-active-count">13 problemas · Estimación <span class="num">0,21.*id="signals-reclassify-all-count" hidden>16 problemas · Estimación <span class="num">0,31.*id="signals-reclassify-confirm".*data-action="signals-reclassify-all"[^>]+ disabled>/s);
  assert.doesNotMatch(menu,/<details[^>]* open|<input[^>]* checked/);
  assert.ok(menu.indexOf('id="signals-reclassify-cost"') < menu.indexOf('data-action="signals-reclassify"'));
  assert.match(view.renderRunPanel(data, {}), /<details class="menu end" data-evidence="menu:more">.*data-action="signals-reclassify"/s);
  assert.doesNotMatch(view.renderClusters(data, {}), /data-action="signals-reclassify"|data-evidence="menu:more"/);
  assert.doesNotMatch(view.renderClusters(signalsData(), {}), /signals-reclassify|menu:reclassify/);

  const owned = signalsData({clusters:[natureCluster({natureSource:'owner'})],classificationPlan:reviewPlan({all:0,pending:0,manual:1})});
  assert.equal(view.reclassifyPlan(owned).body,null);
  assert.match(view.renderReclassify(owned,{}),/Nada que reclasificar: todos los problemas los clasificaste tú\..*data-action="signals-reclassify"[^>]* disabled>/s);
  const empty=signalsData({classificationPlan:reviewPlan({all:0,pending:0})});
  assert.equal(view.reclassifyPlan(empty).blockedReason,'Aún no hay problemas que reclasificar.');
  const stale=signalsData({classificationPlan:{...classificationPlan,pending:0}});
  assert.equal(view.reclassifyPlan(stale).body,null);
  assert.match(view.renderReclassify(stale),/data-action="signals-reclassify"[^>]* disabled>.*class="button primary" data-action="signals-reclassify-stale"/s);
  const unknown=signalsData({classificationPlan:reviewPlan({estimates:{pending:null,stale:null,all:null,includingInactive:null}})});
  assert.match(view.renderReclassify(unknown),/2 problemas · Sin estimación/);
  assert.doesNotMatch(view.renderReclassify(unknown),/ USD|signals-reclassify-inactive/);

  const reason = 'Falta la clave de API <b>de Claude</b>.';
  const noClaude = signalsData({ clusters, claude: { available: false, reason } });
  assert.equal(view.reclassifyPlan(noClaude).blockedReason, reason);
  const blocked = view.renderReclassify(noClaude, {});
  assert.match(blocked, /<p class="run-note blocked" id="signals-reclassify-note">Falta la clave de API &lt;b&gt;de Claude&lt;\/b&gt;\. <button class="text-button" data-action="settings" data-focus-key="reclassify-settings">Abrir configuración<\/button><\/p>.*data-action="signals-reclassify"[^>]* disabled>/s);
  assertInert(blocked);
  assert.equal(view.reclassifyPlan(signalsData({ clusters, claude: { available: false } })).blockedReason, 'El modelo no está disponible. Revisa la configuración.');
  // One job at a time: a search blocks it, and its own run shows as work in progress, not as a refusal.
  assert.equal(view.reclassifyPlan(signalsData({ clusters, running: true })).blockedReason, 'Hay una búsqueda en curso.');
  assert.match(view.renderReclassify(signalsData({ clusters, running: true }), {}), /Hay una búsqueda en curso\..*data-action="signals-reclassify"[^>]* disabled>.*Clasificar pendientes/s);
  const own = view.renderReclassify(signalsData({ clusters, running: true, runningKind: 'reclassify' }), {});
  assert.match(own, /<button type="button" class="button primary loading" data-action="signals-reclassify"[^>]* disabled>.*Reclasificando…<\/button>/s);
  // That it is at work is said once, in the row of the search, where the eye already is.
  assert.match(view.renderRunPanel(signalsData({ clusters, running: true, runningKind: 'reclassify' })), /<p class="run-plan running" id="signals-run-note"><span class="progress" aria-hidden="true"><\/span><span>Reclasificación en curso\.<\/span><\/p>/);
  assert.doesNotMatch(menu, /en curso/);
  // Its button is off for a reason, and the reason is said beside it as for any other: in plain ink, not as a refusal.
  assert.match(own, /<p class="run-note" id="signals-reclassify-note">Hay una reclasificación en curso\.<\/p>.*aria-describedby="signals-reclassify-scope signals-reclassify-cost signals-reclassify-note" disabled>/s);
  assert.match(view.renderReclassify(signalsData({ clusters, running: true }), {}), /<p class="run-note" id="signals-reclassify-note">Hay una búsqueda en curso\.<\/p>/);
  assert.doesNotMatch(own, /run-note blocked|Abrir configuración/);
  assert.match(view.renderReclassify(data, { busy: new Set(['signals:reclassify']) }), /data-action="signals-reclassify"[^>]* disabled>.*Reclasificando…/s);
  // The actual cost is distinct from the estimates. A recorded zero is valid.
  const last = { id: 'r', kind: 'reclassify', finishedAt: 5, status: 'completed', summary: { kind: 'reclassify', costUsd: 0.0241 } };
  assert.match(view.renderReclassify(signalsData({ clusters, runs: [last] }), {}), /Último coste <span class="num">0,02<\/span> USD · Presupuesto de investigación\./);
  assert.match(view.renderReclassify(signalsData({runs:[{...last,summary:{costUsd:0}}]})),/Último coste <span class="num">0,00<\/span> USD/);
  for (const costUsd of [-1, 'x', null, Number.NaN]) assert.doesNotMatch(view.renderReclassify(signalsData({ clusters, runs: [{ ...last, summary: { kind: 'reclassify', costUsd } }] }), {}), /Último coste/);
});

test('la última reclasificación se resume en una línea y no pasa por última búsqueda', () => {
  const search = { id: 's', kind: 'search', finishedAt: Date.UTC(2026, 10, 14, 9), status: 'completed', summary: { signals: 4, itemsBySource: { app_store: 7 }, opportunitiesCreated: 1, costUsd: 0.2 } };
  const summary = { kind: 'reclassify', clustersDue: 271, clustersReviewed: 271, clustersKept: 0, natureChanged: 23, captiveChanged: 36, clustersClassified: 0, priorityRaised: 28, priorityLowered: 10, costUsd: 0.0241, notes: [], errors: [], stopReason: null };
  const reclass = { id: 'r', kind: 'reclassify', finishedAt: Date.UTC(2026, 10, 14, 16, 24), status: 'completed', summary };
  const data = signalsData({ runs: [reclass, search] });
  assert.equal(view.lastSearch(data).id, 's');
  assert.equal(view.lastReclassification(data).id, 'r');
  const panel = view.renderRunPanel(data, { now: NOW });
  assert.match(panel, /<span class="run-label">Última búsqueda<\/span><span>14 nov, 10:00<\/span><\/span><span class="fold-mark"><span class="sr-only">Ver detalle<\/span>/);
  // Reviewed, changes of nature and of «sin alternativa posible», priority up and down, and what it cost.
  // When a search is present, maintenance has its own disclosure inside the same history.
  assert.match(panel, /<div class="run-detail">.*<details class="run-maintenance" data-evidence="run-maintenance"><summary data-focus-key="run-maintenance">Clasificación y uniones.*?<\/summary><div><h3 class="detail-label">Última reclasificación<\/h3><p class="dots"><span>14 nov, 17:24<\/span><span><span class="num">271<\/span> revisados<\/span><span><span class="num">23<\/span> cambian de naturaleza<\/span><span><span class="num">36<\/span> cambian de «sin alternativa posible»<\/span><span>prioridad: <span class="num">28<\/span> suben, <span class="num">10<\/span> bajan<\/span><span><span class="num">0,02<\/span> USD<\/span><\/p><\/div><\/details><\/div><\/details>/s);
  assert.equal((panel.match(/Última reclasificación/g) || []).length, 1);
  // A reclassification is not a search: it is not listed among the earlier ones either.
  assert.doesNotMatch(panel, /Búsquedas anteriores/);
  assert.doesNotMatch(view.renderRunPanel(signalsData({ runs: [search] })), /Última reclasificación/);
  const withoutSearch = view.renderRunPanel(signalsData({ runs: [reclass] }));
  assert.doesNotMatch(withoutSearch, /Última búsqueda|ninguna todavía/);
  assert.match(withoutSearch, /<details class="run-last" data-evidence="run-detail"><summary data-focus-key="run-detail"><span class="fold-mark">Historial de operaciones<svg[^>]*><path d="m9 5 7 7-7 7"\/><\/svg><\/span><\/summary><div class="run-detail"><div><h3 class="detail-label">Última reclasificación<\/h3>/);
  const single = view.renderRunPanel(signalsData({ runs: [{ ...reclass, summary: { ...summary, clustersDue: 1, clustersReviewed: 1, natureChanged: 1, captiveChanged: 1, clustersClassified: 1, priorityRaised: 1, priorityLowered: 1 } }] }));
  assert.match(single, /<span class="num">1<\/span> revisado<\/span><span><span class="num">1<\/span> cambia de naturaleza<\/span><span><span class="num">1<\/span> cambia de «sin alternativa posible»<\/span><span><span class="num">1<\/span> clasificado por primera vez<\/span><span>prioridad: <span class="num">1<\/span> sube, <span class="num">1<\/span> baja<\/span>/);
  // A run from before kinds existed that carries the kind only in its summary is still a reclassification.
  assert.equal(view.lastSearch(signalsData({ runs: [{ ...reclass, kind: undefined }, search] })).id, 's');

  // Stopped halfway: what was reviewed out of what was due, what keeps its previous classification, and why.
  const stopReason = 'Reclasificación detenida: <presupuesto> agotado. Lo ya reclasificado se conserva y el resto mantiene su clasificación anterior.';
  const note = 'Reclasificación detenida: 151 problemas no llegaron a revisarse y conservan su clasificación anterior.';
  const stopped = signalsData({ runs: [{ ...reclass, status: 'stopped', summary: { ...summary, clustersReviewed: 120, clustersKept: 151, stopReason, notes: [note] } }, search] });
  const halted = view.renderRunPanel(stopped, { now: NOW });
  assert.match(halted, /<span class="run-state" data-status="stopped">Detenida<\/span><span><span class="num">120<\/span> de <span class="num">271<\/span> revisados<\/span>/);
  assert.match(halted, /<span><span class="num">151<\/span> conservan su clasificación anterior<\/span>/);
  assert.match(halted, /<p class="run-failure" data-status="stopped">Reclasificación detenida: &lt;presupuesto&gt; agotado\. Lo ya reclasificado se conserva y el resto mantiene su clasificación anterior\.<\/p>/);
  assert.match(halted, /mantiene su clasificación anterior\.<\/p><details class="run-diagnostics"[^>]+><summary [^>]+>1 aviso de la reclasificación.*?<\/summary><ul tabindex="0" aria-label="Avisos de la reclasificación"><li>Reclasificación detenida: 151 problemas no llegaron a revisarse y conservan su clasificación anterior\.<\/li><\/ul><\/details><\/div>/);
  // The search above it completed: nothing is said outside the fold.
  assert.doesNotMatch(halted, /id="signals-run-failure"/);
  assertInert(halted);
  // A failure outside the pipeline leaves no counts: nothing is said to have been reviewed.
  const failed = view.renderRunPanel(signalsData({ runs: [{ id: 'f', kind: 'reclassify', finishedAt: Date.UTC(2026, 10, 14, 16, 24), status: 'failed', summary: { kind: 'reclassify', status: 'failed', errors: ['La reclasificación falló: <motivo>.'], notes: [], costUsd: 0 } }, search] }), { now: NOW });
  assert.match(failed, /<h3 class="detail-label">Última reclasificación<\/h3><p class="dots"><span>14 nov, 17:24<\/span><span class="run-state" data-status="failed">Fallida<\/span><span><span class="num">0,00<\/span> USD<\/span><\/p><p class="run-failure" data-status="failed">La reclasificación falló: &lt;motivo&gt;\.<\/p><\/div>/);
  // The reason is said once: the detail does not repeat the line that is already in sight.
  assert.doesNotMatch(failed, /revisado|cambian de naturaleza|falló: &lt;motivo&gt;\.<\/p><ul>/);
  // The last search keeps counting as the last search.
  assert.match(failed, /<span class="run-label">Última búsqueda<\/span><span>14 nov, 10:00<\/span>/);

  // What to say when the job ends depends on what it was doing.
  assert.deepEqual(view.runOutcome(data, 'reclassify'), { message: 'Reclasificación terminada: 271 problemas revisados, 23 cambian de naturaleza.', error: false });
  assert.deepEqual(view.runOutcome(data), { message: 'Búsqueda terminada: 4 señales y 1 oportunidad nueva.', error: false });
  assert.deepEqual(view.runOutcome(stopped, 'reclassify'), { message: stopReason, error: true });
  assert.deepEqual(view.runOutcome(signalsData({ runs: [{ ...reclass, status: 'failed', summary: null }] }), 'reclassify'), { message: 'La reclasificación falló.', error: true });
  assert.deepEqual(view.runOutcome(signalsData({ runs: [search] }), 'reclassify'), { message: 'Reclasificación terminada.', error: false });
  assert.doesNotThrow(() => view.renderRunPanel(signalsData({ runs: [{ id: 5, kind: 'reclassify', summary: 'x', status: {}, finishedAt: 'ayer' }, { kind: HOSTILE, summary: { kind: 'reclassify', clustersReviewed: HOSTILE, notes: HOSTILE } }] })));
});

test('un rótulo seguido de dos puntos no arrastra la puntuación que traía', () => {
  const body = view.renderLabBody({
    cast: [{ role: 'Persona mayor.', description: 'No se aclara con el registro' }, { role: `Guía ${HOSTILE}:`, description: 'Acompaña por videollamada' }],
    week: [
      { day: 'Martes', moment: 'Tarde, primer uso con la guía.', whatHappens: 'La videollamada se corta' },
      { day: 'Jueves', moment: 'Mañana:', whatHappens: 'Vuelve a intentarlo' },
      { moment: ' .;, ', whatHappens: 'Sin día ni momento legibles' },
    ],
    objections: [{ role: 'Familiar cuidador;', objection: 'No tengo tiempo', severity: 'high' }, { role: '...', objection: 'Sin rol' }],
  }, []);
  assert.match(body, /<strong>Martes · Tarde, primer uso con la guía<\/strong>: La videollamada se corta/);
  assert.match(body, /<strong>Jueves · Mañana<\/strong>: Vuelve a intentarlo/);
  // A label that was nothing but punctuation falls back to its default instead of an empty heading.
  assert.match(body, /<strong>Momento<\/strong>: Sin día ni momento legibles/);
  assert.match(body, /<strong>Persona mayor<\/strong>: No se aclara con el registro/);
  assert.match(body, /<strong>Familiar cuidador<\/strong>: No tengo tiempo/);
  assert.match(body, /<span class="severity medium">Media<\/span> Sin rol<\/li>/);
  assert.ok(body.includes(`<strong>Guía ${ESCAPED}</strong>: Acompaña por videollamada`));
  assert.doesNotMatch(body.replace(/&[a-z#0-9]+;/g, 'x'), /[.:;,]<\/strong>:|<strong><\/strong>/);
  assertInert(body);
  const idea = view.renderIdeaBody({ differentiation: [{ alternative: 'Cl@ve PIN.', weakness: 'Caduca enseguida' }, { alternative: ':', angle: 'Acompañar' }] });
  assert.match(idea, /<li><strong>Cl@ve PIN<\/strong>: Caduca enseguida<\/li>/);
  assert.match(idea, /<li><strong>Alternativa<\/strong> <span class="stage-angle">Ángulo: Acompañar<\/span><\/li>/);
  // Punctuation inside a label is part of it and stays.
  assert.match(view.renderLabBody({ week: [{ day: 'Lunes', moment: 'A las 9:30, en casa', whatHappens: 'Abre la app' }] }, []), /<strong>Lunes · A las 9:30, en casa<\/strong>: Abre la app/);
});

test('una cita con énfasis de markdown se muestra sin los asteriscos', () => {
  const html = view.renderQuote({ id: 'q1', quote: 'está fijado en **0,19 euros por kilómetro**, insuficiente', source: 'web', verification: 'verified' });
  assert.match(html, /«está fijado en 0,19 euros por kilómetro, insuficiente»/);
  assert.doesNotMatch(html, /\*\*/);
});

// ---- Third version of the rules (2026-11-15): who can solve it, proof of demand and Reddit ----

test('quién puede resolverlo se marca junto a la naturaleza con su dibujo; sin decidir no lleva marca', () => {
  const tag = (solver: string, name: string) => new RegExp(`<span class="nature-tag solver ${solver}"><svg[^>]*>.*?</svg>${name}</span>`);
  const reachable = view.renderClusterNature(natureCluster({ nature: 'unmet_need', solver: 'third_party', researchPriority: 'high' }));
  assert.match(reachable, tag('third_party', 'Abordable'));
  const owned = view.renderClusterNature(natureCluster({ nature: 'unmet_need', captive: true, solver: 'owner_only', researchPriority: 'low' }));
  // The nature first, then who can solve it, then the captive mark: three facts, each with its own drawing.
  assert.match(owned, /<span class="nature-tag unmet_need">.*Necesidad sin cubrir<\/span><span class="nature-tag solver owner_only">.*Solo lo arregla su dueño<\/span><span class="nature-tag captive">.*Sin alternativa posible<\/span>/s);
  assert.equal((owned.match(/<svg/g) || []).length, 3);
  for (const undecided of [null, undefined, '', 'OWNER_ONLY', HOSTILE, 1, true, {}]) {
    const markup = view.renderClusterNature(natureCluster({ solver: undecided }));
    assert.doesNotMatch(markup, /nature-tag solver|Abordable|Solo lo arregla su dueño/, String(undecided));
    assertInert(markup);
  }
  assert.equal(view.solverLabel('third_party'), 'Abordable');assert.equal(view.solverLabel('owner_only'), 'Solo lo arregla su dueño');
  for (const odd of [null, undefined, 'x', 7]) assert.equal(view.solverLabel(odd), '');
  assert.deepEqual(view.SOLVER_OPTIONS.map(([value]: [string, string]) => value), ['third_party', 'owner_only']);

  // The row of a problem, the row of a card and the card under review all carry it.
  const data = signalsData({ clusters: [natureCluster({ solver: 'owner_only' })] });
  assert.match(view.renderCluster(data.clusters[0], data, {}), /<span class="row-nature"><span class="sr-only">Clasificación: <\/span><span class="nature-tag app_defect">.*<\/span><span class="nature-tag solver owner_only">/s);
  assert.match(view.renderRowNature(realCard({ signalNature: 'missing_feature', captive: false, solver: 'third_party' })), tag('third_party', 'Abordable'));
  assert.match(view.renderOpportunityNature(realCard({ signalNature: 'unmet_need', captive: true, solver: 'owner_only' })), tag('owner_only', 'Solo lo arregla su dueño'));
  // A card saved before the reclassification has no such field, and a synthetic one has no problem behind it.
  assert.doesNotMatch(view.renderRowNature(realCard({ signalNature: 'unmet_need', captive: true })), /nature-tag solver/);
  assert.doesNotMatch(view.renderRowNature({ id: 'x', solver: 'owner_only' }), /nature-tag solver/);
  // A low-priority problem says why it does not pass on its own in the words of its case.
  assert.match(view.renderCluster(data.clusters[0], data, {}), /<p class="panel-note">Solo lo arregla su dueño: no pasa solo a Oportunidades\. Puedes promoverlo tú\.<\/p>/);
  const replaceable = signalsData({ clusters: [natureCluster()] });
  assert.match(view.renderCluster(replaceable.clusters[0], replaceable, {}), /<p class="panel-note">Es un fallo de app o de precio: no pasa solo a Oportunidades\. Puedes promoverlo tú\.<\/p>/);
});

test('«Prioridad baja» desglosa en su lista lo que solo arregla su dueño y los fallos de apps sustituibles', () => {
  assert.equal(view.lowPriorityBreakdown(81, 12), '12 que solo arregla su dueño, 69 fallos o precio de apps sustituibles');
  assert.equal(view.lowPriorityBreakdown(2, 1), '1 que solo arregla su dueño, 1 fallo o precio de una app sustituible');
  // One part alone is named without its figure: the total beside it already is that figure.
  assert.equal(view.lowPriorityBreakdown(9, 9), 'solo los arregla su dueño');
  assert.equal(view.lowPriorityBreakdown(1, 1), 'solo lo arregla su dueño');
  assert.equal(view.lowPriorityBreakdown(91, 0), 'fallos o precio de apps sustituibles');
  assert.equal(view.lowPriorityBreakdown(1, 0), 'fallo o precio de una app sustituible');
  for (const [total, ownerOnly] of [[0, 0], [5, 6], [5, null], [null, 2], [5, -1], [5.5, 1], ['5', '1']]) assert.equal(view.lowPriorityBreakdown(total as any, ownerOnly as any), '', `${String(total)} / ${String(ownerOnly)}`);

  const clusters = [
    natureCluster({ id: 'd1' }), natureCluster({ id: 'd2', nature: 'pricing' }),
    natureCluster({ id: 'o1', nature: 'unmet_need', captive: true, solver: 'owner_only' }),
    natureCluster({ id: 'n1', nature: 'unmet_need', solver: 'third_party', researchPriority: 'high' }),
  ];
  const counted = signalsData({ clusters, clusterTotals: { all: 4, needs: 1, defects: 3, ownerOnly: 1, solverPending: 2 } });
  // Under the tab only the split is said: the tab right above already carries the total.
  const line = /<p class="panel-note filter-breakdown" id="signals-low-priority">1 que solo arregla su dueño, 2 fallos o precio de apps sustituibles<\/p>/;
  const out = view.renderClusters(counted, { clusterFilter: 'defects' });
  assert.match(out, line);
  // The line belongs to the list it describes: it sits between the bar and the rows, and the other filters do not carry it.
  assert.ok(out.indexOf('signals-low-priority') > out.indexOf('class="table-bar"') && out.indexOf('signals-low-priority') < out.indexOf('class="assay-head"'));
  for (const clusterFilter of ['needs', 'all', undefined]) assert.doesNotMatch(view.renderClusters(counted, { clusterFilter }), /signals-low-priority/);
  // An older server sends no split: the whole list is counted; a capped one cannot be, and then nothing is said.
  assert.match(view.renderClusters(signalsData({ clusters }), { clusterFilter: 'defects' }), line);
  assert.match(view.renderClusters(signalsData({ clusters, clusterTotals: { all: 4, needs: 1, defects: 3 } }), { clusterFilter: 'defects' }), line);
  assert.doesNotMatch(view.renderClusters(signalsData({ clusters, clusterTotals: { all: 271, needs: 180, defects: 91 } }), { clusterFilter: 'defects' }), /signals-low-priority/);
  // The count of the funnel stands in when the totals of the filter bring none.
  const funnel = { items: 20, itemsPending: 0, itemsIrrelevant: 8, itemsError: 0, signals: 12, signalsUnclustered: 0, problems: 271, problemsOwnerOnly: 40 };
  assert.match(view.renderClusters(signalsData({ clusters, funnel, clusterTotals: { all: 271, needs: 180, defects: 91 } }), { clusterFilter: 'defects' }), /id="signals-low-priority">40 que solo arregla su dueño, 51 fallos o precio de apps sustituibles<\/p>/);
  // The state of today's database: 91 in low priority and none decided yet. The figure of the tab is not said again.
  const today = view.renderClusters(signalsData({ clusters, clusterTotals: { all: 271, needs: 180, defects: 91, ownerOnly: 0, solverPending: 271 } }), { clusterFilter: 'defects' });
  assert.match(today, /<p class="panel-note filter-breakdown" id="signals-low-priority">Fallos o precio de apps sustituibles<\/p>/);
  assert.doesNotMatch(today, /91 de prioridad baja|91 fallos/);
  // The old names are gone from the view.
  const whole = view.renderSignalsView(counted, { opportunities: [], clusterFilter: 'defects' });
  assert.doesNotMatch(whole, /Necesidades y huecos|Fallos y precio|fallos y precio/);
});

test('la prueba de demanda dice cuántas citas piden una herramienta y cuántas cuentan un apaño, y calla si no hay', () => {
  assert.equal(view.renderDemand({ requestCount: 3, workaroundCount: 2 }), '<span class="demand">3 piden una herramienta · 2 con apaño propio</span>');
  assert.equal(view.renderDemand({ requestCount: 1, workaroundCount: 1 }), '<span class="demand">1 pide una herramienta · 1 con apaño propio</span>');
  assert.equal(view.renderDemand({ requestCount: 12500, workaroundCount: 0 }), '<span class="demand">12.500 piden una herramienta</span>');
  assert.equal(view.renderDemand({ requestCount: 0, workaroundCount: 4 }), '<span class="demand">4 con apaño propio</span>');
  for (const none of [null, undefined, 'x', {}, { requestCount: 0, workaroundCount: 0 }, { requestCount: -2, workaroundCount: 'x' }, { requestCount: HOSTILE, workaroundCount: NaN }]) assert.equal(view.renderDemand(none as any), '', JSON.stringify(none));

  // In the row of a problem it follows the stamp and the niche.
  const data = signalsData({ clusters: [natureCluster({ nature: 'unmet_need', researchPriority: 'high', requestCount: 2, workaroundCount: 1 }), natureCluster({ id: 'sin', requestCount: 0, workaroundCount: 0 })] });
  assert.match(view.renderCluster(data.clusters[0], data, {}), /<span>Turnos<\/span><span class="demand">2 piden una herramienta · 1 con apaño propio<\/span><\/span>/);
  assert.doesNotMatch(view.renderCluster(data.clusters[1], data, {}), /class="demand"/);
  // In the row of a card it comes from the problem behind it, which the caller hands in; a synthetic card has none.
  assert.match(view.renderRowLead(realCard(), { demand: data.clusters[0] }), /<span>2 citas · 2 orígenes<\/span><span class="demand">2 piden una herramienta · 1 con apaño propio<\/span><\/span>$/);
  assert.doesNotMatch(view.renderRowLead(realCard()), /class="demand"/);
  assert.doesNotMatch(view.renderRowLead(realCard(), { demand: null }), /class="demand"/);
  assert.doesNotMatch(view.renderRowLead({ id: 'x', title: 'Sintética', problem: 'Hipótesis' }, { demand: data.clusters[0] }), /class="demand"/);
});

test('la última reclasificación cuenta cuántos problemas pasan a «solo lo arregla su dueño»', () => {
  const summary = { kind: 'reclassify', clustersDue: 271, clustersReviewed: 271, clustersKept: 0, natureChanged: 14, captiveChanged: 3, clustersClassified: 0, priorityRaised: 2, priorityLowered: 88,
    solverDecided: 271, ownerOnly: 86, costUsd: 0.31, notes: [], errors: [], stopReason: null };
  const run = (extra: Record<string, unknown> = {}) => ({ id: 'r', kind: 'reclassify', startedAt: 1, finishedAt: 2, status: 'completed', summary: { ...summary, ...extra } });
  const log = view.renderRunPanel(signalsData({ runs: [run()] }));
  assert.match(log, /<h3 class="detail-label">Última reclasificación<\/h3>.*<span><span class="num">3<\/span> cambian de «sin alternativa posible»<\/span><span><span class="num">86<\/span> pasan a «solo lo arregla su dueño»<\/span><span>prioridad: <span class="num">2<\/span> suben, <span class="num">88<\/span> bajan<\/span>/s);
  assert.match(view.renderRunPanel(signalsData({ runs: [run({ ownerOnly: 1 })] })), /<span><span class="num">1<\/span> pasa a «solo lo arregla su dueño»<\/span>/);
  // None is a result too; a reclassification from before these rules has no such count and says nothing.
  assert.match(view.renderRunPanel(signalsData({ runs: [run({ ownerOnly: 0 })] })), /<span><span class="num">0<\/span> pasan a «solo lo arregla su dueño»<\/span>/);
  for (const ownerOnly of [undefined, null, -1, 'x', 2.5]) assert.doesNotMatch(view.renderRunPanel(signalsData({ runs: [run({ ownerOnly })] })), /solo lo arregla su dueño/, String(ownerOnly));
  // The news of a reclassification that just ended says it too, when there is something to say.
  assert.deepEqual(view.runOutcome(signalsData({ runs: [run()] }), 'reclassify'), { message: 'Reclasificación terminada: 271 problemas revisados, 14 cambian de naturaleza y 86 pasan a «solo lo arregla su dueño».', error: false });
  assert.equal(view.runOutcome(signalsData({ runs: [run({ ownerOnly: 1 })] }), 'reclassify').message, 'Reclasificación terminada: 271 problemas revisados, 14 cambian de naturaleza y 1 pasa a «solo lo arregla su dueño».');
  assert.equal(view.runOutcome(signalsData({ runs: [run({ ownerOnly: 0 })] }), 'reclassify').message, 'Reclasificación terminada: 271 problemas revisados, 14 cambian de naturaleza.');
});

test('Reddit es una fuente más: sin credenciales sale deshabilitada con su motivo y un enlace a Configuración', () => {
  const free = { available: true, reason: null };
  const reason = 'Faltan el identificador y el secreto de tu aplicación de Reddit.';
  const without = signalsData({ sources: { app_store: free, hacker_news: free, web_scout: free, reddit: { available: false, reason }, manual: free } });
  assert.deepEqual(view.RUN_SOURCES, ['app_store', 'hacker_news', 'stack_exchange', 'web_scout', 'reddit', 'github_issues', 'discourse']);
  assert.deepEqual(without.sources.reddit, { available: false, reason });
  const panel = view.renderRunPanel(without);
  // Unchecked and disabled, with the server's reason where the description would go and the way to fix it right under it.
  assert.match(panel, /<label class="check-option"><input type="checkbox" data-run-source="reddit" data-focus-key="run-source:reddit"\s+disabled><span>Reddit<small>Faltan el identificador y el secreto de tu aplicación de Reddit\.<\/small><\/span><\/label><p class="check-follow"><button class="text-button" data-action="settings" data-settings-focus="reddit" data-focus-key="run-source:reddit:settings">Abrir configuración<\/button><\/p>/);
  // The button is not inside the label: a label holds one control.
  assert.doesNotMatch(panel, /<label[^>]*>(?:(?!<\/label>).)*<button/s);
  assert.match(panel, /id="signals-run-note"><span>3 fuentes<\/span>/);
  // A source that cannot run never travels, even if it is still marked from before.
  assert.deepEqual(view.runPlan(without, { sources: ['app_store', 'reddit'] }).body.sources, ['app_store']);
  assert.equal(view.runPlan(without, { sources: ['reddit'] }).blockedReason, 'Elige al menos una fuente, o pega una queja para analizarla.');

  const withReddit = signalsData({ sources: { app_store: free, hacker_news: free, web_scout: free, reddit: free, manual: free } });
  const ready = view.renderRunPanel(withReddit);
  assert.match(ready, /<input type="checkbox" data-run-source="reddit" data-focus-key="run-source:reddit" checked ><span>Reddit<small>Publicaciones del último año<\/small><\/span><\/label><\/div>/);
  assert.doesNotMatch(ready, /check-follow|data-settings-focus/);
  assert.match(ready, /id="signals-run-note"><span>4 fuentes<\/span>/);
  assert.deepEqual(view.runPlan(withReddit).body.sources, ['app_store', 'hacker_news', 'web_scout', 'reddit']);
  assert.match(view.renderRunPanel(withReddit, { sources: ['reddit', 'hacker_news'] }), /id="signals-run-note"><span>2 fuentes<\/span>/);
  assertInert(view.renderRunPanel(signalsData({ sources: { app_store: free, hacker_news: free, web_scout: free, reddit: { available: false, reason: HOSTILE }, manual: free } })));

  // A quote from Reddit carries its stamp, and the log of a search counts its items like those of any source.
  assert.equal(view.sourceLabel('reddit'), 'Reddit');
  const stamped = view.renderQuote(quote({ id: 'r1', source: 'reddit', url: 'https://www.reddit.com/r/spain/comments/abc123/alguna_app/', originKey: `reddit:${'a'.repeat(64)}` }));
  assert.match(stamped, /<span class="stamp">Reddit<time>2 nov 2026<\/time><\/span>/);
  assert.match(stamped, /href="https:\/\/www\.reddit\.com\/r\/spain\/comments\/abc123\/alguna_app\/"/);
  const searched = view.renderRunPanel(signalsData({ runs: [{ id: 'r', status: 'completed', finishedAt: 5, summary: { itemsBySource: { app_store: 4, hacker_news: 0, web_scout: 2, reddit: 7, manual: 0 }, signals: 3 } }] }));
  assert.deepEqual(runFields(searched), [['Descargas', '13'], ['App Store', '4'], ['Explorador web', '2'], ['Reddit', '7']]);
  // A niche says how many queries it has for Reddit, and a niche from before the source has none.
  assert.match(view.renderNiches(signalsData({ niches: [niche({ redditQueries: ['"alguna app para"', 'subreddit:spain turnos'] })] })), /App Store <span class="num">1<\/span>, Reddit <span class="num">2<\/span>, Web <span class="num">1<\/span>/);
  assert.doesNotMatch(view.renderNiches(signalsData({ niches: [niche()] })), /Reddit/);
});

test('cuando el informe dice que no es abordable, la ficha lo dice una vez con el motivo del informe', () => {
  const reason = `Lo que falla es la cita previa de la Seguridad Social ${HOSTILE}`;
  const card = realCard({ research: report({ recommendation: 'insufficient_evidence', addressable: false, addressableReason: reason }) });
  const notice = view.renderAddressableNotice(card);
  assert.ok(notice.startsWith('<p class="panel-note owner-only-note" id="addressable-note:signal-1"><svg'));
  assert.ok(notice.includes(`<span><strong>El informe indica que solo lo arregla su dueño</strong> · Lo que falla es la cita previa de la Seguridad Social ${ESCAPED}</span></p>`));
  assertInert(notice);
  assert.equal(view.unaddressable(card), true);
  // Without a reason the conclusion still stands; when the report had proposed to explore, the card says what was held back.
  assert.match(view.renderAddressableNotice(realCard({ research: report({ addressable: false, addressableReason: '' }) })), /<span><strong>El informe indica que solo lo arregla su dueño<\/strong><\/span><\/p>$/);
  assert.match(view.renderAddressableNotice(realCard({ research: report({ recommendation: 'insufficient_evidence', addressable: false, addressableReason: 'Es su tarifa.', exploreWithheld: true }) })),
    /<strong>El informe indica que solo lo arregla su dueño<\/strong> · Es su tarifa\. · Exploración desaconsejada<\/span>/);
  // Addressable, not answered, an older report, no report, or a synthetic card: nothing is shown.
  for (const research of [report({ addressable: true, addressableReason: 'Se puede llevar fuera.' }), report(), report({ addressable: 'false' }), report({ addressable: null }), undefined, null, 'x']) {
    assert.equal(view.renderAddressableNotice(realCard({ research })), '', JSON.stringify(research)?.slice(0, 60));
    assert.equal(view.unaddressable(realCard({ research })), false);
  }
  assert.equal(view.renderAddressableNotice({ id: 'sintetica', research: report({ addressable: false, addressableReason: 'x' }) }), '');
  for (const gone of [null, undefined, 'x']) assert.equal(view.renderAddressableNotice(gone as any), '');
  // The report itself does not repeat it: the notice is the one place.
  assert.doesNotMatch(view.renderResearchReport(card.research, 'Evidencia insuficiente', { real: true }), /solo lo arregla su dueño/);
});

// ---- Corrections after the two reviews of the solver rules (2026-11-15) -------

test('«Para explorar» exige respaldo vigente y prioridad suficiente', () => {
  const supported = report({ assessment: 'supported' });
  const cards = [
    realCard({ id: 'clave', signalNature: 'unmet_need', captive: true, researchPriority: 'high', status: 'researched', research: supported }),
    realCard({ id: 'citas', signalNature: 'unmet_need', captive: true, researchPriority: 'high', status: 'researched', research: supported }),
    realCard({ id: 'cuadrante', signalNature: 'unmet_need', captive: false, solver: 'third_party', researchPriority: 'high', status: 'researched', research: supported }),
    realCard({ id: 'resuelta', research: report({ recommendation: 'resolved', assessment: 'supported' }) }),
    realCard({ id: 'provisional', research: report({ assessment: 'provisional' }) }),
    realCard({ id: 'legacy', research: report() }),
    realCard({ id: 'reabierta', reviewRequired: true, research: supported }),
  ];
  assert.deepEqual(cards.filter(view.hasExplorableReport).map(card => card.id), ['clave', 'citas', 'cuadrante']);
  // A reclassification updates priority without removing the stored report.
  const after = cards.map(card => ['clave', 'citas'].includes(card.id as string) ? { ...card, solver: 'owner_only', researchPriority: 'low' } : card);
  const defect = realCard({ id: 'fallo', signalNature: 'app_defect', captive: false, researchPriority: 'low', research: supported });
  const changed = [...after, defect];
  assert.deepEqual(changed.filter(view.hasExplorableReport).map(card => card.id), ['cuadrante']);
  assert.equal(view.hasExplorableReport(realCard({ research: supported })), true);
  assert.equal(view.hasExplorableReport(realCard()), false);
});

test('mientras haya problemas sin revisar con las reglas nuevas, Señales lo dice bajo las pestañas y lleva al menú que dice el coste', () => {
  const clusters = [natureCluster({ id: 'c1', nature: 'unmet_need', researchPriority: 'high' }), natureCluster({ id: 'c2' }), natureCluster({ id: 'c3', natureSource: 'owner' })];
  const pending = signalsData({ clusters, clusterTotals: { all: 271, needs: 180, defects: 91, ownerOnly: 0, solverPending: 271 } });
  const markup = view.renderClusters(pending, {});
  // The tabs say where a problem stands and never borrow the word of the mark.
  assert.match(markup, /<span>Para revisar<\/span><span class="num">1<\/span>.*<span>Prioridad baja<\/span><span class="num">91<\/span>.*<span>Todos<\/span><span class="num">271<\/span>/s);
  assert.doesNotMatch(markup, /Abordables|Fuera de alcance/);
  assert.match(markup, /<p class="panel-note filter-pending" id="signals-solver-pending">271 problemas sin revisar con las reglas nuevas: cuentan como abordables hasta que reclasifiques\. <button class="text-button" data-action="signals-open-reclassify" data-opens-menu="menu:more" data-focus-key="solver-pending-reclassify">Reclasificar<\/button><\/p>/);
  // It never spends by itself: the button opens the menu, and the menu says the cost before its own button.
  assert.doesNotMatch(markup.match(/<p class="panel-note filter-pending".*?<\/p>/s)![0], /data-action="signals-reclassify"/);
  assert.ok(markup.indexOf('id="signals-solver-pending"') > markup.indexOf('class="table-bar"') && markup.indexOf('id="signals-solver-pending"') < markup.indexOf('class="assay-head"'));
  assert.match(view.renderClusters(signalsData({ clusters: clusters.slice(1) }), { clusterFilter: 'all' }), /id="signals-solver-pending">1 problema sin revisar con las reglas nuevas: cuenta como abordable hasta que reclasifiques\./);
  // Nothing pending, nothing said: every problem carries who can solve it, or the owner classified it.
  const done = signalsData({ clusters: clusters.map(cluster => ({ ...cluster, solver: 'third_party' })) });
  assert.doesNotMatch(view.renderClusters(done, { clusterFilter: 'all' }), /signals-solver-pending/);
  assert.doesNotMatch(view.renderClusters(signalsData({ clusters: [clusters[2]] }), { clusterFilter: 'all' }), /signals-solver-pending/);
  assert.doesNotMatch(view.renderClusters(signalsData({ clusters, clusterTotals: { all: 271, needs: 180, defects: 91, ownerOnly: 91, solverPending: 0 } }), {}), /signals-solver-pending/);
  assert.doesNotMatch(view.renderSignalsView(signalsData(), {}), /id="signals-solver-pending"/);

  // Oportunidades counts its own: active real-signal cards with a nature and no solver, never one the owner classified.
  const cards = [
    realCard({ id: 'a', signalNature: 'unmet_need', captive: true, researchPriority: 'high' }),
    realCard({ id: 'b', signalNature: 'app_defect', solver: null, researchPriority: 'low' }),
    realCard({ id: 'c', signalNature: 'unmet_need', solver: 'third_party', researchPriority: 'high' }),
    realCard({ id: 'd', signalNature: 'unmet_need', solver: 'owner_only', researchPriority: 'low' }),
    realCard({ id: 'e', signalNature: 'unmet_need', status: 'dismissed' }),
    realCard({ id: 'f' }), realCard({ id: 'g', signalNature: null }),
    { id: 'h', title: 'Sintética', status: 'observing', signalNature: 'unmet_need' },
  ];
  assert.equal(view.unreviewedCards(cards), 2);
  const problems: Record<string, unknown> = { a: natureCluster({ natureSource: 'owner' }), b: natureCluster({ natureSource: 'model' }) };
  assert.equal(view.unreviewedCards(cards, card => problems[card.id] ?? null), 1);
  // The problem already has a solver and its card has not received it yet: it is not pending.
  assert.equal(view.unreviewedCards(cards, () => natureCluster({ solver: 'owner_only' })), 0);
  for (const odd of [null, undefined, 'x', {}, [null, 7, 'x']]) assert.equal(view.unreviewedCards(odd as any), 0);
  assert.equal(view.unreviewedCards(cards, 'x' as any), 2);
});

test('contra un proceso anterior a las reglas nuevas el panel no promete lo que ese proceso no hace: pide reiniciar', () => {
  const clusters = [natureCluster({ id: 'c1' }), natureCluster({ id: 'c2', nature: 'unmet_need', researchPriority: 'high' })];
  const free = { available: true, reason: null };
  // What a process started before the third version of the rules answers: totals without the two new counts,
  // sources without Reddit, problems without solver or demand.
  const old = signalsData({ clusters, clusterTotals: { all: 2, needs: 1, defects: 1 }, sources: { app_store: free, hacker_news: free, web_scout: free, manual: free } });
  assert.deepEqual([old.rulesOutdated, old.redditOutdated], [true, true]);
  const plan = view.reclassifyPlan(old);
  assert.deepEqual([plan.outdated,plan.body,plan.blockedReason],[true,null,'Reinicia Assay para aplicar las reglas nuevas: el proceso en marcha es anterior a ellas.']);
  const menu = view.renderReclassify(old, {});
  // No figure, no cost and no promise: only why the button is off.
  assert.match(menu, /^<div class="more-item"[^>]*><h3 id="signals-reclassify-title">Reclasificar<\/h3>/);
  assert.match(menu, /<\/h3><p class="run-note blocked" id="signals-reclassify-note">Reinicia Assay para aplicar las reglas nuevas: el proceso en marcha es anterior a ellas\.<\/p><div class="run-actions"><button class="button" data-action="signals-reclassify" data-focus-key="signals-reclassify" aria-describedby="signals-reclassify-note" disabled>/);
  assert.doesNotMatch(menu, /por revisar|reglas nuevas, que añaden|Cuesta céntimos|Abrir configuración/);
  assert.doesNotMatch(view.renderClusters(old, {}), /signals-solver-pending/);
  // The restart comes before the key of Claude: configuring it would not make that process apply the rules.
  const noClaude = signalsData({ clusters, clusterTotals: { all: 2, needs: 1, defects: 1 }, claude: { available: false, reason: 'Falta la clave.' } });
  assert.match(view.reclassifyPlan(noClaude).blockedReason!, /^Reinicia Assay/);
  assert.doesNotMatch(view.renderReclassify(noClaude, {}), /Abrir configuración/);
  // A job that runs is still said first, with its own words.
  assert.equal(view.reclassifyPlan(signalsData({ clusters, clusterTotals: { all: 2, needs: 1, defects: 1 }, running: true })).blockedReason, 'Hay una búsqueda en curso.');

  // Reddit: the reason is the restart, and the link to Configuración is gone, because saving there would change nothing yet.
  const panel = view.renderRunPanel(old, {});
  assert.match(panel, /data-run-source="reddit" data-focus-key="run-source:reddit"\s+disabled><span>Reddit<small>Reinicia Assay para usar Reddit\.<\/small><\/span><\/label>(?!<p class="check-follow">)/);
  assert.doesNotMatch(panel, /run-source:reddit:settings|No disponible/);

  // The current process sends both: nothing is outdated, whatever the figures.
  const current = signalsData({ clusters, clusterTotals: { all: 2, needs: 1, defects: 1, ownerOnly: 0, solverPending: 2 },
    sources: { app_store: free, hacker_news: free, web_scout: free, manual: free, reddit: { available: false, reason: 'Faltan el identificador y el secreto de tu aplicación de Reddit.' } } });
  assert.deepEqual([current.rulesOutdated, current.redditOutdated, view.reclassifyPlan(current).count, view.reclassifyPlan(current).blockedReason], [false, false, 2, null]);
  // The reason no longer repeats what the link under it says.
  const reddit = view.renderRunPanel(current, {});
  assert.match(reddit, /<small>Faltan el identificador y el secreto de tu aplicación de Reddit\.<\/small><\/span><\/label><p class="check-follow"><button class="text-button" data-action="settings" data-settings-focus="reddit" data-focus-key="run-source:reddit:settings">Abrir configuración<\/button><\/p>/);
  assert.equal(reddit.match(/[Cc]onfiguración/g)!.length, 1);
  // No totals do not disqualify an explicit plan from the server.
  const bare = signalsData({ clusters });
  assert.deepEqual([bare.rulesOutdated, view.reclassifyPlan(bare).count], [false, 2]);
  // Reading what was already read changes nothing.
  assert.deepEqual(view.normalizeSignals(old), old);
  assert.deepEqual(view.normalizeSignals(current), current);
  for (const odd of [null, 'x', [], { clusterTotals: 'x', sources: 7 }]) assert.deepEqual([view.normalizeSignals(odd).rulesOutdated, view.normalizeSignals(odd).redditOutdated], [false, false]);
});

test('el alcance depende del plan completo, no de la página visible ni de la última operación',()=>{
  const clusters=[natureCluster({id:'c1',solver:'owner_only'})];
  const classificationPlan=reviewPlan({pending:269,all:270,manual:1,inactive:3});
  const clusterTotals={all:271,needs:180,defects:91,ownerOnly:3,solverPending:268};
  for(const status of ['completed','failed','stopped']){
    const runs=[{kind:'reclassify',id:'r',status,finishedAt:5,summary:{clustersDue:6,clustersReviewed:3,costUsd:.01}}];
    const data=signalsData({classificationPlan,clusters,clusterTotals,runs});
    const plan=view.reclassifyPlan(data);
    assert.deepEqual([plan.count,plan.body],[269,{scope:'pending',planToken:'plan-123'}]);
    assert.match(view.renderReclassify(data),/269 problemas.*270 problemas.*273 problemas/s);
    for(const choice of [{scope:'stale'},{scope:'all'},{scope:'all',includeInactive:true},{scope:'pending',includeInactive:true},{scope:'stale',confirmAll:true},{scope:'bad'}]){
      assert.equal(view.reclassifyPlan(data,choice).body,null);
    }
    for(const includeInactive of [false,true]){
      const choice={scope:'all',confirmAll:true,includeInactive};
      const whole=view.reclassifyPlan(data,choice);
      assert.deepEqual([whole.count,whole.body],[includeInactive?273:270,{...choice,planToken:'plan-123'}]);
    }
  }
  for(const bad of [null,undefined,{},reviewPlan({token:''}),reviewPlan({all:1}),reviewPlan({inactive:-1}),reviewPlan({stale:1,all:3}),reviewPlan({version:null}),reviewPlan({estimates:{}})]){
    const data=signalsData({classificationPlan:bad,clusters});
    assert.equal(view.reclassifyPlan(data).body,null);
    assert.equal(view.reclassifyPlan(data,{scope:'all',confirmAll:true}).body,null);
    assert.match(view.renderReclassify(data),/plan de clasificación válido.*data-action="signals-reclassify"[^>]* disabled>/s);
    assert.doesNotMatch(view.renderReclassify(data),/data-plan-token|signals-reclassify-all|Estimación/);
  }
});

test('la trazabilidad distingue una referencia de migración de la decisión y escapa lo que viene del servidor',()=>{
  const entry={reason:'rules',model:'modelo <i>uno</i>',version:'v3',recordedAt:Date.UTC(2025,5,5),baseline:false,evidenceIds:['abc-12345','def456xy','abc-12345']};
  const render=(classification:unknown)=>view.renderClusterNature(natureCluster({id:'c',classification}));
  const html=render(entry);
  assert.match(html,/class="fold classification-trace".*Cambio de reglas.*2025.*v3 · modelo &lt;i&gt;uno&lt;\/i&gt;.*Citas registradas · ABC123 · DEF456<\/p>/s);
  assertInert(html);
  const migrated=render({...entry,baseline:true,model:null,reason:'current'});
  assert.match(migrated,/Al día.*Referencia de migración.*Citas de referencia.*Se desconoce qué citas/s);
  assert.doesNotMatch(migrated,/2025|Citas registradas/);
  assert.match(render({...entry,reason:'manual'}),/Corrección manual protegida/);
  const uncertain=render({...entry,reason:'current',phase:'classify',concern:'uncertain'});
  assert.match(uncertain,/Revisada · Clasificación incierta.*Revisión · .*2025/s);
  assert.doesNotMatch(uncertain,/Al día/);
  assert.match(render({...entry,reason:'current',phase:'classify',concern:'conflict'}),/Revisada · Datos contradictorios/);
  for(const invalid of [null,undefined,{...entry,reason:'constructor'}])assert.doesNotMatch(render(invalid),/classification-trace/);
});

test('el historial conserva el alcance registrado y distingue costes nulos, diminutos y desconocidos',()=>{
  const history=(summary:object)=>view.renderRunPanel(signalsData({runs:[{id:'r',kind:'reclassify',status:'completed',finishedAt:5,summary}]})).split('Última reclasificación</h3>')[1].split('</p>')[0];
  assert.match(history({scope:'pending',costUsd:.001}),/Solo pendientes.*menos de <span class="num">0,01/);
  assert.match(history({scope:'stale',costUsd:0}),/Desactualizadas.*0,00/);
  assert.match(history({scope:'all',includeInactive:false}),/Todo en nichos activos/);
  assert.match(history({scope:'all',includeInactive:true}),/Todo, incluidos nichos inactivos/);
  assert.doesNotMatch(history({}),/USD|activos|pendientes|Desactualizadas/);
});

test('la lista nueva de nichos de ejemplo dice qué añade, qué cambia y qué no toca antes del botón que la aplica', () => {
  const plan = {
    add: [{ id: 'peticiones-app-sin-respuesta', name: 'Peticiones de app sin respuesta' }, { id: 'hojas-de-calculo-apano', name: `Hojas ${HOSTILE}` }],
    update: [{ id: 'repartidores-plataforma', name: 'Repartidores y trabajo por plataforma' }],
    edited: [{ id: 'piso-compartido', name: 'Piso compartido' }],
    retire: [{ id: 'mayores-tramites-digitales', name: 'Mayores y trámites digitales' }],
  };
  const data = signalsData({ nicheDefaults: plan });
  assert.deepEqual(data.nicheDefaults.add.map(item => item.id), ['peticiones-app-sin-respuesta', 'hojas-de-calculo-apano']);
  const block = view.renderNicheDefaults(data, {});
  assert.match(block, /^<div class="niche-defaults" role="group" aria-labelledby="niche-defaults-title"><h3 id="niche-defaults-title" class="sr-only">Lista nueva de nichos de ejemplo<\/h3><p><strong>Hay una lista nueva de nichos de ejemplo\.<\/strong> Busca peticiones de herramienta y apaños propios en vez de reseñas de apps oficiales\.<\/p>/);
  assert.match(block, /<ul><li>Añade 2: «Peticiones de app sin respuesta», «Hojas &lt;img src=x onerror=alert\(1\)&gt;&quot;&#39;&amp;»\.<\/li><li>Actualiza 1 que no has editado: «Repartidores y trabajo por plataforma»\.<\/li><li>No toca el que editaste: «Piso compartido»\.<\/li><\/ul>/);
  // Switching off the dropped niche is the owner's own tick, off until asked for.
  assert.match(block, /<label class="check-option"><input type="checkbox" data-niche-retire data-focus-key="niche-retire"\s+><span>Desactivar «Mayores y trámites digitales»<small>Ya no está en la lista: busca quejas que solo arregla la administración\. Sus problemas se conservan\.<\/small><\/span><\/label>/);
  assert.match(view.renderNicheDefaults(data, { retireDefaults: true }), /data-niche-retire data-focus-key="niche-retire" checked /);
  assert.match(block, /<p class="field-help" id="niche-defaults-help">No borra ningún nicho ni ningún problema<\/p><div class="run-actions"><button class="button small primary " data-action="niche-defaults" data-focus-key="niche-defaults" aria-describedby="niche-defaults-help" >Aplicar la lista nueva<\/button>/);
  assertInert(block);
  assert.deepEqual([view.nicheDefaultsInput(data, {}), view.nicheDefaultsInput(data, { retireDefaults: true }), view.nicheDefaultsInput(data, { retireDefaults: 'sí' })], [{ retire: false }, { retire: true }, { retire: false }]);
  // It heads the panel of niches, before the list it would change.
  const panel = view.renderNiches(data, {});
  assert.ok(panel.indexOf('class="niche-defaults"') > 0 && panel.indexOf('class="niche-defaults"') < panel.indexOf('class="niche-table"'));
  // A job in flight reads the niches: the button waits and says so.
  assert.match(view.renderNicheDefaults(signalsData({ nicheDefaults: plan, running: true }), {}), /No borra ningún nicho ni ningún problema\. Espera a que termine la búsqueda\.<\/p>.*data-action="niche-defaults"[^>]* disabled>/s);
  assert.match(view.renderNicheDefaults(data, { busy: new Set(['signals:niche-defaults']) }), /<button class="button small primary loading"[^>]* disabled>Aplicando…<\/button>/);

  // Once the list is adopted only the dropped niche is left: the button is the whole action, and it says so.
  const left = signalsData({ nicheDefaults: { add: [], update: [], edited: plan.edited, retire: plan.retire } });
  const only = view.renderNicheDefaults(left, {});
  assert.match(only, /<p><strong>«Mayores y trámites digitales» ya no está en la lista de ejemplo\.<\/strong> Busca quejas que solo arregla la administración\. Desactivarlo conserva sus problemas\.<\/p><p class="field-help"/);
  assert.match(only, />Desactivarlo<\/button>/);
  assert.doesNotMatch(only, /data-niche-retire|<ul>|No toca/);
  assert.deepEqual(view.nicheDefaultsInput(left, {}), { retire: true });
  // Nothing to adopt, nothing shown: a database on the current list, an older server, or only niches the owner edited.
  for (const nicheDefaults of [undefined, null, 'x', {}, { add: [], update: [], edited: plan.edited, retire: [] }, { add: 'x', update: [null, 7, {}], retire: [{ name: 'sin id' }] }]) {
    const empty = signalsData({ nicheDefaults });
    assert.equal(view.renderNicheDefaults(empty, {}), '', JSON.stringify(nicheDefaults));
    assert.doesNotMatch(view.renderNiches(empty, {}), /niche-defaults/);
    assert.deepEqual(view.nicheDefaultsInput(empty, { retireDefaults: true }), { retire: false });
  }
});

test('Oportunidades ordena dentro de cada prioridad por lo ya decidido como abordable y por la prueba de demanda, como Señales', () => {
  const quotes = (total: number) => Array.from({ length: total }, (_, index) => quote({ id: `q${index}`, originKey: `o${index}` }));
  const cards = [
    realCard({ id: 'media-sin-decidir-5-citas', signalNature: 'app_defect', captive: true, researchPriority: 'medium', signalEvidence: quotes(5) }),
    realCard({ id: 'media-abordable-2-piden', signalNature: 'missing_feature', solver: 'third_party', researchPriority: 'medium', signalEvidence: quotes(1) }),
    realCard({ id: 'media-abordable-sin-demanda', signalNature: 'missing_feature', solver: 'third_party', researchPriority: 'medium', signalEvidence: quotes(4) }),
    realCard({ id: 'media-sin-decidir-3-piden', signalNature: 'missing_feature', researchPriority: 'medium', signalEvidence: quotes(1) }),
    realCard({ id: 'baja-del-dueno', signalNature: 'unmet_need', solver: 'owner_only', researchPriority: 'low', signalEvidence: quotes(6) }),
    realCard({ id: 'baja-abordable', signalNature: 'pricing', solver: 'third_party', researchPriority: 'low', signalEvidence: quotes(1) }),
    realCard({ id: 'alta-sin-decidir', signalNature: 'unmet_need', researchPriority: 'high', signalEvidence: quotes(1) }),
    { id: 'sintetica', title: 'Lectura', status: 'observing' },
  ];
  const demand: Record<string, unknown> = {
    'media-abordable-2-piden': { requestCount: 2, workaroundCount: 0 }, 'media-sin-decidir-3-piden': { requestCount: 2, workaroundCount: 1 },
    'media-sin-decidir-5-citas': { requestCount: 0, workaroundCount: 0 }, 'baja-del-dueno': { requestCount: 9, workaroundCount: 9 },
  };
  const frozen = structuredClone(cards);
  const ids = (list: unknown[]) => list.map((card: any) => card.id);
  assert.deepEqual(ids(view.sortOpportunities(cards, card => demand[card.id] ?? null)), [
    'alta-sin-decidir',
    // Decided as addressable first, and among them the one whose problem has people asking for a tool.
    'media-abordable-2-piden', 'media-abordable-sin-demanda',
    // Then the undecided ones, by demand and then by quotes; a synthetic card has neither.
    'media-sin-decidir-3-piden', 'media-sin-decidir-5-citas', 'sintetica',
    // Demand never lifts what only its owner can fix: within low it goes last.
    'baja-abordable', 'baja-del-dueno',
  ]);
  assert.deepEqual(cards, frozen);
  // The solver of the problem stands in while its card has not received it.
  const viaProblem = view.sortOpportunities([cards[0], cards[3]], card => card.id === 'media-sin-decidir-3-piden' ? { solver: 'third_party' } : null);
  assert.deepEqual(ids(viaProblem), ['media-sin-decidir-3-piden', 'media-sin-decidir-5-citas']);
  // Without the problems, or with something that is not a function, the order is the earlier one within what is decided: by quotes.
  for (const problemOf of [undefined, null, 'x', () => null, () => ({ requestCount: 'x', workaroundCount: -4 })]) {
    assert.deepEqual(ids(view.sortOpportunities(cards.slice(0, 4), problemOf as any)), ['media-abordable-sin-demanda', 'media-abordable-2-piden', 'media-sin-decidir-5-citas', 'media-sin-decidir-3-piden']);
  }
});

// ---- Stack Exchange source and the sources of the daily search (2026-11-15) ----

const FREE = { available: true, reason: null };
const ALL_SOURCES = { app_store: FREE, hacker_news: FREE, stack_exchange: FREE, web_scout: FREE, reddit: FREE, manual: FREE };

test('Stack Exchange es una fuente más: sale en el menú Fuentes con lo que trae, sella sus citas y cuenta en el registro de la búsqueda', () => {
  const current = signalsData({ sources: { ...ALL_SOURCES, reddit: { available: false, reason: 'Faltan el identificador y el secreto de tu aplicación de Reddit.' } } });
  assert.equal(current.stackOutdated, false);
  assert.deepEqual(current.sources.stack_exchange, { available: true, reason: '' });
  const panel = view.renderRunPanel(current);
  // Ticked like the other free ones, with one line that says what it brings; no link to Configuración: it needs nothing.
  assert.match(panel, /<label class="check-option"><input type="checkbox" data-run-source="stack_exchange" data-focus-key="run-source:stack_exchange" checked ><span>Stack Exchange<small>Preguntas de quien busca una herramienta<\/small><\/span><\/label>/);
  assert.equal((panel.match(/data-settings-focus=/g) || []).length, 1);
  // The menu goes from what is free and needs nothing to what needs credentials.
  assert.deepEqual([...panel.matchAll(/data-run-source="([a-z_]+)"/g)].map(match => match[1]), ['app_store', 'hacker_news', 'stack_exchange', 'web_scout', 'reddit']);
  assert.match(panel, /id="signals-run-note"><span>4 fuentes<\/span>/);
  assert.deepEqual(view.runPlan(current).body.sources, ['app_store', 'hacker_news', 'stack_exchange', 'web_scout']);
  assert.match(view.renderRunPanel(current, { sources: ['stack_exchange', 'hacker_news'] }), /id="signals-run-note"><span>2 fuentes<\/span>/);
  assert.match(view.renderRunPanel(current, { sources: ['stack_exchange'] }), /id="signals-run-note"><span>Stack Exchange<\/span>/);

  // A process started before the source existed would refuse it: it is off, says how to get it, and never travels.
  const old = signalsData();
  assert.equal(old.stackOutdated, true);
  const stale = view.renderRunPanel(old, { sources: ['stack_exchange', 'app_store'] });
  assert.match(stale, /<input type="checkbox" data-run-source="stack_exchange" data-focus-key="run-source:stack_exchange"\s+disabled><span>Stack Exchange<small>Reinicia Assay para usar Stack Exchange\.<\/small><\/span><\/label>/);
  assert.deepEqual(view.runPlan(old, { sources: ['stack_exchange', 'app_store'] }).body.sources, ['app_store']);
  assert.equal(view.runPlan(old, { sources: ['stack_exchange'] }).blockedReason, 'Elige al menos una fuente, o pega una queja para analizarla.');
  assert.equal(view.normalizeSignals({ sources: ALL_SOURCES }).stackOutdated, false);
  assert.equal(view.normalizeSignals({}).stackOutdated, false);

  // A quote from a question carries its stamp and the link to the question, which is what its licence asks for.
  assert.equal(view.sourceLabel('stack_exchange'), 'Stack Exchange');
  const stamped = view.renderQuote(quote({ id: 's1', source: 'stack_exchange', url: 'https://softwarerecs.stackexchange.com/questions/92001/tool-to-swap-shifts', originKey: `stack:${'a'.repeat(64)}`,
    quote: 'I am looking for a tool where the staff of a small bar can swap shifts' }));
  assert.match(stamped, /<span class="stamp">Stack Exchange<time>2 nov 2026<\/time><\/span>/);
  assert.match(stamped, /<a href="https:\/\/softwarerecs\.stackexchange\.com\/questions\/92001\/tool-to-swap-shifts" target="_blank" rel="noopener noreferrer">Ver fuente/);
  assert.match(stamped, /<span>Cita literal<\/span>/);
  // The log of a search counts its items like those of any source, in the order of the menu.
  const searched = view.renderRunPanel(signalsData({ sources: ALL_SOURCES, runs: [{ id: 'r', status: 'completed', finishedAt: 5,
    summary: { itemsBySource: { app_store: 4, hacker_news: 1, web_scout: 2, reddit: 7, stack_exchange: 5, manual: 0 }, signals: 3 } }] }));
  assert.deepEqual(runFields(searched), [
    ['Descargas', '19'], ['App Store', '4'], ['Hacker News', '1'], ['Stack Exchange', '5'], ['Explorador web', '2'], ['Reddit', '7'],
  ]);
  const summary = searched.match(/<summary data-focus-key="run-detail">.*?<\/summary>/s);
  assert.ok(summary);
  assert.doesNotMatch(summary[0], /19 ítems|Descargas|Stack Exchange|run-sources/);
  // A niche says how many queries it has for it, and one from before the source has none.
  assert.match(view.renderNiches(signalsData({ niches: [niche({ stackQueries: ['shift scheduling', 'webapps: split expenses'], redditQueries: ['"alguna app para"'] })] })), /App Store <span class="num">1<\/span>, Stack Exchange <span class="num">2<\/span>, Reddit <span class="num">1<\/span>, Web <span class="num">1<\/span><\/p>/);
  assert.doesNotMatch(view.renderNiches(signalsData({ niches: [niche()] })), /Stack Exchange/);
  assertInert(view.renderRunPanel(signalsData({ sources: { ...ALL_SOURCES, stack_exchange: { available: false, reason: HOSTILE } } })));
});

test('el ajuste «Búsqueda diaria» muestra sus fuentes con casillas, dice qué gasta con la cifra del tope y marca el explorador web como la de pago', () => {
  const limits = { runCapUsd: 1, reserveUsd: 5, blockedReason: null };
  const reason = 'Faltan el identificador y el secreto de tu aplicación de Reddit.';
  const sources = { ...ALL_SOURCES, reddit: { available: false, reason } };
  const data = signalsData({ sources, schedule: 'daily', scheduleLimits: limits, scheduleSources: ['stack_exchange', 'hacker_news'] });
  // Kept in the order of the menu, whatever order the server sends.
  assert.deepEqual(data.scheduleSources, ['hacker_news', 'stack_exchange']);
  const menu = view.renderSchedule(data);
  assert.ok(view.renderRunPanel(data).includes(menu));
  // It is the last row of «Ajustes de búsqueda», under its name; the folded control says when it is on.
  assert.match(menu, /^<label class="switch-option"><input type="checkbox" role="switch" id="signal-schedule" data-focus-key="signal-schedule" checked >/);
  assert.match(view.renderRunPanel(data), /<details class="signal-setting" name="signal-search-options" data-evidence="setting:daily"><summary data-focus-key="setting:daily"><span>Búsqueda diaria<\/span>.*?<\/summary><div class="setting-body"><label class="switch-option">/);
  assert.match(menu, /<strong>Buscar cada 24 horas<\/strong><small>Todos los nichos activos, con el modelo disponible\. No arranca si a investigación le quedan menos de <span class="num">5,00<\/span> USD\.<\/small>/);
  // One box per source, named as a group; only the chosen ones are ticked.
  assert.match(menu, /<fieldset class="signals-fieldset" aria-describedby="signals-schedule-cost"><legend>Fuentes<span class="sr-only"> de la búsqueda diaria<\/span><\/legend><div class="check-list across">/);
  assert.deepEqual([...menu.matchAll(/data-schedule-source="([a-z_]+)" data-focus-key="schedule-source:[a-z_]+" (checked)?/g)].map(match => [match[1], Boolean(match[2])]),
    [['app_store', false], ['hacker_news', true], ['stack_exchange', true], ['web_scout', false], ['reddit', false]]);
  // What each source reads is said once, in the row «Fuentes» above: here a source only says what that row does not.
  assert.match(menu, /data-schedule-source="stack_exchange"[^>]*checked ><span>Stack Exchange<\/span><\/label>/);
  assert.doesNotMatch(menu, /Preguntas de quien busca|Reseñas que dicen qué les falta|Historias y comentarios/);
  // The web scout is the paid source, and says so.
  assert.match(menu, /data-schedule-source="web_scout"[^>]*><span>Explorador web<small>De pago<\/small>/);
  assert.equal((menu.match(/De pago/g) || []).length, 1);
  // A source that cannot be used is off and says so. Why is in the row «Fuentes», right above, and is not said twice.
  assert.match(menu, /<input type="checkbox" data-schedule-source="reddit" data-focus-key="schedule-source:reddit"\s+disabled><span>Reddit<small>No disponible<\/small>/);
  assert.doesNotMatch(menu, /Faltan el identificador/);
  assert.equal((view.renderRunPanel(data).match(/Faltan el identificador y el secreto/g) || []).length, 1);
  assert.doesNotMatch(menu, /data-schedule-source="(?:app_store|hacker_news|stack_exchange|web_scout)"[^>]*disabled/);
  // What it spends, in one line, with the real figure of the cap.
  assert.match(menu, /<p class="cost-note" id="signals-schedule-cost">La descarga es gratuita\. El análisis se cobra\. La última llamada puede superar el umbral de <span class="num">1,00<\/span> USD\.<\/p>$/);
  assert.match(view.renderSchedule(signalsData({ sources, scheduleLimits: { ...limits, runCapUsd: 2.5 }, scheduleSources: ['hacker_news'] })), /La última llamada puede superar el umbral de <span class="num">2,50<\/span> USD\.<\/p>/);
  // With the web scout ticked, downloading is no longer free: the line says which one spends.
  assert.match(view.renderSchedule(signalsData({ sources, scheduleLimits: limits, scheduleSources: ['hacker_news', 'web_scout'] })),
    /id="signals-schedule-cost">El explorador web y el análisis son de pago\. La última llamada puede superar el umbral de <span class="num">1,00<\/span> USD\.<\/p>/);
  assert.match(view.renderSchedule(signalsData({ sources, scheduleSources: ['hacker_news', 'web_scout'] })),
    /id="signals-schedule-cost">El explorador web y el análisis son de pago<\/p>/);
  assert.match(view.renderSchedule(signalsData({ sources, scheduleLimits: limits, scheduleSources: ['web_scout'] })),
    /id="signals-schedule-cost">El explorador web y el análisis son de pago\. La última llamada puede superar el umbral de <span class="num">1,00<\/span> USD\.<\/p>/);
  assert.match(view.renderSchedule(signalsData({ sources, scheduleLimits: limits, scheduleSources: [] })), /id="signals-schedule-cost">Solo analiza lo que ya espera\. La última llamada puede superar el umbral de <span class="num">1,00<\/span> USD\.<\/p>/);
  // Without limits from the server no figure is promised.
  const bare = view.renderSchedule(signalsData({ sources, scheduleSources: ['hacker_news'] }));
  assert.match(bare, /id="signals-schedule-cost">La descarga es gratuita\. El análisis se cobra<\/p>/);
  assert.doesNotMatch(bare, /USD|No arranca/);

  // The boxes can be set before the switch is on, and all of it waits while a change is being saved.
  const off = view.renderSchedule(signalsData({ sources, scheduleSources: ['hacker_news'] }));
  assert.doesNotMatch(off, /id="signal-schedule"[^>]* checked/);
  assert.doesNotMatch(off, /data-schedule-source="hacker_news"[^>]*disabled/);
  const saving = view.renderSchedule(data, { busy: new Set(['signals:schedule']) });
  assert.equal((saving.match(/ disabled>/g) || []).length, 6);
  // A paid source that cannot be used keeps both facts: that it is paid and that it is off.
  const unavailable = { ...sources, web_scout: { available: false, reason: 'Falta la clave de API.' } };
  const blocked = view.renderSchedule(signalsData({ sources: unavailable, scheduleLimits: limits, scheduleSources: ['web_scout'] }));
  assert.match(blocked, /data-schedule-source="web_scout"[^>]*><span>Explorador web<small>De pago\. No disponible<\/small>/);
  // A process from before a source existed says how to get it once, in «Fuentes».
  const outdated = signalsData({ redditOutdated: true, sources: { ...ALL_SOURCES, reddit: { available: false, reason: null } }, scheduleLimits: limits, scheduleSources: ['hacker_news'] });
  assert.equal(outdated.redditOutdated, true);
  assert.match(view.renderSchedule(outdated), /data-schedule-source="reddit"[^>]*disabled><span>Reddit<small>No disponible<\/small>/);
  assert.equal((view.renderRunPanel(outdated).match(/Reinicia Assay para usar Reddit/g) || []).length, 1);
  // A saved source that stopped being available stays ticked and can be unticked: the owner can always take it out.
  // Only one that is neither ticked nor available is off.
  assert.match(blocked, /data-schedule-source="web_scout" data-focus-key="schedule-source:web_scout" checked ><span>/);
  assert.match(blocked, /data-schedule-source="reddit" data-focus-key="schedule-source:reddit"\s+disabled><span>/);
  // The line of cost speaks of what the search can really use: here, nothing.
  assert.match(blocked, /id="signals-schedule-cost">Las fuentes marcadas no están disponibles\. Solo analiza lo que ya espera\. La última llamada puede superar el umbral de <span class="num">1,00<\/span> USD\.<\/p>/);
  const stale = view.renderSchedule(signalsData({ sources: unavailable, scheduleLimits: limits, scheduleSources: ['hacker_news', 'web_scout', 'reddit'] }));
  assert.deepEqual([...stale.matchAll(/data-schedule-source="([a-z_]+)" data-focus-key="schedule-source:[a-z_]+" (checked)?\s*(disabled)?>/g)].map(match => [match[1], Boolean(match[2]), Boolean(match[3])]),
    [['app_store', false, false], ['hacker_news', true, false], ['stack_exchange', false, false], ['web_scout', true, false], ['reddit', true, false]]);
  // The web scout cannot run, so the line does not say it spends: only Hacker News downloads.
  assert.match(stale, /id="signals-schedule-cost">La descarga es gratuita\. El análisis se cobra\. La última llamada puede superar el umbral de <span class="num">1,00<\/span> USD\.<\/p>/);
  assert.doesNotMatch(stale, /El explorador web y el análisis son de pago/);
  // While a change is being saved every box waits, the ticked ones too.
  assert.equal((view.renderSchedule(signalsData({ sources: unavailable, scheduleSources: ['web_scout', 'reddit'] }), { busy: new Set(['signals:schedule']) }).match(/ disabled>/g) || []).length, 6);
  // Unknown or repeated names from the server never become a box or a tick.
  assert.deepEqual(view.normalizeSignals({ scheduleSources: ['manual', 'mastodon', 'reddit', 'reddit', 7, null, 'app_store'] }).scheduleSources, ['app_store', 'reddit']);
  for (const value of [undefined, null, 'hacker_news', { 0: 'hacker_news' }, 7]) assert.equal(view.normalizeSignals({ scheduleSources: value }).scheduleSources, null);
  assertInert(view.renderSchedule(signalsData({ sources: { ...sources, reddit: { available: false, reason: HOSTILE }, web_scout: { available: false, reason: HOSTILE } }, scheduleSources: ['reddit'] })));

  // A process from before the choice existed still downloads from every source: no boxes, the truth, and the way out.
  const old = view.renderSchedule(signalsData({ schedule: 'daily', scheduleLimits: limits }));
  assert.doesNotMatch(old, /data-schedule-source|<fieldset/);
  assert.match(old, /id="signal-schedule"[^>]* checked/);
  assert.match(old, /<p class="cost-note" id="signals-schedule-cost">Usa todas las fuentes y gasta presupuesto de investigación\. La última llamada puede superar el umbral de <span class="num">1,00<\/span> USD\. Reinicia Assay para elegir sus fuentes\.<\/p>/);
});

test('el formulario de nicho lleva las consultas de Stack Exchange, con el sitio delante si lo tienen, y rechaza un sitio que no es un nombre válido', () => {
  assert.equal(view.nicheFormValues(niche({ stackQueries: ['shift scheduling small business', 'webapps: split expenses'] })).stackQueries, 'shift scheduling small business\nwebapps: split expenses');
  assert.equal(view.nicheFormValues(niche()).stackQueries, '');
  const values = { name: 'Turnos', description: '', language: 'en', country: 'us', appStoreTerms: '', hnQueries: '', webQueries: '', appStoreIds: '', enabled: true };
  const input = view.nicheInput({ ...values, stackQueries: '  shift   scheduling small business \n\nWebApps:  split expenses\nwebapps: SPLIT expenses\nlooking for an offline tool' }, 'turnos') as any;
  assert.deepEqual(input.body.stackQueries, ['shift scheduling small business', 'WebApps: split expenses', 'looking for an offline tool']);
  assert.deepEqual((view.nicheInput({ ...values, stackQueries: '' }, 'turnos') as any).body.stackQueries, []);
  // A form without the field leaves the stored queries alone: the server keeps what is omitted.
  assert.equal(Object.hasOwn((view.nicheInput(values, 'turnos') as any).body, 'stackQueries'), false);
  assert.match(view.nicheInput({ ...values, stackQueries: Array.from({ length: 9 }, (_, index) => `query ${index}`).join('\n') }, undefined).error!, /Consultas de Stack Exchange: como máximo 8/);
  assert.match(view.nicheInput({ ...values, stackQueries: 'x' }, undefined).error!, /Consultas de Stack Exchange: cada línea necesita entre 2 y 120/);
  // A misspelt site with spaces is not saved as words to search, and an address is not a query: both are said in the form.
  for (const bad of ['webapps&key=x: rota', 'a/b: rota', '../etc: rota', 'web_apps: rota', 'webapps:', 'webapps: x', '"quoted: phrase" rota',
    'Web Apps!: split expenses', 'Web Apps!: x', 'http://x.com: abc', 'looking for a tool: offline']) {
    assert.equal(view.nicheInput({ ...values, stackQueries: `shift scheduling\n${bad}` }, undefined).error,
      `Consultas de Stack Exchange: «${bad.slice(0, 40)}» no nombra un sitio válido o no tiene qué buscar. El sitio es una sola palabra, sin espacios, y va delante con dos puntos: «webapps: split expenses».`, bad);
    assert.equal(view.stackQueryParts(bad), null, bad);
  }
  // The panel reads a query exactly as the server does.
  for (const query of ['shift scheduling', 'webapps: split expenses', '  Meta.StackOverflow : tooling ', 'looking for a tool: offline', 'web apps&key=x: rota',
    'Web Apps!: split expenses', 'Web Apps!: x', 'Bad Site!: abc', 'http://x.com: abc', 'time: 10:30 tracker', ': rota', 'webapps://x',
    'webapps&key=x: rota', 'a/b: rota', '-webapps: rota', 'webapps:', 'x', '', 7, null]) {
    assert.deepEqual(view.stackQueryParts(query), parseStackQuery(query), JSON.stringify(query));
  }
  assert.deepEqual(view.stackQueryParts('WebApps:  split   expenses'), { site: 'webapps', query: 'split expenses' });

  // «Añadir al nicho» can send a query there too, under the same rule.
  const stored = niche({ stackQueries: ['shift scheduling'] });
  assert.deepEqual(view.queryAddition(stored, 'stackQueries', ' webapps:  split expenses '), { body: { id: 'turnos', stackQueries: ['shift scheduling', 'webapps: split expenses'] } });
  assert.match(view.queryAddition(stored, 'stackQueries', 'SHIFT scheduling').error!, /ya está en el nicho/);
  for (const bad of ['a/b: rota', 'Bad Site!: abc', 'http://x.com: abc']) {
    assert.equal(view.queryAddition(stored, 'stackQueries', bad).error,
      'En Stack Exchange, el sitio es una sola palabra, sin espacios, y va delante con dos puntos: «webapps: split expenses». Sin sitio busca en Software Recommendations.', bad);
  }
  assert.match(view.queryAddition(niche({ stackQueries: Array.from({ length: 8 }, (_, index) => `query ${index}`) }), 'stackQueries', 'one more').error!, /ya tiene 8 entradas en «Consultas de Stack Exchange»/);

  // The real store accepts exactly what the form produces, and refuses what the form refuses.
  const store = new SignalStore(new DatabaseSync(':memory:'), { now: () => 1_000 });
  store.saveNiche({ id: 'turnos', name: 'Turnos', language: 'en', country: 'us' });
  assert.deepEqual(store.saveNiche(input.body).stackQueries, ['shift scheduling small business', 'WebApps: split expenses', 'looking for an offline tool']);
  assert.throws(() => store.saveNiche({ id: 'turnos', stackQueries: ['Web Apps!: split expenses'] }), /Consultas de Stack Exchange: «Web Apps!: split expenses» no nombra un sitio válido/);
  assert.throws(() => store.saveNiche({ id: 'turnos', stackQueries: ['a/b: rota'] }), /Consultas de Stack Exchange: «a\/b: rota» no nombra un sitio válido/);
  // The one line of help under the field is the one the page carries.
  assert.match(readFileSync(new URL('../public/index.html', import.meta.url), 'utf8'), new RegExp(`<p class="field-help" id="niche-stack-help">${view.STACK_QUERY_HELP.replace(/[.()]/g, '\\$&')}</p>`));
  assert.match(view.STACK_QUERY_HELP, /En inglés.*Software Recommendations.*«webapps: split expenses»/);
});

test('la oferta de la lista nueva de nichos dice qué trae: nichos nuevos, o solo las consultas de Stack Exchange para los que ya están', () => {
  const refs = (...ids: string[]) => ids.map(id => ({ id, name: `Nicho ${id}` }));
  const onlyQueries = view.renderNicheDefaults(signalsData({ nicheDefaults: { add: [], update: refs('a', 'b'), edited: refs('c'), retire: [] } }));
  assert.match(onlyQueries, /<p><strong>Hay una lista nueva de nichos de ejemplo\.<\/strong> Añade a cada nicho consultas de Stack Exchange, donde la gente pregunta por una herramienta que no encuentra\.<\/p>/);
  assert.match(onlyQueries, /<li>Actualiza 2 que no has editado: «Nicho a», «Nicho b»\.<\/li><li>No toca el que editaste: «Nicho c»\.<\/li>/);
  assert.match(onlyQueries, />Aplicar la lista nueva<\/button>/);
  const withNew = view.renderNicheDefaults(signalsData({ nicheDefaults: { add: refs('n'), update: refs('a'), edited: [], retire: [] } }));
  assert.match(withNew, /Busca peticiones de herramienta y apaños propios en vez de reseñas de apps oficiales\./);
  assert.doesNotMatch(withNew, /consultas de Stack Exchange/);
});

// ---- Reddit through the owner's Chrome (2026-11-15) -----------------------------

test('Reddit por Chrome lo dice en una línea en el menú Fuentes y en la búsqueda diaria; con aplicación propia no cambia nada', () => {
  const line = 'Busca con tu sesión de Reddit en Chrome. Necesita Chrome abierto.';
  assert.equal(view.REDDIT_CHROME_HELP, line);
  const limits = { runCapUsd: 1, reserveUsd: 5, blockedReason: null };
  const chrome = signalsData({ sources: { ...ALL_SOURCES, reddit: { available: true, reason: null, via: 'opencli' } }, scheduleLimits: limits, scheduleSources: ['hacker_news', 'stack_exchange'] });
  assert.equal(chrome.redditVia, 'opencli');
  // The availability of a source keeps its two fields: how Reddit is searched travels beside it.
  assert.deepEqual(chrome.sources.reddit, { available: true, reason: '' });

  // Fuentes: Reddit is ticked like any source that can be used, and its line says how it searches.
  const panel = view.renderRunPanel(chrome);
  assert.match(panel, /<input type="checkbox" data-run-source="reddit" data-focus-key="run-source:reddit" checked ><span>Reddit<small>Busca con tu sesión de Reddit en Chrome\. Necesita Chrome abierto\.<\/small><\/span><\/label><\/div>/);
  assert.doesNotMatch(panel, /run-source:reddit:settings/);
  assert.deepEqual(view.runPlan(chrome).body.sources, ['app_store', 'hacker_news', 'stack_exchange', 'web_scout', 'reddit']);
  // Búsqueda diaria: not ticked by default, free to tick. The line of «Fuentes» is not said again: under Reddit
  // there is only what running with nobody in front adds.
  const menu = view.renderSchedule(chrome);
  assert.match(menu, /<input type="checkbox" data-schedule-source="reddit" data-focus-key="schedule-source:reddit"\s+><span>Reddit<small>Necesita Chrome abierto a esa hora<\/small>/);
  assert.equal((panel.match(/Busca con tu sesión de Reddit en Chrome/g) || []).length, 1);
  assert.equal((panel.match(/Necesita Chrome abierto/g) || []).length, 2);
  // No internal word reaches the panel.
  assert.doesNotMatch(panel, /opencli|oauth|transporte|backend/i);

  // With the owner's own application the line in «Fuentes» is the one every source has, what it reads, and the daily search adds nothing to it.
  const own = signalsData({ sources: { ...ALL_SOURCES, reddit: { available: true, reason: null, via: 'oauth' } }, scheduleLimits: limits, scheduleSources: ['hacker_news', 'reddit'] });
  assert.equal(own.redditVia, 'oauth');
  assert.match(view.renderRunPanel(own), /data-run-source="reddit"[^>]*checked ><span>Reddit<small>Publicaciones del último año<\/small>/);
  assert.match(view.renderSchedule(own), /data-schedule-source="reddit"[^>]*checked ><span>Reddit<\/span><\/label>/);
  assert.doesNotMatch(view.renderRunPanel(own), /Necesita Chrome abierto/);

  // A server that does not say, says something else or says it of a source it cannot use: nothing is assumed.
  for (const reddit of [FREE, { available: true, reason: null, via: 'telepatía' }, { available: true, reason: null, via: ['opencli'] }, { available: false, reason: 'No disponible', via: 'opencli' }]) {
    const data = signalsData({ sources: { ...ALL_SOURCES, reddit } });
    assert.equal(data.redditVia, null);
    assert.doesNotMatch(view.renderRunPanel(data), /Necesita Chrome abierto/);
  }
  assert.equal(view.normalizeSignals(null).redditVia, null);
  // Unavailable, the reason is still the line, with the way to Configuración.
  const missing = 'Instala OpenCLI con su extensión de Chrome, o guarda las credenciales de una aplicación de Reddit.';
  const without = view.renderRunPanel(signalsData({ sources: { ...ALL_SOURCES, reddit: { available: false, reason: missing, via: null } } }));
  assert.match(without, /data-run-source="reddit" data-focus-key="run-source:reddit"\s+disabled><span>Reddit<small>Instala OpenCLI con su extensión de Chrome, o guarda las credenciales de una aplicación de Reddit\.<\/small><\/span><\/label><p class="check-follow"><button class="text-button" data-action="settings" data-settings-focus="reddit"/);
  // The page carries the same line for Configuración.
  assert.ok(readFileSync(new URL('../public/index.html', import.meta.url), 'utf8').includes(`<p class="field-help" id="reddit-via" hidden>${line}</p>`));
});

// ---- Unions of related problems -------------------------------------------------

const MERGE_ID = '22222222-2222-4222-8222-222222222222';
function merged(overrides: Record<string, unknown> = {}) {
  return { id: MERGE_ID, nicheId: 'turnos', survivorId: '11111111-1111-4111-8111-111111111111', title: 'Cambiar turnos sin pasar por el jefe', problem: 'No hay dónde confirmar los cambios',
    solution: 'Un tablón de cambios de turno', reason: 'La misma encargada haciendo el mismo cuadrante', retitled: true, runId: 'r1', createdAt: 5, undoneAt: null,
    members: [
      { id: '11111111-1111-4111-8111-111111111111', title: 'Rehacer el cuadrante a mano', problem: 'p', signalCount: 2, independentOrigins: 2, survivor: true },
      { id: '33333333-3333-4333-8333-333333333333', title: 'Permutar turnos por mensajes', problem: 'p', signalCount: 1, independentOrigins: 1, survivor: false },
      { id: '44444444-4444-4444-8444-444444444444', title: 'Cubrir una baja de última hora', problem: 'p', signalCount: 4, independentOrigins: 3, survivor: false },
    ], ...overrides };
}
function unitedCluster(overrides: Record<string, unknown> = {}) {
  return { id: '11111111-1111-4111-8111-111111111111', nicheId: 'turnos', semanticKey: 'k', title: 'Cambiar turnos sin pasar por el jefe', problem: 'No hay dónde confirmar los cambios', opportunityId: null,
    signalCount: 7, independentOrigins: 5, createdAt: 1, updatedAt: 2, nature: 'unmet_need', captive: false, solver: 'third_party', natureSource: 'model', researchPriority: 'high',
    signals: [quote({ id: 's1' })], merges: [merged()], ...overrides };
}

test('el problema unido dice en su fila «Une N problemas» con la solución común, y al abrirlo lista los problemas originales con «Separar»', () => {
  const cluster = unitedCluster();
  const data = signalsData({ clusters: [cluster] });
  const row = view.renderCluster(data.clusters[0], data, {});
  // One line under the title, before the quote: the count and what one product would do.
  assert.match(row, /<span class="row-title">Cambiar turnos sin pasar por el jefe<\/span><span class="row-merge"><strong>Une 3 problemas<\/strong> · Un tablón de cambios de turno<\/span><q class="row-quote">/);
  // Opened: the union between the classification and the ficha, with each original problem and what it weighs.
  const section = row.slice(row.indexOf('<section aria-label="Problemas unidos">'), row.indexOf('<section aria-label="Oportunidad">'));
  assert.ok(row.indexOf('<section aria-label="Clasificación">') < row.indexOf('<section aria-label="Problemas unidos">'));
  assert.match(section, /^<section aria-label="Problemas unidos"><h3 class="detail-label">Une 3 problemas<\/h3><div class="merge-group"><p class="merge-solution">Un tablón de cambios de turno<\/p><p class="nature-reason"><span class="sr-only">Por qué van juntos: <\/span>La misma encargada haciendo el mismo cuadrante<\/p>/);
  assert.match(section, /Antes de unir.*Ahora hay 5 orígenes distintos/);
  assert.match(section, /<ul class="merge-list"><li><span>Rehacer el cuadrante a mano<\/span><small>2 citas<br>2 orígenes<\/small><\/li><li><span>Permutar turnos por mensajes<\/span><small>1 cita<br>1 origen<\/small><\/li><li><span>Cubrir una baja de última hora<\/span><small>4 citas<br>3 orígenes<\/small><\/li><\/ul>/);
  assert.match(section, new RegExp(`<div class="run-actions"><button class="button small " data-merge-undo="${MERGE_ID}" data-focus-key="merge-undo:${MERGE_ID}" aria-describedby="merge-help:11111111-1111-4111-8111-111111111111" >Separar</button></div></div><p class="field-help" id="merge-help:11111111-1111-4111-8111-111111111111">Separar devuelve cada problema con sus citas, sin coste</p></section>$`));
  assert.equal((section.match(/<button/g) || []).length, 1);

  // While it separates the button says so; while a job runs it waits and says for what.
  const busy = view.renderCluster(data.clusters[0], data, { busy: new Set([`signals:merge-undo:${MERGE_ID}`]) });
  assert.match(busy, /<button class="button small loading" data-merge-undo="[^"]+"[^>]* disabled><svg.*?<\/svg>Separando…<\/button>/);
  const running = signalsData({ clusters: [cluster], running: true, runningKind: 'merge' });
  const waiting = view.renderCluster(running.clusters[0], running, {});
  assert.match(waiting, /data-merge-undo="[^"]+"[^>]* disabled>Separar<\/button>.*<p class="field-help" id="merge-help:[^"]+">Espera a que termine la unión de problemas para separar<\/p>/s);

  // A problem nobody united shows none of it, and neither does one whose union was separated.
  for (const merges of [undefined, [], [merged({ undoneAt: 9 })], [merged({ members: [merged().members[0]] })], 'x']) {
    const plain = view.renderCluster({ ...cluster, merges }, data, {});
    assert.doesNotMatch(plain, /row-merge|Problemas unidos|data-merge-undo/, JSON.stringify(merges)?.slice(0, 40));
  }
  assert.equal(view.renderMergeLine(null), '');
  assert.equal(view.renderMergeDetail({ id: 'x' }, data, {}), '');
});

test('dos uniones sobre el mismo problema cuentan todos los originales y cada una se separa por su lado', () => {
  const second = merged({ id: '55555555-5555-4555-8555-555555555555', solution: 'El mismo tablón, también para las bajas', reason: '',
    members: [{ id: '11111111-1111-4111-8111-111111111111', title: 'Cambiar turnos sin pasar por el jefe', signalCount: 7, survivor: true }, { id: '66666666-6666-4666-8666-666666666666', title: 'Avisar de un cambio a todo el equipo', signalCount: 2, survivor: false }] });
  const cluster = unitedCluster({ merges: [merged(), second] });
  const data = signalsData({ clusters: [cluster] });
  assert.deepEqual([view.problemMerges(cluster)!.total, view.problemMerges(cluster)!.solution], [4, 'El mismo tablón, también para las bajas']);
  const row = view.renderCluster(data.clusters[0], data, {});
  assert.match(row, /<strong>Une 4 problemas<\/strong> · El mismo tablón, también para las bajas<\/span>/);
  assert.deepEqual([...row.matchAll(/data-merge-undo="([^"]+)"/g)].map(match => match[1]), [MERGE_ID, '55555555-5555-4555-8555-555555555555']);
  // The problem that stayed heads the first list only, under the title it had before anything was united.
  assert.equal((row.match(/<li><span>Rehacer el cuadrante a mano<\/span>/g) || []).length, 1);
  assert.doesNotMatch(row, /<li><span>Cambiar turnos sin pasar por el jefe<\/span>/);
  assert.match(row, /<div class="merge-group"><p class="merge-solution">El mismo tablón, también para las bajas<\/p><ul class="merge-list"><li><span>Avisar de un cambio a todo el equipo<\/span><small>2 citas<\/small><\/li><\/ul>/);
});

test('la ficha de oportunidad lleva la misma línea de la unión, y lo que escribe el modelo en ella sale escapado', () => {
  const card = realCard();
  const lead = view.renderRowLead(card, { demand: unitedCluster({ requestCount: 2 }) });
  assert.match(lead, /^<span class="row-title">Turnos que se pierden<\/span><span class="row-merge"><strong>Une 3 problemas<\/strong> · Un tablón de cambios de turno<\/span><q class="row-quote">/);
  assert.doesNotMatch(view.renderRowLead(card), /row-merge/);
  assert.doesNotMatch(view.renderRowLead(card, { demand: unitedCluster({ merges: [] }) }), /row-merge/);
  // A synthetic card has no problem behind it and never shows a union.
  assert.doesNotMatch(view.renderRowLead({ id: 's', title: 'Lectura', problem: 'Petición', agentIds: [], evidenceIds: [] }, { demand: unitedCluster() }), /row-merge/);

  const hostile = unitedCluster({ merges: [merged({ solution: HOSTILE, reason: HOSTILE, members: [{ id: 'a', title: HOSTILE, signalCount: 1, survivor: true }, { id: 'b', title: HOSTILE, signalCount: 1, survivor: false }] })] });
  const data = signalsData({ clusters: [hostile] });
  for (const markup of [view.renderMergeLine(hostile), view.renderMergeDetail(hostile, data, {}), view.renderCluster(data.clusters[0], data, {})]) {
    assertInert(markup);
    assert.ok(markup.includes(ESCAPED));
  }
  // An id that is not an id never reaches an attribute as markup.
  const odd = view.renderMergeDetail(unitedCluster({ merges: [merged({ id: '"><img src=x>' })] }), data, {});
  assertInert(odd);
});

test('«Unir problemas relacionados» vive en «Más»: dice qué hace y qué cuesta antes del botón, y por qué no puede cuando no puede', () => {
  const free = { available: true, reason: null };
  const data = signalsData({ mergeCandidates: 142, clusterTotals: { all: 0, needs: 0, defects: 0, ownerOnly: 0, solverPending: 0 } });
  assert.deepEqual(view.mergePlan(data), { count: 142, blockedReason: null, outdated: false, body: {} });
  const entry = view.renderMerge(data, {});
  assert.equal(entry, '<div class="more-item" role="group" aria-labelledby="signals-merge-title"><h3 id="signals-merge-title">Unir problemas relacionados</h3>'
    + '<p>Agrupa problemas con la misma solución entre <strong>142 problemas abordables</strong>. Puedes separarlos después.</p>'
    + '<p class="cost-note" id="signals-merge-cost">Usa el presupuesto de investigación</p>'
    + '<div class="run-actions"><button class="button " data-action="signals-merge" data-focus-key="signals-merge" aria-describedby="signals-merge-cost" >Unir ahora</button></div></div>');
  // It is one more entry of «Más», after the two that were there: no new button in the row.
  const panel = view.renderRunPanel(data, {});
  const more = panel.slice(panel.indexOf('data-evidence="menu:more"'), panel.indexOf('</details>', panel.indexOf('signals-merge-title')));
  assert.deepEqual([...more.matchAll(/<h3 id="([a-z-]+)">/g)].map(match => match[1]), ['signals-reclassify-title', 'signals-merge-title']);
  assert.equal(panel.slice(0, panel.indexOf('<div class="run-tools">')).includes('signals-merge'), false);

  // The last one says what it cost; a running one says so on the button.
  const after = signalsData({ mergeCandidates: 9, runs: [{ id: 'm', kind: 'merge', status: 'completed', finishedAt: 5, summary: { kind: 'merge', merges: 2, costUsd: 0.031 } }] });
  assert.match(view.renderMerge(after, {}), /Último coste <span class="num">0,03<\/span> USD · Presupuesto de investigación<\/p>/);
  const running = signalsData({ mergeCandidates: 9, running: true, runningKind: 'merge' });
  assert.match(view.renderMerge(running, {}), /<p class="run-note" id="signals-merge-note">Hay una unión de problemas en curso\.<\/p><div class="run-actions"><button class="button loading"[^>]* disabled><svg.*?<\/svg>Uniendo…<\/button>/);
  assert.equal(view.signalsStatus(running), 'Unión de problemas en curso.');
  assert.equal(view.signalsJobNoun(running), 'unión de problemas');
  // The search button is not the one that is busy, and the plans of the other jobs wait with the same words.
  const busyPanel = view.renderRunPanel(running, {});
  assert.match(busyPanel, /<button class="button primary " data-action="signals-run"[^>]* disabled>.*?Buscar señales<\/button><button class="button" data-signals-panel="manual"[^>]*>.*?Pegar una queja<\/button><\/div><p class="run-plan dots" id="signals-run-plan">.*<div class="run-instrument" data-running><p class="run-plan running" id="signals-run-note"><span class="progress" aria-hidden="true"><\/span><span>Unión de problemas en curso\.<\/span><\/p>/s);
  assert.equal(view.runPlan(running).blockedReason, 'Hay una unión de problemas en curso.');
  assert.equal(view.reclassifyPlan(running).blockedReason, 'Hay una unión de problemas en curso.');

  // Nothing to compare, no Claude, and a process from before this step: each says its own reason and disables the button.
  const none = signalsData({ mergeCandidates: 0 });
  assert.deepEqual([view.mergePlan(none).blockedReason, /data-action="signals-merge"[^>]* disabled/.test(view.renderMerge(none, {}))], ['Nada que unir: hace falta un nicho con al menos dos problemas abordables.', true]);
  assert.match(view.renderMerge(none, {}), /<p>Agrupa problemas con la misma solución\. Puedes separarlos después\.<\/p>/);
  const noClaude = signalsData({ mergeCandidates: 4, claude: { available: false, reason: 'Introduce tu clave de API en Configuración.' } });
  // Inside «Más» that reason is the same for every entry that spends: said once, above them, and each button points at it.
  const moreOff = view.renderRunPanel(signalsData({ clusters: [natureCluster({ id: 'c1' })], mergeCandidates: 4, claude: { available: false, reason: 'Introduce tu clave de API en Configuración.' } }))
    .match(/<div class="menu-panel more-panel">.*?signals-merge-title.*?<\/details>/s)![0];
  assert.match(moreOff, /^<div class="menu-panel more-panel"><p class="run-note blocked" id="signals-more-note">Introduce tu clave de API en Configuración\. <button class="text-button" data-action="settings" data-focus-key="more-settings">Abrir configuración<\/button><\/p><div class="more-item"/);
  assert.deepEqual([(moreOff.match(/Introduce tu clave/g) || []).length, (moreOff.match(/Abrir configuración/g) || []).length], [1, 1]);
  assert.match(moreOff, /data-action="signals-reclassify" data-focus-key="signals-reclassify" data-plan-token="plan-123" aria-describedby="signals-reclassify-scope signals-reclassify-cost signals-more-note" disabled>/);
  assert.match(moreOff, /data-action="signals-merge" data-focus-key="signals-merge" aria-describedby="signals-merge-cost signals-more-note" disabled>/);
  assert.doesNotMatch(moreOff, /signals-reclassify-note|signals-merge-note/);
  // A reason of its own stays with its entry: with Claude there and nothing to unite, only «Unir» says why, and nothing is said above.
  const moreNone = view.renderRunPanel(signalsData({ clusters: [natureCluster({ id: 'c1' })], mergeCandidates: 0 })).match(/<div class="menu-panel more-panel">.*?signals-merge-title.*?<\/details>/s)![0];
  assert.doesNotMatch(moreNone, /signals-more-note/);
  assert.match(moreNone, /id="signals-merge-note">Nada que unir: hace falta un nicho con al menos dos problemas abordables\.<\/p>.*aria-describedby="signals-merge-cost signals-merge-note" disabled>/s);
  // While a job runs each entry keeps its own line, as before: that one is not a refusal.
  assert.doesNotMatch(view.renderRunPanel(signalsData({ clusters: [natureCluster({ id: 'c1' })], mergeCandidates: 4, running: true, claude: { available: false, reason: 'x' } })), /signals-more-note/);
  assert.match(view.renderMerge(noClaude, {}), /<p class="run-note blocked" id="signals-merge-note">Introduce tu clave de API en Configuración\. <button class="text-button" data-action="settings" data-focus-key="merge-settings">Abrir configuración<\/button><\/p>/);
  const old = view.normalizeSignals({ niches: [niche()], clusters: [], runs: [], sources: { app_store: free }, claude: free, clusterTotals: { all: 3, needs: 3, defects: 0, ownerOnly: 0, solverPending: 0 } });
  assert.deepEqual([old.mergeOutdated, old.mergeCandidates], [true, 0]);
  assert.deepEqual(view.mergePlan(old), { count: null, blockedReason: 'Reinicia Assay para unir problemas: el proceso en marcha es anterior a este paso.', outdated: true, body: {} });
  assert.equal(view.renderMerge(old, {}), '<div class="more-item" role="group" aria-labelledby="signals-merge-title"><h3 id="signals-merge-title">Unir problemas relacionados</h3>'
    + '<p class="run-note blocked" id="signals-merge-note">Reinicia Assay para unir problemas: el proceso en marcha es anterior a este paso.</p>'
    + '<div class="run-actions"><button class="button " data-action="signals-merge" data-focus-key="signals-merge" aria-describedby="signals-merge-note" disabled>Unir ahora</button></div></div>');
});

test('el registro distingue las uniones durante la búsqueda de la última unión pedida y del historial de búsquedas', () => {
  const search = { id: 's1', kind: 'search', status: 'completed', finishedAt: Date.UTC(2026, 10, 15, 9), summary: { kind: 'search', signals: 80, opportunitiesCreated: 2, merges: 3, problemsMerged: 7, mergeCards: 1, costUsd: 0.45 } };
  const asked = { id: 'm1', kind: 'merge', status: 'completed', finishedAt: Date.UTC(2026, 10, 15, 10), summary: { kind: 'merge', merges: 2, problemsMerged: 5, mergeCards: 0, costUsd: 0.02, notes: ['[Turnos] Unión: «A» y «B» tienen ficha los dos; no se unen.'] } };
  const data = signalsData({ runs: [asked, search] });
  // The merge is the most recent run and still the last search is the search.
  assert.deepEqual([view.lastSearch(data)!.id, view.lastMerge(data)!.id, view.lastReclassification(data)], ['s1', 'm1', null]);
  const panel = view.renderRunPanel(data, { now: Date.UTC(2026, 10, 15, 12) });
  assert.match(panel, /<span class="run-label">Última búsqueda<\/span><span>15 nov, 10:00<\/span>/);
  assert.match(panel, /<h3 class="detail-label">Esta búsqueda<\/h3>.*<details class="run-activity" data-evidence="run-activity:s1">.*<dt>Uniones de problemas<\/dt>.*<\/details>.*<details class="run-maintenance"/s);
  assert.deepEqual(runFields(panel), [['Consumo registrado', '0,45 USD'], ['Uniones de problemas', '3'], ['Oportunidades creadas por unión', '1']]);
  assert.match(panel, /<h3 class="detail-label">Última unión<\/h3><p class="dots"><span>15 nov, 11:00<\/span><span><span class="num">2<\/span> uniones<\/span><span><span class="num">5<\/span> problemas unidos<\/span><span><span class="num">0<\/span> oportunidades nuevas<\/span><span><span class="num">0,02<\/span> USD<\/span><\/p><details class="run-diagnostics"[^>]+><summary [^>]+>1 aviso de la unión.*?<\/summary><ul tabindex="0" aria-label="Avisos de la unión"><li><strong>Turnos<\/strong> Unión: «A» y «B» tienen ficha los dos; no se unen\.<\/li><\/ul>/);
  // The cost beside «Buscar» is read from searches only.
  assert.match(panel, /<span class="run-cost">Última búsqueda <span class="num">0,45<\/span> USD<\/span>/);
  // A search that united nothing says nothing of it.
  const quiet = view.renderRunPanel(signalsData({ runs: [{ ...search, summary: { ...search.summary, merges: 0, mergeCards: 0 } }] }), { now: Date.UTC(2026, 10, 15, 12) });
  assert.doesNotMatch(quiet, /Uniones de problemas|Oportunidades creadas por unión|Última unión|run-maintenance/);

  // Ten searches later the server still sends the last union and the last reclassification behind them, and «Detalle»
  // still shows both; the list of earlier searches stays at nine.
  const many = signalsData({ runs: [...Array.from({ length: 10 }, (_, index) => ({ ...search, id: `s${index}`, finishedAt: search.finishedAt - index })),
    { ...asked, finishedAt: 5 }, { id: 'r0', kind: 'reclassify', status: 'completed', finishedAt: 4, summary: { kind: 'reclassify', clustersDue: 2, clustersReviewed: 2, costUsd: 0.02 } }] });
  const late = view.renderRunPanel(many, { now: Date.UTC(2026, 10, 15, 12) });
  assert.deepEqual([view.lastMerge(many)!.id, view.lastReclassification(many)!.id, historyRows(late).length], ['m1', 'r0', 9]);
  assert.match(late, /<h3 class="detail-label">Última reclasificación<\/h3>.*<h3 class="detail-label">Última unión<\/h3>/s);
  assert.match(view.renderReclassify(many, {}), /Último coste <span class="num">0,02<\/span> USD · Presupuesto de investigación/);

  assert.deepEqual(view.runOutcome(data), { message: 'Búsqueda terminada: 80 señales, 3 uniones y 2 oportunidades nuevas.', error: false });
  assert.deepEqual(view.runOutcome(data, 'merge'), { message: 'Unión terminada: 2 uniones · 0 oportunidades nuevas.', error: false });
  const single = signalsData({ runs: [{ ...asked, summary: { kind: 'merge', merges: 1, problemsMerged: 2, mergeCards: 1 } }] });
  assert.deepEqual(view.runOutcome(single, 'merge'), { message: 'Unión terminada: 1 unión · 1 oportunidad nueva.', error: false });
  const nothing = signalsData({ runs: [{ ...asked, summary: { kind: 'merge', merges: 0, problemsMerged: 0, mergeCards: 0 } }] });
  assert.deepEqual(view.runOutcome(nothing, 'merge'), { message: 'Unión terminada: no hay problemas que resolvería un mismo producto.', error: false });
  const stopReason = 'Unión detenida: Presupuesto de investigación agotado. Las uniones ya hechas se conservan.';
  const stopped = signalsData({ runs: [{ ...asked, status: 'stopped', summary: { kind: 'merge', merges: 1, problemsMerged: 2, mergeCards: 0, stopReason } }] });
  assert.deepEqual(view.runOutcome(stopped, 'merge'), { message: stopReason, error: true });
  assert.match(view.renderRunPanel(stopped, { now: Date.UTC(2026, 10, 15, 12) }), /<h3 class="detail-label">Última unión<\/h3>.*<span class="run-state" data-status="stopped">Detenida<\/span>.*<p class="run-failure" data-status="stopped">Unión detenida: Presupuesto de investigación agotado\. Las uniones ya hechas se conservan\.<\/p>/s);
  // A failure outside the run leaves no counts, and none is invented; the run is told apart by its summary too.
  const failed = signalsData({ runs: [{ id: 'm2', status: 'failed', finishedAt: 5, summary: { kind: 'merge', status: 'failed', errors: ['La unión de problemas falló.'], notes: [], costUsd: 0 } }] });
  assert.deepEqual([view.lastMerge(failed)!.id, view.lastSearch(failed)], ['m2', null]);
  assert.deepEqual(view.runOutcome(failed, 'merge'), { message: 'La unión de problemas falló.', error: true });
  assert.doesNotMatch(view.renderRunPanel(failed, {}), /uniones<\/span>/);
  assert.deepEqual(view.runOutcome(signalsData(), 'merge'), { message: 'Unión de problemas terminada.', error: false });
});

test('la pasada semanal es una fila más de «Ajustes de búsqueda»: interruptor, nichos plegados con su recuento y lo que gasta antes de gastar', () => {
  const limits = { runCapUsd: 1, reserveUsd: 5, blockedReason: null };
  const weekly = (fields: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    signalsData({ sources: ALL_SOURCES, scheduleLimits: limits, scheduleSources: ['hacker_news'], weekly: { schedule: 'off', niches: [], sources: ['web_scout'], lastAt: null, nextAt: null, ...fields }, ...extra });

  // Off and with nothing ticked: the switch, the folded list with the active niches and the paid line with its cap.
  const off = view.renderWeekly(weekly({}));
  assert.match(off, /<input type="checkbox" role="switch" id="signal-weekly" data-focus-key="signal-weekly"\s+><span><strong>Explorador web cada 7 días<\/strong><small>Solo en los nichos marcados y con búsqueda web disponible\. No arranca si a investigación le quedan menos de <span class="num">5,00<\/span> USD\.<\/small>/);
  assert.match(off, /<details class="fold weekly-niches" data-evidence="weekly-niches"><summary data-focus-key="weekly-niches">Nichos · ninguno marcado<svg[^>]*><path d="m9 5 7 7-7 7"\/><\/svg><\/summary>/);
  assert.match(off, /data-weekly-niche="turnos"/);
  assert.match(off, /data-weekly-niche="autonomos"/);
  assert.doesNotMatch(off, /data-weekly-niche="apagado"/, 'un nicho inactivo sin marcar no se ofrece');
  assert.match(off, /<p class="cost-note" id="signals-weekly-cost">La búsqueda y el análisis son de pago\. La última llamada puede superar el umbral de <span class="num">1,00<\/span> USD\.<\/p>$/);

  // On without niches it asks for one; with niches it says when the next pass starts.
  assert.match(view.renderWeekly(weekly({ schedule: 'weekly' })), /USD\. Marca al menos un nicho activo\.<\/p>$/);
  assert.match(view.renderWeekly(weekly({ schedule: 'weekly', niches: ['autonomos'] })), /Nichos · 1 marcado<svg[^>]*><path d="m9 5 7 7-7 7"\/><\/svg><\/summary>[\s\S]*La primera arranca en cuanto Assay esté libre\.<\/p>$/);
  const next = Date.UTC(2026, 10, 23, 1, 0);
  const on = view.renderWeekly(weekly({ schedule: 'weekly', niches: ['turnos', 'autonomos', 'apagado'], lastAt: next - 7 * 86_400_000, nextAt: next }), { now: next });
  assert.match(on, /id="signal-weekly"[^>]* checked/);
  assert.match(on, /Nichos · 2 marcados<svg[^>]*><path d="m9 5 7 7-7 7"\/><\/svg><\/summary>/, 'el inactivo marcado no cuenta');
  assert.match(on, /data-weekly-niche="apagado"[^>]*checked\s*><span>Apagado<small>Inactivo: no se busca<\/small>/);
  assert.match(on, /Próxima a partir del 23 nov, 02:00\.<\/p>$/);

  // Saving locks the switch and the boxes; without Claude it says the pass cannot run; without limits no figure is promised.
  const saving = view.renderWeekly(weekly({ schedule: 'weekly', niches: ['turnos'] }), { busy: new Set(['signals:weekly']) });
  assert.equal((saving.match(/ disabled>/g) || []).length, 3);
  assert.match(view.renderWeekly(weekly({}, { sources: { ...ALL_SOURCES, web_scout: { available: false, reason: 'Falta la clave de API.' } } })), /USD\. La búsqueda web no está disponible\.<\/p>$/);
  assert.match(view.renderWeekly(weekly({}, { scheduleLimits: null })), /id="signals-weekly-cost">La búsqueda y el análisis son de pago<\/p>$/);

  // A process from before the pass sends nothing: the row says how to get it.
  const outdated = signalsData({ sources: ALL_SOURCES, scheduleSources: ['hacker_news'] });
  assert.equal(outdated.weekly, null);
  assert.equal(view.renderWeekly(outdated), '<p class="panel-note">Reinicia Assay para programar la pasada semanal</p>');

  // The two schedules report their state on their own settings.
  const panel = view.renderRunPanel(weekly({ schedule: 'weekly', niches: ['turnos'] }));
  assert.ok(panel.indexOf('data-focus-key="setting:weekly"') > panel.indexOf('data-focus-key="setting:daily"'));
  const weeklyOn = /data-focus-key="setting:weekly"><span>Búsqueda semanal<\/span><span class="setting-status">Activa<\/span>/;
  const dailyOn = /data-focus-key="setting:daily"><span>Búsqueda diaria<\/span><span class="setting-status">Activa<\/span>/;
  assert.match(panel, weeklyOn);
  assert.doesNotMatch(panel, dailyOn);
  const both = view.renderRunPanel(weekly({ schedule: 'weekly', niches: ['turnos'] }, { schedule: 'daily' }));
  assert.match(both, weeklyOn);
  assert.match(both, dailyOn);
  assert.doesNotMatch(view.renderRunPanel(weekly({})), /class="setting-status"/);
  // Waiting for the research reserve is said when either schedule is on.
  const waiting = weekly({ schedule: 'weekly', niches: ['turnos'] }, { scheduleLimits: { ...limits, blockedReason: 'La búsqueda programada espera: a investigación le quedan 3,00 USD.' } });
  assert.match(view.renderRunPanel(waiting), /<p class="cost-note" id="signals-schedule-note">La búsqueda programada espera/);
});

test('una ficha que es el mismo problema que una ya investigada lo dice una vez; la nacida descartada ya lo dice en su motivo', () => {
  const twin = { id: 'signal-vieja', title: 'Cambiar turnos <sin> jefe', decision: 'researched', reason: 'La misma encargada y el mismo cambio.' };
  assert.equal(view.renderSimilarNote({ status: 'candidate', similarTo: twin }),
    '<p class="panel-note similar">Ya investigada en «Cambiar turnos &lt;sin&gt; jefe». <small>La misma encargada y el mismo cambio.</small></p>');
  assert.equal(view.renderSimilarNote({ status: 'dismissed', similarTo: { ...twin, decision: 'dismissed' } }), '');
  assert.equal(view.renderSimilarNote({ status: 'dismissed', similarTo: twin }), '');
  for (const value of [{}, { similarTo: null }, { similarTo: 'x' }, null]) assert.equal(view.renderSimilarNote(value), '');
});

test('cada pestaña dice de qué se compone; los nichos inactivos se cuentan en «Todos»; «Prioridad baja» nombra lo que ya tiene herramientas', () => {
  assert.equal(view.lowPriorityBreakdown(10, 3, 4), '3 que solo arregla su dueño, 4 que ya tienen herramientas, 3 fallos o precio de apps sustituibles');
  assert.equal(view.lowPriorityBreakdown(5, 0, 5), '5 que ya tienen herramientas');
  assert.equal(view.lowPriorityBreakdown(2, 1, 1), '1 que solo arregla su dueño, 1 que ya tiene herramientas');
  // A server from before `covered` keeps the earlier sentence.
  assert.equal(view.lowPriorityBreakdown(4, 1), '1 que solo arregla su dueño, 3 fallos o precio de apps sustituibles');
  const ready = natureCluster({ id: '33333333-3333-4333-8333-333333333333', nature: 'unmet_need', researchPriority: 'high', independentOrigins: 4 });
  const waiting = natureCluster({ id: '44444444-4444-4444-8444-444444444444', nature: 'missing_feature', researchPriority: 'medium', independentOrigins: 1 });
  const covered = natureCluster({ id: '55555555-5555-4555-8555-555555555555', nature: 'covered', solver: 'third_party', researchPriority: 'low', independentOrigins: 2 });
  const data = signalsData({ clusters: [ready, waiting, covered], clusterTotals: { all: 3, needs: 2, defects: 1, ownerOnly: 0, solverPending: 0, ready: 1, covered: 1, inactive: 4 } });
  const play = view.renderClusters(data, {});
  assert.match(play, /<p class="panel-note filter-breakdown" id="signals-stage-note">Tienen una oportunidad activa o reúnen 3 orígenes independientes<\/p>/);
  assert.match(view.renderClusters(data, { clusterFilter: 'waiting' }), /id="signals-stage-note">Esperan más quejas: con 3 orígenes independientes generan una oportunidad automáticamente<\/p>/);
  assert.match(view.renderClusters(data, { clusterFilter: 'decided' }), /id="signals-stage-note">Su oportunidad está descartada y sigue recibiendo las quejas nuevas<\/p>/);
  // Problems of inactive niches are said where everything is listed, not over what is in play.
  assert.doesNotMatch(play, /filter-inactive/);
  assert.match(view.renderClusters(data, { clusterFilter: 'all' }), /<p class="panel-note filter-inactive" id="signals-clusters-inactive">4 problemas de nichos inactivos no se muestran ni se cuentan<\/p>/);
  assert.doesNotMatch(view.renderClusters(data, { clusterFilter: 'all' }), /filter-breakdown/);
  const low = view.renderClusters(data, { clusterFilter: 'defects' });
  assert.match(low, /id="signals-low-priority">1 que ya tiene herramientas<\/p>/);
  assert.match(low, /<span class="nature-tag covered">(<svg[^>]*>.*?<\/svg>)Ya hay herramientas<\/span>/);
  // With no inactive niche, or a server from before the count, there is no note.
  assert.doesNotMatch(view.renderClusters(signalsData({ clusters: [ready], clusterTotals: { all: 1, needs: 1, defects: 0, ownerOnly: 0, solverPending: 0, ready: 1, covered: 0, inactive: 0 } }), { clusterFilter: 'all' }), /filter-inactive/);
  assert.doesNotMatch(view.renderClusters(signalsData({ clusters: [ready], clusterTotals: { all: 1, needs: 1, defects: 0 } }), { clusterFilter: 'all' }), /filter-inactive/);
});

test('la ficha abierta dice el hueco que dejan las herramientas que hay, o que puede que ya lo resuelvan; la descartada no repite su motivo', () => {
  const base = { verdict: 'underserved', sure: true, tools: ['Turnario', 'Cuadrantes <Pro>'], gap: 'No dejan permutar turnos desde el móvil.', reason: 'Siguen con WhatsApp.' };
  assert.equal(view.renderCoverageNote({ status: 'candidate', coverage: base }),
    '<p class="panel-note coverage"><strong>Qué falta</strong> · No dejan permutar turnos desde el móvil. <small>Alternativas · Turnario y Cuadrantes &lt;Pro&gt;.</small> <small>Siguen con WhatsApp.</small></p>');
  assert.equal(view.renderCoverageNote({ status: 'candidate', coverage: { ...base, verdict: 'uncovered', tools: [] } }),
    '<p class="panel-note coverage"><strong>Qué falta</strong> · No dejan permutar turnos desde el móvil. <small>Sin herramientas conocidas.</small> <small>Siguen con WhatsApp.</small></p>');
  assert.equal(view.renderCoverageNote({ status: 'candidate', coverage: { ...base, verdict: 'covered', sure: false, gap: '' } }),
    '<p class="panel-note coverage"><strong>Posibles alternativas</strong> · Turnario y Cuadrantes &lt;Pro&gt; <small>Siguen con WhatsApp.</small></p>');
  // Reopened by the owner against a sure verdict: it still says what the screening found.
  assert.equal(view.renderCoverageNote({ status: 'observing', coverage: { ...base, verdict: 'covered', tools: ['Turnario'], reason: '' } }),
    '<p class="panel-note coverage"><strong>Alternativas que lo cubren</strong> · Turnario</p>');
  assert.equal(view.renderCoverageNote({ status: 'candidate', coverage: { ...base, gap: '', tools: [], reason: '' } }), '');
  assert.equal(view.renderCoverageNote({ status: 'dismissed', coverage: base }), '');
  for (const value of [{}, { coverage: null }, { coverage: { ...base, verdict: 'quizá' } }, { coverage: { ...base, verdict: 'covered', tools: [] } }, null]) assert.equal(view.renderCoverageNote(value), '');
});

test('Señales muestra los totales de problemas una sola vez y permite abrir su oportunidad', () => {
  const data = signalsData({ funnel: { items: 4546, itemsPending: 1, itemsIrrelevant: 1996, itemsError: 4, signals: 2545, signalsUnclustered: 219 },
    clusters: [natureCluster({ id: 'c1', opportunityId: 'signal-1', nature: 'unmet_need', researchPriority: 'high' })], clusterTotals: { all: 1637, needs: 711, defects: 926 } });
  const opportunities = [realCard({ status: 'researched', research: report({ assessment: 'supported' }), signalNature: 'unmet_need', researchPriority: 'high' })];
  const page = view.renderSignalsView(data, { opportunities });
  assert.doesNotMatch(page, /Oportunidades de señal real|Datos de búsqueda|4\.546/);
  assert.ok(page.indexOf('class="runbar"') < page.indexOf('class="problems signals-clusters"'));
  assert.match(page, /data-open-opportunity="signal-1"[^>]+>Ver oportunidad/);
  assert.equal(page.match(/<span>Todos<\/span><span class="num">1\.637<\/span><\/button>/g)?.length, 1);
  assert.equal(page.match(/<span>Prioridad baja<\/span><span class="num">926<\/span><\/button>/g)?.length, 1);
});

test('la sugerencia indica qué pasada puede usarla y evita prometer una búsqueda fuera de horario', () => {
  const turnos = niche({ id:'turnos' });
  const now=Date.parse('2026-03-01T10:00:00Z');
  const data = signalsData({
    schedule:'daily', scheduleSources:['hacker_news'],searchClock:{daily:{nextAt:now+86400000}},
    weekly:{schedule:'weekly',niches:['turnos'],nextAt:now+2*86400000},
    claude:{available:true},sources:{hacker_news:{available:true},web_scout:{available:true},app_store:{available:true}},
  });
  assert.match(view.nicheSchedule(data,turnos,'webQueries',now),/semanal a partir del 3 mar, 11:00/);
  assert.match(view.nicheSchedule(data,turnos,'hnQueries',now),/diaria a partir del 2 mar, 11:00/);
  assert.match(view.nicheSchedule(data,turnos,'appStoreTerms',now),/Sin programar/);
  assert.match(view.nicheSchedule(data,{...turnos,enabled:false},'hnQueries',now),/inactivo/);
  assert.match(view.nicheSchedule(data,{...turnos,id:'otros'},'webQueries',now),/Sin programar/);
});

test('dos fuentes enlazadas y una nota conservan tres citas, dos orígenes y el contexto de la nota', () => {
  const note = quote({id: 'manual-1', rawItemId: 'item-1', source:'manual', sourceGrade:'manual_text', url:'', originKey:'manual:1',
    who:'Encargado', workaround:'Rehacer el cuadrante en papel', frequency:'unknown'});
  const card = realCard({signalEvidence:[quote(),quote({id:'doble',originKey:'web:otro',url:'https://otro.example/'}),note]});
  assert.equal(view.renderEvidenceCounts(card), '3 citas reales · 2 orígenes independientes');
  const html = view.renderQuote(note);
  assert.match(html,/Vincular fuente/);
  assert.match(html,/data-link-source="item-1"/);
  assert.match(html,/Encargado.*Rehacer el cuadrante en papel.*¿Con qué frecuencia ocurre\?/);
  assert.match(view.renderQuote({...note,frequency:'weekly'}), /Frecuencia.*Semanal/);
  assert.match(view.renderDemand({workaroundCount:3,workaroundQuotes:4}),/3 orígenes describen un apaño · 4 citas/);
});

test('el panel ajusta solo el recuento de una leyenda antigua de la misma muestra y conserva el original', () => {
  const limits = ['Se apoya en 45 citas de 45 orígenes independientes (Hacker News).', 'Límite observado durante la visita.'];
  const card = realCard({limitations: [...limits]});
  const html = view.renderSignalEvidence(card, {problem:{signalCount:45, independentOrigins:33}});
  assert.match(html, /45 citas de 33 orígenes independientes \(Hacker News\)/);
  assert.match(html, /Límite observado durante la visita/);
  assert.deepEqual(card.limitations,limits);
  assert.match(view.renderSignalEvidence(card, {problem:{signalCount:48, independentOrigins:31}}), /45 citas de 45 orígenes/);
});

test('Señales muestra cobertura y próxima continuación sin abrir el historial y excluye cargos inciertos',()=>{
  const now=Date.UTC(2026,11,1,16);
  const data=signalsData({schedule:'daily',heldNiches:['turnos'],pendingByNiche:{turnos:8},pendingItems:8,
    searchClock:{daily:{enabled:true,nextAt:now+86400000,coverage:{state:'waiting',completed:4,total:34,pending:29,resumeAt:now+300000}}}});
  const html=view.renderRunPanel(data,{now});
  assert.match(html,/4 de 34 nichos completados/);
  assert.match(html,/29 por retomar/);
  assert.match(html,/Se reanuda a partir del 1 dic, 17:05/);
  assert.match(html,/En pausa por consumo sin confirmar.*Turnos.*href="#budget"/s);
  assert.doesNotMatch(html,/data-action="signals-analyze"/);
  assert.deepEqual(view.runPlan(data).selectedNicheIds,['autonomos']);
  assert.equal(data.nextDailyAt,now+300000);
});
