// Exercise local simulation, consumption and settings in Chromium against a temporary server.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApplication } from '../src/server.ts';

const { chromium } = await import(process.env.ASSAY_PLAYWRIGHT_MODULE || 'playwright');
const directory = await mkdtemp(join(tmpdir(), 'assay-secondary-'));
const captures = process.env.ASSAY_SECONDARY_CAPTURES;
const providerCalls = [], errors = [];
const app = await createApplication({
  dataDir: directory, tickEnabled: false, openCli: { path: null },
  fetchImpl: async url => {
    const path = new URL(url).pathname;
    providerCalls.push(path);
    if (path !== '/v1/models') throw new Error('Solo se permite el catálogo de prueba.');
    return Response.json({ data: [
      { id: 'claude-haiku-5-5', display_name: 'Claude Haiku 5.5' },
      { id: 'claude-haiku-4-5-20251001', display_name: 'Claude Haiku 4.5' },
    ], has_more: false });
  },
});
let browser;
try {
  await app.engine.control({ action: 'pause' });
  await app.engine.mutate(world => {
    world.opportunities.push({
      id: 'barrio', title: 'Avisos de turnos', problem: 'Faltan avisos de cambio de turno',
      status: 'candidate', createdAt: 1, updatedAt: 1, confidenceLabel: 'Simulación',
      synthetic: true, provenance: { realSignal: false }, agentIds: ['lucia'], evidenceIds: ['sim-81'], limitations: [],
    });
    for (let i = 0; i < 82; i++) {
      world.events.push({
        id: 'sim-' + i, simTime: world.simTime - (i < 10 ? 86400000 : 0), realTime: Date.now(),
        source: 'local', agentIds: ['lucia'], kind: 'action', title: 'Conversación ' + i,
        description: 'Intercambiar turnos de trabajo.', action: { kind: 'talk', minutes: 5 },
      });
    }
  });
  app.ledger.configure({ billingDay: 16, allocations: { life: 30, research: 45, margin: 10 }, pilotEnabled: false });
  for (let i = 0; i < 12; i++) {
    const id = 'receipt-' + i;
    await app.ledger.withOperation({ operationId: 'batch', phase: i % 2 ? 'capture' : 'auto_research' }, async () => {
      app.ledger.reserve({ id, maxUsd: 1.75, category: 'research', model: 'claude-haiku-5-5', purpose: 'Investigación de turnos ' + i });
    });
    if (i === 11) app.ledger.recordProviderReceipt(id, { cause: 'connection_error' });
    else app.ledger.settle(id, { actualUsd: 0.012897, usage: { input_tokens: 3000, output_tokens: 562 } });
  }
  const address = await app.listen(0);
  browser = await chromium.launch({ executablePath: process.env.ASSAY_CHROME, args: ['--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } });
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', request => new URL(request.request().url()).origin === address ? request.continue() : request.abort());
  const element = selector => page.locator(selector);
  const tab = section => element('#barrio-tabs a[href="#' + section + '"]').click();
  const centerMap = async () => {
    await element('#neighborhood-visual').evaluate(el => el.scrollIntoView({ block: 'center' }));
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())))));
  };
  const shot = async name => {
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Desbordamiento en ' + name);
    if (captures) {
      await mkdir(captures, { recursive: true });
      await page.screenshot({ path: join(captures, name + '.png') });
    }
  };
  await page.goto(address + '/#overview');
  const home = element('[data-home="hogar-a"]');
  const canvas = element('.neighborhood3d-stage canvas');
  await home.waitFor();
  assert.equal(await element('.activity-card .activity-item h3').first().textContent(), 'Conversación 81');
  await shot('barrio-3d');
  await home.press('Enter');
  await element('.neighborhood3d-caption:has-text("Interior")').waitFor();
  await shot('interior');
  const previousCanvas = await canvas.elementHandle();
  await element('.rail-nav a[href="#budget"]').click();
  await element('.cohort').waitFor();
  assert.ok(await previousCanvas.evaluate(node => !node.isConnected));
  await element('.rail-nav a[href="#overview"]').click();
  await element('.neighborhood3d-caption:has-text("Interior")').waitFor();
  assert.ok(await previousCanvas.evaluate(node => node === document.querySelector('.neighborhood3d-stage canvas')));
  await previousCanvas.dispose();
  await canvas.press('Home');
  for (const label of ['Acercar', 'Girar a la izquierda', 'Girar a la derecha', 'Alejar', 'Restablecer vista']) {
    await element('.neighborhood3d-control[aria-label="' + label + '"]').press('Enter');
  }
  await element('#pause-button[data-action="resume"]').click();
  await element('#pause-button[data-action="pause"]').click();
  await element('#pause-button[data-action="resume"]').waitFor();
  await element('#speed-select').selectOption('12');
  await page.setViewportSize({ width: 320, height: 680 });
  await home.waitFor();
  await centerMap();
  await shot('barrio-320');
  await canvas.evaluate(el => el.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext());
  await element('#scene-feedback:not([hidden])').waitFor();
  await element('[data-action="map-mode"]').click();
  await home.waitFor();
  await element('[data-action="map-mode"]').click();
  await canvas.waitFor({ state: 'detached' });
  await centerMap();
  await shot('mapa-320');
  await element('.map-person[data-resident="lucia"]').press('Enter');
  await element('[data-action="resident-intervention"]').click();
  assert.equal(await element('#recipient-options input:checked').inputValue(), 'lucia');
  await element('#intervention-name').fill('Cambio de turno');
  await element('#intervention-description').fill('Lucía propone intercambiar turnos de trabajo.');
  await element('#intervention-form button[type=submit]').click();
  await element('#intervention-dialog').waitFor({ state: 'hidden' });
  await tab('residents');
  await element('#resident-search').fill('lucia');
  await element('.resident-row[data-resident="lucia"]').waitFor();
  assert.equal(await element('.resident-row').count(), 1);
  await element('#resident-search').fill('');
  await page.setViewportSize({ width: 1024, height: 768 });
  assert(await element('.resident-interests').evaluateAll(fields => fields.length > 0 && fields.every(field => field.clientWidth > 100)));
  await page.setViewportSize({ width: 320, height: 680 });
  await tab('residents/households');
  await element('.household-group').first().waitFor();
  await shot('hogares-320');
  await tab('residents/council');
  await element('.council-mentor summary').first().click();
  await tab('conversations');
  const items = element('.full-timeline .activity-item');
  await items.nth(79).waitFor();
  assert.equal(await items.count(), 80);
  await element('[data-action="activity-more"]').click();
  await items.nth(81).waitFor();
  const titles = await items.locator('h3').allTextContents();
  assert.equal(new Set(titles.filter(title => title.startsWith('Conversación '))).size, 82);
  await element('a[href="#conversations/talks"]').click();
  await items.nth(79).waitFor();
  await element('#sim-day').click();
  await element('#activity-day').selectOption({ index: 1 });
  await page.getByRole('heading', { name: 'Conversación 0', exact: true }).waitFor();
  await shot('dia-320');
  await tab('overview');
  await element('.neighborhood-fallback').waitFor();
  await element('[data-metric="opportunities"]').click();
  await element('.mesa-case[data-opportunity-card="barrio"]').waitFor();
  assert.equal(await element('#opportunity-origin').inputValue(), 'synthetic');
  assert.equal(await element('[data-neighborhood="barrio"]').count(), 0);
  await page.goto(address + '/#budget');
  await element('.usage-group summary').click();
  assert.equal(await element('.usage-group .budget-facts dt').count(), 2);
  await shot('registro-320');
  await element('#usage-mode').selectOption('calls');
  await element('#usage-phase').selectOption('Captación');
  await element('#usage-search').fill('investigacion de turnos 11');
  assert.equal(await element('.usage-table tbody tr').count(), 1);
  await element('.uncertain-list button').click();
  await element('#reservation-reason').fill('Revisión de la solicitud');
  await element('#reservation-submit').click();
  await element('#reservation-error').waitFor();
  await element('#reservation-decision').selectOption('release');
  await element('#reservation-submit').click();
  await element('#reservation-dialog').waitFor({ state: 'hidden' });
  await element('.uncertain-list button').click();
  await element('#reservation-reason').fill('Cargo verificado');
  await element('#reservation-cost').fill('0,000123');
  await element('#reservation-submit').click();
  await element('#reservation-dialog').waitFor({ state: 'hidden' });
  await element('.usage-table').getByText(/Cargo verificado.*0,000123/).waitFor();
  assert.equal(await element('.uncertain-list').count(), 0);
  await element('.cohort summary').click();
  await element('#cohort-since').fill('2020-01-01');
  await element('#cohort-since').dispatchEvent('change');
  await element('button[data-action="cohort"]').click();
  await element('.cohort [role="status"]').getByText('0 de 5', { exact: false }).waitFor();
  await shot('cohorte-320');
  await page.setViewportSize({ width: 1280, height: 800 });
  await element('.budget-runtime summary').click();
  await shot('consumo');
  await element('[data-settings-focus="budget"]').click();
  await element('#life-budget').fill('');
  await element('#settings-tab-reddit').click();
  await element('#settings-form button[type=submit]').click();
  assert.equal(await element('#settings-tab-budget').getAttribute('aria-selected'), 'true');
  await element('#life-budget').fill('31');
  await element('#settings-form button[type=submit]').click();
  await element('#settings-error').waitFor();
  await element('#research-budget').fill('44');
  await element('#settings-tab-reddit').click();
  await element('#reddit-state').waitFor();
  await element('#settings-tab-claude').click();
  await element('#api-key').fill('sk-ant-' + randomUUID());
  await element('#load-models').click();
  await element('#life-model').selectOption('claude-haiku-5-5');
  await element('#research-model').selectOption('claude-haiku-4-5-20251001');
  await element('#settings-form button[type=submit]').click();
  await element('#settings-dialog').waitFor({ state: 'hidden' });
  await page.reload();
  await element('[data-settings-focus="budget"]').click();
  await page.setViewportSize({ width: 320, height: 680 });
  assert(await element('#settings-tabs button').evaluateAll(tabs => tabs.every(tab => tab.scrollWidth <= tab.clientWidth)));
  assert.equal(Number(await element('#life-budget').inputValue()), 31);
  assert.equal(Number(await element('#research-budget').inputValue()), 44);
  assert.equal(await element('#api-key').inputValue(), '');
  assert(providerCalls.length > 0 && providerCalls.every(path => path === '/v1/models'));
  assert.deepEqual(errors, []);
  console.log('Chromium · Simulación 3D y 2D, intervención, historial, Consumo, conciliación y ajustes verificados.');
} finally {
  await browser?.close();
  await app.close();
  await rm(directory, { recursive: true, force: true });
}
