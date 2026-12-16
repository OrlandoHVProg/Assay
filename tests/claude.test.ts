import assert from 'node:assert/strict';
import test from 'node:test';
import { ClaudeClient, ClaudeError, calculateUsageCost, estimateMaxCost, getTokenRates, MAX_PAUSE_CONTINUATIONS, MODEL_PRICING } from '../src/claude.ts';
import type { CompleteInput, Ledger } from '../src/claude.ts';

type Reservation = Parameters<Ledger['reserve']>[0];
type Settlement = Parameters<Ledger['settle']>[1];

class FakeLedger implements Ledger {
  requests: Reservation[] = [];
  settlements: Array<{ id: string } & Settlement> = [];
  receipts = new Map<string, Record<string, unknown>>();
  released: string[] = [];
  events: string[] = [];
  states = new Map<string, 'reserved' | 'settled' | 'released'>();
  rejectReserve = false;
  rejectReceipt = false;

  reserve(input: Reservation) {
    if (this.rejectReserve) throw new Error('Configura un ciclo antes de gastar.');
    assert.ok(!this.states.has(input.id));
    this.requests.push(input);
    this.states.set(input.id, 'reserved');
    this.events.push('reserve');
  }
  settle(id: string, input: Settlement) {
    assert.equal(this.states.get(id), 'reserved');
    this.settlements.push({ id, ...input });
    this.states.set(id, 'settled');
    this.events.push('settle');
  }
  release(id: string) {
    assert.equal(this.states.get(id), 'reserved');
    this.released.push(id);
    this.states.set(id, 'released');
    this.events.push('release');
  }
  recordProviderReceipt(id: string, receipt: Record<string, unknown>) {
    assert.equal(this.states.get(id), 'reserved');
    if (this.rejectReceipt) throw new Error('secreto');
    this.receipts.set(id, receipt);
    this.events.push('receipt');
  }
}

const prompt: CompleteInput = {
  category: 'life', system: 'Una persona solo conoce lo que ha vivido.',
  messages: [{ role: 'user', content: 'Describe tu siguiente acción.' }], maxTokens: 100, purpose: 'turno de prueba',
};
const stringSchema = { type: 'string' };
const decisionSchema = {
  type: 'object', properties: { kind: { type: 'string', enum: ['travel', 'wait'] }, minutes: { type: 'integer' },
    destination: stringSchema, content: stringSchema },
  required: ['kind', 'minutes'], additionalProperties: false,
};

const validUsage = { input_tokens: 90, output_tokens: 30 };
function completion(overrides: Record<string, unknown> = {}) {
  return { content: [{ type: 'text', text: 'Voy al trabajo.' }], stop_reason: 'end_turn', usage: validUsage, ...overrides };
}
function json(data: unknown, status = 200, requestId?: string) {
  const headers = new Headers({ 'content-type': 'application/json' });
  if (requestId) headers.set('request-id', requestId);
  return new Response(JSON.stringify(data), { status, headers });
}
function harness(options: {
  getApiKey?: () => string | null;
  count?: unknown;
  response?: unknown;
  rawResponse?: Response;
  status?: number;
  requestId?: string;
  paidError?: Error;
  countError?: Error;
  countStatus?: number;
  countReply?: (attempt: number) => Response;
  beforePaid?: (body: Record<string, unknown>) => void;
  timeoutMs?: number;
  shutdownSignal?: AbortSignal;
} = {}) {
  const ledger = new FakeLedger();
  const calls: Array<{ url: string; body: Record<string, unknown>; init: RequestInit }> = [];
  const fetchImpl: typeof fetch = async (url, init = {}) => {
    const body = JSON.parse(init.body as string);
    calls.push({ url: String(url), body, init });
    if (String(url).endsWith('/count_tokens')) {
      ledger.events.push('count');
      if (options.countError) throw options.countError;
      if (options.countReply) return options.countReply(calls.length);
      return json(options.count ?? { input_tokens: 100 }, options.countStatus ?? 200);
    }
    ledger.events.push('paid');
    assert.equal(ledger.states.get('request-test'), 'reserved', 'must reserve before sending a paid request');
    options.beforePaid?.(body);
    if (options.paidError) throw options.paidError;
    return options.rawResponse ?? json(options.response ?? completion(), options.status ?? 200, options.requestId);
  };
  const client = new ClaudeClient({
    getApiKey: options.getApiKey ?? (() => 'fake-test-key'), ledger, fetchImpl, idFactory: () => 'request-test',
    shutdownSignal: options.shutdownSignal,
    ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
  });
  return { client, ledger, calls };
}

test('conteo completo gratuito, reserva antes de la petición y liquidación única por uso real', async () => {
  const { client, ledger, calls } = harness();
  const result = await client.complete(prompt);
  assert.deepEqual(ledger.events, ['count', 'reserve', 'paid', 'settle']);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, 'https://api.anthropic.com/v1/messages/count_tokens');
  assert.deepEqual(calls[0].body, {
    model: 'claude-haiku-5-5', system: prompt.system, messages: prompt.messages,
    output_config: { effort: 'low' },
  });
  assert.deepEqual(calls[1].body, { ...calls[0].body, max_tokens: 100, stream: false });
  assert.equal(calls[1].init.redirect, 'error');
  assert.ok(calls[1].init.signal instanceof AbortSignal);
  assert.equal(result.text, 'Voy al trabajo.');
  assert.deepEqual(result.usage, validUsage);
  assert.equal(result.costUsd, (90 * 0.1 + 30 * 0.5) / 1_000_000);
  assert.equal(ledger.settlements.length, 1);
  assert.equal(ledger.requests[0].category, 'life');
  assert.equal(ledger.requests[0].purpose, prompt.purpose);
  assert.ok(ledger.requests[0].maxUsd >= result.costUsd);
  assert.deepEqual(ledger.released, []);
});

test('vida e investigación usan esfuerzo bajo en modelos 5.5; el conteo conserva configuración y compatibilidad 4.x', async () => {
  for (const category of ['life', 'research', 'margin'] as const) {
    for (const model of ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-haiku-4-5', 'claude-haiku-4-5-20251001', 'claude-sonnet-4-6']) {
      const { client, calls } = harness();
      await client.complete({ ...prompt, category, model });
      const expected = category !== 'margin' && (model === 'claude-haiku-5-5' || model === 'claude-sonnet-5-5')
        ? { effort: 'low' } : undefined;
      assert.deepEqual(calls[0].body.output_config, expected, `${category}: ${model}`);
      assert.deepEqual(calls[1].body.output_config, expected, `${category}: ${model}`);
      assert.deepEqual(calls[1].body, { ...calls[0].body, max_tokens: prompt.maxTokens, stream: false });
    }
  }
});

test('sin clave no hay conteo, reserva ni llamada pagada', async () => {
  const { client, ledger, calls } = harness({ getApiKey: () => null });
  await assert.rejects(client.complete(prompt), { code: 'missing_api_key' });
  assert.equal(calls.length, 0);
  assert.equal(ledger.requests.length, 0);
});

test('la respuesta directa usa la opción compatible en el conteo y la llamada de vida', async () => {
  for (const [model, type] of [['claude-haiku-5-5', 'disabled'], ['claude-sonnet-5-5', 'between_tools']]) {
    const { client, calls } = harness();
    await client.complete({ ...prompt, model, directAnswer: true });
    assert.deepEqual(calls[0].body.thinking, { type });
    assert.deepEqual(calls[1].body.thinking, { type });
  }
  const { client, calls } = harness();
  await client.complete({ ...prompt, category: 'research', directAnswer: true });
  assert.equal(calls[1].body.thinking, undefined);
});

test('el formato estructurado se cuenta y se envía con la configuración compatible de cada modelo', async () => {
  for (const [model, thinking, effort] of [
    ['claude-haiku-5-5', 'disabled', 'low'],
    ['claude-sonnet-5-5', 'between_tools', 'low'],
    ['claude-haiku-4-5', undefined, undefined],
    ['claude-haiku-4-5-20251001', undefined, undefined],
    ['claude-sonnet-4-6', undefined, undefined],
  ] as const) {
    const { client, calls, ledger } = harness();
    await client.complete({ ...prompt, model, directAnswer: true, outputSchema: decisionSchema });
    assert.deepEqual(calls[0].body.output_config, {
      ...(effort ? { effort } : {}), format: { type: 'json_schema', schema: decisionSchema },
    });
    assert.deepEqual(calls[0].body.thinking, thinking ? { type: thinking } : undefined);
    assert.deepEqual(calls[1].body, { ...calls[0].body, max_tokens: prompt.maxTokens, stream: false });
    assert.equal(calls[0].body.tools, undefined);
    assert.equal(ledger.requests[0].maxUsd, estimateMaxCost({ model, inputTokens: 100, maxTokens: prompt.maxTokens }));
    assert.deepEqual(ledger.events, ['count', 'reserve', 'paid', 'settle']);
  }
});

test('un esquema no serializable o incompatible se rechaza antes de cualquier transporte', async () => {
  const { client, calls, ledger } = harness();
  const cyclic: Record<string, unknown> = { type: 'object' };
  cyclic.properties = cyclic;
  for (const outputSchema of [null, [], {}, cyclic, { default: NaN }, { default: new Date() }, { default: undefined }, { default: () => 1 }]) {
    await assert.rejects(client.complete({ ...prompt, outputSchema: outputSchema as Record<string, unknown> }),
      { code: 'invalid_output_schema' });
  }
  await assert.rejects(client.complete({ ...prompt, outputSchema: decisionSchema, webSearch: true }), { code: 'unsupported_output_schema' });
  await assert.rejects(client.complete({ ...prompt, outputSchema: decisionSchema,
    messages: [...prompt.messages, { role: 'assistant', content: '{' }],
  }), { code: 'unsupported_output_schema' });
  assert.equal(calls.length, 0);
  assert.equal(ledger.requests.length, 0);
});

test('un rechazo del esquema en el conteo gratuito no envía una petición pagada', async () => {
  const { client, calls, ledger } = harness({ countStatus: 400 });
  await assert.rejects(client.complete({ ...prompt, outputSchema: decisionSchema }), {
    code: 'preflight_failed', status: 400, message: /rechazó los datos para contar los tokens/,
  });
  assert.equal(calls.length, 1);
  assert.equal(ledger.requests.length, 0);
});

test('la guarda de ciclo/presupuesto impide enviar la petición pagada', async () => {
  const { client, ledger, calls } = harness();
  ledger.rejectReserve = true;
  await assert.rejects(client.complete(prompt), /ciclo/);
  assert.equal(calls.length, 1);
  assert.deepEqual(ledger.events, ['count']);
});

test('errores de conteo bloquean toda inferencia y no reservan dinero', async () => {
  for (const [options, attempts, diagnosis] of [
    [{ countError: new Error('sensitive provider detail fake-test-key') }, 2, /conectar con Anthropic/],
    [{ countReply: () => new Response('fake-test-key', { status: 503, headers: { 'retry-after': '0' } }) }, 2, /HTTP 503/],
    [{ count: {} }, 1, /conteo de tokens ilegible/],
    [{ count: { input_tokens: -1 } }, 1, /conteo de tokens ilegible/],
  ] as const) {
    const { client, ledger, calls } = harness(options);
    await assert.rejects(client.complete(prompt), (error: ClaudeError) => {
      assert.equal(error.code, 'preflight_failed');
      assert.match(error.message, diagnosis);
      assert.doesNotMatch(error.message, /fake-test-key|sensitive/);
      return true;
    });
    assert.equal(calls.length, attempts);
    assert.equal(ledger.requests.length, 0);
  }
});

test('una sobrecarga transitoria solo repite el conteo antes de reservar y pagar una vez', async () => {
  const { client, ledger, calls } = harness({ countReply: attempt => attempt === 1
    ? new Response(null, { status: 529, headers: { 'retry-after': '0' } })
    : json({ input_tokens: 100 }) });
  await client.complete({ ...prompt, outputSchema: decisionSchema });
  assert.deepEqual(ledger.events, ['count', 'count', 'reserve', 'paid', 'settle']);
  assert.deepEqual(calls[0].body, calls[1].body);
  assert.deepEqual(calls[2].body, { ...calls[1].body, max_tokens: 100, stream: false });
  assert.equal(ledger.requests.length, 1);
  assert.equal(ledger.settlements.length, 1);
});

test('un límite duradero, una espera larga o una orden de no reintentar detienen el conteo sin reserva', async () => {
  for (const [status, headers, message] of [
    [401, {}, /rechazó la clave de API/],
    [429, {}, /limitó el conteo/],
    [429, { 'retry-after': '60' }, /limitó el conteo/],
    [503, { 'x-should-retry': 'false' }, /HTTP 503/],
  ] as const) {
    const { client, ledger } = harness({ countReply: () => new Response(null, { status, headers: { ...headers } }) });
    await assert.rejects(client.complete(prompt), { code: 'preflight_failed', status, message });
    assert.deepEqual(ledger.events, ['count']);
    assert.equal(ledger.requests.length, 0);
  }
});

test('el cierre corta la espera de un reintento y descarta un conteo recibido durante el cierre', async () => {
  for (const response of [new Response(null, { status: 529 }), json({ input_tokens: 100 })]) {
    const closing = new AbortController();
    const { client, ledger } = harness({ shutdownSignal: closing.signal, countReply: () => {
      closing.abort();
      return response;
    } });
    await assert.rejects(client.complete(prompt), { code: 'preflight_failed', message: /Assay se está cerrando/ });
    assert.deepEqual(ledger.events, ['count']);
    assert.equal(ledger.requests.length, 0);
  }
});

test('respuestas de rechazo inequívoco liberan la reserva sin reintentar', async () => {
  for (const status of [400, 401, 402, 403, 404, 413, 429]) {
    const { client, ledger, calls } = harness({ status, response: { error: { message: 'fake-test-key' } } });
    await assert.rejects(client.complete(prompt), (error: ClaudeError) => {
      assert.equal(error.code, 'request_rejected');
      assert.equal(error.status, status);
      assert.doesNotMatch(error.message, /fake-test-key/);
      return true;
    });
    assert.deepEqual(ledger.released, ['request-test']);
    assert.equal(ledger.settlements.length, 0);
    assert.equal(ledger.receipts.size, 0);
    assert.equal(calls.length, 2);
  }
});

test('red, timeout y errores de servidor conservan exposición pendiente sin reintento', async () => {
  for (const options of [
    { paidError: new Error('header fake-test-key') },
    { paidError: new DOMException('provider secret', 'TimeoutError') },
    { status: 500 }, { status: 504 }, { status: 529 },
  ]) {
    const { client, ledger, calls } = harness(options);
    await assert.rejects(client.complete(prompt), (error: ClaudeError) => {
      assert.equal(error.code, 'uncertain_charge');
      assert.equal(error.reservationId, 'request-test');
      assert.doesNotMatch(error.message, /fake-test-key|provider secret/);
      return true;
    });
    assert.equal(ledger.states.get('request-test'), 'reserved');
    assert.equal(ledger.settlements.length, 0);
    assert.deepEqual(ledger.released, []);
    assert.deepEqual(ledger.receipts.get('request-test'), {
      model: 'claude-haiku-5-5', cause: options.status ? 'http_error' : 'connection_error',
      ...(options.status ? { httpStatus: options.status } : {}),
    });
    assert.deepEqual(ledger.events, ['count', 'reserve', 'paid', 'receipt']);
    assert.equal(calls.length, 2);
  }
});

test('uso obligatorio ausente, nulo, negativo o incompleto conserva la reserva', async () => {
  for (const usage of [undefined, {}, { input_tokens: 5 }, { input_tokens: 0, output_tokens: -2 },
    { input_tokens: 1, output_tokens: NaN }, { input_tokens: null, output_tokens: 1 }]) {
    const { client, ledger } = harness({ response: completion({ usage }) });
    await assert.rejects(client.complete(prompt), { code: 'uncertain_charge' });
    assert.equal(ledger.states.get('request-test'), 'reserved');
    assert.equal(ledger.settlements.length, 0);
    assert.deepEqual(ledger.released, []);
    assert.equal(ledger.receipts.get('request-test')?.cause, usage ? 'invalid_usage' : 'missing_usage');
  }
});

test('thinking e iterations no se suman otra vez al uso agregado', async () => {
  const usage = { input_tokens: 90, output_tokens: 30, output_tokens_details: { thinking_tokens: 20 },
    iterations: [{ type: 'message', input_tokens: 90, output_tokens: 30 }] };
  const { client, ledger } = harness({ response: completion({ usage }) });
  const result = await client.complete(prompt);
  assert.equal(result.costUsd, (90 * 0.1 + 30 * 0.5) / 1_000_000);
  assert.equal(ledger.settlements.length, 1);
});

test('Haiku cambia tarifa solo al superar 100000 tokens contando todas las categorías de entrada', () => {
  assert.equal(getTokenRates('claude-haiku-5-5', 100_000).inputPerMillion, 0.1);
  assert.equal(getTokenRates('claude-haiku-5-5', 100_001).inputPerMillion, 0.5);
  assert.equal(calculateUsageCost('claude-haiku-5-5', { input_tokens: 100_000, output_tokens: 1000 }), 0.0105);
  assert.equal(calculateUsageCost('claude-haiku-5-5', { input_tokens: 100_001, output_tokens: 1000 }), 0.0525005);
  const usage = { input_tokens: 1, cache_read_input_tokens: 100_000, output_tokens: 1000 };
  assert.equal(calculateUsageCost('claude-haiku-5-5', usage), (0.5 + 5000 + 2500) / 1_000_000);
  assert.ok(estimateMaxCost({ model: 'claude-haiku-5-5', inputTokens: 99_000, maxTokens: 1000 }) > 0.05);
});

test('cache de 5min, 1h y lectura usa sus tarifas reales sin duplicar tokens escritos', () => {
  const usage = { input_tokens: 100, output_tokens: 50,
    cache_read_input_tokens: 1000, cache_creation_input_tokens: 300,
    cache_creation: { ephemeral_5m_input_tokens: 200, ephemeral_1h_input_tokens: 100 } };
  assert.equal(calculateUsageCost('claude-sonnet-5-5', usage), (200 + 500 + 100 + 500 + 400) / 1_000_000);
  assert.throws(() => calculateUsageCost('claude-sonnet-5-5', { ...usage, cache_creation_input_tokens: 500 }), { code: 'invalid_usage' });
});

test('búsqueda de research acota una consulta, reserva contexto y cobra tarifa y fuentes reales', async () => {
  const usage = { input_tokens: 5000, output_tokens: 100, server_tool_use: { web_search_requests: 1 } };
  const response = completion({ usage, content: [
    { type: 'thinking', thinking: 'No es texto público.' },
    { type: 'server_tool_use', id: 'search1', name: 'web_search', input: { query: 'producto' } },
    { type: 'web_search_tool_result', tool_use_id: 'search1', content: [
      { type: 'web_search_result', title: 'Producto oficial', url: 'https://example.com/product', encrypted_content: 'opaque' },
      { type: 'web_search_result', title: 'Invalid', url: 'javascript:alert(1)' },
    ] },
    { type: 'text', text: 'Función documentada.', citations: [
      { type: 'web_search_result_location', title: 'Producto oficial', url: 'https://example.com/product' },
      { type: 'web_search_result_location', title: 'Ayuda', url: 'https://example.com/help' },
    ] },
  ] });
  const { client, ledger, calls } = harness({ response });
  const result = await client.complete({ ...prompt, category: 'research', webSearch: true, maxTokens: 200 });
  assert.deepEqual(calls[0].body.tools, [{ type: 'web_search_20250305', name: 'web_search', max_uses: 1, blocked_domains: ['trustmrr.com','trustmmr.com'] }]);
  assert.deepEqual(calls[0].body.tools, calls[1].body.tools);
  assert.equal(calls[1].body.model, 'claude-sonnet-5-5');
  assert.ok(ledger.requests[0].maxUsd >= 2.012);
  assert.ok(Math.abs(result.costUsd - 0.021) < 1e-12);
  assert.equal(result.text, 'Función documentada.');
  assert.deepEqual(result.sources, [
    { title: 'Producto oficial', url: 'https://example.com/product' },
    { title: 'Ayuda', url: 'https://example.com/help' },
  ]);
  assert.equal(ledger.settlements.length, 1);
});

test('Sonnet liquida solo tokens si los campos anulables son nulos y la respuesta acredita que no hubo búsqueda', async () => {
  for (const server_tool_use of [undefined, null, { web_fetch_requests: 0 }, { web_search_requests: 0 }]) {
    const usage = { ...validUsage, cache_creation: null, cache_creation_input_tokens: null,
      cache_read_input_tokens: null, inference_geo: null, output_tokens_details: null,
      server_tool_use, service_tier: null, speed: null, iterations: null };
    const { client, ledger, calls } = harness({ requestId: 'req_0123abc', response: completion({ usage, content: [
      { type: 'thinking', thinking: 'Pensamiento privado', signature: 'Firma privada' },
      { type: 'redacted_thinking', data: 'Datos privados' },
      { type: 'text', text: 'Respuesta directa.', citations: null },
    ] }) });
    const result = await client.complete({ ...prompt, category: 'research', webSearch: true });
    assert.equal(result.costUsd, (90 * 2 + 30 * 10) / 1_000_000);
    assert.equal(result.text, 'Respuesta directa.');
    assert.equal(ledger.settlements[0].usage.request_id, 'req_0123abc');
    assert.doesNotMatch(JSON.stringify(ledger.settlements), /privad|Respuesta directa/);
    assert.equal(ledger.receipts.size, 0);
    assert.equal(ledger.states.get('request-test'), 'settled');
    assert.equal(calls.length, 2);
  }
});

test('la ausencia del contador de búsqueda mantiene la reserva si el contenido o la parada son ambiguos', async () => {
  for (const overrides of [
    { content: [{ type: 'server_tool_use', name: 'web_search' }] },
    { content: [{ type: 'web_search_tool_result', content: [] }] },
    { content: [{ type: 'text', text: 'Resultado.', citations: [{ type: 'web_search_result_location' }] }] },
    { content: [{ type: 'text' }] }, { content: [] }, { content: null },
    { content: [{ type: 'unexpected_block' }] }, { stop_reason: 'pause_turn' }, { stop_reason: 'tool_use' },
    { usage: { ...validUsage, iterations: [{ input_tokens: 60, output_tokens: 10 }, { input_tokens: 30, output_tokens: 20 }] } },
  ]) {
    const { client, ledger, calls } = harness({ response: completion(overrides), requestId: 'req_abc123' });
    await assert.rejects(client.complete({ ...prompt, category: 'research', webSearch: true }), { code: 'uncertain_charge' });
    assert.equal(ledger.states.get('request-test'), 'reserved');
    assert.equal(ledger.receipts.get('request-test')?.cause, 'missing_web_search_usage');
    assert.equal(ledger.receipts.get('request-test')?.requestId, 'req_abc123');
    assert.equal(ledger.settlements.length, 0);
    assert.equal(calls.length, 2);
  }
});

test('un contador web nulo o una modalidad de pago incompatible conservan la reserva', async () => {
  for (const [usage, cause] of [
    [{ ...validUsage, server_tool_use: { web_search_requests: null } }, 'invalid_usage'],
    [{ ...validUsage, speed: 'fast' }, 'unpriced_usage'],
    [{ ...validUsage, service_tier: 'priority' }, 'unpriced_usage'],
  ] as const) {
    const { client, ledger } = harness({ response: completion({ usage }) });
    await assert.rejects(client.complete({ ...prompt, category: 'research', webSearch: true }), { code: 'uncertain_charge' });
    assert.equal(ledger.states.get('request-test'), 'reserved');
    assert.equal(ledger.receipts.get('request-test')?.cause, cause);
  }
});

test('el recibo incierto guarda solo metadatos validados de la respuesta y su identificador', async () => {
  const { client, ledger } = harness({ requestId: 'req_123abc', response: completion({
    request_id: 'req_body', stop_reason: 'end_turn', content: [
      { type: 'thinking', thinking: 'secreto', signature: 'secreto' },
      { type: 'server_tool_use', name: 'web_search', input: { query: 'secreto' } },
      { type: 'secreto', text: 'secreto' },
    ],
    usage: { input_tokens: 150, output_tokens: 40, speed: 'secreto', prompt: 'secreto',
      cache_creation: { ephemeral_1h_input_tokens: 2, unknown: 'secreto' },
      server_tool_use: { web_fetch_requests: 0, secreto: 2 } },
  }) });
  await assert.rejects(client.complete({ ...prompt, category: 'research', webSearch: true }), { code: 'uncertain_charge' });
  assert.deepEqual(ledger.receipts.get('request-test'), {
    model: 'claude-sonnet-5-5', httpStatus: 200, requestId: 'req_123abc', cause: 'missing_web_search_usage',
    stopReason: 'end_turn', contentTypes: ['thinking', 'server_tool_use', 'other'],
    usage: { input_tokens: 150, output_tokens: 40, cache_creation: { ephemeral_1h_input_tokens: 2 },
      server_tool_use: { web_fetch_requests: 0 } },
  });
});

test('un cuerpo ilegible conserva el ID de cabecera y un error HTTP puede aportar su ID en JSON', async () => {
  for (const [options, cause, requestId, httpStatus] of [
    [{ rawResponse: new Response('secreto', { headers: { 'request-id': 'req_header' } }) }, 'unreadable_response', 'req_header', 200],
    [{ status: 529, response: { request_id: 'req_body', error: { message: 'secreto' } } }, 'http_error', 'req_body', 529],
    [{ status: 500, requestId: 'secreto' }, 'http_error', undefined, 500],
  ] as const) {
    const { client, ledger } = harness(options);
    await assert.rejects(client.complete(prompt), { code: 'uncertain_charge' });
    assert.deepEqual(ledger.receipts.get('request-test'), {
      model: 'claude-haiku-5-5', cause, httpStatus, ...(requestId ? { requestId } : {}),
    });
  }
});

test('si falla la escritura del recibo el cargo sigue incierto y reservado', async () => {
  const { client, ledger, calls } = harness({ status: 529, requestId: 'req_header' });
  ledger.rejectReceipt = true;
  await assert.rejects(client.complete(prompt), (error: ClaudeError) => {
    assert.equal(error.code, 'uncertain_charge');
    assert.doesNotMatch(error.message, /secreto/);
    return true;
  });
  assert.equal(ledger.states.get('request-test'), 'reserved');
  assert.equal(calls.length, 2);
});

test('investigación de 8192 tokens reserva salida completa y búsqueda antes de inferir; liquida solo uso real', async () => {
  const usage = { input_tokens: 5000, output_tokens: 8192, server_tool_use: { web_search_requests: 1 } };
  const { client, ledger, calls } = harness({ count: { input_tokens: 1000 }, response: completion({ usage }) });
  const result = await client.complete({ ...prompt, category: 'research', maxTokens: 8192, webSearch: true });
  assert.deepEqual(ledger.events, ['count', 'reserve', 'paid', 'settle']);
  assert.deepEqual(calls[0].body.output_config, { effort: 'low' });
  assert.deepEqual(calls[1].body.output_config, calls[0].body.output_config);
  assert.deepEqual(calls[1].body.tools, [{ type: 'web_search_20250305', name: 'web_search', max_uses: 1, blocked_domains: ['trustmrr.com','trustmmr.com'] }]);
  assert.equal(calls[1].body.max_tokens, 8192);
  assert.equal(ledger.requests[0].category, 'research');
  // Includes at least 1M search context tokens, 8192 output tokens and one search.
  assert.ok(ledger.requests[0].maxUsd >= 2.09192);
  assert.ok(Math.abs(result.costUsd - 0.10192) < 1e-12);
  assert.equal(ledger.settlements[0].actualUsd, result.costUsd);
  assert.ok(result.costUsd < ledger.requests[0].maxUsd);
  assert.equal(calls.length, 2);
});

test('max_tokens y pause_turn sin búsqueda web registran consumo y detienen el turno sin continuación', async () => {
  for (const stop_reason of ['max_tokens', 'pause_turn']) {
    const { client, ledger, calls } = harness({ response: completion({ stop_reason }) });
    await assert.rejects(client.complete(prompt), { code: 'incomplete_response' });
    assert.equal(ledger.states.get('request-test'), 'settled');
    assert.equal(ledger.settlements.length, 1);
    assert.equal(calls.length, 2);
  }
});

test('una respuesta truncada solo con pensamiento conserva el coste y no reintenta ni devuelve una acción', async () => {
  const usage = { input_tokens: 90, output_tokens: 700 };
  const { client, ledger, calls } = harness({ response: completion({
    stop_reason: 'max_tokens', usage,
    content: [{ type: 'thinking', thinking: '', signature: 'fake-signature' }],
  }) });
  await assert.rejects(client.complete({ ...prompt, maxTokens: 700 }), (error: ClaudeError) => {
    assert.equal(error.code, 'incomplete_response');
    assert.equal(error.costUsd, calculateUsageCost('claude-haiku-5-5', usage));
    assert.match(error.message, /límite de respuesta/);
    assert.doesNotMatch(error.message, /presupuesto agotado/i);
    return true;
  });
  assert.deepEqual(ledger.events, ['count', 'reserve', 'paid', 'settle']);
  assert.equal(ledger.settlements.length, 1);
  assert.equal(ledger.settlements[0].actualUsd, calculateUsageCost('claude-haiku-5-5', usage));
  assert.deepEqual(ledger.released, []);
  assert.equal(calls.length, 2);
});

test('consumo sobre la reserva se contabiliza y obliga a parar', async () => {
  const usage = { input_tokens: 10_000, output_tokens: 10_000 };
  const { client, ledger } = harness({ response: completion({ usage }) });
  await assert.rejects(client.complete(prompt), (error: ClaudeError) => {
    assert.equal(error.code, 'reservation_exceeded');
    assert.equal(error.costUsd, 0.006);
    return true;
  });
  assert.equal(ledger.settlements[0].actualUsd, 0.006);
  assert.equal(ledger.states.get('request-test'), 'settled');
});

test('modelos sin tarifa y entradas excesivas se rechazan antes de cualquier transporte', async () => {
  const { client, calls } = harness();
  for (const input of [
    { ...prompt, model: 'invented-model' },
    { ...prompt, maxTokens: 128_001 },
    { ...prompt, system: 'x'.repeat(200_001) },
    { ...prompt, messages: [{ role: 'user' as const, content: 'x'.repeat(1_000_001) }] },
  ]) await assert.rejects(client.complete(input), ClaudeError);
  assert.equal(calls.length, 0);
  assert.throws(() => client.setModels('claude-sonnet-5-5', 'invented-model'), { code: 'unpriced_model' });
  assert.deepEqual(client.getModels(), { life: 'claude-haiku-5-5', research: 'claude-sonnet-5-5' });
  client.setModels('claude-haiku-4-5', 'claude-sonnet-4-6');
  assert.deepEqual(client.getModels(), { life: 'claude-haiku-4-5', research: 'claude-sonnet-4-6' });
  assert.equal(MODEL_PRICING['claude-sonnet-4-6'].inputPerMillion, 3);
});

test('un prompt que no cabe en contexto no se envía aunque el conteo sea válido', async () => {
  const { client, calls, ledger } = harness({ count: { input_tokens: 999_950 } });
  await assert.rejects(client.complete(prompt), { code: 'context_limit' });
  assert.equal(calls.length, 1);
  assert.equal(ledger.requests.length, 0);
});

test('cambios del llamante durante preflight no cambian la petición ya contada', async () => {
  const input = { ...prompt, messages: prompt.messages.map(message => ({ ...message })), outputSchema: structuredClone(decisionSchema) };
  const { client, calls } = harness({ beforePaid: body => {
    assert.equal(body.max_tokens, 100);
    assert.deepEqual(body.messages, prompt.messages);
    assert.deepEqual(body.output_config, { effort: 'low', format: { type: 'json_schema', schema: decisionSchema } });
  } });
  const pending = client.complete(input);
  input.maxTokens = 100_000;
  input.messages[0].content = 'Contenido distinto sin contar.';
  input.outputSchema.properties.kind.enum.push('invented');
  await pending;
  assert.deepEqual(calls[0].body.messages, calls[1].body.messages);
  assert.deepEqual(calls[0].body.output_config, calls[1].body.output_config);
});

// --- Real-signal additions: the life path must stay byte-identical. ---

const lifeBody = '{"model":"claude-haiku-5-5","system":"Una persona solo conoce lo que ha vivido.",'
  + '"messages":[{"role":"user","content":"Describe tu siguiente acción."}],"output_config":{"effort":"low"}';

test('el camino de vida envía exactamente la misma petición cuando no se pasan campos nuevos', async () => {
  const plain = harness();
  const result = await plain.client.complete(prompt);
  assert.equal(plain.calls[0].init.body, `${lifeBody}}`);
  assert.equal(plain.calls[1].init.body, `${lifeBody},"max_tokens":100,"stream":false}`);
  assert.equal(plain.ledger.requests[0].maxUsd, 0.0000675);
  assert.deepEqual(result.citations, []);

  // Daily decisions: structured, direct answer.
  const decision = harness();
  await decision.client.complete({ ...prompt, directAnswer: true, outputSchema: decisionSchema });
  const decisionBody = `${lifeBody.slice(0, -1)},"format":{"type":"json_schema","schema":${JSON.stringify(decisionSchema)}}},"thinking":{"type":"disabled"}`;
  assert.equal(decision.calls[0].init.body, `${decisionBody}}`);
  assert.equal(decision.calls[1].init.body, `${decisionBody},"max_tokens":100,"stream":false}`);
  assert.equal(decision.ledger.requests[0].maxUsd, 0.0000675);

  // Observer: explicit webSearch false, direct answer, no schema.
  const observer = harness();
  const observed = await observer.client.complete({ ...prompt, maxTokens: 1400, webSearch: false, directAnswer: true });
  assert.equal(observer.calls[0].init.body, `${lifeBody},"thinking":{"type":"disabled"}}`);
  assert.equal(observer.calls[1].init.body, `${lifeBody},"thinking":{"type":"disabled"},"max_tokens":1400,"stream":false}`);
  assert.equal(observer.ledger.requests[0].maxUsd, 0.0007175);
  assert.deepEqual(observed.citations, []);
});

test('una búsqueda de vida conserva la herramienta de un uso y la misma reserva', async () => {
  const usage = { input_tokens: 400, output_tokens: 60, server_tool_use: { web_search_requests: 1 } };
  const { client, calls, ledger } = harness({ response: completion({ usage }) });
  await client.complete({ ...prompt, maxTokens: 4096, webSearch: true });
  const body = `${lifeBody},"tools":[{"type":"web_search_20250305","name":"web_search","max_uses":1,"blocked_domains":["trustmrr.com","trustmmr.com"]}]`;
  assert.equal(calls[0].init.body, `${body}}`);
  assert.equal(calls[1].init.body, `${body},"max_tokens":4096,"stream":false}`);
  // Values captured from the client before the search-uses change.
  assert.equal(ledger.requests[0].maxUsd, 0.5203275);
  assert.equal(estimateMaxCost({ model: 'claude-haiku-5-5', inputTokens: 100, maxTokens: 4096, webSearch: true }), 0.5203275);
  assert.equal(estimateMaxCost({ model: 'claude-haiku-5-5', inputTokens: 100, maxTokens: 4096, webSearch: true, webSearchUses: 1 }), 0.5203275);
  assert.equal(estimateMaxCost({ model: 'claude-sonnet-5-5', inputTokens: 1000, maxTokens: 8192, webSearch: true }), 2.094248);
  assert.equal(estimateMaxCost({ model: 'claude-sonnet-5-5', inputTokens: 1000, maxTokens: 8192, webSearch: true, webSearchUses: 1 }), 2.094248);
});

test('varias búsquedas amplían la herramienta y la reserva en proporción a los usos', async () => {
  const usage = { input_tokens: 40_000, output_tokens: 900, server_tool_use: { web_search_requests: 4 } };
  const { client, calls, ledger } = harness({ count: { input_tokens: 1000 }, response: completion({ usage }) });
  const result = await client.complete({ ...prompt, category: 'research', maxTokens: 12_000, webSearch: true, webSearchMaxUses: 4 });
  assert.deepEqual(calls[0].body.tools, [{ type: 'web_search_20250305', name: 'web_search', max_uses: 4, blocked_domains: ['trustmrr.com','trustmmr.com'] }]);
  assert.deepEqual(calls[1].body.tools, calls[0].body.tools);
  // (ceil(1000 × 1.1) + 64) × (4 + 1) + 1M context tokens, 12000 output tokens and four searches.
  const expected = ((1164 * 5 + 1_000_000) * 2 + 12_000 * 10) / 1_000_000 + 4 * 0.01;
  assert.equal(ledger.requests[0].maxUsd, expected);
  assert.equal(estimateMaxCost({ model: 'claude-sonnet-5-5', inputTokens: 1000, maxTokens: 12_000, webSearch: true, webSearchUses: 4 }), expected);
  assert.ok(Math.abs(result.costUsd - (0.08 + 0.009 + 0.04)) < 1e-12);
  assert.ok(result.costUsd < ledger.requests[0].maxUsd);
  for (const uses of [2, 3, 4, 5]) {
    assert.ok(estimateMaxCost({ model: 'claude-sonnet-5-5', inputTokens: 1000, maxTokens: 100, webSearch: true, webSearchUses: uses })
      > estimateMaxCost({ model: 'claude-sonnet-5-5', inputTokens: 1000, maxTokens: 100, webSearch: true, webSearchUses: uses - 1 }));
  }
  for (const webSearchUses of [0, 6, 1.5, -1, Number.NaN]) {
    assert.throws(() => estimateMaxCost({ model: 'claude-sonnet-5-5', inputTokens: 10, maxTokens: 10, webSearch: true, webSearchUses }), { code: 'invalid_input' });
  }
  assert.throws(() => estimateMaxCost({ model: 'claude-sonnet-5-5', inputTokens: 10, maxTokens: 10, webSearchUses: 2 }), { code: 'invalid_input' });
});

test('usos de búsqueda fuera de rango o sin búsqueda y esfuerzos desconocidos se rechazan antes de cualquier transporte', async () => {
  const { client, calls, ledger } = harness();
  for (const extra of [
    { webSearch: true, webSearchMaxUses: 0 }, { webSearch: true, webSearchMaxUses: 6 },
    { webSearch: true, webSearchMaxUses: 2.5 }, { webSearch: true, webSearchMaxUses: '3' },
    { webSearch: true, webSearchMaxUses: null }, { webSearchMaxUses: 2 }, { webSearch: false, webSearchMaxUses: 1 },
    { effort: 'max' }, { effort: 'xhigh' }, { effort: '' }, { effort: null }, { effort: 2 },
  ]) {
    await assert.rejects(client.complete({ ...prompt, category: 'research', ...extra } as unknown as CompleteInput),
      { code: 'invalid_input' }, JSON.stringify(extra));
  }
  assert.equal(calls.length, 0);
  assert.equal(ledger.requests.length, 0);
});

test('el esfuerzo indicado sustituye al valor por defecto y se cuenta igual que se envía', async () => {
  for (const [category, model, effort, expected] of [
    ['research', 'claude-sonnet-5-5', 'medium', 'medium'],
    ['research', 'claude-sonnet-5-5', 'high', 'high'],
    ['research', 'claude-haiku-5-5', 'low', 'low'],
    ['life', 'claude-haiku-5-5', 'medium', 'medium'],
    ['margin', 'claude-sonnet-5-5', 'medium', 'medium'],
    ['research', 'claude-sonnet-4-6', 'medium', 'medium'],
    // Haiku 4.5 has no effort parameter: sending one would be rejected.
    ['research', 'claude-haiku-4-5', 'medium', undefined],
    ['research', 'claude-haiku-4-5-20251001', 'low', undefined],
  ] as const) {
    const { client, calls } = harness();
    await client.complete({ ...prompt, category, model, effort });
    assert.deepEqual(calls[0].body.output_config, expected ? { effort: expected } : undefined, `${category}: ${model}`);
    assert.deepEqual(calls[1].body, { ...calls[0].body, max_tokens: prompt.maxTokens, stream: false });
  }
  const structured = harness();
  await structured.client.complete({ ...prompt, category: 'research', effort: 'medium', outputSchema: decisionSchema });
  assert.deepEqual(structured.calls[1].body.output_config, { effort: 'medium', format: { type: 'json_schema', schema: decisionSchema } });
  assert.equal(structured.calls[1].body.thinking, undefined);
});

test('las citas de la búsqueda salen solo de bloques de texto, validadas, acotadas y sin duplicados', async () => {
  const location = (url: unknown, cited_text: unknown, title: unknown = 'Hilo de quejas') =>
    ({ type: 'web_search_result_location', url, title, encrypted_index: 'opaque', cited_text });
  const usage = { input_tokens: 9000, output_tokens: 300, server_tool_use: { web_search_requests: 2 } };
  const response = completion({ usage, content: [
    { type: 'server_tool_use', id: 'search1', name: 'web_search', input: { query: 'quejas' } },
    { type: 'web_search_tool_result', tool_use_id: 'search1', content: [
      { type: 'web_search_result', title: 'Hilo de quejas', url: 'https://forum.example/t/1', encrypted_content: 'opaque',
        cited_text: 'Un resultado no es una cita.' },
    ] },
    { type: 'web_search_tool_result', tool_use_id: 'search2', content: { type: 'web_search_tool_result_error', error_code: 'max_uses_exceeded' } },
    { type: 'text', text: 'Varias personas se quejan.', citations: [
      location('https://forum.example/t/1', 'La app pierde mis turnos cada semana.'),
      location('https://forum.example/t/1', 'La app pierde mis turnos cada semana.'),
      location('https://forum.example/t/1', 'Acabo apuntándolo todo en papel.'),
      location('https://forum.example/t/2', `  ${'x'.repeat(1500)}`, 7),
      location('javascript:alert(1)', 'URL no web.'),
      location('https://user:secret@forum.example/t/3', 'URL con credenciales.'),
      location(`https://forum.example/${'a'.repeat(4100)}`, 'URL demasiado larga.'),
      location('https://forum.example/t/4', '   '), location('https://forum.example/t/5', 42),
      location(null, 'Sin URL.'), null, 'texto',
      { type: 'char_location', url: 'https://forum.example/t/6', cited_text: 'Otro tipo de cita.' },
    ] },
    { type: 'thinking', thinking: 'privado', citations: [location('https://forum.example/t/7', 'No es un bloque de texto.')] },
    { type: 'text', text: 'Sin citas.' },
    { type: 'text', text: 'Citas mal formadas.', citations: { type: 'web_search_result_location' } },
  ] });
  const { client } = harness({ response });
  const result = await client.complete({ ...prompt, category: 'research', webSearch: true, webSearchMaxUses: 2 });
  assert.deepEqual(result.citations, [
    { url: 'https://forum.example/t/1', title: 'Hilo de quejas', citedText: 'La app pierde mis turnos cada semana.' },
    { url: 'https://forum.example/t/1', title: 'Hilo de quejas', citedText: 'Acabo apuntándolo todo en papel.' },
    { url: 'https://forum.example/t/2', title: 'forum.example', citedText: `  ${'x'.repeat(998)}` },
  ]);
  assert.ok(result.sources.some(source => source.url === 'https://forum.example/t/1'));
});

test('las citas se limitan a doscientas y no existen sin búsqueda', async () => {
  const citations = Array.from({ length: 260 }, (_, index) => ({
    type: 'web_search_result_location', url: `https://forum.example/t/${index}`, title: 'Hilo', cited_text: `Queja ${index}` }));
  const usage = { input_tokens: 9000, output_tokens: 300, server_tool_use: { web_search_requests: 1 } };
  const searched = harness({ response: completion({ usage, content: [{ type: 'text', text: 'Muchas citas.', citations }] }) });
  const result = await searched.client.complete({ ...prompt, category: 'research', webSearch: true });
  assert.equal(result.citations.length, 200);
  assert.deepEqual(result.citations.at(-1), { url: 'https://forum.example/t/199', title: 'Hilo', citedText: 'Queja 199' });

  // Without the search tool nothing the model writes can become a citation.
  const direct = harness({ response: completion({ content: [{ type: 'text', text: 'Texto.', citations: citations.slice(0, 2) }] }) });
  assert.deepEqual((await direct.client.complete({ ...prompt, category: 'research' })).citations, []);
});

test('una cita cortada no deja medio carácter y un título vacío usa el dominio', async () => {
  const usage = { input_tokens: 9000, output_tokens: 300, server_tool_use: { web_search_requests: 1 } };
  const cited_text = `${'x'.repeat(999)}😀 resto`;
  const { client } = harness({ response: completion({ usage, content: [{ type: 'text', text: 'Cita larga.', citations: [
    { type: 'web_search_result_location', url: 'https://forum.example/t/1#respuesta', title: '   ', cited_text },
  ] }] }) });
  const result = await client.complete({ ...prompt, category: 'research', webSearch: true, webSearchMaxUses: 5 });
  assert.deepEqual(result.citations, [{ url: 'https://forum.example/t/1#respuesta', title: 'forum.example', citedText: 'x'.repeat(999) }]);
  // The stored quote is still literal text of what the search tool returned.
  assert.ok(cited_text.startsWith(result.citations[0].citedText));
});

test('una llamada con varias búsquedas espera 60 s más por búsqueda; las demás conservan su tiempo máximo', async t => {
  const waits: number[] = [];
  const original = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, 'timeout', (ms: number) => { waits.push(ms); return original(ms); });
  // Returns the time limits of the free count and of the paid request.
  const limits = async (extra: Partial<CompleteInput>, timeoutMs?: number) => {
    waits.length = 0;
    const { client } = harness({ count: { input_tokens: 1000 }, response: completion({ usage: { input_tokens: 1000, output_tokens: 30, server_tool_use: { web_search_requests: 1 } } }), timeoutMs });
    await client.complete({ ...prompt, ...extra }).catch(() => undefined);
    return [...waits];
  };
  const research = { category: 'research' as const, maxTokens: 12_000, webSearch: true };
  assert.deepEqual(await limits({}), [120_000, 120_000]);
  assert.deepEqual(await limits({ outputSchema: decisionSchema }), [120_000, 210_000]);
  assert.deepEqual(await limits({ webSearch: true }), [120_000, 120_000]);
  assert.deepEqual(await limits(research), [120_000, 120_000]);
  // A timeout leaves the whole reservation pending, so long searches get the time they need.
  assert.deepEqual(await limits({ ...research, webSearchMaxUses: 3 }), [120_000, 300_000]);
  assert.deepEqual(await limits({ ...research, webSearchMaxUses: 4 }), [120_000, 360_000]);
  assert.deepEqual(await limits({ ...research, webSearchMaxUses: 5 }), [120_000, 420_000]);
  // An explicit client limit still applies to every request.
  assert.deepEqual(await limits({ ...research, webSearchMaxUses: 4 }, 5_000), [5_000, 5_000]);
});

// pause_turn: the server-side search loop stopped before finishing the turn. The client sends the
// paused turn back so Claude resumes it; each continuation is one more paid request, counted,
// reserved and settled on its own, and there are at most MAX_PAUSE_CONTINUATIONS of them.
const pausedUsage = { input_tokens: 2000, output_tokens: 100, server_tool_use: { web_search_requests: 2 } };
const pausedTurn = {
  content: [
    { type: 'text', text: 'Busco primero.' },
    { type: 'server_tool_use', id: 's1', name: 'web_search', input: { query: 'uno' } },
    { type: 'web_search_tool_result', tool_use_id: 's1', content: [
      { type: 'web_search_result', title: 'Uno', url: 'https://example.com/uno', encrypted_content: 'opaque-1' },
    ] },
    { type: 'server_tool_use', id: 's2', name: 'web_search', input: { query: 'dos' } },
  ],
  stop_reason: 'pause_turn', usage: pausedUsage,
};
const finishedUsage = { input_tokens: 3000, output_tokens: 400, server_tool_use: { web_search_requests: 1 } };
const finishedTurn = {
  content: [
    { type: 'web_search_tool_result', tool_use_id: 's2', content: [
      { type: 'web_search_result', title: 'Dos', url: 'https://example.com/dos', encrypted_content: 'opaque-2' },
    ] },
    { type: 'text', text: 'Informe final.', citations: [
      { type: 'web_search_result_location', title: 'Dos', url: 'https://example.com/dos', cited_text: 'cita dos' },
    ] },
  ],
  stop_reason: 'end_turn', usage: finishedUsage,
};
const researchPrompt: CompleteInput = { ...prompt, category: 'research', webSearch: true, webSearchMaxUses: 4, maxTokens: 200 };
const pausedCost = calculateUsageCost('claude-sonnet-5-5', pausedUsage);
const finishedCost = calculateUsageCost('claude-sonnet-5-5', finishedUsage);

function turns(responses: Array<unknown>, options: { rejectSecondReserve?: boolean } = {}) {
  const ledger = new FakeLedger();
  const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
  let paid = 0;
  let ids = 0;
  const fetchImpl: typeof fetch = async (url, init = {}) => {
    const body = JSON.parse(init.body as string);
    calls.push({ url: String(url), body });
    if (String(url).endsWith('/count_tokens')) {
      ledger.events.push('count');
      return json({ input_tokens: 1000 });
    }
    ledger.events.push('paid');
    assert.equal(ledger.states.get(`request-${ids}`), 'reserved', 'must reserve before sending a paid request');
    const next = responses[paid++];
    if (options.rejectSecondReserve) ledger.rejectReserve = true;
    if (next instanceof Error) throw next;
    if (next instanceof Response) return next;
    return json(next, 200, `req_part${paid}`);
  };
  const client = new ClaudeClient({ getApiKey: () => 'fake-test-key', ledger, fetchImpl, idFactory: () => `request-${++ids}` });
  return { client, ledger, calls };
}

test('pause_turn con búsqueda web: devuelve el turno pausado, reserva y liquida la continuación aparte y une el informe', async () => {
  const { client, ledger, calls } = turns([pausedTurn, finishedTurn]);
  const result = await client.complete(researchPrompt);
  assert.deepEqual(ledger.events, ['count', 'reserve', 'paid', 'settle', 'count', 'reserve', 'paid', 'settle']);
  assert.deepEqual(calls.map(call => call.url.endsWith('/count_tokens') ? 'count' : 'paid'), ['count', 'paid', 'count', 'paid']);
  // The continuation re-sends the same request plus the paused turn as the assistant message, with no
  // extra user message, and preserves the total number of searches allowed for the turn.
  const { max_tokens: _max, stream: _stream, ...sent } = calls[3].body;
  assert.deepEqual(calls[2].body, sent);
  assert.deepEqual(calls[3].body.messages, [...prompt.messages, { role: 'assistant', content: pausedTurn.content }]);
  assert.equal(calls[3].body.system, prompt.system);
  assert.deepEqual(calls[3].body.output_config, calls[1].body.output_config);
  assert.deepEqual(calls[3].body.tools, [{ type: 'web_search_20250305', name: 'web_search', max_uses: 4, blocked_domains: ['trustmrr.com','trustmmr.com'] }]);
  assert.equal(calls[3].body.max_tokens, 200);
  assert.deepEqual(ledger.requests.map(request => [request.id, request.category, request.purpose]), [
    ['request-1', 'research', 'turno de prueba'], ['request-2', 'research', 'turno de prueba (continuación 1)'],
  ]);
  assert.equal(ledger.requests[1].maxUsd, estimateMaxCost({
    model: 'claude-sonnet-5-5', inputTokens: 1000, maxTokens: 200, webSearch: true, webSearchUses: 2,
  }));
  assert.deepEqual(ledger.settlements.map(settlement => settlement.actualUsd), [pausedCost, finishedCost]);
  assert.equal(ledger.settlements[0].usage.stop_reason, 'pause_turn');
  assert.equal(ledger.settlements[1].usage.pause_continuation, 1);
  assert.equal(ledger.settlements[1].usage.request_id, 'req_part2');
  assert.ok(Math.abs(result.costUsd - (pausedCost + finishedCost)) < 1e-12);
  assert.equal(result.text, 'Busco primero.\nInforme final.');
  assert.deepEqual(result.sources, [
    { title: 'Uno', url: 'https://example.com/uno' }, { title: 'Dos', url: 'https://example.com/dos' },
  ]);
  assert.deepEqual(result.citations, [{ url: 'https://example.com/dos', title: 'Dos', citedText: 'cita dos' }]);
  assert.deepEqual(result.usage, {
    input_tokens: 5000, output_tokens: 500, server_tool_use: { web_search_requests: 3 }, pause_continuations: 1,
  });
});

test('pause_turn que no termina: para tras el máximo de continuaciones con todo el consumo liquidado', async () => {
  const noMoreSearches = { ...pausedTurn, usage: { ...pausedUsage, server_tool_use: { web_search_requests: 0 } } };
  const { client, ledger, calls } = turns([pausedTurn, pausedTurn, noMoreSearches, finishedTurn]);
  await assert.rejects(client.complete(researchPrompt), (error: ClaudeError) => {
    assert.equal(error.code, 'incomplete_response');
    assert.match(error.message, /2 continuaciones/);
    assert.ok(Math.abs((error.costUsd ?? 0) - pausedCost * 2 - calculateUsageCost('claude-sonnet-5-5', noMoreSearches.usage)) < 1e-12);
    assert.equal(error.reservationId, 'request-3');
    return true;
  });
  assert.equal(MAX_PAUSE_CONTINUATIONS, 2);
  assert.equal(calls.filter(call => !call.url.endsWith('/count_tokens')).length, 3);
  assert.deepEqual([...ledger.states.values()], ['settled', 'settled', 'settled']);
  // A continuation can finish processing the tool results without charging any more searches.
  assert.deepEqual(calls[5].body.messages, [...prompt.messages,
    { role: 'assistant', content: [...pausedTurn.content, ...pausedTurn.content] }]);
  assert.deepEqual(calls[5].body.tools, [{ type: 'web_search_20250305', name: 'web_search', max_uses: 4, blocked_domains: ['trustmrr.com','trustmmr.com'] }]);
  assert.equal(ledger.requests[2].maxUsd, estimateMaxCost({
    model: 'claude-sonnet-5-5', inputTokens: 1000, maxTokens: 200, webSearch: true, webSearchUses: 4, spentSearchUses: 4,
  }));
});

test('la cotización cuenta la misma primera petición sin reservar ni llamar a Messages', async () => {
  const { client, ledger, calls } = turns([finishedTurn]);
  const quote = await client.quote(researchPrompt);
  assert.deepEqual(ledger.events, ['count']);
  assert.equal(quote.scope, 'first_request');
  await client.complete(researchPrompt);
  assert.deepEqual(calls[0], calls[1]);
  assert.equal(quote.maxUsd, ledger.requests[0].maxUsd);
});

test('si el presupuesto no admite la continuación, el turno se da por incompleto con lo ya pagado y no se envía nada más', async () => {
  const { client, ledger, calls } = turns([pausedTurn, finishedTurn], { rejectSecondReserve: true });
  await assert.rejects(client.complete(researchPrompt), (error: ClaudeError) => {
    assert.equal(error.code, 'incomplete_response');
    assert.match(error.message, /no se pudo continuar/);
    assert.match(error.message, /presupuesto/);
    assert.equal(error.costUsd, pausedCost);
    assert.equal(error.reservationId, 'request-1');
    return true;
  });
  assert.deepEqual(ledger.events, ['count', 'reserve', 'paid', 'settle', 'count']);
  assert.equal(calls.length, 3);
});

test('una continuación rechazada antes de inferir libera su reserva; una caída de conexión la deja pendiente', async () => {
  const rejected = turns([pausedTurn, json({ error: { message: 'limitado' } }, 429)]);
  await assert.rejects(rejected.client.complete(researchPrompt), (error: ClaudeError) => {
    assert.equal(error.code, 'incomplete_response');
    assert.equal(error.costUsd, pausedCost);
    return true;
  });
  assert.deepEqual(rejected.ledger.released, ['request-2']);
  assert.equal(rejected.ledger.states.get('request-1'), 'settled');

  const dropped = turns([pausedTurn, new TypeError('socket cerrado')]);
  await assert.rejects(dropped.client.complete(researchPrompt), (error: ClaudeError) => {
    assert.equal(error.code, 'uncertain_charge');
    assert.equal(error.reservationId, 'request-2');
    assert.equal(error.costUsd, pausedCost);
    return true;
  });
  assert.equal(dropped.ledger.states.get('request-1'), 'settled');
  assert.equal(dropped.ledger.states.get('request-2'), 'reserved');
  assert.equal(dropped.ledger.receipts.get('request-2')?.cause, 'connection_error');
});

test('pause_turn sin búsqueda web o tras un mensaje del asistente no se continúa', async () => {
  const prefill = turns([pausedTurn, finishedTurn]);
  await assert.rejects(prefill.client.complete({ ...researchPrompt,
    messages: [...prompt.messages, { role: 'assistant', content: 'Empiezo:' }] }), (error: ClaudeError) => {
    assert.equal(error.code, 'incomplete_response');
    assert.match(error.message, /no se ha solicitado una continuación/);
    assert.equal(error.costUsd, pausedCost);
    return true;
  });
  assert.equal(prefill.calls.length, 2);
  assert.equal(prefill.ledger.settlements.length, 1);
});

test('si no se puede escribir la liquidación de una continuación, el error del registro sale tal cual', async () => {
  const { client, ledger } = turns([pausedTurn, finishedTurn]);
  const settle = ledger.settle.bind(ledger);
  ledger.settle = (id, input) => { if (id === 'request-2') throw new Error('disco lleno'); settle(id, input); };
  await assert.rejects(client.complete(researchPrompt), (error: Error) => {
    assert.ok(!(error instanceof ClaudeError));
    assert.equal(error.message, 'disco lleno');
    return true;
  });
  assert.equal(ledger.states.get('request-1'), 'settled');
  assert.equal(ledger.states.get('request-2'), 'reserved');
});

test('el diagnóstico de citas mide admisión y motivos de rechazo sin guardar respuestas ni instrucciones privadas', async () => {
  const valid = { type: 'web_search_result_location', url: 'https://example.test/guia', cited_text: 'Admite intercambios directos de turno.' };
  const {client} = turns([{ ...pausedTurn, content: [...pausedTurn.content,
    { type: 'text', text: 'Primera parte.', citations: [valid] },
  ] }, { ...finishedTurn, content: [
    { type: 'text', text: 'Segunda parte.', citations: [
      valid, null, { ...valid, type: 'char_location' }, { ...valid, url: 'https://a:secreto@ejemplo.test' },
      { ...valid, cited_text: '  ' },
    ] },
    { type: 'text', text: 'Dato sin lista', citations: {} },
    { type: 'thinking', thinking: 'secreto', citations: [valid] },
  ] }]);
  const result = await client.complete(researchPrompt);
  assert.deepEqual(result.citationDiagnostics, {
    search: { requests: 3, repeated: 0, failed: 0, hits: 1 },
    results: 2, annotations: 7, admitted: 1,
    rejected: { type: 1, url: 1, empty: 1, duplicate: 1, limit: 0, format: 2 },
  });
  assert.doesNotMatch(JSON.stringify(result.citationDiagnostics), /secreto|intercambios|guia|https/);
  const onlyLinks = turns([{...finishedTurn, content: [finishedTurn.content[0], { type: 'text', text: 'Un enlace.' }] }]);
  const noCitation = await onlyLinks.client.complete(researchPrompt);
  assert.deepEqual([noCitation.citationDiagnostics?.results, noCitation.citationDiagnostics?.annotations, noCitation.citations.length], [1,0,0]);
});

test('el diagnóstico separa búsquedas fallidas y repetidas de las citas sin guardar consultas ni errores', async () => {
  const {client, calls} = turns([{ ...finishedTurn, usage: pausedUsage, content: [
    { type: 'server_tool_use', id: 's1', name: 'web_search', input: { query: 'consulta privada' } },
    { type: 'web_search_tool_result', tool_use_id: 's1', content: { type: 'web_search_tool_result_error', error_code: 'privado' } },
    { type: 'server_tool_use', id: 's2', name: 'web_search', input: { query: ' Consulta   PRIVADA ' } },
    finishedTurn.content[0], { type: 'text', text: 'Sin cita.' },
  ] }]);
  const result = await client.complete(researchPrompt);
  assert.deepEqual(result.citationDiagnostics?.search, { requests: 2, repeated: 1, failed: 1, hits: 1 });
  assert.equal(result.citationDiagnostics?.annotations, 0);
  assert.doesNotMatch(JSON.stringify(result.citationDiagnostics), /privad|consulta/i);
  assert.equal(calls.filter(item => !item.url.endsWith('/count_tokens')).length, 1);
});

test('solo las fechas explícitas de publicación viajan con una cita web', async () => {
  const urls = ['uno','dos','tres','cuatro'].map(part=>'https://forum.example/'+part);
  const response = completion({ usage:{ input_tokens:1000, output_tokens:100, server_tool_use:{ web_search_requests:1 } }, content:[
    { type:'web_search_tool_result',content:[
      {type:'web_search_result',url:urls[0],published_at:'2025-03-26'},
      {type:'web_search_result',url:urls[1],page_age:'2025-03-26'},
      {type:'web_search_result',url:urls[2],published_at:'2025-02-31'},
      {type:'web_search_result',url:urls[3],published_at:'2999-01-01'},
    ] },
    {type:'text',text:'Turnos',citations:urls.map(url=>({type:'web_search_result_location',url,cited_text:'No puedo exportar los turnos.'}))},
  ] });
  const {client}=harness({response});
  const result=await client.complete({...prompt,category:'research',webSearch:true,webSearchMaxUses:2});
  assert.deepEqual(result.citations.map(item=>item.publishedAt),[Date.parse('2025-03-26'),undefined,undefined,undefined]);
});

test('un fallo de conexión previo al envío reutiliza la misma reserva y solo liquida una vez', async () => {
  const refused = new TypeError('fetch failed', { cause: Object.assign(new Error(), {code:'ECONNREFUSED'}) });
  let attempts = 0;
  const {client, ledger, calls} = harness({ beforePaid: () => { if (!attempts++) throw refused; } });
  await client.complete(prompt);
  assert.deepEqual(ledger.events, ['count','reserve','paid','paid','settle']);
  assert.deepEqual(calls[1].body, calls[2].body);
  assert.equal(ledger.requests.length, 1);
  assert.equal(ledger.settlements.length, 1);
});

test('solo libera si ambos intentos quedaron sin enviar y conserva la reserva ante un corte ambiguo', async () => {
  const dns = new TypeError('fetch failed', { cause: Object.assign(new Error(), {code:'EAI_AGAIN'}) });
  const reset = new TypeError('fetch failed', { cause: Object.assign(new Error(), {code:'ECONNRESET'}) });
  for (const [last, code] of [[dns,'not_sent'], [reset,'uncertain_charge']] as const) {
    let calls = 0;
    const { client, ledger } = harness({beforePaid: () => {throw ++calls === 1 ? dns : last;}});
    await assert.rejects(client.complete(prompt), { code });
    assert.equal(calls, 2);
    assert.equal(ledger.requests.length, 1);
    assert.equal(ledger.states.get('request-test'), last === dns ? 'released' : 'reserved');
    assert.equal(ledger.settlements.length, 0);
  }
  const { client, ledger } = harness({ paidError: reset });
  await assert.rejects(client.complete(prompt), {code:'uncertain_charge'});
  assert.deepEqual(ledger.events,['count','reserve','paid','receipt']);
});
