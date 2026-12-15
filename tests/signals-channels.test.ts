import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { runSignalPipeline } from '../src/signals/pipeline.ts';
import { appStoreTermRotationKey, fetchPublicFeed, fetchWebScout, manualItem, speaksOfGap } from '../src/signals/sources.ts';
import { SignalStore } from '../src/signals/store.ts';
import type { NicheInput, RawItemDraft, SignalClient } from '../src/signals/types.ts';

const NOW = Date.UTC(2026, 11, 12);
const now = () => NOW;
const FEED = 'https://forum.obsidian.md/c/feature-requests/8.rss';
const REPO = 'team/scheduler';
const QUOTE = 'Cada lunes tengo que copiar cada turno por separado porque no puedo exportar el cuadrante de todo el equipo a CSV.';
const issue = (number: number, repo = REPO) => ({ number, state: 'open', title: 'Exportar mi cuadrante',
  body: QUOTE, user: { type: 'User', login: 'unknown-username', id: 4321 }, created_at: '2026-03-01T10:00:00Z',
  html_url: `https://github.com/${repo}/issues/${number}` });
const entry = (id: number, title = 'Exportar', author = 'unknown-username') => `<item>
  <title>${title}</title><link>https://forum.obsidian.md/t/export-requests/${id}</link>
  <dc:creator><![CDATA[${author}]]></dc:creator><pubDate>Sun, 01 Mar 2026 10:00:00 GMT</pubDate>
  <description><![CDATA[<aside>Otro autor</aside><p>${QUOTE}</p><pre>log</pre><p><small>5 replies</small></p>]]></description></item>`;
const rss = (...entries: string[]) => `<rss version="2.0"><channel>${entries.join('')}</channel></rss>`;
const niche = (id: string, patch: Partial<NicheInput> = {}): NicheInput => ({ id, name: 'Turnos ' + id, language: 'es', country: 'es', ...patch });

function fixture(fetchImpl: typeof fetch, niches: NicheInput[], citations: any[] = []) {
  const db = new DatabaseSync(':memory:');
  const store = new SignalStore(db, { now });
  for (const seed of niches) store.saveNiche(seed);
  const client: SignalClient = { async complete(input) {
    const { items = [] } = JSON.parse(String(input.messages[0].content));
    const text = JSON.stringify({ items: items.map((item: any) => ({ itemId: item.itemId, relevant: false })) });
    return { text, costUsd: input.webSearch ? 0.02 : 0.001, usage: {}, sources: [], citations };
  } };
  const deps = { store, client, fetchImpl, now, upsertOpportunity: async () => 'unused' };
  return { db, store, client, deps };
}

test('GitHub y Discourse son opcionales. Se validan tanto al guardar como antes de pedir y no se sigue ningún enlace', async t => {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    calls.push({ url: String(input), init });
    return String(input).includes('api.github.com') ? Response.json([issue(1)]) : new Response(rss(entry(1)));
  };
  const { db, store, deps } = fixture(fetchImpl, [niche('uno', { githubRepos: [REPO], discourseFeeds: [FEED] }), niche('dos')]);
  t.after(() => db.close());
  for (const channel of ['org/repo#hash', 'org/..', 'org/user/repo', 'https://github.com/org/repo', 'org/r?token=hello']) {
    assert.throws(() => store.saveNiche({ id: 'uno', githubRepos: [channel] }), /GitHub/);
    assert.deepEqual((await fetchPublicFeed('github_issues', channel, 'uno', { fetchImpl, now })).items, []);
  }
  for (const channel of [FEED.replace('https:', 'http:'), FEED.replace('forum.', 'x@forum.'), FEED.replace('.md', '.md.example'),
    FEED.replace('/c/', '/x/../c/'), FEED + '?x=2', 'https://127.0.0.1/tag/release.rss', 'https://forum.obsidian.md/latest.rss']) {
    assert.throws(() => store.saveNiche({ id: 'uno', discourseFeeds: [channel] }), /Discourse/);
    assert.deepEqual((await fetchPublicFeed('discourse', channel, 'uno', { fetchImpl, now })).items, []);
  }
  assert.throws(() => store.saveNiche({ id: 'uno', githubRepos: Array(5).fill(REPO) }), /máximo 4/);
  assert.throws(() => store.saveNiche({ id: 'uno', discourseFeeds: Array(5).fill(FEED) }), /máximo 4/);
  assert.deepEqual(store.saveNiche({ id: 'uno', name: 'Turnos' }).githubRepos, [REPO]);
  assert.deepEqual(store.getNiche('uno')?.discourseFeeds, [FEED]);
  await runSignalPipeline(deps);
  assert.equal(calls.length, 0);
  const summary = await runSignalPipeline(deps, { sources: ['github_issues', 'discourse'] });
  assert.deepEqual(summary.errors, []);
  assert.deepEqual([summary.itemsBySource.github_issues, summary.itemsBySource.discourse], [1, 1]);
  assert.deepEqual(calls.map(call => call.url), [
    'https://api.github.com/repos/team/scheduler/issues?state=open&sort=updated&direction=desc&per_page=30', FEED,
  ]);
  assert.ok(calls.every(({ init }) => init?.method === 'GET' && init.redirect === 'error'
    && !new Headers(init.headers).has('authorization') && !new Headers(init.headers).has('cookie')));
  assert.deepEqual(summary.sourceChecks.github_issues, { received: 1, inserted: 1, duplicates: 0, costUsd: 0, checkedAt: NOW, notes: 0 });
  assert.ok(summary.costUsd > 0, 'El análisis se contabiliza aparte');
  const repeated = await runSignalPipeline(deps, { sources: ['github_issues', 'discourse'] });
  assert.deepEqual([repeated.sourceChecks.discourse?.duplicates, repeated.sourceChecks.discourse?.inserted, repeated.itemsAnalyzed], [1, 0, 0]);
});

test('GitHub excluye PR, bots, duplicados, resueltos, redirecciones de repositorio y extractos de otras personas', async () => {
  const data = [
    { ...issue(1), body: '<!-- plantilla -->\n> citado\n```\ntraza\n```\n' + QUOTE }, issue(2), issue(2),
    { ...issue(3), pull_request: {} }, { ...issue(4), state: 'closed' }, { ...issue(5), user: { type: 'Bot' } },
    { ...issue(6), user: { login: 'build[bot]' } }, { ...issue(7), labels: [{ name: 'Duplicate' }] },
    { ...issue(8), title: '[Solved] Export' }, issue(9, 'other/repo'), { ...issue(10), labels: ['fixed'] },
  ];
  const result = await fetchPublicFeed('github_issues', REPO, 'turnos', { now, fetchImpl: async () => Response.json(data) });
  assert.deepEqual(result.items.map(item => item.externalId), ['team/scheduler:1', 'team/scheduler:2']);
  assert.equal(result.items[0].originKey, result.items[1].originKey);
  assert.equal(result.items[0].publishedAt, Date.parse(issue(1).created_at));
  assert.equal(result.items[0].text, 'Exportar mi cuadrante\n' + QUOTE);
  assert.doesNotMatch(JSON.stringify(result), /unknown-username|4321/);
});

test('Discourse conserva el tema y su fecha, sin respuestas citadas, bots, duplicados, casos cerrados ni otros sitios', async () => {
  const data = rss(entry(1), entry(1), entry(2), entry(3, 'Exportar', 'system'), entry(4, '[Resuelto] Exportar'),
    entry(5).replace('forum.obsidian.md', 'other.example'), entry(6).replace('</item>', '<category>duplicate</category></item>'));
  const read = (xml: string) => fetchPublicFeed('discourse', 'https://forum.obsidian.md/tag/requests.rss', 'uno',
    { now, fetchImpl: async () => new Response(xml) });
  const result = await read(data);
  assert.deepEqual(result.items.map(item => item.url), ['https://forum.obsidian.md/t/1', 'https://forum.obsidian.md/t/2']);
  assert.equal(result.items[0].text, 'Exportar\n' + QUOTE);
  assert.equal(result.items[0].originKey, result.items[1].originKey);
  assert.equal(result.items[0].publishedAt, Date.parse(issue(1).created_at));
  assert.doesNotMatch(JSON.stringify(result), /unknown-username/);
  for (const xml of ['not XML', '<!DOCTYPE rss>' + data, 'x'.repeat(2_000_001)]) {
    const bad = await read(xml);
    assert.deepEqual([bad.items.length, bad.notes.length], [0, 1]);
  }
});

test('El piloto reparte un máximo de treinta entradas y ocho peticiones y rota nichos y repositorios', async t => {
  const calls: string[] = [];
  const { db, deps } = fixture(async input => {
    const repo = new URL(String(input)).pathname.split('/').slice(2, 4).join('/');
    calls.push(repo);
    return Response.json(Array.from({ length: 60 }, (_, i) => issue(i + 1, repo)));
  }, Array.from({ length: 10 }, (_, i) => niche('n' + i, { githubRepos: ['team/a' + i, 'team/b' + i] })));
  t.after(() => db.close());
  const run = () => runSignalPipeline(deps, { sources: ['github_issues'] });
  const first = await run();
  assert.deepEqual(first.errors, []);
  assert.deepEqual([calls.length, first.itemsBySource.github_issues], [8, 30]);
  assert.ok(Object.values(first.itemsAnalyzedByNiche).every(count => count >= 3 && count <= 4));
  const second = await run();
  assert.deepEqual([calls.length, second.itemsBySource.github_issues], [16, 30]);
  assert.ok(['team/a8', 'team/a9', 'team/b0'].every(repo => calls.includes(repo)));
});

test('Dos nichos con el mismo canal comparten descarga y extracción, conservando ambas observaciones', async t => {
  let calls = 0;
  const { db, deps, store } = fixture(async () => {
    calls++;
    return Response.json([issue(1)]);
  }, ['uno', 'dos'].map(id => niche(id, { githubRepos: [REPO] })));
  t.after(() => db.close());
  const run = await runSignalPipeline(deps, { sources: ['github_issues'] });
  assert.deepEqual([calls, run.sourceChecks.github_issues?.inserted, run.duplicates, run.itemsAnalyzed], [1, 1, 1, 1]);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM signal_item_observations').get()?.n, 2);
  assert.ok(store.deleteNiche('uno'));
  assert.equal(db.prepare('SELECT niche_id FROM signal_raw_items').get()?.niche_id, 'dos');
});

test('Un límite del proveedor pausa ese canal en todos los nichos y en la siguiente pasada', async t => {
  let calls = 0;
  const { db, deps, store } = fixture(async () => {
    calls++;
    return new Response('', { status: 429, headers: { 'Retry-After': '60' } });
  }, ['uno', 'dos'].map(id => niche(id, { discourseFeeds: [FEED] })));
  t.after(() => db.close());
  const run = () => runSignalPipeline(deps, { sources: ['discourse'] });
  assert.match((await run()).notes.join(' '), /429/);
  assert.equal(store.getSetting('discourse.hold'), String(NOW + 60_000));
  assert.match((await run()).notes.join(' '), /pausa/);
  assert.equal(calls, 1);
});

test('App Store recupera negaciones con tarea y objeto y rota términos por el cupo de seis apps', async t => {
  for (const text of ['No puedo exportar el cuadrante a CSV', 'No me deja importar horarios', 'I can’t export shifts', "I can't export shifts"]) assert.ok(speaksOfGap(text), text);
  for (const text of ['No puedo iniciar sesión', 'No me deja entrar', 'El widget funciona de maravilla', 'I can’t log in']) assert.equal(speaksOfGap(text), false, text);
  const asked: string[] = [];
  const terms = ['primero', 'segundo', 'tercero', 'cuarto'];
  const { db, store, deps } = fixture(async input => {
    const url = new URL(String(input));
    if (url.pathname !== '/search') return Response.json({ feed: {} });
    asked.push(url.searchParams.get('term')!);
    return Response.json({ results: [1, 2, 3].map(i => ({ trackId: 10000 + 10 * asked.length + i })) });
  }, [niche('uno', { appStoreTerms: terms })]);
  t.after(() => db.close());
  const run = () => runSignalPipeline(deps, { sources: ['app_store'] });
  await run();
  assert.equal(store.getSetting(appStoreTermRotationKey('uno')), 'tercero');
  await run();
  assert.deepEqual(asked, terms);
  const pinned = ['20001', '20002', '20003', '20004', '20005', '20006'];
  store.saveNiche({ id: 'uno', appStoreIds: pinned });
  const mixed = await run();
  assert.match(mixed.notes.join(' '), /5 de 6 apps fijas/);
  await run();
  assert.deepEqual(asked.slice(-2), ['primero', 'segundo']);
});

test('Con un único hueco se prioriza el problema concreto frente al lanzamiento, sin descartar los otros textos', async t => {
  const hits = [
    { objectID: '1', title: 'Show HN: I built my new app for spreadsheets' },
    { objectID: '2', title: 'The spreadsheet industry is growing' },
    { objectID: '3', story_title: 'Show HN: my tool', comment_text: 'I can’t export shifts. I have to copy dates manually every week.' },
  ];
  const { db, deps } = fixture(async () => Response.json({ hits }), [niche('uno', { hnQueries: ['spreadsheet'] })]);
  t.after(() => db.close());
  const run = await runSignalPipeline(deps, { sources: ['hacker_news'], maxItemsPerNiche: 1 });
  assert.deepEqual([run.itemsAnalyzed, run.pendingItems], [1, 2]);
  assert.equal(db.prepare("SELECT external_id FROM signal_raw_items WHERE status = 'irrelevant'").get()?.external_id, '3');
});

test('Separa instrucciones y promoción de testimonios y unifica la misma página al llegar el informe nativo en cualquier orden', async t => {
  const citations = [
    { url: 'https://docs.example/export', citedText: 'To export your schedule, click File and select Export.' },
    { url: 'https://example/pricing', citedText: 'Start your free trial of the newest scheduling solution.' },
    { url: 'https://docs.example/export#comment', citedText: "I click Export every day but my team's schedules are missing." },
    { url: 'https://github.com/Team/Scheduler/issues/1?utm_source=other', citedText: 'I need CSV to send my shifts to the office.' },
    { url: 'https://forum.obsidian.md/t/other-slug/9', citedText: 'We also have to copy the dates by hand to sync our calendars.' },
  ];
  const { db, store, client } = fixture(async () => Response.json({}), [niche('uno', { webQueries: ['turnos'] })], citations);
  t.after(() => db.close());
  const result = await fetchWebScout(store.getNiche('uno')!, { client, now });
  assert.deepEqual(result.items.map(item => item.text), citations.slice(2).map(c => c.citedText));
  const github = await fetchPublicFeed('github_issues', REPO, 'uno', { now, fetchImpl: async () => Response.json([issue(1)]) });
  const discourse = await fetchPublicFeed('discourse', FEED, 'uno', { now, fetchImpl: async () => new Response(rss(entry(9))) });
  const [quoted] = store.insertRawItems([result.items[1]]).inserted;
  const [report, post] = store.insertRawItems([...github.items, ...discourse.items]).inserted;
  const [other] = store.insertRawItems([result.items[2]]).inserted;
  assert.equal(store.getItem(quoted.id)?.originKey, report.originKey);
  assert.equal(other.originKey, post.originKey);
});

test('El cursor y la página de Stack Exchange se confirman juntos y la lectura alterna histórico y novedades', async t => {
  const asked: URLSearchParams[] = [];
  const head = Math.trunc(NOW / 1000) - 300;
  const { db, deps } = fixture(async input => {
    const params = new URL(String(input)).searchParams;
    asked.push(params);
    const date = params.has('todate') ? Number(params.get('todate')) - 10 : params.get('fromdate') === String(head + 1) ? head + 1 : head;
    const question = { question_id: date, link: `https://softwarerecs.stackexchange.com/questions/${date}/app`,
      creation_date: date, title: QUOTE, owner: { user_id: 123 } };
    return Response.json({ has_more: date <= head, items: [question, { ...question, question_id: 12, closed_date: head,
      link: 'https://softwarerecs.stackexchange.com/questions/12/app' }] });
  }, [niche('uno', { stackQueries: ['shift tool'] })]);
  t.after(() => db.close());
  const run = () => runSignalPipeline(deps, { sources: ['stack_exchange'] });
  db.exec(`CREATE TRIGGER stop_cursor BEFORE INSERT ON signal_settings WHEN new.key LIKE 'stack.cursor.%'
    BEGIN SELECT RAISE(ABORT, 'cut'); END;`);
  assert.equal((await run()).status, 'failed');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM signal_raw_items').get()?.n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM signal_settings WHERE key LIKE 'stack.cursor.%'").get()?.n, 0);
  db.exec('DROP TRIGGER stop_cursor');
  for (let i = 0; i < 4; i++) assert.equal((await run()).itemsBySource.stack_exchange, 1);
  assert.deepEqual(asked.map(params => params.get('todate')), [null, null, String(head - 1), null, String(head - 12)]);
  assert.equal(asked[3].get('fromdate'), String(head + 1));
  assert.equal(asked[0].get('fromdate'), asked[1].get('fromdate'));
});

test('Las consultas amplias de Stack Exchange no monopolizan el cupo de todas las pasadas', async t => {
  const asked: string[] = [];
  const terms = ['schedule', 'spreadsheet', 'shift', 'restaurant'];
  const { db, deps } = fixture(async input => {
    const query = new URL(String(input)).searchParams.get('q')!;
    asked.push(query);
    const items = Array.from({ length: 100 }, (_, i) => {
      const id = 1000 + terms.indexOf(query) * 100 + i;
      return { question_id: id, title: QUOTE, creation_date: 1762000000 - i, link: `https://webapps.stackexchange.com/questions/${id}/slug` };
    });
    return Response.json({ items, has_more: false });
  }, [niche('uno', { stackQueries: terms })]);
  t.after(() => db.close());
  const run = () => runSignalPipeline(deps, { sources: ['stack_exchange'] });
  const first = await run();
  assert.deepEqual([asked.length, first.itemsBySource.stack_exchange], [3, 300]);
  await run();
  assert.deepEqual(asked.slice(0, 4), terms);
});

test('La URL canónica evita cobrar dos extracciones, incluso con IDs históricos. Una réplica conserva su enlace y comparte origen', async t => {
  const url = 'https://test.example/post/1?b=1&a=2&utm_source=campaign#quote';
  const citations = [url, 'https://test.example/post/1/?a=2&b=1#later', 'https://other.example/repost'].map((href, i) =>
    ({ title: 'Turnos', url: href, citedText: QUOTE, ...(i ? {} : { publishedAt: NOW - 1000 }) }));
  const { db, store, client, deps } = fixture(async () => { throw new Error('red'); }, [niche('uno', { webQueries: ['turnos'] }), niche('dos')], citations);
  t.after(() => db.close());
  const web = await fetchWebScout(store.getNiche('uno')!, { client, now });
  assert.equal(web.items.length, 2);
  assert.equal(web.items[0].originKey, web.items[1].originKey);
  assert.equal(web.items[0].publishedAt, NOW - 1000);
  assert.equal(web.items[1].publishedAt, undefined);
  const old = { ...web.items[0], externalId: createHash('sha256').update(url + '\n' + QUOTE).digest('hex') };
  const [item] = store.insertRawItems([old]).inserted;
  const [signal] = store.insertSignals([{ itemId: item.id, quote: QUOTE, kind: 'complaint', verification: 'cited',
    problem: 'Turnos', who: '', currentTool: '', failureMode: '', workaround: '', frequency: 'weekly', intensity: 3 }]);
  const run = await runSignalPipeline(deps, { sources: ['web_scout'] });
  assert.deepEqual([run.sourceChecks.web_scout?.costUsd, run.sourceChecks.web_scout?.duplicates, run.itemsAnalyzed], [0.02, 1, 1]);
  assert.equal(store.insertRawItems([{ ...web.items[0], nicheId: 'dos' }]).duplicates, 1);
  assert.ok(store.deleteNiche('uno'));
  assert.equal(store.getItem(item.id)?.nicheId, 'dos');
  assert.equal(store.getItem(item.id)?.status, 'extracted');
  assert.equal(store.getSignal(signal.id)?.nicheId, 'dos');
  assert.equal(store.getSignal(signal.id)?.quote, QUOTE);
  assert.equal(store.getSignal(signal.id)?.clusterId, null);
  assert.equal(store.pendingCount(), 0);
  assert.equal(store.deleteNiche('dos'), true);
  assert.equal(store.getItem(item.id), null);
});

test('La cola conserva prioridad manual y reparte la extracción. La rotación programada es independiente de la manual', async t => {
  const { db, store, deps } = fixture(async () => Response.json({}), [niche('uno'), niche('dos'), niche('tres')]);
  t.after(() => db.close());
  const item = (id: number, source: RawItemDraft['source']): RawItemDraft => ({ nicheId: 'uno', source, externalId: String(id),
    text: QUOTE, title: '', url: 'https://test.example/' + id, originKey: 'web:' + id, fetchedAt: NOW });
  store.insertRawItems([item(1, 'stack_exchange'), item(2, 'stack_exchange'), item(3, 'stack_exchange'),
    item(4, 'app_store'), item(5, 'hacker_news'), manualItem({ text: QUOTE, nicheId: 'uno' }, NOW)]);
  assert.deepEqual(store.pendingItems('uno', 4, true).map(entry => entry.source), ['manual', 'stack_exchange', 'hacker_news', 'app_store']);
  const run = () => runSignalPipeline(deps, { sources: [], rotation: 'daily' });
  assert.deepEqual((await run()).niches, ['uno', 'dos', 'tres']);
  assert.deepEqual((await run()).niches, ['dos', 'tres', 'uno']);
  assert.deepEqual((await runSignalPipeline(deps, { sources: [] })).niches, ['uno', 'dos', 'tres']);
  assert.deepEqual((await runSignalPipeline(deps, { sources: [], rotation: 'weekly' })).niches, ['uno', 'dos', 'tres']);
});
