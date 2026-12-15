// Shared types and small constants for the real-signal pipeline (src/signals/).
import type { CompleteInput, CompleteResult } from '../claude.ts';

export type SignalSource = 'app_store' | 'hacker_news' | 'web_scout' | 'reddit' | 'stack_exchange' | 'github_issues' | 'discourse' | 'manual';
export type QuoteVerification = 'verbatim' | 'cited';
export type SourceGrade = 'direct_post' | 'app_listing' | 'search_excerpt' | 'manual_link' | 'manual_text';
export type SignalKind = 'complaint' | 'request' | 'workaround';
export type SignalFrequency = 'daily' | 'weekly' | 'monthly' | 'occasional' | 'unknown';
export type RawItemStatus = 'new' | 'extracted' | 'irrelevant' | 'error';

export type Niche = { id: string; name: string; description: string; language: 'es' | 'en'; country: string;
  appStoreTerms: string[]; appStoreIds: string[]; hnQueries: string[]; webQueries: string[];
  /** Reddit search queries. They accept Reddit's own search syntax, for example `subreddit:spain`. */
  redditQueries: string[];
  /** Stack Exchange searches. One may start with «site:» to choose the site, for example `webapps: split expenses`. */
  stackQueries: string[];
  githubRepos?: string[]; discourseFeeds?: string[];
  enabled: boolean; createdAt: number; updatedAt: number };
export type RawItem = { id: string; source: SignalSource; externalId: string; nicheId: string; url: string;
  originKey: string; title: string; text: string; rating?: number; publishedAt?: number; fetchedAt: number;
  status: RawItemStatus };
export type Signal = { id: string; itemId: string; nicheId: string; source: SignalSource; url: string; originKey: string;
  publishedAt?: number; kind: SignalKind; problem: string; who: string;
  currentTool: string; failureMode: string; workaround: string;
  frequency: SignalFrequency; intensity: 1 | 2 | 3 | 4 | 5;
  quote: string; verification: QuoteVerification; clusterId: string | null; createdAt: number };
/** What kind of problem a cluster is: a broken app, its price, a feature it lacks, or a need no app covers. */
export type ProblemNature = 'app_defect' | 'pricing' | 'missing_feature' | 'unmet_need' | 'covered';
/**
 * Who can make the problem go away (third version of the rules). `third_party`: an independent product could.
 * `owner_only`: only whoever owns the app, service, platform or administration can; a third party can explain it at most.
 */
export type ProblemSolver = 'third_party' | 'owner_only';
export type ResearchPriority = 'high' | 'medium' | 'low';
export type NatureSource = 'model' | 'owner';
/**
 * `nature` null means not classified yet. `captive`: the person cannot choose another tool.
 * `solver` null means nobody has decided who can solve it; it then counts like `third_party`.
 * `researchPriority` is derived from the three on every read and never stored.
 * `requestCount` and `workaroundCount` are derived too: how many distinct linked origins ask for a tool, and how many
 * describe a workaround of the person's own. Together they are the proof of demand the order uses. A review of an
 * app never counts as a request: what it asks for, it asks from the maker of that app.
 * `natureAttempts` counts paid or rejected classification calls that left the cluster without a verdict;
 * `natureStalled` is derived: unclassified and out of attempts, so no run sends it again on its own.
 */
export type Cluster = { id: string; nicheId: string; semanticKey: string; title: string; problem: string;
  opportunityId: string | null; signalCount: number; independentOrigins: number; createdAt: number; updatedAt: number;
  nature: ProblemNature | null; captive: boolean; natureSource: NatureSource | null; natureReason: string;
  solver: ProblemSolver | null; demandCount?: number; requestCount: number; workaroundCount: number; requestQuotes?: number; workaroundQuotes?: number;
  researchPriority: ResearchPriority; natureAttempts: number; natureStalled: boolean };
/**
 * One of the problems a union put together, as it was right before: every stored field and which signals it held,
 * so «Separar» can bring it back whole. `survivor` marks the one that stayed and absorbed the others.
 */
export type MergeMember = { id: string; semanticKey: string; title: string; problem: string; opportunityId: string | null;
  createdAt: number; updatedAt: number; nature: ProblemNature | null; captive: boolean; natureSource: NatureSource | null;
  natureReason: string; natureAttempts: number; solver: ProblemSolver | null;
  signalIds: string[]; signalCount: number; independentOrigins: number; survivor: boolean };
/**
 * A union of related problems: one product would solve them all. `title` and `problem` are the united statement,
 * `solution` what that one product would do and `reason` why they go together. `retitled`: the survivor took the
 * united title and problem (it never does when it already has a ficha). `undoneAt` is set once the owner separates
 * them; the row stays so the same problems are never united again on their own.
 */
export type ClusterMerge = { id: string; nicheId: string; survivorId: string; title: string; problem: string; solution: string;
  reason: string; members: MergeMember[]; retitled: boolean; runId: string | null; createdAt: number; undoneAt: number | null };
/** A union as the panel reads it: the same without the signal ids of each member. */
export type ClusterMergeView = Omit<ClusterMerge, 'members'> & { members: Omit<MergeMember, 'signalIds'>[] };
export type SignalEvidence = { id: string; source: SignalSource; url: string; originKey: string; quote: string;
  verification: QuoteVerification; problem: string; currentTool: string; failureMode: string; publishedAt?: number;
  rawItemId?: string; sourceGrade?: SourceGrade;
  kind?: SignalKind; who?: string; workaround?: string; frequency?: SignalFrequency; intensity?: Signal['intensity'] };

export function sourceGradeOf({ source, url }: Pick<Signal, 'source' | 'url'>): SourceGrade {
  if (source === 'manual') return url ? 'manual_link' : 'manual_text';
  if (source === 'web_scout') return 'search_excerpt';
  if (source === 'app_store') return 'app_listing';
  return 'direct_post';
}

/** What a source produces; the store assigns `id` and `status`. */
export type RawItemDraft = Omit<RawItem, 'id' | 'status'>;
/** What extraction produces; the store copies source, URL, origin and dates from the raw item. */
export type SignalDraft = { itemId: string; kind: SignalKind; problem: string; who: string; currentTool: string;
  failureMode: string; workaround: string; frequency: SignalFrequency; intensity: 1 | 2 | 3 | 4 | 5;
  quote: string; verification: QuoteVerification };
/** Missing fields keep their stored value on edit and take a default on creation. */
export type NicheInput = { id?: string; name?: string; description?: string; language?: string; country?: string;
  appStoreTerms?: string[]; appStoreIds?: string[]; hnQueries?: string[]; webQueries?: string[]; redditQueries?: string[]; stackQueries?: string[];
  githubRepos?: string[]; discourseFeeds?: string[];
  enabled?: boolean };
export type NicheSeed = Omit<Niche, 'createdAt' | 'updatedAt'>;
export type NicheRef = { id: string; name: string };
/**
 * What adopting the current default niches would change. `add`: defaults the table lacks. `update`: stored defaults
 * the owner never edited whose definition is an earlier one. `edited`: stored defaults that differ because the owner
 * edited them; they are never touched. `retire`: active, never edited niches of an earlier list that this one drops.
 */
export type DefaultNichesPlan = { add: NicheRef[]; update: NicheRef[]; edited: NicheRef[]; retire: NicheRef[] };

/**
 * What one source brought for one niche. `notes` are about that niche and are recorded under its name. `runNotes`
 * are about the whole run (a source that stopped for every niche, queries left for later searches) and are
 * recorded without it; only present when there is something to say.
 */
export type SourceResult = { items: RawItemDraft[]; notes: string[]; runNotes?: string[] };

export type SignalRunStatus = 'completed' | 'stopped' | 'failed';
/**
 * A search downloads, extracts, groups and promotes; a reclassification only applies the current nature rules again;
 * a merge only unites the stored problems one product would solve.
 */
export type SignalRunKind = 'search' | 'reclassify' | 'merge';
/** Live counts for the current phase of a signals job. Pending entries outside an analysis pass are separate. */
export type SignalJobProgress = {
  kind: 'search' | 'analysis' | 'merge';
  phase: 'download' | 'analyze' | 'group' | 'classify' | 'sync' | 'research' | 'compare';
  unit: 'niches' | 'items' | 'opportunities';
  total: number;
  completed: number;
  pending: number;
  deferred?: number;
};
export type SignalRun = { id: string; kind: SignalRunKind; startedAt: number; finishedAt: number; status: SignalRunStatus;
  summary: Record<string, unknown> };
export const CLUSTER_TABS = ['play', 'waiting', 'decided', 'defects', 'all'] as const;
export type ClusterTab = typeof CLUSTER_TABS[number];
export type ClusterQuery = { filter: ClusterTab; offset: number; limit: number; niche: string; query: string;
  looseOffset?: number; heldRun?: string; threshold?: 'needs' | 'ready'; cards: ReadonlyMap<string, boolean> };
export type ClusterPage = Omit<ClusterQuery, 'cards'> & { total: number; counts?: Record<ClusterTab, number> };
export type SignalOverview = { niches: Niche[];
  /** `merges`: the unions still in force that this problem absorbed others through, oldest first. */
  clusters: (Cluster & { signals: Signal[]; merges: ClusterMergeView[] })[]; unclustered: Signal[];
  unclusteredPage?: { offset: number; limit: number; total: number; skipped: number; skippedIds: string[];
    recovery?: { signalId: string; clusterId: string; title: string; sharedTerms: number }[] };
  runs: SignalRun[]; pendingItems: number;
  /** Pending items per niche: only those of the niches a run processes get analysed. */
  pendingByNiche: Record<string, number>;
  /** Items whose analysis failed; they wait for the owner to retry them. */
  errorItems: number;
  /**
   * Real counts over every stored cluster: `clusters` is capped, these are not. `needs` is high and medium priority,
   * `defects` low. `ownerOnly` are the ones only their owner can fix: all of them are low, so they are part of `defects`.
   * `solverPending` are the ones the model classified before the third version of the rules: they have no solver yet.
   * `ready` is the part of `needs` with MIN_INDEPENDENT_SIGNALS origins or more. Problems of inactive niches are in
   * none of these and not in `clusters`: `inactive` counts them. `covered` is the part of `defects` that already has
   * tools and that its owner alone does not have to fix.
   */
  clusterTotals: { all: number; needs: number; defects: number; ownerOnly: number; solverPending: number; ready: number; covered: number; inactive: number };
  /** Unclassified clusters that used up their classification attempts; they wait for the owner. */
  classificationStalled: number;
  /** What each niche yields, active or not (SignalStore.nicheStats). */
  nicheStats: Record<string, { problems: number; needs: number; ready: number; ownerOnly: number; signals: number; items: number;
    bySource: Partial<Record<SignalSource, number>> }>;
  page?: ClusterPage };

/** The ficha a promoted cluster becomes (section 4.5 of the design). */
export type SignalOpportunityDraft = {
  id: string; title: string; problem: string; status: 'candidate';
  confidenceLabel: 'Señal real'; synthetic: false;
  provenance: { initial: false; intervention: false; execution: false; realSignal: true };
  evidenceIds: string[]; agentIds: string[];
  signalEvidence: SignalEvidence[]; signalIds: string[]; clusterId: string; nicheId: string;
  semanticKey: string; limitations: string[]; createdAt: number; updatedAt: number;
  /** Copied from the cluster so the card can be filtered and ordered without the signal tables. */
  signalNature: ProblemNature | null; captive: boolean; solver: ProblemSolver | null; researchPriority: ResearchPriority;
};

/** Structural subset of ClaudeClient used here; tests inject a fake. */
export type SignalClient = { complete(input: CompleteInput): Promise<CompleteResult> };

export const SIGNAL_SOURCES: readonly SignalSource[] = Object.freeze(['app_store', 'hacker_news', 'web_scout', 'reddit', 'stack_exchange', 'github_issues', 'discourse', 'manual']);
export const SIGNAL_KINDS: readonly SignalKind[] = Object.freeze(['complaint', 'request', 'workaround']);
export const SIGNAL_FREQUENCIES: readonly SignalFrequency[] = Object.freeze(['daily', 'weekly', 'monthly', 'occasional', 'unknown']);
export const SIGNAL_RUN_KINDS: readonly SignalRunKind[] = Object.freeze(['search', 'reclassify', 'merge']);
export const PROBLEM_NATURES: readonly ProblemNature[] = Object.freeze(['app_defect', 'pricing', 'missing_feature', 'unmet_need', 'covered']);
/** A cluster with this many independent origins is promoted without the owner. */
export const MIN_INDEPENDENT_SIGNALS = 3;
export const PROBLEM_SOLVERS: readonly ProblemSolver[] = Object.freeze(['third_party', 'owner_only']);
export const NATURE_REASON_MAX = 200;
/** Classification calls a cluster may travel in without getting a verdict before runs stop sending it. */
export const NATURE_MAX_ATTEMPTS = 2;
export const ITEM_TEXT_MIN = 20;
export const ITEM_TEXT_MAX = 4000;
export const QUOTE_MIN = 20;
export const QUOTE_MAX = 500;

/** The Stack Exchange site a query searches when it names none: the one where people ask for a tool. */
export const STACK_DEFAULT_SITE = 'softwarerecs';
/** Prefix of the settings that hold how far each Stack Exchange (site, query) has been read. */
export const STACK_CURSOR_PREFIX = 'stack.cursor.';
// A site is named the way the API names it: «softwarerecs», «webapps», «meta.stackoverflow», «es.stackoverflow».
// Letters, digits, dots and hyphens only, so nothing typed here can add a parameter or a path to the request.
const STACK_SITE = /^[a-z0-9](?:[a-z0-9.-]{0,38}[a-z0-9])?$/;

/**
 * Pure. Splits a stored Stack Exchange query into the site it searches and the words it looks for. A first word
 * that ends in a colon names the site («webapps: split expenses»); without a colon, the default site. Null when
 * the site is not a valid name or nothing is left to search for. A colon is only ever the mark of the site: a
 * line whose first colon follows anything but one word («Web Apps!: split expenses») is a misspelt site, not
 * words to search for, and an address («http://…») is neither.
 */
export function parseStackQuery(value: unknown): { site: string; query: string } | null {
  if (typeof value !== 'string') return null;
  const text = value.replace(/\s+/g, ' ').trim();
  const prefix = /^([^\s:]+)\s?:\s?(.*)$/.exec(text);
  if (prefix ? prefix[2].startsWith('//') : text.includes(':')) return null;
  const site = prefix ? prefix[1].toLowerCase() : STACK_DEFAULT_SITE;
  const query = (prefix ? prefix[2] : text).trim();
  return STACK_SITE.test(site) && query.length >= 2 ? { site, query } : null;
}

// Sites of the network have their own domains; a question is only recognised when it lives on one of them.
const STACK_DOMAINS: readonly string[] = Object.freeze([
  'stackexchange.com', 'stackoverflow.com', 'superuser.com', 'serverfault.com', 'askubuntu.com', 'mathoverflow.net', 'stackapps.com',
]);

/**
 * Pure. The site and number of the question an address points to, when it is a question page of the network
 * (https, no port, «/questions/<number>» with or without what follows); null otherwise. `host:id` is how a
 * stored question is identified, so a page quoted by the web search can be matched with it.
 */
export function stackQuestionRef(address: unknown): { host: string; id: string } | null {
  let url: URL;
  try { url = new URL(typeof address === 'string' ? address : ''); } catch { return null; }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== 'https:' || url.port || !STACK_DOMAINS.some(domain => host === domain || host.endsWith(`.${domain}`))) return null;
  const path = /^\/questions\/([1-9]\d{0,15})(?:\/|$)/.exec(url.pathname);
  return path ? { host, id: path[1] } : null;
}

/**
 * Pure. What only its owner can fix goes last, whatever it is and however much it hurts: a third party cannot
 * build it away. Otherwise a need nobody covers goes first, and a broken or expensive app the person could
 * simply replace goes last. Anything unknown counts as unclassified, which is medium, and an undecided solver
 * counts as a third party: what is not known is not hidden.
 */
export function researchPriority(nature: unknown, captive: unknown, solver?: unknown): ResearchPriority {
  if (solver === 'owner_only') return 'low';
  // Advice among options that exist, or a tool well-known tools already are: nothing is missing (2026-11-16).
  if (nature === 'covered') return 'low';
  const held = captive === true;
  if (nature === 'unmet_need') return 'high';
  if (nature === 'missing_feature') return held ? 'high' : 'medium';
  if (nature === 'app_defect' || nature === 'pricing') return held ? 'medium' : 'low';
  return 'medium';
}

/** How a pair of problems is named whatever the order: the owner's «Separar» is remembered by pair. */
export const mergePairKey = (a: string, b: string): string => a < b ? `${a}|${b}` : `${b}|${a}`;

/** Rejected input: the caller sent something invalid. The message is safe to show to the owner. */
export class SignalInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SignalInputError';
  }
}
