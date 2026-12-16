// SQLite store for real signals. Its tables live next to world_snapshot and the
// ledger but never touch them. Every statement is prepared; nothing external is
// interpolated into SQL.
import { randomUUID } from 'node:crypto';
import { distinctOrigins, publicationWindows } from '../../public/validation.js';
import { statementKey } from './statement.ts';
import { termsOf } from './resemblance.ts';
import { CLASSIFICATION_VERSION, field, oppositeSteps } from './cluster.ts';
import { DEFAULT_EXTRACT_MODEL } from './extract.ts';
import { CLASSIFICATION_SCHEMA, REVIEW_ROWS, buildClassificationPlan, classificationConcern, classificationInput, matchesReview, reviewReason } from './classification.ts';
import type { ClassificationContext, ClassificationPhase, ClassificationScope, ReviewRow } from './classification.ts';
import { SOURCE_LIMITS, appStoreRotationKey, appStoreTermRotationKey, isDiscourseFeed, isPublicRepo, publicPage, publicRotationKey, stackQueryRotationKey, webOrigin, webQuoteId } from './sources.ts';
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import { DEFAULT_NICHES, DEFAULT_NICHES_VERSION, RETIRED_DEFAULT_NICHES } from './niches.ts';
import {
  ITEM_TEXT_MAX, MIN_INDEPENDENT_SIGNALS, NATURE_MAX_ATTEMPTS, NATURE_REASON_MAX, PROBLEM_NATURES, PROBLEM_SOLVERS, QUOTE_MAX, QUOTE_MIN, SIGNAL_FREQUENCIES,
  SIGNAL_KINDS, SIGNAL_RUN_KINDS, SIGNAL_SOURCES, STACK_CURSOR_PREFIX, SignalInputError, mergePairKey, parseStackQuery, researchPriority, sourceGradeOf, stackQuestionRef,
} from './types.ts';
import type {
  Cluster, ClusterMerge, ClusterMergeView, ClusterQuery, ClusterTab, DefaultNichesPlan, MergeMember, NatureSource, Niche, NicheInput, NicheSeed, ProblemNature, ProblemSolver, RawItem,
  RawItemDraft, RawItemStatus, Signal, SignalDraft, SignalOverview, SignalRun, SignalRunKind, SignalRunStatus, SignalSource,
} from './types.ts';

// The CHECK on `source` lists every known source. SQLite cannot alter a constraint, so a database created with
// a shorter list has these two tables rebuilt by the migration: body, columns and indexes are defined once here
// and used both to create the tables and to rebuild them.
const SOURCE_CHECK = `CHECK (source IN (${SIGNAL_SOURCES.map(source => `'${source}'`).join(', ')}))`;
const SOURCE_TABLES = Object.freeze({
  signal_raw_items: Object.freeze({
    columns: Object.freeze(['id', 'source', 'external_id', 'niche_id', 'url', 'origin_key', 'title', 'text', 'rating', 'published_at', 'fetched_at', 'status']),
    body: `(
    id TEXT PRIMARY KEY,
    source TEXT NOT NULL ${SOURCE_CHECK},
    external_id TEXT NOT NULL,
    niche_id TEXT NOT NULL,
    url TEXT NOT NULL,
    origin_key TEXT NOT NULL,
    title TEXT NOT NULL,
    text TEXT NOT NULL,
    rating INTEGER CHECK (rating IS NULL OR rating BETWEEN 1 AND 5),
    published_at INTEGER,
    fetched_at INTEGER NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('new', 'extracted', 'irrelevant', 'error')),
    UNIQUE (source, external_id)
  )`,
    indexes: `CREATE INDEX IF NOT EXISTS signal_raw_items_niche_status ON signal_raw_items (niche_id, status, fetched_at);
  CREATE INDEX IF NOT EXISTS signal_raw_items_status ON signal_raw_items (status);`,
  }),
  signal_signals: Object.freeze({
    columns: Object.freeze(['id', 'item_id', 'niche_id', 'source', 'url', 'origin_key', 'published_at', 'kind', 'problem', 'who', 'current_tool',
      'failure_mode', 'workaround', 'frequency', 'intensity', 'quote', 'verification', 'cluster_id', 'created_at']),
    body: `(
    id TEXT PRIMARY KEY,
    item_id TEXT NOT NULL UNIQUE,
    niche_id TEXT NOT NULL,
    source TEXT NOT NULL ${SOURCE_CHECK},
    url TEXT NOT NULL,
    origin_key TEXT NOT NULL,
    published_at INTEGER,
    kind TEXT NOT NULL CHECK (kind IN ('complaint', 'request', 'workaround')),
    problem TEXT NOT NULL,
    who TEXT NOT NULL,
    current_tool TEXT NOT NULL,
    failure_mode TEXT NOT NULL,
    workaround TEXT NOT NULL,
    frequency TEXT NOT NULL CHECK (frequency IN ('daily', 'weekly', 'monthly', 'occasional', 'unknown')),
    intensity INTEGER NOT NULL CHECK (intensity BETWEEN 1 AND 5),
    quote TEXT NOT NULL,
    verification TEXT NOT NULL CHECK (verification IN ('verbatim', 'cited')),
    cluster_id TEXT,
    created_at INTEGER NOT NULL
  )`,
    indexes: `CREATE INDEX IF NOT EXISTS signal_signals_niche_cluster ON signal_signals (niche_id, cluster_id);
  CREATE INDEX IF NOT EXISTS signal_signals_cluster ON signal_signals (cluster_id, intensity);`,
  }),
});

/** Signal tables whose CHECK on `source` misses a known source, so the migration has to rebuild them. */
export function outdatedSourceTables(db: DatabaseSync): (keyof typeof SOURCE_TABLES)[] {
  return (Object.keys(SOURCE_TABLES) as (keyof typeof SOURCE_TABLES)[]).filter(table => {
    const definition = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get(table)?.sql;
    return typeof definition === 'string' && !SIGNAL_SOURCES.every(source => definition.includes(`'${source}'`));
  });
}

const SCHEMA = CLASSIFICATION_SCHEMA + `
  CREATE TABLE IF NOT EXISTS signal_niches (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    language TEXT NOT NULL CHECK (language IN ('es', 'en')),
    country TEXT NOT NULL,
    app_store_terms TEXT NOT NULL,
    app_store_ids TEXT NOT NULL,
    hn_queries TEXT NOT NULL,
    web_queries TEXT NOT NULL,
    enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS signal_raw_items ${SOURCE_TABLES.signal_raw_items.body};
  ${SOURCE_TABLES.signal_raw_items.indexes}
  CREATE TABLE IF NOT EXISTS signal_signals ${SOURCE_TABLES.signal_signals.body};
  ${SOURCE_TABLES.signal_signals.indexes}
  CREATE TABLE IF NOT EXISTS signal_clusters (
    id TEXT PRIMARY KEY,
    niche_id TEXT NOT NULL,
    semantic_key TEXT NOT NULL,
    title TEXT NOT NULL,
    problem TEXT NOT NULL,
    opportunity_id TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE (niche_id, semantic_key)
  );
  CREATE INDEX IF NOT EXISTS signal_clusters_niche ON signal_clusters (niche_id, updated_at);
  CREATE TABLE IF NOT EXISTS signal_runs (
    id TEXT PRIMARY KEY,
    started_at INTEGER NOT NULL,
    finished_at INTEGER NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('completed', 'stopped', 'failed')),
    summary TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS signal_runs_finished ON signal_runs (finished_at);
  CREATE TABLE IF NOT EXISTS signal_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS signal_card_sync (
    cluster_id TEXT PRIMARY KEY,
    marked_at INTEGER NOT NULL
  );
  -- One row per union of related problems. members is the JSON of every problem as it was right before, with the
  -- signals each one held: what «Separar» needs to bring them back whole. A separated union keeps its row
  -- (undone_at set, signal lists emptied) so the same problems are not united again on their own.
  CREATE TABLE IF NOT EXISTS signal_cluster_merges (
    id TEXT PRIMARY KEY,
    niche_id TEXT NOT NULL,
    survivor_id TEXT NOT NULL,
    title TEXT NOT NULL,
    problem TEXT NOT NULL,
    solution TEXT NOT NULL,
    reason TEXT NOT NULL,
    members TEXT NOT NULL,
    retitled INTEGER NOT NULL CHECK (retitled IN (0, 1)),
    run_id TEXT,
    created_at INTEGER NOT NULL,
    undone_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS signal_cluster_merges_survivor ON signal_cluster_merges (survivor_id, undone_at);
  CREATE INDEX IF NOT EXISTS signal_cluster_merges_niche ON signal_cluster_merges (niche_id, undone_at);
  -- Signals grouping read and left out on purpose: they name no concrete job. A row here keeps the signal out of
  -- the next grouping call. A table of its own, so signal_signals keeps the columns its rebuild expects.
  CREATE TABLE IF NOT EXISTS signal_cluster_skips (
    signal_id TEXT PRIMARY KEY,
    niche_id TEXT NOT NULL,
    skipped_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS signal_cluster_skips_niche ON signal_cluster_skips (niche_id);
  CREATE TABLE IF NOT EXISTS signal_item_observations (
    item_id TEXT NOT NULL,
    niche_id TEXT NOT NULL,
    first_seen_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL,
    PRIMARY KEY (item_id, niche_id)
  );
  CREATE INDEX IF NOT EXISTS signal_item_observations_niche_seen ON signal_item_observations (niche_id, last_seen_at);
  INSERT OR IGNORE INTO signal_item_observations (item_id, niche_id, first_seen_at, last_seen_at)
    SELECT id, niche_id, fetched_at, fetched_at FROM signal_raw_items;
`;

// Columns added after the first real database existed. SQLite has no ADD COLUMN IF NOT EXISTS,
// so the constructor adds whichever are missing; a new database gets them the same way.
const ADDED_COLUMNS: readonly (readonly [string, readonly (readonly [string, string])[]])[] = Object.freeze([
  // Every niche stored before Reddit or Stack Exchange were sources has no queries for them: the default says so.
  ['signal_niches', [
    ['reddit_queries', "TEXT NOT NULL DEFAULT '[]'"],
    ['stack_queries', "TEXT NOT NULL DEFAULT '[]'"],
    ['github_repos', "TEXT NOT NULL DEFAULT '[]'"],
    ['discourse_feeds', "TEXT NOT NULL DEFAULT '[]'"],
  ]],
  ['signal_clusters', [
    ['nature', 'TEXT'],
    ['captive', 'INTEGER NOT NULL DEFAULT 0'],
    ['nature_source', 'TEXT'],
    ['automatic_nature', 'TEXT'],
    ['classification_hash', 'TEXT'],
    ['nature_reason', "TEXT NOT NULL DEFAULT ''"],
    ['nature_attempts', 'INTEGER NOT NULL DEFAULT 0'],
    // Third version of the rules: who can solve it. NULL is "nobody has decided", which every row stored before is.
    ['solver', "TEXT CHECK (solver IS NULL OR solver IN ('third_party', 'owner_only'))"],
  ]],
  // Every run stored before reclassification existed was a search: the default says so.
  ['signal_runs', [
    ['kind', "TEXT NOT NULL DEFAULT 'search'"],
    ['held_ids', 'TEXT'],
  ]],
] as const);

const MAX_NICHES = 40;
const MAX_TERMS = 8;
const MAX_APP_IDS = 10;
const MAX_BATCH = 2000;
const MAX_RUNS_KEPT = 200;
const MAX_SUMMARY_BYTES = 64_000;
// Original problems one problem may stand for, in one union or through several made one after another: far above
// what one product of a solo developer solves at once. It is what keeps a problem that grows a little in every
// search from ending up as a general topic.
const MAX_MERGE_MEMBERS = 12;
const RUN_KINDS_TEXT = 'Usa search, reclassify o merge.';
const CLUSTER_SIGNALS_SHOWN = 8;
// The panel pages the list itself; this only bounds the answer. `clusterTotals` carries the real counts.
const OVERVIEW_CLUSTERS = 1000;
// Shorter fragments are too generic to tell that two texts are the same statement.
const SAME_STATEMENT_MIN = 40;
const SEEDED_SETTING = 'niches.seeded';
// The version of the default list this database was seeded with or adopted.
const DEFAULTS_SETTING = 'niches.defaults';
const ITEM_STATUSES: readonly RawItemStatus[] = ['new', 'extracted', 'irrelevant', 'error'];
const RUN_STATUSES: readonly SignalRunStatus[] = ['completed', 'stopped', 'failed'];
// Control characters other than tab and newline are never legitimate in stored text.
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/;
const CONTROL_OR_BREAK = /[\u0000-\u001F\u007F-\u009F]/;
const SIGNAL_ORDER = 'intensity DESC, (published_at IS NULL) ASC, published_at DESC, created_at DESC, id ASC';
/**
 * researchPriority() as SQL over the alias `c`: 0 high, 1 medium, 2 low. It reads the stored values the way
 * toCluster does: what only its owner can fix is low whatever else it is, an unknown nature is unclassified,
 * which is medium, and only captive = 1 counts as captive. A test checks it against the function for every combination.
 */
export const RESEARCH_PRIORITY_RANK_SQL = `(CASE
    WHEN c.solver = 'owner_only' THEN 2
    WHEN c.nature = 'covered' THEN 2
    WHEN c.nature = 'unmet_need' THEN 0
    WHEN c.nature = 'missing_feature' THEN CASE WHEN c.captive = 1 THEN 0 ELSE 1 END
    WHEN c.nature IN ('app_defect', 'pricing') THEN CASE WHEN c.captive = 1 THEN 1 ELSE 2 END
    ELSE 1 END)`;
// A review of an app that "asks" is asking the maker of that app for a button or a feature, not for a tool that
// does not exist: it is not proof of demand, so App Store requests are left out of `request_count`.
const DEMAND = "(s.kind = 'workaround' OR (s.kind = 'request' AND s.source <> 'app_store'))";
// Preserve each stored source and URL. Only syndicated web passages can
// reduce the distinct count. Native reviews stay in SQLite's fast path.
function countOrigins(condition = '1'): string {
  const longWeb = `WHERE (${condition}) AND s.source = 'web_scout' AND length(s.quote) >= 80`;
  return `COUNT(DISTINCT s.origin_key) FILTER (WHERE ${condition})
    - CASE WHEN COUNT(*) FILTER (${longWeb}) > 1 THEN assay_repeated_origins(
      json_group_array(json_object('originKey',s.origin_key,'quote',s.quote,'source',s.source)) FILTER (${longWeb})
    ) ELSE 0 END`;
}

const CLUSTER_SELECT = `
  SELECT c.*,
    (SELECT COUNT(*) FROM signal_signals s WHERE s.cluster_id = c.id) AS signal_count,
    (SELECT ${countOrigins()} FROM signal_signals s WHERE s.cluster_id = c.id AND s.url <> '') AS independent_origins,
    (SELECT ${countOrigins()} FROM signal_signals s WHERE s.cluster_id = c.id AND s.url <> '' AND ${DEMAND}) AS demand_count,
    (SELECT ${countOrigins()} FROM signal_signals s WHERE s.cluster_id = c.id AND s.url <> '' AND s.kind = 'request' AND s.source <> 'app_store') AS request_count,
    (SELECT ${countOrigins()} FROM signal_signals s WHERE s.cluster_id = c.id AND s.url <> '' AND s.kind = 'workaround') AS workaround_count,
    (SELECT COUNT(*) FROM signal_signals s WHERE s.cluster_id = c.id AND s.url <> '' AND s.kind = 'request' AND s.source <> 'app_store') AS request_quotes,
    (SELECT COUNT(*) FROM signal_signals s WHERE s.cluster_id = c.id AND s.url <> '' AND s.kind = 'workaround') AS workaround_quotes
  FROM signal_clusters c`;
const CLUSTER_DEMAND_SELECT = `SELECT demand.*, n.name AS niche_name
  FROM (${CLUSTER_SELECT}) AS demand LEFT JOIN signal_niches n ON n.id = demand.niche_id`;
const CLUSTER_PANEL_SELECT = CLUSTER_SELECT.replace('SELECT c.*,', `SELECT c.*, ${RESEARCH_PRIORITY_RANK_SQL} AS priority,`);
/** Order the list by the measure shown in its evidence bar, with stable ties. */
const CLUSTER_PANEL_ORDER = 'independent_origins DESC, priority ASC, demand_count DESC, updated_at DESC, id ASC';
const searchText = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

type Row = Record<string, any>;

function fail(message: string): never {
  throw new SignalInputError(message);
}

function line(value: unknown, label: string, minimum: number, maximum: number): string {
  if (typeof value !== 'string' || CONTROL_OR_BREAK.test(value)) fail(`${label}: se requiere texto de una sola línea.`);
  const text = (value as string).trim();
  if (text.length < minimum || text.length > maximum) fail(`${label}: debe tener entre ${minimum} y ${maximum} caracteres.`);
  return text;
}

function block(value: unknown, label: string, minimum: number, maximum: number): string {
  if (typeof value !== 'string' || CONTROL.test(value)) fail(`${label}: se requiere texto sin caracteres de control.`);
  const text = value as string;
  if (text.trim().length < minimum || text.length > maximum) fail(`${label}: debe tener entre ${minimum} y ${maximum} caracteres.`);
  return text;
}

function identifier(value: unknown, label: string): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/.test(value)) fail(`${label}: identificador inválido.`);
  return value as string;
}

function timestamp(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) fail(`${label}: fecha inválida.`);
  return value as number;
}

function optionalTimestamp(value: unknown, label: string): number | null {
  return value === undefined || value === null ? null : timestamp(value, label);
}

/** http(s) only, no credentials. Returns the normalised href. */
export function httpUrl(value: unknown, label = 'URL'): string {
  if (typeof value !== 'string' || value.length > 2048 || CONTROL_OR_BREAK.test(value)) fail(`${label}: dirección inválida.`);
  let url: URL;
  try { url = new URL(value as string); } catch { return fail(`${label}: dirección inválida.`); }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || !url.hostname) {
    fail(`${label}: solo se admiten direcciones http o https sin credenciales.`);
  }
  if (url.href.length > 2048) fail(`${label}: dirección demasiado larga.`);
  return url.href;
}

function stringList(value: unknown, label: string, maxItems: number, pattern?: RegExp): string[] {
  if (!Array.isArray(value)) fail(`${label}: se requiere una lista.`);
  const list = value as unknown[];
  if (list.length > maxItems) fail(`${label}: admite como máximo ${maxItems} elementos.`);
  const seen = new Map<string, string>();
  for (const entry of list) {
    const text = line(entry, label, 2, 120);
    if (pattern && !pattern.test(text)) fail(`${label}: «${text.slice(0, 40)}» no tiene un formato válido.`);
    if (!seen.has(text.toLowerCase())) seen.set(text.toLowerCase(), text);
  }
  return [...seen.values()];
}

function slug(value: string): string {
  return value.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48).replace(/-+$/g, '');
}

function parseList(value: unknown): string[] {
  try {
    const parsed: unknown = JSON.parse(String(value));
    return Array.isArray(parsed) ? parsed.filter((entry): entry is string => typeof entry === 'string') : [];
  } catch { return []; }
}

function toNiche(row: Row): Niche {
  return {
    id: row.id, name: row.name, description: row.description, language: row.language, country: row.country,
    appStoreTerms: parseList(row.app_store_terms), appStoreIds: parseList(row.app_store_ids),
    hnQueries: parseList(row.hn_queries), webQueries: parseList(row.web_queries), redditQueries: parseList(row.reddit_queries),
    stackQueries: parseList(row.stack_queries), githubRepos: parseList(row.github_repos), discourseFeeds: parseList(row.discourse_feeds),
    enabled: row.enabled === 1, createdAt: Number(row.created_at), updatedAt: Number(row.updated_at),
  };
}

/** True when the stored niche already is this default: same name, description, language, country and queries. */
function sameDefinition(niche: Niche, seed: NicheSeed): boolean {
  const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((entry, index) => entry === b[index]);
  return niche.name === seed.name && niche.description === seed.description && niche.language === seed.language && niche.country === seed.country
    && same(niche.appStoreTerms, seed.appStoreTerms) && same(niche.appStoreIds, seed.appStoreIds) && same(niche.hnQueries, seed.hnQueries)
    && same(niche.webQueries, seed.webQueries) && same(niche.redditQueries, seed.redditQueries) && same(niche.stackQueries, seed.stackQueries)
    && same(niche.githubRepos ?? [], seed.githubRepos ?? []) && same(niche.discourseFeeds ?? [], seed.discourseFeeds ?? []);
}

function toItem(row: Row): RawItem {
  const item: RawItem = {
    id: row.id, source: row.source, externalId: row.external_id, nicheId: row.niche_id, url: row.url,
    originKey: row.origin_key, title: row.title, text: row.text, fetchedAt: Number(row.fetched_at), status: row.status,
  };
  if (row.rating !== null) item.rating = Number(row.rating);
  if (row.published_at !== null) item.publishedAt = Number(row.published_at);
  return item;
}

function toSignal(row: Row): Signal {
  const signal: Signal = {
    id: row.id, itemId: row.item_id, nicheId: row.niche_id, source: row.source, url: row.url, originKey: row.origin_key,
    kind: row.kind, problem: row.problem, who: row.who, currentTool: row.current_tool, failureMode: row.failure_mode,
    workaround: row.workaround, frequency: row.frequency, intensity: Number(row.intensity) as Signal['intensity'],
    quote: row.quote, verification: row.verification, clusterId: row.cluster_id ?? null, createdAt: Number(row.created_at),
  };
  if (row.published_at !== null) signal.publishedAt = Number(row.published_at);
  return signal;
}

function quoteRevision(cluster: Cluster): string {
  return `${cluster.updatedAt}:${cluster.signalCount}`;
}

function toCluster(row: Row): Cluster {
  // Stored values are checked on the way out too: an unknown one reads as unclassified.
  const nature: ProblemNature | null = PROBLEM_NATURES.includes(row.nature) ? row.nature : null;
  const captive = Number(row.captive) === 1;
  const solver: ProblemSolver | null = PROBLEM_SOLVERS.includes(row.solver) ? row.solver : null;
  const attempts = Number(row.nature_attempts);
  const natureAttempts = Number.isSafeInteger(attempts) && attempts > 0 ? attempts : 0;
  return {
    id: row.id, nicheId: row.niche_id, semanticKey: row.semantic_key, title: row.title, problem: row.problem,
    opportunityId: row.opportunity_id ?? null, signalCount: Number(row.signal_count),
    independentOrigins: Number(row.independent_origins), createdAt: Number(row.created_at), updatedAt: Number(row.updated_at),
    nature, captive, natureSource: row.nature_source === 'model' || row.nature_source === 'owner' ? row.nature_source : null,
    natureReason: typeof row.nature_reason === 'string' ? row.nature_reason : '',
    solver, demandCount: Number(row.demand_count) || 0, requestCount: Number(row.request_count) || 0, workaroundCount: Number(row.workaround_count) || 0,
    requestQuotes: Number(row.request_quotes) || 0, workaroundQuotes: Number(row.workaround_quotes) || 0,
    researchPriority: researchPriority(nature, captive, solver),
    natureAttempts, natureStalled: nature === null && natureAttempts >= NATURE_MAX_ATTEMPTS,
  };
}

function toClusterDemand(row: Row, merges: ReturnType<typeof mergeSummary>[]) {
  const { demandCount, requestCount, workaroundCount, requestQuotes, workaroundQuotes, natureSource, solver, signalCount, independentOrigins } = toCluster(row);
  const nicheName = typeof row.niche_name === 'string' ? row.niche_name : undefined;
  return { nicheName, demandCount, requestCount, workaroundCount, requestQuotes, workaroundQuotes, natureSource, solver, signalCount, independentOrigins, merges };
}

function toRun(row: Row): SignalRun {
  let summary: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(row.summary);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) summary = parsed as Record<string, unknown>;
  } catch { /* A damaged summary must not hide the run itself. */ }
  // Same care as toCluster: a kind nobody could have written through the store reads as a search.
  const kind: SignalRunKind = row.kind === 'reclassify' || row.kind === 'merge' ? row.kind : 'search';
  if (row.held_ids) {
    try { summary.lowPriorityHeldIds = JSON.parse(String(row.held_ids)); } catch { /* Older runs have no list. */ }
  }
  return { id: row.id, kind, startedAt: Number(row.started_at), finishedAt: Number(row.finished_at), status: row.status, summary };
}

/** A stored member read back with the same care as a cluster: anything unknown reads as its neutral value. */
function toMember(value: unknown): MergeMember | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const entry = value as Row;
  if (typeof entry.id !== 'string' || !entry.id || typeof entry.semanticKey !== 'string' || typeof entry.title !== 'string' || typeof entry.problem !== 'string') return null;
  const whole = (given: unknown) => { const number = Number(given); return Number.isSafeInteger(number) && number > 0 ? number : 0; };
  return {
    id: entry.id, semanticKey: entry.semanticKey, title: entry.title, problem: entry.problem,
    opportunityId: typeof entry.opportunityId === 'string' && entry.opportunityId ? entry.opportunityId : null,
    createdAt: whole(entry.createdAt), updatedAt: whole(entry.updatedAt),
    nature: PROBLEM_NATURES.includes(entry.nature) ? entry.nature : null, captive: entry.captive === true,
    natureSource: entry.natureSource === 'model' || entry.natureSource === 'owner' ? entry.natureSource : null,
    natureReason: typeof entry.natureReason === 'string' ? entry.natureReason : '', natureAttempts: whole(entry.natureAttempts),
    solver: PROBLEM_SOLVERS.includes(entry.solver) ? entry.solver : null,
    signalIds: Array.isArray(entry.signalIds) ? entry.signalIds.filter((id: unknown): id is string => typeof id === 'string') : [],
    signalCount: whole(entry.signalCount), independentOrigins: whole(entry.independentOrigins), survivor: entry.survivor === true,
  };
}

function toMerge(row: Row): ClusterMerge {
  let members: MergeMember[] = [];
  try {
    const parsed: unknown = JSON.parse(String(row.members));
    if (Array.isArray(parsed)) members = parsed.map(toMember).filter((member): member is MergeMember => member !== null);
  } catch { /* A damaged list must not hide the union itself; it then cannot be separated, and says so. */ }
  return {
    id: row.id, nicheId: row.niche_id, survivorId: row.survivor_id, title: row.title, problem: row.problem, solution: row.solution,
    reason: row.reason, members, retitled: Number(row.retitled) === 1, runId: typeof row.run_id === 'string' ? row.run_id : null,
    createdAt: Number(row.created_at), undoneAt: row.undone_at === null || row.undone_at === undefined ? null : Number(row.undone_at),
  };
}

function toMergeView(merge: ClusterMerge): ClusterMergeView {
  return { ...merge, members: merge.members.map(({ signalIds: _signalIds, ...member }) => member) };
}

function mergeSummary(merge: ClusterMerge) {
  return { id: merge.id, solution: merge.solution, members: merge.members.map(({ survivor }) => ({ survivor })) };
}

export class SignalStore {
  private db: DatabaseSync;
  private now: () => number;
  private statements = new Map<string, StatementSync>();

  constructor(db: DatabaseSync, options: { now?: () => number } = {}) {
    if (!db || typeof db.prepare !== 'function' || typeof db.exec !== 'function') {
      throw new Error('El almacén de señales necesita una base SQLite abierta.');
    }
    if (options.now !== undefined && typeof options.now !== 'function') throw new Error('El reloj del almacén de señales debe ser una función.');
    this.db = db;
    this.now = options.now ?? Date.now;
    this.db.exec(SCHEMA);
    this.migrate();
    this.db.function('assay_search_text', { deterministic: true }, value => searchText(String(value ?? '')));
    this.db.function('assay_repeated_origins', { deterministic: true }, raw => {
      const items = JSON.parse(String(raw)) as { originKey: string; source: string; quote: string }[];
      return new Set(items.map(item => item.originKey)).size - distinctOrigins(items);
    });
    this.baselineClassifications();
  }

  // Idempotent. Each ALTER is atomic and only adds a column, so existing rows keep
  // every value and an interrupted migration is completed by the next start. A CHECK
  // on an added column is tested against the stored rows; NULL, their value, passes it.
  private migrate(): void {
    for (const [table, columns] of ADDED_COLUMNS) {
      const present = new Set(this.db.prepare(`PRAGMA table_info(${table})`).all().map(row => String(row.name)));
      for (const [name, definition] of columns) {
        if (!present.has(name)) this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
      }
    }
    this.migrateSourceChecks();
    // A linked paste and the web scout refer to the same page. Upgrade older generated
    // keys in place, keeping both items, their provenance, and every quote ID intact.
    const manual = this.sql("SELECT id, url, origin_key FROM signal_raw_items WHERE source = 'manual' AND url <> '' AND origin_key LIKE 'manual:%'").all();
    if (manual.length) this.transaction(() => {
      for (const item of manual) {
        if (!/^manual:[0-9a-f]{64}$/.test(String(item.origin_key))) continue;
        let origin: string;
        try { origin = webOrigin(new URL(String(item.url))); } catch { continue; }
        this.updateItemSource(String(item.id), String(item.url), origin);
        // Earlier scouts sometimes borrowed the old manual key from the paste.
        for (const quote of this.sql("SELECT id, url FROM signal_raw_items WHERE source = 'web_scout' AND origin_key = ?").all(item.origin_key)) {
          this.updateItemSource(String(quote.id), String(quote.url), origin);
        }
      }
    });
    // Older runs could count a pasted or scouted page separately from its
    // author, depending on which collector reached the page first.
    const pages = this.sql(`SELECT id, niche_id, url FROM signal_raw_items
      WHERE source IN ('web_scout', 'manual') AND origin_key LIKE 'web:%'
        AND (origin_key LIKE 'web:news.ycombinator.com/item?%' OR origin_key LIKE '%/questions/%')`).all();
    if (pages.length) this.transaction(() => {
      for (const page of pages) {
        const owner = this.nativePageOrigin(String(page.niche_id), String(page.url));
        if (owner) this.updateItemSource(String(page.id), String(page.url), owner);
      }
    });
  }

  /**
   * A table created before a source existed refuses that source in its CHECK. SQLite cannot change a constraint,
   * so the table is rebuilt: a copy with the current definition receives every row, rowid included, and takes the
   * name. One transaction covers both tables, and nothing is dropped until the copy holds the same number of rows
   * and no row of the original is missing from it; any doubt rolls everything back and stops the start.
   * Idempotent: a table whose CHECK already lists every source is left alone.
   */
  private migrateSourceChecks(): void {
    const outdated = outdatedSourceTables(this.db);
    if (!outdated.length) return;
    this.transaction(() => {
      for (const table of outdated) {
        const { columns, body, indexes } = SOURCE_TABLES[table];
        const stored = this.db.prepare(`PRAGMA table_info(${table})`).all().map(row => String(row.name));
        if (stored.length !== columns.length || stored.some((name, index) => name !== columns[index])) {
          throw new Error(`No se pudo actualizar la tabla ${table}: sus columnas no son las esperadas. No se ha cambiado nada.`);
        }
        const copy = `${table}_rebuilt`;
        const list = columns.join(', ');
        this.db.exec(`DROP TABLE IF EXISTS ${copy}; CREATE TABLE ${copy} ${body}`);
        this.db.exec(`INSERT INTO ${copy} (rowid, ${list}) SELECT rowid, ${list} FROM ${table} ORDER BY rowid`);
        const before = Number(this.db.prepare(`SELECT COUNT(*) AS total FROM ${table}`).get()?.total);
        const after = Number(this.db.prepare(`SELECT COUNT(*) AS total FROM ${copy}`).get()?.total);
        const missing = Number(this.db.prepare(`SELECT COUNT(*) AS total FROM (SELECT rowid, ${list} FROM ${table} EXCEPT SELECT rowid, ${list} FROM ${copy})`).get()?.total);
        if (!Number.isSafeInteger(before) || before !== after || missing !== 0) {
          throw new Error(`No se pudo actualizar la tabla ${table}: la copia no coincide con el original (${before} filas frente a ${after}). No se ha cambiado nada.`);
        }
        // Dropping the table drops its indexes with it; they are created again under the same names.
        this.db.exec(`DROP TABLE ${table}; ALTER TABLE ${copy} RENAME TO ${table}; ${indexes}`);
      }
    });
  }

  private sql(text: string): StatementSync {
    let statement = this.statements.get(text);
    if (!statement) {
      statement = this.db.prepare(text);
      this.statements.set(text, statement);
    }
    return statement;
  }

  private clock(): number {
    return timestamp(Math.trunc(this.now()), 'Reloj');
  }

  // Synchronous on purpose: the ledger shares this connection and refuses to
  // run inside someone else's open transaction, so none may span an await.
  private transaction<T>(work: () => T): T {
    const nested = this.db.isTransaction;
    this.db.exec(nested ? 'SAVEPOINT signal_store' : 'BEGIN IMMEDIATE');
    try {
      const result = work();
      this.db.exec(nested ? 'RELEASE signal_store' : 'COMMIT');
      return result;
    } catch (error) {
      this.db.exec(nested ? 'ROLLBACK TO signal_store; RELEASE signal_store' : 'ROLLBACK');
      throw error;
    }
  }

  // ---- Niches -------------------------------------------------------------

  listNiches(): Niche[] {
    return this.sql('SELECT * FROM signal_niches ORDER BY created_at ASC, rowid ASC').all().map(toNiche);
  }

  getNiche(id: string): Niche | null {
    if (typeof id !== 'string') return null;
    const row = this.sql('SELECT * FROM signal_niches WHERE id = ?').get(id);
    return row ? toNiche(row) : null;
  }

  saveNiche(input: NicheInput): Niche {
    if (!input || typeof input !== 'object' || Array.isArray(input)) fail('Nicho: se requiere un objeto con sus datos.');
    return this.transaction(() => {
      let id = input.id;
      if (id !== undefined && (typeof id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(id))) {
        fail('Nicho: el identificador solo admite minúsculas, números y guiones.');
      }
      const current = id ? this.getNiche(id) : null;
      const name = line(input.name ?? current?.name, 'Nombre del nicho', 2, 80);
      const description = input.description === undefined && !current ? ''
        : block(input.description ?? current?.description, 'Descripción del nicho', 0, 600).trim();
      const language = input.language ?? current?.language;
      if (language !== 'es' && language !== 'en') fail('Idioma del nicho: usa «es» o «en».');
      const countryInput = input.country ?? current?.country;
      if (typeof countryInput !== 'string' || !/^[A-Za-z]{2}$/.test(countryInput)) fail('País del nicho: usa el código de dos letras, por ejemplo «es».');
      const country = (countryInput as string).toLowerCase();
      const appStoreTerms = stringList(input.appStoreTerms ?? current?.appStoreTerms ?? [], 'Términos de App Store', MAX_TERMS);
      const appStoreIds = stringList(input.appStoreIds ?? current?.appStoreIds ?? [], 'Identificadores de App Store', MAX_APP_IDS, /^\d{5,12}$/);
      const hnQueries = stringList(input.hnQueries ?? current?.hnQueries ?? [], 'Consultas de Hacker News', MAX_TERMS);
      const webQueries = stringList(input.webQueries ?? current?.webQueries ?? [], 'Consultas web', MAX_TERMS);
      const redditQueries = stringList(input.redditQueries ?? current?.redditQueries ?? [], 'Consultas de Reddit', MAX_TERMS);
      const stackQueries = stringList(input.stackQueries ?? current?.stackQueries ?? [], 'Consultas de Stack Exchange', MAX_TERMS);
      const githubRepos = stringList(input.githubRepos ?? current?.githubRepos ?? [], 'Repositorios de GitHub', SOURCE_LIMITS.publicFeedsPerNiche);
      const discourseFeeds = stringList(input.discourseFeeds ?? current?.discourseFeeds ?? [], 'Canales de Discourse', SOURCE_LIMITS.publicFeedsPerNiche);
      if (!githubRepos.every(isPublicRepo)) fail('GitHub Issues admite solo nombres con el formato propietario/repositorio.');
      if (!discourseFeeds.every(isDiscourseFeed)) fail('Discourse requiere una URL RSS de categoría o etiqueta de uno de los foros admitidos.');
      // The first word of a query may name the site; a name that is not one would otherwise travel in the address.
      for (const query of stackQueries) {
        if (!parseStackQuery(query)) fail(`Consultas de Stack Exchange: «${query.slice(0, 40)}» no nombra un sitio válido o no tiene qué buscar. El sitio es una sola palabra, sin espacios, y va delante con dos puntos: «webapps: split expenses».`);
      }
      const enabledInput = input.enabled ?? current?.enabled ?? true;
      if (typeof enabledInput !== 'boolean') fail('Nicho: «enabled» debe ser verdadero o falso.');
      const now = this.clock();
      if (!current) {
        const total = Number(this.sql('SELECT COUNT(*) AS total FROM signal_niches').get()?.total ?? 0);
        if (total >= MAX_NICHES) fail(`No se admiten más de ${MAX_NICHES} nichos. Elimina alguno antes de crear otro.`);
        if (!id) {
          const base = slug(name) || 'nicho';
          id = base;
          for (let suffix = 2; this.getNiche(id); suffix++) id = `${base}-${suffix}`;
        }
      }
      this.sql(`
        INSERT INTO signal_niches (id, name, description, language, country, app_store_terms, app_store_ids,
          hn_queries, web_queries, reddit_queries, stack_queries, github_repos, discourse_feeds, enabled, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (id) DO UPDATE SET name = excluded.name, description = excluded.description,
          language = excluded.language, country = excluded.country, app_store_terms = excluded.app_store_terms,
          app_store_ids = excluded.app_store_ids, hn_queries = excluded.hn_queries, web_queries = excluded.web_queries,
          reddit_queries = excluded.reddit_queries, stack_queries = excluded.stack_queries,
          github_repos = excluded.github_repos, discourse_feeds = excluded.discourse_feeds, enabled = excluded.enabled, updated_at = excluded.updated_at
      `).run(id as string, name, description, language as string, country, JSON.stringify(appStoreTerms), JSON.stringify(appStoreIds),
        JSON.stringify(hnQueries), JSON.stringify(webQueries), JSON.stringify(redditQueries), JSON.stringify(stackQueries),
        JSON.stringify(githubRepos), JSON.stringify(discourseFeeds), enabledInput ? 1 : 0, current?.createdAt ?? now, now);
      if (current && (name !== current.name || description !== current.description)) {
        for (const row of this.sql('SELECT id FROM signal_clusters WHERE niche_id = ?').all(current.id)) {
          this.refreshClassification(String(row.id));
        }
      }
      return this.getNiche(id as string) as Niche;
    });
  }

  /** Removes the niche with its raw items, signals, clusters and unions. Promoted fichas keep their own copy of the evidence. */
  deleteNiche(id: string): boolean {
    if (typeof id !== 'string') return false;
    return this.transaction(() => {
      if (!this.getNiche(id)) return false;
      // Reusing the same slug must never opt a new niche into a paid weekly search.
      const weekly = parseList(this.getSetting('weekly.niches'));
      if (weekly.includes(id)) this.setSetting('weekly.niches', JSON.stringify(weekly.filter(value => value !== id)));
      for (const key of [appStoreRotationKey(id), appStoreTermRotationKey(id), stackQueryRotationKey(id), publicRotationKey('github_issues', id), publicRotationKey('discourse', id)]) {
        this.sql('DELETE FROM signal_settings WHERE key = ?').run(key);
      }
      // A shared item belongs to the earliest remaining observer (prefer active niches). Keep the
      // extraction and its original status. A deleted niche's cluster decision cannot transfer with it.
      const shared = this.sql(`SELECT r.id,
        (SELECT o.niche_id FROM signal_item_observations o JOIN signal_niches n ON o.niche_id = n.id
          WHERE o.item_id = r.id AND o.niche_id <> r.niche_id ORDER BY n.enabled DESC, o.first_seen_at, o.rowid LIMIT 1) AS recipient
        FROM signal_raw_items r WHERE r.niche_id = ? AND EXISTS (
          SELECT 1 FROM signal_item_observations o WHERE o.item_id = r.id AND o.niche_id <> r.niche_id)`).all(id);
      for (const { id: itemId, recipient } of shared) {
        if (!recipient) continue;
        this.sql('UPDATE signal_raw_items SET niche_id = ? WHERE id = ?').run(recipient, itemId);
        this.sql('UPDATE signal_signals SET niche_id = ?, cluster_id = NULL WHERE item_id = ?').run(recipient, itemId);
        this.sql(`INSERT INTO signal_cluster_skips (signal_id, niche_id, skipped_at)
          SELECT id, niche_id, ? FROM signal_signals WHERE item_id = ?
          ON CONFLICT(signal_id) DO UPDATE SET niche_id = excluded.niche_id`).run(this.clock(), itemId);
      }
      this.sql('DELETE FROM signal_signals WHERE niche_id = ?').run(id);
      this.sql('DELETE FROM signal_cluster_skips WHERE niche_id = ?').run(id);
      this.sql('DELETE FROM signal_card_sync WHERE cluster_id IN (SELECT id FROM signal_clusters WHERE niche_id = ?)').run(id);
      this.sql('DELETE FROM signal_classifications WHERE niche_id = ?').run(id);
      this.sql('DELETE FROM signal_clusters WHERE niche_id = ?').run(id);
      this.sql('DELETE FROM signal_cluster_merges WHERE niche_id = ?').run(id);
      this.sql(`DELETE FROM signal_item_observations WHERE niche_id = ?
        OR item_id IN (SELECT id FROM signal_raw_items WHERE niche_id = ?)`).run(id, id);
      this.sql('DELETE FROM signal_raw_items WHERE niche_id = ?').run(id);
      // Its questions are gone, so how far each Stack Exchange query was read no longer holds: every query starts
      // again from the newest page. Reading a page twice costs nothing; skipping one would lose it for good.
      this.sql('DELETE FROM signal_settings WHERE substr(key, 1, ?) = ?').run(STACK_CURSOR_PREFIX.length, STACK_CURSOR_PREFIX);
      return Number(this.sql('DELETE FROM signal_niches WHERE id = ?').run(id).changes) > 0;
    });
  }

  /**
   * Seeds the default niches into an empty table, once per database: an owner
   * who deletes them all does not get them back on the next start.
   */
  seedDefaultNiches(seeds: readonly NicheSeed[] = DEFAULT_NICHES): number {
    return this.transaction(() => {
      if (this.getSetting(SEEDED_SETTING) !== null) {
        // Seeded by a version that did not record its list: if it already is the current one, say so now, so a
        // default the owner deletes later is not offered back as if it were new.
        if (this.getSetting(DEFAULTS_SETTING) === null && this.nothingToAdopt(this.defaultNichesPlan())) this.setSetting(DEFAULTS_SETTING, DEFAULT_NICHES_VERSION);
        return 0;
      }
      const empty = Number(this.sql('SELECT COUNT(*) AS total FROM signal_niches').get()?.total ?? 0) === 0;
      if (empty) {
        for (const niche of seeds) this.saveNiche({ ...niche });
        this.setSetting(DEFAULTS_SETTING, DEFAULT_NICHES_VERSION);
      }
      this.setSetting(SEEDED_SETTING, '1');
      return empty ? seeds.length : 0;
    });
  }

  private nothingToAdopt(plan: DefaultNichesPlan): boolean {
    return plan.add.length + plan.update.length + plan.edited.length + plan.retire.length === 0;
  }

  /**
   * What `applyDefaultNiches` would change, without changing it. "Never edited" is created_at = updated_at: every
   * edit of the owner, switching a niche on or off included, moves updated_at. Empty once the database is on the
   * current list, whether it was seeded with it or adopted it: the offer is made once.
   */
  defaultNichesPlan(): DefaultNichesPlan {
    const plan: DefaultNichesPlan = { add: [], update: [], edited: [], retire: [] };
    if (this.getSetting(DEFAULTS_SETTING) === DEFAULT_NICHES_VERSION) return plan;
    const stored = new Map(this.listNiches().map(niche => [niche.id, niche]));
    for (const seed of DEFAULT_NICHES) {
      const niche = stored.get(seed.id);
      if (!niche) plan.add.push({ id: seed.id, name: seed.name });
      else if (!sameDefinition(niche, seed)) plan[niche.createdAt === niche.updatedAt ? 'update' : 'edited'].push({ id: niche.id, name: niche.name });
    }
    for (const id of RETIRED_DEFAULT_NICHES) {
      const niche = stored.get(id);
      if (niche && niche.enabled && niche.createdAt === niche.updatedAt) plan.retire.push({ id: niche.id, name: niche.name });
    }
    return plan;
  }

  /**
   * Adopts the current default niches in a database seeded with an earlier list, on the owner's request. Adds the
   * ones missing and rewrites the ones never edited; an edited niche is left as it is. With `retire`, the never
   * edited niches the list dropped are switched off. Nothing is deleted, so no problem, signal or item is lost.
   * A rewritten or retired niche keeps created_at = updated_at: it still counts as never edited by the owner.
   * One transaction, which also records that the database is on this list: a second call finds nothing left to
   * do, and so does one made after the owner deletes or edits a default.
   */
  applyDefaultNiches(options: { retire?: boolean } = {}): { added: string[]; updated: string[]; retired: string[]; kept: string[] } {
    if (!options || typeof options !== 'object' || Array.isArray(options)) fail('Nichos de ejemplo: opciones inválidas.');
    if (options.retire !== undefined && typeof options.retire !== 'boolean') fail('Nichos de ejemplo: «retire» debe ser verdadero o falso.');
    return this.transaction(() => {
      const plan = this.defaultNichesPlan();
      const total = Number(this.sql('SELECT COUNT(*) AS total FROM signal_niches').get()?.total ?? 0);
      if (total + plan.add.length > MAX_NICHES) fail(`No se admiten más de ${MAX_NICHES} nichos. Elimina alguno antes de añadir los de ejemplo.`);
      const seeds = new Map(DEFAULT_NICHES.map(seed => [seed.id, seed]));
      for (const { id } of plan.add) this.saveNiche({ ...(seeds.get(id) as NicheSeed) });
      for (const { id } of plan.update) {
        // The owner's own switch is not part of the definition: it stays as stored.
        const { enabled: _enabled, ...definition } = seeds.get(id) as NicheSeed;
        this.saveNiche(definition);
        this.sql('UPDATE signal_niches SET updated_at = created_at WHERE id = ?').run(id);
      }
      const retired: string[] = [];
      if (options.retire === true) {
        for (const { id } of plan.retire) {
          if (Number(this.sql('UPDATE signal_niches SET enabled = 0 WHERE id = ? AND enabled = 1 AND created_at = updated_at').run(id).changes) > 0) retired.push(id);
        }
      }
      this.setSetting(DEFAULTS_SETTING, DEFAULT_NICHES_VERSION);
      return { added: plan.add.map(niche => niche.id), updated: plan.update.map(niche => niche.id), retired, kept: plan.edited.map(niche => niche.id) };
    });
  }

  // ---- Raw items ----------------------------------------------------------

  private validItem(draft: RawItemDraft, niches: Set<string>): Row {
    if (!draft || typeof draft !== 'object') fail('Ítem: se requiere un objeto.');
    if (!SIGNAL_SOURCES.includes(draft.source)) fail('Ítem: fuente desconocida.');
    const externalId = line(draft.externalId, 'Ítem: identificador externo', 1, 200);
    if (typeof draft.nicheId !== 'string' || !niches.has(draft.nicheId)) fail('Ítem: el nicho indicado no existe.');
    // Only text pasted by the owner may come without a URL.
    const url = draft.source === 'manual' && draft.url === '' ? '' : httpUrl(draft.url, 'Ítem: URL');
    let originKey = line(draft.originKey, 'Ítem: origen', 3, 300);
    if (!/^(app_store|hn|web|reddit|stack|github|discourse|manual):\S+$/.test(originKey)) fail('Ítem: clave de origen inválida.');
    if (url && draft.source === 'manual' && /^manual:[0-9a-f]{64}$/.test(originKey)) originKey = webOrigin(new URL(url));
    if (url && originKey.startsWith('web:') && (draft.source === 'manual' || draft.source === 'web_scout')) {
      originKey = this.nativePageOrigin(draft.nicheId, url) ?? originKey;
    }
    const text = block(draft.text, 'Ítem: texto', 1, ITEM_TEXT_MAX);
    // Previous versions hashed the entire URL including tracking and fragment. Keep the original
    // raw ID and any analysis when the same quote comes back under the canonical ID.
    let storedId = externalId;
    if (draft.source === 'web_scout' && externalId === webQuoteId(new URL(url), text)) {
      const known = this.sql("SELECT external_id, url FROM signal_raw_items WHERE source = 'web_scout' AND text = ?").all(text);
      for (const prior of known) {
        if (URL.canParse(String(prior.url)) && webQuoteId(new URL(String(prior.url)), text) === externalId) {
          storedId = String(prior.external_id);
          break;
        }
      }
    }
    const title = draft.title === '' ? '' : line(draft.title, 'Ítem: título', 0, 300);
    let rating: number | null = null;
    if (draft.rating !== undefined && draft.rating !== null) {
      if (!Number.isInteger(draft.rating) || draft.rating < 1 || draft.rating > 5) fail('Ítem: valoración inválida.');
      rating = draft.rating;
    }
    return {
      source: draft.source, externalId: storedId, nicheId: draft.nicheId, url, originKey, title, text, rating,
      publishedAt: optionalTimestamp(draft.publishedAt, 'Ítem: fecha de publicación'),
      fetchedAt: timestamp(draft.fetchedAt, 'Ítem: fecha de descarga'),
    };
  }

  /**
   * Inserts new items. Already known (source, externalId) pairs count as
   * duplicates; malformed drafts as invalid. A complaint pasted again after its
   * analysis failed goes back to pending: only the owner's own gesture does
   * that, never a download.
   */
  insertRawItems(drafts: RawItemDraft[], cursors?: ReadonlyMap<string, string>): { inserted: RawItem[]; duplicates: number; invalid: number; reactivated: RawItem[]; linked?: RawItem[] } {
    if (!Array.isArray(drafts) || drafts.length > MAX_BATCH) fail(`Ítems: se requiere una lista de hasta ${MAX_BATCH} elementos.`);
    return this.transaction(() => {
      const niches = new Set(this.listNiches().map(niche => niche.id));
      const inserted: RawItem[] = [];
      const reactivated: RawItem[] = [];
      const linked: RawItem[] = [];
      const statements = new Map<string, Map<string, string>>();
      let duplicates = 0;
      let invalid = 0;
      for (const draft of drafts) {
        let row: Row;
        try { row = this.validItem(draft, niches); } catch (error) {
          if (!(error instanceof SignalInputError)) throw error;
          invalid++;
          continue;
        }
        // A batch can include the same long passage at different addresses.
        // Look up previous runs once per niche, then include this batch's own rows.
        const key = row.source === 'web_scout' && row.originKey.startsWith('web:') && statementKey(row.text);
        if (key) {
          if (!statements.has(row.nicheId)) statements.set(row.nicheId, this.webStatements(row.nicheId));
          const known = statements.get(row.nicheId)!;
          row.originKey = known.get(key) ?? row.originKey;
          known.set(key, row.originKey);
        }
        const id = randomUUID();
        const result = this.sql(`
          INSERT INTO signal_raw_items (id, source, external_id, niche_id, url, origin_key, title, text, rating,
            published_at, fetched_at, status)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new')
          ON CONFLICT (source, external_id) DO NOTHING
        `).run(id, row.source, row.externalId, row.nicheId, row.url, row.originKey, row.title, row.text, row.rating,
          row.publishedAt, row.fetchedAt);
        this.sql(`INSERT INTO signal_item_observations (item_id, niche_id, first_seen_at, last_seen_at)
          SELECT id, ?, ?, ? FROM signal_raw_items WHERE source = ? AND external_id = ?
          ON CONFLICT (item_id, niche_id) DO UPDATE SET
            first_seen_at = MIN(first_seen_at, excluded.first_seen_at), last_seen_at = MAX(last_seen_at, excluded.last_seen_at)`)
          .run(row.nicheId, row.fetchedAt, row.fetchedAt, row.source, row.externalId);
        if (Number(result.changes) > 0) {
          inserted.push(toItem(this.sql('SELECT * FROM signal_raw_items WHERE id = ?').get(id) as Row));
          if (row.source === 'stack_exchange' || row.source === 'hacker_news' || row.source === 'github_issues' || row.source === 'discourse') this.adoptWebQuotes(row);
          continue;
        }
        // A later link upgrades only an unlinked copy of the exact same paste.
        // Never overwrite an existing citation or restart successful extraction.
        const match = row.source === 'manual' && row.url ? this.sql(`
          SELECT id FROM signal_raw_items WHERE source = 'manual' AND external_id = ? AND niche_id = ? AND text = ? AND url = ''
        `).get(row.externalId, row.nicheId, row.text) : null;
        if (match) this.updateItemSource(String(match.id), row.url, row.originKey);
        const retried = row.source !== 'manual' ? undefined : this.sql(`
          UPDATE signal_raw_items SET status = 'new' WHERE source = 'manual' AND external_id = ? AND status = 'error' RETURNING *
        `).get(row.externalId);
        if (retried) reactivated.push(toItem(retried));
        if (match) linked.push(this.getItem(String(match.id))!);
        if (!retried && !match) duplicates++;
      }
      // Advance the query only with its page. A bad item or a failed COMMIT leaves the old position.
      if (!invalid && cursors) for (const [key, value] of cursors) this.setSetting(key, value);
      return { inserted, duplicates, invalid, reactivated, ...(linked.length ? { linked } : {}) };
    });
  }

  /** Called in the same transaction as the raw item change. */
  private updateItemSource(id: string, url: string, origin: string): void {
    this.sql('UPDATE signal_raw_items SET url = ?, origin_key = ? WHERE id = ?').run(url, origin, id);
    this.sql('UPDATE signal_signals SET url = ?, origin_key = ? WHERE item_id = ?').run(url, origin, id);
    const now = this.clock();
    this.sql(`UPDATE signal_clusters SET updated_at = MAX(updated_at + 1, ?) WHERE id IN
      (SELECT cluster_id FROM signal_signals WHERE item_id = ?)`).run(now, id);
    this.sql(`INSERT INTO signal_card_sync (cluster_id, marked_at)
      SELECT DISTINCT cluster_id, ? FROM signal_signals WHERE item_id = ? AND cluster_id IS NOT NULL
      ON CONFLICT (cluster_id) DO NOTHING`).run(now, id);
    const clusterId = this.sql('SELECT cluster_id FROM signal_signals WHERE item_id = ?').get(id)?.cluster_id;
    if (clusterId) this.refreshClassification(String(clusterId));
  }

  clustersForItem(id: string): string[] {
    return this.sql('SELECT DISTINCT cluster_id FROM signal_signals WHERE item_id = ? AND cluster_id IS NOT NULL')
      .all(id).map(row => String(row.cluster_id));
  }

  /** Exact pastes are already idempotent. Flag a related source before creating a second raw item. */
  manualOverlap(draft: RawItemDraft, observedOrigin: string | null): boolean {
    if (this.sql("SELECT 1 FROM signal_raw_items WHERE source = 'manual' AND external_id = ?").get(draft.externalId)) return false;
    const origin = draft.url ? webOrigin(new URL(draft.url)) : '';
    return Boolean(this.sql(`SELECT 1 FROM signal_raw_items
      WHERE niche_id = ? AND (text = ? OR origin_key IN (?, ?) OR (url <> '' AND url = ?)) LIMIT 1`)
      .get(draft.nicheId, draft.text, origin, observedOrigin, draft.url));
  }

  /**
   * A question arrives after the web search already quoted its page: those quotes, stored as an origin of their
   * own («web:<site>/questions/<number>…»), are the person who asked. The items and their signals take the origin
   * of the question, so one page never counts twice towards the threshold. A problem that held one of them is
   * marked like one that got new signals: the next run carries the corrected evidence to its card.
   */
  private adoptWebQuotes(question: Row): void {
    let origin: string;
    if (question.source === 'github_issues' || question.source === 'discourse') {
      const page = publicPage(new URL(question.url));
      if (!page || page.source !== question.source || question.externalId !== page.externalId) return;
      origin = `web:${page.canonical}`;
    } else if (question.source === 'hacker_news') {
      if (!/^\d{1,12}$/.test(question.externalId)) return;
      origin = `web:news.ycombinator.com/item?id=${question.externalId}`;
    } else {
      const page = stackQuestionRef(question.url);
      if (!page || question.externalId !== `${page.host}:${page.id}`) return;
      origin = `web:${page.host}/questions/${page.id}`;
    }
    const items = this.sql(`
      SELECT id, url FROM signal_raw_items
      WHERE source IN ('web_scout', 'manual') AND niche_id = ? AND (origin_key = ? OR substr(origin_key, 1, ?) IN (?, ?, ?))
    `).all(question.nicheId, origin, origin.length + 1, `${origin}/`, `${origin}?`, `${origin}&`);
    for (const item of items) {
      this.updateItemSource(String(item.id), String(item.url), question.originKey);
    }
  }

  private webStatements(nicheId: string): Map<string, string> {
    const statements = new Map<string, string>();
    for (const row of this.sql(`SELECT text, origin_key FROM signal_raw_items
      WHERE niche_id = ? AND source = 'web_scout' AND url <> '' ORDER BY rowid`).all(nicheId)) {
      const key = statementKey(row.text);
      if (key && !statements.has(key)) statements.set(key, String(row.origin_key));
    }
    return statements;
  }

  /**
   * Native sources take precedence. For a syndicated web passage require
   * a long exact match, not a few words that happened to be quoted twice.
   * For other sources either the quote is part of
   * its text, or the quoted page is that very Hacker News item or that very
   * Stack Exchange question. One person seen through two sources is one origin.
   */
  statementOrigin(draft: { nicheId: string; url: string; text: string }): string | null {
    if (!draft || typeof draft.nicheId !== 'string' || typeof draft.text !== 'string') return null;
    const owner = this.nativePageOrigin(draft.nicheId, draft.url);
    if (owner) return owner;
    if (draft.text.length >= SAME_STATEMENT_MIN) {
      const row = this.sql(`
        SELECT origin_key FROM signal_raw_items
        WHERE niche_id = ? AND url <> ''
          AND ((source <> 'web_scout' AND instr(text, ?) > 0) OR (source = 'web_scout' AND ? AND text = ?))
        ORDER BY source = 'web_scout', fetched_at ASC, rowid ASC LIMIT 1
      `).get(draft.nicheId, draft.text, Number(Boolean(statementKey(draft.text))), draft.text);
      if (row) return String(row.origin_key);
    }
    return null;
  }

  private nativePageOrigin(nicheId: string, href: string): string | null {
    let url: URL;
    try { url = new URL(href); } catch { return null; }
    const page = publicPage(url);
    if (page) {
      const owner = this.sql('SELECT origin_key FROM signal_raw_items WHERE source = ? AND external_id = ? AND niche_id = ?')
        .get(page.source, page.externalId, nicheId);
      return owner ? String(owner.origin_key) : null;
    }
    // A fragment of a question page reads differently from the stored text (two paragraphs joined, a short one,
    // the title with the first line): the page itself says whose words they are.
    const question = stackQuestionRef(url.href);
    if (question) {
      const asked = this.sql("SELECT origin_key FROM signal_raw_items WHERE source = 'stack_exchange' AND external_id = ? AND niche_id = ?")
        .get(`${question.host}:${question.id}`, nicheId);
      return asked ? String(asked.origin_key) : null;
    }
    const id = url.hostname === 'news.ycombinator.com' && url.pathname === '/item' ? url.searchParams.get('id') : null;
    if (!id || !/^\d{1,12}$/.test(id)) return null;
    const row = this.sql("SELECT origin_key FROM signal_raw_items WHERE source = 'hacker_news' AND external_id = ? AND niche_id = ?").get(id, nicheId);
    return row ? String(row.origin_key) : null;
  }

  hasObservation(item: RawItemDraft): boolean {
    return Boolean(this.sql(`SELECT 1 FROM signal_raw_items r JOIN signal_item_observations o ON o.item_id = r.id
      WHERE r.source = ? AND r.external_id = ? AND o.niche_id = ?`).get(item.source, item.externalId, item.nicheId));
  }

  getItem(id: string): RawItem | null {
    if (typeof id !== 'string') return null;
    const row = this.sql('SELECT * FROM signal_raw_items WHERE id = ?').get(id);
    return row ? toItem(row) : null;
  }

  /** Items still waiting for extraction. Text pasted by the owner goes first, then oldest first. */
  pendingItems(nicheId?: string, limit = 200, balanced = false): RawItem[] {
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_BATCH) fail('Ítems pendientes: límite inválido.');
    // With extraction capped, take one waiting item per channel before a second one from any
    // of them. Older items win ties. Owner-pasted items always retain priority.
    if (balanced && nicheId !== undefined) return this.sql(`SELECT * FROM signal_raw_items
      WHERE status = 'new' AND niche_id = ?
      ORDER BY source = 'manual' DESC, ROW_NUMBER() OVER (PARTITION BY source ORDER BY fetched_at, rowid),
        fetched_at, source = 'app_store', rowid LIMIT ?`).all(nicheId, limit).map(toItem);
    // Reviews arrive by the hundred and would otherwise starve the scarcer forum, Reddit, Stack Exchange and web quotes.
    const order = "ORDER BY CASE source WHEN 'manual' THEN 0 WHEN 'app_store' THEN 2 ELSE 1 END, fetched_at ASC, rowid ASC LIMIT ?";
    const rows = nicheId === undefined
      ? this.sql(`SELECT * FROM signal_raw_items WHERE status = 'new' ${order}`).all(limit)
      : this.sql(`SELECT * FROM signal_raw_items WHERE status = 'new' AND niche_id = ? ${order}`).all(String(nicheId), limit);
    return rows.map(toItem);
  }

  pendingCount(nicheId?: string): number {
    const row = nicheId === undefined
      ? this.sql("SELECT COUNT(*) AS total FROM signal_raw_items WHERE status = 'new'").get()
      : this.sql("SELECT COUNT(*) AS total FROM signal_raw_items WHERE status = 'new' AND niche_id = ?").get(String(nicheId));
    return Number(row?.total ?? 0);
  }

  /**
   * Real counts over everything stored, for the funnel on the panel: every downloaded item by what its analysis
   * left, every signal by whether it sits in a problem, and every problem by whether only its owner can fix it.
   * Never capped, unlike the lists of `overview`.
   */
  funnelTotals(): { items: number; itemsPending: number; itemsIrrelevant: number; itemsError: number; signals: number; signalsUnclustered: number;
    problems: number; problemsOwnerOnly: number } {
    const byStatus: Record<string, number> = {};
    for (const row of this.sql('SELECT status, COUNT(*) AS total FROM signal_raw_items GROUP BY status').all()) byStatus[String(row.status)] = Number(row.total);
    const signals = this.sql('SELECT COUNT(*) AS total, COALESCE(SUM(cluster_id IS NULL), 0) AS loose FROM signal_signals').get();
    const problems = this.sql("SELECT COUNT(*) AS total, COALESCE(SUM(solver = 'owner_only'), 0) AS owner_only FROM signal_clusters").get();
    return {
      items: Object.values(byStatus).reduce((sum, total) => sum + total, 0),
      itemsPending: byStatus.new ?? 0, itemsIrrelevant: byStatus.irrelevant ?? 0, itemsError: byStatus.error ?? 0,
      signals: Number(signals?.total ?? 0), signalsUnclustered: Number(signals?.loose ?? 0),
      // What the sieve drops for good reason: problems only their owner can fix are never an opportunity.
      problems: Number(problems?.total ?? 0), problemsOwnerOnly: Number(problems?.owner_only ?? 0),
    };
  }

  /** Pending items of every niche that has any. */
  pendingByNiche(): Record<string, number> {
    const rows = this.sql("SELECT niche_id, COUNT(*) AS total FROM signal_raw_items WHERE status = 'new' GROUP BY niche_id").all();
    return Object.fromEntries(rows.map(row => [String(row.niche_id), Number(row.total)]));
  }

  /** Items whose analysis failed. They are not analysed again until the owner asks. */
  errorCount(nicheId?: string): number {
    const row = nicheId === undefined
      ? this.sql("SELECT COUNT(*) AS total FROM signal_raw_items WHERE status = 'error'").get()
      : this.sql("SELECT COUNT(*) AS total FROM signal_raw_items WHERE status = 'error' AND niche_id = ?").get(String(nicheId));
    return Number(row?.total ?? 0);
  }

  /** Sends failed items back to pending, so the next run analyses them again. Returns how many moved. */
  retryErrors(nicheId?: string): number {
    const result = nicheId === undefined
      ? this.sql("UPDATE signal_raw_items SET status = 'new' WHERE status = 'error'").run()
      : this.sql("UPDATE signal_raw_items SET status = 'new' WHERE status = 'error' AND niche_id = ?").run(String(nicheId));
    return Number(result.changes);
  }

  markItems(ids: string[], status: RawItemStatus): number {
    if (!ITEM_STATUSES.includes(status)) fail('Ítems: estado desconocido.');
    if (!Array.isArray(ids) || ids.length > MAX_BATCH || ids.some(id => typeof id !== 'string')) fail('Ítems: lista de identificadores inválida.');
    return this.transaction(() => {
      let changed = 0;
      for (const id of new Set(ids)) changed += Number(this.sql('UPDATE signal_raw_items SET status = ? WHERE id = ?').run(status, id).changes);
      return changed;
    });
  }

  // ---- Signals ------------------------------------------------------------

  /**
   * Stores one signal per raw item and marks the item as extracted. The quote
   * must be a literal substring of the stored raw text: that rule is enforced
   * here too, so no caller can save a quote the server never received.
   */
  insertSignals(drafts: SignalDraft[]): Signal[] {
    if (!Array.isArray(drafts) || drafts.length > MAX_BATCH) fail(`Señales: se requiere una lista de hasta ${MAX_BATCH} elementos.`);
    return this.transaction(() => {
      const inserted: Signal[] = [];
      for (const draft of drafts) {
        if (!draft || typeof draft !== 'object') fail('Señal: se requiere un objeto.');
        const item = this.getItem(draft.itemId);
        if (!item) fail('Señal: el ítem de origen no existe.');
        const source = item as RawItem;
        if (!SIGNAL_KINDS.includes(draft.kind)) fail('Señal: tipo desconocido.');
        if (!SIGNAL_FREQUENCIES.includes(draft.frequency)) fail('Señal: frecuencia desconocida.');
        if (![1, 2, 3, 4, 5].includes(draft.intensity)) fail('Señal: la intensidad va de 1 a 5.');
        if (draft.verification !== 'verbatim' && draft.verification !== 'cited') fail('Señal: verificación desconocida.');
        if ((draft.verification === 'cited') !== (source.source === 'web_scout')) fail('Señal: la verificación no corresponde a la fuente.');
        const quote = block(draft.quote, 'Señal: cita', QUOTE_MIN, QUOTE_MAX);
        if (quote !== quote.trim() || !source.text.includes(quote)) fail('Señal: la cita no es un fragmento literal del texto recibido.');
        const problem = block(draft.problem, 'Señal: problema', 3, 600).trim();
        const who = block(draft.who, 'Señal: quién', 0, 200).trim();
        const currentTool = block(draft.currentTool, 'Señal: herramienta actual', 0, 200).trim();
        const failureMode = block(draft.failureMode, 'Señal: fallo', 0, 400).trim();
        const workaround = block(draft.workaround, 'Señal: apaño', 0, 400).trim();
        const id = randomUUID();
        const result = this.sql(`
          INSERT INTO signal_signals (id, item_id, niche_id, source, url, origin_key, published_at, kind, problem, who,
            current_tool, failure_mode, workaround, frequency, intensity, quote, verification, cluster_id, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)
          ON CONFLICT (item_id) DO NOTHING
        `).run(id, source.id, source.nicheId, source.source, source.url, source.originKey, source.publishedAt ?? null,
          draft.kind, problem, who, currentTool, failureMode, workaround, draft.frequency, draft.intensity, quote,
          draft.verification, this.clock());
        this.sql("UPDATE signal_raw_items SET status = 'extracted' WHERE id = ?").run(source.id);
        if (Number(result.changes) > 0) inserted.push(toSignal(this.sql('SELECT * FROM signal_signals WHERE id = ?').get(id) as Row));
      }
      return inserted;
    });
  }

  getSignal(id: string): Signal | null {
    if (typeof id !== 'string') return null;
    const row = this.sql('SELECT * FROM signal_signals WHERE id = ?').get(id);
    return row ? toSignal(row) : null;
  }

  /** Extra lines stay on the server. A dossier can retain fewer quotes than its source cluster. */
  opportunitySearchLines(clusterIds: string[]): Map<string, string[]> {
    const lines = new Map<string, string[]>();
    if (!clusterIds.length) return lines;
    const records = this.sql(`SELECT cluster_id, current_tool, quote, failure_mode FROM signal_signals
      WHERE cluster_id IN (SELECT value FROM json_each(?)) ORDER BY cluster_id, created_at DESC, id`);
    for (const row of records.iterate(JSON.stringify(clusterIds))) {
      const key = String(row.cluster_id);
      const group = lines.get(key) ?? [];
      for (const text of [row.current_tool, row.quote, row.failure_mode]) if (typeof text === 'string' && text) group.push(text);
      lines.set(key, group);
    }
    return lines;
  }

  /**
   * Signals ordered by intensity, then most recent first. `unexamined` narrows the unclustered ones to those
   * grouping has not read and left out: the ones worth sending to it.
   */
  listSignals(filter: { nicheId?: string; clusterId?: string; unclustered?: boolean; unexamined?: boolean; limit?: number } = {}): Signal[] {
    const limit = filter.limit ?? 500;
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_BATCH) fail('Señales: límite inválido.');
    const conditions: string[] = [];
    const values: (string | number)[] = [];
    if (filter.nicheId !== undefined) { conditions.push('niche_id = ?'); values.push(String(filter.nicheId)); }
    if (filter.clusterId !== undefined) { conditions.push('cluster_id = ?'); values.push(String(filter.clusterId)); }
    if (filter.unclustered || filter.unexamined) conditions.push('cluster_id IS NULL');
    if (filter.unexamined) conditions.push('id NOT IN (SELECT signal_id FROM signal_cluster_skips)');
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    return this.sql(`SELECT * FROM signal_signals ${where} ORDER BY ${SIGNAL_ORDER} LIMIT ?`).all(...values, limit).map(toSignal);
  }

  /**
   * Remembers that grouping read these signals and left them out: they stay unclustered and are not sent again,
   * so no search pays twice for the same answer nor lets them keep newer signals out of the batch. Only signals
   * still without a problem are marked. Returns how many.
   */
  skipSignals(signalIds: string[]): number {
    if (!Array.isArray(signalIds) || signalIds.length > MAX_BATCH || signalIds.some(id => typeof id !== 'string')) fail('Señales: lista inválida.');
    return this.transaction(() => {
      const now = this.clock();
      let skipped = 0;
      for (const id of new Set(signalIds)) {
        skipped += Number(this.sql(`INSERT INTO signal_cluster_skips (signal_id, niche_id, skipped_at)
          SELECT id, niche_id, ? FROM signal_signals WHERE id = ? AND cluster_id IS NULL ON CONFLICT (signal_id) DO NOTHING`).run(now, id).changes);
      }
      return skipped;
    });
  }

  /** Explicit review only. Never release a whole niche for a single suggestion. */
  releaseSkippedSignal(signalId: string): boolean {
    if (typeof signalId !== 'string' || !signalId) return false;
    return this.sql(`DELETE FROM signal_cluster_skips WHERE signal_id = ? AND signal_id IN (
      SELECT s.id FROM signal_signals s JOIN signal_niches n ON s.niche_id = n.id
      WHERE s.id = ? AND s.cluster_id IS NULL AND n.enabled = 1)`).run(signalId, signalId).changes === 1;
  }

  /** Gives the signals grouping left out a new chance, in one niche or in all: the next search sends them again. Returns how many. */
  releaseSkippedSignals(nicheId?: string): number {
    return Number((nicheId === undefined
      ? this.sql('DELETE FROM signal_cluster_skips').run()
      : this.sql('DELETE FROM signal_cluster_skips WHERE niche_id = ?').run(String(nicheId))).changes);
  }

  /**
   * What reached a problem after a moment: its signals stored later than `since`, and how many origins among them
   * none of its earlier signals had. Counted by the date each signal was stored, not by comparing totals: a union
   * brings signals that already existed and a separation takes some away, and neither is something new.
   */
  arrivedSince(clusterId: string, since: number): { signals: number; origins: number } {
    if (typeof clusterId !== 'string' || typeof since !== 'number' || !Number.isFinite(since)) return { signals: 0, origins: 0 };
    const signals = this.sql('SELECT COUNT(*) AS total FROM signal_signals WHERE cluster_id = ? AND created_at > ?').get(clusterId, since);
    const origins = this.sql(`SELECT ${countOrigins()} AS total FROM signal_signals s
      WHERE s.cluster_id = ? AND s.url <> ''`).get(clusterId);
    const previous = this.sql(`SELECT ${countOrigins()} AS total FROM signal_signals s
      WHERE s.cluster_id = ? AND s.url <> '' AND s.created_at <= ?`).get(clusterId, since);
    return { signals: Number(signals?.total ?? 0), origins: Math.max(0, Number(origins?.total) - Number(previous?.total)) };
  }

  // ---- Clusters -----------------------------------------------------------

  getCluster(id: string): Cluster | null {
    if (typeof id !== 'string') return null;
    const row = this.sql(`${CLUSTER_SELECT} WHERE c.id = ?`).get(id);
    return row ? toCluster(row) : null;
  }

  // The detail page and the research queue both need dates beyond their own quote limits.
  clusterRecency(id: string) {
    const linked = this.sql(`SELECT s.origin_key AS originKey, s.source, s.published_at AS publishedAt,
      CASE WHEN s.source='web_scout' THEN s.quote END AS quote FROM signal_signals s
      WHERE s.cluster_id = ? AND s.url <> ''`).all(id) as Row[];
    const { dated, windows } = publicationWindows(linked, this.clock());
    return { unknown: linked.length - dated.length, dated: dated.length, windows };
  }

  clusterDetail(id: string, limit = CLUSTER_SIGNALS_SHOWN) {
    const cluster = this.getCluster(id);
    if (!cluster) return null;
    const recency = cluster.signalCount > limit ? this.clusterRecency(id) : null;
    return { ...cluster, classification: this.classificationDetail(id), ...(recency && {recency}), quoteRevision: quoteRevision(cluster), signals: this.detailedClusterQuotes(cluster.id, limit, 0),
      merges: this.listMerges({ survivorId: cluster.id }).map(toMergeView) };
  }

  clusterQuotePage(id: string, offset: number) {
    const cluster = this.getCluster(id);
    if (!cluster) return null;
    const total = cluster.signalCount;
    const signals = offset < total ? this.detailedClusterQuotes(cluster.id, CLUSTER_SIGNALS_SHOWN, offset) : [];
    const end = offset + signals.length;
    return { signals, offset, total, nextOffset: end < total ? end : null, quoteRevision: quoteRevision(cluster) };
  }

  private detailedClusterQuotes(id: string, limit: number, offset: number) {
    return this.sql(`SELECT s.*, (SELECT i.external_id FROM signal_raw_items i WHERE i.id = s.item_id) AS external_id
      FROM signal_signals s WHERE s.cluster_id = ? ORDER BY ${SIGNAL_ORDER} LIMIT ? OFFSET ?`)
      .all(id, limit, offset).map(row => {
        const signal = toSignal(row);
        return { ...signal, sourceGrade: sourceGradeOf(signal),
          ...(signal.source !== 'manual' && typeof row.external_id === 'string' ? { externalId: row.external_id } : {}) };
      });
  }

  clusterDemand(id: string) {
    if (typeof id !== 'string') return null;
    const row = this.sql(`${CLUSTER_DEMAND_SELECT} WHERE demand.id = ?`).get(id);
    return row ? toClusterDemand(row, this.listMerges({ survivorId: id }).map(mergeSummary)) : null;
  }

  cardDemand() {
    const merges = new Map<string, ReturnType<typeof mergeSummary>[]>();
    for (const merge of this.listMerges()) merges.set(merge.survivorId, [...(merges.get(merge.survivorId) ?? []), mergeSummary(merge)]);
    return Object.fromEntries(this.sql(`${CLUSTER_DEMAND_SELECT} WHERE demand.opportunity_id IS NOT NULL`).all()
      .map(row => {
        const id = String(row.id);
        return [id, toClusterDemand(row, merges.get(id) ?? [])];
      }));
  }

  private clusterQuotes(id: string, limit: number): Signal[] {
    return this.sql(`SELECT * FROM signal_signals WHERE cluster_id = ? ORDER BY ${SIGNAL_ORDER} LIMIT ?`)
      .all(id, limit).map(toSignal);
  }

  /** Detect both writes on this connection and commits by another connection to the same SQLite file. */
  readRevision(): string {
    const row = this.sql('SELECT total_changes() AS local, data_version AS external FROM pragma_data_version').get()!;
    return `${row.local}:${row.external}`;
  }

  private panelRows?: { revision: string; rows: Row[] };

  /** One ranked index for page selection, tab counts and niche totals. No quotes, descriptions or dossiers here. */
  private rankedClusters(): Row[] {
    const revision = this.readRevision();
    if (!this.db.isTransaction && this.panelRows?.revision === revision) return this.panelRows.rows;
    const rows = this.sql(`SELECT id, niche_id, enabled, opportunity_id, nature, solver, priority, independent_origins
      FROM (SELECT c.id, c.niche_id, n.enabled, c.opportunity_id, c.nature, c.solver, c.updated_at,
          ${RESEARCH_PRIORITY_RANK_SQL} AS priority,
          ${countOrigins()} AS independent_origins,
          ${countOrigins(DEMAND)} AS demand_count
        FROM signal_clusters c JOIN signal_niches n ON n.id = c.niche_id
        LEFT JOIN signal_signals s ON s.cluster_id = c.id AND s.url <> ''
        GROUP BY c.id)
      ORDER BY ${CLUSTER_PANEL_ORDER}`).all();
    // A caller inspecting a transaction may still roll it back.
    if (!this.db.isTransaction) this.panelRows = { revision, rows };
    return rows;
  }

  private clusterPage(input: ClusterQuery) {
    const { cards, ...page } = input;
    const filtered = page.query || page.niche || page.heldRun || page.threshold;
    const held = page.heldRun ? new Set(this.sql('SELECT value FROM json_each((SELECT held_ids FROM signal_runs WHERE id = ?))')
      .all(page.heldRun).map(row => row.value)) : null;
    const matches = page.query ? new Set(this.sql(`SELECT id FROM signal_clusters
      WHERE (? = '' OR niche_id = ?) AND instr(assay_search_text(title || ' ' || problem), ?) > 0`)
      .all(page.niche, page.niche, searchText(page.query)).map(row => row.id)) : null;
    const counts: Record<ClusterTab,number> = { play: 0, waiting: 0, decided: 0, defects: 0, all: 0 };
    const ids: string[] = [];
    for (const row of this.rankedClusters()) {
      if (!row.enabled || (page.niche && page.niche !== row.niche_id) || (held && !held.has(row.id)) || (matches && !matches.has(row.id))) continue;
      const low = row.priority === 2, ready = row.independent_origins >= MIN_INDEPENDENT_SIGNALS;
      if (page.threshold && (low || (page.threshold === 'ready' && !ready))) continue;
      // A low-priority problem with an open card still belongs to both Play and Defects.
      const card = cards.get(row.opportunity_id);
      const stage = card === true ? 'play' : low ? null : card === false ? 'decided' : ready ? 'play' : 'waiting';
      counts.all++;
      if (low) counts.defects++;
      if (stage) counts[stage]++;
      if (page.filter === 'all' || page.filter === stage || (page.filter === 'defects' && low)) ids.push(row.id);
    }
    const total = ids.length;
    const offset = Math.min(page.offset, Math.max(0, Math.ceil(total / page.limit) - 1) * page.limit);
    const clusters = ids.slice(offset, offset + page.limit).flatMap(id => {
      const cluster = this.getCluster(id);
      if (!cluster) return []; // External deletion. The API detects the revision change and repeats this read.
      return {
        ...cluster, signals: this.clusterQuotes(id, 1),
        merges: this.listMerges({ survivorId: id }).map(merge => {
          const view = toMergeView(merge);
          return { ...view, reason: '', problem: '', members: view.members.map(member => ({ ...member, problem: '', natureReason: '' })) };
        }),
      };
    });
    return { clusters, page: { ...page, total, offset, ...(filtered ? { counts } : {}) } };
  }

  panelPage(page: ClusterQuery) {
    return { ...this.clusterPage(page), ...(!['all', 'waiting'].includes(page.filter) || page.heldRun || page.threshold
      ? { unclustered: [] } : this.looseSignals(page)) };
  }

  /** A suggestion is neither an assignment nor permission to send another paid request. */
  private recoveryFor(signal: Row) {
    if (!signal.skipped || !signal.url) return [];
    const words = termsOf(signal.problem);
    if (words.size < 3) return [];
    const fingerprint = statementKey(signal.quote);
    const matches = [];
    for (const other of this.sql(`SELECT c.id, c.title, s.problem, s.quote
      FROM signal_signals s JOIN signal_clusters c ON c.id = s.cluster_id
      WHERE s.niche_id = ? AND s.created_at > ? AND s.origin_key <> ? AND s.url <> ''
        AND c.solver IS NOT 'owner_only'
      ORDER BY s.created_at DESC, s.rowid DESC LIMIT 100`).all(signal.niche_id, signal.skipped_at, signal.origin_key)) {
      if (fingerprint && fingerprint === statementKey(other.quote)) continue;
      if (oppositeSteps([signal.problem, String(other.title), String(other.problem)])) continue;
      const task = termsOf(other.problem);
      const sharedTerms = [...words].filter(term => task.has(term)).length;
      if (sharedTerms < 3 || sharedTerms * 2 < Math.max(words.size, task.size)) continue;
      matches.push({ signalId: String(signal.id), clusterId: String(other.id), title: String(other.title), sharedTerms });
    }
    return matches.sort((a, b) => b.sharedTerms - a.sharedTerms).slice(0, 1);
  }

  private looseSignals(page: ClusterQuery) {
    const limit = 10;
    const where = `FROM signal_signals s LEFT JOIN signal_cluster_skips k ON k.signal_id = s.id
      WHERE s.cluster_id IS NULL AND s.niche_id IN (SELECT id FROM signal_niches WHERE enabled = 1)
        AND (? = '' OR s.niche_id = ?) AND (? = '' OR instr(assay_search_text(s.quote || ' ' || s.problem), ?) > 0)`;
    const args = [page.niche, page.niche, page.query, searchText(page.query)];
    const row = this.sql(`SELECT COUNT(*) AS total, COUNT(k.signal_id) AS skipped ${where}`).get(...args)!;
    const total = Number(row.total), skipped = Number(row.skipped);
    const offset = Math.min(page.looseOffset ?? 0, Math.max(0, Math.ceil(total / limit) - 1) * limit);
    const rows = this.sql(`SELECT s.*, k.signal_id AS skipped, k.skipped_at ${where} ORDER BY ${SIGNAL_ORDER} LIMIT ? OFFSET ?`).all(...args, limit, offset);
    const recovery = rows.flatMap(row => this.recoveryFor(row));
    return { unclustered: rows.map(toSignal), unclusteredPage: { total, skipped, limit, offset, ...(recovery.length ? { recovery } : {}),
      skippedIds: rows.filter(item => item.skipped).map(item => String(item.id)) } };
  }

  listClusters(nicheId?: string): Cluster[] {
    const rows = nicheId === undefined
      ? this.sql(`${CLUSTER_SELECT} ORDER BY c.updated_at DESC, c.id ASC`).all()
      : this.sql(`${CLUSTER_SELECT} WHERE c.niche_id = ? ORDER BY c.updated_at DESC, c.id ASC`).all(String(nicheId));
    return rows.map(toCluster);
  }

  /** Creates the cluster or returns the one that already owns (nicheId, semanticKey). An existing title and problem are kept. */
  upsertCluster(input: { nicheId: string; semanticKey: string; title: string; problem: string }): { cluster: Cluster; created: boolean } {
    if (!input || typeof input !== 'object') fail('Problema: se requiere un objeto.');
    return this.transaction(() => {
      if (!this.getNiche(input.nicheId)) fail('Problema: el nicho indicado no existe.');
      if (typeof input.semanticKey !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(input.semanticKey) || input.semanticKey.length > 80) {
        fail('Problema: la clave solo admite minúsculas, números y guiones.');
      }
      const title = line(input.title, 'Problema: título', 3, 160);
      const problem = block(input.problem, 'Problema: problema', 3, 800).trim();
      const existing = this.sql('SELECT id FROM signal_clusters WHERE niche_id = ? AND semantic_key = ?').get(input.nicheId, input.semanticKey);
      if (existing) return { cluster: this.getCluster(existing.id as string) as Cluster, created: false };
      const id = randomUUID();
      const now = this.clock();
      this.sql(`
        INSERT INTO signal_clusters (id, niche_id, semantic_key, title, problem, opportunity_id, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, NULL, ?, ?)
      `).run(id, input.nicheId, input.semanticKey, title, problem, now, now);
      this.refreshClassification(id);
      return { cluster: this.getCluster(id) as Cluster, created: true };
    });
  }

  /** Assigns still unclustered signals of the cluster's own niche. Returns how many moved. */
  assignSignals(clusterId: string, signalIds: string[]): number {
    if (!Array.isArray(signalIds) || signalIds.length > MAX_BATCH || signalIds.some(id => typeof id !== 'string')) {
      fail('Problema: lista de señales inválida.');
    }
    return this.transaction(() => {
      const cluster = this.getCluster(clusterId);
      if (!cluster) fail('Problema: no existe.');
      let assigned = 0;
      for (const id of new Set(signalIds)) {
        const moved = Number(this.sql('UPDATE signal_signals SET cluster_id = ? WHERE id = ? AND niche_id = ? AND cluster_id IS NULL')
          .run((cluster as Cluster).id, id, (cluster as Cluster).nicheId).changes);
        // A signal that found its problem is no longer one grouping left out.
        if (moved) this.sql('DELETE FROM signal_cluster_skips WHERE signal_id = ?').run(id);
        assigned += moved;
      }
      if (assigned > 0) {
        const now = this.clock();
        this.sql('UPDATE signal_clusters SET updated_at = ? WHERE id = ?').run(now, (cluster as Cluster).id);
        this.refreshClassification(clusterId);
        // Same transaction as the assignment: a run that dies before updating the card leaves the mark behind.
        this.sql('INSERT INTO signal_card_sync (cluster_id, marked_at) VALUES (?, ?) ON CONFLICT (cluster_id) DO NOTHING').run((cluster as Cluster).id, now);
      }
      return assigned;
    });
  }

  /** Use recent distinct statements first. A repeated excerpt must not be able
   * to push unique material out of the classifier's four slots. */
  classificationSignals(id: string): Signal[] {
    const rows = this.sql(`SELECT * FROM signal_signals WHERE cluster_id = ?
      ORDER BY created_at ASC, rowid ASC`).all(id);
    // Keep the first occurrence so republishing an older quote cannot promote
    // it above new material, even when it had fallen outside the sample.
    const seen = new Set<string>();
    const selected: Signal[] = [];
    for (const row of rows) {
      const key = JSON.stringify([field(row.quote, 240).normalize('NFKC').toLowerCase(), field(row.current_tool, 80).toLowerCase()]);
      if (seen.has(key)) continue;
      seen.add(key);
      selected.push(toSignal(row));
    }
    return selected.slice(-30).reverse();
  }

  /** Materialize the hash in the same transaction as the evidence change.
   * Planning all niches then takes one metadata query and no quote reads. */
  private refreshClassification(id: string) {
    const row = this.sql(`SELECT c.niche_id, c.title, c.problem, c.classification_hash, n.name, n.description
      FROM signal_clusters c JOIN signal_niches n ON n.id = c.niche_id WHERE c.id = ?`).get(id) as Row | undefined;
    if (!row) return null;
    const input = classificationInput({ name: row.name, description: row.description },
      { id, nicheId: row.niche_id, title: row.title, problem: row.problem }, this.classificationSignals(id));
    if (input.hash !== row.classification_hash) {
      this.sql(`UPDATE signal_clusters SET classification_hash = ?,
        nature_attempts = CASE WHEN classification_hash IS NULL THEN nature_attempts ELSE 0 END WHERE id = ?`).run(input.hash, id);
    }
    return input;
  }

  private recordClassification(cluster: Cluster, phase: ClassificationPhase, context: ClassificationContext = {}) {
    const current = this.refreshClassification(cluster.id);
    if (!current) return;
    // Grouping sees the contributing signals, including more than four quotes.
    // Compare its subset in classifier order so different batch ordering alone
    // does not purchase a second call. Keep all IDs the group decision used.
    const grouped = phase === 'group' && context.signals ? new Set(context.signals.map(signal => signal.id)) : null;
    const sent = grouped ? this.classificationSignals(cluster.id).filter(signal => grouped.has(signal.id)) : context.signals;
    const snapshot = sent && context.niche ? classificationInput(context.niche, cluster, sent) : current;
    const ids = grouped ? [...grouped] : snapshot.evidenceIds;
    const { nature, captive, solver, natureReason } = cluster;
    this.sql(`INSERT INTO signal_classifications
      (cluster_id,niche_id,source,phase,recorded_at,version,model,input_hash,evidence_ids,concern,verdict)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
      .run(cluster.id, cluster.nicheId, cluster.natureSource ?? 'model', phase, this.clock(), CLASSIFICATION_VERSION,
        phase === 'baseline' || phase === 'manual' ? null : context.model ?? DEFAULT_EXTRACT_MODEL,
        snapshot.hash, JSON.stringify(ids), classificationConcern(cluster), JSON.stringify({ nature, captive, solver, natureReason }));
  }

  /** Older databases cannot say which quotes a previous model saw. Preserve
   * the verdict and identify the initial comparison material as a baseline. */
  private baselineClassifications() {
    const missing = this.sql('SELECT id, automatic_nature FROM signal_clusters WHERE classification_hash IS NULL').all();
    if (!missing.length) return;
    this.transaction(() => {
      for (const { id, automatic_nature } of missing) {
        const cluster = this.getCluster(String(id));
        if (!cluster) continue;
        // An older manual override can have a restorable model verdict. Compare
        // new evidence with today's baseline even when the owner restores it later.
        if (cluster.natureSource === 'owner' && automatic_nature) {
          const saved = JSON.parse(String(automatic_nature));
          this.recordClassification({ ...cluster, natureSource: 'model', nature: saved.nature,
            solver: saved.solver ?? null, captive: saved.captive, natureReason: saved.reason ?? '' }, 'baseline');
        }
        if (cluster.nature) this.recordClassification(cluster, 'baseline');
        else this.refreshClassification(String(id));
      }
    });
  }

  private classificationDetail(id: string) {
    const row = this.sql(REVIEW_ROWS + ' WHERE c.id = ?').get(id) as ReviewRow | undefined;
    if (!row) return;
    const decision = row.decision ? this.sql('SELECT * FROM signal_classifications WHERE id = ?').get(row.decision) : undefined;
    return {
      version: row.version ?? CLASSIFICATION_VERSION, recordedAt: decision?.recorded_at ?? null,
      model: decision?.model ?? null, evidenceIds: parseList(decision?.evidence_ids),
      baseline: row.phase === 'baseline', reason: reviewReason(row), concern: row.concern, phase: row.phase,
    };
  }

  classificationPlan(model = DEFAULT_EXTRACT_MODEL) {
    const rows = this.sql(REVIEW_ROWS + ' ORDER BY c.id').all() as ReviewRow[];
    const last = this.sql("SELECT id FROM signal_runs WHERE kind = 'reclassify' ORDER BY rowid DESC LIMIT 1").get();
    return buildClassificationPlan(rows, model, String(last?.id ?? ''));
  }

  classificationCandidates(nicheId: string, scope: ClassificationScope | 'automatic', limit?: number): Cluster[] {
    const rows = this.sql(REVIEW_ROWS + ' WHERE c.niche_id = ?').all(nicheId) as ReviewRow[];
    const ids = rows.filter(row => matchesReview(row, scope, NATURE_MAX_ATTEMPTS)).map(row => row.id);
    if (!ids.length) return [];
    return this.sql(`${CLUSTER_SELECT} WHERE c.id IN (SELECT value FROM json_each(?))
      ORDER BY (c.nature IS NOT NULL AND c.solver IS NOT NULL), c.nature_attempts ASC,
        independent_origins DESC, signal_count DESC, c.created_at ASC, c.id ASC LIMIT ?`)
      .all(JSON.stringify(ids), limit ?? -1).map(toCluster);
  }

  /**
   * Stores what kind of problem the cluster is and who can solve it: one verdict. A classification made by the
   * owner is final for the model: a later 'model' call leaves all of it untouched, solver included, and
   * reports `applied: false`. When nature, captive or solver change, the card of the cluster is marked so it
   * receives them. `solver` left out keeps the stored one; null clears it back to undecided.
   */
  setClusterNature(id: string, input: ClassificationContext & { nature: ProblemNature; captive: boolean; solver?: ProblemSolver | null; reason?: string; source: NatureSource }): { cluster: Cluster; applied: boolean } {
    if (!input || typeof input !== 'object' || Array.isArray(input)) fail('Clasificación: se requiere un objeto.');
    if (!PROBLEM_NATURES.includes(input.nature)) fail('Clasificación: naturaleza desconocida. Usa app_defect, pricing, missing_feature, unmet_need o covered.');
    if (typeof input.captive !== 'boolean') fail('Clasificación: «captive» debe ser verdadero o falso.');
    if (input.solver !== undefined && input.solver !== null && !PROBLEM_SOLVERS.includes(input.solver)) {
      fail('Clasificación: «solver» desconocido. Usa third_party u owner_only.');
    }
    if (input.source !== 'model' && input.source !== 'owner') fail('Clasificación: origen desconocido.');
    const reason = input.reason === undefined ? '' : line(input.reason, 'Clasificación: motivo', 0, NATURE_REASON_MAX);
    return this.transaction(() => {
      const current = this.getCluster(id);
      if (!current) fail('Problema: no existe.');
      const cluster = current as Cluster;
      if (input.source === 'model' && cluster.natureSource === 'owner') return { cluster, applied: false };
      const solver = input.solver === undefined ? cluster.solver : input.solver;
      if (input.source === 'owner' && cluster.natureSource !== 'owner') {
        const previous = cluster.natureSource === 'model' ? JSON.stringify({
          nature: cluster.nature, captive: cluster.captive, solver: cluster.solver, reason: cluster.natureReason,
        }) : null;
        this.sql('UPDATE signal_clusters SET automatic_nature = ? WHERE id = ?').run(previous, cluster.id);
      }
      this.sql('UPDATE signal_clusters SET nature = ?, captive = ?, solver = ?, nature_source = ?, nature_reason = ? WHERE id = ?')
        .run(input.nature, input.captive ? 1 : 0, solver, input.source, reason, cluster.id);
      if (cluster.nature !== input.nature || cluster.captive !== input.captive || cluster.solver !== solver) {
        // Same mark as new signals: the next run, or the owner's own request, carries it to the card.
        this.sql('INSERT INTO signal_card_sync (cluster_id, marked_at) VALUES (?, ?) ON CONFLICT (cluster_id) DO NOTHING').run(cluster.id, this.clock());
      }
      if (input.source === 'model') {
        // An answer without a solver cannot authorize a fresh call forever.
        this.sql('UPDATE signal_clusters SET nature_attempts = CASE WHEN solver IS NULL AND ? THEN nature_attempts + 1 ELSE 0 END WHERE id = ?')
          .run(Number(input.phase === 'classify'), id);
      }
      const result = this.getCluster(id)!;
      this.recordClassification(result, input.source === 'owner' ? 'manual' : input.phase ?? 'classify', input);
      return { cluster: result, applied: true };
    });
  }

  /** Restore the last model verdict. A pre-existing override with no saved verdict
   * goes back to the normal classification queue without paying for a call here. */
  restoreClusterNature(id: string): Cluster {
    return this.transaction(() => {
      const row = this.sql('SELECT nature_source, automatic_nature FROM signal_clusters WHERE id = ?').get(id);
      if (!row) return fail('Problema: no existe.');
      if (row.nature_source === 'owner') {
        const saved = row.automatic_nature ? JSON.parse(String(row.automatic_nature)) : null;
        this.sql(`UPDATE signal_clusters SET nature = ?, captive = ?, solver = ?, nature_source = ?,
          nature_reason = ?, automatic_nature = NULL, nature_attempts = 0 WHERE id = ?`)
          .run(saved?.nature ?? null, saved?.captive ? 1 : 0, saved?.solver ?? null,
            saved ? 'model' : null, saved?.reason ?? '', id);
        this.sql('INSERT INTO signal_card_sync (cluster_id, marked_at) VALUES (?, ?) ON CONFLICT (cluster_id) DO NOTHING').run(id, this.clock());
        if (saved && !this.sql("SELECT 1 FROM signal_classifications WHERE cluster_id = ? AND source = 'model'").get(id)) {
          this.recordClassification(this.getCluster(id)!, 'baseline');
        }
      }
      return this.getCluster(id)!;
    });
  }

  /**
   * Clusters of the niche still due for classification: nobody classified them and they have attempts left.
   * Never-tried ones go first, so a batch that failed cannot keep the rest waiting; within the same number of
   * attempts, those backed by more independent origins lead: they are the next to become cards.
   */
  unclassifiedClusters(nicheId: string, limit: number): Cluster[] {
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_BATCH) fail('Problemas sin clasificar: límite inválido.');
    return this.sql(`${CLUSTER_SELECT} WHERE c.niche_id = ? AND c.nature IS NULL AND c.nature_attempts < ?
      ORDER BY c.nature_attempts ASC, independent_origins DESC, signal_count DESC, c.created_at ASC, c.id ASC LIMIT ?`)
      .all(String(nicheId), NATURE_MAX_ATTEMPTS, limit).map(toCluster);
  }

  /**
   * Every cluster of the niche a reclassification may touch: classified by the model or by nobody. The owner's
   * are never returned. Spent attempts do not count here: that memory only keeps a search from paying for the
   * same cluster run after run, and a reclassification is the owner asking. Those nobody has said who can solve
   * go first: they are the ones still on the previous rules. Then more origins first, so a run the budget cuts
   * short has already covered what matters most. No cap: the caller sends them in batches.
   * With `onlyPending`, only the ones still without a nature or a solver: what a run that stopped left behind,
   * so repeating it neither pays again for the rest nor changes their verdict.
   */
  reclassifiableClusters(nicheId: string, options: { onlyPending?: boolean } = {}): Cluster[] {
    const pending = options.onlyPending === true ? 'AND (c.solver IS NULL OR c.nature IS NULL)' : '';
    return this.sql(`${CLUSTER_SELECT} WHERE c.niche_id = ? AND (c.nature_source IS NULL OR c.nature_source <> 'owner') ${pending}
      ORDER BY (c.solver IS NULL) DESC, independent_origins DESC, signal_count DESC, c.created_at ASC, c.id ASC`).all(String(nicheId)).map(toCluster);
  }

  /**
   * Clusters the model classified before it was asked who can solve them: they have a nature and no solver.
   * A reclassification is what gives them one. The owner's own and the unclassified ones are not counted.
   */
  solverPendingCount(nicheId?: string): number {
    const pending = "nature IS NOT NULL AND solver IS NULL AND nature_source = 'model'";
    const row = nicheId === undefined
      ? this.sql(`SELECT COUNT(*) AS total FROM signal_clusters WHERE ${pending}`).get()
      : this.sql(`SELECT COUNT(*) AS total FROM signal_clusters WHERE ${pending} AND niche_id = ?`).get(String(nicheId));
    return Number(row?.total ?? 0);
  }

  /** Bound retries for both missing and superseded verdicts. Never change a current or manual decision. */
  recordNatureAttempts(clusterIds: string[], options: { includeIncomplete?: boolean } = {}): number {
    if (!Array.isArray(clusterIds) || clusterIds.length > MAX_BATCH || clusterIds.some(id => typeof id !== 'string')) {
      fail('Clasificación: lista de problemas inválida.');
    }
    return this.transaction(() => {
      let counted = 0;
      for (const id of new Set(clusterIds)) {
        const row = this.sql(REVIEW_ROWS + ' WHERE c.id = ?').get(id) as ReviewRow | undefined;
        if (!row || (row.nature && !row.solver && !options.includeIncomplete)) continue;
        if (matchesReview(row, 'automatic', NATURE_MAX_ATTEMPTS)) {
          counted += Number(this.sql('UPDATE signal_clusters SET nature_attempts = nature_attempts + 1 WHERE id = ?').run(id).changes);
        }
      }
      return counted;
    });
  }

  /** Unclassified clusters that used up their attempts: no run sends them again until the owner asks. */
  stalledClassificationCount(): number {
    return Number(this.sql('SELECT COUNT(*) AS total FROM signal_clusters WHERE nature IS NULL AND nature_attempts >= ?').get(NATURE_MAX_ATTEMPTS)?.total ?? 0);
  }

  /** Gives the stalled clusters their attempts back, for the next run. Returns how many. */
  retryClassification(): number {
    return Number(this.sql('UPDATE signal_clusters SET nature_attempts = 0 WHERE nature IS NULL AND nature_attempts >= ?').run(NATURE_MAX_ATTEMPTS).changes);
  }

  /** True while the cluster has signals or a classification its card has not received yet. */
  cardSyncPending(clusterId: string): boolean {
    return typeof clusterId === 'string' && Boolean(this.sql('SELECT 1 FROM signal_card_sync WHERE cluster_id = ?').get(clusterId));
  }

  /** The card of the cluster now holds every signal assigned so far. */
  markCardSynced(clusterId: string): void {
    this.sql('DELETE FROM signal_card_sync WHERE cluster_id = ?').run(String(clusterId));
  }

  linkOpportunity(clusterId: string, opportunityId: string | null): Cluster {
    const value = opportunityId === null ? null : identifier(opportunityId, 'Problema: identificador de la ficha');
    return this.transaction(() => {
      const changed = this.sql('UPDATE signal_clusters SET opportunity_id = ?, updated_at = ? WHERE id = ?')
        .run(value, this.clock(), String(clusterId)).changes;
      if (Number(changed) === 0) fail('Problema: no existe.');
      // A card is linked right after being built from every signal of the cluster.
      if (value !== null) this.markCardSynced(String(clusterId));
      return this.getCluster(clusterId) as Cluster;
    });
  }

  // ---- Unions of related problems -----------------------------------------

  /** The problems of the niche a union may take: every one a third party could solve, decided or not. More origins first. */
  mergeCandidates(nicheId: string): Cluster[] {
    return this.sql(`${CLUSTER_SELECT} WHERE c.niche_id = ? AND c.solver IS NOT 'owner_only'
      ORDER BY independent_origins DESC, signal_count DESC, c.created_at ASC, c.id ASC`).all(String(nicheId)).map(toCluster);
  }

  /** How many problems a merge run would compare: the addressable ones of every niche that has at least two. */
  mergeCandidateCount(): number {
    return [...this.mergeCandidateCounts().values()].reduce((sum, total) => sum + total, 0);
  }

  mergeCandidateCounts(): Map<string, number> {
    const rows = this.sql(`SELECT niche_id, COUNT(*) AS total FROM signal_clusters
      WHERE solver IS NOT 'owner_only' GROUP BY niche_id HAVING COUNT(*) >= 2`).all();
    return new Map(rows.map(row => [String(row.niche_id), Number(row.total)]));
  }

  getMerge(id: string): ClusterMerge | null {
    if (typeof id !== 'string') return null;
    const row = this.sql('SELECT * FROM signal_cluster_merges WHERE id = ?').get(id);
    return row ? toMerge(row) : null;
  }

  /** Unions in the order they were made. Only the ones still in force, unless `undone` asks for the separated ones instead. */
  listMerges(filter: { nicheId?: string; survivorId?: string; undone?: boolean } = {}): ClusterMerge[] {
    const conditions = [filter.undone === true ? 'undone_at IS NOT NULL' : 'undone_at IS NULL'];
    const values: string[] = [];
    if (filter.nicheId !== undefined) { conditions.push('niche_id = ?'); values.push(String(filter.nicheId)); }
    if (filter.survivorId !== undefined) { conditions.push('survivor_id = ?'); values.push(String(filter.survivorId)); }
    return this.sql(`SELECT * FROM signal_cluster_merges WHERE ${conditions.join(' AND ')} ORDER BY rowid ASC`).all(...values).map(toMerge);
  }

  /**
   * Pairs of problems of the niche the owner separated, as `mergePairKey` names them. «Separar» is the owner's
   * word: no later run puts two of them together again.
   */
  separatedPairs(nicheId: string): Set<string> {
    const pairs = new Set<string>();
    const separated = this.listMerges({ nicheId, undone: true });
    if (!separated.length) return pairs;
    // A user veto follows both members if other problems absorb them later.
    // The planner and the final transaction check the same live pair IDs.
    const holder = this.currentHolder(nicheId);
    for (const merge of separated) {
      const ids = merge.members.map(member => holder(member.id));
      for (let first = 0; first < ids.length; first++) {
        for (let second = first + 1; second < ids.length; second++) pairs.add(mergePairKey(ids[first], ids[second]));
      }
    }
    return pairs;
  }

  private currentHolder(nicheId: string, merges = this.listMerges({ nicheId })) {
    const absorbedBy = new Map<string, string>();
    for (const merge of merges) for (const member of merge.members) if (!member.survivor) absorbedBy.set(member.id, merge.survivorId);
    return (id: string) => {
      for (let hops = 0; absorbedBy.has(id) && hops < merges.length; hops++) id = absorbedBy.get(id)!;
      return id;
    };
  }

  /**
   * The key of every problem a union of the niche absorbed, with the problem that holds its signals now. Grouping
   * reads it so a complaint about an absorbed problem joins the united one instead of creating it again.
   */
  absorbedKeys(nicheId: string): Map<string, string> {
    const merges = this.listMerges({ nicheId });
    const current = this.currentHolder(nicheId, merges);
    const keys = new Map<string, string>();
    for (const merge of merges) {
      const holder = current(merge.survivorId);
      if (!this.sql('SELECT 1 FROM signal_clusters WHERE id = ?').get(holder)) continue;
      for (const member of merge.members) if (!member.survivor && !keys.has(member.semanticKey)) keys.set(member.semanticKey, holder);
    }
    return keys;
  }

  /** How many original problems a problem stands for: itself and every one the unions still in force brought to it, whatever those had absorbed before included. */
  private originalsBehind(clusterId: string): number {
    const seen = new Set([clusterId]);
    const pending = [clusterId];
    while (pending.length) {
      for (const merge of this.listMerges({ survivorId: pending.pop() as string })) {
        for (const member of merge.members) {
          if (member.survivor || seen.has(member.id)) continue;
          seen.add(member.id);
          pending.push(member.id);
        }
      }
    }
    return seen.size;
  }

  /**
   * Unites problems one product would solve: the survivor takes every signal of the others, which stop existing as
   * rows of their own. Origins, requests, workarounds and priority are not written anywhere: they are derived from
   * the signals and the classification on every read, exactly as for any other problem, so one person seen in two
   * of the united problems still counts once. The row of the union keeps each problem as it was and the signals it
   * held, which is what `undoMerge` needs.
   *
   * What it refuses, whoever asks: a result that would stand for more than MAX_MERGE_MEMBERS original problems,
   * counting the ones earlier unions already put behind each of them; problems of two niches (a signal always belongs to the niche of its problem);
   * anything only its owner can fix; absorbing a problem that has a ficha (two fichas are never united) or one the
   * owner classified (its correction would be lost: it can only be the survivor); and two problems the owner separated.
   * The survivor keeps its own classification. It takes the united title and problem unless it has a ficha, whose
   * report was written about the problem as it was.
   */
  mergeClusters(input: { survivorId: string; absorbedIds: string[]; title: string; problem: string; solution: string; reason?: string; runId?: string }): { merge: ClusterMerge; cluster: Cluster } {
    if (!input || typeof input !== 'object' || Array.isArray(input)) fail('Unión: se requiere un objeto.');
    if (typeof input.survivorId !== 'string' || !Array.isArray(input.absorbedIds) || input.absorbedIds.some(id => typeof id !== 'string')) fail('Unión: lista de problemas inválida.');
    const absorbedIds = [...new Set(input.absorbedIds)];
    if (!absorbedIds.length || absorbedIds.includes(input.survivorId)) fail('Unión: se necesitan al menos dos problemas distintos.');
    if (absorbedIds.length + 1 > MAX_MERGE_MEMBERS) fail(`Unión: admite como máximo ${MAX_MERGE_MEMBERS} problemas.`);
    const title = line(input.title, 'Unión: título', 3, 160);
    const problem = block(input.problem, 'Unión: problema', 3, 800).trim();
    const solution = line(input.solution, 'Unión: solución común', 3, 300);
    const reason = input.reason === undefined ? '' : line(input.reason, 'Unión: motivo', 0, 300);
    const runId = input.runId === undefined ? null : identifier(input.runId, 'Unión: ejecución');
    return this.transaction(() => {
      const survivor = this.getCluster(input.survivorId);
      if (!survivor) return fail('Unión: el problema que sobrevive no existe.');
      const absorbed: Cluster[] = [];
      for (const id of absorbedIds) {
        const cluster = this.getCluster(id);
        if (!cluster) return fail('Unión: uno de los problemas no existe.');
        absorbed.push(cluster);
      }
      const all = [survivor, ...absorbed];
      if (all.some(cluster => cluster.nicheId !== survivor.nicheId)) fail('Unión: los problemas son de nichos distintos.');
      if (all.some(cluster => cluster.solver === 'owner_only')) fail('Unión: un problema que solo arregla su dueño no se une con uno abordable.');
      for (const cluster of absorbed) {
        if (cluster.opportunityId) fail(survivor.opportunityId ? 'Unión: dos problemas con ficha no se unen.' : 'Unión: un problema con ficha no puede ser absorbido; tiene que ser el que sobrevive.');
        if (cluster.natureSource === 'owner') fail('Unión: un problema que clasificaste tú no puede ser absorbido; tiene que ser el que sobrevive.');
      }
      // Counted over everything the unions still in force already put behind each of them, not only over this call.
      const reunited = all.reduce((total, cluster) => total + this.originalsBehind(cluster.id), 0);
      if (reunited > MAX_MERGE_MEMBERS) fail(`Unión: reuniría ${reunited} problemas en uno solo; el máximo es ${MAX_MERGE_MEMBERS}.`);
      const apart = this.separatedPairs(survivor.nicheId);
      for (let first = 0; first < all.length; first++) {
        for (let second = first + 1; second < all.length; second++) {
          if (apart.has(mergePairKey(all[first].id, all[second].id))) fail('Unión: separaste antes dos de estos problemas.');
        }
      }
      const members: MergeMember[] = all.map((cluster, index) => ({
        id: cluster.id, semanticKey: cluster.semanticKey, title: cluster.title, problem: cluster.problem, opportunityId: cluster.opportunityId,
        createdAt: cluster.createdAt, updatedAt: cluster.updatedAt, nature: cluster.nature, captive: cluster.captive, natureSource: cluster.natureSource,
        natureReason: cluster.natureReason, natureAttempts: cluster.natureAttempts, solver: cluster.solver,
        signalIds: this.sql('SELECT id FROM signal_signals WHERE cluster_id = ? ORDER BY rowid ASC').all(cluster.id).map(row => String(row.id)),
        signalCount: cluster.signalCount, independentOrigins: cluster.independentOrigins, survivor: index === 0,
      }));
      const now = this.clock();
      for (const cluster of absorbed) {
        this.sql('UPDATE signal_signals SET cluster_id = ? WHERE cluster_id = ?').run(survivor.id, cluster.id);
        this.sql('DELETE FROM signal_card_sync WHERE cluster_id = ?').run(cluster.id);
        this.sql('DELETE FROM signal_clusters WHERE id = ?').run(cluster.id);
      }
      const retitled = survivor.opportunityId === null;
      if (retitled) this.sql('UPDATE signal_clusters SET title = ?, problem = ?, updated_at = ? WHERE id = ?').run(title, problem, now, survivor.id);
      else this.sql('UPDATE signal_clusters SET updated_at = ? WHERE id = ?').run(now, survivor.id);
      this.refreshClassification(survivor.id);
      // Same mark as new signals: the ficha of the survivor, if it has one, receives the quotes it just took in.
      this.sql('INSERT INTO signal_card_sync (cluster_id, marked_at) VALUES (?, ?) ON CONFLICT (cluster_id) DO NOTHING').run(survivor.id, now);
      const id = randomUUID();
      this.sql(`
        INSERT INTO signal_cluster_merges (id, niche_id, survivor_id, title, problem, solution, reason, members, retitled, run_id, created_at, undone_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
      `).run(id, survivor.nicheId, survivor.id, title, problem, solution, reason, JSON.stringify(members), retitled ? 1 : 0, runId, now);
      return { merge: this.getMerge(id) as ClusterMerge, cluster: this.getCluster(survivor.id) as Cluster };
    });
  }

  /**
   * «Separar»: every absorbed problem comes back as it was, with its own id, fields and classification, and takes
   * back the signals it held. The survivor gets its title and problem back. Signals that reached the survivor after
   * the union stay with it: nobody can say which of the original problems they belonged to. A problem that comes
   * back to a key another problem took meanwhile gets a numbered key. The row stays, marked as separated, so the
   * same problems are never united again on their own; one transaction, nothing half done.
   * The ficha of the survivor is not touched here: the caller rebuilds it, and the mark left on the survivor makes
   * the next run do it if the caller could not.
   */
  undoMerge(id: string): { merge: ClusterMerge; survivor: Cluster; restored: Cluster[] } {
    return this.transaction(() => {
      const merge = this.getMerge(id);
      if (!merge) return fail('Unión: no existe.');
      if (merge.undoneAt !== null) fail('Esa unión ya estaba separada.');
      const survivor = this.getCluster(merge.survivorId);
      if (!survivor) return fail('El problema que resultó de esta unión se unió después a otro: separa antes esa otra unión.');
      const original = merge.members.find(member => member.survivor && member.id === merge.survivorId);
      const absorbed = merge.members.filter(member => !member.survivor);
      if (!original || !absorbed.length) return fail('Unión: sus datos están dañados y no se puede separar.');
      for (const member of absorbed) {
        if (this.sql('SELECT 1 FROM signal_clusters WHERE id = ?').get(member.id)) fail('Unión: uno de sus problemas ya existe y no se puede restaurar.');
        let key = member.semanticKey;
        for (let suffix = 2; this.sql('SELECT 1 FROM signal_clusters WHERE niche_id = ? AND semantic_key = ?').get(merge.nicheId, key); suffix++) {
          key = `${member.semanticKey.slice(0, 74).replace(/-+$/, '')}-${suffix}`;
        }
        this.sql(`
          INSERT INTO signal_clusters (id, niche_id, semantic_key, title, problem, opportunity_id, created_at, updated_at,
            nature, captive, nature_source, nature_reason, nature_attempts, solver)
          VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(member.id, merge.nicheId, key, member.title, member.problem, member.createdAt, member.updatedAt,
          member.nature, member.captive ? 1 : 0, member.natureSource, member.natureReason, member.natureAttempts, member.solver);
        // Only the signals still with the survivor go back: one deleted meanwhile is gone, and none is taken from a third problem.
        for (const signalId of member.signalIds) {
          this.sql('UPDATE signal_signals SET cluster_id = ? WHERE id = ? AND cluster_id = ?').run(member.id, signalId, survivor.id);
        }
      }
      const now = this.clock();
      const later = this.sql(`SELECT * FROM signal_cluster_merges WHERE survivor_id = ? AND undone_at IS NULL
        AND rowid > (SELECT rowid FROM signal_cluster_merges WHERE id = ?) ORDER BY rowid ASC`).all(survivor.id, merge.id).map(toMerge);
      // What a later union remembers of the survivor is corrected in memory and written once per union.
      const remembered = new Map<string, MergeMember[]>();
      const correct = (target: ClusterMerge, change: (member: MergeMember) => MergeMember) =>
        remembered.set(target.id, (remembered.get(target.id) ?? target.members).map(member => member.survivor ? change(member) : member));
      if (merge.retitled) {
        // A later union wrote its own title over this one: what comes back then is the title that union remembers.
        const next = later.find(candidate => candidate.retitled);
        if (next) correct(next, member => ({ ...member, title: original.title, problem: original.problem }));
        else this.sql('UPDATE signal_clusters SET title = ?, problem = ? WHERE id = ?').run(original.title, original.problem, survivor.id);
      }
      if (later.length) {
        // The same goes for its date. The union made right after this one remembers the date this one left; if
        // nothing touched the problem between the two, it now remembers the one from before, and gives it back
        // when it is separated in turn. The date of the problem itself is that later union's: it stays.
        correct(later[0], member => member.updatedAt === merge.createdAt ? { ...member, updatedAt: original.updatedAt } : member);
      } else {
        // Untouched since the union, the survivor goes back to its own date; anything later is a change of its own.
        this.sql('UPDATE signal_clusters SET updated_at = ? WHERE id = ?').run(survivor.updatedAt === merge.createdAt ? original.updatedAt : now, survivor.id);
      }
      for (const [mergeId, members] of remembered) this.sql('UPDATE signal_cluster_merges SET members = ? WHERE id = ?').run(JSON.stringify(members), mergeId);
      this.sql('INSERT INTO signal_card_sync (cluster_id, marked_at) VALUES (?, ?) ON CONFLICT (cluster_id) DO NOTHING').run(survivor.id, now);
      this.refreshClassification(survivor.id);
      for (const member of absorbed) {
        // A problem absorbed before this migration had no row at baseline time.
        if (member.nature && !this.sql('SELECT 1 FROM signal_classifications WHERE cluster_id = ?').get(member.id)) {
          this.recordClassification(this.getCluster(member.id)!, 'baseline');
        } else this.refreshClassification(member.id);
      }
      // The lists of signals are only needed to separate: once done, the row keeps who was united and nothing else.
      const kept = merge.members.map(member => ({ ...member, signalIds: [] }));
      this.sql('UPDATE signal_cluster_merges SET undone_at = ?, members = ? WHERE id = ?').run(now, JSON.stringify(kept), merge.id);
      return {
        merge: this.getMerge(merge.id) as ClusterMerge, survivor: this.getCluster(survivor.id) as Cluster,
        restored: absorbed.map(member => this.getCluster(member.id) as Cluster),
      };
    });
  }

  // ---- Runs ---------------------------------------------------------------

  /** `kind` defaults to a search, which is what every run was before reclassification existed. */
  recordRun(run: { id?: string; kind?: SignalRunKind; startedAt: number; finishedAt: number; status: SignalRunStatus; summary: Record<string, unknown> }): SignalRun {
    if (!run || typeof run !== 'object') fail('Ejecución: se requiere un objeto.');
    const id = run.id === undefined ? randomUUID() : identifier(run.id, 'Ejecución: identificador');
    const kind = run.kind === undefined ? 'search' : run.kind;
    if (!SIGNAL_RUN_KINDS.includes(kind)) fail(`Ejecución: tipo desconocido. ${RUN_KINDS_TEXT}`);
    const startedAt = timestamp(run.startedAt, 'Ejecución: inicio');
    const finishedAt = timestamp(run.finishedAt, 'Ejecución: fin');
    if (finishedAt < startedAt) fail('Ejecución: el fin no puede ser anterior al inicio.');
    if (!RUN_STATUSES.includes(run.status)) fail('Ejecución: estado desconocido.');
    if (!run.summary || typeof run.summary !== 'object' || Array.isArray(run.summary)) fail('Ejecución: el resumen debe ser un objeto.');
    // Keep the exact IDs outside the capped narrative summary. Old runs stay distinguishable.
    const { lowPriorityHeldIds, ...rest } = run.summary;
    const ids = Array.isArray(lowPriorityHeldIds) && lowPriorityHeldIds.every(id => typeof id === 'string' && id.length <= 120)
      ? JSON.stringify(lowPriorityHeldIds) : null;
    let summary: string;
    try { summary = JSON.stringify(ids ? rest : run.summary); } catch { return fail('Ejecución: el resumen no se puede serializar.'); }
    if (typeof summary !== 'string' || summary.length > MAX_SUMMARY_BYTES) fail('Ejecución: el resumen es demasiado grande.');
    return this.transaction(() => {
      this.sql('INSERT INTO signal_runs (id, started_at, finished_at, status, summary, kind, held_ids) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(id, startedAt, finishedAt, run.status, summary, kind, ids);
      this.sql(`DELETE FROM signal_runs WHERE id NOT IN (
        SELECT id FROM signal_runs ORDER BY finished_at DESC, rowid DESC LIMIT ?)`).run(MAX_RUNS_KEPT);
      return toRun(this.sql('SELECT * FROM signal_runs WHERE id = ?').get(id) as Row);
    });
  }

  /** Report only counters, never credentials, URLs or the raw contents of a source check. */
  lastRedditCheck() {
    const rows = this.sql(`SELECT json_extract(summary, '$.sourceChecks.reddit.checkedAt') AS checkedAt,
        json_extract(summary, '$.sourceChecks.reddit.received') AS received,
        json_extract(summary, '$.sourceChecks.reddit.notes') AS notes
      FROM signal_runs WHERE CASE WHEN json_valid(summary) THEN json_type(summary, '$.sourceChecks.reddit') = 'object' ELSE 0 END
      ORDER BY finished_at DESC, rowid DESC`).all().filter(row =>
        Number.isSafeInteger(row.checkedAt) && Number(row.checkedAt) > 0 &&
        Number.isSafeInteger(row.received) && Number(row.received) >= 0);
    const latest = rows[0];
    return latest ? { checkedAt: Number(latest.checkedAt), received: Number(latest.received),
      notes: Number(latest.notes) || 0, lastSuccessAt: Number(rows.find(row => Number(row.received) > 0)?.checkedAt) || null } : null;
  }

  lastRunId(): string | null {
    const row = this.sql('SELECT id FROM signal_runs ORDER BY finished_at DESC, rowid DESC LIMIT 1').get();
    return row ? String(row.id) : null;
  }

  /** Most recent first. With `kind`, only the runs of that kind: the daily schedule asks for the last search. */
  recentRuns(limit = 10, kind?: SignalRunKind): SignalRun[] {
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_RUNS_KEPT) fail('Ejecuciones: límite inválido.');
    if (kind === undefined) return this.sql('SELECT * FROM signal_runs ORDER BY finished_at DESC, rowid DESC LIMIT ?').all(limit).map(toRun);
    if (!SIGNAL_RUN_KINDS.includes(kind)) fail(`Ejecuciones: tipo desconocido. ${RUN_KINDS_TEXT}`);
    return this.sql('SELECT * FROM signal_runs WHERE kind = ? ORDER BY finished_at DESC, rowid DESC LIMIT ?').all(kind, limit).map(toRun);
  }

  // ---- Settings -----------------------------------------------------------

  getSetting(key: string): string | null {
    if (typeof key !== 'string') return null;
    const row = this.sql('SELECT value FROM signal_settings WHERE key = ?').get(key);
    return row ? String(row.value) : null;
  }

  setSettings(changes: Record<string, string>): void {
    this.transaction(() => {
      for (const [key, value] of Object.entries(changes)) this.setSetting(key, value);
    });
  }

  setSetting(key: string, value: string): void {
    if (typeof key !== 'string' || !/^[a-z][a-z0-9_.-]{0,63}$/.test(key)) fail('Ajuste: clave inválida.');
    // All forty valid identifiers, their JSON quotes and separators must fit.
    const limit = key === 'schedule.pass.daily' || key === 'schedule.pass.weekly' ? 8192
      : key === 'weekly.niches' ? MAX_NICHES * (64 + 3) + 1 : 2000;
    if (typeof value !== 'string' || value.length > limit || CONTROL.test(value)) fail('Ajuste: el valor debe ser texto de hasta ' + (limit === 2000 ? '2.000' : limit) + ' caracteres.');
    this.sql(`
      INSERT INTO signal_settings (key, value, updated_at) VALUES (?, ?, ?)
      ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `).run(key, value, this.clock());
  }

  // ---- API view -----------------------------------------------------------

  /**
   * Where the problems of the active niches stand, as the tabs of the panel count them (2026-11-21): `play`, with an
   * open ficha, or high or medium priority with the origins for one and no ficha yet; `waiting`, high or medium with
   * no ficha and fewer origins; `decided`, high or medium whose ficha is dismissed. Low priority is counted apart, in
   * `clusterTotals.defects`. `cardOpen` says whether a ficha is open (true), dismissed (false) or not there (null).
   */
  clusterStages(cardOpen: (opportunityId: string) => boolean | null): { play: number; waiting: number; decided: number } {
    const stages = { play: 0, waiting: 0, decided: 0 };
    for (const row of this.rankedClusters()) {
      if (!row.enabled) continue;
      const card = typeof row.opportunity_id === 'string' ? cardOpen(row.opportunity_id) : null;
      if (card === true) { stages.play++; continue; }
      if (row.priority === 2) continue;
      stages[card === false ? 'decided' : row.independent_origins >= MIN_INDEPENDENT_SIGNALS ? 'play' : 'waiting']++;
    }
    return stages;
  }


  /**
   * Everything GET /api/signals needs from the store. Clusters carry up to 8 signals, strongest and newest first.
   * `runs` are the ten most recent, followed by the last of any kind not among them.
   * Clusters come by independent origins, then by priority, demand and last update. The cap applies after
   * ordering, so ties at the cutoff still use those same criteria. `clusterTotals` counts every stored cluster so the
   * panel never passes the cap off as the total.
   */
  overview(options: { page?: ClusterQuery; brief?: boolean } = {}): SignalOverview {
    // Problems of an inactive niche are out of the list and of these counts; `inactive` says how many there are.
    const clusterTotals = { all: 0, needs: 0, defects: 0, ownerOnly: 0, solverPending: this.solverPendingCount(), ready: 0, covered: 0, inactive: 0 };
    for (const row of this.rankedClusters()) {
      if (!row.enabled) { clusterTotals.inactive++; continue; }
      const low = row.priority === 2;
      clusterTotals.all++;
      clusterTotals[low ? 'defects' : 'needs']++;
      if (!low && row.independent_origins >= MIN_INDEPENDENT_SIGNALS) clusterTotals.ready++;
      if (row.nature === 'covered' && row.solver !== 'owner_only') clusterTotals.covered++;
      if (row.solver === 'owner_only') clusterTotals.ownerOnly++;
    }
    const list = options.page ? this.panelPage(options.page) : options.brief ? { clusters: [], unclustered: [] } : {
      clusters: this.legacyClusters(),
      unclustered: this.sql(`SELECT * FROM signal_signals WHERE cluster_id IS NULL ORDER BY ${SIGNAL_ORDER} LIMIT 100`).all().map(toSignal),
    };
    // The ten most recent runs and, behind them, the last one of each kind that is older than those: the panel
    // shows the last reclassification and the last union however many searches came after.
    const runs = this.recentRuns(10);
    const earlier = SIGNAL_RUN_KINDS.filter(kind => !runs.some(run => run.kind === kind)).flatMap(kind => this.recentRuns(1, kind));
    runs.push(...earlier.sort((left, right) => right.finishedAt - left.finishedAt));
    return {
      niches: this.listNiches(),
      ...list,
      runs,
      pendingItems: this.pendingCount(),
      pendingByNiche: this.pendingByNiche(),
      errorItems: this.errorCount(),
      clusterTotals,
      classificationStalled: this.stalledClassificationCount(),
      nicheStats: this.nicheStats(),
    };
  }

  /**
   * What each niche yields, for the Nichos view: its problems, how many are high or medium priority, how many of
   * those reach MIN_INDEPENDENT_SIGNALS origins, the ones only their owner can fix, its signals by source and its
   * downloaded items. Every niche is there, active or not, with zeros when it has nothing yet. Free: plain counts.
   */
  nicheStats(): SignalOverview['nicheStats'] {
    const stats: SignalOverview['nicheStats'] = {};
    for (const niche of this.listNiches()) stats[niche.id] = { problems: 0, needs: 0, ready: 0, ownerOnly: 0, signals: 0, items: 0, bySource: {} };
    for (const row of this.rankedClusters()) {
      const entry = stats[row.niche_id];
      const low = row.priority === 2;
      entry.problems++;
      if (!low) entry.needs++;
      if (!low && row.independent_origins >= MIN_INDEPENDENT_SIGNALS) entry.ready++;
      if (row.solver === 'owner_only') entry.ownerOnly++;
    }
    for (const row of this.sql('SELECT niche_id, source, COUNT(*) AS total FROM signal_signals GROUP BY niche_id, source').all()) {
      const entry = stats[String(row.niche_id)];
      if (!entry) continue;
      entry.bySource[String(row.source) as SignalSource] = Number(row.total);
      entry.signals += Number(row.total);
    }
    for (const row of this.sql('SELECT niche_id, COUNT(*) AS total FROM signal_raw_items GROUP BY niche_id').all()) {
      const entry = stats[String(row.niche_id)];
      if (entry) entry.items = Number(row.total);
    }
    return stats;
  }

  private legacyClusters() {
    const merges = new Map<string, ClusterMergeView[]>();
    for (const merge of this.listMerges()) merges.set(merge.survivorId, [...(merges.get(merge.survivorId) ?? []), toMergeView(merge)]);
    return this.sql(`${CLUSTER_PANEL_SELECT} WHERE c.niche_id IN (SELECT id FROM signal_niches WHERE enabled = 1) ORDER BY ${CLUSTER_PANEL_ORDER} LIMIT ?`)
      .all(OVERVIEW_CLUSTERS).map(toCluster).map(cluster => ({
        ...cluster, signals: this.clusterQuotes(cluster.id, CLUSTER_SIGNALS_SHOWN), merges: merges.get(cluster.id) ?? [],
      }));
  }

  /** Up to 30 latest analysed inputs per channel. A rejected item stays in the
   * denominator. Never infer that a channel caused a downstream decision. */
  sourceSample(now = this.clock()) {
    const sample = this.sql(`WITH latest AS (
      SELECT i.id, i.source, i.status,
        row_number() OVER (PARTITION BY i.source ORDER BY i.fetched_at DESC, i.rowid DESC) AS position
      FROM signal_raw_items i WHERE i.status IN ('extracted','irrelevant') AND i.fetched_at <= ?
    )
    SELECT l.source, l.status, s.id, s.origin_key AS originKey, s.url, s.quote, s.published_at AS publishedAt,
      c.opportunity_id AS cardId, s.cluster_id AS clusterId,
      EXISTS(SELECT 1 FROM signal_signals a WHERE a.cluster_id=s.cluster_id AND a.source!=s.source
        AND a.origin_key<>s.origin_key AND a.url<>'' AND a.quote<>s.quote) AS another
    FROM latest l LEFT JOIN signal_signals s ON s.item_id=l.id
      LEFT JOIN signal_clusters c ON c.id=s.cluster_id WHERE l.position<=30`).all(now) as Row[];
    const grouped = Map.groupBy(sample, item => item.source as SignalSource);
    return [...grouped].map(([source, rows])=>{
      const citations = rows.filter(item => item.id && item.url && item.originKey);
      const recent = citations.filter(item=>item.publishedAt && item.publishedAt<=now && item.publishedAt>=now-365*86_400_000);
      const cards = new Set(citations.map(item=>item.cardId).filter(Boolean));
      return { source, analysed: rows.length, origins: distinctOrigins(citations),
        dated: citations.filter(item=>item.publishedAt>0 && item.publishedAt<=now).length, recent: distinctOrigins(recent),
        cross: new Set(citations.filter(item=>item.another).map(item=>item.clusterId)).size, cards: [...cards] as string[] };
    });
  }

  nicheReport(stats = this.nicheStats()) {
    return this.timedNicheReport(stats).report;
  }

  /** Exact next change in a rolling count, even if the database stays untouched. */
  timedNicheReport(stats: SignalOverview['nicheStats']) {
    const now = this.clock(), since = now - 30 * 86_400_000;
    const future = this.sql(`SELECT
      (SELECT MIN(created_at) FROM signal_signals WHERE created_at > ?) AS extraction,
      (SELECT MIN(last_seen_at) FROM signal_item_observations WHERE last_seen_at > ?) AS observation`).get(now, now);
    let validUntil = Math.min(Number(future?.extraction ?? Infinity), Number(future?.observation ?? Infinity));
    const report = Object.fromEntries(this.listNiches().map(niche => [niche.id, {
      ...stats[niche.id], addressable: 0, addressableReady: 0, near: 0, observed30d: 0, shared30d: 0, signals30d: 0,
      appStoreTermNext: niche.appStoreTerms.length ? this.getSetting(appStoreTermRotationKey(niche.id)) : null,
      appStoreNext: niche.appStoreIds.length ? this.getSetting(appStoreRotationKey(niche.id)) : null,
      extracted: {} as Record<number, { current: number; previous: number }>,
    }]));
    for (const row of this.rankedClusters()) {
      if (row.solver !== 'third_party') continue;
      const entry = report[row.niche_id];
      entry.addressable++;
      if (row.independent_origins >= MIN_INDEPENDENT_SIGNALS) entry.addressableReady++;
      if (row.independent_origins === MIN_INDEPENDENT_SIGNALS - 1) entry.near++;
    }
    for (const row of this.sql(`SELECT o.niche_id, MIN(o.last_seen_at) AS earliest, COUNT(*) AS observed, SUM(o.niche_id <> i.niche_id) AS shared,
      SUM(s.id IS NOT NULL) AS signals
      FROM signal_item_observations o JOIN signal_raw_items i ON i.id = o.item_id
      LEFT JOIN signal_signals s ON s.item_id = i.id AND s.created_at <= ?
      WHERE o.last_seen_at BETWEEN ? AND ? GROUP BY o.niche_id`).all(now, since, now)) {
      const entry = report[String(row.niche_id)];
      validUntil = Math.min(validUntil, Number(row.earliest) + 30 * 86_400_000 + 1);
      if (entry) Object.assign(entry, { observed30d: Number(row.observed), shared30d: Number(row.shared), signals30d: Number(row.signals) });
    }
    // Cohorts by extraction date. Rediscovering an item never moves it between periods.
    const windows = [7, 30, 90];
    const counts = windows.map(days => `
      SUM(created_at >= ?) AS current_${days},
      SUM(created_at >= ? AND created_at < ?) AS previous_${days},
      MIN(created_at) FILTER (WHERE created_at >= ?) AS first_current_${days},
      MIN(created_at) FILTER (WHERE created_at >= ?) AS first_period_${days}`).join(', ');
    const bounds = windows.flatMap(days => {
      const ms = days * 86_400_000;
      return [now - ms, now - 2 * ms, now - ms, now - ms, now - 2 * ms];
    });
    for (const entry of Object.values(report)) {
      for (const days of windows) entry.extracted[days] = { current: 0, previous: 0 };
    }
    for (const row of this.sql(`SELECT niche_id, ${counts} FROM signal_signals
      WHERE created_at BETWEEN ? AND ? GROUP BY niche_id`).all(...bounds, now - 180 * 86_400_000, now)) {
      const entry = report[String(row.niche_id)];
      if (entry) for (const days of windows) {
        entry.extracted[days] = { current: Number(row[`current_${days}`]), previous: Number(row[`previous_${days}`]) };
        const ms = days * 86_400_000;
        validUntil = Math.min(validUntil, Number(row[`first_current_${days}`] ?? Infinity) + ms + 1,
          Number(row[`first_period_${days}`] ?? Infinity) + 2 * ms + 1);
      }
    }
    return { report, measuredAt: now, validUntil };
  }
}

