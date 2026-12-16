// Chromium and the real signal routes, with a temporary database and no provider traffic.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createApplication } from '../src/server.ts';
import { appStoreRotationKey } from '../src/signals/sources.ts';

const { chromium } = await import(process.env.ASSAY_PLAYWRIGHT_MODULE || 'playwright');
const dataDir = await mkdtemp(join(tmpdir(), 'assay-signals-browser-'));
const errors = [];
const fail = async () => {
  errors.push('Solicitud a proveedor inesperada');
  throw new Error('Las vistas previas y el guardado manual son gratuitos.');
};
const batches = [];
const classify = async input => {
  if (!input.purpose.startsWith('Señales: reclasificar')) return fail();
  const { clusters } = JSON.parse(input.messages[0].content);
  batches.push(clusters.map(entry => entry.title));
  const classifications = clusters.map(({ clusterId }) => ({
    clusterId, nature: 'unmet_need', captive: false, solver: 'third_party', natureReason: 'Registro de turnos en papel.',
  }));
  return { text: JSON.stringify({ classifications }), usage: {}, costUsd: 0.0007, citations: [], sources: [] };
};
const app = await createApplication({
  dataDir, tickEnabled: false, now: () => Date.UTC(2026, 11, 12), fetchImpl: fail,
  openCli: { path: null }, clientFactory: () => ({ setModels() {}, complete: classify }),
});
let browser;
try {
  const nicheId = 'cocina';
  const ids = Array.from({ length: 8 }, (_, i) => String(12340 + i));
  app.signals.saveNiche({ id: nicheId, name: 'Cocina', language: 'es', country: 'es', appStoreIds: ids, appStoreTerms: ['Lista'] });
  app.signals.setSetting(appStoreRotationKey(nicheId), '12346');
  const base = await app.listen(0);
  const settings = await fetch(base + '/api/settings', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ apiKey: 'sk-ant-only-fake-test-key', billingCycleStart: '2026-12-01', billingCycleEnd: '2027-01-01', pilotEnabled: false }),
  });
  assert.equal(settings.ok, true);
  browser = await chromium.launch({ executablePath: process.env.ASSAY_CHROME });
  for (const [width, height] of [[1440, 900], [320, 680]]) {
    const page = await browser.newPage({ viewport: { width, height } });
    page.on('pageerror', err => errors.push(err.message));
    await page.route('**/*', route => {
      const request = route.request(), { origin, pathname } = new URL(request.url());
      if (origin === base && (request.method() === 'GET' || pathname === '/api/signals/manual' || pathname === '/api/signals/niches')) return route.continue();
      errors.push(pathname);
      return route.abort();
    });
    await page.goto(base + '/#signals');
    await page.locator('[data-signals-panel="manual"]').click();
    await page.locator('#manual-niche').selectOption(nicheId);
    const input = page.locator('#manual-text');
    const submit = page.locator('[data-focus-key="manual-submit"]');
    const send = async phrase => {
      await input.fill(phrase + ' ' + width);
      await page.locator('#manual-url').fill('https://foro.example.test/hilo/' + width);
      await submit.click();
    };
    const saved = () => page.waitForFunction(() => document.querySelector('#manual-text')?.value === '');
    const pending = app.signals.pendingCount();
    await send('Tengo que rehacer la lista de compra con una hoja de cálculo al cambiar el menú.');
    await saved();
    assert.equal(app.signals.pendingCount(), pending + 1);
    await send('Tengo que descontar de nuevo los ingredientes cuando cambio de receta.');
    await page.locator('#manual-form-error').waitFor();
    assert.match(await submit.innerText(), /Guardar igualmente/);
    assert.equal(await page.locator('.manual-feedback').evaluate(el => el.scrollHeight <= el.clientHeight + 1), true);
    assert.equal(app.signals.pendingCount(), pending + 1);
    await input.fill('Corregí el menú y borró todas las compras, tengo que rehacer la lista. ' + width);
    assert.match(await submit.innerText(), /Guardar queja/);
    await submit.click();
    await page.getByText('Guardar igualmente', { exact: true }).waitFor();
    assert.equal(app.signals.pendingCount(), pending + 1);
    await submit.click();
    await saved();
    assert.equal(app.signals.pendingCount(), pending + 2);
    await page.keyboard.press('Escape');
    await page.locator('[data-action="signals-analyze"]').click();
    await page.locator('#signal-capture-cap').waitFor();
    assert.equal(await page.locator('#toast-region .toast').count(), 0);
    if (process.env.ASSAY_SECONDARY_CAPTURES) await page.screenshot({path:join(process.env.ASSAY_SECONDARY_CAPTURES, 'analisis-' + width + '.png')});
    assert.match(await page.locator('#signals-run-confirm').innerText(), /Analizar pendientes · 1 nicho\b.*Confirmar análisis/s);
    await page.locator('[data-action="signals-cancel-run"]').click();
    assert.equal(await page.locator('#signals-run-confirm').count(), 0);
    await page.reload();
    await page.locator('[data-action="signals-analyze"]').waitFor();
    assert.match(await page.locator('#signals-pending-note').innerText(), new RegExp((pending + 2) + ' pendientes'));
    await page.goto(base + '/#niches');
    await page.locator('#niche-search').fill(nicheId);
    await page.locator('button[data-niche-edit="cocina"]').click();
    const plan = page.locator('#niche-plan');
    await page.locator('details:has(#niche-plan) > summary').click();
    const copy = await plan.innerText();
    assert.match(copy, /Una plaza reservada para términos/);
    assert.match(copy, /Próximo turno · 12346, 12347, 12340, 12341, 12342/);
    assert.match(copy, /Quedan fuera · 12343, 12344, 12345/);
    await page.locator('#niche-app-ids').fill(ids.slice(0, 4).join('\n'));
    assert.doesNotMatch(await plan.innerText(), /Sin cupo|Quedan fuera/);
    await page.locator('#niche-app-ids').fill(ids.join('\n'));
    const communities = page.locator('#niche-communities');
    if (!await communities.evaluate(el => el.open)) await communities.locator('summary').click();
    await page.locator('#niche-github').fill('example/kitchen');
    await page.locator('#niche-discourse').fill('https://meta.discourse.org/tag/support.rss');
    await page.locator('#niche-guided summary').click();
    await page.locator('#niche-task').fill('menu semanal ' + width);
    await page.locator('#niche-add-site').click();
    await page.locator('#niche-submit').click();
    await page.locator('#niche-dialog').waitFor({ state:'hidden' });
    await page.reload();
    await page.locator('#niche-search').fill(nicheId);
    await page.locator('button[data-niche-edit="cocina"]').click();
    assert.equal(await page.locator('#niche-github').inputValue(), 'example/kitchen');
    assert.equal(await page.locator('#niche-discourse').inputValue(), 'https://meta.discourse.org/tag/support.rss');
    assert.ok((await page.locator('#niche-web').inputValue()).includes('site:play.google.com menu semanal ' + width));
    await page.keyboard.press('Escape');
    await page.close();
  }
  // Exercise the same three paths through Chromium, the real HTTP handler and SQLite.
  const store = app.signals;
  store.saveNiche({ id: 'pasado', name: 'Otro menú', language: 'es', country: 'es', enabled: false });
  const seed = (key, niche = nicheId) => store.upsertCluster({
    nicheId: niche, semanticKey: key, title: 'Rehacer ' + key, problem: 'Se pierde el menú del día.',
  }).cluster.id;
  const verdict = { nature: 'unmet_need', captive: false, solver: 'third_party', source: 'model', phase: 'group' };
  const pending = seed('pendiente'), doubt = seed('duda'), mine = seed('manual');
  store.setClusterNature(doubt, { ...verdict, reason: 'No queda claro si hay acceso.' });
  store.setClusterNature(seed('vigente'), verdict);
  store.setClusterNature(mine, { ...verdict, source: 'owner' });
  seed('inactivo', 'pasado');
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.on('pageerror', err => errors.push(err.message));
  const posts = [];
  let reads = 0;
  await page.route('**/*', route => {
    const req = route.request(), { origin, pathname } = new URL(req.url());
    if (origin === base && req.method() === 'GET') {
      if (pathname === '/api/signals') reads++;
      return route.continue();
    }
    if (origin === base && pathname === '/api/signals/reclassify' && req.method() === 'POST') {
      posts.push(req.postDataJSON());
      return route.continue();
    }
    errors.push(pathname);
    return route.abort();
  });
  const more = page.locator('[data-focus-key="menu:more"]');
  const action = suffix => page.locator('[data-action="signals-reclassify' + suffix + '"]');
  const run = async (suffix, scope) => {
    const [result] = await Promise.all([
      page.waitForResponse(r => new URL(r.url()).pathname === '/api/signals/reclassify'),
      action(suffix).click(),
    ]);
    assert.equal(result.status(), 202);
    await page.waitForFunction(() => !document.querySelector('[data-evidence="menu:more"]')?.open);
    assert.equal(posts.at(-1).scope, scope);
    assert.equal(typeof posts.at(-1).planToken, 'string');
  };
  assert.deepEqual(batches, []);
  await page.goto(base + '/#signals');
  await more.waitFor();
  const first = reads;
  await more.click();
  await page.keyboard.press('Escape');
  await more.click();
  assert.equal(reads, first);
  assert.deepEqual(posts, []);
  await run('', 'pending');
  await page.waitForFunction(() => document.getElementById('signals-reclassify-scope')?.textContent.includes('0 problemas'));
  assert.equal(store.getCluster(pending).solver, 'third_party');
  await more.click();
  assert.ok(await action('').isDisabled());
  await run('-stale', 'stale');
  await page.waitForFunction(() => document.getElementById('signals-reclassify-stale-scope')?.textContent.includes('0 problemas'));
  assert.equal(store.clusterDetail(doubt).classification.reason, 'current');
  await more.click();
  assert.ok(await action('-stale').isDisabled());
  await page.locator('[data-focus-key="reclassify-advanced"]').click();
  const confirm = page.locator('#signals-reclassify-confirm');
  assert.ok(await action('-all').isDisabled());
  await confirm.check();
  await page.locator('#signals-reclassify-inactive').check();
  assert.ok(!await confirm.isChecked());
  assert.ok(await action('-all').isDisabled());
  assert.match(await page.locator('#signals-reclassify-total').innerText(), /4 problemas/);
  await confirm.check();
  await run('-all', 'all');
  assert.deepEqual([posts.length, posts[2].confirmAll, posts[2].includeInactive], [3, true, true]);
  assert.deepEqual(batches.slice(0, 2), [['Rehacer pendiente'], ['Rehacer duda']]);
  assert.deepEqual(batches.slice(2).flat().sort(), ['Rehacer duda', 'Rehacer inactivo', 'Rehacer pendiente', 'Rehacer vigente']);
  assert.equal(store.getCluster(mine).natureSource, 'owner');
  await page.close();
  for (const [lang, width] of [['es', 320], ['en', 1440]]) {
    const coverage = await browser.newPage({ viewport: { width, height: 900 } });
    coverage.on('pageerror', err => errors.push(err.message));
    await coverage.route('**/*', async route => {
      const request = route.request(), { origin, pathname } = new URL(request.url());
      if (origin !== base || request.method() !== 'GET') return route.abort();
      if (pathname !== '/api/signals') return route.continue();
      const response = await route.fetch();
      const json = await response.json();
      json.schedule = 'daily';
      json.searchClock.daily = { enabled: true, coverage: { completed: 4, total: 34, pending: 29,
        state: 'waiting', resumeAt: Date.now() + 300000 } };
      json.heldNiches = [json.niches.find(n => n.enabled).id];
      await route.fulfill({ response, json });
    });
    await coverage.goto(base + '/?lang=' + lang + '#signals');
    const bar = coverage.locator('.run-coverage');
    const content = await bar.innerText({ timeout: 5000 });
    assert.match(content, lang === 'es' ? /4 de 34 nichos completados/ : /4 of 34 niches completed/);
    assert.match(content, lang === 'es' ? /Se reanuda/ : /Resumes from/);
    assert.ok(await bar.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
    await bar.locator('a[href="#budget"]').click();
    await coverage.waitForURL(/#budget$/);
    await coverage.close();
  }
  console.log('Cobertura, reanudación y acceso a Consumo en español e inglés verificados.');
  assert.deepEqual(errors, []);
  console.log('Clasificación incremental, revisión por dudas y confirmación de alcance verificadas en móvil.');
  console.log('Pegado, duplicados, análisis de pendientes y rotación de apps verificados en escritorio y móvil.');
} finally {
  await browser?.close();
  await app.close();
  await rm(dataDir, { recursive: true, force: true });
}
