import { compareRoutes, prototypeScenario } from '../tests/stage-fixtures.ts';
// Exercise the complete dossier in Chromium. Only the provider transport is simulated.
import assert from 'node:assert/strict';
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ClaudeClient } from '../src/claude.ts';
import { createApplication } from '../src/server.ts';
import { checkPrototype } from '../src/research.ts';

const { chromium } = await import(process.env.ASSAY_PLAYWRIGHT_MODULE || 'playwright');
const url = 'https://example.test/turnos';
const quote = 'La aplicación no permite intercambiar turnos desde el móvil.';
const report = {
  summary: 'La alternativa funciona solo en escritorio.',
  recommendation: 'explore', addressable: true, nextTest: 'Comprobar el cambio por teléfono.',
  alternatives: [{ name: 'Turnario', url, fit: 'Organiza cuadrantes.', limitations: quote }],
  decisiveEvidence: { kind: 'gap', alternative: 'Turnario', url, quote, criterion: 'Intercambiar turnos' },
  counterEvidence: ['Es posible llamar a la encargada.'],
};
const idea = {
  ...compareRoutes,
  oneLiner: 'Intercambios confirmados desde el móvil.', targetUser: 'Personal de hostelería',
  situation: 'Cambio de turno', currentWorkaround: 'Teléfono', valueProposition: 'Un único registro',
  differentiation: [{ alternative: 'Turnario', weakness: 'Solo escritorio', angle: 'Cambio en móvil' }],
  mvpScope: ['Intercambiar turnos'], outOfScope: ['Nóminas'], whoPays: 'El restaurante',
  pricingHypothesis: 'Mensual', cheapestTest: 'Probar con un local',
  interviewQuestions: ['¿Cuál fue el último cambio?'], riskiestAssumptions: ['Que se use a diario'],
};
const lab = {
  cast: ['Cocina','Barra','Dirección','Compras'].map(role => ({ role, description: 'Cambio semanal', anchoredOn: ['a-1'], stance: 'Duda' })),
  week: ['Lunes','Jueves','Domingo'].map(day => ({ day, moment: 'Cena', whatHappens: 'Se cambia el turno', friction: 'Sin conexión' })),
  objections: [{ role: 'Barra', objection: 'El horario ya está impreso', severity: 'medium' }],
  interviewGuide: [{ role: 'Cocina', questions: ['¿Cómo intercambiaste el último turno?'] }],
  adoptionBlockers: ['Sin móvil'], edgeCases: ['Cambio doble'], suggestedQueries: ['problemas de cuadrante'],
  killCriteria: ['Nadie recuerda cambios'],
};
const prototype = {
  scenario: prototypeScenario,
  html: '<!doctype html><html lang="es"><head><title>Ejemplo de prueba</title></head><body><h1>Cuadrante de ejemplo</h1>' +
    '<p data-assay-example>Turno ficticio del jueves</p><p data-assay-state id="estado">Cambio pendiente</p>' +
    '<button onclick="document.getElementById(&quot;estado&quot;).textContent=&quot;Cambio confirmado&quot;">Confirmar el cambio</button></body></html>',
  notes: 'Prueba local',
};
const calls = [], scopedCalls = [];
async function provider(endpoint, init) {
  const request = JSON.parse(init.body);
  assert.doesNotMatch(JSON.stringify(request), /NOTA PRIVADA/);
  const input = JSON.parse(request.messages[0].content);
  const scoped = input.opportunity?.focusedTask || input.taskEvidenceIds?.includes('b-1');
  if (scoped) {
    assert.doesNotMatch(JSON.stringify(request), /Reseña 3|Leer el cuadrante|informe general/);
    if (request.tools) assert.equal(input.realEvidence.length, 1);
    else assert.deepEqual(input.taskEvidenceIds, ['b-1']);
  }
  if (String(endpoint).endsWith('/count_tokens')) return Response.json({ input_tokens: 1000 });
  const schema = request.output_config?.format?.schema?.properties;
  const content = request.tools ? report : schema?.cast ? lab : schema?.oneLiner ? idea : prototype;
  if (scoped && !request.tools) {
    assert.equal(input.title ?? input.opportunity.title, 'Intercambiar turnos');
    assert.deepEqual(input.signalEvidence.map(item => item.id), ['b-1']);
    if (content !== idea) assert.equal(input.idea.selectedRoute.kind, 'tool');
    if (content === prototype) assert.equal(input.syntheticObjection, lab.objections[0].objection);
  }
  if (!request.tools && !scoped) {
    const material = JSON.parse(request.messages[0].content);
    assert.equal(material.research.decisiveEvidence.criterion, 'Intercambiar turnos');
    assert.equal(material.taskEvidenceIds.length, 3);
    if (content === idea) assert.equal(material.testCounts.covered, 1);
    else assert.equal(material.idea.selectedRoute.kind, 'tool');
    if (content === prototype) assert.equal(material.syntheticObjection, lab.objections[0].objection);
  }
  (scoped ? scopedCalls : calls).push(content);
  return Response.json({
    stop_reason: 'end_turn', usage: { input_tokens: 1000, output_tokens: 100, server_tool_use: { web_search_requests: request.tools ? 1 : 0 } },
    content: [{ type: 'text', text: JSON.stringify(scoped && content === lab
      ? { ...lab, cast: lab.cast.map(person => ({ ...person, anchoredOn: ['b-1'] })) } : content), ...(request.tools ? { citations: [
      { type: 'web_search_result_location', url, title: 'Reseñas', cited_text: quote },
    ] } : {}) }],
  });
}
function fixture(id, title) {
  return {
    id, title, problem: title, status: 'candidate', createdAt: 1, updatedAt: 1,
    confidenceLabel: 'Señal real', synthetic: false, provenance: { realSignal: true },
    agentIds: [], evidenceIds: [], limitations: [], researchPriority: 'high', solver: 'third_party',
    signalNature: 'unmet_need', signalEvidence: [1,2,3].map(i => ({
      id: id + '-' + i, source: 'hacker_news', url: url + '/' + i, originKey: 'person-' + i,
      quote: 'Necesito intercambiar turnos por teléfono. Reseña ' + i,
      currentTool: i === 3 && id === 'a' ? 'Cooklist' : '', verification: 'verbatim',
    })),
  };
}

const directory = await mkdtemp(join(tmpdir(), 'assay-dossier-'));
const start = () => createApplication({
  dataDir: directory, tickEnabled: false, openCli: { path: null },
  fetchImpl: async () => { throw new Error('No se permiten solicitudes externas.'); },
  clientFactory: options => new ClaudeClient({ ...options, fetchImpl: provider }),
});
let app, browser;
try {
  app = await start();
  await app.engine.control({ action: 'pause' });
  await app.engine.mutate(world => world.opportunities.push(
    fixture('a', 'Intercambiar turnos'), fixture('b', 'Leer el cuadrante'),
    { ...fixture('c', 'Avisar a la encargada'), status: 'dismissed', dismissedAt: 10, dismissalReason: 'Ya estaba cubierto', newSignalsSinceDismissal: 1 },
  ));
  const address = await app.listen(0);
  const post = (path, body) => fetch(address + '/api/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await post('settings', { apiKey: 'sk-ant-synthetic-value-only', billingDay: 16, pilotEnabled: false })).status, 200);
  browser = await chromium.launch({ executablePath: process.env.ASSAY_CHROME });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => new URL(route.request().url()).origin === address ? route.continue() : route.abort());
  const get = selector => page.locator(selector);
  const click = selector => get(selector).click();
  const fill = (selector, text) => get(selector).fill(text);
  const card = id => app.engine.getState().opportunities.find(item => item.id === id);
  const read = async () => (await (await fetch(address + '/api/opportunities/a')).json()).card;
  const link = id => address + '/#opportunities/case/' + id + '/signal';
  await page.goto(link('b'));
  await fill('#mesa-query', 'cooklist');
  await get('#mesa-query').press('Enter');
  await page.waitForURL(link('a'));
  await click('.potential > summary');
  await click('[data-contrast-open="finding"]');
  await get('#finding-dimension').selectOption('payment');
  await get('#finding-result').selectOption('positive');
  await fill('#contrast-note','NOTA PRIVADA sobre un pago real');
  await click('#contrast-dialog [type=submit]');
  assert.ok(await get('#contrast-dialog').isVisible());
  await get('[name=paid]').check();
  await click('#contrast-dialog [type=submit]');
  await get('.potential').filter({ hasText: 'sobre un pago real' }).waitFor();
  await click('[data-opportunity-tab="research"]');
  await page.reload();
  await get('#mesa-pane-research:not([hidden]) [data-neighborhood="a"]').waitFor();
  assert.equal(await get('#mesa-query').inputValue(), 'cooklist');
  await fill('#mesa-query', '');
  await click('[data-focus-key="review:enter"]');
  await get('[data-action="review-next"][aria-keyshortcuts="J"]:enabled').waitFor();
  await get('.mesa-case').press('j');
  await get('[data-opportunity-card="b"]').waitFor();
  await page.keyboard.press('k');
  await get('[data-opportunity-card="a"] [data-contrast-open]').first().waitFor();
  await page.keyboard.press('c');
  await get('#contrast-outcome').selectOption('inconclusive');
  await fill('#contrast-tool', 'Turnario');
  await fill('#contrast-criterion', 'Intercambiar turnos');
  await fill('#contrast-note', 'NOTA PRIVADA');
  await fill('#contrast-question', '¿Funciona en el móvil?');
  await page.keyboard.press('Escape');
  await get('#contrast-dialog').waitFor({ state: 'detached' });
  await click('[data-contrast-open="contrast"]');
  assert.equal(await get('#contrast-note').inputValue(), 'NOTA PRIVADA');
  await click('#contrast-dialog [type=submit]');
  await get('.contrast-result').waitFor();
  await click('.contrast-related summary');
  await get('#contrast-target').selectOption('b');
  await click('[data-contrast-link]');
  await get('[data-contrast-unlink="b"]').waitFor();
  assert.equal(await get('.contrast-related summary:focus').count(), 1);
  assert.deepEqual(card('b').relatedIds, ['a']);
  await click('[data-contrast-unlink="b"]');
  await get('[data-contrast-unlink="b"]').waitFor({ state: 'detached' });
  assert.equal(card('b').relatedIds, undefined);
  await get('[data-action="review-investigate"]:enabled').waitFor();
  await get('.mesa-case').press('i');
  await get('[data-research="a"]:enabled').waitFor();
  const before = await read();
  await click('[data-research="a"]');
  await get('[data-interview-decision="a"]:enabled').waitFor();
  assert.equal(card('a').research.citationDiagnostics.supported, 1);
  assert.equal((await post('opportunities/a/research', { caseVersion: before.caseVersion })).status, 400);
  assert.equal(calls.length, 1);
  await click('[data-interview-decision="a"]');
  await fill('#interview-note', 'Comprobar el turno de tarde');
  await click('#interview-yes');
  await get('#interview-error:visible').waitFor();
  assert.equal(card('a').interviewReview, undefined);
  for (const checkbox of await get('#interview-evidence input').all()) await checkbox.check();
  assert.match(await get('#interview-count').textContent(), /3 orígenes/);
  if (process.env.ASSAY_SECONDARY_CAPTURES) await page.screenshot({path:join(process.env.ASSAY_SECONDARY_CAPTURES,'entrevistas.png')});
  await click('#interview-yes');
  await click('[data-contrast-open="interview-notes"][data-slot="1"]:visible');
  await fill('#contrast-profile', 'Personal de barra');
  await fill('#contrast-note', 'NOTA PRIVADA');
  await get('#contrast-response').selectOption('accepted');
  await fill('#contrast-commitment', 'Repetir la prueba');
  await click('#contrast-dialog [type=submit]');
  await get('.contrast-plan summary').filter({ hasText: '1/5' }).click();
  await click('[data-edit][data-slot="1"]');
  await fill('#contrast-note', 'NOTA PRIVADA corregida');
  await click('#contrast-dialog [type=submit]');
  await get('.contrast-plan .contrast-note').filter({ hasText: 'corregida' }).waitFor();
  assert.equal(card('a').interviewNotes.length, 2);
  for (let slot = 2; slot <= 5; slot++) {
    await click(`.contrast-plan > [data-slot="${slot}"]`);
    await fill('#contrast-profile', 'Equipo de tarde ' + slot);
    await fill('#contrast-note', 'Una corrección manual');
    await get('#contrast-response').selectOption(slot === 2 ? 'declined' : 'pending');
    await click('#contrast-dialog [type=submit]');
  }
  await get('.contrast-result').filter({ hasText: '1 compromiso · 1 rechazo · 3 sin respuesta' }).waitFor();
  await click('[data-contrast-open="interview-decision"]');
  await get('#contrast-decision').selectOption('continue');
  await fill('#contrast-note', 'Probar el cambio de turno en el piloto');
  await click('#contrast-dialog [type=submit]');
  await get('.contrast-result').filter({ hasText: 'Continuar' }).waitFor();
  await click('[data-contrast-open="contrast"]');
  await get('#contrast-outcome').selectOption('covered');
  await fill('#contrast-tool', 'Turnario');
  await fill('#contrast-criterion', 'Cambiar guardia');
  await fill('#contrast-note', 'Funciona para usuarios de pago');
  await click('#contrast-dialog [type=submit]');
  await click('[data-contrast-open="contrast-review"]');
  await fill('#contrast-note', 'El criterio exige que no se contrate otro plan.');
  await click('#contrast-dialog [type=submit]');
  await get('.contrast-result').filter({ hasText: 'Continuar' }).waitFor();
  await click('[data-opportunity-tab="idea"]');
  await get('#idea-share-counts').check();
  await click('[data-idea="a"]');
  await get('[data-idea-route="a"][data-choice="tool"]').waitFor();
  assert.ok(await get('[data-lab="a"]').isDisabled());
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await get('.route-options > li').count(), 3);
  if (process.env.ASSAY_SECONDARY_CAPTURES) {
    await get('#toast-region .toast').first().waitFor({state:'hidden'});
    await get('.route-options').screenshot({path:join(process.env.ASSAY_SECONDARY_CAPTURES,'propuestas.png')});
  }
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.setViewportSize({ width: 1280, height: 720 });
  await click('[data-idea-route="a"][data-choice="tool"]');
  await get('[data-lab="a"]:enabled').waitFor();
  await click('[data-lab="a"]');
  await get('[data-lab="a"]:enabled').filter({ hasText: 'Repetir ensayo' }).waitFor();
  await click('[data-prototype="a"]');
  await click('[data-preview="a"]');
  await page.frameLocator('#prototype-frame').getByText('Cuadrante de ejemplo').waitFor();
  assert.equal(await get('#prototype-frame').getAttribute('sandbox'), 'allow-scripts');
  await page.keyboard.press('Escape');
  await get('#prototype-dialog').waitFor({ state: 'hidden' });
  const receipt = page.waitForResponse(r => r.url().endsWith('/a/prototype-test'), { timeout: 35000 });
  await click('[data-prototype-test="a"][data-kind="technical"]');
  const response = await receipt;
  assert.equal(response.status(), 200, (await response.json()).error);
  assert.equal(card('a').prototype.checks.at(-1)?.outcome, 'passed', card('a').prototype.checks.at(-1)?.note);
  await get('.prototype-progress').filter({ hasText: 'Recorrido técnico · Superado' }).waitFor({ timeout: 16000 });
  await click('[data-evidence="prototype-human:a"] > summary');
  await get('.prototype-observation select').selectOption('assisted');
  await fill('.prototype-observation textarea', 'NOTA PRIVADA sobre un control difícil de encontrar.');
  await click('[data-prototype-test="a"][data-kind="human"]');
  await get('.prototype-progress').filter({ hasText: '0 de 1 sin ayuda' }).waitFor();
  if (process.env.ASSAY_SECONDARY_CAPTURES) {
    await get('#toast-region .toast').first().waitFor({state:'hidden'});
    await get('.prototype-scenario').screenshot({path:join(process.env.ASSAY_SECONDARY_CAPTURES,'pruebas.png')});
  }
  assert.deepEqual(calls, [report, idea, lab, prototype]);
  assert.ok((await read()).attributedCost.knownUsd > 0);
  await click('[data-opportunity-tab="history"]');
  await get('.contrast-history').getByText('NOTA PRIVADA corregida').waitFor();
  await get('[data-review-dismiss="a"]:enabled').waitFor();
  await get('.mesa-case').press('d');
  await fill('#opportunity-review-reason', 'La alternativa ya cubre el paso');
  await click('#opportunity-review-submit');
  await get('[data-opportunity-card="b"]').waitFor();
  await page.goto(link('c'));
  await click('[data-contrast-open="dismissal-comparison"]');
  await get('#contrast-outcome').selectOption('contradicts');
  await fill('#contrast-note', 'La aplicación dejó de enviar avisos');
  await get('#contrast-reference').selectOption('c-3');
  await click('#contrast-dialog [type=submit]');
  await get('.contrast-result').filter({ hasText: 'Contradice' }).waitFor();
  await click('[data-review-reopen="c"]');
  await fill('#opportunity-review-reason', 'He comprobado que ya no funciona');
  await click('#opportunity-review-submit');
  await get('[data-opportunity-card="c"]').waitFor({ state: 'detached' });
  await app.engine.mutate(world => {
    const current = world.opportunities.find(item => item.id === 'b');
    Object.assign(current, { resolutionSuggested: true, researchRevision: 'rev-b',
      research: { recommendation: 'resolved', summary: 'La alternativa ya permite leerlo.' } });
  });
  await page.goto('about:blank');
  await page.goto(address + '/#opportunities/case/b/research');
  await click('.keep-reason summary');
  await fill('[data-keep-field="condition"]', 'Probar con la nueva versión');
  await click('[data-keep="b"]');
  await get('.contrast-result').filter({ hasText: 'Probar con la nueva versión' }).waitFor();
  assert.equal(card('b').resolutionSuggested, false);
  assert.equal(card('b').reviewHistory.at(-1).condition, 'Probar con la nueva versión');
  // A grouped, previously restricted case. A separate task can advance on its own evidence.
  await app.engine.mutate(world => {
    const current = world.opportunities.find(item => item.id === 'b');
    current.research = { recommendation: 'insufficient_evidence', addressable: false, summary: 'informe general' };
    current.reviewHistory = [];
    current.status = 'observing';
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('about:blank');
  await page.goto(address + '/#opportunities/case/b/research');
  await click('.mesa-case-tools [data-hypothesis-new="b"]');
  const dialog = '#hypothesis-dialog ';
  const submit = () => click(dialog + 'button[type=submit]');
  await get(dialog + '[name=seed]').selectOption('b-2');
  await fill(dialog + '[name=task]', 'Comprobar el segundo turno');
  await submit();
  await get('.hypothesis-entry').filter({ hasText: 'segundo turno' }).waitFor();
  await page.waitForURL(address + '/#opportunities/case/b/idea');
  const first = card('b').hypotheses[0].id;
  await click('[data-evidence="hypothesis-detail:' + first + '"] > summary');
  await click('[data-hypothesis-archive="' + first + '"]');
  await click('[data-evidence="hypothesis-archive:b"] > summary');
  await click('[data-hypothesis-restore="' + first + '"]');
  await get('[data-hypothesis-research="' + first + '"]').waitFor();
  await click('#mesa-pane-idea [data-hypothesis-new="b"]');
  await get(dialog + '[name=seed]').selectOption('b-1');
  await fill(dialog + '[name=task]', 'Intercambiar turnos');
  await fill(dialog + '[name=question]', '¿Se puede hacer desde el teléfono?');
  await fill(dialog + '[name=solution]', 'NOTA PRIVADA de la propuesta');
  await fill(dialog + '[name=test]', 'NOTA PRIVADA de la prueba');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await submit();
  await get('.hypothesis-entry').filter({ hasText: 'Intercambiar turnos' }).waitFor();
  assert.equal(card('b').hypotheses.length, 2);
  assert.deepEqual(scopedCalls, []);
  const second = card('b').hypotheses[1].id;
  const investigate = '[data-hypothesis-research="' + second + '"]';
  await click(investigate);
  const confirm = '[data-hypothesis-id="' + second + '"] [data-research="b"]:enabled';
  await get(confirm).waitFor();
  assert.equal(await get('[data-research="b"]').count(), 1);
  await click('[data-action="review-cancel"]');
  assert.deepEqual(scopedCalls, []);
  await click(investigate);
  await click(confirm);
  await get('[data-hypothesis-activate="' + second + '"]').waitFor();
  assert.equal(card('b').research.summary, 'informe general');
  assert.equal(card('b').hypotheses[0].report, undefined);
  assert.ok(await get('[data-idea="b"]').isDisabled());
  await page.reload();
  await click('[data-hypothesis-activate="' + second + '"]');
  await submit();
  await get('[data-idea="b"]:enabled').waitFor();
  assert.equal(card('b').research.focus.hypothesisId, second);
  assert.equal(await get('[data-interview-decision="b"]:enabled').count(), 0);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.setViewportSize({ width: 1280, height: 720 });
  await click('[data-idea="b"]');
  await get('[data-idea-route="b"][data-choice="tool"]').waitFor();
  assert.deepEqual(card('b').idea.taskEvidenceIds, ['b-1']);
  await click('[data-idea-route="b"][data-choice="tool"]');
  await click('[data-lab="b"]:enabled');
  await get('[data-lab="b"]:enabled').filter({ hasText: 'Repetir ensayo' }).waitFor();
  assert.ok(card('b').lab.cast.every(person => person.anchoredOn[0] === 'b-1'));
  await click('[data-prototype="b"]:enabled');
  await click('[data-preview="b"]');
  await page.frameLocator('#prototype-frame').getByText('Cuadrante de ejemplo').waitFor();
  await page.keyboard.press('Escape');
  await get('#prototype-dialog').waitFor({ state: 'hidden' });
  assert.deepEqual(scopedCalls, [report, idea, lab, prototype]);
  const budgetState = await (await fetch(address + '/api/state?view=budget')).json();
  assert.equal(budgetState.budget.researchOutcomes.supported, 2);
  assert.doesNotMatch(JSON.stringify(budgetState), /NOTA PRIVADA/);
  await page.close();
  assert.deepEqual(errors, []);
  await app.close();
  app = await start();
  assert.equal(card('c').dismissalComparisons.length, 1);
  assert.equal(card('c').status, 'observing');
  assert.equal(card('b').reviewHistory.at(-1).researchSnapshot.summary, 'informe general');
  assert.equal(card('b').hypotheses.length, 2);
  assert.equal(card('b').prototype.status, 'generated');
  assert.equal(card('a').status, 'dismissed');
  assert.equal(card('a').findings[0].dimension,'payment');
  assert.equal(card('a').interviewNotes.length, 6);
  assert.equal(card('a').interviewNotes.findLast(item => item.slot === 1).note, 'NOTA PRIVADA corregida');
  assert.equal(card('a').prototype.status, 'generated');
  assert.deepEqual(card('a').prototype.checks.map(test => [test.kind, test.outcome]), [['technical', 'passed'], ['human', 'assisted']]);
  // A static document can have the correct button, initial state and example. It still cannot pass.
  const inert = { id: '00000000-0000-4000-8000-000000000000', scenario: prototypeScenario };
  const location = join(directory, 'prototypes', inert.id);
  await mkdir(location);
  await writeFile(join(location, 'index.html'), prototype.html.replace(/ onclick="[^"]+"/, ''));
  assert.equal((await checkPrototype(inert, directory)).outcome, 'failed');
  assert.equal(calls.length, 4);
  console.log('Expediente verificado en Chromium, HTTP y SQLite con ocho operaciones simuladas, cuatro de una tarea acotada.');
} finally {
  await browser?.close();
  await app?.close();
  await rm(directory, { recursive: true, force: true });
}
