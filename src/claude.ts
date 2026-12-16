import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { NotSentError, sendModelRequest } from './retry.ts';

export type SpendCategory = 'life' | 'research' | 'margin';

/** Structural interface keeps the provider independent of ledger persistence. */
export interface Ledger {
  reserve(input: { id: string; category: SpendCategory; maxUsd: number; model: string; purpose: string; trackDispatch?: boolean }): void;
  settle(id: string, input: { actualUsd: number; usage: Record<string, unknown> }): void;
  release(id: string): void;
  markDispatched?(id: string): void;
  recordProviderHeader?(id: string, receipt: { requestId: string; httpStatus: number; model: string }): void;
  recordProviderReceipt?(id: string, receipt: Record<string, unknown>): void;
}

export interface TokenRates {
  inputPerMillion: number;
  outputPerMillion: number;
  cacheWrite5mPerMillion: number;
  cacheWrite1hPerMillion: number;
  cacheReadPerMillion: number;
}

export interface ModelPricing extends TokenRates {
  contextTokens: number;
  maxOutputTokens: number;
  supportsWebSearch: boolean;
  supportsStructuredOutputs: boolean;
  verifiedAt: string;
  sourceUrl: string;
  longContext?: TokenRates & { aboveInputTokens: number };
}

export const PRICING_VERIFIED_AT = '2026-11-11';
export const PRICING_SOURCE_URL = 'https://platform.claude.com/docs/en/about-claude/pricing';
export const WEB_SEARCH_SOURCE_URL = 'https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool';
export const WEB_SEARCH_USD_PER_REQUEST = 0.01;
// This version remains documented; only text messages and the basic search tool are used.
export const ANTHROPIC_API_VERSION = '2023-06-01';
export const DEFAULT_LIFE_MODEL = 'claude-haiku-5-5';
export const DEFAULT_RESEARCH_MODEL = 'claude-sonnet-5-5';

const haiku45: ModelPricing = {
  inputPerMillion: 1, outputPerMillion: 5,
  cacheWrite5mPerMillion: 1.25, cacheWrite1hPerMillion: 2, cacheReadPerMillion: 0.1,
  contextTokens: 200_000, maxOutputTokens: 64_000, supportsWebSearch: true, supportsStructuredOutputs: true,
  verifiedAt: PRICING_VERIFIED_AT, sourceUrl: 'https://platform.claude.com/docs/en/models/haiku-4-5/overview',
};

/** Standard, global, non-batch Claude API prices; no negotiated discounts assumed. */
export const MODEL_PRICING: Readonly<Record<string, Readonly<ModelPricing>>> = Object.freeze({
  'claude-haiku-5-5': Object.freeze({
    inputPerMillion: 0.1, outputPerMillion: 0.5,
    cacheWrite5mPerMillion: 0.125, cacheWrite1hPerMillion: 0.2, cacheReadPerMillion: 0.01,
    contextTokens: 1_000_000, maxOutputTokens: 128_000, supportsWebSearch: true, supportsStructuredOutputs: true,
    verifiedAt: PRICING_VERIFIED_AT, sourceUrl: 'https://platform.claude.com/docs/en/models/haiku-5-5/overview',
    longContext: Object.freeze({
      aboveInputTokens: 100_000, inputPerMillion: 0.5, outputPerMillion: 2.5,
      cacheWrite5mPerMillion: 0.625, cacheWrite1hPerMillion: 1, cacheReadPerMillion: 0.05,
    }),
  }),
  'claude-sonnet-5-5': Object.freeze({
    inputPerMillion: 2, outputPerMillion: 10,
    cacheWrite5mPerMillion: 2.5, cacheWrite1hPerMillion: 4, cacheReadPerMillion: 0.1,
    contextTokens: 1_000_000, maxOutputTokens: 128_000, supportsWebSearch: true, supportsStructuredOutputs: true,
    verifiedAt: PRICING_VERIFIED_AT, sourceUrl: 'https://platform.claude.com/docs/en/models/sonnet-5-5/overview',
  }),
  'claude-haiku-4-5': Object.freeze({ ...haiku45 }),
  'claude-haiku-4-5-20251001': Object.freeze({ ...haiku45 }),
  'claude-sonnet-4-6': Object.freeze({
    inputPerMillion: 3, outputPerMillion: 15,
    cacheWrite5mPerMillion: 3.75, cacheWrite1hPerMillion: 6, cacheReadPerMillion: 0.3,
    contextTokens: 1_000_000, maxOutputTokens: 128_000, supportsWebSearch: true, supportsStructuredOutputs: true,
    verifiedAt: PRICING_VERIFIED_AT, sourceUrl: 'https://platform.claude.com/docs/en/models/sonnet-4-6/overview',
  }),
});

export class ClaudeError extends Error {
  code: string;
  status: number | null;
  reservationId: string | null;
  costUsd: number | null;

  constructor(code: string, message: string, options: { status?: number; reservationId?: string; costUsd?: number } = {}) {
    super(message);
    this.name = 'ClaudeError';
    this.code = code;
    this.status = options.status ?? null;
    this.reservationId = options.reservationId ?? null;
    this.costUsd = options.costUsd ?? null;
  }
}

export class ClaudePreflightError extends ClaudeError {
  constructor(diagnosis: string, options: { status?: number; reservationId?: string; costUsd?: number } = {}) {
    super('preflight_failed', `${diagnosis}. No se envió ninguna petición de pago para este paso.`, options);
  }
}

function countRejection(status: number): string {
  switch (status) {
    case 400: case 413: case 422:
      return `Anthropic rechazó los datos para contar los tokens (HTTP ${status})`;
    case 401: return 'Anthropic rechazó la clave de API. Revisa Configuración';
    case 402: return 'Anthropic rechazó el conteo por facturación. Revisa el saldo de tu cuenta';
    case 403: return 'La clave de API no tiene permiso para este conteo. Revisa Configuración';
    case 404: return 'Anthropic no encontró el modelo o el servicio de conteo. Revisa el modelo en Configuración';
    case 429: return 'Anthropic limitó el conteo de tokens. Revisa los límites de tu cuenta o inténtalo más tarde';
    case 408: case 504: return 'Anthropic tardó demasiado en contar los tokens. Inténtalo más tarde';
    case 529: return 'Anthropic está saturado. Inténtalo más tarde';
    default: return `Anthropic no pudo contar los tokens (HTTP ${status})`;
  }
}

const COUNT_RETRY_DELAY_MS = 500;
const MAX_COUNT_RETRY_DELAY_MS = 2_000;
const COUNT_TIMEOUT = 'Se agotó el tiempo para contar los tokens. Inténtalo más tarde';

/** One retry for the free count. A 429 without Retry-After can be a persistent account limit. */
function countRetryDelay(response: Response): number | null {
  if (response.headers.get('x-should-retry') === 'false') return null;
  const retryAfter = response.headers.get('retry-after');
  if (![408, 409, 429, 500, 502, 503, 504, 529].includes(response.status)
    || (response.status === 429 && !retryAfter)) return null;
  const ms = retryAfter === null ? COUNT_RETRY_DELAY_MS
    : /^\d+$/.test(retryAfter) ? Number(retryAfter) * 1_000 : Date.parse(retryAfter) - Date.now();
  return Number.isFinite(ms) && ms <= MAX_COUNT_RETRY_DELAY_MS ? Math.max(ms, 0) : null;
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

type AvailableModel = { id: string; name: string; supported: boolean };
const MODEL_LIST_LIMIT = 100;
const MODEL_LIST_PAGES = 10;
const MODEL_LIST_MAX_BYTES = 512 * 1024;
const MODEL_LIST_TIMEOUT_MS = 10_000;
const MODEL_ID = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;
const MODEL_NAME = /^[^\u0000-\u001f\u007f]{1,120}$/u;
const modelListError = (message: string, status = 502) => new ClaudeError('model_list', message, { status });
const invalidModelList = () => modelListError('Anthropic devolvió un catálogo de modelos ilegible.');

async function readModelPage(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw invalidModelList();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    if (Number(response.headers.get('content-length')) > MODEL_LIST_MAX_BYTES) throw invalidModelList();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return JSON.parse(Buffer.concat(chunks).toString('utf8'));
      bytes += value.byteLength;
      if (bytes > MODEL_LIST_MAX_BYTES) throw invalidModelList();
      chunks.push(value);
    }
  } finally { void reader.cancel().catch(() => undefined); }
}

/** Lists account-visible IDs without generating text, reserving budget or storing the candidate credential. */
export async function listAvailableModels(apiKey: string, fetchImpl: typeof fetch, shutdown: AbortSignal): Promise<AvailableModel[]> {
  const signal = AbortSignal.any([shutdown, AbortSignal.timeout(MODEL_LIST_TIMEOUT_MS)]);
  const url = new URL('https://api.anthropic.com/v1/models');
  url.searchParams.set('limit', String(MODEL_LIST_LIMIT));
  const models = new Map<string, AvailableModel>(), cursors = new Set<string>();
  const validId = (id: unknown): id is string => typeof id === 'string' && MODEL_ID.test(id) && !id.includes(apiKey);

  for (let pageIndex = 0; pageIndex < MODEL_LIST_PAGES; pageIndex++) {
    let response: Response;
    try {
      response = await fetchImpl(url.href, { method: 'GET', redirect: 'error', signal,
        headers: { 'x-api-key': apiKey, 'anthropic-version': ANTHROPIC_API_VERSION } });
    } catch {
      if (signal.aborted) throw modelListError('Se interrumpió la consulta de modelos de Anthropic.', 504);
      throw modelListError('No se pudo conectar con Anthropic para consultar los modelos.');
    }
    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      if (response.status === 401 || response.status === 403) throw modelListError('Anthropic rechazó la clave de API o sus permisos.', response.status);
      if (response.status === 429) throw modelListError('Anthropic limitó temporalmente las consultas de modelos. Vuelve a intentarlo.', 429);
      throw modelListError('Anthropic no pudo devolver los modelos disponibles.');
    }
    let page: unknown;
    try { page = await readModelPage(response); }
    catch {
      if (signal.aborted) throw modelListError('Se interrumpió la consulta de modelos de Anthropic.', 504);
      throw invalidModelList();
    }
    if (!record(page) || !Array.isArray(page.data) || page.data.length > MODEL_LIST_LIMIT || typeof page.has_more !== 'boolean') throw invalidModelList();
    for (const model of page.data) {
      if (!record(model) || !validId(model.id) || models.has(model.id) || model.lifecycle === 'retired') continue;
      const displayName = typeof model.display_name === 'string' ? model.display_name.trim() : '';
      const name = MODEL_NAME.test(displayName) && !displayName.includes(apiKey) ? displayName : model.id;
      const pricing = Object.hasOwn(MODEL_PRICING, model.id) ? MODEL_PRICING[model.id] : undefined;
      const capabilities = record(model.capabilities) ? model.capabilities : {};
      const serverTools = record(capabilities.server_tools) ? capabilities.server_tools : {};
      const explicitlyUnavailable = (entry: unknown) => record(entry) && entry.supported === false;
      const supported = Boolean(pricing?.supportsWebSearch && pricing.supportsStructuredOutputs)
        && !explicitlyUnavailable(capabilities.structured_outputs) && !explicitlyUnavailable(serverTools.web_search);
      models.set(model.id, { id: model.id, name, supported });
    }
    if (!page.has_more) return [...models.values()];
    if (!validId(page.last_id) || cursors.has(page.last_id)) throw invalidModelList();
    cursors.add(page.last_id);
    url.searchParams.set('after_id', page.last_id);
  }
  throw modelListError('Anthropic devolvió demasiadas páginas de modelos.');
}

function isJsonValue(value: unknown, parents: Set<object>): boolean {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value !== 'object' || parents.has(value)) return false;
  if (!Array.isArray(value) && ![Object.prototype, null].includes(Object.getPrototypeOf(value))) return false;
  parents.add(value);
  const children: unknown[] = Array.isArray(value) ? Array.from(value) : Object.values(value);
  const valid = children.every(child => isJsonValue(child, parents));
  parents.delete(value);
  return valid;
}

function snapshotOutputSchema(value: unknown): Record<string, unknown> {
  if (record(value)) {
    try {
      const schema = structuredClone(value);
      if (Object.keys(schema).length && isJsonValue(schema, new Set())) return schema;
    } catch { /* Reject non-JSON schema values before preflight. */ }
  }
  throw new ClaudeError('invalid_output_schema', 'Provide a non-empty JSON object as the Claude output schema.');
}

function isTokenCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function tokenCount(value: unknown, required = true): number {
  if (value === undefined && !required) return 0;
  if (!isTokenCount(value)) {
    throw new ClaudeError('invalid_usage', 'Claude did not return a valid, auditable token count.');
  }
  return value;
}

export function getModelPricing(model: string): Readonly<ModelPricing> {
  if (!Object.hasOwn(MODEL_PRICING, model)) {
    throw new ClaudeError('unpriced_model', 'This Claude model has no verified price in the local registry.');
  }
  return MODEL_PRICING[model];
}

export function getTokenRates(model: string, totalInputTokens: number): Readonly<TokenRates> {
  tokenCount(totalInputTokens);
  const pricing = getModelPricing(model);
  return pricing.longContext && totalInputTokens > pricing.longContext.aboveInputTokens ? pricing.longContext : pricing;
}

function usageParts(usage: Record<string, unknown>) {
  const input = tokenCount(usage.input_tokens);
  const output = tokenCount(usage.output_tokens);
  const read = tokenCount(usage.cache_read_input_tokens ?? undefined, false);
  const write = tokenCount(usage.cache_creation_input_tokens ?? undefined, false);
  let write5m = write;
  let write1h = 0;
  if (usage.cache_creation !== undefined && usage.cache_creation !== null) {
    if (!record(usage.cache_creation)) throw new ClaudeError('invalid_usage', 'Claude returned invalid cache usage.');
    write5m = tokenCount(usage.cache_creation.ephemeral_5m_input_tokens, false);
    write1h = tokenCount(usage.cache_creation.ephemeral_1h_input_tokens, false);
    if (write5m + write1h !== write) throw new ClaudeError('invalid_usage', 'Claude returned inconsistent cache usage.');
  }
  if (!Number.isSafeInteger(input + read + write)) throw new ClaudeError('invalid_usage', 'Claude returned invalid total usage.');
  return { input, output, read, write, write5m, write1h };
}

function tokenCost(model: string, usage: Record<string, unknown>): number {
  const p = usageParts(usage);
  const rates = getTokenRates(model, p.input + p.read + p.write);
  // output_tokens already includes billed thinking tokens. Do not add thinking_tokens.
  return (p.input * rates.inputPerMillion + p.output * rates.outputPerMillion
    + p.read * rates.cacheReadPerMillion + p.write5m * rates.cacheWrite5mPerMillion
    + p.write1h * rates.cacheWrite1hPerMillion) / 1_000_000;
}

/** Uses the response's usage, never a character/token heuristic or text length. */
export function calculateUsageCost(model: string, usage: Record<string, unknown>): number {
  getModelPricing(model);
  const totals = usageParts(usage);
  if (usage.speed != null && usage.speed !== 'standard') {
    throw new ClaudeError('unpriced_usage', 'Claude returned a pricing mode that is not enabled by this client.');
  }
  if (usage.service_tier != null && usage.service_tier !== 'standard') {
    throw new ClaudeError('unpriced_usage', 'Claude returned a service tier that is not enabled by this client.');
  }
  if (usage.inference_geo != null && usage.inference_geo !== 'global' && usage.inference_geo !== 'us') {
    throw new ClaudeError('unpriced_usage', 'Claude returned an unknown inference geography.');
  }
  let cost = tokenCost(model, usage);
  // Newer responses can report per-inference iterations. These replace, rather
  // than add to, top-level token totals, and preserve Haiku's per-prompt tier.
  if (usage.iterations != null) {
    if (!Array.isArray(usage.iterations) || !usage.iterations.length || !usage.iterations.every(record)) {
      throw new ClaudeError('invalid_usage', 'Claude returned invalid inference iterations.');
    }
    const sums = { input: 0, output: 0, read: 0, write: 0 };
    cost = 0;
    for (const iteration of usage.iterations) {
      const parts = usageParts(iteration);
      for (const key of ['input', 'output', 'read', 'write'] as const) sums[key] += parts[key];
      cost += tokenCost(model, iteration);
    }
    if (Object.keys(sums).some(key => sums[key as keyof typeof sums] !== totals[key as keyof typeof sums])) {
      throw new ClaudeError('invalid_usage', 'Claude returned inconsistent inference totals.');
    }
  }
  if (usage.inference_geo === 'us') cost *= 1.1;
  if (usage.server_tool_use !== undefined && usage.server_tool_use !== null) {
    if (!record(usage.server_tool_use)) throw new ClaudeError('invalid_usage', 'Claude returned invalid tool usage.');
    for (const [name, value] of Object.entries(usage.server_tool_use)) {
      const count = tokenCount(value);
      if (name === 'web_search_requests') cost += count * WEB_SEARCH_USD_PER_REQUEST;
      else if (count > 0) throw new ClaudeError('unpriced_usage', 'Claude returned an unpriced server tool charge.');
    }
  }
  if (!Number.isFinite(cost) || cost < 0) throw new ClaudeError('invalid_usage', 'Claude returned an invalid cost.');
  return cost;
}

export const MAX_WEB_SEARCH_USES = 5;

function isWebSearchUses(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= MAX_WEB_SEARCH_USES;
}

export function estimateMaxCost(input: {
  model: string; inputTokens: number; maxTokens: number; webSearch?: boolean; webSearchUses?: number;
  spentSearchUses?: number; safetyFactor?: number;
}): number {
  const pricing = getModelPricing(input.model);
  tokenCount(input.inputTokens);
  tokenCount(input.maxTokens);
  const safety = input.safetyFactor ?? 1.1;
  if (!Number.isFinite(safety) || safety < 1 || safety > 2) throw new ClaudeError('invalid_input', 'Invalid cost safety factor.');
  if (input.webSearchUses !== undefined && (!input.webSearch || !isWebSearchUses(input.webSearchUses))) {
    throw new ClaudeError('invalid_input', 'Invalid web search use count.');
  }
  const totalUses = input.webSearchUses ?? 1;
  const spent = input.spentSearchUses ?? 0;
  if (!Number.isSafeInteger(spent) || spent < 0 || (!input.webSearch && spent !== 0)) throw new ClaudeError('invalid_input', 'Invalid previous web search usage.');
  const uses = Math.max(0, totalUses - spent);
  const promptTokens = Math.ceil(input.inputTokens * safety) + 64;
  // One direct search can cause another model inference with an unbounded result.
  // Reserve the known prompt PLUS an entire context window, not a guessed snippet.
  // With N > 1 searches the prompt is re-read on every search iteration, so it is
  // reserved N + 1 times, still with one context window for results. This is a
  // generous bound, not an absolute one: the results of each search are billed
  // again on later iterations. If real usage exceeds it, complete() settles the
  // actual cost and stops through reservation_exceeded.
  const inputTokens = input.webSearch
    ? promptTokens * (uses > 1 ? uses + 1 : 1) + pricing.contextTokens : promptTokens;
  const rates = getTokenRates(input.model, inputTokens);
  return (inputTokens * rates.inputPerMillion + input.maxTokens * rates.outputPerMillion) / 1_000_000
    + (input.webSearch ? uses * WEB_SEARCH_USD_PER_REQUEST : 0);
}

export type Effort = 'low' | 'medium' | 'high';
const EFFORTS: readonly unknown[] = ['low', 'medium', 'high'];
// Haiku 4.5 rejects output_config.effort, so a requested effort is not sent to it.
const MODELS_WITHOUT_EFFORT: readonly string[] = ['claude-haiku-4-5', 'claude-haiku-4-5-20251001'];

/** A passage the web search tool returned. The model is never the source of citedText. */
export interface Citation { url: string; title: string; citedText: string; publishedAt?: number }

/** Counts across a full web-search turn, including pause_turn continuations. Never store raw response blocks. */
export interface CitationDiagnostics {
  /** Tool activity across the turn. Queries and error payloads never leave the client. */
  search?: { engine?: 'searxng'; requests: number; repeated: number; failed: number; hits: number };
  results: number;
  annotations: number;
  admitted: number;
  rejected: { type: number; url: number; empty: number; duplicate: number; limit: number; format: number };
}

export interface CompleteInput {
  /** Language for transport-specific JSON guidance. Never changes the source text. */
  responseLanguage?: 'en' | 'es';
  category: SpendCategory;
  model?: string;
  system: string;
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  maxTokens: number;
  purpose: string;
  webSearch?: boolean;
  /** Searches allowed in the turn, 1..5. Defaults to 1. Only valid with webSearch. */
  webSearchMaxUses?: number;
  directAnswer?: boolean;
  outputSchema?: Record<string, unknown>;
  /** Replaces the default effort (low for life and research on the 5.5 models). */
  effort?: Effort;
}

export interface CompleteResult {
  text: string;
  usage: Record<string, unknown>;
  costUsd: number;
  sources: Array<{ title: string; url: string }>;
  /** Web search citations in response order. Always empty without web search. */
  citations: Citation[];
  citationDiagnostics?: CitationDiagnostics;
}

type ReceiptCause = 'connection_error' | 'http_error' | 'unreadable_response' | 'missing_usage'
  | 'missing_web_search_usage' | 'invalid_usage' | 'unpriced_usage' | 'settlement_failed';

const STOP_REASONS = ['end_turn', 'stop_sequence', 'max_tokens', 'pause_turn', 'tool_use', 'refusal', 'model_context_window_exceeded'];
const BILLING_CONTENT_TYPES = ['text', 'thinking', 'redacted_thinking', 'server_tool_use', 'web_search_tool_result', 'tool_use'];

function knownValue(value: unknown, allowed: readonly string[]): string | undefined {
  return typeof value === 'string' && allowed.includes(value) ? value : undefined;
}

function providerRequestId(value: unknown): string | undefined {
  return typeof value === 'string' && /^req_[a-zA-Z0-9]{1,96}$/.test(value) ? value : undefined;
}

function recordedCounts(value: unknown, keys: readonly string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  if (!record(value)) return counts;
  for (const key of keys) {
    const count = value[key];
    if (isTokenCount(count)) counts[key] = count;
  }
  return counts;
}

function recordedTokenUsage(usage: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = recordedCounts(usage,
    ['input_tokens', 'output_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens']);
  for (const key of ['cache_creation_input_tokens', 'cache_read_input_tokens']) {
    if (usage[key] === null) result[key] = null;
  }
  if (record(usage.cache_creation)) {
    result.cache_creation = recordedCounts(usage.cache_creation, ['ephemeral_1h_input_tokens', 'ephemeral_5m_input_tokens']);
  } else if (usage.cache_creation === null) result.cache_creation = null;
  return result;
}

/** Persist only provider metadata with a fixed shape, even for malformed responses. */
function recordedUsage(usage: Record<string, unknown>): Record<string, unknown> {
  const result = recordedTokenUsage(usage);
  for (const [key, values] of [
    ['speed', ['standard', 'fast']], ['service_tier', ['standard', 'priority', 'batch']], ['inference_geo', ['global', 'us']],
  ] as const) {
    const value = usage[key] === null ? null : knownValue(usage[key], values);
    if (value !== undefined) result[key] = value;
  }
  if (record(usage.output_tokens_details)) {
    result.output_tokens_details = recordedCounts(usage.output_tokens_details, ['thinking_tokens']);
  } else if (usage.output_tokens_details === null) result.output_tokens_details = null;
  if (record(usage.server_tool_use)) {
    result.server_tool_use = recordedCounts(usage.server_tool_use, ['web_search_requests', 'web_fetch_requests']);
  } else if (usage.server_tool_use === null) result.server_tool_use = null;
  if (Array.isArray(usage.iterations)) {
    result.iterations = usage.iterations.slice(0, 16).filter(record).map(iteration => ({
      ...recordedTokenUsage(iteration), type: knownValue(iteration.type, ['message', 'compaction']),
    }));
  } else if (usage.iterations === null) result.iterations = null;
  return result;
}

function provesNoToolUse(result: Record<string, unknown>, usage: Record<string, unknown>): boolean {
  if (!knownValue(result.stop_reason, ['end_turn', 'stop_sequence', 'max_tokens', 'refusal', 'model_context_window_exceeded'])
    || (Array.isArray(usage.iterations) && usage.iterations.length > 1)
    || !Array.isArray(result.content) || result.content.length === 0) return false;
  return result.content.every(block => {
    if (!record(block)) return false;
    if (block.type === 'text') {
      return typeof block.text === 'string'
        && (block.citations == null || (Array.isArray(block.citations) && block.citations.length === 0));
    }
    if (block.type === 'thinking') return typeof block.thinking === 'string';
    return block.type === 'redacted_thinking' && typeof block.data === 'string';
  });
}

/** Web URL without credentials, or null. Non-web citations are ignored, not the completion. */
function webUrl(value: unknown): URL | null {
  if (typeof value !== 'string' || value.length > 4096) return null;
  try {
    const url = new URL(value);
    return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password ? url : null;
  } catch { return null; }
}

function sourcesFromContent(content: unknown[]): CompleteResult['sources'] {
  const result = new Map<string, { title: string; url: string }>();
  function visit(value: unknown, depth: number) {
    if (depth > 8 || result.size >= 100 || !record(value) || value.type === 'thinking' || value.type === 'redacted_thinking') return;
    if (value.type === 'web_search_result' || value.type === 'web_search_result_location') {
      const url = webUrl(value.url);
      if (url) result.set(url.href, { title: typeof value.title === 'string' ? value.title.slice(0, 500) : url.hostname, url: url.href });
    }
    for (const key of ['content', 'citations']) {
      if (Array.isArray(value[key])) for (const child of value[key]) visit(child, depth + 1);
    }
  }
  for (const block of content) visit(block, 0);
  return [...result.values()];
}

const MAX_CITATIONS = 200;
const MAX_CITED_TEXT = 1000;

/**
 * Citations of top-level text blocks only (web_search_result_location: url,
 * title, cited_text). cited_text is kept literal, only cut, so it stays a
 * substring of what the search tool returned.
 */
// Only explicit publication metadata. A crawl date or a relative page age
// cannot establish when someone experienced the problem.
function publicationDate(value: unknown): number | undefined {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d(?:T\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d))?$/.test(value)) return;
  const day = value.slice(0, 10), date = Date.parse(value);
  if (Number.isFinite(date) && date > 0 && date <= Date.now() && new Date(day).toISOString().slice(0,10) === day) return date;
}
function citationsFromContent(content: unknown[], results: number, requests: number) {
  const dates = new Map<string, number>();
  const search = { requests, repeated: 0, failed: 0, hits: 0 };
  const queries = new Set<string>();
  for (const block of content) {
    if (!record(block)) continue;
    if (block.type === 'server_tool_use' && block.name === 'web_search' && record(block.input) && typeof block.input.query === 'string') {
      const query = block.input.query.normalize('NFC').trim().toLowerCase().replace(/\s+/g, ' ');
      if (query && queries.has(query)) search.repeated++;
      if (query) queries.add(query);
    }
    if (block.type !== 'web_search_tool_result') continue;
    if (!Array.isArray(block.content)) {
      if (record(block.content) && block.content.type === 'web_search_tool_result_error') search.failed++;
      continue;
    }
    for (const hit of block.content) {
      if (!record(hit) || hit.type !== 'web_search_result') continue;
      search.hits++;
      const url = webUrl(hit.url), date = publicationDate(hit.published_at);
      if (url && date) dates.set(url.href, date);
    }
  }
  const result = new Map<string, Citation>();
  const rejected = { type: 0, url: 0, empty: 0, duplicate: 0, limit: 0, format: 0 };
  let annotations = 0;
  for (const block of content) {
    if (!record(block) || block.type !== 'text' || block.citations == null) continue;
    if (!Array.isArray(block.citations)) { annotations++; rejected.format++; continue; }
    for (const item of block.citations) {
      annotations++;
      if (result.size >= MAX_CITATIONS) { rejected.limit++; continue; }
      if (!record(item)) { rejected.format++; continue; }
      if (item.type !== 'web_search_result_location') { rejected.type++; continue; }
      if (typeof item.cited_text !== 'string' || !item.cited_text.trim()) { rejected.empty++; continue; }
      const url = webUrl(item.url);
      if (!url) { rejected.url++; continue; }
      let citedText = item.cited_text.slice(0, MAX_CITED_TEXT);
      // A cut may leave half a surrogate pair, which is not valid text.
      if (/[\uD800-\uDBFF]$/.test(citedText)) citedText = citedText.slice(0, -1);
      const title = typeof item.title === 'string' && item.title.trim() ? item.title.trim().slice(0, 500) : url.hostname;
      const key = JSON.stringify([url.href, citedText]);
      if (!citedText.trim()) { rejected.empty++; continue; }
      if (result.has(key)) { rejected.duplicate++; continue; }
      const publishedAt = publicationDate(item.published_at) ?? dates.get(url.href);
      result.set(key, { url: url.href, title, citedText, ...(publishedAt && { publishedAt }) });
    }
  }
  return {
    citations: [...result.values()],
    citationDiagnostics: { search, results, annotations, admitted: result.size, rejected },
  };
}

/** Continuations allowed after a pause_turn. Each one is another paid request with its own reservation. */
export const MAX_PAUSE_CONTINUATIONS = 2;

function validContent(content: unknown): content is Record<string, unknown>[] {
  return Array.isArray(content) && content.every(block => record(block));
}

function searchCount(usage: Record<string, unknown>): number {
  const count = record(usage.server_tool_use) ? usage.server_tool_use.web_search_requests : undefined;
  return isTokenCount(count) ? count : 0;
}

/** Token and search counts of a turn that took more than one request; a single request is returned as is. */
function combinedUsage(parts: Record<string, unknown>[]): Record<string, unknown> {
  if (parts.length === 1) return parts[0];
  const total: Record<string, unknown> = {};
  for (const key of ['input_tokens', 'output_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens']) {
    if (!parts.some(part => isTokenCount(part[key]))) continue;
    total[key] = parts.reduce((sum, part) => sum + (isTokenCount(part[key]) ? part[key] as number : 0), 0);
  }
  if (parts.some(part => record(part.server_tool_use))) {
    total.server_tool_use = { web_search_requests: parts.reduce((sum, part) => sum + searchCount(part), 0) };
  }
  total.pause_continuations = parts.length - 1;
  return total;
}

/** The ledger refused the reservation of a continuation. Its message is the ledger's own, in Spanish. */
class ReservationRefused extends Error {
  constructor(reason: unknown) {
    super(reason instanceof Error ? reason.message.slice(0, 200) : '');
    this.name = 'ReservationRefused';
  }
}

/** Why a continuation was not sent, in the panel's language. */
function continuationFailure(error: ReservationRefused | ClaudeError): string {
  if (error instanceof ReservationRefused) return error.message ? `el presupuesto no la admite (${error.message})` : 'el presupuesto no la admite';
  if (error.code === 'preflight_failed') return 'falló el conteo previo de tokens';
  if (error.code === 'context_limit') return 'el turno ya no cabe en el contexto del modelo';
  if (error.code === 'request_rejected') return `Claude rechazó la continuación (HTTP ${error.status ?? '?'})`;
  return 'error del cliente';
}

export class ClaudeClient {
  private getApiKey: () => string | null;
  private ledger: Ledger;
  private fetchImpl: typeof fetch;
  private shutdownSignal?: AbortSignal;
  private lifeModel: string;
  private researchModel: string;
  private timeoutMs: number;
  private structuredTimeoutMs: number;
  private searchStepMs: number;
  private idFactory: () => string;
  private safetyFactor: number;

  constructor(options: {
    getApiKey: () => string | null; ledger: Ledger; fetchImpl?: typeof fetch;
    lifeModel?: string; researchModel?: string; timeoutMs?: number; shutdownSignal?: AbortSignal;
    idFactory?: () => string; safetyFactor?: number;
  }) {
    this.getApiKey = options.getApiKey;
    this.ledger = options.ledger;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.shutdownSignal = options.shutdownSignal;
    this.lifeModel = options.lifeModel ?? DEFAULT_LIFE_MODEL;
    this.researchModel = options.researchModel ?? DEFAULT_RESEARCH_MODEL;
    this.timeoutMs = options.timeoutMs ?? 120_000;
    // A new structured grammar may take up to 180 seconds before inference.
    this.structuredTimeoutMs = options.timeoutMs ?? 210_000;
    // Each extra search is another fetch and inference inside the same request. A timeout leaves the
    // whole reservation pending, so multi-search calls wait 60 s more per search (at most 420 s).
    this.searchStepMs = options.timeoutMs === undefined ? 60_000 : 0;
    this.idFactory = options.idFactory ?? randomUUID;
    this.safetyFactor = options.safetyFactor ?? 1.1;
    if (!Number.isSafeInteger(this.timeoutMs) || this.timeoutMs < 1 || this.timeoutMs > 600_000
      || !Number.isFinite(this.safetyFactor) || this.safetyFactor < 1 || this.safetyFactor > 2) {
      throw new ClaudeError('invalid_input', 'Invalid Claude client limits.');
    }
    this.setModels(this.lifeModel, this.researchModel);
  }

  setModels(life: string, research: string): void {
    getModelPricing(life);
    getModelPricing(research);
    this.lifeModel = life;
    this.researchModel = research;
  }

  getModels(): { life: string; research: string } {
    return { life: this.lifeModel, research: this.researchModel };
  }

  private prepare(input: CompleteInput) {
    if (!input || !['life', 'research', 'margin'].includes(input.category)
      || typeof input.system !== 'string' || input.system.length > 200_000
      || typeof input.purpose !== 'string' || !input.purpose.trim() || input.purpose.length > 500
      || !Array.isArray(input.messages) || input.messages.length < 1 || input.messages.length > 128
      || input.messages.some(message => !message || !['user', 'assistant'].includes(message.role)
        || typeof message.content !== 'string' || !message.content.trim())
      || (input.webSearch !== undefined && typeof input.webSearch !== 'boolean')
      || (input.directAnswer !== undefined && typeof input.directAnswer !== 'boolean')
      || (input.webSearchMaxUses !== undefined && (input.webSearch !== true || !isWebSearchUses(input.webSearchMaxUses)))
      || (input.effort !== undefined && !EFFORTS.includes(input.effort))) {
      throw new ClaudeError('invalid_input', 'Invalid Claude completion input.');
    }
    const inputChars = input.system.length + input.messages.reduce((sum, message) => sum + message.content.length, 0);
    if (inputChars > 1_000_000) throw new ClaudeError('input_too_large', 'The Claude prompt exceeds the local size limit.');
    const model = input.model ?? (input.category === 'life' ? this.lifeModel : this.researchModel);
    const pricing = getModelPricing(model);
    if (!Number.isSafeInteger(input.maxTokens) || input.maxTokens < 1 || input.maxTokens > pricing.maxOutputTokens) {
      throw new ClaudeError('invalid_input', 'Invalid Claude output token limit.');
    }
    if (input.webSearch && !pricing.supportsWebSearch) {
      throw new ClaudeError('unsupported_tool', 'Web search is not verified for this model.');
    }
    let outputSchema: Record<string, unknown> | undefined;
    if (input.outputSchema !== undefined) {
      if (!pricing.supportsStructuredOutputs || input.webSearch || input.messages.at(-1)?.role === 'assistant') {
        throw new ClaudeError('unsupported_output_schema', 'Claude structured output requires a compatible model, a final user message and web search disabled.');
      }
      outputSchema = snapshotOutputSchema(input.outputSchema);
    }
    let key: string | null;
    try { key = this.getApiKey(); } catch { throw new ClaudeError('missing_api_key', 'The Claude API key is unavailable.'); }
    if (typeof key !== 'string' || !key.trim() || /[\r\n]/.test(key)) {
      throw new ClaudeError('missing_api_key', 'Configure a Claude API key before starting a paid cycle.');
    }
    // Snapshot input before the free await so later caller mutations cannot bypass preflight.
    const request: Record<string, unknown> = {
      model, system: input.system,
      messages: input.messages.map(message => ({ role: message.role, content: message.content })),
    };
    // These models think by default. Reduce effort for life and short research
    // reports, counting the same configuration that will be sent to Messages.
    const outputConfig: Record<string, unknown> = {};
    if (input.effort !== undefined) {
      if (!MODELS_WITHOUT_EFFORT.includes(model)) outputConfig.effort = input.effort;
    } else if ((input.category === 'life' || input.category === 'research')
      && (model === 'claude-haiku-5-5' || model === 'claude-sonnet-5-5')) {
      outputConfig.effort = 'low';
    }
    if (outputSchema) outputConfig.format = { type: 'json_schema', schema: outputSchema };
    if (Object.keys(outputConfig).length) request.output_config = outputConfig;
    if (input.directAnswer && input.category === 'life' && !input.webSearch) {
      if (model === 'claude-haiku-5-5') request.thinking = { type: 'disabled' };
      if (model === 'claude-sonnet-5-5') request.thinking = { type: 'between_tools' };
    }
    const webSearch = input.webSearch === true;
    const webSearchUses = input.webSearchMaxUses ?? 1;
    if (webSearch) request.tools = [{ type: 'web_search_20250305', name: 'web_search', max_uses: webSearchUses, blocked_domains: ['trustmrr.com','trustmmr.com'] }];
    const maxTokens = input.maxTokens;
    const category = input.category;
    const purpose = input.purpose;
    const headers = { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': ANTHROPIC_API_VERSION };
    return { headers, model, pricing, category, maxTokens, webSearch, structured: Boolean(outputSchema),
      request, purpose, webSearchUses, continuable: webSearch && input.messages.at(-1)?.role === 'user' };
  }

  /** Count the exact first request without reserving or generating a completion. */
  async quote(input: CompleteInput) {
    const prepared = this.prepare(input);
    const maxUsd = await this.quoteRequest(prepared, 0);
    return { category: prepared.category, model: prepared.model, maxUsd, scope: 'first_request' as const };
  }

  async complete(input: CompleteInput): Promise<CompleteResult> {
    const { request, purpose, webSearchUses, continuable, ...call } = this.prepare(input);
    const parts = [await this.paidRequest({ ...call, request, purpose, webSearchUses, spentSearchUses: 0, continuation: 0, priorCostUsd: 0 })];
    let last = parts[0];
    let costUsd = last.costUsd;
    // Every block of the turn, in order: the paused parts, then the final one.
    const blocks: Record<string, unknown>[] = [];
    // pause_turn only happens in a server tool loop. A turn that ends in an assistant message (a prefill)
    // is not continued: the paused content would have to be merged into it.
    while (last.result.stop_reason === 'pause_turn' && continuable && validContent(last.result.content)
      && parts.length <= MAX_PAUSE_CONTINUATIONS) {
      blocks.push(...last.result.content);
      // The paused turn goes back as the assistant message, with no new user message: the API resumes it.
      // The provider counts the whole turn against the original tool limit. Only the local reservation
      // subtracts successful searches already billed in previous requests.
      const usedSearches = parts.reduce((sum, part) => sum + searchCount(part.usage), 0);
      const continued = {
        ...request,
        messages: [...(request.messages as unknown[]), { role: 'assistant', content: [...blocks] }],
      };
      try {
        last = await this.paidRequest({ ...call, request: continued, purpose: `${purpose} (continuación ${parts.length})`,
          webSearchUses, spentSearchUses: usedSearches, continuation: parts.length, priorCostUsd: costUsd });
      } catch (error) {
        // An uncertain charge keeps its reservation pending, and an exceeded one must stop the cycle:
        // both already carry the cost recorded so far.
        // Any other failure (a settlement that could not be written, for instance) keeps its own error.
        if (!(error instanceof ReservationRefused) && !(error instanceof ClaudeError)) throw error;
        if (error instanceof ClaudeError && ['uncertain_charge', 'reservation_exceeded'].includes(error.code)) throw error;
        throw new ClaudeError('incomplete_response',
          `Claude interrumpió el turno de herramientas y no se pudo continuar: ${continuationFailure(error)}. Su consumo quedó registrado; el turno no se ha repetido.`,
          { reservationId: last.id, costUsd });
      }
      parts.push(last);
      costUsd += last.costUsd;
    }
    const { result } = last;
    if (result.stop_reason !== 'end_turn' && result.stop_reason !== 'stop_sequence') {
      throw new ClaudeError('incomplete_response',
        result.stop_reason === 'max_tokens' ? 'Claude agotó el límite de respuesta antes de terminar. Su consumo quedó registrado; el turno no se ha repetido.'
          : result.stop_reason === 'pause_turn' ? (parts.length > 1
            ? `Claude interrumpió el turno de herramientas y seguía sin terminar tras ${parts.length - 1} continuaciones. Su consumo quedó registrado; no se piden más.`
            : 'Claude interrumpió el turno de herramientas. Su consumo quedó registrado; no se ha solicitado una continuación.')
            : 'Claude no terminó una respuesta completa. Su consumo quedó registrado; el turno no se ha repetido.',
        { reservationId: last.id, costUsd });
    }
    if (!validContent(result.content)) {
      throw new ClaudeError('invalid_response', 'Claude returned invalid content; its cost was recorded.', { reservationId: last.id, costUsd });
    }
    blocks.push(...result.content);
    const text = blocks.filter(block => block.type === 'text' && typeof block.text === 'string').map(block => block.text).join('\n');
    if (!text.trim()) throw new ClaudeError('empty_response', 'Claude returned no response text; its cost was recorded.', { reservationId: last.id, costUsd });
    const sources = sourcesFromContent(blocks);
    const usage = combinedUsage(parts.map(part => part.usage));
    return {
      text, usage, costUsd, sources,
      ...(call.webSearch ? citationsFromContent(blocks, sources.length, searchCount(usage)) : { citations: [] }),
    };
  }

  private countInterrupted(): ClaudePreflightError {
    return new ClaudePreflightError(this.shutdownSignal?.aborted ? 'Assay se está cerrando' : COUNT_TIMEOUT);
  }

  private async waitToCount(ms: number, signal: AbortSignal): Promise<void> {
    try { await wait(ms, undefined, { signal }); }
    catch { throw this.countInterrupted(); }
  }

  private async requestTokenCount(body: string, headers: Record<string, string>, signal: AbortSignal): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      if (signal.aborted) throw this.countInterrupted();
      let response: Response;
      try {
        response = await this.fetchImpl('https://api.anthropic.com/v1/messages/count_tokens', {
          method: 'POST', headers, body, redirect: 'error', signal,
        });
      } catch {
        if (signal.aborted) throw this.countInterrupted();
        if (attempt > 0) throw new ClaudePreflightError('No se pudo conectar con Anthropic para contar los tokens. Inténtalo más tarde');
        await this.waitToCount(COUNT_RETRY_DELAY_MS, signal);
        continue;
      }
      if (response.ok) return response;
      void response.body?.cancel().catch(() => undefined);
      const delay = attempt === 0 ? countRetryDelay(response) : null;
      if (delay === null) throw new ClaudePreflightError(countRejection(response.status), { status: response.status });
      await this.waitToCount(delay, signal);
    }
  }

  private async quoteRequest(call: {
    request: Record<string, unknown>; headers: Record<string, string>; model: string; pricing: Readonly<ModelPricing>;
    maxTokens: number; webSearch: boolean; webSearchUses: number;
  }, spentSearchUses: number): Promise<number> {
    const { request, headers, model, pricing, maxTokens, webSearch, webSearchUses } = call;
    const timeout = AbortSignal.timeout(this.timeoutMs);
    const signal = this.shutdownSignal ? AbortSignal.any([timeout, this.shutdownSignal]) : timeout;
    const countResponse = await this.requestTokenCount(JSON.stringify(request), headers, signal);
    let inputTokens: number;
    try {
      const counted: unknown = await countResponse.json();
      if (signal.aborted) throw signal.reason;
      inputTokens = tokenCount(record(counted) ? counted.input_tokens : undefined);
    } catch {
      if (signal.aborted) throw this.countInterrupted();
      throw new ClaudePreflightError('Anthropic devolvió un conteo de tokens ilegible');
    }
    if (Math.ceil(inputTokens * this.safetyFactor) + 64 + maxTokens > pricing.contextTokens) {
      throw new ClaudeError('context_limit', 'The counted prompt and output exceed the model context limit.');
    }
    return estimateMaxCost({
      model, inputTokens, maxTokens, webSearch, ...(webSearch ? { webSearchUses, spentSearchUses } : {}), safetyFactor: this.safetyFactor,
    });
  }

  /**
   * One paid request: count the prompt, reserve its maximum, send and settle. Continuations
   * count on their own reservation and expose any previous confirmed spend if they stop.
   */
  private async paidRequest(call: {
    request: Record<string, unknown>; headers: Record<string, string>; model: string; pricing: Readonly<ModelPricing>;
    category: SpendCategory; purpose: string; maxTokens: number; webSearch: boolean; webSearchUses: number; spentSearchUses: number;
    structured: boolean; continuation: number; priorCostUsd: number;
  }): Promise<{ id: string; result: Record<string, unknown>; costUsd: number; usage: Record<string, unknown> }> {
    const { request, headers, model, category, purpose, maxTokens, webSearch, webSearchUses, spentSearchUses, priorCostUsd } = call;
    const prior = priorCostUsd > 0 ? { costUsd: priorCostUsd } : {};
    const maxUsd = await this.quoteRequest(call, spentSearchUses);
    if (this.shutdownSignal?.aborted) throw this.countInterrupted();
    const id = this.idFactory();
    // A synchronous reserve is the cycle/budget guard and must finish before fetch.
    try { this.ledger.reserve({ id, category, model, purpose, maxUsd, ...(this.ledger.markDispatched ? { trackDispatch: true } : {}) }); } catch (error) {
      // A first request keeps the ledger's own error; a refused continuation is reported with the turn's cost.
      if (call.continuation > 0) throw new ReservationRefused(error);
      throw error;
    }
    // A prepared reservation is still safe to release if the durable dispatch stamp fails.
    try { this.ledger.markDispatched?.(id); }
    catch {
      try { this.ledger.release(id); } catch { /* The next startup will recover the prepared reservation. */ }
      throw new ClaudePreflightError('Assay no pudo registrar el envío', { ...prior, reservationId: id });
    }
    let requestId: string | undefined;
    let httpStatus: number | undefined;
    const uncertain = (cause: ReceiptCause, message: string, result?: Record<string, unknown>): ClaudeError => {
      const receipt: Record<string, unknown> = { cause, model };
      if (requestId) receipt.requestId = requestId;
      if (httpStatus !== undefined) receipt.httpStatus = httpStatus;
      const stopReason = knownValue(result?.stop_reason, STOP_REASONS);
      if (stopReason) receipt.stopReason = stopReason;
      if (record(result?.usage)) receipt.usage = recordedUsage(result.usage);
      if (Array.isArray(result?.content)) {
        receipt.contentTypes = [...new Set(result.content.map(block =>
          (record(block) ? knownValue(block.type, BILLING_CONTENT_TYPES) : undefined) ?? 'other'))];
      }
      try { this.ledger.recordProviderReceipt?.(id, receipt); } catch {
        // The reservation already exists. A diagnostic write failure cannot
        // make an uncertain charge safe to release or retry.
      }
      return new ClaudeError('uncertain_charge', message, { reservationId: id, status: httpStatus, ...prior });
    };
    let response: Response;
    const deadline = AbortSignal.timeout(call.structured ? this.structuredTimeoutMs
      : this.timeoutMs + (webSearch && webSearchUses > 1 ? this.searchStepMs * webSearchUses : 0));
    try {
      response = await sendModelRequest(() => this.fetchImpl('https://api.anthropic.com/v1/messages', {
        method: 'POST', headers, body: JSON.stringify({ ...request, max_tokens: maxTokens, stream: false }),
        redirect: 'error', signal: deadline,
      }), deadline, this.shutdownSignal);
    } catch (error) {
      if (error instanceof NotSentError) {
        this.ledger.release(id);
        throw new ClaudeError('not_sent', 'No se pudo conectar. La petición no se envió.', { reservationId: id, ...prior });
      }
      throw uncertain('connection_error', 'Claude connection failed; the cost reservation remains pending for reconciliation.');
    }
    httpStatus = response.status;
    requestId = providerRequestId(response.headers.get('request-id'));
    if (requestId) {
      try { this.ledger.recordProviderHeader?.(id, { requestId, httpStatus, model }); }
      catch { /* Continue to settlement. A failure during this window leaves a recoverable dispatched reservation. */ }
    }
    if (!response.ok) {
      // Explicit pre-inference rejections are safe to release. No automatic retries.
      const rejected = [400, 401, 402, 403, 404, 413, 429].includes(response.status);
      if (rejected) {
        this.ledger.release(id);
        throw new ClaudeError('request_rejected', 'Claude rejected the request before inference.',
          { status: response.status, reservationId: id, ...prior });
      }
      if (!requestId) {
        try {
          const error: unknown = await response.json();
          if (record(error)) requestId = providerRequestId(error.request_id);
        } catch { /* The response may contain no readable request identifier. */ }
      }
      throw uncertain('http_error', 'Claude failed without confirmed usage; the cost reservation remains pending.');
    }
    let result: unknown;
    try { result = await response.json(); } catch {
      throw uncertain('unreadable_response', 'Claude returned unreadable usage; the cost reservation remains pending.');
    }
    if (!record(result)) {
      throw uncertain('missing_usage', 'Claude returned no usage; the cost reservation remains pending.');
    }
    requestId ??= providerRequestId(result.request_id);
    if (!record(result.usage)) {
      throw uncertain('missing_usage', 'Claude returned no usage; the cost reservation remains pending.', result);
    }
    const toolUsage = result.usage.server_tool_use;
    // Server tools appear as separate blocks. An absent counter is safe only
    // when the completed response shows there was no tool execution.
    if (webSearch && (toolUsage == null || (record(toolUsage) && toolUsage.web_search_requests === undefined))
      && !provesNoToolUse(result, result.usage)) {
      throw uncertain('missing_web_search_usage', 'Claude returned no confirmed search usage; the cost reservation remains pending.', result);
    }
    let costUsd: number;
    try {
      costUsd = calculateUsageCost(model, result.usage);
    } catch (error) {
      const cause = error instanceof ClaudeError && error.code === 'unpriced_usage' ? 'unpriced_usage' : 'invalid_usage';
      throw uncertain(cause, 'Claude usage cannot be priced safely; the cost reservation remains pending.', result);
    }
    const usage = recordedUsage(result.usage);
    try {
      this.ledger.settle(id, { actualUsd: costUsd, usage: {
        ...usage, model, stop_reason: knownValue(result.stop_reason, STOP_REASONS), request_id: requestId,
        ...(call.continuation > 0 ? { pause_continuation: call.continuation } : {}),
      } });
    } catch (error) {
      uncertain('settlement_failed', 'El proveedor devolvió un consumo que no se pudo liquidar.', result);
      throw error;
    }
    if (costUsd > maxUsd + 1e-12) {
      throw new ClaudeError('reservation_exceeded', 'Claude usage exceeded its reservation; actual cost was recorded and the cycle must stop.',
        { reservationId: id, costUsd: priorCostUsd + costUsd });
    }
    return { id, result, costUsd, usage };
  }
}
