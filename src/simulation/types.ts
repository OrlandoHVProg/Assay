import type { EnvironmentState } from './environment.ts';
import type { SignalSource, SourceGrade } from '../signals/types.ts';

export type ActionKind = 'rest' | 'eat' | 'work' | 'travel' | 'talk' | 'calendar' | 'note' | 'shop' | 'leisure' | 'wait' | 'reflect' | 'web_search' | 'consult';
export type SimulationAction = {
  kind: ActionKind;
  minutes: number;
  targetId?: string;
  destination?: string;
  content?: string;
  payload?: Record<string, unknown>;
};
export type Memory = { id: string; eventId: string; kind: 'initial' | 'observed' | 'received' | 'reflection'; text: string; simTime: number };
export type LearningSource = {title:string;url:string};
export const WEB_SEARCH_FITS = ['fits', 'partial', 'no_fit_in_sources', 'inconclusive'] as const;
export type WebSearchFit = typeof WEB_SEARCH_FITS[number];
export type ExternalActionInput = {actionId:string;action:SimulationAction;context:Record<string,unknown>;simTime:number};
export type ExternalActionResult = {
  kind:'web_search'|'consult';summary:string;sources:LearningSource[];costUsd:number;mentorId?:string;
  confidence?:'consulted_sources'|'unverified'|'fictional_advice';
  webFit?:WebSearchFit;
};
export type ExternalActionProvider = (input:ExternalActionInput)=>Promise<ExternalActionResult>;
export type KnowledgeEntry = ExternalActionResult & {id:string;eventId:string;query:string;simTime:number};
export type PendingDecision = {
  id:string;agentId:string;simTime:number;action?:SimulationAction;
  externalStatus?:'uncertain'|'retry_approved'|'completed';externalResult?:ExternalActionResult;externalError?:string;
};
export type Commitment = { id: string; title: string; startAt: number; endAt: number; participantIds: string[]; location: string; status: 'scheduled' | 'cancelled' | 'completed' | 'missed'; attendance?: 'attended' | 'missed'; attendedMinutes?: number; attendanceEventId?: string };
export type Message = { id: string; fromId: string; toId: string; text: string; simTime: number; read: boolean };
export type Expense = { id: string; creatorId: string; participantIds: string[]; amountCents: number; description: string; simTime: number };
export type Activity = { id: string; title: string; participantIds: string[]; startAt: number; location: string; status: 'scheduled' | 'cancelled' | 'completed' | 'missed' };
export type ToolExecution = { ok: boolean; summary: string; agentIds: string[]; data?: Record<string, unknown> };
export type ToolDescription = { id: string; name: string; description: string; kind: string; verified: boolean; simulation: boolean; limitations: string[]; [key: string]: unknown };
export type Place = { id: string; name: string; kind: 'home' | 'public'; description: string; openHour: number; closeHour: number };
export type Resident = {
  id: string; name: string; age: number; household: string; occupation: string; bio: string; origin: string;
  fictional: true; personality: string[]; goals: string[]; interests: string[]; knownTools: string[];
  location: string; activity: string; energy: number; hunger: number; social: number; moneyCents: number;
  memories: Memory[]; relationships: Record<string, number>; inbox: Message[]; commitments: Commitment[];
  knowledge?:KnowledgeEntry[];
  lastWebSearchAt?:number;lastConsultAt?:number;
  claudeDecisionCooldownUntil?: number;
  notes: {id: string; text: string; simTime: number}[];
  shoppingList: {id: string; name: string; productId?: string; quantity: number; done: boolean; cancelled?: boolean}[];
  nextDecisionAt: number; busyUntil: number;
  workLocation: string; workStart: number; workEnd: number; workDays: number[];
  hourlyPayCents: number; pantryMeals: number;
  activeAction: { id: string; kind: ActionKind; source?: 'local' | 'claude'; startAt: number; endAt: number; destination?: string; incomeCents?: number } | null;
};
export type WorldEvent = {
  id: string; simTime: number; realTime: number; title: string; description: string;
  source: 'initial' | 'local' | 'claude' | 'intervention'; agentIds: string[];
  kind?: string; actionId?: string; action?: SimulationAction; outcome?: 'applied' | 'rejected';
  interventionKind?: 'event' | 'tool' | 'question'; issueKey?: string; directEvidence?: boolean;
  toolId?: string; data?: Record<string, unknown>;
};
/**
 * A literal quote of a real person kept on a real-signal card. Mirrors
 * SignalEvidence in src/signals/types.ts; declared here so the simulation
 * types do not depend on the signals module.
 */
export type OpportunitySignalEvidence = {
  id: string; source: SignalSource; url: string; originKey: string;
  quote: string; verification: 'verbatim' | 'cited'; problem: string; currentTool: string; failureMode: string;
  publishedAt?: number;
  rawItemId?: string; sourceGrade?: SourceGrade;
  kind?: 'complaint' | 'request' | 'workaround'; who?: string; workaround?: string;
  frequency?: 'daily' | 'weekly' | 'monthly' | 'occasional' | 'unknown'; intensity?: 1 | 2 | 3 | 4 | 5;
};
export type StageStatus = 'building' | 'ready' | 'failed';
/** Owner observations stay separate from external citations, model reports and approvals. */
type Observation = {
  id: string; createdAt: number; researchRevision?: string; evidenceIds: string[]; note: string;
};
export type ContrastTest = Observation & {
  tool: string; criterion: string; context: string; outcome: 'covered' | 'gap' | 'inconclusive' | 'waiting';
  sourceUrl: string; researchQuestion: string; sameTask?: boolean;
};
export type InterviewNote = Observation & {
  reviewedAt: number; reviewNumber: number; slot: number; profile: string; commitment: string;
  replacesId?: string; response?: 'accepted' | 'declined' | 'pending' | 'unknown';
};
export type DismissalComparison = Observation & {
  outcome: 'contradicts' | 'confirms' | 'inconclusive'; reason: string;
  dismissedAt?: number; signalsUpdatedAt?: number; newSignalsSinceDismissal: number;
  reference?: Pick<OpportunitySignalEvidence, 'id' | 'quote' | 'url'>;
};
export type TaskFocus = { hypothesisId: string; task: string; evidenceIds: string[]; evidenceHash: string };
export type TaskHypothesis = {
  id: string; createdAt: number; updatedAt: number; archived: boolean;
  task: string; question: string; alternative?: string; limitation?: string;
  solution: string; test: string; evidenceIds: string[];
  report?: Record<string, unknown>; reportRevision?: string; researchError?: string;
  history?: { report: Record<string, unknown>; reportRevision: string }[];
};
export type Opportunity = {
  id: string; title: string; problem: string;
  status: 'observing' | 'candidate' | 'researching' | 'researched' | 'dismissed';
  // Real-signal cards keep agentIds and evidenceIds empty: no resident lived them.
  agentIds: string[]; evidenceIds: string[]; createdAt: number; updatedAt: number;
  confidenceLabel: 'Hipótesis sintética' | 'Señal real'; synthetic: boolean; limitations: string[];
  issueKey?: string; resolved?: boolean; counterEvidenceIds?: string[];
  provenance?: {initial: boolean; intervention: boolean; execution: boolean; realSignal?: boolean};
  /** Real signal: verified quotes (up to 30), ids of every signal behind the card, and its cluster and niche. */
  signalEvidence?: OpportunitySignalEvidence[]; signalIds?: string[]; clusterId?: string; nicheId?: string;
  /**
   * Real signal: what kind of problem its cluster is (null = not classified), whether the person has no
   * alternative, who can solve it (null = nobody has decided), and the priority derived from the three.
   * Cards stored before 2026-11-14 lack all of them and count as medium until the next run or an owner
   * correction syncs them; those stored before 2026-11-15 lack `solver`, which reads as undecided.
   */
  signalNature?: 'app_defect' | 'pricing' | 'missing_feature' | 'unmet_need' | 'covered' | null; captive?: boolean;
  solver?: 'third_party' | 'owner_only' | null;
  researchPriority?: 'high' | 'medium' | 'low';
  research?: Record<string, unknown>;
  business?: (ReturnType<typeof import('../../public/economics.js').evaluateBusiness> & {
    taskId: string; basis: string; savedAt: number;
  })[];
  hypotheses?: TaskHypothesis[]; researchingHypothesisId?: string;
  /** Idea stage (src/idea.ts): the app concept, the state of its job and its last error. */
  idea?: Record<string, unknown>; ideaStatus?: StageStatus; ideaError?: string | null;
  researchRevision?: string; ideaRevision?: string; ideaResearchRevision?: string; ideaStale?: boolean;
  labIdeaRevision?: string; labStale?: boolean; prototypeIdeaRevision?: string; prototypeStale?: boolean;
  interviewReview?: { ready: boolean; note: string; reviewedAt: number; researchRevision?: string; evidenceIds: string[]; taskEvidenceIds?: string[]; stale?: boolean };
  findings?: (Observation & { dimension: string; outcome: 'positive' | 'negative' | 'uncertain'; quoteId?: string })[];
  contrastReviews?: (Observation & { testId: string })[];
  interviewDecisions?: (Observation & { noteIds: string[]; outcome: 'continue' | 'reframe' | 'stop' })[];
  contrastTests?: ContrastTest[]; interviewNotes?: InterviewNote[]; researchQuestion?: string;
  dismissalComparison?: DismissalComparison; dismissalComparisons?: DismissalComparison[];
  /** Reversible cross-references only. Never pool origins, spend or research. */
  relatedIds?: string[];
  /** Lab stage (src/lab.ts): the synthetic rehearsal of the idea, the state of its job and its last error. */
  lab?: Record<string, unknown>; labStatus?: StageStatus; labError?: string | null;
  /**
   * Neighbourhood stage (src/neighborhood.ts): what the fictional residents answered about a real problem and the
   * searches that came out of it, the state of its job and its last error. Never evidence.
   */
  neighborhood?: Record<string, unknown>; neighborhoodStatus?: StageStatus; neighborhoodError?: string | null;
  /** Research answered "resolved". The card stays open until the owner dismisses or keeps it. */
  resolutionSuggested?: boolean;
  /**
   * Real signal: when the ficha was born, the comparison found it is the same problem as a ficha already decided.
   * Born dismissed when that one was dismissed; marked and left out of automatic research when it was researched.
   */
  similarTo?: { id: string; title: string; decision: 'dismissed' | 'researched'; reason: string };
  [key: string]: unknown;
};
export type WorldState = {
  id: string; version: 1; city: 'Puerto Claro'; timeZone: 'Europe/Madrid'; simTime: number; speed: number;
  environment?: EnvironmentState;
  status: 'running' | 'paused' | 'budget_paused'; mode: 'local' | 'claude'; pauseReason: string | null;
  agents: Resident[]; events: WorldEvent[]; opportunities: Opportunity[];
  stats: { decisions: number; conversations: number; actions: number; rejectedActions: number; elapsedSimMinutes: number; [key: string]: number };
  toolCatalog: ToolDescription[]; places: Place[]; toolExecutions: Record<string, ToolExecution>;
  sharedExpenses: Expense[]; activities: Activity[];
  appliedActions: Record<string, string>; sequence: number;
  pendingDecision: PendingDecision | null;
};
export type WorldStorage = {loadWorld<T>(): T | null; saveWorld(value: unknown): void};
export type DecisionProvider = (context: Record<string, unknown>) => Promise<unknown>;
