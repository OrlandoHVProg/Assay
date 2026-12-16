// The real-signal pipeline: download, store without duplicates, extract,
// cluster and classify, one niche at a time; then, once every niche is read, unite the
// problems one product would solve and promote or update fichas. A failing source
// or niche is recorded and skipped; a budget or billing failure stops the run
// cleanly, keeping what was already stored. Items left as 'new' are picked up
// by the next run.
//
// A reclassification is a second, much shorter kind of run: it applies the current rules
// (nature, captive and who can solve it) to a chosen set of problems, then
// synchronizes only the cards of problems that did receive a verdict. A merge is the third: only the uniting step and the
// card step, on the owner's request.
import { randomUUID } from 'node:crypto';
import { ClaudeError, ClaudePreflightError } from '../claude.ts';
import {
  CLASSIFY_BATCH_SIZE, CLASSIFY_MAX_CLUSTERS, CLUSTER_MAX_SIGNALS, CLUSTER_RULES_VERSION, MIN_INDEPENDENT_SIGNALS, buildSignalOpportunity,
  classifyClusters, clusterSignals,
} from './cluster.ts';
import { classificationScope, type ClassificationScope } from './classification.ts';
import { extractSignals } from './extract.ts';
import { uniteNiche } from './merge.ts';
import { SOURCE_LIMITS, RedditCliSession, RedditSession, StackExchangeSession, appStoreRotationKey, appStoreTermRotationKey, publicRotationKey, stackQueryRotationKey,
  fetchAppStore, fetchPublicFeed, prioritizeReports, fetchHackerNews, fetchReddit, fetchRedditCli, fetchStackExchange, fetchWebScout } from './sources.ts';
import type { FetchLike, PublicSource, RedditCliSessionOptions, RedditCredentials, StackExchangeGate } from './sources.ts';
import type { SignalStore } from './store.ts';
import { NATURE_MAX_ATTEMPTS, SIGNAL_SOURCES, STACK_CURSOR_PREFIX, SignalInputError } from './types.ts';
import { checkCoverage, coverageSuggestsCovered, toolList } from './coverage.ts';
import type { Coverage } from './coverage.ts';
import { findSimilarDecided } from './similar.ts';
import type { DecidedCard, SimilarVerdict } from './similar.ts';
import type {
  Cluster, Niche, ResearchPriority, Signal, SignalClient, SignalJobProgress, SignalOpportunityDraft, SignalRunStatus, SignalSource, SourceResult,
} from './types.ts';

// Reddit and Stack Exchange are read before the web scout: a web quote of a post or question already stored then counts as the same person.
export const DEFAULT_PIPELINE_SOURCES: readonly SignalSource[] = Object.freeze(['app_store', 'hacker_news', 'reddit', 'stack_exchange', 'web_scout']);
export const DEFAULT_MAX_ITEMS_PER_NICHE = 40;
/**
 * A niche whose queue already holds this many runs' worth of items downloads no more in bulk: no App Store reviews
 * and no older Stack Exchange questions until the runs analyse what it has. On 2026-11-21 Stack Exchange added 200
 * old questions a day to a niche that analyses 40, and the queue of three niches had reached 1,239 and only grew.
 */
export const BACKLOG_RUNS = 2;
export const MAX_ITEMS_PER_NICHE = 200;
const MAX_NOTES = 60;
const MAX_ERRORS = 30;
const STACK_NEXT_NICHE_SETTING = 'stack.schedule.next_niche';
// Which grouping rules left out the signals that are marked as left out.
const CLUSTER_RULES_SETTING = 'cluster.rules';

export type PipelineDeps = {
  store: SignalStore; client: SignalClient; fetchImpl: FetchLike; now: () => number;
  /**
   * Creates the ficha or, when the cluster already has one, adds its new evidence. Returns the ficha id. `similar`
   * comes only with a new ficha that is the same problem as one already decided: the caller decides what it means.
   */
  upsertOpportunity(draft: SignalOpportunityDraft, clusterId: string, similar?: SimilarVerdict, coverage?: Coverage): Promise<string>;
  /** Fichas already dismissed or researched, most recent first. A new ficha is compared with them before it is born. */
  decidedCards?: () => DecidedCard[];
  /**
   * The caller's side of the screening (coverage.ts). With it, a new ficha is first checked against the tools that
   * already exist, and `due` says what an existing one still needs. Without it nothing is screened.
   */
  screening?: CardScreening;
  scoutModel?: string; extractModel?: string;
  onProgress?: (progress: SignalJobProgress) => void;
  onNiche?: (id: string, step: 'start' | 'done' | 'failed' | 'sync') => void;
  onStop?: (error: unknown) => void;
  /** The owner's Reddit application credentials, read once per run. With them Reddit is searched through its API. */
  redditCredentials?: () => RedditCredentials | null;
  /**
   * OpenCLI on this machine, read once per run and only when there are no credentials: Reddit is then searched
   * inside the owner's Chrome. Null when the program is not installed; with neither, Reddit is skipped with a note.
   */
  redditCli?: () => RedditCliAccess | null;
  /** Shared in memory by the caller and backed by signal settings across process restarts. */
  stackExchangeGate?: StackExchangeGate;
};
/**
 * What the card step owes a problem that already has a ficha, besides its new evidence. `rule`: nobody has touched the
 * ficha and its priority is low, so it is dismissed with the reason of its kind, without asking anyone. `check`: nobody
 * has touched it and it was never checked, or new origins arrived since: it is checked against the tools that exist.
 * `recheck`: the check dismissed it and new origins arrived: if they show a gap, it is reopened.
 */
export type CardReview = 'rule' | 'check' | 'recheck';
export type CardScreening = { due(opportunityId: string, origins: number, priority: ResearchPriority): CardReview | null; model?: string };
/** Where OpenCLI is and, in tests, what stands in for it and for the wait between two orders. */
export type RedditCliAccess = Pick<RedditCliSessionOptions, 'path' | 'exec' | 'sleep' | 'signal'>;
/** `maxItemsPerNiche` bounds how many pending items each niche sends to extraction per run; the rest wait for the next one. */
export type PipelineOptions = { nicheIds?: string[]; sources?: SignalSource[]; maxItemsPerNiche?: number; rotateStackExchange?: boolean; rotation?: 'daily' | 'weekly' };
export type PipelineSummary = {
  kind: 'search';
  runId: string; startedAt: number; finishedAt: number; status: SignalRunStatus;
  /** Niches the run started to process, in order. */
  niches: string[];
  sources: SignalSource[];
  /** New items stored, by source. */
  itemsBySource: Record<SignalSource, number>;
  sourceChecks: Partial<Record<SignalSource, { checkedAt: number; received: number; notes: number; inserted?: number; duplicates?: number; costUsd?: number }>>;
  duplicates: number; invalidItems: number;
  /** Items that got an answer from extraction, whatever the verdict. */
  itemsAnalyzed: number;
  /** Weights for shared capture costs. A missing map on a historical run is unknown. */
  itemsAnalyzedByNiche: Record<string, number>;
  signals: number; irrelevant: number; itemErrors: number; rejectedQuotes: number;
  newClusters: number;
  /** Clusters that got their nature from the model in this run, while grouping or in the classification step. */
  clustersClassified: number;
  /**
   * Unions made at the end of the run, in the niches where it found a new problem; the problems that went into
   * them, survivors included; and how many of `opportunitiesCreated` are fichas a union brought to the threshold.
   */
  merges: number; problemsMerged: number; mergeCards: number;
  /** Clusters that reached the promotion threshold and stay as detected problems because their priority is low. */
  lowPriorityHeld: number;
  lowPriorityHeldIds: string[];
  /** Fichas the screening dismissed: because the tools that exist already solve them, or because their priority is low. */
  coveredDismissed: number; lowPriorityDismissed: number;
  opportunitiesCreated: number; opportunitiesUpdated: number;
  createdOpportunityIds: string[]; updatedOpportunityIds: string[];
  /** Items still waiting for extraction when the run ended, across all niches. */
  pendingItems: number;
  costUsd: number; notes: string[]; errors: string[];
  stopped: boolean; stopReason: string | null;
};

/** A reclassification downloads nothing: it needs no fetch and no scout model. */
export type ReclassifyDeps = Pick<PipelineDeps, 'store' | 'client' | 'now' | 'upsertOpportunity' | 'extractModel' | 'decidedCards' | 'screening'>;
export type ReclassificationProgress = { total: number; reviewed: number; pending: number };
/** Pending work in active niches by default. Reviewing everything needs explicit confirmation. */
export type ReclassifyOptions = {
  scope?: ClassificationScope; includeInactive?: boolean; nicheIds?: string[]; onlyPending?: boolean; confirmAll?: boolean;
};
export type ReclassifySummary = {
  kind: 'reclassify'; scope: ClassificationScope; includeInactive: boolean;
  runId: string; startedAt: number; finishedAt: number; status: SignalRunStatus;
  /** Niches the run started to review, in order. */
  niches: string[];
  /** Candidates matching the requested scope at the start, excluding corrections by the owner. */
  clustersDue: number;
  /** Of those, the ones that got a valid verdict and had it stored. */
  clustersReviewed: number;
  /** The rest keep what they had: failed batch, invalid verdict, never sent because the run stopped, or corrected by the owner meanwhile. */
  clustersKept: number;
  /** Among the reviewed clusters that already had a classification: how many got another nature, and how many another `captive`. One cluster can count in both. */
  natureChanged: number; captiveChanged: number;
  /** Reviewed clusters that got a solver and had none. */
  solverDecided: number;
  /** Reviewed clusters that now are `owner_only` and were not before: what the run takes out of the opportunities. */
  ownerOnly: number;
  /** Reviewed clusters that had no classification before. */
  clustersClassified: number;
  /** Reviewed clusters whose priority moved towards high, or towards low. Unclassified counted as medium. Becoming `owner_only` lowers it to low. */
  priorityRaised: number; priorityLowered: number;
  /** Clusters that reach the promotion threshold and stay as detected problems because their priority is low. */
  lowPriorityHeld: number;
  lowPriorityHeldIds: string[];
  coveredDismissed: number; lowPriorityDismissed: number;
  opportunitiesCreated: number; opportunitiesUpdated: number;
  createdOpportunityIds: string[]; updatedOpportunityIds: string[];
  costUsd: number; notes: string[]; errors: string[];
  stopped: boolean; stopReason: string | null;
};

/** Uniting downloads nothing either. Without `nicheIds`, every niche, active or not. */
export type MergeRunDeps = ReclassifyDeps & { onProgress?: (progress: SignalJobProgress) => void };
export type MergeRunOptions = { nicheIds?: string[] };
export type MergeRunSummary = {
  kind: 'merge';
  runId: string; startedAt: number; finishedAt: number; status: SignalRunStatus;
  /** Niches the run started to compare, in order. */
  niches: string[];
  /** Problems sent to the model, groups it proposed that could be applied, and unions stored. */
  problemsConsidered: number; groupsProposed: number; merges: number;
  /** Problems that went into those unions, survivors included, and fichas a union brought to the threshold. */
  problemsMerged: number; mergeCards: number;
  lowPriorityHeld: number;
  lowPriorityHeldIds: string[];
  coveredDismissed: number; lowPriorityDismissed: number;
  opportunitiesCreated: number; opportunitiesUpdated: number;
  createdOpportunityIds: string[]; updatedOpportunityIds: string[];
  costUsd: number; notes: string[]; errors: string[];
  stopped: boolean; stopReason: string | null;
};

// Failures of one call whose cost, if any, is already settled: the next call may work.
const RECOVERABLE_CODES: readonly string[] = Object.freeze([
  'incomplete_response', 'invalid_response', 'empty_response', 'input_too_large', 'context_limit',
  'invalid_input', 'invalid_output_schema', 'unsupported_tool', 'unsupported_output_schema',
]);
const STOP_REASONS: Readonly<Record<string, string>> = Object.freeze({
  not_sent: 'no se pudo conectar con el modelo y la petición no se envió',
  missing_api_key: 'falta la clave de API de Claude',
  preflight_failed: 'falló la comprobación previa de Claude; no se envió ninguna petición de pago',
  reservation_exceeded: 'el consumo de Claude superó su reserva; el coste real quedó registrado',
  uncertain_charge: 'Claude falló sin confirmar el consumo; la reserva queda pendiente de conciliación',
  request_rejected: 'Claude rechazó la petición antes de procesarla',
  unpriced_model: 'el modelo no tiene un precio verificado',
});
const CALL_REASONS: Readonly<Record<string, string>> = Object.freeze({
  incomplete_response: 'Claude no terminó la respuesta; su consumo quedó registrado',
  invalid_response: 'Claude devolvió un contenido inválido; su consumo quedó registrado',
  empty_response: 'Claude devolvió una respuesta vacía; su consumo quedó registrado',
  input_too_large: 'el material supera el tamaño admitido',
  context_limit: 'el material supera el contexto del modelo',
});

/**
 * True when an error thrown by the Claude client must end the run: anything
 * about budget, billing or credentials. The ledger refuses a reservation with
 * a plain Error, so every client failure that is not a known per-call
 * ClaudeError counts as a stop.
 */
export function stopsRun(error: unknown): boolean {
  return !(error instanceof ClaudeError) || !RECOVERABLE_CODES.includes(error.code);
}

function clip(value: unknown, maximum: number): string {
  return String(value ?? '').replace(/[\u0000-\u001F\u007F-\u009F]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maximum);
}

/** A short reason without a trailing full stop, ready to be placed inside a sentence. */
function describe(error: unknown): string {
  if (error instanceof ClaudePreflightError) return error.message.replace(/\.$/, '');
  if (error instanceof ClaudeError) return STOP_REASONS[error.code] ?? CALL_REASONS[error.code] ?? `Claude devolvió el error ${clip(error.code, 40)}`;
  return clip(error instanceof Error ? error.message : error, 200).replace(/[.\s]+$/, '') || 'error desconocido';
}

function validNicheIds(value: unknown): string[] | null {
  if (value === undefined) return null;
  if (!Array.isArray(value) || value.length > 40 || value.some(id => typeof id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(id))) {
    throw new SignalInputError('Señales: la lista de nichos no es válida.');
  }
  return [...new Set(value as string[])];
}

function validateOptions(options: PipelineOptions): { nicheIds: string[] | null; sources: SignalSource[]; maxItems: number } {
  if (!options || typeof options !== 'object' || Array.isArray(options)) throw new SignalInputError('Señales: opciones de ejecución inválidas.');
  const nicheIds = validNicheIds(options.nicheIds);
  let sources = [...DEFAULT_PIPELINE_SOURCES];
  if (options.sources !== undefined) {
    if (!Array.isArray(options.sources) || options.sources.some(source => !SIGNAL_SOURCES.includes(source))) {
      throw new SignalInputError('Señales: fuente desconocida. Usa app_store, hacker_news, web_scout, reddit, stack_exchange, github_issues, discourse o manual.');
    }
    sources = [...new Set(options.sources)];
  }
  const maxItems = options.maxItemsPerNiche ?? DEFAULT_MAX_ITEMS_PER_NICHE;
  if (!Number.isInteger(maxItems) || maxItems < 1 || maxItems > MAX_ITEMS_PER_NICHE) {
    throw new SignalInputError(`Señales: el máximo de ítems por nicho va de 1 a ${MAX_ITEMS_PER_NICHE}.`);
  }
  return { nicheIds, sources, maxItems };
}

type RunTally = { costUsd: number; notes: string[]; errors: string[] };
type CardTally = Pick<PipelineSummary, 'lowPriorityHeld' | 'lowPriorityHeldIds' | 'coveredDismissed' | 'lowPriorityDismissed' | 'opportunitiesCreated' | 'opportunitiesUpdated' | 'createdOpportunityIds' | 'updatedOpportunityIds'>;
type MergeTally = CardTally & Pick<PipelineSummary, 'merges' | 'problemsMerged' | 'mergeCards'>;

/**
 * What every kind of run shares. Each Claude call goes through `client`: it adds up the real cost and decides,
 * in one place, whether a failure ends the run. Notes and errors are clipped and capped.
 */
function meter(inner: SignalClient, tally: RunTally) {
  let stop: { error: unknown } | null = null;
  const client: SignalClient = {
    complete: async input => {
      if (stop) throw stop.error;
      try {
        const result = await inner.complete(input);
        if (typeof result?.costUsd === 'number' && Number.isFinite(result.costUsd) && result.costUsd > 0) tally.costUsd += result.costUsd;
        return result;
      } catch (error) {
        if (error instanceof ClaudeError && typeof error.costUsd === 'number' && Number.isFinite(error.costUsd) && error.costUsd > 0) {
          tally.costUsd += error.costUsd;
        }
        if (stopsRun(error)) stop = { error };
        throw error;
      }
    },
  };
  return {
    client,
    note: (text: string) => { if (tally.notes.length < MAX_NOTES) tally.notes.push(clip(text, 300)); },
    problem: (text: string) => { if (tally.errors.length < MAX_ERRORS) tally.errors.push(clip(text, 300)); },
    /** The failure that ended the run, if any. */
    halted: (): { error: unknown } | null => stop,
  };
}

/** Use precisely the same snapshot for the request and the stored evidence fingerprint. */
function classificationBatch(store: SignalStore, batch: readonly Cluster[]) {
  // A later batch may have waited while the owner corrected one of its problems.
  const inputs = batch.flatMap(({ id }) => {
    const cluster = store.getCluster(id);
    return cluster && cluster.natureSource !== 'owner' ? [{ ...cluster, signals: store.classificationSignals(id) }] : [];
  });
  const evidence = new Map(inputs.map(cluster => [cluster.id, cluster.signals]));
  return { inputs, evidence };
}

/**
 * The card step of every run. Promotes the clusters of the niche that reached the threshold with high or medium
 * priority, and refreshes the fichas that got new evidence or a new classification. Both are a mark kept in the
 * store, so an update that failed in an earlier run is completed here. With `client` and decided fichas, a new ficha
 * is first compared with them (similar.ts). With `screening`, a new ficha that is not the same as a decided one is
 * then checked against the tools that already exist (coverage.ts), and the fichas `screening.due` names are
 * screened: dismissed by rule, checked, or checked again. Those are the only model calls. With `haltOnFailure`, the
 * first card that cannot be written ends the step with one line instead of one per card: the marks stay for the next run.
 */
async function syncCards(deps: Pick<PipelineDeps, 'store' | 'now' | 'upsertOpportunity' | 'decidedCards' | 'extractModel' | 'screening'>, niche: Niche, tally: CardTally,
  problem: (text: string) => void, options: { haltOnFailure?: boolean; client?: SignalClient; note?: (text: string) => void; reviewed?: ReadonlySet<string> } = {}): Promise<void> {
  const { store, screening } = deps;
  // Read once per step: the fichas this step creates are new, not decided.
  let decided: DecidedCard[] | null = null;
  let ruled = 0;
  // An owner can correct this or the next problem while a paid comparison or screening is in flight.
  const allowed = (id: string) => !options.reviewed || (options.reviewed.has(id) && store.getCluster(id)?.natureSource === 'model');
  for (const cluster of store.listClusters(niche.id)) {
    // Reclassification is scoped. Even asking about a different card can trigger paid work.
    if (!allowed(cluster.id)) continue;
    let due: boolean;
    let review: CardReview | null = null;
    let pending = false;
    if (cluster.opportunityId) {
      pending = store.cardSyncPending(cluster.id);
      review = screening?.due(cluster.opportunityId, cluster.independentOrigins, cluster.researchPriority) ?? null;
      due = pending || review !== null;
    }
    else if (cluster.independentOrigins < MIN_INDEPENDENT_SIGNALS) due = false;
    else if (cluster.researchPriority === 'low') { tally.lowPriorityHeld++; tally.lowPriorityHeldIds.push(cluster.id); due = false; }
    else due = true;
    if (!due) continue;
    const title = clip(cluster.title, 80);
    // A new ficha is first compared with the decided ones. If that cannot be done now, it waits for the next run
    // rather than being born unchecked: a dismissed problem must not come back as a new ficha.
    let similar: SimilarVerdict | null = null;
    let quotes: Signal[];
    try { quotes = store.listSignals({ clusterId: cluster.id, limit: 2000 }); } catch (error) {
      const failure = `[${niche.name}] Ficha de «${title}»: ${describe(error)}.`;
      if (options.haltOnFailure) { problem(`${failure} Las fichas pendientes se completan en la siguiente ejecución.`); return; }
      problem(failure);
      continue;
    }
    if (!cluster.opportunityId && options.client && deps.decidedCards) {
      decided ??= deps.decidedCards();
      if (decided.some(card => card.clusterId !== cluster.id)) {
        try { similar = await findSimilarDecided(options.client, cluster, quotes, decided, { model: deps.extractModel }); } catch (error) {
          problem(`[${niche.name}] Ficha de «${title}» pendiente: no se pudo comparar con las fichas ya decididas (${describe(error)}). Se intenta en la siguiente ejecución.`);
          if (options.haltOnFailure) return;
          continue;
        }
        if (!allowed(cluster.id)) continue;
      }
    }
    // Then, whether the tools that exist already solve it. A new ficha is not born unchecked either; an existing one
    // keeps what it had, still gets its new evidence, and is checked again in the next run.
    let coverage: Coverage | null = null;
    const checking = Boolean(screening && options.client) && (cluster.opportunityId ? review === 'check' || review === 'recheck' : !similar);
    if (checking) {
      let failure = '';
      try {
        coverage = await checkCoverage(options.client!, cluster, quotes, niche, { model: screening!.model, now: Math.trunc(deps.now()) });
        if (!coverage) failure = 'la respuesta no se pudo leer';
      } catch (error) {
        // A failed call can be the one that ends the run: with `haltOnFailure` it is said once, like a card that cannot be written.
        if (options.haltOnFailure) { problem(`[${niche.name}] Ficha de «${title}»: ${describe(error)}. Las fichas pendientes se completan en la siguiente ejecución.`); return; }
        failure = describe(error);
      }
      if (failure) {
        problem(`[${niche.name}] Ficha de «${title}»${cluster.opportunityId ? '' : ' pendiente'}: no se pudo comprobar si ya la resuelven las herramientas que hay (${failure}). Se intenta en la siguiente ejecución.`);
        if (!cluster.opportunityId || !pending) continue;
      }
      if (!allowed(cluster.id)) continue;
    }
    try {
      const draft = buildSignalOpportunity(cluster, quotes, niche, Math.trunc(deps.now()));
      const opportunityId = await deps.upsertOpportunity(draft, cluster.id, similar ?? undefined, coverage ?? undefined);
      if (typeof opportunityId !== 'string' || !opportunityId) throw new Error('upsertOpportunity no devolvió el identificador de la ficha');
      if (cluster.opportunityId !== opportunityId) store.linkOpportunity(cluster.id, opportunityId);
      store.markCardSynced(cluster.id);
      // What the caller does with the verdict, said in the words of the run (server.ts applies the same rules).
      const tools = coverage ? toolList(coverage.tools) : '';
      if (similar) options.note?.(`[${niche.name}] Ficha de «${title}»: posible coincidencia con «${clip(similar.title, 80)}». Queda enlazada para revisión manual.`);
      else if (coverage && coverageSuggestsCovered(coverage) && review !== 'recheck') {
        options.note?.(`[${niche.name}] Ficha de «${title}»: posible cobertura con ${tools}, pendiente de comprobar.`);
      } else if (coverage && !coverageSuggestsCovered(coverage) && review === 'recheck') {
        options.note?.(`[${niche.name}] Ficha de «${title}» reabierta: las quejas nuevas muestran un hueco${coverage.gap ? `: ${coverage.gap.replace(/[.\s]+$/, '')}` : ''}.`);
      }
      // `rule` dismisses while the priority is low and brings back what it dismissed once it is not.
      if (review === 'rule' && cluster.researchPriority === 'low') { tally.lowPriorityDismissed++; ruled++; }
      else if (review === 'rule') options.note?.(`[${niche.name}] Ficha de «${title}» reabierta: ya no es de prioridad baja.`);
      if (!cluster.opportunityId) { tally.opportunitiesCreated++; tally.createdOpportunityIds.push(opportunityId); }
      else if (pending) { tally.opportunitiesUpdated++; tally.updatedOpportunityIds.push(opportunityId); }
    } catch (error) {
      const failure = `[${niche.name}] Ficha de «${title}»: ${describe(error)}.`;
      if (options.haltOnFailure) { problem(`${failure} Las fichas pendientes se completan en la siguiente ejecución.`); return; }
      problem(failure);
    }
  }
  if (ruled) options.note?.(`[${niche.name}] ${ruled === 1 ? '1 ficha de prioridad baja pasa' : `${ruled} fichas de prioridad baja pasan`} a descartadas: solo las arregla su dueño, ya hay herramientas o son el fallo o el precio de una app que se puede cambiar. Se pueden reabrir.`);
}

/**
 * The uniting step of a run, for one niche, followed by its card step. A union comes before the fichas so that
 * two problems one product solves reach Oportunidades as one ficha. Returns what the model was asked and proposed.
 * A ficha counts as born from a union when its problem had none before and this card step created it.
 * Client failures of the uniting call propagate; the card step still has to be run by the caller then.
 */
async function uniteAndSync(deps: Pick<PipelineDeps, 'store' | 'now' | 'upsertOpportunity' | 'extractModel' | 'decidedCards' | 'screening'>, client: SignalClient, niche: Niche,
  tally: MergeTally, runId: string, note: (text: string) => void, problem: (text: string) => void,
  options: { haltOnFailure?: boolean; onSync?: () => void } = {}): Promise<{ considered: number; proposed: number }> {
  const { store } = deps;
  const result = await uniteNiche({ store, client, extractModel: deps.extractModel }, niche, { runId, note: text => note(`[${niche.name}] ${text}`) });
  tally.merges += result.merges.length;
  tally.problemsMerged += result.merges.reduce((total, merge) => total + merge.members.length, 0);
  const without = result.merges.filter(merge => !merge.members.find(member => member.survivor)?.opportunityId).map(merge => merge.survivorId);
  const before = tally.createdOpportunityIds.length;
  if (result.merges.length) {
    options.onSync?.();
    await syncCards(deps, niche, tally, problem, { haltOnFailure: options.haltOnFailure, client, note });
  }
  const created = new Set(tally.createdOpportunityIds.slice(before));
  for (const id of new Set(without)) {
    const card = store.getCluster(id)?.opportunityId;
    if (card && created.has(card)) tally.mergeCards++;
  }
  return { considered: result.considered, proposed: result.proposed };
}

/**
 * Runs the pipeline and returns the summary it also records in the store.
 * It only throws for invalid options or dependencies; everything that goes
 * wrong while running ends up in `errors`, `notes` or `stopReason`.
 */
export async function runSignalPipeline(deps: PipelineDeps, options: PipelineOptions = {}): Promise<PipelineSummary> {
  if (!deps || !deps.store || typeof deps.client?.complete !== 'function' || typeof deps.fetchImpl !== 'function'
    || typeof deps.now !== 'function' || typeof deps.upsertOpportunity !== 'function') {
    throw new Error('La tubería de señales necesita almacén, cliente, fetch, reloj y upsertOpportunity.');
  }
  const { nicheIds, sources, maxItems } = validateOptions(options);
  const { store } = deps;
  const startedAt = Math.trunc(deps.now());
  const summary: PipelineSummary = {
    kind: 'search', runId: randomUUID(), startedAt, finishedAt: startedAt, status: 'completed', niches: [], sources,
    itemsBySource: { app_store: 0, hacker_news: 0, web_scout: 0, reddit: 0, stack_exchange: 0, github_issues: 0, discourse: 0, manual: 0 },
    sourceChecks: {},
    duplicates: 0, invalidItems: 0, itemsAnalyzed: 0, itemsAnalyzedByNiche: {}, signals: 0, irrelevant: 0, itemErrors: 0, rejectedQuotes: 0,
    newClusters: 0, clustersClassified: 0, merges: 0, problemsMerged: 0, mergeCards: 0,
    lowPriorityHeld: 0, lowPriorityHeldIds: [], coveredDismissed: 0, lowPriorityDismissed: 0, opportunitiesCreated: 0, opportunitiesUpdated: 0, createdOpportunityIds: [], updatedOpportunityIds: [],
    pendingItems: 0, costUsd: 0, notes: [], errors: [], stopped: false, stopReason: null,
  };
  const { client, note, problem, halted } = meter(deps.client, summary);
  const analysisOnly = sources.length === 0;
  const plannedItems = new Map<string, number>();
  let nichesTotal = 0;
  let nichesCompleted = 0;
  let analysisTotal = 0;
  let deferred = 0;
  const publishProgress = (phase: SignalJobProgress['phase'], scope: {
    batchOutcomes?: number; closing?: { total: number; completed: number };
  } = {}) => {
    if (!deps.onProgress) return;
    const total = analysisOnly ? analysisTotal : scope.closing?.total ?? nichesTotal;
    const completed = analysisOnly ? summary.itemsAnalyzed + (scope.batchOutcomes ?? 0) : scope.closing?.completed ?? nichesCompleted;
    deps.onProgress({
      kind: analysisOnly ? 'analysis' : 'search', phase, unit: analysisOnly ? 'items' : 'niches',
      total, completed, pending: total - completed, ...(analysisOnly ? { deferred } : {}),
    });
  };
  // Niches where this run found a problem that did not exist: the only ones worth comparing again at the end.
  const fresh = new Set<string>();
  // One session per run: its token stays in memory and its request count covers every niche.
  let redditCredentials: RedditCredentials | null = null;
  try { redditCredentials = deps.redditCredentials?.() ?? null; } catch { /* Unreadable credentials are no credentials. */ }
  const reddit = new RedditSession({ credentials: redditCredentials, fetchImpl: deps.fetchImpl, now: deps.now });
  // Credentials win. Without them, and with OpenCLI installed, the same queries go through the owner's Chrome:
  // a bounded number of orders per run, so the session remembers in the settings which query comes next.
  let redditCli: RedditCliSession | null = null;
  if (!reddit.configured && sources.includes('reddit')) {
    try {
      const access = deps.redditCli?.() ?? null;
      if (access && typeof access.path === 'string' && access.path) {
        redditCli = new RedditCliSession({ path: access.path, exec: access.exec, sleep: access.sleep, signal: access.signal,
          rotation: { get: key => store.getSetting(key), set: (key, value) => store.setSetting(key, value) } });
      }
    } catch { /* An unreadable install is no install. */ }
  }
  // One session per run for Stack Exchange too: its request count and whatever the API asks cover every niche.
  // How far each of its queries has been read lives in the settings: every run goes on from where the last one ended.
  const stackPages = new Map<string, string>();
  const stackExchange = new StackExchangeSession({ fetchImpl: deps.fetchImpl, now: deps.now, gate: deps.stackExchangeGate, alternate: true,
    cursors: {
      get: key => stackPages.get(key) ?? store.getSetting(key),
      set(key, value) {
        // A provider cooldown must survive even a failed page commit.
        if (key.startsWith(STACK_CURSOR_PREFIX)) stackPages.set(key, value);
        else store.setSetting(key, value);
      },
    } });

  const ingest = (niche: Niche, source: SignalSource, result: SourceResult & { costUsd?: number }, cursors?: ReadonlyMap<string, string>) => {
    // A web quote of a statement already stored from another source is the same person, not a new origin.
    const ordered = source === 'hacker_news' || source === 'web_scout' ? prioritizeReports(result.items) : result.items;
    const stored = store.insertRawItems(ordered.map(item => item.source === 'web_scout'
      ? { ...item, originKey: store.statementOrigin(item) ?? item.originKey } : item), cursors);
    for (const item of stored.inserted) summary.itemsBySource[item.source]++;
    const check = summary.sourceChecks[source] ?? { checkedAt: 0, received: 0, notes: 0 };
    check.checkedAt = deps.now();
    check.received += result.items.length;
    check.inserted = (check.inserted ?? 0) + stored.inserted.length;
    check.duplicates = (check.duplicates ?? 0) + stored.duplicates;
    check.costUsd = Math.round(((check.costUsd ?? 0) + (result.costUsd ?? 0)) * 1e6) / 1e6;
    check.notes += result.notes.length + (result.runNotes?.length ?? 0);
    summary.sourceChecks[source] = check;
    summary.duplicates += stored.duplicates;
    summary.invalidItems += stored.invalid;
    for (const text of result.notes) note(`[${niche.name}] ${text}`);
    // What a source says about the whole run goes without the name of the niche that happened to be read first.
    for (const text of result.runNotes ?? []) note(text);
  };

  const readStack = async (niche: Niche, full: boolean) => {
    try {
      // A few very broad queries can exhaust the niche's allowance. Start the next pass at
      // the first unread one, storing only an ordinal alongside the committed page positions.
      const key = stackQueryRotationKey(niche.id);
      const queries = niche.stackQueries;
      const saved = Number(store.getSetting(key));
      const start = Number.isInteger(saved) && saved >= 0 && saved < queries.length ? saved : 0;
      const selected = { ...niche, stackQueries: [...queries.slice(start), ...queries.slice(0, start)] };
      let read = 0;
      const page = await fetchStackExchange(selected, { session: stackExchange, now: deps.now, walkBack: !full,
        onTermsRead: count => { read = count; } });
      if (read && read < queries.length) stackPages.set(key, String((start + read) % queries.length));
      ingest(niche, 'stack_exchange', page, stackPages);
    } finally { stackPages.clear(); }
  };
  let firstStackRead: { nicheId: string; backlog: number } | null = null;

  // Public opt-ins share a small sample per source across the whole run. Rotate both the niche
  // receiving a slot and its own configured channels, and prefer entries it hasn't seen before.
  const pilots = new Map<PublicSource, { slots: Map<string, string>; remaining: number; resume: string }>();
  const channels = (source: PublicSource, niche: Niche) => (source === 'github_issues' ? niche.githubRepos : niche.discourseFeeds) ?? [];
  const planPublic = (source: PublicSource, niches: Niche[]) => {
    if (!sources.includes(source)) return;
    const eligible = niches.filter(niche => channels(source, niche).length);
    if (!eligible.length) return;
    if (Number(store.getSetting(source + '.hold')) > deps.now()) {
      note(`${source === 'github_issues' ? 'GitHub Issues' : 'Discourse'}: sigue activa la pausa solicitada por el servidor.`);
      return;
    }
    const saved = store.getSetting(source + '.niche');
    const start = Math.max(0, eligible.findIndex(niche => niche.id === saved));
    const slots = new Map<string, string>();
    for (let i = 0; i < Math.min(eligible.length, SOURCE_LIMITS.publicRequestsPerSource); i++) {
      slots.set(eligible[(start + i) % eligible.length].id, eligible[(start + i + 1) % eligible.length].id);
    }
    const resume = eligible[(start + slots.size) % eligible.length].id;
    pilots.set(source, { slots, remaining: SOURCE_LIMITS.publicItemsPerSource, resume });
  };

  const publicPages = new Map<string, Awaited<ReturnType<typeof fetchPublicFeed>>>();
  const readPublic = async (niche: Niche) => {
    for (const [source, plan] of pilots) {
      const next = plan.slots.get(niche.id);
      if (!next || !plan.remaining) continue;
      const limit = Math.ceil(plan.remaining / plan.slots.size);
      plan.slots.delete(niche.id);
      const feeds = channels(source, niche);
      const key = publicRotationKey(source, niche.id);
      const index = Math.max(0, feeds.indexOf(store.getSetting(key) ?? ''));
      const cacheKey = source + ':' + feeds[index].toLowerCase();
      const cached = publicPages.get(cacheKey);
      const page = cached ? { ...cached, items: cached.items.map(item => ({ ...item, nicheId: niche.id })) }
        : await fetchPublicFeed(source, feeds[index], niche.id, { fetchImpl: deps.fetchImpl, now: deps.now });
      if (!cached) publicPages.set(cacheKey, page);
      if (page.holdUntil) {
        store.setSetting(source + '.hold', String(page.holdUntil));
        plan.slots.clear();
      }
      const seen = new Set(page.items.filter(item => store.hasObservation(item)));
      const items = [...page.items.filter(item => !seen.has(item)), ...seen].slice(0, limit);
      const positions = new Map([[source + '.niche', plan.slots.size || page.holdUntil ? next : plan.resume]]);
      if (feeds.length > 1) positions.set(key, feeds[(index + 1) % feeds.length]);
      ingest(niche, source, { ...page, items }, positions);
      plan.remaining -= items.length;
    }
  };

  /** Steps 1 to 4 of one niche. True when it got through them: only then does the niche reach the card step. */
  const processNiche = async (niche: Niche): Promise<boolean> => {
    if (!analysisOnly) publishProgress('download');
    // 1. Download. Sources the niche does not configure are skipped silently.
    const backlog = firstStackRead?.nicheId === niche.id ? firstStackRead.backlog : store.pendingCount(niche.id);
    const full = backlog >= BACKLOG_RUNS * maxItems;
    const appStore = sources.includes('app_store') && (niche.appStoreTerms.length > 0 || niche.appStoreIds.length > 0);
    if (full) {
      const held = [appStore ? 'reseñas de App Store' : '', sources.includes('stack_exchange') && niche.stackQueries.length ? 'preguntas antiguas de Stack Exchange' : '']
        .filter(Boolean);
      if (held.length) {
        note(`[${niche.name}] Hay ${backlog} ítems por analizar, ${BACKLOG_RUNS} pasadas o más: esta vez no se bajan ${held.join(' ni ')}. Vuelven cuando queden menos de ${BACKLOG_RUNS * maxItems}.`);
      }
    }
    if (appStore && !full) {
      // Rotate the fixed IDs only on a pass that actually fetches this niche.
      const ids = niche.appStoreIds;
      const key = appStoreRotationKey(niche.id);
      const terms = niche.appStoreTerms;
      // Leave at least one place for the search terms even when six or more apps are pinned.
      const fixedSlots = SOURCE_LIMITS.maxApps - (terms.length ? 1 : 0);
      const rotate = ids.length > fixedSlots;
      const start = rotate ? Math.max(0, ids.indexOf(store.getSetting(key) ?? '')) : 0;
      const termKey = appStoreTermRotationKey(niche.id);
      const termStart = Math.max(0, terms.indexOf(store.getSetting(termKey) ?? ''));
      const selected = { ...niche, appStoreIds: [...ids.slice(start), ...ids.slice(0, start)].slice(0, fixedSlots),
        appStoreTerms: [...terms.slice(termStart), ...terms.slice(0, termStart)] };
      const positions = new Map<string, string>();
      if (rotate) positions.set(key, ids[(start + fixedSlots) % ids.length]);
      const page = await fetchAppStore(selected, { fetchImpl: deps.fetchImpl, now: deps.now,
        onTermsRead: count => { if (count && count < terms.length) positions.set(termKey, terms[(termStart + count) % terms.length]); } });
      ingest(niche, 'app_store', page, positions);
      if (rotate) {
        note(`[${niche.name}] App Store: se consultaron ${fixedSlots} de ${ids.length} apps fijas. El próximo turno empieza por las restantes.`);
      }
    }
    if (sources.includes('hacker_news') && niche.hnQueries.length) {
      ingest(niche, 'hacker_news', await fetchHackerNews(niche, { fetchImpl: deps.fetchImpl, now: deps.now }));
    }
    // Downloading from Reddit is free; with no way to search it, or once Reddit refuses, the run notes it once and goes on.
    if (sources.includes('reddit') && niche.redditQueries.length) {
      ingest(niche, 'reddit', redditCli ? await fetchRedditCli(niche, { session: redditCli, now: deps.now }) : await fetchReddit(niche, { session: reddit, now: deps.now }));
    }
    // Stack Exchange is free and needs no credentials; once it asks to wait or its quota is spent, the run notes it once and goes on.
    if (sources.includes('stack_exchange') && niche.stackQueries.length && firstStackRead?.nicheId !== niche.id) {
      await readStack(niche, full);
    }
    await readPublic(niche);
    if (sources.includes('web_scout') && niche.webQueries.length) {
      const scouted = await fetchWebScout(niche, { client, now: deps.now, model: deps.scoutModel });
      ingest(niche, 'web_scout', scouted);
      if (scouted.error && !halted()) problem(`[${niche.name}] Explorador web: ${describe(scouted.error)}.`);
    }
    if (halted()) return false;

    // 2. Extract what is pending, including items left over from earlier runs.
    const pending = store.pendingItems(niche.id, maxItems, true);
    if (analysisOnly && deps.onProgress) {
      // The owner can still paste a complaint into a niche the run has not reached. Refresh its
      // original estimate once the exact batch is selected, preserving the normal queue order.
      const planned = plannedItems.get(niche.id) ?? 0;
      analysisTotal += pending.length - Math.min(planned, maxItems);
      deferred += store.pendingCount(niche.id) - pending.length - Math.max(0, planned - maxItems);
    }
    if (pending.length) {
      publishProgress('analyze');
      const extraction = await extractSignals(client, niche, pending, {
        model: deps.extractModel,
        ...(analysisOnly && deps.onProgress ? { onBatch: (batchOutcomes: number) => publishProgress('analyze', { batchOutcomes }) } : {}),
      });
      summary.signals += store.insertSignals(extraction.signals).length;
      const withStatus = (status: 'irrelevant' | 'error') => extraction.outcomes.filter(outcome => outcome.status === status).map(outcome => outcome.itemId);
      summary.irrelevant += store.markItems(withStatus('irrelevant'), 'irrelevant');
      summary.itemErrors += store.markItems(withStatus('error'), 'error');
      summary.itemsAnalyzed += extraction.outcomes.length;
      summary.itemsAnalyzedByNiche = { ...summary.itemsAnalyzedByNiche, [niche.id]: extraction.outcomes.length };
      summary.rejectedQuotes += extraction.rejectedQuotes;
      for (const text of extraction.notes) note(`[${niche.name}] ${text}`);
      if (extraction.error && !halted()) {
        // The failed call is settled or was free; repeating it would only pay again for the same failure.
        summary.itemErrors += store.markItems(extraction.failedItemIds, 'error');
        problem(`[${niche.name}] Extracción: ${describe(extraction.error)}.`);
      }
    }
    if (halted()) return false;

    // 3. Cluster the signals that have no cluster yet. The ones grouping already read and left out are not sent
    // again: they would be paid for in every run and, being the strongest, would keep the new ones out of the batch.
    // One call takes 30; a run that analyses more per niche groups them in as many calls as its allowance needs,
    // each one seeing the problems the previous ones created. A signal is sent once per run, whatever the answer.
    const sentToGroup = new Set<string>();
    const classifiedInGroup = new Set<string>();
    for (let batch = 0; batch < Math.max(1, Math.ceil(maxItems / CLUSTER_MAX_SIGNALS)); batch++) {
      const unclustered = store.listSignals({ nicheId: niche.id, unexamined: true, limit: CLUSTER_MAX_SIGNALS + sentToGroup.size })
        .filter(signal => !sentToGroup.has(signal.id)).slice(0, CLUSTER_MAX_SIGNALS);
      if (!unclustered.length) break;
      publishProgress('group');
      for (const signal of unclustered) sentToGroup.add(signal.id);
      try {
        const known = store.listClusters(niche.id);
        // A problem a union absorbed is not created again under its old key: its complaints join the problem that holds the rest.
        const absorbed = store.absorbedKeys(niche.id);
        const plan = await clusterSignals(client, niche, unclustered, known, { model: deps.extractModel, absorbed,
          previousSteps: clusterId => store.listSignals({ clusterId, limit: 2000 }).map(signal => signal.problem),
        });
        for (const proposal of plan.proposals) {
          const holder = absorbed.get(proposal.semanticKey);
          if (holder && !known.some(cluster => cluster.semanticKey === proposal.semanticKey)) { store.assignSignals(holder, proposal.signalIds); continue; }
          const { cluster, created } = store.upsertCluster({ nicheId: niche.id, semanticKey: proposal.semanticKey, title: proposal.title, problem: proposal.problem });
          if (created) { summary.newClusters++; fresh.add(niche.id); }
          store.assignSignals(cluster.id, proposal.signalIds);
          // Only a cluster nobody has classified takes the nature that came with the proposal.
          if (proposal.nature !== null && cluster.nature === null && cluster.natureSource === null
            && store.setClusterNature(cluster.id, {
              nature: proposal.nature, captive: proposal.captive, solver: proposal.solver ?? undefined, reason: proposal.natureReason,
              source: 'model', phase: 'group', model: deps.extractModel, niche,
              signals: unclustered.filter(signal => proposal.signalIds.includes(signal.id)).map(signal => ({ ...signal, clusterId: cluster.id })),
            }).applied) {
            classifiedInGroup.add(cluster.id);
            summary.clustersClassified++;
          }
        }
        const byCluster = new Map<string, string[]>();
        for (const { signalId, clusterId } of plan.assignments) byCluster.set(clusterId, [...(byCluster.get(clusterId) ?? []), signalId]);
        for (const [clusterId, signalIds] of byCluster) store.assignSignals(clusterId, signalIds);
        store.skipSignals(plan.skipped);
        for (const text of plan.notes) note(`[${niche.name}] ${text}`);
      } catch (error) {
        if (halted()) return false;
        problem(`[${niche.name}] Agrupación: ${describe(error)}.`);
        break;
      }
      if (halted()) return false;
    }

    // 4. Classification is incremental. Grouping may already have supplied a verdict, even
    // an uncertain one. Never buy a second verdict for that problem during the same search.
    try {
      const due = store.classificationCandidates(niche.id, 'automatic', CLASSIFY_MAX_CLUSTERS)
        .filter(cluster => !classifiedInGroup.has(cluster.id));
      for (let offset = 0; offset < due.length && !halted(); offset += CLASSIFY_BATCH_SIZE) {
        const current = store.getNiche(niche.id);
        if (!current?.enabled) {
          note(`[${niche.name}] El nicho ya no está activo. Se omiten los lotes pendientes.`);
          return false;
        }
        const batch = due.slice(offset, offset + CLASSIFY_BATCH_SIZE);
        const { inputs, evidence } = classificationBatch(store, batch);
        publishProgress('classify');
        const plan = await classifyClusters(client, current, inputs, { model: deps.extractModel, includeStale: true });
        // Whoever travelled and got no verdict used an attempt, so no cluster is paid for run after run. The
        // batch of a failed call counts too, unless the failure stops the run: that one is not about the batch.
        store.recordNatureAttempts([...plan.unanswered, ...(halted() ? [] : plan.failedClusterIds)], { includeIncomplete: true });
        for (const verdict of plan.classifications) {
          // The store refuses to overwrite a classification the owner made meanwhile.
          if (store.setClusterNature(verdict.clusterId, {
            nature: verdict.nature, captive: verdict.captive, solver: verdict.solver ?? undefined, reason: verdict.natureReason,
            source: 'model', phase: 'classify', model: deps.extractModel, niche: current, signals: evidence.get(verdict.clusterId),
          }).applied) {
            summary.clustersClassified++;
          }
        }
        for (const text of plan.notes) note(`[${niche.name}] ${text}`);
        // A failed refresh never clears a previous verdict. Keep the existing retry bound.
        if (plan.error && !halted()) {
          problem(`[${niche.name}] Clasificación: ${describe(plan.error)}. Cada problema se envía como máximo ${NATURE_MAX_ATTEMPTS} veces. Después conserva su clasificación anterior, si la tenía, hasta una revisión manual.`);
          break;
        }
      }
    } catch (error) {
      if (!halted()) problem(`[${niche.name}] Clasificación: ${describe(error)}.`);
    }
    return !halted();
  };

  /**
   * 5 and 6, once every niche has been read. Uniting is the last thing a search pays for, so whatever spend limit
   * the run has is used first on reading and analysing. It goes through its own meter: a search that did all its
   * work is not turned into a stopped one because this optional step could not be paid; it says so in a note and
   * the owner can ask for it from the panel. Fichas are promoted and refreshed after the unions of their niche.
   */
  const closeNiches = async (ready: readonly Niche[]): Promise<void> => {
    const uniting = meter(deps.client, summary);
    const closing = { total: ready.length, completed: 0 };
    let told = false;
    for (const niche of ready) {
      deps.onNiche?.(niche.id, 'sync');
      publishProgress('sync', { closing });
      let synced = false;
      if (fresh.has(niche.id) && !halted() && !uniting.halted()) {
        try {
          // The card step runs inside whenever a union was made; otherwise it is run below, once.
          const before = summary.merges;
          await uniteAndSync(deps, uniting.client, niche, summary, summary.runId, note, problem);
          synced = summary.merges > before;
        } catch (error) {
          if (!uniting.halted()) problem(`[${niche.name}] Unión de problemas: ${describe(error)}.`);
          else if (!told) { told = true; note(`Los problemas relacionados no se unieron: ${describe(error)}. Puedes pedirlo desde «Más».`); }
        }
      }
      if (!synced) {
        try { await syncCards(deps, niche, summary, problem, { client: uniting.client, note }); } catch (error) {
          problem(`[${niche.name}] Fichas: ${describe(error)}.`);
        }
      }
      closing.completed++;
    }
    if (ready.length) publishProgress('sync', { closing });
  };

  let failedNiches = 0;
  try {
    const all = store.listNiches();
    const selected: Niche[] = [];
    if (nicheIds) {
      for (const id of nicheIds) {
        const niche = all.find(candidate => candidate.id === id);
        if (!niche) problem(`El nicho «${id}» no existe.`);
        else if (!niche.enabled) note(`[${niche.name}] Nicho desactivado: no se procesa.`);
        else selected.push(niche);
      }
    } else selected.push(...all.filter(niche => niche.enabled));
    if (!selected.length) problem('No hay nichos activos que procesar.');
    // Keep a separate starting point for each schedule. A partial run resumes with the next
    // niche, so the first few cannot absorb every scheduled budget. Manual order is unchanged.
    const rotationKey = options.rotation && selected.length > 1 ? 'schedule.next.' + options.rotation : null;
    if (rotationKey) {
      const saved = store.getSetting(rotationKey);
      const start = selected.findIndex(niche => niche.id === saved);
      if (start > 0) selected.push(...selected.splice(0, start));
    }
    nichesTotal = selected.length;
    if (analysisOnly && deps.onProgress) {
      for (const niche of selected) {
        const queued = store.pendingCount(niche.id);
        plannedItems.set(niche.id, queued);
        analysisTotal += Math.min(queued, maxItems);
        deferred += Math.max(0, queued - maxItems);
      }
    }
    publishProgress(analysisOnly ? 'analyze' : 'download');
    // Signals were left out under the rules of their day: once the rules change, every one is read again.
    if (store.getSetting(CLUSTER_RULES_SETTING) !== CLUSTER_RULES_VERSION) {
      store.releaseSkippedSignals();
      store.setSetting(CLUSTER_RULES_SETTING, CLUSTER_RULES_VERSION);
    }
    // The orders of this run are shared among its niches before the first one is read.
    redditCli?.plan(selected);
    planPublic('github_issues', selected);
    planPublic('discourse', selected);
    // Give one different niche first access to this one source, without reordering other connectors or
    // moving all Stack Exchange downloads ahead of analysis. Preserve the chosen niche's original backpressure.
    const stackNiches = options.rotateStackExchange && sources.includes('stack_exchange') ? selected.filter(niche => niche.stackQueries.length) : [];
    let nextStackNiche: Niche | undefined;
    if (stackNiches.length > 1) {
      const saved = store.getSetting(STACK_NEXT_NICHE_SETTING);
      const first = Math.max(0, stackNiches.findIndex(niche => niche.id === saved));
      const priority = stackNiches[first];
      if (first > 0) {
        const backlog = store.pendingCount(priority.id);
        await readStack(priority, backlog >= BACKLOG_RUNS * maxItems);
        firstStackRead = { nicheId: priority.id, backlog };
      }
      nextStackNiche = stackNiches[(first + 1) % stackNiches.length];
    }
    const ready: Niche[] = [];
    for (const niche of selected) {
      if (halted()) break;
      summary.niches.push(niche.id);
      deps.onNiche?.(niche.id, 'start');
      try {
        if (await processNiche(niche)) { ready.push(niche); nichesCompleted++; }
      } catch (error) {
        failedNiches++;
        if (!halted()) problem(`[${niche.name}] ${describe(error)}.`);
      }
      if (!halted()) deps.onNiche?.(niche.id, ready.at(-1) === niche ? 'done' : 'failed');
    }
    if (rotationKey && summary.niches.length) {
      const advanced = summary.niches.length < selected.length ? summary.niches.length : 1;
      store.setSetting(rotationKey, selected[advanced].id);
    }
    // A provider cooldown that prevented every request leaves the priority with the same niche.
    if (nextStackNiche && stackExchange.requests > 0) store.setSetting(STACK_NEXT_NICHE_SETTING, nextStackNiche.id);
    const interruption = halted();
    if (interruption) deps.onStop?.(interruption.error);
    await closeNiches(ready);
    if (!selected.length || (failedNiches === selected.length && !halted())) summary.status = 'failed';
  } catch (error) {
    summary.status = 'failed';
    problem(`La ejecución falló: ${describe(error)}.`);
  }
  const stop = halted();
  if (stop) {
    summary.status = 'stopped';
    summary.stopped = true;
    summary.stopReason = clip(`Ejecución detenida: ${describe(stop.error)}. Lo ya guardado se conserva y los ítems pendientes se retoman en la siguiente ejecución.`, 400);
  }
  summary.costUsd = Math.round(summary.costUsd * 1e6) / 1e6;
  summary.finishedAt = Math.max(startedAt, Math.trunc(deps.now()));
  try {
    summary.pendingItems = store.pendingCount();
    store.recordRun({ id: summary.runId, kind: 'search', startedAt: summary.startedAt, finishedAt: summary.finishedAt, status: summary.status, summary: { ...summary } });
  } catch (error) {
    problem(`No se pudo registrar la ejecución: ${describe(error)}.`);
  }
  return summary;
}

const PRIORITY_RANK: Readonly<Record<ResearchPriority, number>> = Object.freeze({ high: 0, medium: 1, low: 2 });

/**
 * Applies the current rules to the requested pending, stale or explicitly confirmed full selection, and
 * returns the summary it also records in the store as a run of kind 'reclassify'. The owner's corrections are
 * never sent nor overwritten. Nothing is cleared beforehand: a cluster only changes when its new verdict is in
 * hand, so a failed batch keeps what it had. Batches of 30 with no cap per niche; a batch that fails is not sent
 * again in the same run, and the attempts a search counts are neither read nor spent. A budget or billing
 * failure stops the run cleanly, and the summary still counts what was due in the niches it never started.
 * Only stored verdicts reach the card step. The first card that cannot be written ends that step.
 * It only throws for invalid options or dependencies.
 */
export async function runSignalReclassification(
  deps: ReclassifyDeps & { onProgress?: (progress: ReclassificationProgress) => void }, options: ReclassifyOptions = {},
): Promise<ReclassifySummary> {
  if (!deps || !deps.store || typeof deps.client?.complete !== 'function' || typeof deps.now !== 'function' || typeof deps.upsertOpportunity !== 'function') {
    throw new Error('La reclasificación de señales necesita almacén, cliente, reloj y upsertOpportunity.');
  }
  if (!options || typeof options !== 'object' || Array.isArray(options)) throw new SignalInputError('Señales: opciones de reclasificación inválidas.');
  const nicheIds = validNicheIds(options.nicheIds);
  const scope = classificationScope(options);
  const includeInactive = scope === 'all' && options.includeInactive === true;
  const { store } = deps;
  const startedAt = Math.trunc(deps.now());
  const summary: ReclassifySummary = {
    kind: 'reclassify', scope, includeInactive, runId: randomUUID(), startedAt, finishedAt: startedAt, status: 'completed', niches: [],
    clustersDue: 0, clustersReviewed: 0, clustersKept: 0, natureChanged: 0, captiveChanged: 0, solverDecided: 0, ownerOnly: 0, clustersClassified: 0,
    priorityRaised: 0, priorityLowered: 0, lowPriorityHeld: 0, lowPriorityHeldIds: [], coveredDismissed: 0, lowPriorityDismissed: 0, opportunitiesCreated: 0, opportunitiesUpdated: 0,
    createdOpportunityIds: [], updatedOpportunityIds: [], costUsd: 0, notes: [], errors: [], stopped: false, stopReason: null,
  };
  const { client, note, problem, halted } = meter(deps.client, summary);

  const publishProgress = () => deps.onProgress?.({
    total: summary.clustersDue, reviewed: summary.clustersReviewed, pending: summary.clustersDue - summary.clustersReviewed,
  });
  // Clusters whose batch came back or failed on its own. After a stop, the rest of what was due never got that far.
  let settled = 0;
  const reviewNiche = async (niche: Niche, due: readonly Cluster[]): Promise<void> => {
    const reviewed = new Set<string>();
    // One batch per call, so a batch that fails is reported and left behind while the next ones still travel.
    for (let offset = 0; offset < due.length && !halted(); offset += CLASSIFY_BATCH_SIZE) {
      const current = store.getNiche(niche.id);
      if (!current || (!current.enabled && !includeInactive)) {
        note(`[${niche.name}] El nicho ya no está activo. Se omiten los lotes pendientes.`);
        return;
      }
      const batch = due.slice(offset, offset + CLASSIFY_BATCH_SIZE);
      const { inputs, evidence } = classificationBatch(store, batch);
      const plan = await classifyClusters(client, current, inputs, { model: deps.extractModel, reclassify: true });
      // The batch a stop caught in flight only knows about itself: the run tells the whole count once, at the end.
      const cut = plan.error !== null && halted() !== null;
      if (!cut) settled += batch.length;
      for (const verdict of plan.classifications) {
        // Read again right before writing: what counts as a change is what is stored now.
        const before = store.getCluster(verdict.clusterId);
        if (!before) continue;
        // The store refuses to overwrite a classification the owner made while the model was answering.
        // A verdict without a valid solver keeps the stored one; a cluster that had none stays pending for the next reclassification.
        const written = store.setClusterNature(before.id, {
          nature: verdict.nature, captive: verdict.captive, solver: verdict.solver ?? undefined, reason: verdict.natureReason,
          source: 'model', phase: 'classify', model: deps.extractModel, niche: current, signals: evidence.get(before.id),
        });
        if (!written.applied) continue;
        reviewed.add(before.id);
        const after = written.cluster;
        summary.clustersReviewed++;
        if (before.solver === null && after.solver !== null) summary.solverDecided++;
        if (before.solver !== 'owner_only' && after.solver === 'owner_only') summary.ownerOnly++;
        if (before.nature === null) summary.clustersClassified++;
        else {
          if (before.nature !== verdict.nature) summary.natureChanged++;
          if (before.captive !== verdict.captive) summary.captiveChanged++;
        }
        const moved = PRIORITY_RANK[after.researchPriority] - PRIORITY_RANK[before.researchPriority];
        if (moved < 0) summary.priorityRaised++;
        else if (moved > 0) summary.priorityLowered++;
      }
      publishProgress();
      if (!cut) for (const text of plan.notes) note(`[${niche.name}] ${text}`);
      // The failed call is settled or was free. A failure that stops the run is told once, in stopReason.
      if (plan.error && !halted()) {
        problem(`[${niche.name}] Reclasificación: ${describe(plan.error)}. ${batch.length === 1
          ? 'El problema de ese lote conserva su clasificación anterior y no se reintenta en esta ejecución.'
          : `Los ${batch.length} problemas de ese lote conservan su clasificación anterior y no se reintentan en esta ejecución.`}`);
      }
    }
    // Writing a card is local: a failure there is the system's, not that card's, so the first one ends the step.
    const current = reviewed.size ? store.getNiche(niche.id) : null;
    if (current && (includeInactive || current.enabled)) {
      await syncCards(deps, current, summary, problem, { haltOnFailure: true, client, note, reviewed });
    }
  };

  let failedNiches = 0;
  let selected: Niche[] = [];
  try {
    const all = store.listNiches();
    if (nicheIds) {
      for (const id of nicheIds) {
        const niche = all.find(candidate => candidate.id === id);
        if (!niche) problem(`El nicho «${id}» no existe.`);
        else if (!niche.enabled && !includeInactive) problem(`El nicho «${id}» está inactivo.`);
        else selected.push(niche);
      }
    } else selected = all.filter(niche => niche.enabled || includeInactive);
    if (!selected.length) problem('No hay nichos que reclasificar.');
    // Counted before the first call: a run that stops must still say how much it leaves behind in the niches it never started.
    const due = selected.map(niche => store.classificationCandidates(niche.id, scope));
    summary.clustersDue = due.reduce((total, clusters) => total + clusters.length, 0);
    publishProgress();
    for (const [index, niche] of selected.entries()) {
      if (halted()) break;
      summary.niches.push(niche.id);
      try { await reviewNiche(niche, due[index]); } catch (error) {
        failedNiches++;
        publishProgress();
        if (!halted()) problem(`[${niche.name}] ${describe(error)}.`);
      }
    }
    if (selected.length && summary.clustersDue === 0 && !halted()) {
      note(scope === 'pending' ? 'No queda ningún problema pendiente de revisar.' : scope === 'stale'
        ? 'No hay clasificaciones desactualizadas.' : 'No hay problemas que reclasificar: no hay ninguno clasificado por el modelo ni sin clasificar.');
    }
    // Something was due and nothing got a new verdict: that is a failed run, not a quiet one.
    if (!selected.length || failedNiches === selected.length || (summary.clustersDue > 0 && summary.clustersReviewed === 0)) summary.status = 'failed';
  } catch (error) {
    summary.status = 'failed';
    problem(`La reclasificación falló: ${describe(error)}.`);
  }
  const stop = halted();
  if (stop) {
    summary.status = 'stopped';
    summary.stopped = true;
    summary.stopReason = stop.error instanceof ClaudePreflightError ? clip(`Reclasificación detenida. ${stop.error.message}`, 400)
      : clip(`Reclasificación detenida: ${describe(stop.error)}. Lo ya reclasificado se conserva y el resto mantiene su clasificación anterior.`, 400);
    const left = summary.clustersDue - settled;
    if (left > 0) {
      note(`Reclasificación detenida: ${left === 1 ? '1 problema no llegó a revisarse y conserva' : `${left} problemas no llegaron a revisarse y conservan`} su clasificación anterior.`);
    }
  }
  summary.clustersKept = Math.max(0, summary.clustersDue - summary.clustersReviewed);
  summary.costUsd = Math.round(summary.costUsd * 1e6) / 1e6;
  summary.finishedAt = Math.max(startedAt, Math.trunc(deps.now()));
  try {
    store.recordRun({ id: summary.runId, kind: 'reclassify', startedAt: summary.startedAt, finishedAt: summary.finishedAt, status: summary.status, summary: { ...summary } });
  } catch (error) {
    problem(`No se pudo registrar la reclasificación: ${describe(error)}.`);
  }
  return summary;
}

/**
 * Unites, on the owner's request, the stored problems one product would solve, and returns the summary it also
 * records in the store as a run of kind 'merge'. One call per niche that has at least two problems a third party
 * could solve; nothing is downloaded, extracted or classified. After the unions of a niche, its fichas go through
 * the same card step a search uses, so a problem a union brought to the threshold gets its ficha by the normal
 * path. A budget or billing failure stops the run cleanly: the unions already made are kept.
 * It only throws for invalid options or dependencies.
 */
export async function runSignalMerge(deps: MergeRunDeps, options: MergeRunOptions = {}): Promise<MergeRunSummary> {
  if (!deps || !deps.store || typeof deps.client?.complete !== 'function' || typeof deps.now !== 'function' || typeof deps.upsertOpportunity !== 'function') {
    throw new Error('La unión de problemas necesita almacén, cliente, reloj y upsertOpportunity.');
  }
  if (!options || typeof options !== 'object' || Array.isArray(options)) throw new SignalInputError('Señales: opciones de unión inválidas.');
  const nicheIds = validNicheIds(options.nicheIds);
  const { store } = deps;
  const startedAt = Math.trunc(deps.now());
  const summary: MergeRunSummary = {
    kind: 'merge', runId: randomUUID(), startedAt, finishedAt: startedAt, status: 'completed', niches: [],
    problemsConsidered: 0, groupsProposed: 0, merges: 0, problemsMerged: 0, mergeCards: 0, lowPriorityHeld: 0, lowPriorityHeldIds: [], coveredDismissed: 0, lowPriorityDismissed: 0,
    opportunitiesCreated: 0, opportunitiesUpdated: 0, createdOpportunityIds: [], updatedOpportunityIds: [],
    costUsd: 0, notes: [], errors: [], stopped: false, stopReason: null,
  };
  const { client, note, problem, halted } = meter(deps.client, summary);
  let failedNiches = 0;
  try {
    const all = store.listNiches();
    let selected: Niche[] = [];
    if (nicheIds) {
      for (const id of nicheIds) {
        const niche = all.find(candidate => candidate.id === id);
        if (!niche) problem(`El nicho «${id}» no existe.`);
        else selected.push(niche);
      }
    } else selected = all;
    if (!selected.length) problem('No hay nichos en los que unir problemas.');
    const candidates = store.mergeCandidateCounts();
    const total = selected.filter(niche => candidates.has(niche.id)).length;
    let completed = 0;
    const reportProgress = (phase: 'compare' | 'sync') => {
      if (total) deps.onProgress?.({ kind: 'merge', phase, unit: 'niches', total, completed, pending: total - completed });
    };
    reportProgress('compare');
    for (const niche of selected) {
      if (halted()) break;
      summary.niches.push(niche.id);
      try {
        // Writing a card is local: a failure there is the system's, not that card's, so the first one ends the step.
        const asked = await uniteAndSync(deps, client, niche, summary, summary.runId, note, problem,
          { haltOnFailure: true, onSync: () => reportProgress('sync') });
        summary.problemsConsidered += asked.considered;
        summary.groupsProposed += asked.proposed;
        if (asked.considered) completed++;
      } catch (error) {
        failedNiches++;
        if (!halted()) problem(`[${niche.name}] Unión de problemas: ${describe(error)}.`);
      }
      reportProgress('compare');
    }
    if (selected.length && !halted() && failedNiches === 0 && summary.merges === 0) {
      note(summary.problemsConsidered ? 'No hay problemas que resolvería un mismo producto: no se unió ninguno.'
        : 'No hay problemas que comparar: hace falta un nicho con al menos dos problemas abordables.');
    }
    if (!selected.length || failedNiches === selected.length) summary.status = 'failed';
  } catch (error) {
    summary.status = 'failed';
    problem(`La unión de problemas falló: ${describe(error)}.`);
  }
  const stop = halted();
  if (stop) {
    summary.status = 'stopped';
    summary.stopped = true;
    summary.stopReason = clip(`Unión detenida: ${describe(stop.error)}. Las uniones ya hechas se conservan.`, 400);
  }
  summary.costUsd = Math.round(summary.costUsd * 1e6) / 1e6;
  summary.finishedAt = Math.max(startedAt, Math.trunc(deps.now()));
  try {
    store.recordRun({ id: summary.runId, kind: 'merge', startedAt: summary.startedAt, finishedAt: summary.finishedAt, status: summary.status, summary: { ...summary } });
  } catch (error) {
    problem(`No se pudo registrar la unión: ${describe(error)}.`);
  }
  return summary;
}
