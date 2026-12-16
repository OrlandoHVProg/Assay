import packageInfo from '../package.json' with { type: 'json' };
import { outputLanguage, systemForLanguage } from './language.ts';
import { ENGLISH_NICHES } from './signals/english-niches.ts';
import { createServer } from 'node:http';
import { gzipSync } from 'node:zlib';
import { readFile, writeFile, mkdir, chmod, stat, rm } from 'node:fs/promises';
import { existsSync, renameSync } from 'node:fs';
import { resolve, dirname, join, sep, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnvFile } from 'node:process';
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { acquireWriterLock, Storage } from './storage.ts';
import { backupBeforeMigration } from './backups.ts';
import { BudgetAdmissionError, BudgetLedger } from './budget.ts';
import { OperationStore } from './operations.ts';
import { SimulationEngine, SIMULATION_TICK_MS, SettledDecisionFormatError } from './simulation/engine.ts';
import type { Opportunity, WorldState } from './simulation/types.ts';
import { providerConfig, providerClient } from './providers.ts';
import { ClaudeClient, ClaudeError, listAvailableModels, MODEL_PRICING } from './claude.ts';
import { SOLUTION_CATALOG } from './catalog.ts';
import { investigate, buildPrototype, buildResearchRequest, checkPrototype } from './research.ts';
import { observeCommunity, selectObserverEvents } from './observer.ts';
import { canAutoInvestigate, canAutoInvestigateSignal, ideaBlockReason, interviewEvidenceIds, interviewReviewBlockedReason, isRealSignal, linkedEvidenceOrigins, labBlockReason, neighborhoodBlockReason, opportunityEligibility, prototypeBlockReason, rankAutoResearchSignals, researchBlockReason, researchClosure, ruleScreenable, screenableSignalCard, screenedOut, taskEvidenceSelection, verifiedSignalEvidence } from './opportunities.ts';
import { buildIdea, IDEA_ROUTES, isRecord as stageRecord } from './idea.ts';
import { runLab } from './lab.ts';
import { askNeighborhood, neighborhoodEvent } from './neighborhood.ts';
import type { NeighborhoodContext } from './neighborhood.ts';
import { SignalStore } from './signals/store.ts';
import { canContinue, newPass, ScheduledSearches, type Pass, type Schedule } from './signals/schedule.ts';
import { readSource } from './retry.ts';
import { classificationScope } from './signals/classification.ts';
import { activityPage } from './simulation/activity.ts';
import { researchOutcomes } from './research-outcomes.ts';
import { cohortReport } from './cohort.ts';
import { PANEL_VIEWS, projectWorld, searchOpportunities, caseVersion, isCurrentApproval, visibleReport, waitingCondition } from './panel-state.ts';
import type { PanelView } from './panel-state.ts';
import { basis, evaluateBusiness } from '../public/economics.js';
import { conflictingTest } from '../public/validation.js';
import { observationPatch, setRelated } from './contrast.ts';
import { changeHypothesis, stageTask, storeTaskReport, taskDetails, taskResearch } from './hypotheses.ts';
import { currentFocus, focusOf } from './task-focus.ts';
import { BACKLOG_RUNS, DEFAULT_MAX_ITEMS_PER_NICHE, MAX_ITEMS_PER_NICHE, runSignalMerge, runSignalPipeline, runSignalReclassification } from './signals/pipeline.ts';
import { MIN_INDEPENDENT_SIGNALS, buildSignalOpportunity, signalEvidenceOf } from './signals/cluster.ts';
import { undoClusterMerge } from './signals/merge.ts';
import { DISCOURSE_HOSTS, manualItem, redditUnavailableReason, SOURCE_LIMITS } from './signals/sources.ts';
import { openCliInstalled, openCliPath } from './signals/opencli.ts';
import type { OpenCliExec } from './signals/opencli.ts';
import { CLUSTER_TABS, PROBLEM_NATURES, PROBLEM_SOLVERS, SIGNAL_SOURCES, researchPriority } from './signals/types.ts';
import type { ClusterQuery, ClusterTab } from './signals/types.ts';
import type { NicheInput, ProblemNature, ProblemSolver, SignalJobProgress, SignalOpportunityDraft, SignalRunKind, SignalSource } from './signals/types.ts';
import type { DecidedCard, SimilarVerdict } from './signals/similar.ts';
import { DEFAULT_COVERAGE_MODEL, coverageSuggestsCovered, coverageOf } from './signals/coverage.ts';
import type { Coverage } from './signals/coverage.ts';
import type { CardScreening, ReclassificationProgress, ReclassifyOptions } from './signals/pipeline.ts';
import { performResidentLearning } from './learning.ts';
import { COUNCIL_MENTORS } from './council.ts';
import { DAILY_DECISION_SCHEMA, DAILY_DECISION_SYSTEM, DAILY_DECISION_TOKENS, dailyDecisionContext, parseDailyDecision } from './daily-decision.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
if (import.meta.main && existsSync(join(ROOT, '.env'))) loadEnvFile(join(ROOT, '.env'));
const BUILD_REVISION = (() => {
  if (process.env.ASSAY_BUILD_REVISION) return process.env.ASSAY_BUILD_REVISION;
  try { return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, encoding: 'utf8', timeout: 1_000, stdio: ['ignore', 'pipe', 'ignore'] }).trim(); }
  catch { return 'local'; }
})();
const MAX_BODY = 64000;
const DEFAULT_SETTINGS = { lifeModel: 'claude-haiku-5-5', researchModel: 'claude-sonnet-5-5' };
type Options = {
  demo?: boolean; emptyBudget?: boolean; providerEnv?: NodeJS.ProcessEnv;
  dataDir?: string; tickEnabled?: boolean; now?: () => number; clientFactory?: (options: any) => any; fetchImpl?: typeof fetch;
  /** OpenCLI, for tests: where it is (null: not installed), what stands in for it and for the wait between two orders. */
  openCli?: { path?: string | null; exec?: OpenCliExec; sleep?: (milliseconds: number) => Promise<void> };
  /** Origins besides the local one that may use the panel; without it, `ASSAY_ALLOWED_ORIGINS` (see allowedOrigins). */
  allowedOrigins?: readonly string[];
};

/**
 * Where else the panel may be opened from, such as the address `tailscale serve` gives it in the tailnet. Each origin lets in requests that carry its
 * own Host and, when they carry one, its own Origin; anything that is not a bare http(s) origin is ignored. The
 * server still listens on 127.0.0.1 only: what reaches it from elsewhere comes through a proxy on this machine.
 */
export function allowedOrigins(values: readonly string[] | string | undefined): { origin: string; host: string }[] {
  const list = typeof values === 'string' ? values.split(',') : values ?? [];
  const parsed = list.map(value => {
    try {
      const url = new URL(String(value).trim());
      const bare = ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash;
      return bare ? { origin: url.origin, host: url.host } : null;
    } catch { return null; }
  }).filter((item): item is { origin: string; host: string } => item !== null);
  return parsed.filter((item, index) => parsed.findIndex(other => other.origin === item.origin) === index);
}
/** How Reddit is searched: through its API with the owner's application, inside the owner's Chrome, or not at all. */
type RedditVia = 'oauth' | 'opencli' | null;
type PrivateSettings = typeof DEFAULT_SETTINGS & { apiKey?: string; redditClientId?: string; redditClientSecret?: string };
type OpportunityAction = 'research' | 'prototype' | 'idea' | 'lab' | 'neighborhood';
type SignalRunRequest = { nicheIds?: string[]; sources?: SignalSource[]; autoResearch: number; maxItemsPerNiche?: number; captureCapUsd?: number; repeatDaily?: boolean };
type PaidPurpose = OpportunityAction | 'signals' | 'reclassify' | 'merge';
const SIGNALS_JOB = '__signals';
const DAY_MS = 24 * 60 * 60 * 1000;
// The weekly pass: the web scout, alone, over the niches the owner ticks. It is paid, so it runs once every seven days.
const WEEK_MS = 7 * DAY_MS;
const WEEKLY_SOURCES: readonly SignalSource[] = Object.freeze(['web_scout']);
const SCHEDULE_CHECK_MS = 60_000;
const MAX_AUTO_RESEARCH = 3;
const PAUSE_AFTER_NO_CITATIONS = 2;
// A scheduled run nobody is watching stops at this spend, and none starts while research is down to its reserve.
const SCHEDULE_RUN_CAP_USD = 1;
const SCHEDULE_RESERVE_PERCENT = 25;
const RESERVATION_ID = /^[A-Za-z0-9_-]{1,200}$/;
const MAX_CARD_EVIDENCE = 30;
const MAX_CARD_SIGNAL_IDS = 500;
const NICHE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const NICHE_FIELDS = ['id', 'name', 'description', 'language', 'country', 'appStoreTerms', 'appStoreIds', 'hnQueries', 'webQueries', 'redditQueries', 'stackQueries', 'githubRepos', 'discourseFeeds', 'enabled'] as const;
// What a search downloads from. Text pasted by the owner is not downloaded: it is never one of these.
const SEARCH_SOURCES: readonly SignalSource[] = Object.freeze(SIGNAL_SOURCES.filter(source => source !== 'manual'));
// The daily search nobody watches starts from the sources that cost nothing to download: the web scout is a paid
// search per query, and App Store reviews arrive by the hundred and all of them are analysed. Both wait for the owner's tick.
const SCHEDULE_DEFAULT_SOURCES: readonly SignalSource[] = Object.freeze(['hacker_news', 'reddit', 'stack_exchange']);
// Printable ASCII without spaces; the identifier travels as the user of a Basic header, so it cannot hold a colon.
const REDDIT_CLIENT_ID = /^[\x21-\x39\x3B-\x7E]{6,200}$/;
const REDDIT_CLIENT_SECRET = /^[\x21-\x7E]{6,200}$/;
const REDDIT_MISSING = 'Instala OpenCLI con su extensión de Chrome, o guarda las credenciales de una aplicación de Reddit.';
const PILOT_BARRIER = 'Durante el piloto de 5 USD se comprueba la vida y la memoria. Revisa sus resultados y desactiva el piloto en Configuración para';
const PAID_PURPOSE: Record<PaidPurpose, string> = {
  research: 'investigar y encargar prototipos', prototype: 'investigar y encargar prototipos',
  idea: 'generar ideas y ensayarlas en el laboratorio', lab: 'generar ideas y ensayarlas en el laboratorio',
  neighborhood: 'preguntar al barrio',
  signals: 'buscar señales reales', reclassify: 'reclasificar los problemas', merge: 'unir problemas relacionados',
};
// What the single signals job is doing, as a sentence says it.
const SIGNALS_JOB_NAMES: Record<SignalRunKind, string> = { search: 'la búsqueda de señales', reclassify: 'la reclasificación', merge: 'la unión de problemas' };
const SIGNALS_JOB_BUSY: Record<SignalRunKind, string> = {
  search: 'Ya hay una búsqueda de señales en curso.', reclassify: 'Ya hay una reclasificación en curso.', merge: 'Ya hay una unión de problemas en curso.',
};
const historyOf = (value: unknown): unknown[] => Array.isArray(value) ? value : value === undefined ? [] : [value];
const failure = (error: unknown, fallback: string) => (error instanceof Error && error.message ? error.message : fallback).slice(0, 900);
const usdText = (value: number) => value.toFixed(2).replace('.', ',');
const paidCost = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;

export async function createApplication(options: Options = {}) {
  const dataDir = resolve(options.dataDir || process.env.ASSAY_DATA_DIR || join(ROOT, 'data'));
  await mkdir(dataDir, { recursive: true, mode: 0o700 });
  const releaseWriter = acquireWriterLock(join(dataDir, 'assay-writer.sqlite'));
  try { return await openApplication(options, dataDir, releaseWriter); }
  catch (error) { releaseWriter(); throw error; }
}

async function openApplication(options: Options, dataDir: string, releaseWriter: () => void) {
  const remote = allowedOrigins(options.allowedOrigins ?? process.env.ASSAY_ALLOWED_ORIGINS);
  const settingsPath = join(dataDir, 'settings.json');
  let settings: PrivateSettings = { ...DEFAULT_SETTINGS };
  if (existsSync(settingsPath)) {
    try { settings = { ...settings, ...JSON.parse(await readFile(settingsPath, 'utf8')) }; }
    catch { throw new Error('No se pudo leer la configuración local. Conserva una copia de data/settings.json antes de corregirla.'); }
  }
  const fresh = !existsSync(join(dataDir, 'world.sqlite'));
  const storage = new Storage(join(dataDir, 'world.sqlite'));
  try { return await initializeApplication({ ...options, emptyBudget: options.emptyBudget && fresh }, dataDir, releaseWriter, settingsPath, settings, storage, remote); }
  catch (error) { storage.close(); throw error; }
}

async function initializeApplication(options: Options, dataDir: string, releaseWriter: () => void, settingsPath: string,
  settings: PrivateSettings, storage: Storage, remote: ReturnType<typeof allowedOrigins>) {
  const currentTime = options.now ?? Date.now;
  // Before any store migrates the database, it is copied if something is about to change, and old copies are pruned.
  try {
    const copy = backupBeforeMigration(storage.db, join(dataDir, 'backups'), { now: currentTime });
    if (copy) {
      console.log(`Copia antes de migrar: ${copy.path} (${copy.pending.join(', ')}).`
        + (copy.removed.length ? ` Se borraron ${copy.removed.length} copias antiguas.` : ''));
    }
  } catch (error) {
    throw new Error(`No se pudo copiar la base antes de migrarla; no se ha cambiado nada. ${error instanceof Error ? error.message : ''}`.trim());
  }
  const ledger = new BudgetLedger(storage, { now: currentTime });
  if (options.emptyBudget) ledger.configure({limitUsd:0, allocations:{life:0,research:0,margin:0},pilotEnabled:false});
  const existingModels = ledger.models();
  if (existingModels) Object.assign(settings, existingModels);
  ledger.recoverInterrupted();
  const engine = new SimulationEngine(storage, options.now ? { now: options.now } : undefined);
  // Signal tables live in the same database; their transactions never span an await, as the ledger requires.
  const signals = new SignalStore(storage.db, { now: currentTime });
  const env = options.providerEnv ?? (options.demo ? {} : process.env);
  const instanceLanguage = env.ASSAY_LANGUAGE === 'en' ? 'en' : 'es';
  const language = outputLanguage(instanceLanguage);
  signals.seedDefaultNiches(instanceLanguage === 'en' ? ENGLISH_NICHES : undefined);
  const operations = new OperationStore(storage.db, currentTime);
  const interrupted = operations.interruptRunning();
  const searches = new ScheduledSearches(signals, ledger, currentTime);
  await engine.mutate(world => {
    for (const card of world.opportunities) {
      // Reconcile only the same quotes, before replacing the old provenance.
      // Enrichment alone never invalidates a decision. A corrected origin or
      // link does, but the original assessment remains in reviewHistory.
      if (isRealSignal(card) && Array.isArray(card.signalEvidence)) {
        let provenanceChanged = false;
        for (const evidence of card.signalEvidence) {
          const quote = signals.getSignal(evidence?.id);
          if (!quote || quote.quote !== evidence.quote || quote.source !== evidence.source
            || (card.clusterId && quote.clusterId !== card.clusterId)) continue;
          if (quote.originKey !== evidence.originKey || (quote.url ?? '') !== (evidence.url ?? '')) provenanceChanged = true;
          Object.assign(evidence, signalEvidenceOf(quote));
        }
        if (provenanceChanged) {
          card.signalsUpdatedAt = currentTime();
          if (card.interviewReview && (!focusOf(card) || !currentFocus(card))) card.interviewReview = { ...card.interviewReview, stale: true };
        }
      }
      if (card.status === 'researching') {
        const job = interrupted.find(operation => operation.kind === 'research' && operation.subjectId === card.id)
          ?? operations.history({ kind: 'research', subjectId: card.id, status: 'interrupted', limit: 1 })[0];
        const pending = card.hypotheses?.find(item => item.id === card.researchingHypothesisId);
        card.status = pending && (job?.previousStatus === 'observing' || job?.previousStatus === 'researched' || job?.previousStatus === 'candidate')
          ? job.previousStatus : card.research ? job?.previousStatus === 'observing' || card.research.recommendation !== 'explore' ? 'observing' : 'researched' : 'candidate';
        delete card.researchingHypothesisId;
        (pending ?? card).researchError = 'Investigación interrumpida. Revisa el consumo antes de volver a intentarlo.';
      }
      for (const stage of ['idea', 'lab', 'neighborhood', 'prototype'] as const) {
        const status = `${stage}Status` as const;
        if (card[status] !== 'building') continue;
        card[status] = 'failed';
        card[`${stage}Error`] = 'Encargo interrumpido. Revisa el consumo antes de volver a intentarlo.';
      }
    }
  });
  const fetchImpl: typeof fetch = options.fetchImpl ?? ((input, init) => fetch(input, init));
  const providerEnv = options.providerEnv ?? (import.meta.main ? env : {});
  const external = providerConfig(providerEnv);
  const localModel = external?.provider === 'ollama' && !external.web;
  const webProvider = options.demo ? 'off' : external?.search ? 'searxng'
    : (external ? external.web : (providerEnv.ASSAY_WEB_PROVIDER ?? env.ASSAY_WEB_PROVIDER)?.trim() !== 'off') ? 'anthropic' : 'off';
  const webDisabled = webProvider === 'off';
  const apiKey = () => options.demo ? null : settings.apiKey || env.ANTHROPIC_API_KEY || null;
  const configured = () => external ? Boolean(external.credential || external.provider === 'ollama') : Boolean(apiKey());
  const webReady = () => webProvider === 'searxng' ? configured() : webProvider === 'anthropic' && Boolean(apiKey());
  const captureModel = () => external?.model || settings.lifeModel;
  const providerState = () => ({
    provider: external?.provider || 'anthropic', providerLabel: external?.label || 'Claude',
    webReady: webReady(), webProvider, webModel: webDisabled ? null : external?.search ? external.model : settings.researchModel, localModel, demo: Boolean(options.demo),
    model: captureModel(), lifeModel: captureModel(), researchModel: external?.model || settings.researchModel,
    coverageModel: external?.model || DEFAULT_COVERAGE_MODEL,
  });
  // The owner's own Reddit application, saved like the API key or given by the environment. Only ever handed to the Reddit source.
  const redditCredentials = () => ({
    clientId: settings.redditClientId || env.REDDIT_CLIENT_ID || '',
    clientSecret: settings.redditClientSecret || env.REDDIT_CLIENT_SECRET || '',
  });
  // OpenCLI searches Reddit inside the owner's Chrome. It is looked for where a global install leaves it, on every
  // question: installing it needs no restart. Credentials, when there are any, win.
  const openCliProgram = options.openCli?.path === undefined ? openCliPath() : options.openCli.path ?? '';
  const redditVia = (): RedditVia => redditUnavailableReason(redditCredentials()) === null ? 'oauth' : openCliInstalled(openCliProgram) ? 'opencli' : null;
  /** Whether Reddit can be searched, how, and, when it cannot, what is missing in one line. */
  const redditAvailability = () => {
    const via = redditVia();
    if (via) return { available: true, reason: null, via };
    const credentials = redditCredentials();
    // Half a pair of credentials is the owner halfway through that route: the reason names the half that is missing.
    return { available: false, reason: credentials.clientId || credentials.clientSecret ? redditUnavailableReason(credentials) : REDDIT_MISSING, via };
  };
  // Aborted when the server closes: the order OpenCLI is running is cut and no other is sent.
  const shutdown = new AbortController();
  const clientOptions = { getApiKey: apiKey, ledger, lifeModel: settings.lifeModel, researchModel: settings.researchModel, shutdownSignal: shutdown.signal };
  const native = new ClaudeClient({ ...clientOptions, fetchImpl, getApiKey: () => !external || external.web ? apiKey() : null });
  const primary = external ? providerClient(external, ledger, fetchImpl, shutdown.signal, native) : native;
  const guard = (input: Parameters<ClaudeClient['complete']>[0]) => {
    if (options.demo) throw new Error('La demo funciona sin IA.');
    if (input.webSearch && !webReady()) throw new Error('Revisa el proveedor de investigación y sus credenciales en Configuración.');
    return language.current() === 'en' ? { ...input, responseLanguage:'en' as const, system: systemForLanguage(input.system, 'en') } : input;
  };
  const client = options.clientFactory ? options.clientFactory(clientOptions) : {
    setModels: (life:string,research:string) => primary.setModels(life,research),
    complete: (input: Parameters<ClaudeClient['complete']>[0]) => primary.complete(guard(input)),
    quote: (input: Parameters<ClaudeClient['quote']>[0]) => primary.quote(guard(input)),
  };
  const startedAt = Date.now();
  const jobs = new Map<string, Promise<unknown>>();
  // Fast in-memory copy of the Stack Exchange cooldown. The connector also persists it between starts.
  const stackExchangeGate = { waitUntil: 0 };
  // What the single signals job is doing while it runs: a search, a reclassification or a merge.
  let signalsJobKind: SignalRunKind | null = null;
  let jobProgress: SignalJobProgress | null = null;
  let reclassificationProgress: ReclassificationProgress | null = null;
  const publishSignalsProgress = (progress: SignalJobProgress) => { jobProgress = progress; };
  let closed = false;
  let closing: Promise<void> | null = null;
  let settingsRevision = randomUUID();
  let settingsQueue: Promise<unknown> = Promise.resolve();
  const rateSamples: { real: number; simulated: number }[] = [];
  let rateState = '';
  let lastActivitySample = currentTime();
  const claudeSimulationRunning = () => engine.project(world => world.mode === 'claude' && world.status === 'running');
  let previousActive = claudeSimulationRunning();

  function measureSpeed(world: Pick<WorldState, 'mode' | 'status' | 'speed' | 'simTime'>, now: number): number | null {
    const state = `${world.mode}:${world.status}:${world.speed}`;
    const previous = rateSamples.at(-1);
    if (state !== rateState || (previous && (now < previous.real || now - previous.real > 15_000))) {
      rateSamples.length = 0;
      rateState = state;
    }
    if (!rateSamples.length || now - rateSamples.at(-1)!.real >= 1_000) {
      rateSamples.push({ real: now, simulated: world.simTime });
    }
    while (rateSamples.length > 1 && rateSamples[1].real <= now - 30_000) rateSamples.shift();
    if (world.status !== 'running') return 0;
    const first = rateSamples[0];
    const last = rateSamples.at(-1)!;
    const elapsed = last.real - first.real;
    return elapsed < SIMULATION_TICK_MS ? null : Math.max(0, (last.simulated - first.simulated) / elapsed);
  }

  // Sample independently of the serialized scheduler: an API wait is active time,
  // whereas a suspended Mac produces a long gap that must not consume the pilot.
  function recordActiveTime() {
    const now = currentTime();
    const elapsed = now - lastActivitySample;
    lastActivitySample = now;
    const world = engine.project(({ mode, status, speed, simTime }) => ({ mode, status, speed, simTime }));
    measureSpeed(world, now);
    const active = !closed && world.mode === 'claude' && world.status === 'running';
    if (options.tickEnabled !== false && previousActive && active && elapsed > 0 && elapsed <= 15000) ledger.recordPilotActiveMs(elapsed);
    previousActive = active;
  }

  engine.setDecisionProvider(async context => {
    requireClaude();
    const decision = dailyDecisionContext(context);
    const operationId = typeof decision.decisionId === 'string' ? decision.decisionId : randomUUID();
    const response = await ledger.withOperation({ operationId, phase: 'simulation' }, () => client.complete({
      category: 'life', model: settings.lifeModel, maxTokens: DAILY_DECISION_TOKENS, directAnswer: true,
      purpose: `Decisión cotidiana: ${String(decision.resident.name || 'habitante')}`,
      system: DAILY_DECISION_SYSTEM,
      outputSchema: DAILY_DECISION_SCHEMA,
      messages: [{ role: 'user', content: JSON.stringify(decision) }],
    })).catch((error: unknown) => {
      if (error instanceof ClaudeError && error.costUsd !== null) {
        if (error.code === 'invalid_response') throw new SettledDecisionFormatError('invalid_content');
        if (error.code === 'empty_response') throw new SettledDecisionFormatError('empty_content');
        if (error.code === 'incomplete_response') throw new SettledDecisionFormatError('incomplete');
      }
      throw error;
    });
    return parseDailyDecision(response.text, decision);
  });
  engine.setExternalActionProvider(async input => {
    requireClaude();
    const kind = input.action.kind;
    if (kind !== 'web_search' && kind !== 'consult') throw new Error('Acción de aprendizaje no permitida.');
    return ledger.withOperation({ operationId: input.actionId, phase: 'simulation' },
      () => performResidentLearning(client, { ...input, action: { ...input.action, kind } }));
  });
  if (engine.getState().mode === 'claude' && (!configured() || !(ledger.summary() as any).configured)) engine.control({ action: 'pause' });

  /** Only operations with a recorded subject can be attributed to an individual case. */
  function usageHistory(requests: ReturnType<typeof ledger.summary>['recentRequests']) {
    const ids = [...new Set(requests.map(request => request.operationId).filter(Boolean))];
    if (!ids.length) return requests;
    const subjects = new Map(storage.db.prepare(`SELECT id, subject_id FROM assay_operations
      WHERE subject_id IS NOT NULL AND id IN (SELECT value FROM json_each(?))`).all(JSON.stringify(ids))
      .map(row => [String(row.id), String(row.subject_id)]));
    if (!subjects.size) return requests;
    const names = new Map(signals.listNiches().map(niche => [niche.id, niche.name]));
    const cards = engine.project(world => new Map(world.opportunities.map(card => [card.id, {
      cardId: card.id, cardTitle: card.title, nicheId: card.nicheId, nicheName: names.get(card.nicheId ?? ''),
    }])));
    return requests.map(request => {
      const id = subjects.get(request.operationId ?? '');
      return id ? { ...request, ...(cards.get(id) ?? { cardId: id }) } : request;
    });
  }

  function snapshot() {
    const world = engine.getState();
    const budget = ledger.summary() as any;
    return {
      world: { ...world, opportunities: world.opportunities.map(opportunity => ({ ...opportunity, ...taskDetails(opportunity), caseVersion: caseVersion(opportunity), waitingCondition: waitingCondition(opportunity), research: visibleReport(opportunity), approved: isCurrentApproval(opportunity), eligibility: opportunityEligibility(opportunity, world.events),
        // Only what the panel needs to say what the street brought since the neighbourhood was asked; nothing else reads it.
        ...(opportunity.neighborhood && isRealSignal(opportunity) ? { signalCounts: streetCounts(opportunity) } : {}) })), solutionCatalog: SOLUTION_CATALOG, councilMentors: COUNCIL_MENTORS,
        capabilities: { publicWebSearch: webReady() && world.mode === 'claude', councilConsultation: configured() && world.mode === 'claude', externalAccess: 'read_only', installsApps: false, sendsExternalMessages: false } }, budget: { ...budget, recent: usageHistory(budget.recentRequests), uncertainReservations: ledger.uncertainReservations(), unconfirmedReleases: ledger.unconfirmedReleases() },
      connection: { settingsRevision, configured: configured(), ...providerState(), redditConfigured: redditUnavailableReason(redditCredentials()) === null, redditVia: redditVia(), enabled: world.mode === 'claude', redditCheck: signals.lastRedditCheck(), billingConfigured: Boolean(budget.configured), pricing: external ? {} : MODEL_PRICING },
      system: { version: packageInfo.version, host: process.platform === 'darwin' ? 'Mac · local' : 'Servidor local', uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000), activeJobs: [...jobs.keys()], database: 'SQLite', simulated: true,
        effectiveSpeed: measureSpeed(world, currentTime()) },
    };
  }

  function opportunityRead(card: Opportunity, events: WorldState['events']) {
    const demand = typeof card.clusterId === 'string' ? signals.clusterDemand(card.clusterId) : null;
    const eligibility = opportunityEligibility(card, events);
    const related = new Set([...card.evidenceIds, ...card.counterEvidenceIds ?? [], ...eligibility.newEvidenceIds]);
    for (const entry of Array.isArray(card.reviewHistory) ? card.reviewHistory : []) {
      for (const id of Array.isArray(entry.evidenceIds) ? entry.evidenceIds : []) related.add(id);
    }
    return {
      card: { ...card, ...taskDetails(card), caseVersion: caseVersion(card), waitingCondition: waitingCondition(card), research: visibleReport(card), approved: isCurrentApproval(card), eligibility, attributedCost: ledger.subjectCost(card.id), ...(isRealSignal(card) && card.neighborhood ? { signalCounts: streetCounts(card) } : {}) },
      demand,
      events: isRealSignal(card) ? [] : events.filter(event => related.has(event.id)),
    };
  }

  // Panel reads only. Admission to a paid operation always reads the live ledger.
  type PanelFrame = {
    revision: string; measuredAt: number; validUntil: number;
    budget: ReturnType<BudgetLedger['summary']>;
    redditCheck: ReturnType<SignalStore['lastRedditCheck']>;
    states: Map<PanelView, { runtime: string; packet: Packet }>;
    signals?: ReturnType<typeof signalSummary>;
    page?: { key: string; data: ReturnType<SignalStore['panelPage']> };
  };
  let frame: PanelFrame | undefined;
  function panelFrame(): PanelFrame {
    const now = currentTime();
    const revision = `${engine.revision}:${signals.readRevision()}`;
    if (frame && frame.revision === revision && now >= frame.measuredAt && now < frame.validUntil) return frame;
    const budget = ledger.summary();
    // A configured cycle can start, end or renew with no intervening write.
    const boundaries = [budget.cycleStart, budget.cycleEnd].map(date => Date.parse(date ?? '')).filter(at => at > now);
    frame = { revision, measuredAt: now, validUntil: Math.min(...boundaries, Infinity), budget,
      redditCheck: signals.lastRedditCheck(), states: new Map() };
    return frame;
  }

  function compactSnapshot(view: PanelView, panel: PanelFrame, effectiveSpeed: number | null) {
    const world = engine.project(state => projectWorld(state, view));
    const budget = panel.budget;
    const { recentRequests, ...cycle } = budget;
    const activity = view === 'overview' || view === 'residents' || view === 'conversations';
    const data = view === 'opportunities' ? signals.cardDemand() : {};
    return {
      view, world: {
        ...world, opportunities: world.opportunities.map(card => ({
          ...card, ...(view === 'opportunities' && 'clusterId' in card && card.clusterId ? { demand: data[card.clusterId] } : {}),
        })),
        ...(activity ? { solutionCatalog: SOLUTION_CATALOG, councilMentors: COUNCIL_MENTORS, capabilities: {
          publicWebSearch: webReady() && world.mode === 'claude',
        } } : {}),
      },
      budget: { ...cycle, ...(view === 'budget' || view === 'opportunities' ? { recent: view === 'budget' ? usageHistory(recentRequests) : recentRequests } : {}),
        ...(view === 'budget' ? { researchOutcomes: engine.project(state => researchOutcomes(state.opportunities)),
          uncertainReservations: ledger.uncertainReservations(), unconfirmedReleases: ledger.unconfirmedReleases() } : {}) },
      connection: { settingsRevision, configured: configured(), ...providerState(), redditConfigured: redditUnavailableReason(redditCredentials()) === null,
        redditVia: redditVia(), enabled: world.mode === 'claude', redditCheck: panel.redditCheck, billingConfigured: Boolean(budget.configured), pricing: external ? {} : MODEL_PRICING },
      system: { version: packageInfo.version, activeJobs: [...jobs.keys()], revision: `${startedAt}-${engine.revision}`,
        ...(view === 'signals' ? { lastSignalRun: signals.lastRunId() } : {}),
        ...(activity ? { effectiveSpeed } : {}) },
    };
  }

  function requireClaude(readBudget = () => ledger.summary()) {
    if (closed) throw new Error('El servidor se está cerrando.');
    recordActiveTime();
    if (!configured()) throw new Error('Introduce tu clave de API en Configuración. Se guarda solo en este equipo.');
    const summary = readBudget();
    if (localModel) return summary;
    if (!summary.configured || !summary.cycleStart || !summary.cycleEnd) throw new Error('Configura las fechas del ciclo en Configuración.');
    if (currentTime() < Date.parse(summary.cycleStart) || currentTime() >= Date.parse(summary.cycleEnd)) throw new Error('El ciclo configurado no está vigente. Comprueba la renovación en Configuración.');
    if (summary.blockedReason || summary.exhausted) throw new Error(summary.blockedReason || 'El presupuesto disponible se ha agotado.');
    if (summary.pilot.enabled && (summary.pilot.exhausted || summary.pilot.timeExhausted)) throw new Error('El piloto ha terminado. Revisa consumo y comportamiento antes de desactivar su límite en Configuración.');
    return summary;
  }

  // Every paid stage outside daily life shares this gate: key, cycle, budget and the pilot barrier.
  function requirePaidWork(purpose: PaidPurpose, readBudget?: () => ReturnType<BudgetLedger['summary']>) {
    if (requireClaude(readBudget).pilot.enabled && !localModel) throw new Error(`${PILOT_BARRIER} ${PAID_PURPOSE[purpose]}.`);
  }

  function paidWorkBlockReason(purpose: PaidPurpose, readBudget?: () => ReturnType<BudgetLedger['summary']>): string | null {
    try { requirePaidWork(purpose, readBudget); return null; }
    catch (error) { return failure(error, 'Claude no está disponible.'); }
  }

  /**
   * Real signals and independent origins behind a real card right now. Its problem knows them all; the card only
   * keeps a capped copy, which is what answers when the problem is gone. Nothing synthetic is ever counted here.
   */
  function realCounts(opportunity: Opportunity): { signals: number; origins: number } {
    const cluster = typeof opportunity.clusterId === 'string' ? signals.getCluster(opportunity.clusterId) : null;
    if (cluster) return { signals: cluster.signalCount, origins: cluster.independentOrigins };
    const quotes = verifiedSignalEvidence(opportunity);
    return { signals: new Set([...(Array.isArray(opportunity.signalIds) ? opportunity.signalIds : []), ...quotes.map(quote => quote.id)]).size,
      origins: linkedEvidenceOrigins(opportunity) };
  }

  /**
   * The counts of a card the neighbourhood answered, plus `sinceAsk`: the real signals stored after that answer and
   * the origins they added. By date, so a union made later, which only moves signals that already existed, adds
   * nothing to it. Without a living problem there are no dates to read and the panel compares totals instead.
   */
  function streetCounts(opportunity: Opportunity): { signals: number; origins: number; sinceAsk?: { signals: number; origins: number } } {
    const counts = realCounts(opportunity);
    const askedAt = opportunity.neighborhood?.createdAt;
    const cluster = typeof opportunity.clusterId === 'string' ? signals.getCluster(opportunity.clusterId) : null;
    return cluster && typeof askedAt === 'number' && Number.isFinite(askedAt) ? { ...counts, sinceAsk: signals.arrivedSince(cluster.id, askedAt) } : counts;
  }

  /** What the neighbourhood is asked with: who suffers the problem according to its real signals, the residents and what the niche already searches. */
  function neighborhoodContext(opportunity: Opportunity, world: WorldState): NeighborhoodContext {
    const stored = typeof opportunity.clusterId === 'string' ? signals.listSignals({ clusterId: opportunity.clusterId, limit: 2000 }) : [];
    // A card whose problem is gone still names its signals one by one.
    const behind = stored.length ? stored : (Array.isArray(opportunity.signalIds) ? opportunity.signalIds : []).slice(0, MAX_CARD_SIGNAL_IDS)
      .map(signalId => signals.getSignal(signalId)).filter(signal => signal !== null);
    const mentions = new Map<string, number>();
    for (const signal of behind) { const who = signal.who.trim(); if (who) mentions.set(who, (mentions.get(who) ?? 0) + 1); }
    const niche = typeof opportunity.nicheId === 'string' ? signals.getNiche(opportunity.nicheId) : null;
    return {
      residents: world.agents, who: [...mentions].sort((left, right) => right[1] - left[1]).map(([who]) => who),
      knownQueries: niche ? [...niche.appStoreTerms, ...niche.hnQueries, ...niche.webQueries, ...niche.redditQueries, ...niche.stackQueries] : [],
      language: niche?.language, ...realCounts(opportunity),
    };
  }

  // Legacy API clients may omit the field. Mesa always binds actions to the
  // dossier on screen. Check it inside the same serialized step as the write.
  function requireCurrentCase(card: Opportunity, expected: unknown) {
    if (expected !== undefined && expected !== caseVersion(card)) {
      throw new Error('La ficha cambió. Vuelve a abrirla y revisa los cambios antes de continuar.');
    }
  }

  let runningPrototypeCheck = false;
  async function recordStageDecision(id: string, action: string, body: Record<string, unknown>) {
    const current = (cards: Opportunity[]) => {
      if (closed || jobs.has(id)) throw new Error('Espera a que termine el encargo en curso.');
      const card = cards.find(item => item.id === id);
      if (!card || card.status === 'dismissed' || card.resolved) throw new Error('Elige una ficha abierta.');
      if (!body.caseVersion) throw new Error('Vuelve a abrir la ficha para confirmar la versión.');
      requireCurrentCase(card, body.caseVersion);
      return card;
    };
    if (action === 'idea-selection') {
      return engine.mutate(world => {
        const card = current(world.opportunities);
        const idea = card.idea;
        const { choice } = body;
        if (!idea || card.ideaStale || card.reviewRequired || !stageRecord(idea.routes) || card.ideaResearchRevision !== card.researchRevision)
          throw new Error('Genera propuestas con el informe vigente antes de elegir una vía.');
        if (choice !== 'none' && (typeof choice !== 'string' || !IDEA_ROUTES.some(key => key === choice) || !stageRecord(idea.routes[choice])))
          throw new Error('Elige una de las tres vías o descártalas todas.');
        if (choice === idea.selection) return;
        const history = Array.isArray(idea.selectionHistory) ? idea.selectionHistory : [];
        card.idea = { ...idea, selection: choice, selectionHistory: [...history, { choice, at: currentTime() }] };
        if (card.lab) card.labStale = true;
        if (card.prototype) card.prototypeStale = true;
        card.updatedAt = world.simTime;
      });
    }

    const latest = (card: Opportunity) => {
      const item = card.prototype;
      if (card.prototypeStale || card.ideaStale || card.reviewRequired || card.prototypeIdeaRevision !== card.ideaRevision ||
        !stageRecord(item) || !stageRecord(item.scenario) || !item.id || item.id !== body.prototypeId)
        throw new Error('Elige un prototipo vigente con una tarea definida.');
      return item;
    };
    let result: { outcome: string; note: string };
    if (body.kind === 'technical') {
      if (runningPrototypeCheck) throw new Error('Ya hay un recorrido técnico en curso.');
      const item = latest(current(engine.getState().opportunities));
      runningPrototypeCheck = true;
      try { result = await checkPrototype(item, dataDir); }
      finally { runningPrototypeCheck = false; }
    } else {
      if (body.kind !== 'human' || !['completed', 'assisted', 'failed'].some(outcome => outcome === body.outcome) ||
        typeof body.note !== 'string' || !body.note.trim() || body.note.length > 800)
        throw new Error('Indica si la persona completó la tarea y anota qué ocurrió, con un máximo de 800 caracteres.');
      result = { outcome: String(body.outcome), note: body.note.trim() };
    }
    // The isolated browser runs outside the world lock. Recheck the version before attaching its result.
    await engine.mutate(world => {
      const card = current(world.opportunities);
      const item = latest(card);
      const checks = Array.isArray(item.checks) ? item.checks : [];
      card.prototype = { ...item, checks: [...checks, { ...result, kind: body.kind, at: currentTime() }] };
      card.updatedAt = world.simTime;
    });
  }

  function taskQuoteKey(version: string, taskId: string, usd: number) {
    return createHash('sha256').update(JSON.stringify([version, taskId, usd, webProvider, external?.model, external?.search, settings.researchModel, settingsRevision, language.current()])).digest('hex');
  }

  async function startOpportunityJob(id: string, action: OpportunityAction, automatic = false,
    accounting: { groupId?: string; researchFloorPercent?: number; firstRequestMaxUsd?: number } = {}, expectedVersion?: unknown, shareTestCounts = false,
    task?: { id: string; quoteKey: string }) {
    requirePaidWork(action);
    if (action === 'research' && !webReady()) throw new Error('Revisa el proveedor de investigación y sus credenciales en Configuración.');
    if (closed) throw new Error('El servidor se está cerrando.');
    if (jobs.has(id)) throw new Error('Esta oportunidad ya tiene un encargo en curso.');
    let finish!: () => void;
    const completion = new Promise<void>(accept => { finish = accept; });
    // This promise covers queue admission as well as the paid work and final merge.
    jobs.set(id, completion);
    let operationId: string | undefined;
    let context: { opportunity: any; evidence: any[]; previousStatus: string; neighborhood: NeighborhoodContext | null };
    try {
      context = await engine.serialOperation(() => {
        if (closed) throw new Error('El servidor se está cerrando.');
        const world = engine.getState();
        const opportunity = world.opportunities.find(item => item.id === id);
        if (!opportunity) throw new Error('Oportunidad no encontrada.');
        requireCurrentCase(opportunity, expectedVersion);
        if (task && (automatic || action !== 'research' || accounting.firstRequestMaxUsd === undefined ||
          taskQuoteKey(caseVersion(opportunity), task.id, accounting.firstRequestMaxUsd) !== task.quoteKey)) {
          throw new Error('Vuelve a calcular la reserva para esta hipótesis y confirma el importe.');
        }
        const scoped = task ? taskResearch(opportunity, task.id) : null;
        const blockedReason = action === 'research' ? researchBlockReason(scoped ?? opportunity, world.events)
          : action === 'prototype' ? prototypeBlockReason(opportunity)
          : action === 'idea' ? ideaBlockReason(opportunity)
          : action === 'lab' ? labBlockReason(opportunity) : neighborhoodBlockReason(opportunity);
        if (blockedReason) throw new Error(blockedReason);
        // A niche can be switched off while an earlier report is running. Recheck at
        // admission, before recording an attempt or reserving any money.
        if (automatic && isRealSignal(opportunity)) {
          const cluster = typeof opportunity.clusterId === 'string' ? signals.getCluster(opportunity.clusterId) : null;
          if (!cluster || !signals.getNiche(cluster.nicheId)?.enabled || cluster.independentOrigins < MIN_INDEPENDENT_SIGNALS || cluster.researchPriority === 'low') {
            throw new Error('La tanda se ha detenido porque el nicho está inactivo o la evidencia ya no cumple los requisitos.');
          }
        }
        if (automatic && !canAutoInvestigate(opportunity, world.events) && !canAutoInvestigateSignal(opportunity)) throw new Error('Esta candidata ya tuvo una investigación; otro intento requiere una elección manual.');
        const ids = new Set([...opportunity.evidenceIds, ...(opportunity.counterEvidenceIds || [])]);
        const evidence = world.events.filter(event => ids.has(event.id)).map(event => ({ ...event, evidenceRole: opportunity.counterEvidenceIds?.includes(event.id) ? 'counter_evidence' : 'direct_evidence' }));
        const previousStatus = opportunity.status;
        const neighborhood = action === 'neighborhood' ? neighborhoodContext(opportunity, world) : null;
        operationId = operations.begin({ kind: action, subjectId: id, previousStatus, trigger: automatic ? 'automatic' : 'manual', groupId: accounting.groupId });
        engine.updateOpportunity(id, action === 'research'
          ? { status: 'researching', ...(task ? { researchingHypothesisId: task.id } :
            { researchError: null, researchAttemptedAt: currentTime(), ...(automatic ? { autoResearchAttemptedAt: currentTime() } : {}) }) }
          : action === 'prototype' ? { prototypeError: null, prototypeStatus: 'building' }
          : action === 'idea' ? { ideaError: null, ideaStatus: 'building' }
          : action === 'lab' ? { labError: null, labStatus: 'building' }
          : { neighborhoodError: null, neighborhoodStatus: 'building' });
        // Read in the same step that admits the job: the counts are those of the moment of asking.
        const input = scoped ?? (['idea','lab','prototype'].includes(action) ? stageTask(opportunity) : opportunity);
        return { opportunity: input, evidence, previousStatus, neighborhood };
      });
    } catch (error) {
      jobs.delete(id);
      finish();
      if (operationId) operations.finish(operationId, { status: 'failed', detail: failure(error, 'No se pudo iniciar el encargo.') });
      throw error;
    }
    const admitted = operationId!;
    void ledger.withOperation({ ...accounting, operationId: admitted, phase: automatic ? 'auto_research' : 'manual' }, async () => {
      try {
        if (closed) throw new Error('El servidor se cerró antes de iniciar el encargo.');
        const { opportunity, evidence } = context;
        if (action === 'research') {
          const report = await investigate(client, opportunity, evidence, SOLUTION_CATALOG);
          if (task) {
            await engine.mutate(world => {
              const current = world.opportunities.find(item => item.id === id)!;
              storeTaskReport(current, opportunity.focus, report, admitted, currentTime());
              if (current.status === 'researching') current.status = context.previousStatus as Opportunity['status'];
              current.updatedAt = world.simTime;
            });
          } else await engine.serialOperation(() => {
            const world = engine.getState();
            const current = world.opportunities.find(item => item.id === id)!;
            const previousHistory = historyOf(current.reviewHistory);
            const replacedResearch = current.research && JSON.stringify(current.research) !== JSON.stringify(report);
            const open = !current.resolved && current.status !== 'dismissed';
            const history = replacedResearch ? [...previousHistory, { kind: 'research_replaced', actor: 'system', realTime: currentTime(), simTime: world.simTime, previousStatus: current.status, researchRevision: current.researchRevision, researchSnapshot: structuredClone(current.research) }] : previousHistory;
            const actionable = report.recommendation === 'explore' && (!isRealSignal(current) || report.assessment === 'supported');
            const next = { ...current, status: !open ? current.status : actionable ? 'researched' : 'observing', research: report, reviewHistory: history } as Opportunity;
            // A real-signal ficha closes on its report (researchClosure); on any other, "resolved" only raises a
            // suggestion that the owner accepts or rejects.
            const closes = open && researchClosure(next) !== null && ruleScreenable(next);
            if (closes) screenOut(next, researchDismissal(next), 'research', world.simTime);
            engine.updateOpportunity(id, { status: next.status, research: report, researchRevision: admitted, reviewRequired: false, researchReviewRequired: false,
              ...(current.idea ? { ideaStale: true } : {}),
              ...(current.lab ? { labStale: true } : {}),
              ...(current.prototype ? { prototypeStale: true } : {}),
              ...(current.interviewReview ? { interviewReview: { ...current.interviewReview, stale: true } } : {}),
              resolutionSuggested: open && !closes && report.recommendation === 'resolved' && (!isRealSignal(current) || report.assessment === 'supported'),
              ...(closes ? { dismissalReason: next.dismissalReason, dismissedAt: next.dismissedAt } : {}),
              ...(closes || replacedResearch ? { reviewHistory: next.reviewHistory } : {}) });
          });
        } else if (action === 'idea') {
          const idea = await buildIdea(client, opportunity, { now: currentTime, shareTestCounts });
          await engine.serialOperation(() => {
            const world = engine.getState();
            const current = world.opportunities.find(item => item.id === id)!;
            const replacedIdea = Boolean(current.idea);
            // A rehearsal or a prototype made for the previous idea no longer matches the new one.
            engine.updateOpportunity(id, { idea, ideaStatus: 'ready', ideaError: null, ideaRevision: admitted,
              ideaResearchRevision: opportunity.researchRevision, ideaStale: current.researchRevision !== opportunity.researchRevision,
              ...(replacedIdea ? { ...(current.lab ? { labStale: true } : {}), ...(current.prototype ? { prototypeStale: true } : {}),
                reviewHistory: [...historyOf(current.reviewHistory), { kind: 'idea_replaced', actor: 'system', realTime: currentTime(), simTime: world.simTime, previousStatus: current.status, ideaRevision: current.ideaRevision, ideaResearchRevision: current.ideaResearchRevision, ideaSnapshot: structuredClone(current.idea) }] } : {}) });
          });
        } else if (action === 'lab') {
          const lab = await runLab(client, opportunity, { now: currentTime });
          await engine.serialOperation(() => {
            const world = engine.getState();
            const current = world.opportunities.find(item => item.id === id)!;
            const replacedLab = current.lab && JSON.stringify(current.lab) !== JSON.stringify(lab);
            engine.updateOpportunity(id, { lab, labStatus: 'ready', labError: null, labIdeaRevision: opportunity.ideaRevision,
              labStale: current.ideaStale === true || current.ideaRevision !== opportunity.ideaRevision,
              ...(replacedLab ? { reviewHistory: [...historyOf(current.reviewHistory), { kind: 'lab_replaced', actor: 'system', realTime: currentTime(), simTime: world.simTime, previousStatus: current.status, labSnapshot: structuredClone(current.lab) }] } : {}) });
          });
        } else if (action === 'neighborhood') {
          const answer = await askNeighborhood(client, opportunity, context.neighborhood!, { now: currentTime });
          await engine.serialOperation(() => {
            const world = engine.getState();
            const current = world.opportunities.find(item => item.id === id)!;
            // The neighbourhood remembers it was asked: one question for the residents who answered, tied to the card.
            // It is the only trace outside the card, and the observer leaves it out. A world that refuses it keeps the paid answer.
            const question = neighborhoodEvent(opportunity, answer);
            if (question) { try { engine.intervene(question, { opportunityId: id }); } catch { /* The answer stays on the card. */ } }
            // Only these three fields change: no quote, signal, origin, nature or priority is touched by a synthetic answer.
            engine.updateOpportunity(id, { neighborhood: answer, neighborhoodStatus: 'ready', neighborhoodError: null,
              ...(current.neighborhood ? { reviewHistory: [...historyOf(current.reviewHistory), { kind: 'neighborhood_replaced', actor: 'system', realTime: currentTime(), simTime: world.simTime, previousStatus: current.status, neighborhoodSnapshot: structuredClone(current.neighborhood) }] } : {}) });
          });
        } else {
          const prototype = await buildPrototype(client, opportunity, dataDir, { language:language.current(), guided:external?.provider === 'ollama' });
          await engine.serialOperation(() => {
            const world = engine.getState();
            const current = world.opportunities.find(item => item.id === id)!;
            const previousHistory = historyOf(current.reviewHistory);
            const replacedPrototype = current.prototype && JSON.stringify(current.prototype) !== JSON.stringify(prototype);
            engine.updateOpportunity(id, { prototype, prototypeStatus: 'ready', prototypeIdeaRevision: opportunity.ideaRevision,
              prototypeStale: current.ideaStale === true || current.ideaRevision !== opportunity.ideaRevision, prototypeReviewRequired: false,
              ...(replacedPrototype ? { reviewHistory: [...previousHistory, { kind: 'prototype_replaced', actor: 'system', realTime: currentTime(), simTime: world.simTime, previousStatus: current.status, prototypeSnapshot: structuredClone(current.prototype) }] } : {}) });
          });
        }
        operations.finish(admitted, { status: 'completed' });
      } catch (error) {
        const message = failure(error, 'No se pudo completar el encargo.');
        // A failed repeat keeps the card where its stored report had left it; without a report it is a candidate again.
        const { opportunity: before, previousStatus } = context;
        const restored = (before.research || task) && (previousStatus === 'researched' || previousStatus === 'observing') ? previousStatus : 'candidate';
        const notAdmitted = automatic && error instanceof BudgetAdmissionError;
        if (task) {
          await engine.mutate(world => {
            const current = world.opportunities.find(item => item.id === id)!;
            const target = current.hypotheses?.find(item => item.id === task.id);
            if (target) target.researchError = message;
            if (current.status === 'researching') current.status = restored;
            delete current.researchingHypothesisId;
          });
        } else await engine.serialOperation(() => engine.updateOpportunity(id, action === 'research' ? { status: restored, researchError: notAdmitted ? before.researchError : message,
          ...(notAdmitted ? { researchAttemptedAt: before.researchAttemptedAt, autoResearchAttemptedAt: before.autoResearchAttemptedAt } : {}) }
          : action === 'prototype' ? { prototypeError: message, prototypeStatus: 'failed' }
          : action === 'idea' ? { ideaError: message, ideaStatus: 'failed' }
          : action === 'lab' ? { labError: message, labStatus: 'failed' }
          : { neighborhoodError: message, neighborhoodStatus: 'failed' }));
        operations.finish(admitted, { status: notAdmitted ? 'partial' : 'failed', detail: message });
      } finally { jobs.delete(id); finish(); }
    }).catch(error => console.error('[encargo]', failure(error, 'No se pudo guardar el estado del encargo.')));
    return admitted;
  }

  // ---- Real signals ---------------------------------------------------------

  function signalSchedule(): 'off' | 'daily' {
    return signals.getSetting('schedule') === 'daily' ? 'daily' : 'off';
  }

  /**
   * Sources of the daily search. What the owner saved, or, while nothing is saved, the ones that cost nothing to
   * download: Hacker News and Stack Exchange, plus Reddit when its credentials are there. Reddit through OpenCLI
   * is not one of them: it opens tabs in the owner's Chrome, so it only runs unattended once the owner ticks it.
   */
  function scheduleSources(): SignalSource[] {
    let chosen: unknown = null;
    try { chosen = JSON.parse(signals.getSetting('schedule.sources') ?? 'null'); } catch { /* A damaged setting reads as not saved. */ }
    if (Array.isArray(chosen) && chosen.every(source => SEARCH_SOURCES.includes(source))) return SEARCH_SOURCES.filter(source => chosen.includes(source));
    const reddit = redditVia() === 'oauth';
    return SEARCH_SOURCES.filter(source => SCHEDULE_DEFAULT_SOURCES.includes(source) && (source !== 'reddit' || reddit));
  }

  // Formerly the daily run implicitly researched up to three cards. Keep its sources and cadence
  // intact, but require an explicit limit before the independently billed phase can run.
  function dailyResearch() {
    const saved = webDisabled ? '0' : signals.getSetting('schedule.research');
    const configured = saved != null && /^[0-3]$/.test(saved);
    const consecutive = Math.max(0, Math.min(PAUSE_AFTER_NO_CITATIONS, Number(signals.getSetting('auto_research.without_sources')) || 0));
    return { configured, limit: configured ? Number(saved) : 0, consecutive, paused: consecutive >= PAUSE_AFTER_NO_CITATIONS };
  }

  function weeklySchedule(): 'off' | 'weekly' {
    return signals.getSetting('weekly') === 'weekly' ? 'weekly' : 'off';
  }

  /** Niches of the weekly pass: the ones the owner ticked that still exist, in the order of the list. None until ticked. */
  function weeklyNiches(): string[] {
    let chosen: unknown = null;
    try { chosen = JSON.parse(signals.getSetting('weekly.niches') ?? 'null'); } catch { /* A damaged setting reads as none ticked. */ }
    const ids = Array.isArray(chosen) ? chosen.filter((id): id is string => typeof id === 'string') : [];
    return signals.listNiches().map(niche => niche.id).filter(id => ids.includes(id));
  }

  /** What the panel says of the weekly pass. `nextAt` is null while it has never run: then it starts as soon as it can. */
  function weeklyView() {
    const lastAt = Number(signals.getSetting('weekly.last_attempt')) || null;
    return { schedule: weeklySchedule(), niches: weeklyNiches(), sources: [...WEEKLY_SOURCES], lastAt, nextAt: lastAt ? lastAt + WEEK_MS : null };
  }

  function lastAutoResearch(): unknown {
    try { return JSON.parse(signals.getSetting('auto_research.last') ?? 'null'); } catch { return null; }
  }

  /** What bounds the daily schedule: a spend cap per run and a share of research it never eats into. */
  function scheduleLimits(research = ledger.summary().categories.research) {
    const reserveUsd = Math.round(research.limitUsd * SCHEDULE_RESERVE_PERCENT) / 100;
    const blockedReason = research.remainingUsd < reserveUsd
      ? `La búsqueda programada espera: a investigación le quedan ${usdText(research.remainingUsd)} USD y se reservan ${usdText(reserveUsd)} USD para investigar, generar ideas y ensayarlas.`
      : null;
    return { runCapUsd: SCHEDULE_RUN_CAP_USD, reserveUsd, blockedReason, hardCap: true };
  }

  function searchClock(trigger: 'daily' | 'weekly') {
    const daily = trigger === 'daily';
    const enabled = daily ? signalSchedule() === 'daily' : weeklySchedule() === 'weekly';
    const latest = operations.history({ kind: 'search', trigger, limit: 1 })[0];
    const success = operations.history({ kind: 'search', trigger, status: 'completed', limit: 1 })[0];
    const lastAttempt = Number(signals.getSetting(daily ? 'schedule.last_attempt' : 'weekly.last_attempt')) || 0;
    const weeklyRun = daily ? signals.getSetting('weekly.last_run') : null;
    // A weekly pass may have several continuations. None reset the daily clock.
    const lastSearch = daily ? storage.db.prepare(`SELECT finished_at AS finishedAt FROM signal_runs r WHERE kind='search'
      AND id != ? AND NOT EXISTS (SELECT 1 FROM assay_operations o WHERE o.run_id=r.id AND o.trigger='weekly')
      ORDER BY finished_at DESC, rowid DESC LIMIT 1`).get(weeklyRun ?? '') : undefined;
    const operationAnchor = (daily && latest?.status !== 'interrupted' ? latest?.finishedAt : latest?.startedAt) ?? latest?.startedAt ?? 0;
    const anchor = Math.max(Number(lastSearch?.finishedAt ?? 0), operationAnchor, lastAttempt);
    const coverage = searches.coverage(trigger);
    return { enabled, lastStatus: latest?.status ?? null, lastActivityAt: latest?.updatedAt ?? (lastAttempt || null),
      lastSuccessAt: success?.finishedAt ?? null,
      nextAt: enabled ? coverage?.resumeAt ?? (anchor > 0 ? anchor + (daily ? DAY_MS : WEEK_MS) : null) : null, coverage };
  }

  /** Across tabs, filters and offsets only the page and its chosen detail change. */
  function signalSummary(compact: boolean, panel: PanelFrame) {
    const cards = new Map(engine.project(world => world.opportunities.filter(isRealSignal)
      .map(card => [card.id, card.status !== 'dismissed'] as const)));
    const overview = signals.overview({ brief: compact });
    const sourceChecks: Partial<Record<SignalSource, { checkedAt: number; received: number; notes: number; lastSuccessAt?: number | null }>> = {};
    for (const run of overview.runs) {
      const checks = run.summary.sourceChecks;
      if (!checks || typeof checks !== 'object') continue;
      for (const source of SEARCH_SOURCES) {
        const check = (checks as typeof sourceChecks)[source];
        if (!check || !Number.isSafeInteger(check.checkedAt) || !Number.isSafeInteger(check.received)) continue;
        const latest = sourceChecks[source] ??= { ...check };
        if (check.received > 0 && !latest.lastSuccessAt) latest.lastSuccessAt = check.checkedAt;
      }
    }
    const redditCheck = panel.redditCheck;
    if (redditCheck) sourceChecks.reddit = redditCheck;
    // The panel expands the newest run of each kind. Keep only the comparison columns and analysis marker for older rows.
    const expandedKinds = new Set<SignalRunKind>();
    const runs = compact ? overview.runs.map(run => {
      if (!expandedKinds.has(run.kind)) {
        expandedKinds.add(run.kind);
        return run;
      }
      const { signals, opportunitiesCreated, costUsd, sources } = run.summary;
      return { ...run, summary: { signals, opportunitiesCreated, costUsd, ...(Array.isArray(sources) && !sources.length ? { sources: [] } : {}) } };
    }) : overview.runs;
    const activity = operations.history({ kind: 'search', limit: 10 }).map(operation => ({
      ...operation, cost: ledger.operationCost(operation.id),
    }));
    const metrics = compact ? signals.timedNicheReport(overview.nicheStats) : null;
    const channelSample = metrics ? engine.project(world => {
      const decisions = new Map(world.opportunities.filter(isRealSignal).map(card=>[card.id,card]));
      return signals.sourceSample(metrics.measuredAt).map(({cards: ids, ...row}) => {
        const sample = ids.flatMap(id=>decisions.get(id) ?? []);
        return { ...row, dossiers: sample.length, approved: sample.filter(isCurrentApproval).length,
          contradictions: sample.filter(card => conflictingTest(card)).length };
      });
    }) : undefined;
    return {
      cards, metrics,
      data: {
        ...overview, runs, activity, sourceChecks, classificationPlan: signals.classificationPlan(captureModel()),
        ...(metrics ? { nicheReport: metrics.report, channelSample } : {}),
        searchClock: { daily: searchClock('daily'), weekly: searchClock('weekly') },
        heldNiches: [...ledger.unresolvedCaptures(overview.niches)],
        clusterStages: signals.clusterStages(id => cards.get(id) ?? null),
        funnel: signals.funnelTotals(), nicheDefaults: signals.defaultNichesPlan(),
        schedule: signalSchedule(), weekly: weeklyView(), dailyResearch: dailyResearch(),
        mergeCandidates: signals.mergeCandidateCount(), lastAutoResearch: lastAutoResearch(),
      },
    };
  }

  type SignalQuery = Omit<ClusterQuery, 'cards'> | 'brief';
  function signalsView(query?: SignalQuery, detail?: string | null) {
    // An external SQLite writer may commit between ranking the page and reading its selected problem.
    // Retry once without holding a transaction across reads of the shared ledger.
    for (let attempt = 0; attempt < 2; attempt++) {
      const reason = paidWorkBlockReason('signals', () => panelFrame().budget);
      const panel = panelFrame();
      const result = readSignalsView(panel, reason, query, detail);
      if (panel === panelFrame()) return result;
    }
    throw new Error('Las señales cambiaron durante la consulta. Vuelve a cargar la página.');
  }

  function readSignalsView(panel: PanelFrame, reason: string | null, query?: SignalQuery, detail?: string | null) {
    const free = { available: true, reason: null };
    const paid = { available: reason === null, reason };
    const budget = panel.budget;
    const now = currentTime(), metrics = panel.signals?.metrics;
    if (metrics && (now < metrics.measuredAt || now >= metrics.validUntil)) panel.signals = undefined;
    const summary = query ? (panel.signals ??= signalSummary(true, panel)) : signalSummary(false, panel);
    let page: ReturnType<SignalStore['panelPage']> | undefined;
    if (query && query !== 'brief') {
      const key = JSON.stringify(query);
      if (panel.page?.key !== key) panel.page = { key, data: signals.panelPage({ ...query, cards: summary.cards }) };
      page = panel.page.data;
    }
    // Never use an arbitrary detail ID to pull in a problem outside this page.
    const lead = detail && page ? page.clusters.find(item => item.id === detail) ?? page.clusters[0] : null;
    return {
      ...summary.data, ...page,
      ...(detail && page ? { leadDetail: lead ? signals.clusterDetail(lead.id) : null } : {}),
      running: jobs.has(SIGNALS_JOB), runningKind: jobs.has(SIGNALS_JOB) ? signalsJobKind : null,
      jobProgress, reclassificationProgress,
      // Credentials and OpenCLI availability can change while Assay is open.
      sources: { app_store: free, hacker_news: free, web_scout: !webReady() && !reason ? {available:false,reason:'Revisa el proveedor de investigación y sus credenciales en Configuración.'} : paid, reddit: redditAvailability(), stack_exchange: free,
        github_issues: free, discourse: free, manual: free },
      discourseHosts: DISCOURSE_HOSTS,
      thresholds: { minIndependentSignals: MIN_INDEPENDENT_SIGNALS }, scheduleSources: scheduleSources(),
      scheduleLimits: scheduleLimits(budget.categories.research), manualOverlapCheck: true,
      captureBudget: { ...(localModel && { localModel:true }), research: budget.categories.research, remainingUsd: budget.remainingUsd, webQueriesPerNiche: SOURCE_LIMITS.maxWebQueries,
        appsPerNiche: SOURCE_LIMITS.maxApps, appBacklog: BACKLOG_RUNS * DEFAULT_MAX_ITEMS_PER_NICHE },
      claude: paid, maxAutoResearch: webDisabled ? 0 : MAX_AUTO_RESEARCH,
    };
  }

  /**
   * Creates the card of a cluster or adds its new quotes to the existing one. Never reopens a dismissed card.
   * A quote whose signal now belongs to another problem leaves the card: that only happens when the owner
   * separates problems that had been united. A quote whose signal no longer exists stays: the card keeps its own copy.
   */
  /**
   * Real-signal fichas already decided, for the comparison a new ficha goes through: the ones the owner dismissed
   * and the ones already researched, most recent decision first. Synthetic hypotheses never take part.
   */
  function decidedCards(): DecidedCard[] {
    const niches = new Map(signals.listNiches().map(niche => [niche.id, niche.name]));
    const verdicts: Record<string, string> = { explore: 'Explorar', resolved: 'Ya resuelto', insufficient_evidence: 'Evidencia insuficiente' };
    const object = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
    return engine.getState().opportunities.filter(item => isRealSignal(item) && (item.status === 'dismissed' || object(item.research)))
      .map(item => {
        const dismissed = item.status === 'dismissed';
        const research = object(item.research) ? item.research : {};
        const verdict = verdicts[String(research.recommendation)] ?? 'Investigada';
        const detail = dismissed ? String(item.dismissalReason ?? 'Sin motivo') : `${verdict}. ${typeof research.summary === 'string' ? research.summary : ''}`.trim();
        const at = dismissed ? Number(item.dismissedAt) || 0 : Number(research.researchedAt) || 0;
        return { at, card: { id: item.id, clusterId: typeof item.clusterId === 'string' ? item.clusterId : null, title: item.title, problem: item.problem,
          nicheName: niches.get(String(item.nicheId)) ?? '', decision: dismissed ? 'dismissed' as const : 'researched' as const, detail: detail.slice(0, 600) } };
      })
      .sort((a, b) => b.at - a.at).map(entry => entry.card);
  }

  /**
   * The screening's side of the card step (src/signals/coverage.ts): what a problem that already has a ficha still
   * needs. Read from the fichas as they are now, so whatever the owner did is never undone.
   */
  const screening: CardScreening = {
    model: external?.model || DEFAULT_COVERAGE_MODEL,
    due(opportunityId, origins, priority) {
      const card = engine.getState().opportunities.find(item => item.id === opportunityId);
      if (!card || !isRealSignal(card)) return null;
      const checked = coverageOf(card.coverage);
      const out = screenedOut(card);
      // Dismissed because the tools that exist solve it: checked again only when new origins arrive.
      if (out === 'coverage') return priority !== 'low' && origins > (checked?.origins ?? 0) ? 'recheck' : null;
      // Dismissed because its priority was low: it comes back as soon as it is not.
      if (out === 'priority') return priority !== 'low' ? 'rule' : null;
      // Closed by its report: new quotes reach it, and reopening it is the owner's decision.
      if (out === 'research') return null;
      // Low priority is not an opportunity, researched or not; only what the owner chose stays.
      if (priority === 'low') return ruleScreenable(card) && priorityCanDismiss(card.clusterId) ? 'rule' : null;
      if (!screenableSignalCard(card)) return null;
      return !checked || origins > checked.origins ? 'check' : null;
    },
  };

  /** The screening dismisses a ficha in its own name: the reason says why, and the owner can reopen it. */
  function screenOut(card: Opportunity, reason: string, rule: 'coverage' | 'priority' | 'research', simTime: number) {
    const realTime = currentTime();
    Object.assign(card, { status: 'dismissed', dismissalReason: reason.slice(0, 2000), dismissedAt: realTime, reviewHistory: [...historyOf(card.reviewHistory),
      { kind: 'dismiss', reason: reason.slice(0, 2000), actor: 'system', rule, realTime, simTime, previousStatus: card.status, evidenceIdsSnapshot: [], counterEvidenceIdsSnapshot: [] }] });
  }

  /**
   * And opens it again when what dismissed it no longer holds, in the state it was in: a researched ficha goes back
   * to its research. The quotes that arrived meanwhile are the reason.
   */
  function screenBack(card: Opportunity, reason: string, simTime: number) {
    const realTime = currentTime();
    const history = historyOf(card.reviewHistory);
    const last = history[history.length - 1] as Record<string, unknown> | undefined;
    const status = ['candidate', 'observing', 'researched'].includes(String(last?.previousStatus)) ? last!.previousStatus as Opportunity['status'] : 'candidate';
    Object.assign(card, { status, dismissalReason: null, reopenedAt: realTime, newSignalsSinceDismissal: 0, reviewHistory: [...history,
      { kind: 'screen_reopen', reason: reason.slice(0, 2000), actor: 'system', realTime, simTime, previousStatus: 'dismissed' }] });
  }

  /** Why a low-priority ficha is not an opportunity, by the class that made it low (researchPriority in signals/types.ts). */
  function lowPriorityReason(card: Opportunity, clusterId: string): string {
    const cluster = signals.getCluster(clusterId);
    const why = cluster?.natureReason ?? '';
    const solver = cluster ? cluster.solver : card.solver, nature = cluster ? cluster.nature : card.signalNature;
    const kind = solver === 'owner_only' ? 'Solo lo arregla su dueño: un producto independiente no puede quitarlo.'
      : nature === 'covered' ? 'Ya hay herramientas para esto: no falta un producto, falta encontrarlo, elegirlo o saber usarlo.'
        : 'Es el fallo o el precio de una app que se puede cambiar por otra.';
    return `${kind}${why ? ` ${why}` : ''}`;
  }

  /** Coverage based solely on a model classification can reduce priority without deciding the ficha. */
  function priorityCanDismiss(clusterId: unknown): boolean {
    const cluster = typeof clusterId === 'string' ? signals.getCluster(clusterId) : null;
    return cluster?.nature !== 'covered' || cluster.natureSource === 'owner' || cluster.solver === 'owner_only';
  }

  /** The source fragment and criterion are saved on the report for the owner to check. */
  function researchDismissal(card: Opportunity): string {
    const evidence = (card.research as { decisiveEvidence: { alternative: string; criterion: string } }).decisiveEvidence;
    return `La investigación cita a ${evidence.alternative} como solución. ${evidence.criterion}`;
  }

  /**
   * Applies the screening to a ficha the card step just wrote. With `checked`, the verdict on the tools that exist:
   * stored, and the ficha dismissed when it says they solve it, or reopened when the screening had dismissed it and
   * the new complaints show a gap. Without it, the rule of priority: an untouched ficha whose priority is low is
   * dismissed, and one the rule dismissed comes back when its priority rises. Last, the rule of research: an open
   * ficha whose report closes it is dismissed, also one that just came back to its report.
   */
  function screen(card: Opportunity, clusterId: string, checked: Coverage | null, simTime: number, priority = card.researchPriority) {
    const out = screenedOut(card);
    const low = priority === 'low';
    if (checked && out === 'coverage') {
      card.coverage = checked;
      if (!low && !coverageSuggestsCovered(checked)) screenBack(card, `Las citas nuevas cambian la revisión de cobertura. ${checked.gap || checked.reason}`, simTime);
      return;
    }
    if (checked && !low && screenableSignalCard(card)) {
      card.coverage = checked;
    }
    if (out === 'priority' && !low) screenBack(card, 'Ya no es de prioridad baja.', simTime);
    else if (low && ruleScreenable(card) && priorityCanDismiss(clusterId)) screenOut(card, lowPriorityReason(card, clusterId), 'priority', simTime);
    if (researchClosure(card) && ruleScreenable(card)) screenOut(card, researchDismissal(card), 'research', simTime);
  }

  /**
   * At start, the rules of priority and of research over every real-signal ficha, from the classification its
   * problem has now and the report it has. Free: no model is called. A change of a rule reaches the fichas without
   * waiting for a run, also in inactive niches.
   */
  async function sweepRules(): Promise<{ dismissed: number; byResearch: number; reopened: number }> {
    const tally = { dismissed: 0, byResearch: 0, reopened: 0 };
    await engine.mutate(world => {
      for (const card of world.opportunities) {
        if (!isRealSignal(card) || typeof card.clusterId !== 'string') continue;
        // The problem's classification decides; the copy on the ficha is brought up to date by the next run, as always.
        const cluster = signals.getCluster(card.clusterId);
        if (!cluster) continue;
        const before = card.status;
        screen(card, card.clusterId, null, world.simTime, cluster.researchPriority);
        if (before !== 'dismissed' && card.status === 'dismissed') { if (screenedOut(card) === 'research') tally.byResearch++; else tally.dismissed++; }
        else if (before === 'dismissed' && card.status !== 'dismissed') tally.reopened++;
      }
    });
    return tally;
  }

  /**
   * `coverage` comes from the card step with the verdict on the tools that exist; `owner` marks a ficha the owner
   * promoted by hand, which the screening never touches.
   */
  function upsertSignalOpportunity(draft: SignalOpportunityDraft, clusterId: string, similar?: SimilarVerdict, coverage?: Coverage,
    options: { owner?: boolean } = {}): Promise<string> {
    if (closed) return Promise.reject(new Error('El servidor se está cerrando.'));
    if (typeof draft?.id !== 'string' || !/^[a-zA-Z0-9_-]{1,120}$/.test(draft.id) || !Array.isArray(draft.signalEvidence) || !Array.isArray(draft.signalIds)) {
      return Promise.reject(new Error('La ficha de señal real no es válida.'));
    }
    // The draft is rebuilt from the cluster on every call; anything but a known nature means "not classified".
    const signalNature: ProblemNature | null = PROBLEM_NATURES.includes(draft.signalNature as ProblemNature) ? draft.signalNature : null;
    const captive = signalNature !== null && draft.captive === true;
    // Who can solve it travels with the classification; anything but a known value means "nobody has decided".
    const solver: ProblemSolver | null = PROBLEM_SOLVERS.includes(draft.solver as ProblemSolver) ? draft.solver : null;
    const nature = { signalNature, captive, solver, researchPriority: researchPriority(signalNature, captive, solver) };
    const checked = coverageOf(coverage);
    return engine.mutate(world => {
      const existing = world.opportunities.find(item => isRealSignal(item) && (item.clusterId === clusterId || item.id === draft.id));
      if (!existing) {
        if (world.opportunities.some(item => item.id === draft.id)) throw new Error('Ya existe otra ficha con ese identificador.');
        const created: Opportunity = {
          id: draft.id, title: draft.title, problem: draft.problem, status: 'candidate',
          agentIds: [], evidenceIds: [], counterEvidenceIds: [], createdAt: world.simTime, updatedAt: world.simTime,
          confidenceLabel: 'Señal real', synthetic: false, limitations: [...draft.limitations], semanticKey: draft.semanticKey,
          provenance: { initial: false, intervention: false, execution: false, realSignal: true },
          signalEvidence: draft.signalEvidence.slice(0, MAX_CARD_EVIDENCE), signalIds: draft.signalIds.slice(0, MAX_CARD_SIGNAL_IDS),
          clusterId, nicheId: draft.nicheId, promotedAt: currentTime(), signalsUpdatedAt: currentTime(), ...nature, ...(options.owner ? { promotedBy: 'owner' } : {}),
        };
        // A likely duplicate points to the earlier decision; the owner can compare the new quotes before deciding.
        const twin = similar && world.opportunities.find(item => item.id === similar.cardId && isRealSignal(item));
        if (twin && similar) {
          created.similarTo = { id: twin.id, title: twin.title, decision: similar.decision, reason: similar.reason.slice(0, 300) };
          created.manualResearchOnly = true;
        } else screen(created, clusterId, checked, world.simTime);
        world.opportunities.push(created);
        return created.id;
      }
      // The classification reaches the card even when no quote is new: cards stored before the filter, a late verdict, an owner correction.
      Object.assign(existing, nature);
      const knownIds = new Set([...(existing.signalIds ?? []), ...(existing.signalEvidence ?? []).map(item => item.id)]);
      const fresh = [...new Set([...draft.signalIds, ...draft.signalEvidence.map(item => item.id)])].filter(id => !knownIds.has(id));
      const gone = new Set([...knownIds].filter(id => { const stored = signals.getSignal(id); return stored !== null && stored.clusterId !== clusterId; }));
      const currentEvidence = new Map((existing.signalEvidence ?? []).map(item => [item.id, item]));
      const reconciled = draft.signalEvidence.some(item => {
        const previous = currentEvidence.get(item.id);
        return previous && (previous.originKey !== item.originKey || previous.url !== item.url);
      });
      if (fresh.length || gone.size || reconciled) {
        // The draft carries the strongest and most recent quotes of the whole cluster; older ones only fill what is left.
        const drafted = new Set(draft.signalEvidence.map(item => item.id));
        existing.signalEvidence = [...draft.signalEvidence, ...(existing.signalEvidence ?? []).filter(item => !drafted.has(item.id) && !gone.has(item.id))].slice(0, MAX_CARD_EVIDENCE);
        existing.signalIds = [...new Set([...draft.signalIds, ...(existing.signalIds ?? []).filter(id => !gone.has(id))])].slice(0, MAX_CARD_SIGNAL_IDS);
        existing.limitations = [...draft.limitations];
        existing.clusterId = clusterId;
        existing.updatedAt = world.simTime;
        existing.signalsUpdatedAt = currentTime();
        if (existing.status === 'dismissed') existing.newSignalsSinceDismissal = (Number(existing.newSignalsSinceDismissal) || 0) + fresh.length;
        if (existing.interviewReview && (!focusOf(existing) || !currentFocus(existing))) {
          existing.interviewReview = { ...existing.interviewReview, stale: true };
        }
      }
      // After the evidence: quotes that arrive with the dismissal are not news since it, and a reopening clears them.
      screen(existing, clusterId, checked, world.simTime);
      return existing.id;
    });
  }

  function signalRunRequest(body: any): SignalRunRequest {
    const request: SignalRunRequest = { autoResearch: 0 };
    const niches = signals.listNiches();
    if (body.nicheIds !== undefined && body.nicheIds !== null) {
      if (!Array.isArray(body.nicheIds) || body.nicheIds.length < 1 || body.nicheIds.length > 40
        || body.nicheIds.some((id: unknown) => typeof id !== 'string' || !NICHE_ID.test(id))) throw new Error('Elige entre 1 y 40 nichos válidos.');
      const ids = [...new Set(body.nicheIds as string[])];
      const missing = ids.find(id => !niches.some(niche => niche.id === id));
      if (missing) throw new Error(`El nicho «${missing}» no existe.`);
      if (!ids.some(id => niches.find(niche => niche.id === id)!.enabled)) throw new Error('Ninguno de los nichos elegidos está activo.');
      request.nicheIds = ids;
    } else if (!niches.some(niche => niche.enabled)) throw new Error('No hay nichos activos. Activa o crea un nicho antes de buscar señales.');
    if (body.nicheRevisions !== undefined) {
      const current = new Map(niches.filter(niche => niche.enabled).map(niche => [niche.id, niche.updatedAt]));
      if (!request.nicheIds || !Array.isArray(body.nicheRevisions) || body.nicheRevisions.length !== request.nicheIds.length
        || request.nicheIds.some((id, index) => !current.has(id) || current.get(id) !== body.nicheRevisions[index])) {
        throw new Error('La selección de nichos o sus consultas han cambiado. Revisa la búsqueda antes de confirmar.');
      }
    }
    if (body.sources !== undefined && body.sources !== null) {
      if (!Array.isArray(body.sources) || body.sources.length > SIGNAL_SOURCES.length
        || body.sources.some((source: unknown) => !SIGNAL_SOURCES.includes(source as SignalSource))) throw new Error('Fuente desconocida. Usa app_store, hacker_news, web_scout, reddit, stack_exchange, github_issues, discourse o manual.');
      request.sources = [...new Set(body.sources as SignalSource[])];
    }
    if (body.autoResearch !== undefined && body.autoResearch !== null) {
      if (!Number.isInteger(body.autoResearch) || body.autoResearch < 0 || body.autoResearch > MAX_AUTO_RESEARCH) throw new Error(`La investigación automática admite de 0 a ${MAX_AUTO_RESEARCH} fichas por ejecución.`);
      request.autoResearch = body.autoResearch;
    }
    const policy = dailyResearch();
    const holds = ledger.unresolvedCaptures(niches);
    if (holds.size) {
      const selected = niches.filter(n => n.enabled && (!request.nicheIds || request.nicheIds.includes(n.id)));
      if (selected.some(n => holds.has(n.id))) throw new Error('Elige un nicho sin consumo pendiente o revisa Consumo.');
    }
    if (body.repeatDaily !== undefined && body.repeatDaily !== true) throw new Error('Para repetir la diaria indica repeatDaily: true.');
    if (body.repeatDaily) {
      const current = scheduleSources(), active = niches.filter(niche => niche.enabled && !holds.has(niche.id));
      if (body.captureCapUsd !== undefined || body.maxItemsPerNiche !== undefined
        || request.nicheIds && (request.nicheIds.length !== active.length || active.some(niche => !request.nicheIds!.includes(niche.id)))
        || request.sources && (request.sources.length !== current.length || current.some(source => !request.sources!.includes(source)))
        || body.autoResearch !== undefined && request.autoResearch !== (policy.paused ? 0 : policy.limit)) {
        throw new Error('La configuración de la diaria ha cambiado. Revisa las fuentes, los nichos y la investigación antes de repetir.');
      }
      request.sources = current;
      request.autoResearch = policy.paused ? 0 : policy.limit;
      request.repeatDaily = true;
      const blocked = scheduleLimits().blockedReason;
      if (blocked) throw new Error(blocked);
    }
    if (webDisabled && (request.autoResearch || request.sources?.includes('web_scout')))
      throw new Error('Revisa el proveedor de investigación y sus credenciales en Configuración.');
    if (policy.paused && request.autoResearch > 0) throw new Error('La investigación automática está en pausa. Reactívala en Señales o elige «No investigar».');
    if (body.captureCapUsd !== undefined) {
      const cap = body.captureCapUsd;
      if (!Number.isFinite(cap) || cap < 0.01 || cap > ledger.summary().categories.research.limitUsd || Math.round(cap * 100) / 100 !== cap) {
        throw new Error('Elige un tope de captación positivo con hasta dos decimales dentro del presupuesto de investigación.');
      }
      request.captureCapUsd = cap;
    }
    // How many waiting items each niche analyses in this run; 40 when not said. For emptying a queue in fewer runs.
    if (body.maxItemsPerNiche !== undefined && body.maxItemsPerNiche !== null) {
      if (!Number.isInteger(body.maxItemsPerNiche) || body.maxItemsPerNiche < 1 || body.maxItemsPerNiche > MAX_ITEMS_PER_NICHE) {
        throw new Error(`El máximo de ítems por nicho va de 1 a ${MAX_ITEMS_PER_NICHE}.`);
      }
      request.maxItemsPerNiche = body.maxItemsPerNiche;
    }
    return request;
  }

  /**
   * Investigates, one after another, up to `limit` real-signal candidates: the ones a run started by the owner has
   * just created, when the owner asks for it, or every untouched one for the daily search. With `reserve`, it stops
   * before a research that would eat into the reserve the schedule keeps for the owner's own work.
   * High priority first, then medium. Within each, prefer recent corroboration, then evidence of demand
   * and independent origins. Never include a low-priority problem.
   */
  async function autoResearchSignals(groupId: string, runId: string, createdIds: string[], limit: number, reserve: boolean,
    kind: 'search' | 'analysis') {
    const outcome = { runId, at: currentTime(), requested: limit, started: [] as string[], stoppedBy: null as string | null,
      results: [] as { id: string; status: string; knownUsd: number; reservedUsd: number; results?: number; admitted?: number }[], costUsd: 0 };
    const opportunities = engine.getState().opportunities;
    const created = [...new Set(createdIds)].map(id => opportunities.find(candidate => candidate.id === id)).filter((item): item is Opportunity => Boolean(item));
    // The cluster knows every origin and what each signal is; the card only keeps its 30 strongest quotes.
    const candidateClusters = new Map(created.map(item => [item.id, typeof item.clusterId === 'string' ? signals.getCluster(item.clusterId) : null]));
    const clusterOf = (item: Opportunity) => candidateClusters.get(item.id);
    // A previous promotion can outlive a deactivated niche, a separation or a
    // corrected origin. Only the current evidence authorizes unattended work.
    const active = new Set(signals.listNiches().filter(niche => niche.enabled).map(niche => niche.id));
    const eligible = created.filter(item => {
      const cluster = clusterOf(item);
      return cluster && active.has(cluster.nicheId) && cluster.independentOrigins >= MIN_INDEPENDENT_SIGNALS && cluster.researchPriority !== 'low';
    });
    const candidates = rankAutoResearchSignals(eligible, item => clusterOf(item)?.independentOrigins ?? 0,
      item => clusterOf(item)?.demandCount ?? 0, currentTime(), item => {
        const cluster = clusterOf(item);
        return cluster && cluster.signalCount > (item.signalEvidence?.length ?? 0) ? signals.clusterRecency(cluster.id).windows : undefined;
      })
      .slice(0, limit).map(item => item.id);
    const reportProgress = () => {
      const completed = outcome.results.length;
      publishSignalsProgress({ kind, phase: 'research', unit: 'opportunities', total: candidates.length,
        completed, pending: candidates.length - completed });
    };
    if (candidates.length) reportProgress();
    for (const id of candidates) {
      if (closed) break;
      const policy = dailyResearch();
      if (policy.paused || reserve && outcome.started.length >= policy.limit) {
        outcome.stoppedBy = 'La configuración de la investigación automática ha cambiado.';
        break;
      }
      const held = reserve ? scheduleLimits().blockedReason : null;
      if (held) { outcome.stoppedBy = held.slice(0, 300); break; }
      try {
        const jobId = await startOpportunityJob(id, 'research', true, { groupId, ...(reserve ? { researchFloorPercent: SCHEDULE_RESERVE_PERCENT } : {}) });
        outcome.started.push(id);
        await jobs.get(id);
        const job = operations.get(jobId);
        const { knownUsd, reservedUsd } = ledger.operationCost(jobId);
        const card = engine.getState().opportunities.find(item => item.id === id);
        const report = card?.researchRevision === jobId ? card.research : undefined;
        const diagnostics = report?.citationDiagnostics as { results: number; admitted: number } | undefined;
        const results = diagnostics?.results ?? (Array.isArray(report?.searchResults) ? report.searchResults.length : 0);
        const admitted = diagnostics?.admitted ?? (Array.isArray(report?.sources) ? report.sources.length : 0);
        outcome.results.push({ id, status: job?.status ?? 'interrupted', knownUsd, reservedUsd, ...(report ? { results, admitted } : {}) });
        reportProgress();
        if (report) {
          const streak = results > 0 && admitted === 0 ? policy.consecutive + 1 : 0;
          signals.setSetting('auto_research.without_sources', String(streak));
          if (streak >= PAUSE_AFTER_NO_CITATIONS) {
            outcome.stoppedBy = 'Investigación automática en pausa tras dos informes con resultados web y ninguna cita admitida. La captación sigue disponible.';
            break;
          }
        }
        if (job?.status !== 'completed' || reservedUsd > 0) {
          outcome.stoppedBy = job?.detail ?? (reservedUsd > 0
            ? 'Ha quedado un cargo pendiente de conciliación.' : 'La investigación no pudo terminar. Revisa el informe antes de continuar.');
          break;
        }
      } catch (error) {
        // A missing key or an exhausted budget applies to the remaining candidates as well.
        outcome.stoppedBy = failure(error, 'No se pudo iniciar la investigación.').slice(0, 300);
        break;
      }
    }
    outcome.costUsd = ledger.operationCost(groupId).byPhase.auto_research?.knownUsd ?? 0;
    signals.setSetting('auto_research.last', JSON.stringify(outcome));
    return outcome.stoppedBy;
  }

  /** For messages: what the single signals job is busy with. */
  const signalsJobName = () => SIGNALS_JOB_NAMES[signalsJobKind ?? 'search'];

  /** Takes the single signals job for `work` and frees it when the work ends, whatever happens. Searches, reclassifications and merges never overlap. */
  function launchSignalsJob(kind: SignalRunKind, work: (id: string) => Promise<NonNullable<Parameters<OperationStore['finish']>[1]>>,
    fallback: string, trigger: 'daily' | 'weekly' | 'manual' = 'manual', sources?: SignalSource[], captureCapUsd?: number, pass?: Pass) {
    if (jobs.has(SIGNALS_JOB)) throw new Error(SIGNALS_JOB_BUSY[signalsJobKind ?? 'search']);
    const operationId = operations.begin({ kind, trigger, sources, groupId: pass?.group });
    let finish!: () => void;
    jobs.set(SIGNALS_JOB, new Promise<void>(accept => { finish = accept; }));
    signalsJobKind = kind;
    const startedAt = Math.trunc(currentTime());
    const budget = trigger === 'manual' ? { capUsd: captureCapUsd } : { capUsd: SCHEDULE_RUN_CAP_USD, researchFloorPercent: SCHEDULE_RESERVE_PERCENT };
    void ledger.withOperation({ operationId, groupId: pass?.group, phase: 'capture', ...budget }, async () => {
      try { operations.finish(operationId, await work(operationId)); } catch (error) {
        const message = failure(error, fallback).slice(0, 300);
        console.error('[señales]', message);
        // Each run records itself; this covers a failure outside it, so the attempt stays visible.
        try {
          if (pass?.state === 'running') searches.stop(pass, 'stopped', false);
          operations.finish(operationId, { status: 'failed', detail: message });
          signals.recordRun({ kind, startedAt, finishedAt: Math.max(startedAt, Math.trunc(currentTime())), status: 'failed', summary: { kind, status: 'failed', errors: [message], notes: [], costUsd: ledger.operationCost(operationId).knownUsd } });
        }
        catch { /* The store itself is failing; the console line above is all that is left. */ }
      } finally {
        jobs.delete(SIGNALS_JOB);
        signalsJobKind = null;
        jobProgress = null;
        reclassificationProgress = null;
        finish();
      }
    });
    return operationId;
  }

  function signalOperationResult(summary: { status: string; runId: string; errors: string[]; stopReason: string | null }, after?: string | null) {
    const detail = summary.stopReason || summary.errors[0] || after || undefined;
    return { status: summary.status === 'failed' ? 'failed' as const : detail ? 'partial' as const : 'completed' as const,
      runId: summary.runId, detail };
  }

  /** `scheduled` names the schedule that started the search; one started by the owner passes nothing. */
  async function startSignalsJob(request: SignalRunRequest, scheduled: false | Schedule = false, pass?: Pass) {
    requirePaidWork('signals');
    const model = captureModel();
    // Each paid call checks key, cycle, budget and pilot again; a refusal stops the run and keeps what is stored.
    // Repeating the daily search explicitly keeps both the capture cap and the research floor.
    const cap = scheduled ? SCHEDULE_RUN_CAP_USD : request.captureCapUsd;
    const previous = pass?.state === 'waiting' ? ledger.operationCost(pass.group).byPhase.capture : undefined;
    let spentUsd = (previous?.knownUsd ?? 0) + (previous?.reservedUsd ?? 0);
    let currentNiche: string | null = null;
    const complete = (input: any) => currentNiche
      ? ledger.withCaptureNiche(currentNiche, () => client.complete(input)) : client.complete(input);
    let blockedByAdmission: string | null = null;
    let uncertain = false;
    let activeOperation: string;
    const guardedClient = { complete: async (input: any) => {
      if (pass && pass.state !== 'running') throw new Error('La captación se ha detenido.');
      requirePaidWork('signals');
      operations.progress(activeOperation, String(input.purpose || 'Análisis de señales'));
      if (cap === undefined) return complete(input);
      if (spentUsd >= cap) throw new Error(`la búsqueda${scheduled ? ' programada' : ''} alcanzó su tope de ${usdText(cap)} USD por ejecución`);
      const limits = scheduled ? scheduleLimits() : null;
      if (limits?.blockedReason) throw new Error(`la búsqueda programada llegó a la reserva de ${usdText(limits.reserveUsd)} USD de investigación`);
      try {
        const result = await complete(input);
        spentUsd += paidCost(result?.costUsd);
        return result;
      } catch (error) {
        if (error instanceof BudgetAdmissionError) blockedByAdmission = error.message;
        if (error instanceof ClaudeError && error.code === 'uncertain_charge') uncertain = true;
        if (error instanceof ClaudeError) spentUsd += paidCost(error.costUsd);
        throw error;
      }
    } };
    const guardedFetch = (async (input: any, init?: any) => {
      if (closed) throw new Error('El servidor se está cerrando.');
      const send = () => fetchImpl(input, init);
      if ((init?.method ?? input?.method ?? 'GET') !== 'GET') return send();
      return readSource(send, init?.signal ? AbortSignal.any([shutdown.signal, init.signal]) : shutdown.signal);
    }) as typeof fetch;
    return launchSignalsJob('search', async operationId => {
      activeOperation = operationId;
      if (pass) searches.begin(pass);
      else searches.exclude(request.nicheIds);
      const summary = await runSignalPipeline(
        { store: signals, client: guardedClient, fetchImpl: guardedFetch, now: currentTime, upsertOpportunity: upsertSignalOpportunity, decidedCards, screening, scoutModel: model, extractModel: model,
          onProgress: publishSignalsProgress,
          onNiche(id, step) {
            currentNiche = id;
            if (pass && step !== 'sync') searches.checkpoint(pass, id, step);
          },
          onStop(error) {
            if (!pass) return;
            const retry = canContinue(error);
            const billing = error instanceof ClaudeError && error.code === 'uncertain_charge';
            searches.stop(pass, billing ? 'billing' : closed ? 'restart' : retry ? 'connection' : 'stopped', retry || closed);
          },
          redditCredentials: () => redditUnavailableReason(redditCredentials()) === null ? redditCredentials() : null, stackExchangeGate,
          redditCli: () => !closed && openCliInstalled(openCliProgram)
            ? { path: openCliProgram, exec: options.openCli?.exec, sleep: options.openCli?.sleep, signal: shutdown.signal } : null },
        { ...(request.nicheIds ? { nicheIds: request.nicheIds } : {}), ...(request.sources ? { sources: request.sources } : {}),
          ...(request.maxItemsPerNiche ? { maxItemsPerNiche: request.maxItemsPerNiche } : {}), rotateStackExchange: scheduled === 'daily',
          ...(scheduled ? { rotation: scheduled } : {}) });
      operations.linkPipelineRun(operationId, summary.runId, summary.sources);
      if (pass?.state === 'running') {
        // A late failure during merging or screening may only be a pipeline note.
        if (uncertain) searches.stop(pass, 'billing', false);
        else searches.finish(pass);
      }
      // The daily search does not count the weekly pass as its last search: that one only scouted the web for a few niches.
      if (scheduled === 'weekly') signals.setSetting('weekly.last_run', summary.runId);
      // The daily search takes every ficha that passed the screening and was never researched, not only its own.
      const untouched = () => engine.getState().opportunities.filter(canAutoInvestigateSignal).map(item => item.id);
      const after = request.autoResearch > 0 && !closed && (!pass || pass.state === 'complete')
        ? await autoResearchSignals(operationId, summary.runId, scheduled === 'daily' ? untouched() : summary.createdOpportunityIds,
          request.autoResearch, scheduled !== false, summary.sources.length === 0 ? 'analysis' : 'search')
        : null;
      const partial = uncertain ? 'Hay consumo sin confirmar. Revisa Consumo.'
        : pass?.state === 'partial' ? 'Quedaron nichos sin completar.' : null;
      return signalOperationResult(summary, blockedByAdmission ?? after ?? partial);
    }, 'La búsqueda de señales falló.', scheduled || 'manual', request.sources, request.captureCapUsd, pass);
  }

  /** An empty request is always the cheapest scope. Never infer consent to
   * review everything from a missing filter, a partial page or a retry. */
  function reclassifyRequest(body: any): ReclassifyOptions {
    if (jobs.has(SIGNALS_JOB)) throw new Error(SIGNALS_JOB_BUSY[signalsJobKind ?? 'search']);
    const scope = classificationScope(body);
    const includeInactive = scope === 'all' && body.includeInactive === true;
    const niches = signals.listNiches();
    let ids = niches.filter(niche => niche.enabled || includeInactive).map(niche => niche.id);
    const chosen = body.nicheIds !== undefined && body.nicheIds !== null;
    if (chosen) {
      if (!Array.isArray(body.nicheIds) || body.nicheIds.length < 1 || body.nicheIds.length > 40
        || body.nicheIds.some((id: unknown) => typeof id !== 'string' || !NICHE_ID.test(id))) throw new Error('Elige entre 1 y 40 nichos válidos.');
      ids = [...new Set(body.nicheIds as string[])];
      const missing = ids.find(id => !niches.some(niche => niche.id === id));
      if (missing) throw new Error(`El nicho «${missing}» no existe.`);
    }
    if (chosen && !includeInactive && ids.some(id => !signals.getNiche(id)?.enabled)) {
      throw new Error('Elige nichos activos o incluye los inactivos en la revisión completa.');
    }
    const plan = signals.classificationPlan(captureModel());
    if ((scope === 'all' || body.planToken !== undefined) && body.planToken !== plan.token) {
      throw new Error('El plan de clasificación ha cambiado. Revisa las cantidades y confirma de nuevo.');
    }
    const due = chosen ? ids.some(id => signals.classificationCandidates(id, scope, 1).length)
      : plan[scope] + (includeInactive ? plan.inactive : 0) > 0;
    if (!due) {
      throw new Error(scope === 'pending' ? 'No queda ningún problema pendiente de revisar.'
        : scope === 'stale' ? 'No hay clasificaciones desactualizadas.' : 'No hay problemas que reclasificar.');
    }
    return { scope, includeInactive, ...(scope === 'all' ? { confirmAll: true } : {}), ...(chosen ? { nicheIds: ids } : {}) };
  }

  async function startReclassifyJob(request: ReclassifyOptions) {
    requirePaidWork('reclassify');
    // Each batch checks key, cycle, budget and pilot again; a refusal stops the run and keeps what was already reclassified.
    const guardedClient = { complete: async (input: any) => {
      requirePaidWork('reclassify');
      return client.complete(input);
    } };
    launchSignalsJob('reclassify', async () => {
      const summary = await runSignalReclassification(
        { store: signals, client: guardedClient, now: currentTime, upsertOpportunity: upsertSignalOpportunity, decidedCards, screening,
          extractModel: captureModel(), onProgress: progress => { reclassificationProgress = progress; } }, request);
      return signalOperationResult(summary);
    }, 'La reclasificación falló.');
  }

  /**
   * `nicheIds` as a reclassification takes them: an inactive niche counts. Refused before any job starts when no
   * chosen niche has two problems a third party could solve: there would be nothing to compare.
   */
  function mergeRequest(body: any): { nicheIds?: string[] } {
    const niches = signals.listNiches();
    let ids = niches.map(niche => niche.id);
    const chosen = body.nicheIds !== undefined && body.nicheIds !== null;
    if (chosen) {
      if (!Array.isArray(body.nicheIds) || body.nicheIds.length < 1 || body.nicheIds.length > 40
        || body.nicheIds.some((id: unknown) => typeof id !== 'string' || !NICHE_ID.test(id))) throw new Error('Elige entre 1 y 40 nichos válidos.');
      ids = [...new Set(body.nicheIds as string[])];
      const missing = ids.find(id => !niches.some(niche => niche.id === id));
      if (missing) throw new Error(`El nicho «${missing}» no existe.`);
    }
    const eligible = signals.mergeCandidateCounts();
    if (!ids.some(id => eligible.has(id))) {
      throw new Error('No hay problemas que unir: hace falta un nicho con al menos dos problemas abordables.');
    }
    return chosen ? { nicheIds: ids } : {};
  }

  /** Unites related problems, in the background. Same gate and same single job as a search; the daily schedule only does it at the end of its own search. */
  async function startMergeJob(request: { nicheIds?: string[] }) {
    requirePaidWork('merge');
    // Each call checks key, cycle, budget and pilot again; a refusal stops the run and keeps the unions already made.
    const guardedClient = { complete: async (input: any) => {
      requirePaidWork('merge');
      return client.complete(input);
    } };
    launchSignalsJob('merge', async () => {
      const summary = await runSignalMerge(
        { store: signals, client: guardedClient, now: currentTime, upsertOpportunity: upsertSignalOpportunity, decidedCards, screening,
          extractModel: captureModel(), onProgress: publishSignalsProgress }, request);
      return signalOperationResult(summary);
    }, 'La unión de problemas falló.');
  }

  /** Separating a merge may remove a candidate only if neither the owner nor the pipeline worked on it. */
  function signalCardState(opportunityId: string): 'missing' | 'untouched' | 'worked' {
    const card = engine.getState().opportunities.find(item => item.id === opportunityId);
    if (!card) return 'missing';
    const worked = card.status !== 'candidate' || card.research || card.idea || card.lab || card.neighborhood || card.prototype
      || card.contrastTests?.length || card.hypotheses?.length || card.findings?.length || card.interviewNotes?.length || card.relatedIds?.length
      || historyOf(card.reviewHistory).length > 0 || jobs.has(card.id);
    return worked ? 'worked' : 'untouched';
  }

  /**
   * Both schedules, checked every minute. The daily search goes first; the weekly pass waits until no job is running,
   * so it never overlaps a search. Each one keeps its own clock.
   */
  async function runScheduledSignals(): Promise<boolean> {
    if (closed || jobs.size > 0) return false;
    return await runSchedule('daily') || await runSchedule('weekly');
  }

  async function runSchedule(schedule: Schedule): Promise<boolean> {
    const daily = schedule === 'daily';
    const { enabled, nextAt, coverage } = searchClock(schedule);
    if (!enabled) return false;
    const now = Math.trunc(currentTime());
    const continuing = coverage?.state === 'waiting';
    if (nextAt !== null && now < nextAt) return false;
    if (paidWorkBlockReason('signals') || scheduleLimits().blockedReason) return false;

    const sources = daily ? scheduleSources() : [...WEEKLY_SOURCES];
    const policy = dailyResearch();
    const research = daily && !policy.paused ? policy.limit : 0;
    const selected = daily ? null : new Set(weeklyNiches());
    const active = signals.listNiches().filter(niche => niche.enabled && (!selected || selected.has(niche.id)));
    const holds = ledger.unresolvedCaptures(active);
    const ids = active.map(niche => niche.id).filter(id => !holds.has(id));
    const pass = continuing ? searches.read(schedule)! : newPass(schedule, sources, research, ids, active.length);
    if (continuing) {
      // Never enlarge the original scope or silently apply new sources.
      pass.pending = pass.pending.filter(id => ids.includes(id));
      if (!pass.pending.length || JSON.stringify(sources) !== JSON.stringify(pass.sources)) {
        searches.stop(pass, 'changed', false);
        return false;
      }
    }
    if (!pass.pending.length) return false;
    await startSignalsJob({ autoResearch: Math.min(pass.research, research), sources, nicheIds: pass.pending }, schedule, pass);
    signals.setSetting(daily ? 'schedule.last_attempt' : 'weekly.last_attempt', String(now));
    return true;
  }

  async function signalsRoute(pathname: string, body: any, brief = false): Promise<{ status: number; body: unknown } | null> {
    const panel = () => signalsView(brief ? 'brief' : undefined);
    const syncCard = async (id: string) => {
      const cluster = signals.getCluster(id);
      if (!cluster?.opportunityId || !engine.project(world => world.opportunities.some(item => item.id === cluster.opportunityId))) return;
      const niche = signals.getNiche(cluster.nicheId);
      if (!niche) return;
      const quotes = signals.listSignals({ clusterId: id, limit: 2000 });
      await upsertSignalOpportunity(buildSignalOpportunity(cluster, quotes, niche, Math.trunc(currentTime())), id);
      signals.markCardSynced(id);
    };
    if (closed) throw new Error('El servidor se está cerrando.');
    if (pathname === '/api/signals/niches') {
      const input: Record<string, unknown> = {};
      for (const key of NICHE_FIELDS) if (body[key] !== undefined && body[key] !== null) input[key] = body[key];
      const niche = signals.saveNiche(input as NicheInput);
      return { status: 200, body: { ...panel(), niche } };
    }
    if (pathname === '/api/signals/niches/defaults') {
      // Free and explicit: the owner asks to adopt the current default niches. Nothing is deleted.
      if (jobs.has(SIGNALS_JOB)) throw new Error(`Espera a que termine ${signalsJobName()} antes de cambiar los nichos de ejemplo.`);
      if (body.retire !== undefined && body.retire !== null && typeof body.retire !== 'boolean') throw new Error('«retire» debe ser verdadero o falso.');
      const defaults = signals.applyDefaultNiches({ retire: body.retire === true });
      const changed = defaults.added.length + defaults.updated.length + defaults.retired.length;
      return { status: 200, body: { ...panel(), defaults,
        message: changed ? 'Nichos de ejemplo actualizados. No se ha borrado ningún problema.' : 'Los nichos de ejemplo ya estaban al día.' } };
    }
    const nicheDelete = pathname.match(/^\/api\/signals\/niches\/([a-z0-9][a-z0-9-]{0,63})\/delete$/);
    if (nicheDelete) {
      if (jobs.has(SIGNALS_JOB)) throw new Error(`Espera a que termine ${signalsJobName()} antes de eliminar un nicho.`);
      if (!signals.deleteNiche(nicheDelete[1])) return { status: 404, body: { error: 'Nicho no encontrado.' } };
      return { status: 200, body: { ...panel(), deleted: nicheDelete[1] } };
    }
    if (pathname === '/api/signals/manual') {
      const original = body.itemId === undefined ? null : signals.getItem(body.itemId);
      if (body.itemId !== undefined && (!original || original.source !== 'manual' || original.url)) throw new Error('La nota no existe o ya tiene fuente.');
      if (original && !body.url) throw new Error('Falta el enlace de la fuente.');
      const draft = manualItem({ nicheId: original?.nicheId ?? body.nicheId, text: original?.text ?? body.text, url: body.url }, Math.trunc(currentTime()));
      if (original) draft.externalId = original.externalId;
      const niche = signals.getNiche(draft.nicheId);
      if (!niche) return { status: 404, body: { error: 'Nicho no encontrado.' } };
      const observedOrigin = draft.url ? signals.statementOrigin(draft) : null;
      if (!original && body.checkOverlap === true && signals.manualOverlap(draft, observedOrigin)) {
        return { status: 200, body: { ...panel(), saved: false, possibleDuplicate: true,
          message: 'Ya existe esa cita o fuente en el nicho.' } };
      }
      const stored = signals.insertRawItems([{ ...draft, originKey: observedOrigin ?? draft.originKey }]);
      if (stored.invalid) throw new Error('No se pudo guardar la queja: revisa el texto y la dirección.');
      // Pasting again a complaint whose analysis failed sends it back to pending.
      const linked = stored.linked?.[0];
      if (linked) for (const id of signals.clustersForItem(linked.id)) await syncCard(id);
      const item = linked ?? stored.inserted[0] ?? stored.reactivated[0] ?? null;
      const reactivated = stored.reactivated.length === 1;
      // Only active niches are analysed: saying "in the next search" for an inactive one would be a promise nobody keeps.
      const when = niche.enabled ? 'Se analizará en la siguiente búsqueda de señales.' : 'El nicho está inactivo: no se analizará hasta que lo actives.';
      return { status: 200, body: { ...panel(), saved: item !== null, duplicate: item === null, reactivated, itemId: item?.id ?? null,
        message: !item ? 'Esa queja ya estaba guardada en este nicho.'
          : linked ? `Fuente vinculada a la nota original.${reactivated || linked.status === 'new' ? ' ' + when : ''}`
          : reactivated ? `Esa queja había fallado al analizarse y vuelve a estar pendiente. ${when}` : `Queja guardada. ${when}` } };
    }
    if (pathname === '/api/signals/items/retry') {
      if (jobs.has(SIGNALS_JOB)) throw new Error(`Espera a que termine ${signalsJobName()} antes de reintentar los ítems con error.`);
      let nicheId: string | undefined;
      if (body.nicheId !== undefined && body.nicheId !== null) {
        if (typeof body.nicheId !== 'string' || !NICHE_ID.test(body.nicheId) || !signals.getNiche(body.nicheId)) return { status: 404, body: { error: 'Nicho no encontrado.' } };
        nicheId = body.nicheId;
      }
      // Free: the items only go back to pending; the next search analyses them again.
      const retried = signals.retryErrors(nicheId);
      return { status: 200, body: { ...panel(), retried,
        message: retried === 0 ? 'No hay ítems con error que reintentar.'
          : `${retried} ${retried === 1 ? 'ítem vuelve a estar pendiente' : 'ítems vuelven a estar pendientes'} de análisis.` } };
    }
    if (pathname === '/api/signals/run') {
      const request = signalRunRequest(body);
      const active = request.repeatDaily ? signals.listNiches().filter(n => n.enabled) : [];
      const pass = request.repeatDaily ? newPass('daily', request.sources!, request.autoResearch,
        request.nicheIds ?? active.map(n => n.id), active.length) : undefined;
      await startSignalsJob(request, request.repeatDaily ? 'daily' : false, pass);
      return { status: 202, body: { ...panel(), accepted: true, message: 'Búsqueda de señales iniciada; puedes seguir usando el panel.' } };
    }
    if (pathname === '/api/signals/reclassify') {
      await startReclassifyJob(reclassifyRequest(body));
      return { status: 202, body: { ...panel(), accepted: true, message: 'Reclasificación iniciada; puedes seguir usando el panel.' } };
    }
    if (pathname === '/api/signals/merge-related') {
      await startMergeJob(mergeRequest(body));
      return { status: 202, body: { ...panel(), accepted: true, message: 'Unión de problemas iniciada; puedes seguir usando el panel.' } };
    }
    const mergeUndo = pathname.match(/^\/api\/signals\/merges\/([a-f0-9-]{36})\/undo$/);
    if (mergeUndo) {
      // Same rule as promoting: a run reads problems and writes their cards between awaits.
      if (jobs.has(SIGNALS_JOB)) throw new Error(`Espera a que termine ${signalsJobName()} antes de separar problemas.`);
      const merge = signals.getMerge(mergeUndo[1]);
      if (!merge) return { status: 404, body: { error: 'Unión no encontrada.' } };
      // Free: the problems come back from what the union stored; no model is called.
      const undone = await undoClusterMerge({
        store: signals, now: currentTime, upsertOpportunity: upsertSignalOpportunity, cardState: signalCardState,
        removeOpportunity: id => engine.mutate(world => { world.opportunities = world.opportunities.filter(item => item.id !== id || !isRealSignal(item)); }),
      }, merge.id);
      const back = undone.restored.length;
      return { status: 200, body: { ...panel(), undone: merge.id, restored: undone.restored.map(cluster => cluster.id), card: undone.card,
        message: `${back === 1 ? 'Problema separado: vuelve' : `${back} problemas separados: vuelven`} a la lista como ${back === 1 ? 'estaba' : 'estaban'}.${
          undone.card === 'removed' ? ' La ficha que nació de la unión se retira: sin ella no llega al umbral.'
            : undone.card === 'kept' ? ' La ficha se queda con las citas de su problema.' : ''}` } };
    }
    if (pathname === '/api/signals/requeue') {
      if (jobs.has(SIGNALS_JOB)) throw new Error('Espera a que termine el análisis para recuperar la señal.');
      if (typeof body.signalId !== 'string' || !signals.releaseSkippedSignal(body.signalId))
        throw new Error('La señal ya no está en la lista de omitidas.');
      return { status: 200, body: { ...panel(), queued: true } };
    }
    if (pathname === '/api/signals/clusters/retry-classification') {
      if (jobs.has(SIGNALS_JOB)) throw new Error(`Espera a que termine ${signalsJobName()} antes de reintentar la clasificación.`);
      // Free: the clusters only get their attempts back; the next search sends them to the model again.
      const retried = signals.retryClassification();
      return { status: 200, body: { ...panel(), retried,
        message: retried === 0 ? 'No hay problemas con la clasificación agotada.'
          : `${retried} ${retried === 1 ? 'problema volverá' : 'problemas volverán'} a clasificarse en la próxima búsqueda.` } };
    }
    const promotion = pathname.match(/^\/api\/signals\/clusters\/([a-f0-9-]{36})\/promote$/);
    if (promotion) {
      if (jobs.has(SIGNALS_JOB)) throw new Error(`Espera a que termine ${signalsJobName()} antes de promover un problema.`);
      const cluster = signals.getCluster(promotion[1]);
      const niche = cluster ? signals.getNiche(cluster.nicheId) : null;
      if (!cluster || !niche) return { status: 404, body: { error: 'Problema no encontrado.' } };
      if (cluster.opportunityId && engine.getState().opportunities.some(item => item.id === cluster.opportunityId)) throw new Error('Este problema ya tiene una ficha de oportunidad.');
      const quotes = signals.listSignals({ clusterId: cluster.id, limit: 2000 });
      if (!quotes.length) throw new Error('El problema no tiene citas que promover.');
      // Free: the card is built from quotes already stored and verified; no model is called.
      const opportunityId = await upsertSignalOpportunity(buildSignalOpportunity(cluster, quotes, niche, Math.trunc(currentTime())), cluster.id, undefined, undefined, { owner: true });
      signals.linkOpportunity(cluster.id, opportunityId);
      return { status: 200, body: { ...panel(), opportunityId, cluster: signals.getCluster(cluster.id) } };
    }
    const assignment = pathname.match(/^\/api\/signals\/clusters\/([a-f0-9-]{36})\/assign$/);
    if (assignment) {
      if (jobs.has(SIGNALS_JOB)) throw new Error(`Espera a que termine ${signalsJobName()} antes de asignar la señal.`);
      const cluster = signals.getCluster(assignment[1]);
      const signal = signals.getSignal(body.signalId);
      if (!cluster || !signal) return { status: 404, body: { error: 'Problema o señal no encontrados.' } };
      if (signals.assignSignals(cluster.id, [signal.id]) !== 1) throw new Error('La señal ya está agrupada o pertenece a otro nicho.');
      await syncCard(cluster.id);
      return { status: 200, body: { ...panel(), cluster: signals.getCluster(cluster.id) } };
    }
    const natureRoute = pathname.match(/^\/api\/signals\/clusters\/([a-f0-9-]{36})\/nature$/);
    if (natureRoute) {
      // Same rule as promoting: a run reads clusters and writes their cards between awaits.
      if (jobs.has(SIGNALS_JOB)) throw new Error(`Espera a que termine ${signalsJobName()} antes de corregir la clasificación de un problema.`);
      if (body.automatic === true) {
        const cluster = signals.getCluster(natureRoute[1]);
        if (!cluster) return { status: 404, body: { error: 'Problema no encontrado.' } };
        if (cluster.natureSource === 'owner') {
          signals.restoreClusterNature(cluster.id);
          await syncCard(cluster.id);
        }
        return { status: 200, body: { ...panel(), cluster: signals.getCluster(cluster.id) } };
      }
      if (typeof body.nature !== 'string' || !PROBLEM_NATURES.includes(body.nature as ProblemNature)) {
        throw new Error('La naturaleza del problema no es válida. Usa app_defect, pricing, missing_feature, unmet_need o covered.');
      }
      if (typeof body.captive !== 'boolean') throw new Error('El campo «captive» debe ser verdadero o falso.');
      // Optional: left out, the stored solver stays; null takes it back to "nobody has decided".
      if (body.solver !== undefined && body.solver !== null && !PROBLEM_SOLVERS.includes(body.solver as ProblemSolver)) {
        throw new Error('El campo «solver» no es válido. Usa third_party u owner_only.');
      }
      const cluster = signals.getCluster(natureRoute[1]);
      const niche = cluster ? signals.getNiche(cluster.nicheId) : null;
      if (!cluster || !niche) return { status: 404, body: { error: 'Problema no encontrado.' } };
      if (cluster.nature === body.nature && cluster.captive === body.captive &&
        (body.solver === undefined || cluster.solver === body.solver)) return { status: 200, body: { ...panel(), cluster } };
      // Free: the owner's word is stored as final for the model and no model is called.
      const corrected = signals.setClusterNature(cluster.id, {
        nature: body.nature as ProblemNature, captive: body.captive, source: 'owner',
        ...(body.solver !== undefined ? { solver: body.solver as ProblemSolver | null } : {}),
      }).cluster;
      await syncCard(corrected.id);
      return { status: 200, body: { ...panel(), cluster: signals.getCluster(corrected.id) } };
    }
    if (pathname === '/api/signals/schedule') {
      // Any field may come alone: switches and lists are saved apart. All are checked before any is written.
      const given = { schedule: body.schedule !== undefined && body.schedule !== null, sources: body.sources !== undefined && body.sources !== null,
        weekly: body.weekly !== undefined && body.weekly !== null, weeklyNiches: body.weeklyNiches !== undefined && body.weeklyNiches !== null };
      const research = body.dailyResearch !== undefined, resume = body.resumeResearch !== undefined;
      if (research && (!Number.isInteger(body.dailyResearch) || body.dailyResearch < 0 || body.dailyResearch > MAX_AUTO_RESEARCH)) {
        throw new Error('La investigación diaria admite de 0 a 3 fichas por ejecución.');
      }
      if (resume && body.resumeResearch !== true) throw new Error('Para reactivar la investigación automática indica resumeResearch: true.');
      if (!given.schedule && !given.sources && !given.weekly && !given.weeklyNiches && !research && !resume) {
        throw new Error('La programación admite «schedule» («off» o «daily»), «sources» (las fuentes de la búsqueda diaria), «weekly» («off» o «weekly»), «weeklyNiches» (los nichos de la pasada semanal), «dailyResearch» y «resumeResearch».');
      }
      if (given.schedule && body.schedule !== 'off' && body.schedule !== 'daily') throw new Error('La programación admite «off» o «daily».');
      if (given.sources && (!Array.isArray(body.sources) || body.sources.length > SEARCH_SOURCES.length
        || body.sources.some((source: unknown) => !SEARCH_SOURCES.includes(source as SignalSource)))) {
        throw new Error('Fuente desconocida para la búsqueda diaria. Usa app_store, hacker_news, web_scout, reddit, stack_exchange, github_issues o discourse.');
      }
      if (given.weekly && body.weekly !== 'off' && body.weekly !== 'weekly') throw new Error('La pasada semanal admite «off» o «weekly».');
      let weeklyIds: string[] = [];
      if (given.weeklyNiches) {
        if (!Array.isArray(body.weeklyNiches) || body.weeklyNiches.length > 40
          || body.weeklyNiches.some((id: unknown) => typeof id !== 'string' || !NICHE_ID.test(id))) throw new Error('Los nichos de la pasada semanal son una lista de hasta 40 identificadores válidos.');
        const existing = signals.listNiches().map(niche => niche.id);
        const missing = (body.weeklyNiches as string[]).find(id => !existing.includes(id));
        if (missing) throw new Error(`El nicho «${missing}» no existe.`);
        weeklyIds = existing.filter(id => body.weeklyNiches.includes(id));
      }
      const changes: Record<string, string> = {};
      if (research) changes['schedule.research'] = String(body.dailyResearch);
      if (resume) changes['auto_research.without_sources'] = '0';
      if (given.schedule) changes.schedule = body.schedule;
      if (given.weekly) changes.weekly = body.weekly;
      // An empty list is allowed: the pass then has nothing to search and does not start.
      if (given.weeklyNiches) changes['weekly.niches'] = JSON.stringify(weeklyIds);
      // An empty list is a choice too: the daily search then only analyses what is already waiting.
      if (given.sources) changes['schedule.sources'] = JSON.stringify(SEARCH_SOURCES.filter(source => body.sources.includes(source)));
      signals.setSettings(changes);
      return { status: 200, body: panel() };
    }
    return null;
  }

  async function startObserverJob() {
    if (closed || jobs.has('__observer')) return;
    requireClaude();
    const operationId = operations.begin({ kind: 'observer', trigger: 'automatic' });
    let finish!: () => void;
    const completion = new Promise<void>(accept => { finish = accept; });
    jobs.set('__observer', completion);
    try {
      const material = await engine.mutate(world => {
        world.stats.lastObserverEventCount = world.events.length;
        // The neighbourhood neither confirms nor contradicts real quotes: the observer only sees synthetic cards.
        return { events: selectObserverEvents(world.events), opportunities: world.opportunities.filter(item => !isRealSignal(item)) };
      });
      if (closed) { operations.finish(operationId, { status: 'interrupted' }); return; }
      const report = await ledger.withOperation({ operationId, phase: 'simulation' }, () => observeCommunity(client, material.events, material.opportunities));
      await engine.mutate(world => {
        for (const candidate of report.candidates) {
          if (world.opportunities.some(item => item.semanticKey === candidate.semanticKey)) continue;
          const evidence = world.events.filter(event => candidate.evidenceIds.includes(event.id));
          world.opportunities.push({
            id: `narrative-${randomUUID()}`, title: candidate.title, problem: candidate.problem,
            status: 'candidate', agentIds: candidate.agentIds, evidenceIds: candidate.evidenceIds,
            createdAt: world.simTime, updatedAt: world.simTime, confidenceLabel: 'Hipótesis sintética', synthetic: true,
            limitations: candidate.limitations, semanticKey: candidate.semanticKey, issueKey: `narrative:${candidate.semanticKey}`,
            counterEvidenceIds: [], provenance: { initial: false, intervention: evidence.some(event => event.source === 'intervention'), execution: evidence.some(event => event.source === 'claude' || event.source === 'local') },
          });
        }
        for (const counter of report.counterEvidence) {
          const candidate = world.opportunities.find(item => item.id === counter.opportunityId);
          if (!candidate || isRealSignal(candidate)) continue;
          candidate.counterEvidenceIds = [...new Set([...(candidate.counterEvidenceIds || []), ...counter.eventIds])];
          candidate.narrativeCounterEvidence = [...(Array.isArray(candidate.narrativeCounterEvidence) ? candidate.narrativeCounterEvidence : []), { ...counter, simTime: world.simTime }];
          candidate.updatedAt = world.simTime;
        }
        world.stats.observationPasses = (world.stats.observationPasses || 0) + 1;
      });
      operations.finish(operationId, { status: 'completed' });
    } catch (error) {
      const message = failure(error, 'No se pudo revisar la comunidad.');
      operations.finish(operationId, { status: 'failed', detail: message });
      console.error('[observador]', message);
    } finally { jobs.delete('__observer'); finish(); }
  }

  function json(response: any, status: number, value: unknown) {
    response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    response.end(JSON.stringify(value));
  }

  type Packet = { body: string; digest: string; compressed?: Buffer };
  function packet(value: unknown): Packet {
    const body = JSON.stringify(value);
    return { body, digest: createHash('sha256').update(body).digest('base64url') };
  }
  function panelResponse(request: any, response: any, data: Packet, cacheControl = 'private, no-store') {
    const gzip = data.body.length >= 4096 && String(request.headers['accept-encoding'] ?? '').split(',')
      .some(item => {
        const match = /^gzip(?:\s*;\s*q\s*=\s*([0-9.]+))?$/i.exec(item.trim());
        return match && Number(match[1] ?? 1) > 0;
      });
    const tag = `"${gzip ? 'gz-' : ''}${data.digest}"`;
    const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': cacheControl,
      'X-Content-Type-Options': 'nosniff', Vary: 'Accept-Encoding', ETag: tag };
    if (request.headers['if-none-match'] === tag) {
      response.writeHead(304, headers);
      return response.end();
    }
    const body = gzip ? data.compressed ??= gzipSync(data.body, { level: 1 }) : data.body;
    response.writeHead(200, gzip ? { ...headers, 'Content-Encoding': 'gzip' } : headers);
    response.end(body);
  }
  function stateResponse(request: any, response: any, view: PanelView) {
    const panel = panelFrame();
    const speed = view === 'overview' || view === 'residents' || view === 'conversations'
      ? engine.project(world => measureSpeed(world, currentTime())) : null;
    const runtime = JSON.stringify([settingsRevision, configured(), redditVia(), [...jobs.keys()], speed]);
    let saved = panel.states.get(view);
    if (saved?.runtime !== runtime) {
      saved = { runtime, packet: packet(compactSnapshot(view, panel, speed)) };
      panel.states.set(view, saved);
    }
    return panelResponse(request, response, saved.packet, 'private, no-cache');
  }

  function signalQuery(params: URLSearchParams): SignalQuery | undefined {
    if (params.get('brief') === 'niches') return 'brief';
    if (!params.has('filter')) return undefined;
    const filter = params.get('filter') as ClusterTab;
    const offset = Number(params.get('offset') || 0);
    const limit = Number(params.get('limit') || 40);
    if (!CLUSTER_TABS.includes(filter) || !Number.isSafeInteger(offset) || offset < 0 ||
      !Number.isSafeInteger(limit) || limit < 1 || limit > 60) throw new Error('Página de problemas no válida.');
    const niche = params.get('niche') || '';
    const query = (params.get('q') || '').trim();
    if ((niche && !NICHE_ID.test(niche)) || query.length > 120) throw new Error('Filtro de problemas no válido.');
    const heldRun = params.get('heldRun') || '';
    const threshold = params.get('threshold') || '';
    const looseOffset = Number(params.get('looseOffset') || 0);
    if ((heldRun && !/^[a-zA-Z0-9_-]{1,120}$/.test(heldRun)) ||
      (threshold && threshold !== 'needs' && threshold !== 'ready') ||
      !Number.isSafeInteger(looseOffset) || looseOffset < 0) throw new Error('Filtro de problemas no válido.');
    return { filter, offset, limit, niche, query, ...(heldRun ? { heldRun } : {}),
      ...(threshold ? { threshold: threshold as 'needs' | 'ready' } : {}), ...(looseOffset ? { looseOffset } : {}) };
  }

  async function readJson(request: any) {
    if (!String(request.headers['content-type'] || '').startsWith('application/json')) throw new Error('Envía los datos como JSON.');
    const chunks: Buffer[] = [];
    let length = 0;
    for await (const chunk of request) {
      length += chunk.length;
      if (length > MAX_BODY) throw new Error('La petición supera el tamaño permitido.');
      chunks.push(chunk);
    }
    try {
      const value = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
      return value;
    } catch { throw new Error('El contenido JSON no es válido.'); }
  }

  function validRequest(request: any) {
    const expectedPort = request.socket.localPort;
    const allowed = new Set([`127.0.0.1:${expectedPort}`, `localhost:${expectedPort}`, ...remote.map(item => item.host)]);
    if (!allowed.has(request.headers.host || '')) return false;
    const origin = request.headers.origin;
    if (origin && ![`http://127.0.0.1:${expectedPort}`, `http://localhost:${expectedPort}`, ...remote.map(item => item.origin)].includes(origin)) return false;
    if (request.headers['sec-fetch-site'] === 'cross-site' && !pageLink(request)) return false;
    return true;
  }

  // A link tapped in another app (an Android Custom Tab) or clicked on another site arrives marked cross-site
  // (2026-11-21, from the phone over the tailnet). The panel and the two static demo pages may open as top-level
  // documents. The API, assets and generated prototypes still require a same-site request.
  function pageLink(request: any) {
    const path = String(request.url || '/').split(/[?#]/)[0];
    return (request.method === 'GET' || request.method === 'HEAD')
      && ['/', '/index.html', '/propuestas/mesa.html', '/propuestas/tablero.html'].includes(path)
      && request.headers['sec-fetch-mode'] === 'navigate' && request.headers['sec-fetch-dest'] === 'document';
  }

  async function settingsRoute(body: any) {
    // Check inside the serialized update, before preparing any credentials.
    if (body.settingsRevision !== undefined && body.settingsRevision !== settingsRevision)
      throw new Error('La configuración cambió mientras la editabas. Cierra y vuelve a abrir Configuración para revisar los ajustes actuales.');

    if (external && (body.apiKey || body.lifeModel || body.researchModel)) throw new Error('Configura el proveedor seleccionado en .env.');
    const lifeModel = body.lifeModel ?? settings.lifeModel;
    const researchModel = body.researchModel ?? settings.researchModel;
    if (!Object.hasOwn(MODEL_PRICING, lifeModel) || !Object.hasOwn(MODEL_PRICING, researchModel)) throw new Error('Selecciona un modelo con tarifas registradas.');
    if (body.apiKey !== undefined && (typeof body.apiKey !== 'string' || body.apiKey.length > 4096 || (body.apiKey.length > 0 && body.apiKey.trim().length < 12))) throw new Error('La clave de API no tiene un formato válido.');
    // Like the API key: an empty field keeps what is saved, and the values never travel back. `redditClear` removes both.
    const redditField = (value: unknown, pattern: RegExp, label: string): string | undefined => {
      if (value === undefined || value === null || value === '') return undefined;
      if (typeof value !== 'string' || value.length > 400 || (value.trim() !== '' && !pattern.test(value.trim()))) throw new Error(`${label} de la aplicación de Reddit no tiene un formato válido.`);
      return value.trim() || undefined;
    };
    const redditClientId = redditField(body.redditClientId, REDDIT_CLIENT_ID, 'El identificador');
    const redditClientSecret = redditField(body.redditClientSecret, REDDIT_CLIENT_SECRET, 'El secreto');
    if (body.redditClear !== undefined && typeof body.redditClear !== 'boolean') throw new Error('«redditClear» debe ser verdadero o falso.');
    // One credential without the other is useless and, saved, reads as «not configured» with no way to clear it:
    // a save that touches them must leave both or neither. Checked before anything is changed.
    if (redditClientId || redditClientSecret) {
      const kept = (saved: string | undefined, fromEnvironment: string | undefined) => (body.redditClear === true ? '' : saved) || fromEnvironment || '';
      const nextId = redditClientId || kept(settings.redditClientId, env.REDDIT_CLIENT_ID);
      const nextSecret = redditClientSecret || kept(settings.redditClientSecret, env.REDDIT_CLIENT_SECRET);
      if (!nextId || !nextSecret) throw new Error(`Reddit necesita los dos datos: falta ${nextId ? 'el secreto' : 'el identificador'} de la aplicación.`);
    }
    const configuration: Parameters<BudgetLedger['configure']>[0] = {};
    if (body.billingDay !== undefined) configuration.billingDay = body.billingDay;
    if (body.monthlyLimitUsd !== undefined) configuration.limitUsd = Number(body.monthlyLimitUsd);
    if (body.allocations !== undefined) configuration.allocations = body.allocations;
    if (body.billingCycleStart !== undefined || body.billingCycleEnd !== undefined) {
      const existing = ledger.summary() as any;
      const start = body.billingCycleStart || existing.cycleStart;
      const end = body.billingCycleEnd || existing.cycleEnd;
      if (!start || !end) throw new Error('Introduce ambas fechas del ciclo de facturación.');
      if (existing.configured && (!body.billingCycleStart || !body.billingCycleEnd)) throw new Error('Conserva ambas fechas del ciclo o introduce otras válidas.');
      configuration.cycleStart = start;
      configuration.cycleEnd = end;
    }
    if (body.pilotEnabled !== undefined) {
      if (typeof body.pilotEnabled !== 'boolean') throw new Error('El piloto solo puede estar activado o desactivado.');
      configuration.pilotEnabled = body.pilotEnabled;
    }
    recordActiveTime();
    const credentialChange = Boolean(body.apiKey?.trim() || body.redditClear === true || redditClientId || redditClientSecret);
    const next = { ...settings, lifeModel, researchModel };
    if (body.apiKey?.trim()) next.apiKey = body.apiKey.trim();
    if (body.redditClear === true) { delete next.redditClientId; delete next.redditClientSecret; }
    if (redditClientId) next.redditClientId = redditClientId;
    if (redditClientSecret) next.redditClientSecret = redditClientSecret;
    const temporary = `${settingsPath}.tmp`;
    if (credentialChange) {
      // Prepare the protected file first; invalid or unwritable credentials never change billing or models.
      try {
        await writeFile(temporary, JSON.stringify({ apiKey: next.apiKey, redditClientId: next.redditClientId, redditClientSecret: next.redditClientSecret }, null, 2), { mode: 0o600 });
        await chmod(temporary, 0o600);
      } catch {
        throw new Error('No se pudieron guardar las credenciales locales.');
      }
    }
    try {
      ledger.configure({ ...configuration, models: { lifeModel, researchModel } }, credentialChange ? () => {
        try { renameSync(temporary, settingsPath); }
        catch { throw new Error('No se pudieron guardar las credenciales locales.'); }
      } : undefined);
      settings = next;
      settingsRevision = randomUUID();
      client.setModels(lifeModel, researchModel);
    } finally {
      if (credentialChange) await rm(temporary, { force: true }).catch(() => undefined);
    }
  }

  const handler = async (request: any, response: any) => {
    try {
      if (!validRequest(request)) return json(response, 403, { error: 'Solo se permiten peticiones desde el panel local.' });
      const url = new URL(request.url || '/', `http://${request.headers.host}`);
      const pathname = decodeURIComponent(url.pathname);
      if (options.demo && request.method !== 'GET' && request.method !== 'HEAD'
        && !/^\/api\/opportunities\/[a-zA-Z0-9_-]+\/(business|hypotheses|contrast|finding)$/.test(pathname))
        return json(response, 403, {error:'Demo sin conexión. Puedes editar hipótesis y evaluar el negocio.'});
      if (pathname === '/api/state' && request.method === 'GET') {
        const view = url.searchParams.get('view') as PanelView;
        return PANEL_VIEWS.includes(view) ? stateResponse(request, response, view) : json(response, 200, snapshot());
      }
      if (pathname === '/api/activity' && request.method === 'GET') {
        return panelResponse(request, response, packet(engine.project(world => activityPage(world.events, url.searchParams))));
      }
      if (pathname === '/api/budget/cohort' && request.method === 'GET') {
        const since = url.searchParams.get('since') ?? '';
        if (!/^\d{4}-\d{2}-\d{2}$/.test(since) || !Number.isFinite(Date.parse(since))
          || new Date(since).toISOString().slice(0, 10) !== since || Date.parse(since) > currentTime())
          return json(response, 400, { error: 'Elige una fecha válida hasta hoy (UTC).' });
        const { cards, operations: _operations, ...summary } = cohortReport(storage.db, since);
        const titles = engine.project(world => new Map(world.opportunities.map(card => [card.id, card.title])));
        return json(response, 200, { ...summary, asOf: currentTime(),
          cards: cards.filter(card => card.approved).map(card => ({ ...card, title: titles.get(card.id) })) });
      }
      if (pathname === '/api/opportunity-search' && request.method === 'GET') {
        const query = (url.searchParams.get('q') ?? '').trim();
        if (!query || query.length > 200) return json(response, 400, { error: 'Escribe entre 1 y 200 caracteres.' });
        const niches = new Map(signals.listNiches().map(niche => [niche.id, niche.name]));
        return json(response, 200, engine.project(world => {
          const large = world.opportunities.flatMap(card => card.clusterId &&
            ((card.signalEvidence?.length ?? 0) >= MAX_CARD_EVIDENCE || (card.signalIds?.length ?? 0) > (card.signalEvidence?.length ?? 0))
            ? [card.clusterId] : []);
          return searchOpportunities(world.opportunities, query, niches, signals.opportunitySearchLines(large));
        }));
      }
      if (pathname === '/api/health' && request.method === 'GET') {
        return json(response, 200, { ok: true, version: packageInfo.version, buildRevision: BUILD_REVISION, startedAt, daily: searchClock('daily'), weekly: searchClock('weekly') });
      }
      if (pathname.startsWith('/api/residents/') && request.method === 'GET') {
        const id = pathname.split('/').at(-1);
        const resident = engine.project(world => {
          const agent = world.agents.find(item => item.id === id);
          if (!agent || url.searchParams.get('context') !== '1') return agent;
          return { agent, events: world.events.filter(event => event.agentIds.includes(agent.id) && event.toolId && event.outcome === 'applied') };
        });
        return resident ? panelResponse(request, response, packet(resident)) : json(response, 404, { error: 'Habitante no encontrado.' });
      }
      if (pathname === '/api/control' && request.method === 'POST') {
        const body = await readJson(request);
        if (!['pause', 'resume', 'speed', 'mode'].includes(body.action)) throw new Error('Control desconocido.');
        if (body.action === 'mode' && body.mode === 'claude') requireClaude();
        if (body.action === 'resume' && engine.getState().mode === 'claude') requireClaude();
        await engine.serialOperation(() => { recordActiveTime(); engine.control(body); recordActiveTime(); });
        return json(response, 200, url.searchParams.get('brief') === '1' ? { saved: true } : snapshot());
      }
      if (pathname === '/api/interventions' && request.method === 'POST') {
        const body = await readJson(request);
        if (!['event', 'tool', 'question'].includes(body.kind)) throw new Error('Selecciona el tipo de intervención.');
        if (typeof body.title !== 'string' || body.title.trim().length < 3 || body.title.length > 180) throw new Error('Escribe un título entre 3 y 180 caracteres.');
        if (typeof body.description !== 'string' || !body.description.trim() || body.description.length > 3000) throw new Error('Escribe los detalles de la intervención en un máximo de 3.000 caracteres.');
        if (!Array.isArray(body.agentIds) || body.agentIds.some((id: any) => typeof id !== 'string')) throw new Error('Los destinatarios de la intervención no son válidos.');
        await engine.serialOperation(() => engine.intervene({ ...body, title: body.title.trim() }));
        return json(response, 200, url.searchParams.get('brief') === '1' ? { saved: true } : snapshot());
      }
      if (pathname === '/api/settings' && request.method === 'POST') {
        const body = await readJson(request);
        const update = settingsQueue.then(() => settingsRoute(body));
        settingsQueue = update.catch(() => undefined);
        await update;
        return json(response, 200, url.searchParams.get('brief') === '1' ? { saved: true } : snapshot());
      }
      if (pathname === '/api/settings/models' && request.method === 'POST') {
        const body = await readJson(request);
        if (external) throw new Error('Este proveedor se configura en .env.');
        const candidate: unknown = body.apiKey;
        if (candidate !== undefined && (typeof candidate !== 'string' || candidate.length > 4096)) throw new Error('La clave de API no tiene un formato válido.');
        const key = candidate?.trim() || apiKey()?.trim();
        if (!key) throw new Error('Introduce una clave de API para consultar los modelos de Anthropic.');
        if (!/^[!-~]{12,4096}$/.test(key)) throw new Error('La clave de API no tiene un formato válido.');
        try { return json(response, 200, { models: await listAvailableModels(key, fetchImpl, shutdown.signal) }); }
        catch (error) {
          if (error instanceof ClaudeError && error.code === 'model_list') return json(response, error.status ?? 502, { error: error.message });
          return json(response, 502, { error: 'No se pudieron consultar los modelos de Anthropic.' });
        }
      }
      if (pathname === '/api/signals' && request.method === 'GET') {
        return panelResponse(request, response, packet(signalsView(signalQuery(url.searchParams), url.searchParams.get('detail'))));
      }
      const problemRead = request.method === 'GET' && pathname.match(/^\/api\/signals\/clusters\/([a-f0-9-]{36})(\/quotes)?$/);
      if (problemRead) {
        if (problemRead[2]) {
          const value = url.searchParams.get('offset') ?? '0';
          const offset = Number(value);
          if (!/^\d+$/.test(value) || !Number.isSafeInteger(offset)) throw new Error('Página de citas no válida.');
          const revision = url.searchParams.get('revision');
          if (revision !== null && (revision.length > 40 || !/^-?\d+:\d+$/.test(revision))) throw new Error('Revisión de citas no válida.');
          const page = signals.clusterQuotePage(problemRead[1], offset);
          if (!page) return json(response, 404, { error: 'Problema no encontrado.' });
          if (revision !== null && revision !== page.quoteRevision) {
            return json(response, 409, { error: 'Las citas del problema cambiaron. Vuelve a cargar el detalle.' });
          }
          return panelResponse(request, response, packet(page));
        }
        const problem = signals.clusterDetail(problemRead[1]);
        return problem ? panelResponse(request, response, packet(problem)) : json(response, 404, { error: 'Problema no encontrado.' });
      }
      const cardRead = request.method === 'GET' && pathname.match(/^\/api\/opportunities\/([a-zA-Z0-9_-]+)$/);
      if (cardRead) {
        const detail = engine.project(world => {
          const card = world.opportunities.find(item => item.id === cardRead[1]);
          return card ? opportunityRead(card, world.events) : null;
        });
        return detail ? panelResponse(request, response, packet(detail)) : json(response, 404, { error: 'Ficha no encontrada.' });
      }
      const reservationRelease = pathname.match(/^\/api\/budget\/reservations\/([^/]{1,200})\/(release|reconcile)$/);
      if (reservationRelease && request.method === 'POST') {
        const body = await readJson(request);
        if (closed) throw new Error('El servidor se está cerrando.');
        if (typeof body.reason !== 'string' || body.reason.trim().length < 3 || body.reason.length > 500) throw new Error('Escribe el motivo de la conciliación, entre 3 y 500 caracteres.');
        // Only a reservation whose call ended without a confirmed cost can be released; one still in flight cannot.
        const id = reservationRelease[1];
        if (!RESERVATION_ID.test(id) || (!ledger.uncertainReservations(id).length &&
            !(reservationRelease[2] === 'reconcile' && ledger.unconfirmedReleases(id).length))) {
          return json(response, 404, { error: 'No hay ninguna reserva sin confirmar con ese identificador.' });
        }
        if (reservationRelease[2] === 'reconcile') {
          ledger.reconcile(id, body.actualUsd, body.reason.trim());
        } else ledger.releaseByObserver(id, body.reason.trim());
        return json(response, 200, url.searchParams.get('brief') === '1' ? { saved: true } : snapshot());
      }
      if (pathname.startsWith('/api/signals/') && request.method === 'POST') {
        const result = await signalsRoute(pathname, await readJson(request), url.searchParams.get('brief') === 'niches');
        if (result) return json(response, result.status, result.body);
      }
      const researchQuote = pathname.match(/^\/api\/opportunities\/([a-zA-Z0-9_-]+)\/research\/quote$/);
      if (researchQuote && request.method === 'GET') {
        requirePaidWork('research');
        const id = researchQuote[1];
        if (jobs.has(id)) throw new Error('Esta oportunidad ya tiene un encargo en curso.');
        const world = engine.getState();
        const card = world.opportunities.find(item => item.id === id);
        if (!card) return json(response, 404, { error: 'Oportunidad no encontrada.' });
        const taskId = url.searchParams.get('hypothesisId');
        const target = taskId === null ? card : taskResearch(card, taskId);
        const blockedReason = researchBlockReason(target, world.events);
        if (blockedReason) throw new Error(blockedReason);
        const ids = new Set([...card.evidenceIds, ...(card.counterEvidenceIds ?? [])]);
        const counter = new Set(card.counterEvidenceIds ?? []);
        const evidence = world.events.filter(event => ids.has(event.id)).map(event => ({ ...event, evidenceRole: counter.has(event.id) ? 'counter_evidence' : 'direct_evidence' }));
        const input = buildResearchRequest(target, evidence, SOLUTION_CATALOG);
        if (typeof client.quote !== 'function') throw new Error('La estimación de la reserva no está disponible.');
        const version = caseVersion(card);
        const quote = await client.quote(input);
        return json(response, 200, { ...quote, caseVersion: version,
          ...(taskId && { hypothesisId: taskId, quoteKey: taskQuoteKey(version, taskId, quote.maxUsd) }) });
      }
      const businessRoute = pathname.match(/^\/api\/opportunities\/([a-zA-Z0-9_-]+)\/business$/);
      if (businessRoute && request.method === 'POST') {
        const body = await readJson(request);
        const id = businessRoute[1];
        await engine.mutate(world => {
          if (closed || jobs.has(id)) throw new Error('Espera a que termine el encargo de esta ficha.');
          const card = world.opportunities.find(item => item.id === id);
          if (!card || !body.caseVersion) throw new Error('Vuelve a abrir la oportunidad para actualizar su versión.');
          requireCurrentCase(card, body.caseVersion);
          const taskId = body.taskId ?? '';
          const task = card.hypotheses?.find(item => !item.archived && item.id === taskId);
          if (taskId !== '' && !task) throw new Error('Selecciona una tarea vigente de la ficha.');
          const keep = (card.business ?? []).filter(item => item.taskId !== taskId);
          if (body.remove !== true) keep.push({ ...evaluateBusiness(body), taskId, basis: basis(card, task), savedAt: currentTime() });
          if (keep.length) card.business = keep;
          else delete card.business;
        });
        return json(response, 200, { saved: true });
      }
      const hypothesisRoute = pathname.match(/^\/api\/opportunities\/([a-zA-Z0-9_-]+)\/hypotheses$/);
      if (hypothesisRoute && request.method === 'POST') {
        const body = await readJson(request);
        const id = hypothesisRoute[1];
        await engine.mutate(world => {
          if (closed || jobs.has(id)) throw new Error('Espera a que termine el encargo de esta ficha.');
          const card = world.opportunities.find(item => item.id === id);
          if (!card || !body.caseVersion) throw new Error('Vuelve a abrir la oportunidad para actualizar su versión.');
          requireCurrentCase(card, body.caseVersion);
          changeHypothesis(card, body, currentTime(), world.simTime);
        });
        return json(response, 200, { saved: true });
      }
      const observationRoute = pathname.match(/^\/api\/opportunities\/([a-zA-Z0-9_-]+)\/(contrast|finding|contrast-review|interview-notes|interview-decision|related|dismissal-comparison)$/);
      if (observationRoute && request.method === 'POST') {
        const [, id, action] = observationRoute;
        const body = await readJson(request);
        await engine.mutate(world => {
          if (closed) throw new Error('El servidor se está cerrando.');
          if (jobs.has(id) || (action === 'related' && jobs.has(body.targetId)))
            throw new Error('Espera a que termine el encargo en curso antes de guardar.');
          const current = world.opportunities.find(item => item.id === id);
          if (!current) throw new Error('Oportunidad no encontrada.');
          requireCurrentCase(current, body.caseVersion);
          if (action === 'related') return setRelated(world.opportunities, id, body);
          Object.assign(current, observationPatch(current, action, body, currentTime()), { updatedAt: world.simTime });
        });
        return json(response, 200, { saved: true });
      }
      const stageRoute = pathname.match(/^\/api\/opportunities\/([a-zA-Z0-9_-]+)\/(idea-selection|prototype-test)$/);
      if (stageRoute && request.method === 'POST') {
        await recordStageDecision(stageRoute[1], stageRoute[2], await readJson(request));
        return json(response, 200, { saved: true });
      }
      const opportunityRoute = pathname.match(/^\/api\/opportunities\/([a-zA-Z0-9_-]+)\/(research|prototype|idea|lab|neighborhood|dismiss|reopen|keep|interview-review)$/);
      if (opportunityRoute && request.method === 'POST') {
        const body = await readJson(request);
        const [, id, action] = opportunityRoute;
        if (action === 'dismiss' || action === 'reopen' || action === 'keep' || action === 'interview-review') {
          if (closed) throw new Error('El servidor se está cerrando.');
          if (jobs.has(id)) throw new Error('Espera a que termine el encargo en curso antes de revisar esta oportunidad.');
          await engine.serialOperation(() => {
            if (closed) throw new Error('El servidor se está cerrando.');
            if (jobs.has(id)) throw new Error('Espera a que termine el encargo en curso antes de revisar esta oportunidad.');
            const world = engine.getState();
            const current = world.opportunities.find(item => item.id === id);
            if (!current) throw new Error('Oportunidad no encontrada.');
            requireCurrentCase(current, body.caseVersion);
            if (action === 'interview-review') {
              if (!isRealSignal(current)) throw new Error('Elige una ficha de señal real.');
              if (current.status === 'dismissed') throw new Error('Reabre la ficha antes de revisar si merece entrevistas.');
              const note = typeof body.note === 'string' ? body.note.trim() : '';
              if (typeof body.ready !== 'boolean' || (body.note !== undefined && typeof body.note !== 'string')
                || note.length > 500 || (body.ready && !note)) throw new Error('Marca tu decisión y escribe un motivo de hasta 500 caracteres.');
              const blocked = body.ready ? interviewReviewBlockedReason(current) : null;
              if (blocked) throw new Error(blocked);
              const taskEvidenceIds = body.ready ? taskEvidenceSelection(current, body.taskEvidenceIds) : null;
              if (body.ready && !taskEvidenceIds) throw new Error(`Selecciona citas enlazadas de al menos ${MIN_INDEPENDENT_SIGNALS} orígenes sobre el mismo paso.`);
              const previous = current.interviewReview;
              if (previous && previous.ready === body.ready && previous.note === note
                && previous.researchRevision === current.researchRevision && !previous.stale
                && (!body.ready || (isCurrentApproval(current) && JSON.stringify(previous.taskEvidenceIds) === JSON.stringify(taskEvidenceIds)))) return current;
              const evidenceIds = interviewEvidenceIds(current);
              const interviewReview = { ready: body.ready, note, reviewedAt: currentTime(), researchRevision: current.researchRevision, evidenceIds, ...(taskEvidenceIds && { taskEvidenceIds }), stale: false };
              return engine.updateOpportunity(id, { interviewReview, reviewHistory: [...historyOf(current.reviewHistory),
                { kind: 'interview_review', actor: 'observer', realTime: interviewReview.reviewedAt, simTime: world.simTime, previousStatus: current.status, ...interviewReview }] });
            }
            if (action === 'keep') {
              // The owner keeps the card open against the "already solved" suggestion of its research.
              if (current.status === 'dismissed' || !current.resolutionSuggested) throw new Error('Esta ficha no tiene una sugerencia de resolución pendiente.');
              for (const value of [body.reason, body.condition]) {
                if (value !== undefined && (typeof value !== 'string' || value.length > 500))
                  throw new Error('El motivo y la condición admiten hasta 500 caracteres cada uno.');
              }
              const reason = body.reason?.trim(), condition = body.condition?.trim();
              return engine.updateOpportunity(id, { resolutionSuggested: false, reviewHistory: [...historyOf(current.reviewHistory),
                { kind: 'resolution_kept', actor: 'observer', researchRevision: current.researchRevision, ...(reason && { reason }), ...(condition && { condition }), realTime: currentTime(), simTime: world.simTime, previousStatus: current.status }] });
            }
            const reviewed = engine.reviewOpportunity(id, { action, reason: body.reason, evidenceIds: body.evidenceIds, evidenceNote: body.evidenceNote, sourceUrl: body.sourceUrl });
            // Either decision answers a pending suggestion; reopening also acknowledges the quotes that arrived meanwhile.
            const settled = { ...(reviewed.resolutionSuggested ? { resolutionSuggested: false } : {}), ...(action === 'reopen' && reviewed.newSignalsSinceDismissal ? { newSignalsSinceDismissal: 0 } : {}) };
            return Object.keys(settled).length ? engine.updateOpportunity(id, settled) : reviewed;
          });
          return json(response, 200, url.searchParams.get('brief') === '1' ? { saved: true } : snapshot());
        }
        const maxUsd = action === 'research' ? body.maxUsd : undefined;
        if (maxUsd !== undefined && (typeof maxUsd !== 'number' || !Number.isFinite(maxUsd) || maxUsd < 0 || (maxUsd === 0 && !(localModel && external?.search))))
          throw new Error('Confirma una reserva válida antes de investigar.');
        const scoped = body.hypothesisId !== undefined || body.quoteKey !== undefined;
        if (scoped && (action !== 'research' || !body.caseVersion || maxUsd === undefined || typeof body.hypothesisId !== 'string' || typeof body.quoteKey !== 'string')) {
          throw new Error('Revisa la tarea y confirma su reserva antes de investigar.');
        }
        const operationId = await startOpportunityJob(id, action as OpportunityAction, false, { firstRequestMaxUsd: maxUsd }, body.caseVersion,
          action === 'idea' && body.shareTestCounts === true, scoped ? { id: body.hypothesisId, quoteKey: body.quoteKey } : undefined);
        return json(response, 202, { accepted: true, operationId, message: 'Encargo iniciado; puedes seguir observando el mundo.' });
      }
      if (pathname.startsWith('/api/')) return json(response, 404, { error: 'Ruta no encontrada.' });
      if (request.method !== 'GET' && request.method !== 'HEAD') return json(response, 405, { error: 'Método no permitido.' });

      const prototypeMatch = pathname.match(/^\/prototypes\/([a-f0-9-]{36})\/index\.html$/);
      const publicPath = pathname === '/' ? 'index.html' : pathname.slice(1);
      const file = prototypeMatch ? join(dataDir, 'prototypes', prototypeMatch[1], 'index.html') : resolve(ROOT, 'public', publicPath);
      if (!prototypeMatch && !file.startsWith(join(ROOT, 'public') + sep)) return json(response, 403, { error: 'Ruta no permitida.' });
      if (pathname.includes('\0') || !existsSync(file) || !(await stat(file)).isFile()) return json(response, 404, { error: 'Archivo no encontrado.' });
      const mime: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };
      const csp = prototypeMatch
        ? "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'"
        : "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
      response.writeHead(200, { 'Content-Type': mime[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': csp, 'Referrer-Policy': 'no-referrer', ...(url.searchParams.has('download') ? { 'Content-Disposition': 'attachment; filename="prototipo.html"' } : {}) });
      if (request.method === 'HEAD') return response.end();
      if (publicPath === 'index.html' && instanceLanguage === 'en') {
        return response.end((await readFile(file, 'utf8')).replace('<html lang="es"', '<html lang="en"'));
      }
      response.end(await readFile(file));
    } catch (error) {
      const message = error instanceof Error ? error.message : 'No se pudo completar la petición.';
      if (!response.headersSent) json(response, 400, { error: message.slice(0, 900) });
      else response.end();
    }
  };
  const server = createServer((request, response) =>
    language.run(request.headers['x-assay-language'], () => handler(request, response)));

  let ticking = false;
  let lastScheduleCheck = Number.NEGATIVE_INFINITY;
  const activityTimer = options.tickEnabled === false ? null : setInterval(() => {
    if (closed) return;
    try { recordActiveTime(); }
    catch { console.error('[piloto]', 'No se pudo registrar el tiempo activo del piloto.'); }
  }, 1000);
  const timer = options.tickEnabled === false ? null : setInterval(async () => {
    if (closed || ticking) return;
    ticking = true;
    try {
      // The signal schedule runs on real time and does not depend on the neighbourhood being active.
      const wall = currentTime();
      if (Math.abs(wall - lastScheduleCheck) >= SCHEDULE_CHECK_MS) {
        lastScheduleCheck = wall;
        await runScheduledSignals().catch(error => console.error('[señales]', failure(error, 'La búsqueda programada no pudo iniciarse.')));
      }
      if (claudeSimulationRunning()) {
        recordActiveTime();
        const pilot = (ledger.summary() as any).pilot;
        if (pilot.enabled && (pilot.timeExhausted || pilot.exhausted)) {
          await engine.mutate(world => { world.status = 'budget_paused'; world.pauseReason = 'Piloto terminado: revisa los resultados antes de ampliar la ejecución.'; });
          return;
        }
      }
      await engine.tick();
      if (jobs.size || !claudeSimulationRunning()) return;
      const observe = engine.project(world => world.events.slice(world.stats.lastObserverEventCount || 0)
        .filter(event => !['environment', 'decision_format', 'decision_unconfirmed'].includes(event.kind ?? '')).length >= 24);
      if (observe) {
        void startObserverJob().catch(error => console.error('[observador]', error instanceof Error ? error.message : 'El observador no pudo iniciarse.'));
      }
      if (jobs.size === 0 && !(ledger.summary() as any).pilot.enabled) {
        // Neighbourhood auto-research takes synthetic candidates only; real-signal cards use autoResearch or the owner.
        const candidateId = engine.project(world => world.opportunities.find(item => !isRealSignal(item) && canAutoInvestigate(item, world.events))?.id);
        if (candidateId) await startOpportunityJob(candidateId, 'research', true);
      }
    }
    catch (error) { console.error('[simulación]', error instanceof Error ? error.message : 'Error de ejecución.'); }
    finally { ticking = false; }
  }, SIMULATION_TICK_MS);

  try {
    const swept = await sweepRules();
    if (swept.dismissed || swept.byResearch || swept.reopened) console.log(`[señales] Reglas al arrancar: ${swept.dismissed} fichas descartadas por prioridad baja, ${swept.byResearch} por su investigación y ${swept.reopened} reabiertas.`);
  } catch (error) { console.error('[señales]', error instanceof Error ? error.message : 'Las reglas de las fichas no se pudieron aplicar al arrancar.'); }

  return {
    server, handler, engine, ledger, storage, signals, operations, snapshot, runObservation: startObserverJob, runScheduledSignals,
    async listen(port = 4317) {
      await new Promise<void>((accept, reject) => { server.once('error', reject); server.listen(port, process.env.ASSAY_CONTAINER === '1' ? '0.0.0.0' : '127.0.0.1', () => { server.off('error', reject); accept(); }); });
      const address = server.address();
      return `http://127.0.0.1:${typeof address === 'object' && address ? address.port : port}`;
    },
    async close() {
      if (!closing) closing = (async () => {
        try { recordActiveTime(); }
        catch { console.error('[piloto]', 'No se pudo registrar el tiempo activo del piloto al cerrar.'); }
        closed = true;
        shutdown.abort();
        if (timer) clearInterval(timer);
        if (activityTimer) clearInterval(activityTimer);
        await Promise.allSettled([...jobs.values(), settingsQueue]);
        while (ticking) await new Promise(accept => setTimeout(accept, 20));
        await new Promise<void>(accept => server.close(() => accept()));
        storage.close();
      })().finally(releaseWriter);
      return closing;
    },
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const app = await createApplication({emptyBudget:true});
  const address = await app.listen(Number(process.env.PORT || 4317));
  const elsewhere = allowedOrigins(process.env.ASSAY_ALLOWED_ORIGINS).map(item => item.origin);
  console.log(`Assay\n${address}${elsewhere.length ? `\nTambién desde: ${elsewhere.join(', ')}` : ''}\nModo local disponible. Elige proveedor y presupuesto en Configuración para activar la IA.`);
  let shuttingDown = false;
  const shutdown = async () => { if (shuttingDown) return; shuttingDown = true; await app.close(); process.exit(0); };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
