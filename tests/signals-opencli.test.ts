// Reddit through OpenCLI. Nothing here starts the real program: the source gets a stand-in executor, and the real
// executor is only ever pointed at a harmless script written by the test itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { RedditCliSession, REDDIT_CLI_ROTATION_SETTING, SOURCE_LIMITS, fetchRedditCli, redditCliArguments, redditCliQuery } from '../src/signals/sources.ts';
import { openCliInstalled, openCliPath, parseOpenCliAnswer, runOpenCli } from '../src/signals/opencli.ts';
import type { OpenCliExec, OpenCliRun } from '../src/signals/opencli.ts';
import type { Niche } from '../src/signals/types.ts';

const NOW = Date.UTC(2026, 10, 15, 12);
const PROGRAM = '/opt/assay-tests/opencli';
const BLOCKED = 'Reddit bloqueó la búsqueda desde esta red. No es la sesión: se volverá a intentar en la próxima búsqueda.';
const sha256 = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex');

function niche(overrides: Partial<Niche> = {}): Niche {
  return {
    id: 'turnos', name: 'Turnos', description: 'Turnos en pequeño negocio', language: 'es', country: 'es',
    appStoreTerms: [], appStoreIds: [], hnQueries: [], webQueries: [], redditQueries: ['shift swap'], stackQueries: [], enabled: true, createdAt: 1, updatedAt: 1,
    ...overrides,
  };
}

/** A row as the program prints it (version 2.0.3). */
function post(overrides: Record<string, unknown> = {}) {
  return {
    id: '1abc23', title: 'Is there an app that lets staff swap shifts?', subreddit: 'r/smallbusiness', author: 'Persona_Real_42', score: 12, comments: 4,
    url: 'https://www.reddit.com/r/smallbusiness/comments/1abc23/is_there_an_app_that_lets_staff_swap_shifts/', created_utc: 1763000000,
    selftext: 'I still use a spreadsheet for the weekly rota because nothing lets my staff swap shifts on their own.',
    post_hint: '', url_overridden_by_dest: '', preview_image_url: '', gallery_urls: [], ...overrides,
  };
}

const answered = (rows: unknown[]): Partial<OpenCliRun> => ({ code: 0, stdout: `${JSON.stringify({ ok: true, data: rows })}\n` });
const refused = (code: string, message: string, exitCode = 1): Partial<OpenCliRun> =>
  ({ code: exitCode, stdout: `${JSON.stringify({ ok: false, error: { code, message, exitCode, hint: 'Wait and retry later. The request was not retried.' } })}\n` });

/** A stand-in for the program: it answers from the test and records every order and every wait. */
function fakeCli(answer: (args: readonly string[], call: number) => Partial<OpenCliRun> = () => answered([post()])) {
  const calls: { file: string; args: string[]; options: { timeoutMs: number; maxBytes: number } }[] = [];
  const waits: number[] = [];
  const exec: OpenCliExec = async (file, args, options) => {
    calls.push({ file, args: [...args], options });
    return { code: 0, stdout: '', stderr: '', timedOut: false, failure: null, ...answer(args, calls.length) };
  };
  const sleep = async (milliseconds: number) => { waits.push(milliseconds); };
  const session = (overrides: Record<string, unknown> = {}) => new RedditCliSession({ path: PROGRAM, exec, sleep, ...overrides });
  return { calls, waits, exec, sleep, session, queries: () => calls.map(call => call.args[2]) };
}

test('OpenCLI: una búsqueda es una sola orden «reddit search», y cada publicación sale como el mismo ítem que da la otra vía', async () => {
  const cli = fakeCli(() => answered([
    post(),
    post({ id: '1abc24', author: 'persona_real_42', title: 'Second post by the same person about rota spreadsheets', selftext: '' }),
    post({ id: '1abc25', author: 'u/OtraPersona', subreddit: 'r/spain', url: 'https://www.reddit.com/r/spain/comments/1abc25/alguna_app_para_turnos/',
      title: '¿Alguna app para cuadrar turnos?', selftext: 'No encuentro ninguna app que deje cambiar turnos entre compañeros.\n\n\n\nLo llevo en un Excel.', created_utc: '1763000100.0' }),
    // A link post: its address is the page it points to, so the item keeps the short address of the post itself.
    post({ id: '1abc26', author: '[deleted]', title: 'Why is there no simple shift swap tool for a bar', selftext: '[removed]', url: 'https://example.com/an-article?utm=1' }),
    // None of these may become an item.
    post({ id: '1abc27', title: 'Too short', selftext: '' }),
    post({ id: '1abc28', subreddit: 'u/Persona_Real_42', url: 'https://www.reddit.com/user/Persona_Real_42/comments/1abc28/my_post/' }),
    post({ id: '1abc29', subreddit: 'r/u_Persona_Real_42' }),
    post({ id: 'ABC-30' }),
    post({ id: '1abc31', over_18: true }),
    post({ id: '1abc32', subreddit: 'smallbusiness' }),
    post(),
    null, 'x', [], 7,
  ]));
  const { items, notes } = await fetchRedditCli(niche(), { session: cli.session(), now: () => NOW });

  // One process, the two fixed words, the query as one argument and nothing else but fixed options.
  assert.deepEqual(cli.calls, [{ file: PROGRAM, args: ['reddit', 'search', 'shift swap', '--limit', '15', '--sort', 'new', '--time', 'year', '-f', 'json'],
    options: { timeoutMs: 75_000, maxBytes: 2_000_000 } }]);
  assert.deepEqual(notes, []);
  assert.deepEqual(items.map(item => item.externalId), ['1abc23', '1abc24', '1abc25', '1abc26']);
  assert.ok(items.every(item => item.source === 'reddit' && item.nicheId === 'turnos' && item.fetchedAt === NOW && item.rating === undefined));
  const [first, second, third, fourth] = items;
  assert.equal(first.url, 'https://www.reddit.com/r/smallbusiness/comments/1abc23/is_there_an_app_that_lets_staff_swap_shifts/');
  assert.equal(first.title, 'r/smallbusiness: Is there an app that lets staff swap shifts?');
  assert.equal(first.text, 'Is there an app that lets staff swap shifts?\nI still use a spreadsheet for the weekly rota because nothing lets my staff swap shifts on their own.');
  assert.equal(first.publishedAt, 1763000000000);
  assert.equal(second.text, 'Second post by the same person about rota spreadsheets');
  assert.equal(third.text, '¿Alguna app para cuadrar turnos?\nNo encuentro ninguna app que deje cambiar turnos entre compañeros.\n\nLo llevo en un Excel.');
  assert.deepEqual([third.url, third.title, third.publishedAt], ['https://www.reddit.com/r/spain/comments/1abc25/alguna_app_para_turnos/', 'r/spain: ¿Alguna app para cuadrar turnos?', 1763000100000]);
  assert.deepEqual([fourth.url, fourth.text], ['https://www.reddit.com/r/smallbusiness/comments/1abc26/', 'Why is there no simple shift swap tool for a bar']);
  // The author is a fingerprint, the same one the other route gives: lower case, without «u/». Never the name.
  assert.equal(first.originKey, `reddit:${sha256('persona_real_42')}`);
  assert.equal(second.originKey, first.originKey);
  assert.equal(third.originKey, `reddit:${sha256('otrapersona')}`);
  assert.equal(fourth.originKey, `reddit:${sha256('post:1abc26')}`);
  assert.equal(/persona_real|otrapersona/i.test(JSON.stringify({ items, notes })), false);
});

test('OpenCLI: una línea de aviso mezclada con el JSON no estropea la respuesta', async () => {
  const notice = 'Extension update available: 2.0.3 → 2.0.4\nDownload: https://example.com/opencli-extension';
  const body = { ok: true, data: [post()] };
  const outputs: Partial<OpenCliRun>[] = [
    { stdout: `${notice}\n${JSON.stringify(body)}\n` },
    { stdout: `${JSON.stringify(body)}\n${notice}\n` },
    { stdout: `${notice}\n${JSON.stringify(body, null, 2)}\n${notice}\n` },
    { stdout: `${JSON.stringify(body, null, 2)}`, stderr: `${notice}\n` },
    { stdout: `\r\n  ${JSON.stringify(body)}  \r\n`, stderr: notice },
    // The answer on the other stream is still the answer.
    { stdout: `${notice}\n`, stderr: JSON.stringify(body) },
  ];
  for (const output of outputs) {
    const cli = fakeCli(() => ({ code: 0, ...output }));
    const { items, notes } = await fetchRedditCli(niche(), { session: cli.session(), now: () => NOW });
    assert.deepEqual([items.map(item => item.externalId), notes], [['1abc23'], []], JSON.stringify(output).slice(0, 80));
  }
  assert.deepEqual(parseOpenCliAnswer(`${notice}\n{"ok":false,"error":{"code":"SECURITY_BLOCK","message":"blocked"}}\n`), { ok: false, code: 'SECURITY_BLOCK', message: 'blocked' });
  // What is not an answer of the program is not read as one.
  for (const output of ['', notice, '<html>blocked</html>', '[]', '{"data":[]}', '{"ok":"true","data":[]}', '{"ok":true}', '{"ok":true,"data":{}}', '{"ok":true,"data":[', null, 7]) {
    assert.equal(parseOpenCliAnswer(output), null, String(output));
  }
  // A code that is not a plain code reads as unknown, and the message is one clean, bounded line.
  assert.deepEqual(parseOpenCliAnswer('{"ok":false,"error":{"code":"<b>x</b>","message":"uno\\n\\u0007dos   tres"}}'), { ok: false, code: 'UNKNOWN', message: 'uno dos tres' });
  assert.deepEqual(parseOpenCliAnswer('{"ok":false}'), { ok: false, code: 'UNKNOWN', message: '' });
  assert.equal((parseOpenCliAnswer(`{"ok":false,"error":{"code":"X","message":"${'m'.repeat(900)}"}}`) as { message: string }).message.length, 300);
});

test('OpenCLI: al primer bloqueo de red la fuente se corta con una nota, sin reintentar ni seguir con las demás consultas', async () => {
  const cli = fakeCli(() => refused('SECURITY_BLOCK', 'Reddit blocked /by_id post hydration with its "blocked by network security" page (HTTP 403).'));
  const store = new Map<string, string>();
  const session = cli.session({ rotation: { get: (key: string) => store.get(key) ?? null, set: (key: string, value: string) => { store.set(key, value); } } });
  const niches = [niche({ redditQueries: ['uno', 'dos'] }), niche({ id: 'otro', redditQueries: ['tres'] })];
  session.plan(niches);
  const first = await fetchRedditCli(niches[0], { session, now: () => NOW });
  const second = await fetchRedditCli(niches[1], { session, now: () => NOW });

  // The note is about the whole run, not about the niche that happened to go first: it travels apart, without a niche.
  assert.deepEqual(first, { items: [], notes: [], runNotes: [BLOCKED] });
  assert.deepEqual(second, { items: [], notes: [] });
  // One order, never repeated, and no pause for a second one that is not sent.
  assert.deepEqual([cli.queries(), cli.waits, session.orders, session.ended], [['uno'], [], 1, BLOCKED]);
  // The next search starts from the same query: nothing was read.
  assert.equal(store.size, 0);
});

test('OpenCLI: sin sesión, con límite de peticiones, sin navegador o con la página de acceso, la fuente se corta y dice qué pasa', async () => {
  const cases: [Partial<OpenCliRun>, string][] = [
    [refused('AUTH_REQUIRED', 'Not logged in to reddit.com', 77), 'Reddit: inicia sesión en reddit.com en Chrome y vuelve a buscar.'],
    [refused('RATE_LIMITED', 'Reddit rate limited this request.'), 'Reddit pide esperar: se alcanzó su límite de peticiones. Se volverá a intentar en la próxima búsqueda.'],
    [refused('COMMAND_EXEC', 'Reddit search returned HTTP 429.'), 'Reddit pide esperar: se alcanzó su límite de peticiones. Se volverá a intentar en la próxima búsqueda.'],
    [refused('BROWSER_CONNECT', 'Cannot reach the browser bridge', 69), 'Reddit: Chrome está cerrado o la extensión de OpenCLI no responde.'],
    [refused('UNKNOWN', 'Browser Bridge extension not connected'), 'Reddit: Chrome está cerrado o la extensión de OpenCLI no responde.'],
    [refused('LOGIN_WALL', 'Expected JSON, got HTML', 77), 'Reddit respondió con una página de acceso en vez de resultados. Comprueba que tu sesión de reddit.com sigue abierta en Chrome; si lo está, espera unos minutos.'],
    [refused('TIMEOUT', 'reddit search timed out after 60s', 75), 'Reddit: la búsqueda en Chrome tardó demasiado y se cortó. Se volverá a intentar en la próxima búsqueda.'],
    // An error printed with exit code 0 is an error all the same.
    [{ ...refused('AUTH_REQUIRED', 'Not logged in to reddit.com'), code: 0 }, 'Reddit: inicia sesión en reddit.com en Chrome y vuelve a buscar.'],
  ];
  for (const [output, note] of cases) {
    const cli = fakeCli(() => output);
    const session = cli.session();
    const first = await fetchRedditCli(niche({ redditQueries: ['uno', 'dos', 'tres'] }), { session, now: () => NOW });
    const second = await fetchRedditCli(niche({ id: 'otro', redditQueries: ['cuatro'] }), { session, now: () => NOW });
    assert.deepEqual([first, second, cli.queries()], [{ items: [], notes: [], runNotes: [note] }, { items: [], notes: [] }, ['uno']], note);
  }
});

test('OpenCLI: un código desconocido se cuenta de forma genérica con el mensaje recortado, y dos fallos seguidos cortan la fuente', async () => {
  const long = `Reddit search returned a malformed listing: ${'x'.repeat(400)}`;
  // One query fails on its own: the next one is still sent, and what it brings is kept.
  const lone = fakeCli((_args, call) => call === 1 ? refused('COMMAND_EXEC', long) : answered([post()]));
  const mixed = await fetchRedditCli(niche({ redditQueries: ['uno', 'dos'] }), { session: lone.session(), now: () => NOW });
  assert.deepEqual(mixed.items.map(item => item.externalId), ['1abc23']);
  assert.deepEqual(mixed.notes, [`Reddit: la consulta «uno» falló (COMMAND_EXEC: ${long.slice(0, 120)}).`]);
  assert.deepEqual(lone.queries(), ['uno', 'dos']);

  // A code nobody knows, with markup and control characters in it: the note is plain text, cut to size.
  const odd = fakeCli(() => ({ code: 3, stdout: '{"ok":false,"error":{"code":"weird-code!","message":"<script>alert(1)</script>\\u0000\\n   algo"}}' }));
  const session = odd.session();
  const twice = await fetchRedditCli(niche({ redditQueries: ['uno', 'dos', 'tres'] }), { session, now: () => NOW });
  assert.deepEqual(twice.items, []);
  // The failure of one query is a note of its niche; that the source stopped is a note of the run.
  assert.deepEqual([twice.notes, twice.runNotes], [
    ['Reddit: la consulta «uno» falló (UNKNOWN: <script>alert(1)</script> algo).'],
    ['Reddit falló 2 veces seguidas (UNKNOWN: <script>alert(1)</script> algo); no se lanzaron más búsquedas.'],
  ]);
  assert.deepEqual([odd.queries(), SOURCE_LIMITS.redditCliConsecutiveFailures], [['uno', 'dos'], 2]);
  assert.ok([...twice.notes, ...twice.runNotes!].every(note => note.length < 260));

  // A page that does not exist is an answer with nothing in it, not a failure: the count of failures starts again.
  const empty = fakeCli((_args, call) => call === 2 ? refused('EMPTY_RESULT', 'reddit search returned no data', 66) : refused('COMMAND_EXEC', 'boom'));
  const spaced = await fetchRedditCli(niche({ redditQueries: ['uno', 'dos', 'tres', 'cuatro'] }), { session: empty.session(), now: () => NOW });
  assert.deepEqual(empty.queries(), ['uno', 'dos', 'tres', 'cuatro']);
  assert.deepEqual(spaced.runNotes, ['Reddit falló 2 veces seguidas (COMMAND_EXEC: boom); no se lanzaron más búsquedas.']);
});

test('OpenCLI: una salida que no es JSON, una orden que no arranca o una que agota su tiempo dejan su nota y nunca una excepción', async () => {
  const one = async (output: Partial<OpenCliRun> | (() => never)) => {
    const cli = fakeCli(typeof output === 'function' ? output : () => output);
    const result = await fetchRedditCli(niche({ redditQueries: ['uno'] }), { session: cli.session(), now: () => NOW });
    assert.deepEqual([result.items, cli.calls.length], [[], 1]);
    return result.notes;
  };
  assert.deepEqual(await one({ code: 0, stdout: '<html><body>blocked by network security</body></html>' }), ['Reddit: la consulta «uno» falló (respuesta ilegible de OpenCLI).']);
  assert.deepEqual(await one({ code: 1, stdout: '', stderr: 'Error: something broke\n    at main.js:1:1' }), ['Reddit: la consulta «uno» falló (respuesta ilegible de OpenCLI, que terminó con código 1).']);
  // Rows without an exit code 0 are not trusted either.
  assert.deepEqual(await one({ code: 2, stdout: JSON.stringify({ ok: true, data: [post()] }) }), ['Reddit: la consulta «uno» falló (respuesta ilegible de OpenCLI, que terminó con código 2).']);
  assert.deepEqual(await one({ code: null, failure: 'overflow' }), ['Reddit: la consulta «uno» falló (devolvió más datos de los admitidos).']);
  assert.deepEqual(await one({ code: null, failure: 'spawn' }), ['Reddit: la consulta «uno» falló (OpenCLI no se pudo iniciar).']);
  assert.deepEqual(await one(() => { throw new Error('el ejecutor falló con Persona_Real_42'); }), ['Reddit: la consulta «uno» falló (OpenCLI no se pudo iniciar).']);
  const nothing = new RedditCliSession({ path: PROGRAM, exec: (async () => null) as unknown as OpenCliExec, sleep: async () => {} });
  assert.deepEqual((await fetchRedditCli(niche({ redditQueries: ['uno'] }), { session: nothing, now: () => NOW })).notes, ['Reddit: la consulta «uno» falló (OpenCLI no se pudo iniciar).']);

  // Out of time: the order was cut, and a second one would only wait again.
  const slow = fakeCli(() => ({ code: null, timedOut: true, stdout: '{"ok":true,"data":[' }));
  const session = slow.session();
  assert.deepEqual(await fetchRedditCli(niche({ redditQueries: ['uno', 'dos'] }), { session, now: () => NOW }),
    { items: [], notes: [], runNotes: ['Reddit: la búsqueda en Chrome tardó demasiado y se cortó. Se volverá a intentar en la próxima búsqueda.'] });
  assert.deepEqual([slow.queries(), slow.calls[0].options.timeoutMs], [['uno'], SOURCE_LIMITS.redditCliTimeoutMs]);

  // The program vanished between the check and the order, or was never there.
  const gone = fakeCli(() => ({ code: null, failure: 'missing' }));
  assert.deepEqual(await fetchRedditCli(niche({ redditQueries: ['uno', 'dos'] }), { session: gone.session(), now: () => NOW }),
    { items: [], notes: [], runNotes: ['Reddit: no se encontró OpenCLI en este equipo.'] });
  assert.equal(gone.calls.length, 1);
  const never = fakeCli();
  assert.deepEqual(await fetchRedditCli(niche(), { session: never.session({ path: '' }), now: () => NOW }), { items: [], notes: [], runNotes: ['Reddit: no se encontró OpenCLI en este equipo.'] });
  assert.equal(never.calls.length, 0);
});

test('OpenCLI: el prefijo «subreddit:nombre» pasa a --subreddit y el resto es la consulta', async () => {
  assert.deepEqual(redditCliQuery('subreddit:smallbusiness employee schedule spreadsheet'), { words: 'employee schedule spreadsheet', subreddit: 'smallbusiness' });
  assert.deepEqual(redditCliQuery('  Subreddit:SideProject   "is there a tool"  '), { words: '"is there a tool"', subreddit: 'SideProject' });
  // Only the prefix, a name Reddit would not accept or the prefix elsewhere: the whole query travels as words.
  for (const whole of ['subreddit:SomebodyMakeThis', 'subreddit:nombre-raro turnos', 'subreddit:x turnos', 'turnos subreddit:spain', `subreddit:${'a'.repeat(31)} turnos`]) {
    assert.deepEqual(redditCliQuery(whole), { words: whole, subreddit: '' }, whole);
  }
  assert.deepEqual(redditCliArguments({ words: 'employee schedule', subreddit: 'smallbusiness' }, 15),
    ['reddit', 'search', 'employee schedule', '--limit', '15', '--sort', 'new', '--time', 'year', '--subreddit', 'smallbusiness', '-f', 'json']);

  const cli = fakeCli(() => answered([]));
  const result = await fetchRedditCli(niche({ redditQueries: ['subreddit:spain "alguna app para" turnos', 'cuadrante turnos', 'subreddit:SomebodyMakeThis'] }), { session: cli.session(), now: () => NOW });
  assert.deepEqual(result, { items: [], notes: [] });
  assert.deepEqual(cli.calls.map(call => call.args.slice(2)), [
    ['"alguna app para" turnos', '--limit', '15', '--sort', 'new', '--time', 'year', '--subreddit', 'spain', '-f', 'json'],
    ['cuadrante turnos', '--limit', '15', '--sort', 'new', '--time', 'year', '-f', 'json'],
    ['subreddit:SomebodyMakeThis', '--limit', '15', '--sort', 'new', '--time', 'year', '-f', 'json'],
  ]);
  // A subreddit that does not exist answers «no data»: the note points at the name, and the source goes on.
  const none = fakeCli((args, call) => call === 1 ? refused('EMPTY_RESULT', 'reddit search returned no data', 66) : answered([post()]));
  const scoped = await fetchRedditCli(niche({ redditQueries: ['subreddit:noexiste turnos', 'cuadrante'] }), { session: none.session(), now: () => NOW });
  assert.deepEqual([scoped.items.length, scoped.notes], [1, ['Reddit: la consulta «subreddit:noexiste turnos» no devolvió nada; comprueba que el subreddit existe.']]);
});

test('OpenCLI: una consulta nunca puede leerse como una opción ni como otra orden', async () => {
  // Starting with a hyphen it is not sent at all.
  for (const hostile of ['-f yaml', '--subreddit spain', '-', '--', '  --help', '​-x', '--limit=100000 turnos']) assert.equal(redditCliQuery(hostile), null, hostile);
  for (const empty of ['', '   ', null, undefined, 7, {}]) assert.equal(redditCliQuery(empty), null);
  // Behind the prefix the hyphen would become the first character of the argument: the query then travels whole.
  assert.deepEqual(redditCliQuery('subreddit:spain -turnos --help'), { words: 'subreddit:spain -turnos --help', subreddit: '' });
  assert.throws(() => redditCliArguments({ words: '--help', subreddit: '' }, 15), /consulta inválida/);
  assert.throws(() => redditCliArguments({ words: '', subreddit: '' }, 15), /consulta inválida/);
  for (const subreddit of ['spain; rm -rf ~', '--sort', 'a b', 'x', '-f']) assert.throws(() => redditCliArguments({ words: 'turnos', subreddit }, 15), /subreddit inválido/, subreddit);
  // The number of posts is a bounded integer, whatever is asked.
  assert.deepEqual([1e9, -4, 2.5, Number.NaN, '50' as unknown as number].map(limit => redditCliArguments({ words: 'x y', subreddit: '' }, limit)[4]), ['100', '1', '15', '15', '15']);

  const cli = fakeCli(() => answered([]));
  const shellish = 'turnos; rm -rf ~ && $(whoami) `id` | tee > /tmp/x "comillas" \'simples\' --limit 9999 -f yaml';
  const result = await fetchRedditCli(niche({ redditQueries: ['--subreddit spain', shellish, '-f yaml', 'reddit search otra orden'] }), { session: cli.session(), now: () => NOW });
  assert.deepEqual(result.notes, [
    'Reddit: la consulta «--subreddit spain» no se lanzó: no puede empezar por un guion.',
    'Reddit: la consulta «-f yaml» no se lanzó: no puede empezar por un guion.',
  ]);
  // Two orders, each with the same eleven arguments: the two fixed words first, the query whole in the third.
  assert.equal(cli.calls.length, 2);
  for (const call of cli.calls) {
    assert.deepEqual([call.file, call.args.length, call.args.slice(0, 2), call.args.slice(3)], [PROGRAM, 11, ['reddit', 'search'], ['--limit', '15', '--sort', 'new', '--time', 'year', '-f', 'json']]);
  }
  assert.deepEqual(cli.queries(), [shellish, 'reddit search otra orden']);
});

test('OpenCLI: las órdenes van de una en una, con al menos dos segundos entre ellas y un tope por búsqueda', async () => {
  const eight = (prefix: string) => Array.from({ length: 8 }, (_, index) => `${prefix}${index + 1}`);
  // Nobody can ask for a shorter pause or for more orders than the limit.
  assert.deepEqual([SOURCE_LIMITS.redditCliPauseMs, SOURCE_LIMITS.redditCliOrdersPerRun, SOURCE_LIMITS.redditCliPostsPerOrder], [2000, 12, 15]);
  let running = 0;
  const cli = fakeCli(() => { assert.equal(running, 0); return answered([]); });
  const exec: OpenCliExec = async (file, args, options) => { const result = cli.exec(file, args, options); running++; await new Promise(resolve => setImmediate(resolve)); running--; return result; };
  const direct = new RedditCliSession({ path: PROGRAM, exec, sleep: cli.sleep, pauseMs: 5, maxOrders: 99, postsPerOrder: 10_000 });
  const first = await fetchRedditCli(niche({ redditQueries: eight('a') }), { session: direct, now: () => NOW });
  const second = await fetchRedditCli(niche({ id: 'otro', redditQueries: eight('b') }), { session: direct, now: () => NOW });
  const third = await fetchRedditCli(niche({ id: 'tercero', redditQueries: eight('c') }), { session: direct, now: () => NOW });
  assert.deepEqual(cli.queries(), [...eight('a'), 'b1', 'b2', 'b3', 'b4']);
  // A pause before every order but the first, none shorter than two seconds.
  assert.deepEqual(cli.waits, Array(11).fill(2000));
  assert.ok(cli.calls.every(call => call.args[4] === '100'));
  assert.deepEqual([first, second.notes, second.runNotes, third, direct.orders],
    [{ items: [], notes: [] }, [], ['Reddit: se alcanzó el máximo de 12 búsquedas por vez; el resto queda para la siguiente.'], { items: [], notes: [] }, 12]);

  const slower = fakeCli(() => answered([]));
  await fetchRedditCli(niche({ redditQueries: ['uno', 'dos', 'tres'] }), { session: slower.session({ pauseMs: 4500, maxOrders: 2 }), now: () => NOW });
  assert.deepEqual([slower.queries(), slower.waits], [['uno', 'dos'], [4500]]);
});

test('OpenCLI: cuando las consultas no caben en una búsqueda, cada nicho tiene su turno y la siguiente búsqueda sigue donde quedó esta', async () => {
  const niches = [
    niche({ id: 'a', redditQueries: ['a1', 'a2', 'a3', 'a4', 'a5', 'a6'] }), niche({ id: 'b', redditQueries: ['b1', 'b2', 'b3', 'b4', 'b5', 'b6'] }),
    niche({ id: 'c', redditQueries: ['c1', 'c2', 'c3', 'c4'] }), niche({ id: 'sin', redditQueries: [] }),
  ];
  const store = new Map<string, string>();
  const rotation = { get: (key: string) => store.get(key) ?? null, set: (key: string, value: string) => { store.set(key, value); } };
  const search = async () => {
    const cli = fakeCli(() => answered([]));
    const session = cli.session({ rotation });
    session.plan(niches);
    const notes: string[] = [], runNotes: string[] = [];
    for (const one of niches) { const result = await fetchRedditCli(one, { session, now: () => NOW }); notes.push(...result.notes); runNotes.push(...(result.runNotes ?? [])); }
    return { sent: cli.queries(), notes, runNotes, waits: cli.waits.length };
  };
  // Sixteen queries, twelve orders: one query of every niche before the second of any.
  const first = await search();
  assert.deepEqual(first.sent, ['a1', 'a2', 'a3', 'a4', 'b1', 'b2', 'b3', 'b4', 'c1', 'c2', 'c3', 'c4']);
  // It speaks of the queries of every niche: a note of the run, said once.
  assert.deepEqual([first.notes, first.runNotes, first.waits], [[], ['Reddit: esta búsqueda lanza 12 de las 16 consultas de los nichos; las demás entran en las siguientes.'], 11]);
  assert.equal(store.get(REDDIT_CLI_ROTATION_SETTING), '12');
  // The next search starts with the four that were left out, and then goes round again.
  const second = await search();
  assert.deepEqual([...second.sent].sort(), ['a1', 'a2', 'a3', 'a5', 'a6', 'b1', 'b2', 'b3', 'b5', 'b6', 'c1', 'c2'].sort());
  assert.deepEqual(second.sent.filter(query => /[56]$/.test(query)), ['a5', 'a6', 'b5', 'b6']);
  assert.equal(store.get(REDDIT_CLI_ROTATION_SETTING), '8');

  // Everything fits: every query goes, nothing is said and nothing is remembered.
  const small = new Map<string, string>();
  const cli = fakeCli(() => answered([]));
  const session = cli.session({ rotation: { get: (key: string) => small.get(key) ?? null, set: (key: string, value: string) => { small.set(key, value); } } });
  session.plan(niches.slice(2));
  assert.deepEqual(await fetchRedditCli(niches[2], { session, now: () => NOW }), { items: [], notes: [] });
  assert.deepEqual([cli.queries(), small.size], [['c1', 'c2', 'c3', 'c4'], 0]);
  // A damaged setting, or a store that fails, starts from the first query.
  for (const broken of [{ get: () => 'no es un número', set: () => {} }, { get: () => { throw new Error('ilegible'); }, set: () => { throw new Error('no se guarda'); } }]) {
    const again = fakeCli(() => answered([]));
    const fresh = again.session({ rotation: broken });
    fresh.plan(niches);
    for (const one of niches) await fetchRedditCli(one, { session: fresh, now: () => NOW });
    assert.deepEqual(again.queries().slice(0, 5), ['a1', 'a2', 'a3', 'a4', 'b1']);
  }
});

test('OpenCLI: al cerrar Assay la orden en curso es la última', async () => {
  const controller = new AbortController();
  const cli = fakeCli(() => { controller.abort(); return answered([post()]); });
  const session = cli.session({ signal: controller.signal });
  const result = await fetchRedditCli(niche({ redditQueries: ['uno', 'dos'] }), { session, now: () => NOW });
  assert.deepEqual([result, cli.queries()], [{ items: [], notes: [], runNotes: ['Reddit: la búsqueda se interrumpió al cerrar Assay.'] }, ['uno']]);
  assert.equal((cli.calls[0].options as { signal?: AbortSignal }).signal, controller.signal);
});

test('OpenCLI: el programa se busca junto a node, ASSAY_OPENCLI_PATH lo sustituye y solo cuenta un archivo que existe', t => {
  assert.equal(openCliPath({}), join(dirname(process.execPath), 'opencli'));
  assert.equal(openCliPath({ ASSAY_OPENCLI_PATH: '   ' }), join(dirname(process.execPath), 'opencli'));
  assert.equal(openCliPath({ ASSAY_OPENCLI_PATH: ' /opt/otro sitio/opencli ' }), '/opt/otro sitio/opencli');
  const directory = mkdtempSync(join(tmpdir(), 'assay-opencli-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const program = join(directory, 'opencli');
  writeFileSync(program, '#!/usr/bin/env node\n');
  assert.equal(openCliInstalled(program), true);
  for (const absent of [join(directory, 'no-existe'), directory, 'opencli', './opencli', '', null, undefined, 7]) assert.equal(openCliInstalled(absent), false, String(absent));
});

// ---- The real executor, against a script of the test's own ---------------------

const FAKE_PROGRAM = `#!/usr/bin/env node
const { spawn } = require('node:child_process');
const mode = process.argv[2];
if (mode === 'fail') { console.log(JSON.stringify({ ok: false, error: { code: 'SECURITY_BLOCK', message: 'blocked', exitCode: 1 } })); process.exit(1); }
else if (mode === 'slow') { setInterval(() => {}, 1000); }
else if (mode === 'flood') { process.stdout.write('x'.repeat(200000)); }
else {
  let helper = null;
  // A helper left behind with the output of the program still open, as a careless daemon would.
  if (mode === 'helper') { const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 20000)'], { detached: true, stdio: 'inherit' }); child.unref(); helper = child.pid; }
  console.error('Extension update available');
  console.log(JSON.stringify({ ok: true, data: [{ argv: process.argv.slice(2), cwd: process.cwd(), names: Object.keys(process.env).sort(), path: process.env.PATH, stdin: process.stdin.isTTY === true, helper }] }));
}
`;
const DRIVER = `
const [moduleUrl, program, missing] = process.argv.slice(1);
const { runOpenCli } = await import(moduleUrl);
const limits = { timeoutMs: 15000, maxBytes: 100000 };
// On Windows, invoke the script through Node instead of relying on a POSIX shebang.
const launch = (args, opts) => process.platform === 'win32'
  ? runOpenCli(process.execPath, [program, ...args], opts) : runOpenCli(program, args, opts);
const out = {};
out.plain = await launch(['reddit', 'search', 'a b; echo $(whoami) \`id\` "q"', '--limit', '5'], limits);
out.fail = await launch(['fail'], limits);
out.slow = await launch(['slow'], { timeoutMs: 400, maxBytes: 100000 });
out.flood = await launch(['flood'], { timeoutMs: 15000, maxBytes: 5000 });
out.missing = await runOpenCli(missing, ['reddit'], limits);
const started = Date.now();
out.helper = await launch(['helper'], limits);
out.helperMs = Date.now() - started;
const controller = new AbortController();
setTimeout(() => controller.abort(), 200);
out.aborted = await launch(['slow'], { ...limits, signal: controller.signal });
console.log(JSON.stringify(out));
`;

test('OpenCLI: el ejecutor real lanza un solo proceso sin shell, en una carpeta neutra, sin la clave de Claude, con tiempo y salida acotados', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'assay-opencli-'));
  let helper: number | null = null;
  t.after(() => { if (helper) { try { process.kill(helper, 'SIGKILL'); } catch { /* Already gone. */ } } rmSync(directory, { recursive: true, force: true }); });
  mkdirSync(join(directory, 'bin'));
  const program = join(directory, 'bin', 'opencli');
  writeFileSync(program, FAKE_PROGRAM);
  chmodSync(program, 0o755);

  // Under the test runner the real executor starts nothing at all: no test can reach the owner's Chrome by accident.
  assert.ok(process.env.NODE_TEST_CONTEXT, 'esta prueba debe correr bajo node --test');
  assert.deepEqual(await runOpenCli(program, ['reddit', 'search', 'x'], { timeoutMs: 5000, maxBytes: 1000 }), { code: null, stdout: '', stderr: '', timedOut: false, failure: 'spawn' });

  // Outside it, in a process of its own with the short PATH launchd gives a service and a key that must not travel.
  const environment: Record<string, string> = { HOME: directory, TMPDIR: realpathSync(tmpdir()), PATH: '/usr/bin:/bin:/usr/sbin:/sbin', ANTHROPIC_API_KEY: 'sk-ant-clave-de-prueba', REDDIT_CLIENT_SECRET: 'secreto-de-prueba', OPENCLI_DAEMON_PORT: '19825' };
  if (process.platform === 'win32') Object.assign(environment,{ TEMP: realpathSync(tmpdir()), SystemRoot: process.env.SystemRoot });
  const printed = await new Promise<string>((resolve, reject) => execFile(process.execPath,
    ['--disable-warning=ExperimentalWarning', '--input-type=module', '-e', DRIVER, new URL('../src/signals/opencli.ts', import.meta.url).href, program, join(directory, 'bin', 'no-existe')],
    { env: environment, timeout: 50_000, maxBuffer: 2_000_000 }, (error, stdout, stderr) => error ? reject(new Error(`${error.message}\n${stderr}`)) : resolve(stdout)));
  const out = JSON.parse(printed);
  // Known before anything can fail, so the helper never outlives the test.
  helper = (parseOpenCliAnswer(out.helper?.stdout) as { data?: any[] } | null)?.data?.[0]?.helper ?? null;

  assert.deepEqual([out.plain.code, out.plain.timedOut, out.plain.failure, out.plain.stderr.trim()], [0, false, null, 'Extension update available']);
  const [seen] = parseOpenCliAnswer(out.plain.stdout, out.plain.stderr)!.ok ? (parseOpenCliAnswer(out.plain.stdout) as { data: any[] }).data : [];
  // No shell ever read the arguments: they arrive exactly as given.
  assert.deepEqual(seen.argv, ['reddit', 'search', 'a b; echo $(whoami) `id` "q"', '--limit', '5']);
  assert.equal(seen.cwd, realpathSync(tmpdir()));
  // The folder of node goes first in PATH, so the script finds its interpreter under launchd.
  assert.equal(seen.path, dirname(process.execPath) + (process.platform === 'win32' ? ';' : ':') + environment.PATH);
  assert.deepEqual(seen.names.filter((name: string) => !name.startsWith('__') && !(process.platform === 'win32' && /^(SystemRoot|TEMP|SystemDrive|WINDIR|HOMEDRIVE|HOMEPATH|LOGONSERVER|USERDOMAIN|USERNAME|USERPROFILE)$/i.test(name))), ['HOME', 'OPENCLI_DAEMON_PORT', 'PATH', 'TMPDIR']);
  assert.equal(seen.stdin, false);

  assert.deepEqual([out.fail.code, out.fail.failure, parseOpenCliAnswer(out.fail.stdout)], [1, null, { ok: false, code: 'SECURITY_BLOCK', message: 'blocked' }]);
  assert.deepEqual([out.slow.timedOut, out.slow.failure, out.slow.code], [true, null, null]);
  assert.deepEqual([out.flood.failure, out.flood.timedOut], ['overflow', false]);
  assert.deepEqual([out.missing.failure, out.missing.code, out.missing.timedOut], ['missing', null, false]);
  assert.deepEqual([out.aborted.failure, out.aborted.timedOut], ['spawn', false]);
  // The helper keeps the output open for twenty seconds; the answer is back long before, complete.
  assert.deepEqual([out.helper.code, out.helper.failure, typeof helper], [0, null, 'number']);
  assert.ok(out.helperMs < 10_000, `tardó ${out.helperMs} ms`);
});
