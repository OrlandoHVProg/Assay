import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApplication } from '../src/server.ts';

test('el panel pagina más allá del recorte antiguo y carga las citas al abrir el problema', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'assay-panel-'));
  const app = await createApplication({ dataDir: directory, tickEnabled: false, fetch: async () => { throw new Error('red inesperada'); } });
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  const address = await app.listen(0);
  for (const id of ['muestra', 'otro-nicho']) app.signals.saveNiche({ id, name: id, language: 'es', country: 'es' });
  const db = app.storage.db;
  const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const insert = db.prepare(`INSERT INTO signal_clusters
    (id, niche_id, semantic_key, title, problem, nature, solver, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  db.exec('BEGIN');
  for (let n = 1; n <= 1_050; n++) insert.run(id(n), 'muestra', `turnos-${n}`, `Turno ${n}`, 'Cambiar un turno', 'unmet_need', 'third_party', 1, 2);
  insert.run(id(1_051), 'otro-nicho', 'reparacion-especial', 'Reparación especial', 'Necesita reparar un torno', 'app_defect', 'owner_only', 1, 1);
  db.exec('COMMIT');

  const raw = { source: 'hacker_news' as const, externalId: 'HN-panel-fixture', nicheId: 'otro-nicho', url: 'https://news.ycombinator.com/item?id=123',
    originKey: 'hn:prueba', title: 'Reparación', text: 'El torno se atasca y no deja terminar el trabajo.', fetchedAt: Date.now() };
  const first = app.signals.insertRawItems([raw]).inserted[0];
  assert.ok(first);
  assert.equal(app.signals.insertRawItems([{ ...raw, nicheId: 'muestra' }]).duplicates, 1);
  const signal = db.prepare(`INSERT INTO signal_signals
    (id, item_id, niche_id, source, url, origin_key, kind, problem, who, current_tool, failure_mode, workaround,
      frequency, intensity, quote, verification, cluster_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '', '', '', 'unknown', 2, ?, 'verbatim', ?, 1)`);
  signal.run('s1', first.id, raw.nicheId, raw.source, raw.url, raw.originKey, 'complaint', raw.title, 'Operaria', raw.text, id(1_051));
  signal.run('s2', 'other-item', raw.nicheId, 'manual', '', 'manual:sin-enlace', 'request', raw.title, 'Operaria', raw.text, id(1_051));
  const read = async (path: string) => {
    const r = await fetch(address + path);
    assert.equal(r.status, 200);
    return r.json();
  };
  app.signals.recordRun({ startedAt: 1, finishedAt: 2, status: 'completed', summary: { signals: 8, opportunitiesCreated: 0, costUsd: 0.1, notes: ['Anterior'] } });
  app.signals.recordRun({ startedAt: 3, finishedAt: 4, status: 'completed', summary: { signals: 2, costUsd: 0.2, notes: ['Actual'] } });
  assert.ok(!(await read('/api/signals')).clusters.some((row: any) => row.id === id(1_050)));
  const page = await read('/api/signals?filter=all&offset=1040&limit=40');
  assert.equal(page.page.total, 1_051);
  assert.equal(page.clusters.length, 11);
  assert.ok(page.clusters.some((row: any) => row.id === id(1_050)));
  const filtered = await read('/api/signals?filter=defects&q=reparacion&niche=otro-nicho');
  assert.equal(filtered.page.total, 1);
  assert.equal(filtered.clusters[0].independentOrigins, 1);
  assert.equal(filtered.clusters[0].signals.length, 1);
  assert.deepEqual(filtered.runs[0].summary.notes, ['Actual']);
  assert.deepEqual(filtered.runs[1].summary, { signals: 8, opportunitiesCreated: 0, costUsd: 0.1 });
  assert.deepEqual((await read('/api/signals')).runs[1].summary.notes, ['Anterior']);
  const detail = await read('/api/signals/clusters/' + id(1_051));
  assert.equal(detail.signals.length, 2);
  assert.equal(detail.signals.find((quote: any) => quote.id === 's1').externalId, raw.externalId);
  assert.equal(detail.signals.find((quote: any) => quote.id === 's2').sourceGrade, 'manual_text');
  const niche = await read('/api/signals?brief=niches');
  assert.equal(niche.clusters.length, 0);
  assert.equal(niche.nicheReport['otro-nicho'].ownerOnly, 1);
  assert.equal(niche.nicheReport.muestra.addressable, 1_050);
  assert.equal(niche.nicheReport.muestra.shared30d, 1);
  assert.equal(niche.nicheReport.muestra.signals, 0);
  const promote = await fetch(address + '/api/signals/clusters/' + id(1_051) + '/promote?brief=niches', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
  });
  assert.equal(promote.status, 200);
  const changed = await promote.json();
  assert.equal(changed.clusters.length, 0);
  assert.equal(changed.cluster.id, id(1_051));
  assert.equal(changed.cluster.opportunityId, changed.opportunityId);
  assert.equal((await read('/api/signals?filter=play&niche=otro-nicho')).clusters[0].id, id(1_051));
  const signalCard = (await read('/api/state?view=signals')).world.opportunities.find((card: any) => card.id === changed.opportunityId);
  assert.equal(signalCard.provenance.realSignal, true);
  assert.equal(signalCard.clusterId, id(1_051));
  assert.equal(signalCard.solver, 'owner_only');
  assert.equal(signalCard.signalEvidence, undefined);
  assert.equal(signalCard.problem, undefined);
  const opportunityPath = '/api/opportunities/' + changed.opportunityId;
  const cardInTray = async () => (await read('/api/state?view=opportunities')).world.opportunities
    .find((card: any) => card.id === changed.opportunityId);
  assert.equal((await cardInTray()).demand.nicheName, 'otro-nicho');
  assert.equal((await read(opportunityPath)).demand.nicheName, 'otro-nicho');
  app.signals.saveNiche({ id: 'otro-nicho', name: 'Operarias de taller' });
  assert.equal((await cardInTray()).demand.nicheName, 'Operarias de taller');
  assert.equal((await read(opportunityPath)).demand.nicheName, 'Operarias de taller');
  assert.equal((await fetch(address + '/api/signals?filter=unknown')).status, 400);

  // The cluster may have more quotes than the copy retained on the card.
  signal.run('s3', 'extra-item', raw.nicheId, 'manual', '', 'manual:otra', 'request', raw.title, 'Operaria', 'Reloj desincronizado', id(1_051));
  await app.engine.mutate(world => {
    const card = world.opportunities.find(item => item.id === changed.opportunityId)!;
    card.signalIds = ['s1', 's2', 's3'];
    card.resolutionSuggested = true;
  });
  const extra = await read('/api/opportunity-search?q=desincronizado');
  assert.deepEqual(extra, [{id: changed.opportunityId, excerpt: 'Reloj desincronizado'}]);
  const keep = (body: object) => fetch(address + opportunityPath + '/keep', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  assert.equal((await keep({condition: 'x'.repeat(501)})).status,400);
  const reason = 'Queda un paso sin probar', condition = 'Revisar el registro semanal';
  assert.equal((await keep({reason,condition})).status,200);
  const last = (await read(opportunityPath)).card.reviewHistory.at(-1);
  assert.deepEqual([last.kind,last.reason,last.condition], ['resolution_kept',reason,condition]);
});

test('el detalle de un problema permite consultar sus 21 citas sin repetir ni saltar filas y detecta cambios', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'assay-panel-quotes-'));
  const app = await createApplication({ dataDir: directory, tickEnabled: false, fetch: async () => { throw new Error('red inesperada'); } });
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  const nicheId = 'citas-de-prueba';
  app.signals.saveNiche({ id: nicheId, name: 'Citas de prueba', language: 'es', country: 'es' });
  const { cluster } = app.signals.upsertCluster({ nicheId, semanticKey: 'turnos', title: 'Cambios de horario', problem: 'Se pierden los avisos de cambio de turno.' });
  const { inserted } = app.signals.insertRawItems(Array.from({ length: 22 }, (_, index) => {
    const externalId = String(100 + index);
    return { source: 'hacker_news' as const, nicheId, externalId, url: `https://news.ycombinator.com/item?id=${externalId}`,
      originKey: `hn:${externalId}`, title: 'Cambios de horario', text: `El cambio de turno ${index + 1} no llegó a todos los compañeros.`,
      fetchedAt: 1_000 + index, publishedAt: 500 + index };
  }));
  assert.equal(inserted.length, 22);
  const signals = app.signals.insertSignals(inserted.map((item, index) => ({
    itemId: item.id, kind: 'complaint', problem: 'Se pierden los avisos de cambio de turno.', who: 'Personal de turnos',
    currentTool: '', failureMode: '', workaround: '', frequency: 'weekly', intensity: index === 21 ? 5 : 3,
    quote: item.text, verification: 'verbatim',
  })));
  assert.equal(app.signals.assignSignals(cluster.id, signals.slice(0, 21).map(signal => signal.id)), 21);
  const address = await app.listen(0);
  const detailPath = `${address}/api/signals/clusters/${cluster.id}`;
  const path = `${detailPath}/quotes`;
  const read = async (url: string) => {
    const response = await fetch(url);
    assert.equal(response.status, 200);
    return response.json();
  };
  const detail = await read(detailPath);
  const first = await read(path);
  const revision = encodeURIComponent(detail.quoteRevision);
  const second = await read(`${path}?offset=${first.nextOffset}&revision=${revision}`);
  const last = await read(`${path}?offset=${second.nextOffset}&revision=${revision}`);
  assert.deepEqual(detail.signals, first.signals);
  assert.equal(detail.signalCount, 21);
  assert.deepEqual([first, second, last].map(page => [page.offset, page.signals.length, page.total, page.nextOffset, page.quoteRevision]),
    [[0, 8, 21, 8, detail.quoteRevision], [8, 8, 21, 16, detail.quoteRevision], [16, 5, 21, null, detail.quoteRevision]]);
  const all = [...first.signals, ...second.signals, ...last.signals];
  assert.deepEqual(all.map(quote => quote.id), signals.slice(0, 21).reverse().map(signal => signal.id));
  assert.equal(last.signals[0].quote, inserted[4].text);
  assert.equal(last.signals[0].externalId, inserted[4].externalId);
  assert.equal(last.signals[0].url, inserted[4].url);
  assert.equal(last.signals[0].sourceGrade, 'direct_post');
  assert.deepEqual((await read(`${path}?offset=21`)).signals, []);
  for (const parameter of ['offset=-1', 'offset=1.5', 'offset=9007199254740992', 'revision=otra']) {
    assert.equal((await fetch(`${path}?${parameter}`)).status, 400);
  }
  assert.equal((await fetch(`${address}/api/signals/clusters/00000000-0000-4000-8000-000000000000/quotes`)).status, 404);

  assert.equal(app.signals.assignSignals(cluster.id, [signals[21].id]), 1);
  assert.equal((await fetch(`${path}?offset=8&revision=${revision}`)).status, 409);
  const changed = await read(path);
  assert.equal(changed.total, 22);
  assert.equal(changed.signals[0].id, signals[21].id);
  assert.notEqual(changed.quoteRevision, detail.quoteRevision);
});

test('el estado por vista omite historial y usa 304 hasta que cambia un dato visible', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'assay-panel-state-'));
  const app = await createApplication({ dataDir: directory, tickEnabled: false, fetch: async () => { throw new Error('red inesperada'); } });
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  await app.engine.mutate(world => {
    world.status = 'paused';
    world.opportunities.push({
      id: 'ensayo-prueba', status: 'candidate', title: 'Ficha de prueba', problem: 'Contrastar una necesidad concreta.',
      confidenceLabel: 'Hipótesis sintética', synthetic: true, agentIds: [], evidenceIds: [], limitations: [], updatedAt: 1, createdAt: 1,
      idea: { retainedText: 'x'.repeat(220_000) },
    });
  });
  const address = await app.listen(0);
  const cohort = await fetch(address + '/api/budget/cohort?since=2020-01-01');
  assert.equal(cohort.status, 200);
  const aggregate = await cohort.json();
  assert.equal(aggregate.approvals, 0);
  assert.equal(aggregate.costPerApprovalUsd, null);
  assert.deepEqual(aggregate.cards, []);
  assert.ok(!('operations' in aggregate));
  for (const since of ['', '2024-02-31', '2099-12-01', 'ayer'])
    assert.equal((await fetch(address + '/api/budget/cohort?since=' + since)).status, 400);
  const found = await fetch(address + '/api/opportunity-search?q=necesidad');
  assert.equal(found.status,200);
  assert.ok((await found.json()).some((row:any)=>row.id==='ensayo-prueba'&&row.excerpt.includes('necesidad')));
  assert.equal((await fetch(address + '/api/opportunity-search?q=' + 'x'.repeat(201))).status,400);
  const path = address + '/api/state?view=opportunities';
  const first = await fetch(path);
  const tag = first.headers.get('etag');
  assert.ok(tag);
  const summary = await first.text();
  assert.ok(Buffer.byteLength(summary) < 30_000);
  assert.equal(JSON.parse(summary).world.opportunities.find((card: any) => card.id === 'ensayo-prueba').summaryOnly, true);
  assert.equal((await fetch(path, { headers: { 'If-None-Match': tag } })).status, 304);
  const detail = await (await fetch(address + '/api/opportunities/ensayo-prueba')).json();
  assert.equal(detail.card.idea.retainedText.length, 220_000);
  await app.engine.mutate(world => { world.opportunities.find(card => card.id === 'ensayo-prueba')!.title = 'Ficha editada'; });
  const changed = await fetch(path, { headers: { 'If-None-Match': tag } });
  assert.equal(changed.status, 200);
  assert.match(await changed.text(), /Ficha editada/);
});
