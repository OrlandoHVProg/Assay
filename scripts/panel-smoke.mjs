import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApplication } from '../src/server.ts';

const { chromium, devices } = await import(process.env.ASSAY_PLAYWRIGHT_MODULE || 'playwright');
const directory = await mkdtemp(join(tmpdir(), 'assay-browser-'));
const app = await createApplication({ dataDir: directory, tickEnabled: false, fetchImpl: async () => {
  throw new Error('El navegador de prueba no utiliza proveedores externos.');
} });
let browser;
try {
  await app.engine.control({ action: 'pause' });
  const niche = app.signals.saveNiche({ id: 'muestra-web', name: 'Muestra navegador', language: 'es', country: 'es' });
  app.signals.saveNiche({ id: 'muestra-nicho-acentos', name: 'Hábitos de lectura', language: 'es', country: 'es' });
  for (let index = 1; index <= 8; index++) {
    app.signals.saveNiche({ id: `muestra-nicho-${index}`, name: `Nicho de prueba ${index}`, language: 'es', country: 'es' });
  }
  const id = '00000000-0000-4000-8000-000000000001';
  const cardId = 'signal-navegador';
  const url = 'https://example.test/turnos';
  const quote = 'Cada vez que alguien cambia el turno tenemos que avisar por separado.';
  app.storage.db.prepare(`INSERT INTO signal_clusters
    (id, niche_id, semantic_key, title, problem, opportunity_id, nature, solver, created_at, updated_at)
    VALUES (?, ?, 'turnos-duplicados', 'Cambios de turno', ?, ?, 'unmet_need', 'third_party', 1, 1)`)
    .run(id, niche.id, quote, cardId);
  app.storage.db.prepare(`INSERT INTO signal_signals (id, item_id, niche_id, source, url, origin_key, kind, problem,
    who, current_tool, failure_mode, workaround, frequency, intensity, quote, verification, cluster_id, created_at)
    VALUES ('cita-web', 'item-web', ?, 'hacker_news', ?, 'hn:navegador', 'request', ?, 'Personal de turnos', '', '', '',
    'weekly', 3, ?, 'verbatim', ?, 1)`).run(niche.id, url, quote, quote, id);
  const secondId = '00000000-0000-4000-8000-000000000002';
  const secondCardId = 'signal-navegador-investigada';
  const secondTitle = 'Confirmar los cambios de horario del equipo cuando llegan mensajes por varios canales a la vez';
  const secondQuote = 'Me cuesta confirmar quién se enteró de los cambios en el turno.';
  app.storage.db.prepare(`INSERT INTO signal_clusters
    (id, niche_id, semantic_key, title, problem, opportunity_id, nature, solver, created_at, updated_at)
    VALUES (?, ?, 'confirmar-horario', ?, ?, ?, 'unmet_need', 'third_party', 1, 1)`)
    .run(secondId, niche.id, secondTitle, secondQuote, secondCardId);
  app.storage.db.prepare(`INSERT INTO signal_signals (id, item_id, niche_id, source, url, origin_key, kind, problem,
    who, current_tool, failure_mode, workaround, frequency, intensity, quote, verification, cluster_id, created_at)
    VALUES ('cita-web-2', 'item-web-2', ?, 'hacker_news', ?, 'hn:navegador-2', 'request', ?, 'Personal de turnos', '', '', '',
    'weekly', 3, ?, 'verbatim', ?, 1)`).run(niche.id, url + '?aviso', secondQuote, secondQuote, secondId);
  const firstCard = {
    id: cardId, title: 'Cambios de turno', problem: quote, status: 'candidate', createdAt: 1, updatedAt: 1,
    confidenceLabel: 'Señal real', synthetic: false, provenance: { initial: false, intervention: false, execution: false, realSignal: true },
    agentIds: [], evidenceIds: [], limitations: [], clusterId: id, nicheId: niche.id, signalNature: 'unmet_need',
    researchPriority: 'high', solver: 'third_party',
    signalEvidence: [{ id: 'cita-web', source: 'hacker_news', url, originKey: 'hn:navegador', quote, problem: quote, verification: 'verbatim' }],
  };
  const extraCards = [];
  const insertProblem = app.storage.db.prepare(`INSERT INTO signal_clusters
    (id, niche_id, semantic_key, title, problem, opportunity_id, nature, solver, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, 'unmet_need', 'third_party', 1, 1)`);
  const insertQuote = app.storage.db.prepare(`INSERT INTO signal_signals (id, item_id, niche_id, source, url, origin_key, kind,
    problem, who, current_tool, failure_mode, workaround, frequency, intensity, quote, verification, cluster_id, created_at)
    VALUES (?, ?, ?, 'hacker_news', ?, ?, 'request', ?, 'Personal de turnos', '', '', '', 'weekly', ?, ?, 'verbatim', ?, 1)`);
  const evidenceQuotes = [{ quote, url }];
  for (let index = 2; index <= 21; index++) {
    const key = String(index).padStart(2, '0');
    const evidence = { quote: `En el turno ${index}, el cambio de horario llegó por otro canal.`, url: `${url}?cita=${key}` };
    insertQuote.run(`cita-adicional-${key}`, `item-adicional-${key}`, niche.id, evidence.url, 'hn:navegador', quote, 2, evidence.quote, id);
    evidenceQuotes.push(evidence);
  }
  const queueTotal = 20;
  for (let index = 3; index <= queueTotal; index++) {
    const clusterId = `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
    const evidence = { ...firstCard.signalEvidence[0], id: `cita-web-${index}`, url: `${url}?caso=${index}`, originKey: `hn:navegador-${index}` };
    const card = { ...firstCard, id: `signal-navegador-${index}`, clusterId, title: `Consultar los cambios en el turno del equipo ${index}`,
      researchPriority: 'medium', signalEvidence: [evidence] };
    insertProblem.run(clusterId, niche.id, card.id, card.title, quote, card.id);
    insertQuote.run(evidence.id, `item-web-${index}`, niche.id, evidence.url, evidence.originKey, quote, 3, quote, clusterId);
    extraCards.push(card);
  }
  await app.engine.mutate(world => world.opportunities.push(firstCard, {
    ...firstCard,
    id: secondCardId, clusterId: secondId, title: secondTitle, problem: secondQuote,
    status: 'researched', researchPriority: 'medium',
    signalEvidence: [{ id: 'cita-web-2', source: 'hacker_news', url: url + '?aviso', originKey: 'hn:navegador-2', quote: secondQuote, verification: 'verbatim' }],
    research: { summary: 'Todavía no hay evidencia suficiente.', recommendation: 'insufficient_evidence' },
  }, ...extraCards));
  const address = await app.listen(0);
  browser = await chromium.launch({ executablePath: process.env.ASSAY_CHROME });
  for (const [label, viewport] of [['escritorio', { viewport: { width: 1440, height: 768 } }], ['móvil', devices['iPhone 13']]]) {
    const page = await browser.newPage(viewport);
    const errors = [];
    const quoteRequests = [];
    const quotesPath = `/api/signals/clusters/${id}/quotes`;
    let pauseViewResponses;
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => {
      const path = new URL(request.url());
      if (path.pathname === quotesPath) quoteRequests.push(path.searchParams.get('offset'));
    });
    const fixtureWrites = new Set(['dismiss', 'reopen'].map(action => `/api/opportunities/${cardId}/${action}`));
    await page.route('**/*', async route => {
      const request = route.request();
      const { origin, pathname } = new URL(request.url());
      const canWrite = request.method() === 'POST' && fixtureWrites.has(pathname);
      if (origin !== address || (request.method() !== 'GET' && !canWrite)) return route.abort();
      if (request.method() === 'GET' && ['/api/state', '/api/signals'].includes(pathname)) await pauseViewResponses;
      return route.continue();
    });
    await page.goto(address + '/#signals');
    const queuePage = async (selector, { first, largerThan = 0, smallerThan = queueTotal, selected } = {}) => {
      const state = await page.waitForFunction(({ selector, first, largerThan, smallerThan, selected, mobile }) => {
        const queue = document.querySelector(selector);
        const list = queue?.querySelector('.mesa-rows');
        const pager = queue?.querySelector('.list-page');
        const range = pager?.querySelector('[role="status"]')?.textContent?.match(/^(\d+)(?:–(\d+))? de (\d+)$/);
        if (!range || queue.querySelector('[aria-busy="true"]')) return false;
        const [, start, end = start, total] = range;
        const rows = [...list.querySelectorAll(':scope > li')];
        const ids = rows.map(row => {
          const button = row.querySelector('.mesa-choice');
          return button.dataset.clusterChoice ?? button.dataset.opportunityChoice;
        });
        if ((first !== undefined && Number(start) !== first) || ids.length !== Number(end) - Number(start) + 1 ||
            ids.length <= largerThan || ids.length >= smallerThan || (mobile && ids.length !== 4)) return false;
        if (!mobile) {
          const below = innerHeight - queue.parentElement.getBoundingClientRect().top - scrollY - queue.getBoundingClientRect().height;
          const rowHeight = rows[0].getBoundingClientRect().height;
          if (below < 1 || (Number(end) < Number(total) && below >= rowHeight + 1)) return false;
        }
        if (selected && ![...list.querySelectorAll('.mesa-choice[aria-current="true"]')]
          .some(button => (button.dataset.clusterChoice ?? button.dataset.opportunityChoice) === selected)) return false;
        return { first: Number(start), last: Number(end), total: Number(total), ids };
      }, { selector, first, largerThan, smallerThan, selected, mobile: viewport.isMobile });
      try {
        const result = await state.jsonValue();
        assert.equal(result.total, queueTotal);
        assert.equal(new Set(result.ids).size, result.ids.length);
        return result;
      } finally {
        await state.dispose();
      }
    };
    const checkQueue = async (queue, label) => {
      const list = queue.locator('.mesa-rows');
      assert.equal(await list.evaluate(node => node.scrollHeight - node.clientHeight), 0);
      assert.equal(await list.evaluate(node => getComputedStyle(node).maxBlockSize), 'none');
      if (!viewport.isMobile) {
        const { bottom, height } = await queue.getByRole('navigation', { name: label }).evaluate(pager => ({
          bottom: pager.getBoundingClientRect().bottom, height: innerHeight,
        }));
        assert.ok(bottom <= height + 1, `${label} queda fuera de pantalla (${bottom}px para ${height}px)`);
      }
    };
    const checkQueueResize = async ({ selector, queue, label, choice, detail, firstPage }) => {
      const baseline = viewport.viewport;
      await page.setViewportSize({ width: baseline.width, height: 1220 });
      const tallPage = await queuePage(selector, { first: 1, largerThan: firstPage.ids.length });
      assert.deepEqual(tallPage.ids.slice(0, firstPage.ids.length), firstPage.ids);
      await checkQueue(queue, label);
      const selected = tallPage.ids[firstPage.ids.length];
      await choice(selected).click();
      await detail(selected).waitFor();
      await choice(selected).focus();
      await page.setViewportSize(baseline);
      const resized = await queuePage(selector, { smallerThan: tallPage.ids.length, selected });
      await detail(selected).waitFor();
      assert.ok(await choice(selected).evaluate(node => node === document.activeElement));
      assert.equal(resized.ids.length, firstPage.ids.length);
      await checkQueue(queue, label);
      if (resized.first > 1) await queue.getByRole('button', { name: 'Página anterior' }).click();
      return queuePage(selector, { first: 1, smallerThan: tallPage.ids.length });
    };
    const search = page.getByRole('button', { name: 'Buscar señales', exact: true });
    await search.waitFor();
    await page.locator('[data-cluster-choice]').first().waitFor();
    assert.ok(await search.evaluate(node => node.getClientRects().length > 0 && node.getBoundingClientRect().y < 740));
    const tools = page.locator('.run-tools');
    const buttonBounds = () => tools.evaluate(row => {
      const bounds = row.getBoundingClientRect();
      return [...row.querySelectorAll(':scope > details > summary')].map(button => {
        const { x, y, width, height } = button.getBoundingClientRect();
        return [x - bounds.x, y - bounds.y, width, height];
      });
    });
    const initialButtons = await buttonBounds();
    assert.equal(initialButtons[0][1], initialButtons[1][1]);
    const searchSettings = tools.locator('[data-focus-key="menu:settings"]');
    const settingsGroups = tools.locator('.signal-setting');
    await searchSettings.press('Enter');
    await settingsGroups.first().waitFor();
    assert.deepEqual(await buttonBounds(), initialButtons);
    assert.equal(await tools.locator('.signal-setting[open]').count(), 0);
    await tools.locator('[data-focus-key="setting:daily"]').click();
    const dailyResearch = tools.locator('#signal-daily-research');
    await dailyResearch.waitFor();
    assert.equal(await dailyResearch.inputValue(), '0');
    assert.deepEqual(await dailyResearch.locator('option').evaluateAll(options => options.map(option => option.value)), ['0', '1', '2', '3']);
    assert.ok(await tools.getByRole('button', { name: 'Repetir diaria' }).isVisible());
    await tools.locator('[data-focus-key="setting:sources"]').click();
    assert.equal(await tools.locator('.signal-setting[open]').count(), 1);
    await tools.locator('[data-focus-key="setting:niches"]').click();
    assert.equal(await tools.locator('.signal-setting[open]').count(), 1);
    const nicheSearch = tools.getByRole('searchbox', { name: 'Buscar nichos', exact: true });
    await nicheSearch.fill('habitos');
    assert.equal(await tools.getByRole('checkbox', { name: 'Hábitos de lectura' }).count(), 1);
    assert.equal(await tools.getByRole('checkbox', { name: 'Muestra navegador' }).count(), 0);
    await nicheSearch.press('Escape');
    assert.equal(await nicheSearch.isVisible(), false);
    assert.equal(await searchSettings.evaluate(button => button === document.activeElement), true);
    const classify = tools.locator('[data-focus-key="menu:more"]');
    await classify.press('Enter');
    await tools.getByRole('heading', { name: 'Reclasificar', exact: true }).waitFor();
    assert.deepEqual(await buttonBounds(), initialButtons);
    await classify.press('Escape');
    assert.equal(await tools.locator('.more-panel').isVisible(), false);

    const problems = page.getByRole('region', { name: 'Problemas detectados' });
    const problemStage = problems.locator('summary#signal-stage');
    const stageList = problems.locator('[aria-label="Etapas del problema"]');
    const stageChoice = value => stageList.locator(`button[data-cluster-filter="${value}"]`);
    const stageAdvancedPosition = () => page.locator('#page-signals-range, #signal-case-title').evaluateAll(nodes => nodes.map(node => {
      const { x, y, width, height } = node.getBoundingClientRect();
      return [x + scrollX, y + scrollY, width, height];
    }));
    const isFocused = async control => {
      // A filter change may replace the rows and restore keyboard focus in the following frame.
      await control.and(page.locator(':focus')).waitFor({state:'attached',timeout:3000});
      // A detached handle cannot be compared to the new active element. The selector
      // itself must match the focus state in one DOM read.
      return control.and(page.locator(':focus')).count().then(n => n===1);
    };
    const activate = control => viewport.isMobile ? control.tap() : control.click();
    const signalsQueue = '.signal-queue';
    const signalPage = () => queuePage(signalsQueue, { first: 1 });
    await signalPage();
    const stageLayout = await stageAdvancedPosition();
    await problemStage.press('Enter');
    await stageList.waitFor();
    assert.deepEqual(await stageAdvancedPosition(), stageLayout);
    assert.deepEqual(await stageList.locator('button').evaluateAll(options => options.map(option => option.dataset.clusterFilter)), ['play', 'waiting', 'defects', 'decided', 'all']);
    assert.equal(await stageChoice('play').getAttribute('aria-current'), 'true');
    await stageChoice('play').focus();
    await page.keyboard.press('End');
    assert.equal(await isFocused(stageChoice('all')), true);
    await page.keyboard.press('Home');
    assert.equal(await isFocused(stageChoice('play')), true);
    await page.keyboard.press('ArrowDown');
    assert.equal(await isFocused(stageChoice('waiting')), true);
    await page.keyboard.press('ArrowUp');
    assert.equal(await isFocused(stageChoice('play')), true);
    await page.keyboard.press('Tab');
    assert.equal(await isFocused(stageChoice('waiting')), true);
    await page.keyboard.press('Escape');
    await stageList.waitFor({ state: 'hidden' });
    assert.equal(await isFocused(problemStage), true);
    await problemStage.press('Space');
    await stageChoice('waiting').press('Enter');
    await problems.getByText('No hay problemas para estos filtros').waitFor();
    assert.equal(await stageList.isVisible(), false);
    assert.equal(await isFocused(problemStage), true);
    await activate(problemStage);
    assert.equal(await stageChoice('waiting').getAttribute('aria-current'), 'true');
    await activate(stageChoice('play'));
    const firstSignals = await signalPage();
    assert.equal(await stageList.isVisible(), false);
    await problems.getByRole('button', { name: 'Página siguiente' }).click();
    const nextSignals = await queuePage(signalsQueue, { first: firstSignals.last + 1 });
    assert.ok(nextSignals.ids.every(id => !firstSignals.ids.includes(id)));
    await problemStage.press('ArrowDown');
    assert.equal(await isFocused(stageChoice('play')), true);
    await page.keyboard.press('Enter');
    await stageList.waitFor({ state: 'hidden' });
    assert.equal(await isFocused(problemStage), true);
    assert.deepEqual(await queuePage(signalsQueue, { first: nextSignals.first }), nextSignals);
    await problems.getByRole('button', { name: 'Página anterior' }).click();
    assert.deepEqual(await signalPage(), firstSignals);
    await checkQueue(problems, 'Páginas de problemas');
    if (!viewport.isMobile) {
      assert.deepEqual(await checkQueueResize({ selector: signalsQueue, queue: problems, label: 'Páginas de problemas',
        choice: id => problems.locator(`[data-cluster-choice="${id}"]`), detail: id => page.locator(`[data-signal-case="${id}"]`), firstPage: firstSignals }), firstSignals);
    }
    const problemFilters = problems.locator('.cluster-search-panel > summary');
    const problemSearch = problems.getByRole('searchbox', { name: 'Problema', exact: true });
    assert.equal(await problemSearch.isVisible(), false);
    await problemFilters.press('Enter');
    await problemSearch.fill('texto que no coincide');
    await problemSearch.press('Escape');
    assert.equal(await problemSearch.isVisible(), false);
    assert.equal(await problemFilters.evaluate(control => document.activeElement === control), true);
    await problemFilters.press('Enter');
    await problemSearch.press('Enter');
    await problems.getByText('No hay problemas para estos filtros').waitFor();
    assert.equal(await problemSearch.isVisible(), false);
    await problemFilters.press('Enter');
    await problemSearch.fill('');
    await problemSearch.press('Enter');
    await problems.locator(`[data-focus-key="cluster-row:${id}"]`).waitFor();
    if (!viewport.isMobile) {
      assert.equal(await problems.locator('.mesa-rows').evaluate(list => getComputedStyle(list).maxBlockSize), 'none');
    }

    assert.equal(await page.getByRole('heading', { name: 'Oportunidades de señal real' }).count(), 0);
    const nav = page.getByRole('navigation', { name: 'Navegación principal' });
    if (!viewport.isMobile) {
      const gaps = await nav.locator('a').evaluateAll(links => links.slice(1).map((link, index) =>
        link.getBoundingClientRect().top - links[index].getBoundingClientRect().bottom
      ));
      assert.ok(gaps.every(gap => Math.abs(gap - gaps[0]) < 1));
    }
    await nav.getByRole('link', { name: 'Oportunidades', exact: true }).click();
    if (!viewport.isMobile) {
      const queue = page.getByRole('complementary', { name: 'Lista de oportunidades' });
      const selector = 'aside.mesa-queue';
      const firstPage = await queuePage(selector, { first: 1 });
      await checkQueue(queue, 'Páginas de oportunidades');
      await queue.getByRole('button', { name: 'Página siguiente' }).click();
      const next = await queuePage(selector, { first: firstPage.last + 1 });
      assert.ok(next.ids.every(id => !firstPage.ids.includes(id)));
      await queue.getByRole('button', { name: 'Página anterior' }).click();
      assert.deepEqual(await queuePage(selector, { first: 1 }), firstPage);
      assert.deepEqual(await checkQueueResize({ selector, queue, label: 'Páginas de oportunidades',
        choice: id => queue.locator(`[data-opportunity-choice="${id}"]`), detail: id => page.locator(`[data-opportunity-card="${id}"]`), firstPage }), firstPage);
    }
    const filterSummary = page.locator('.mesa-filters > summary');
    const stage = page.getByLabel('Etapa', { exact: true });
    const checkDiscardPosition = async selected => {
      const row = page.locator(`[data-opportunity-choice="${selected}"]`);
      const showQueue = page.locator('.mesa-queue-toggle[aria-expanded="false"]');
      await row.waitFor({ state: 'attached' });
      if (!(await row.isVisible())) await showQueue.click();
      await row.click();
      // Measure the loaded card. Its summary is detached when the detail arrives.
      const dossier = page.locator(`.mesa-case[data-opportunity-card="${selected}"][data-case-version]:not([data-case-version=""])`);
      const discard = dossier.getByRole('button', { name: 'Descartar', exact: true });
      await discard.waitFor();
      return dossier.evaluate(card => {
        const action = card.querySelector('[data-review-dismiss]').getBoundingClientRect();
        const frame = card.getBoundingClientRect();
        return { x: action.x - frame.x, y: action.y - frame.y };
      });
    };
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const filteredDiscard = await checkDiscardPosition(secondCardId);
    const readyDiscard = await checkDiscardPosition(cardId);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    assert.ok(Math.abs(filteredDiscard.x - readyDiscard.x) < 1 && Math.abs(filteredDiscard.y - readyDiscard.y) < 1,
      `${label}: Descartar se desplazó ${JSON.stringify({ filteredDiscard, readyDiscard })}`);
    if (!viewport.isMobile) {
      assert.equal(await page.locator('.mesa-queue .mesa-rows').evaluate(list => getComputedStyle(list).maxBlockSize), 'none');
    }
    assert.equal(await stage.isVisible(), false);
    const caseTitle = page.locator('#review-title');
    await caseTitle.waitFor();
    const caseTitleTop = (await caseTitle.boundingBox()).y;
    await filterSummary.press('Space');
    assert.equal((await caseTitle.boundingBox()).y, caseTitleTop);
    assert.deepEqual(await stage.locator('option').allTextContents(), ['Cualquier etapa', 'Sin informe', 'Con informe', 'Para explorar', 'Por decidir', 'Por comprobar', 'Falta evidencia', 'En espera', 'Para entrevistas']);
    await stage.selectOption('pending');
    await filterSummary.press('Space');
    await filterSummary.getByText('Activas · Sin informe', { exact: true }).waitFor();
    await nav.getByRole('link', { name: 'Señales' }).click();
    await page.getByRole('heading', { name: 'Señales', exact: true }).waitFor();
    await nav.getByRole('link', { name: 'Oportunidades', exact: true }).click();
    await filterSummary.getByText('Activas · Sin informe', { exact: true }).waitFor();
    await nav.getByRole('link', { name: 'Señales' }).click();
    const manualTrigger = page.getByRole('button', { name: 'Pegar una queja' });
    const resultsTitle = problems.getByRole('heading', { name: 'Problemas detectados' });
    const initialResults = await resultsTitle.boundingBox();
    await manualTrigger.click();
    await page.locator('#manual-text').waitFor();
    assert.deepEqual(await resultsTitle.boundingBox(), initialResults);
    await page.keyboard.press('Escape');
    await page.locator('#manual-text').waitFor({ state: 'hidden' });
    assert.ok(await manualTrigger.evaluate(node => document.activeElement === node));
    const chooseProblem = cluster => page.locator(`[data-focus-key="cluster-row:${cluster}"]`);
    const selectedProblem = cluster => page.locator(`[data-signal-case="${cluster}"]`);
    const problemResponse = page.waitForResponse(address + '/api/signals/clusters/' + secondId);
    await chooseProblem(secondId).click();
    assert.equal((await problemResponse).status(), 200);
    const secondCase = selectedProblem(secondId);
    await secondCase.getByText(secondQuote, { exact: false }).first().waitFor();
    assert.equal(await page.locator('[data-signal-case]').count(), 1);
    if (viewport.isMobile) {
      assert.equal(await chooseProblem(id).isVisible(), false);
      await page.getByRole('button', { name: 'Volver a problemas' }).click();
      await chooseProblem(id).waitFor();
    }
    await chooseProblem(id).click();
    const signalCase = selectedProblem(id);
    const quoteDisclosure = signalCase.locator(`[data-evidence="signal-quotes:${id}"] > summary`);
    const quoteFigures = signalCase.locator('.signal-case-evidence .signal-quote');
    const loadMore = signalCase.locator(`[data-cluster-quotes-more="${id}"]`);
    await signalCase.getByRole('heading', { name: '21 citas', exact: true }).waitFor();
    assert.equal((await quoteDisclosure.innerText()).trim(), 'Ver las 20 citas restantes');
    assert.deepEqual(quoteRequests, []);
    await quoteDisclosure.press('Enter');
    await loadMore.waitFor();
    assert.equal(await quoteFigures.count(), 8);
    assert.deepEqual(quoteRequests, []);
    for (const [offset, loaded] of [[8, 16], [16, 21]]) {
      assert.equal((await loadMore.innerText()).trim(), `Cargar ${loaded - offset} más`);
      const citationGap = await loadMore.evaluate(button => {
        const source = button.closest('.quote-details').querySelector('.quote-list > li:last-child figcaption');
        return button.getBoundingClientRect().top - source.getBoundingClientRect().bottom;
      });
      assert.ok(citationGap >= 15.5, `El botón de cargar citas necesita 16px de margen, hay ${citationGap}px`);
      const request = page.waitForResponse(response => {
        const path = new URL(response.url());
        return path.pathname === quotesPath && path.searchParams.get('offset') === String(offset);
      });
      if (viewport.isMobile) await activate(loadMore);
      else await loadMore.press('Enter');
      assert.equal((await request).status(), 200);
      await quoteFigures.nth(loaded - 1).waitFor();
      assert.equal(await quoteFigures.count(), loaded);
      if (!viewport.isMobile) assert.ok(await isFocused(quoteFigures.nth(offset)));
    }
    await loadMore.waitFor({ state: 'detached' });
    assert.deepEqual(quoteRequests, ['8', '16']);
    assert.deepEqual(await quoteFigures.evaluateAll(figures => figures.map(figure => ({
      quote: figure.querySelector('blockquote').textContent,
      url: figure.querySelector('figcaption a').getAttribute('href'),
    }))), evidenceQuotes.map(evidence => ({ ...evidence, quote: `«${evidence.quote}»` })));
    if (!viewport.isMobile) {
      const currentPage = await queuePage(signalsQueue);
      await page.evaluate(() => window.scrollTo(0, 600));
      const queueTop = await problems.evaluate(queue => queue.getBoundingClientRect().top);
      assert.ok(Math.abs(queueTop - 16) < 1, `La lista se salió al desplazar la lectura (${queueTop}px)`);
      await checkQueue(problems, 'Páginas de problemas');
      assert.deepEqual(await queuePage(signalsQueue), currentPage);
      await page.evaluate(() => window.scrollTo(0, 0));
    }
    await quoteDisclosure.press('Enter');
    await quoteDisclosure.press('Enter');
    await quoteFigures.last().waitFor();
    assert.deepEqual(quoteRequests, ['8', '16']);
    await quoteDisclosure.press('Enter');
    const cardLink = signalCase.getByRole('link', { name: 'Abrir oportunidad' });
    await cardLink.click();
    const signalPane = page.getByRole('tabpanel', { name: 'Señal' });
    await signalPane.locator('.mesa-quote blockquote').filter({ hasText: quote }).waitFor();
    assert.equal(await signalPane.locator('.detail-problem').count(), 0);
    const tabs = page.getByRole('tablist', { name: 'Detalle de la oportunidad' });
    await tabs.getByRole('tab', { name: 'Señal' }).focus();
    await page.keyboard.press('ArrowRight');
    await page.getByRole('tabpanel', { name: 'Investigación' }).waitFor();
    await page.waitForURL('**/#opportunities/case/' + cardId + '/research');
    const contrast = page.locator('.mesa-case [data-contrast-open="contrast"]');
    await contrast.click();
    const localDialog = page.locator('#contrast-dialog');
    await localDialog.locator('#contrast-outcome').selectOption('waiting');
    await localDialog.locator('#contrast-criterion').fill('Esperar otra cita enlazada');
    await page.keyboard.press('Escape');
    await localDialog.waitFor({state:'detached'});
    await contrast.click();
    assert.equal(await localDialog.locator('#contrast-criterion').inputValue(), 'Esperar otra cita enlazada');
    await localDialog.getByRole('button', {name:'Cancelar',exact:true}).click();
    await localDialog.waitFor({state:'detached'});
    await tabs.getByRole('tab', { name: 'Idea', exact: true }).click();
    await page.getByRole('tabpanel', { name: 'Idea', exact: true }).waitFor();
    const queueToggle = page.locator('.mesa-queue-toggle[aria-expanded="false"]');
    if (await queueToggle.isVisible()) await queueToggle.click();
    await page.getByRole('link', { name: 'Usar modo revisión' }).click();
    await page.locator('.mesa-case [aria-keyshortcuts="J"]').waitFor({ state: 'attached' });
    await page.getByRole('heading', { name: 'Cambios de turno' }).waitFor();
    await page.locator('.mesa-case').focus();
    await page.keyboard.press('Escape');
    await page.waitForURL('**/#opportunities');
    await page.locator('.mesa-case:focus').waitFor();
    const opportunity = page.locator(`[data-opportunity-card="${cardId}"]`);
    await opportunity.getByRole('button', { name: 'Descartar', exact: true }).click();
    const reviewDialog = page.getByRole('dialog', { name: 'Descartar oportunidad' });
    await reviewDialog.getByLabel('Motivo').fill('Ya existe una solución para esta muestra.');
    const dismissResponse = page.waitForResponse(address + '/api/opportunities/' + cardId + '/dismiss?brief=1');
    await reviewDialog.getByRole('button', { name: 'Descartar', exact: true }).click();
    assert.equal((await dismissResponse).status(), 200);
    assert.deepEqual(await (await dismissResponse).json(), { saved: true });
    await opportunity.waitFor({ state: 'hidden' });
    await filterSummary.press('Space');
    await page.getByLabel('Estado', { exact: true }).selectOption('resolved');
    assert.doesNotMatch((await page.locator('#opportunity-stage option').allTextContents()).join(' '), /Por decidir/);
    await opportunity.getByRole('button', { name: 'Reabrir', exact: true }).click();
    const reopenDialog = page.getByRole('dialog', { name: 'Reabrir oportunidad' });
    await reopenDialog.getByLabel('Evidencia nueva').fill(`Nueva cita sobre un turno sin notificaciones, muestra en ${label}.`);
    await reopenDialog.getByLabel('Fuente').fill(`${url}?muestra=${encodeURIComponent(label)}`);
    const reopenResponse = page.waitForResponse(address + '/api/opportunities/' + cardId + '/reopen?brief=1');
    await reopenDialog.getByRole('button', { name: 'Reabrir', exact: true }).click();
    assert.equal((await reopenResponse).status(), 200);
    assert.deepEqual(await (await reopenResponse).json(), { saved: true });
    await reopenDialog.waitFor({ state: 'hidden' });

    await nav.getByRole('link', { name: 'Nichos' }).click();
    await page.getByRole('button', { name: 'Editar Muestra navegador' }).click();
    await page.getByRole('dialog', { name: 'Editar nicho' }).waitFor();
    await page.keyboard.press('Escape');
    const indicator = page.locator('#service-summary').filter({ hasText: 'Presupuesto de investigación' });
    await indicator.focus();
    await page.keyboard.press('Enter');
    await page.locator('#research-deposit').getByRole('heading', { name: 'Investigación' }).waitFor();
    await page.keyboard.press('Escape');
    await page.locator('#research-deposit').getByRole('heading', { name: 'Investigación' }).waitFor({ state: 'hidden' });
    assert.ok(await indicator.evaluate(node => document.activeElement === node));
    if (viewport.isMobile) {
      const positions = await nav.locator('a').evaluateAll(links => links.map(link => {
        const box = link.getBoundingClientRect();
        const icon = link.firstElementChild.getBoundingClientRect();
        const label = link.lastElementChild;
        const text = label.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(label);
        return { height: box.height, center: box.x + box.width / 2, iconCenter: icon.x + icon.width / 2,
          textCenter: text.x + text.width / 2, baseline: text.y, lines: range.getClientRects().length, label: label.textContent };
      }));
      assert.deepEqual(positions.map(item => item.label), ['Señales', 'Nichos', 'Oportunidades', 'Consumo', 'Simulación']);
      assert.ok(positions.every(item => item.height >= 44 && item.lines === 1 && Math.abs(item.baseline - positions[0].baseline) < 1));
      assert.ok(positions.every(item => Math.abs(item.center - item.iconCenter) < 1 && Math.abs(item.center - item.textCenter) < 1));
    }
    await nav.getByRole('link', { name: 'Consumo' }).click();
    await page.getByRole('heading', { name: 'Presupuesto del ciclo' }).waitFor();
    await page.locator('summary[data-focus-key="cohort"]').click();
    await page.locator('#cohort-since').fill('2026-01-01');
    await page.locator('[data-action="cohort"]').click();
    await page.locator('[data-focus-key="cohort-result"]').getByText(/0 de 5 fichas dentro del objetivo/).waitFor();
    await page.getByRole('button', { name: 'Ajustar presupuesto' }).click();
    const settings = page.getByRole('dialog', { name: 'Configuración' });
    await settings.getByLabel('Renovación del ciclo').waitFor();
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'billing-mode');
    await settings.evaluate(dialog => Promise.allSettled(dialog.getAnimations().map(animation => animation.finished)));
    const settingsAnchors = () => settings.evaluate(dialog => {
      return ['.dialog-heading', '.dialog-footer', '#billing-mode', '#life-budget'].map(selector => {
        const {y, height}=dialog.querySelector(selector).getBoundingClientRect();
        return [y, height];
      });
    });
    const monthlyAnchors = await settingsAnchors();
    await settings.getByLabel('Renovación del ciclo').selectOption('fixed');
    assert.deepEqual(await settingsAnchors(), monthlyAnchors);
    await settings.getByLabel('Renovación del ciclo').selectOption('monthly');
    await settings.getByLabel('Día de renovación').fill('0');
    await settings.getByRole('tab', {name:'Presupuesto'}).press('ArrowLeft');
    await settings.getByRole('tab', {name:'IA', selected:true}).waitFor();
    await settings.getByRole('button', { name: 'Guardar', exact: true }).click();
    await settings.locator('#settings-budget:not([hidden]) #billing-day:focus').waitFor();
    assert.deepEqual((await settingsAnchors()).slice(0,2), monthlyAnchors.slice(0,2));
    await page.keyboard.press('Escape');

    await nav.getByRole('link', { name: 'Simulación', exact: true }).click();
    await page.locator('.scene').waitFor();
    const barrio = page.getByRole('navigation', { name: 'Vistas de simulación', exact: true });
    const simulationSections = [
      ['Hogares', '#residents/households', '.households-grid'],
      ['Mentores', '#residents/council', '.council-section'],
      ['Habitantes', '#residents', '.resident-rows'],
      ['Actividad', '#conversations', '.activity-filter'],
    ];
    for (const [heading, section, selector] of simulationSections) {
      await barrio.getByRole('link', { name: heading, exact: true }).click();
      await page.waitForURL(`**/${section}`);
      await page.getByRole('heading', { name: heading, level: 1 }).waitFor();
      await page.locator(selector).waitFor();
      assert.equal(await barrio.getByRole('link', { name: heading, exact: true }).getAttribute('aria-current'), 'page');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    }
    const movingRail = page.locator('.rail-nav[data-selection="ready"]');
    await movingRail.waitFor();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const selection = await movingRail.evaluate(async rail => {
      const indicator = rail.querySelector('.rail-selection');
      // A frame may precede the queued hashchange events. Measure the first frame after the final route.
      const arrived = new Promise(resolve => {
        function onRoute(event) {
          if (new URL(event.newURL).hash !== '#signals') return;
          window.removeEventListener('hashchange', onRoute);
          resolve();
        }
        window.addEventListener('hashchange', onRoute);
      });
      for (const route of ['#niches', '#budget', '#signals']) rail.querySelector(`a[href="${route}"]`).click();
      await arrived;
      await new Promise(resolve => requestAnimationFrame(resolve));
      const active = rail.querySelector('a[aria-current="page"]');
      const from = indicator.getBoundingClientRect();
      const to = active.getBoundingClientRect();
      return {
        aligned: ['x', 'y', 'width', 'height'].every(key => Math.abs(from[key] - to[key]) < 1),
        href: active.getAttribute('href'),
        animations: indicator.getAnimations().length,
      };
    }, undefined, {timeout: 5000});
    assert.deepEqual(selection, { aligned: true, href: '#signals', animations: 0 });

    const destinations = [
      ['Nichos', page.getByRole('button', { name: 'Editar Muestra navegador' })],
      ['Oportunidades', page.locator('.mesa-workspace')],
      ['Consumo', page.getByRole('heading', { name: 'Presupuesto del ciclo' })],
      ['Simulación', page.locator('.scene')],
      ['Señales', page.locator(`[data-cluster-choice="${id}"]:visible, [data-signal-case="${id}"]:visible`).first()],
    ];
    const revisit = async (menu, name, content) => {
      await menu.getByRole('link', { name, exact: true }).click();
      await content.waitFor({ timeout: 5000 });
    };
    for (const [name, content] of destinations) await revisit(nav, name, content);
    let resumeViewResponses;
    pauseViewResponses = new Promise(resolve => { resumeViewResponses = resolve; });
    try {
      for (const [name, content] of destinations) {
        await revisit(nav, name, content);
        if (name === 'Simulación') {
          for (const [section, , selector] of simulationSections) {
            await revisit(barrio, section, page.locator(selector));
          }
        }
      }
    } finally {
      resumeViewResponses();
      pauseViewResponses = undefined;
    }
    assert.deepEqual(errors, []);
    console.log(`Recorridos de Mesa correctos en ${label}`);
    await page.close();
  }
  // El resumen de cada búsqueda solo conoce la captación. El desglose completo viene del libro de la base temporal.
  const searches = [
    { trigger: 'daily', signals: 23, created: 3, capture: 0.13, research: 0.24, status: 'completed' },
    { trigger: 'weekly', signals: 4, created: 1, capture: 0.07, research: 0.12, status: 'partial' },
    { trigger: 'manual', signals: 0, created: 0, capture: 0.09, research: 0, status: 'completed' },
  ];
  app.ledger.configure({ billingDay: 16, pilotEnabled: false });
  const charge = (scope, actualUsd) => app.ledger.withOperation(scope, () => {
    const id = 'coste-' + scope.operationId;
    app.ledger.reserve({ id, maxUsd: actualUsd, category: 'research', purpose: 'Historial de prueba', model: 'test-model' });
    app.ledger.settle(id, { actualUsd, usage: {} });
  });
  for (const search of [...searches].reverse()) {
    const {trigger, signals, capture, research, status} = search;
    const groupId = app.operations.begin({ kind: 'search', trigger });
    charge({ operationId: groupId, phase: 'capture' }, capture);
    const notes = search === searches[0] ? Array.from({length: 24}, (_, index) => 'Aviso de prueba ' + index) : [];
    const run = app.signals.recordRun({ startedAt: app.operations.get(groupId).startedAt, finishedAt: Date.now(),
      status: 'completed', summary: { sources: ['hacker_news'], itemsBySource: { hacker_news: 32 }, itemsAnalyzed: 32,
        signals, opportunitiesCreated: search.created, costUsd: capture, notes } });
    if (research) {
      const operationId = app.operations.begin({ kind: 'research', trigger: 'automatic', subjectId: cardId, groupId });
      charge({ operationId, groupId, phase: 'auto_research' }, research);
      app.operations.finish(operationId, { status: status === 'partial' ? 'failed' : 'completed' });
    }
    app.operations.finish(groupId, { status, runId: run.id });
  }
  const layout = await browser.newPage({ reducedMotion: 'reduce', locale: 'es-ES', viewport: {width: 1440, height: 900} });
  const listRequests = [];
  layout.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/signals')) listRequests.push(request.url());
  });
  const errors = [];
  layout.on('pageerror', error => errors.push(error.message));
  let failOnce = false;
  await layout.route('**/*', route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== address || request.method() !== 'GET') return route.abort();
    if (failOnce && url.pathname === '/api/signals' && url.searchParams.get('filter') === 'waiting') {
      failOnce = false;
      return route.fulfill({ status: 503, json: { error: 'Interrupción de prueba.' } });
    }
    return route.continue();
  });
  await layout.goto(address + '/#signals');
  const stage = layout.locator('#signal-stage');
  const options = layout.locator('.cluster-stage-options');
  const stable = () => layout.waitForFunction(() =>
    document.querySelector('.signal-queue .mesa-choice') && !document.querySelector('.cluster-results [inert]'));
  await stable();
  await layout.locator('.signal-case .signal-quote').first().waitFor();
  const settle = () => layout.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await settle();
  assert.equal(listRequests.length, 1, 'El ajuste de la cola y la cita inicial comparten la lectura');
  for (const width of [1440, 390]) {
    if (width === 390) {
      await layout.setViewportSize({ width, height: 844 });
      await layout.locator('.signal-workspace[data-list-only] .signal-queue[data-queue-limit="4"]').waitFor();
      await stable();
    }
    await layout.getByRole('button', {name:'Página siguiente',exact:true}).click();
    await stable();
    const selected = layout.locator('[data-cluster-choice]').nth(1);
    await selected.click();
    await layout.locator('.signal-case .signal-quote').first().waitFor();
    if (width === 390) await layout.getByRole('button', {name:'Volver a problemas'}).click();
    await settle();
    assert.equal(await selected.getAttribute('aria-current'), 'true');
    const frozen = await layout.evaluateHandle(() => ({
      row: document.querySelector('[data-cluster-choice][aria-current=true]'),
      detail: document.querySelector('.signal-case'),
      range: document.querySelector('#page-signals-range').textContent,
    }));
    const reads = [];
    const record = request => reads.push(request.url());
    layout.on('request', record);
    const toggle = async (control, open) => {
      await control.press('Enter');
      await settle();
      const context = (open ? 'Abrir ' : 'Cerrar ') + control + ' a ' + width;
      assert.equal(await control.evaluate(node => node.parentElement.open), open, context);
      assert.ok(await control.evaluate(node => document.activeElement === node), context + ' conserva el foco');
      assert.ok(await frozen.evaluate(({row, detail, range}) =>
        row === document.querySelector('[data-cluster-choice][aria-current=true]') &&
        detail === document.querySelector('.signal-case') && range === document.querySelector('#page-signals-range').textContent &&
        document.documentElement.scrollWidth <= innerWidth), context + ' conserva la página y la selección sin desbordar');
      assert.deepEqual(reads, [], context + ' sin red');
    };
    const history = layout.locator('.run-last > summary');
    await toggle(history, true);
    assert.equal(await layout.locator('.signal-trace').count(), 0);
    const detail = layout.locator('.run-detail');
    const rows = detail.locator('table.run-history tbody tr');
    assert.equal(await rows.count(), searches.length - 1);
    assert.equal(await detail.locator('details.run-cost-detail').count(), searches.length);
    const usd = value => value.toFixed(2).replace('.', ',');
    for (const [index, {signals, created, capture, research, status}] of searches.entries()) {
      const row = index === 0 ? detail.locator(':scope > :first-child') : rows.nth(index - 1);
      if (index === 0) {
        assert.match(await row.innerText(), /23\s+señales/i);
        assert.match(await row.innerText(), /3\s+oportunidades nuevas/i);
      } else {
        const cells = row.locator('td.num');
        assert.deepEqual(await cells.allInnerTexts(), [String(signals), String(created)]);
        assert.ok(await cells.first().isVisible() && await cells.last().isVisible());
      }
      assert.equal(/Parcial/i.test(await row.innerText()), status === 'partial');
      const cost = row.locator('details.run-cost-detail');
      const amount = cost.locator(':scope > summary');
      assert.ok((await amount.innerText()).includes(usd(capture + research)), 'Total de la fila ' + index);
      await toggle(amount, true);
      const breakdown = await cost.innerText();
      assert.ok(breakdown.includes(usd(capture)));
      if (research) assert.ok(breakdown.includes(usd(research)));
      await toggle(amount, false);
    }
    const activity = layout.locator('.run-activity > summary');
    await toggle(activity, true);
    assert.ok(await layout.locator('.run-sources').getByText('Hacker News').isVisible());
    await toggle(activity, false);
    const diagnostics = layout.locator('.run-detail > div > .run-diagnostics > summary');
    await toggle(diagnostics, true);
    assert.ok(await layout.getByText('Aviso de prueba 23', {exact:true}).isVisible());
    await toggle(diagnostics, false);
    await toggle(history, false);
    const updates = layout.locator('.changes > summary');
    await toggle(updates, true);
    await toggle(updates, false);
    await toggle(history, true);
    await toggle(history, false);
    layout.off('request', record);
    await frozen.dispose();
    await layout.getByRole('button', {name:'Página anterior',exact:true}).click();
    await stable();
  }
  for (const [width, height] of [[1920,1080],[1440,900],[1280,720],[1280,480],[1024,768],[768,1024],[390,844],[320,680]]) {
    await layout.setViewportSize({ width, height });
    await layout.waitForFunction(() => document.fonts.status === 'loaded');
    await stage.focus();
    await stage.press('Enter');
    await options.waitFor();
    await layout.waitForFunction(() => {
      const box = document.querySelector('.cluster-stage-options')?.getBoundingClientRect();
      return box && box.height > 40 && box.top >= 0 && box.bottom <= innerHeight;
    });
    await layout.keyboard.press('End');
    await options.locator('[data-cluster-filter="all"]:focus').waitFor({timeout: 3000});
    assert.ok(await layout.evaluate(() => document.activeElement?.dataset.clusterFilter === 'all'), 'Fin en ' + width + '×' + height);
    await layout.keyboard.press('Escape');
    await options.waitFor({ state: 'hidden' });
    await stable();
    await settle();
    await layout.waitForFunction(() => document.activeElement?.id === 'signal-stage', null, {timeout:3000});
    assert.ok(await layout.evaluate(() => document.querySelector('#signal-stage') === document.activeElement),
      'El selector conserva el foco tras Escape a ' + width);
    assert.ok(await layout.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Desbordamiento a ' + width);
    if (width === 1280 && height === 720) {
      const source = layout.locator('.signal-case .mesa-quote figcaption');
      await source.waitFor();
      assert.ok(await source.evaluate(node => node.getBoundingClientRect().bottom + scrollY <= innerHeight));
    }
  }

  await layout.setViewportSize({ width: 1280, height: 720 });
  await layout.locator('.signal-case').waitFor();
  await stable();
  const changes = layout.locator('.changes');
  await changes.locator('summary').click();
  const news = changes.locator('[data-open-opportunity]');
  const total = await news.count();
  assert.ok(total >= 12);
  const target = news.nth(11);
  const href = await target.getAttribute('href');
  await target.focus();
  await target.press('Enter');
  await layout.waitForURL(address + '/' + href);
  await layout.locator('.mesa-case [data-contrast-open]').first().waitFor();
  await layout.goBack();
  await changes.locator('ul').waitFor();
  assert.equal(await news.count(), total);
  assert.ok(await target.evaluate(node => node === document.activeElement && node.closest('ul').scrollTop > 0));
  await changes.locator('[data-mark-read]').nth(11).click();
  assert.equal(await news.count(), total - 1);
  assert.ok(await changes.locator('[data-mark-read]').nth(11).evaluate(node => node === document.activeElement));
  await layout.reload();
  await stable();
  await changes.locator('summary').click();
  assert.equal(await news.count(), total - 1);
  await changes.locator('summary').click();
  await stage.click();
  failOnce = true;
  await options.locator('[data-cluster-filter="waiting"]').click();
  const retry = layout.locator('.signals-error [data-action="signals-reload"]');
  await retry.waitFor();
  assert.equal(await layout.locator('[data-signal-case], [data-cluster-promote]').count(), 0);
  await retry.click();
  await layout.getByText('No hay problemas para estos filtros').waitFor();
  assert.deepEqual(errors, []);
  await layout.close();
  console.log('Ocho tamaños, teclado, marcas por versión, vuelta al expediente y recuperación verificados');
} finally {
  await browser?.close();
  await app.close();
  await rm(directory, { recursive: true, force: true });
}
