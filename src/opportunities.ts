import { conflictingTest, distinctOrigins, interviewEvidence, interviewRound, publicationWindows } from '../public/validation.js';
import { availableReviewEvidence } from './opportunity-review.ts';
import { citationConcern } from './research-evidence.ts';
import { currentFocus, focusOf } from './task-focus.ts';
import { MIN_INDEPENDENT_SIGNALS, researchPriority } from './signals/types.ts';
import type { ResearchPriority } from './signals/types.ts';

type Case = {
 title?: unknown; problem?: unknown; nicheId?: unknown;
 evidenceIds?: string[]; counterEvidenceIds?: string[]; reviewHistory?: unknown; status?: unknown; resolved?: boolean;
 diagnosticOnly?: boolean; research?: any; researchError?: unknown; researchAttemptedAt?: number;
 autoResearchAttemptedAt?: number; manualResearchOnly?: boolean; reviewRequired?: unknown;
 provenance?: unknown; signalEvidence?: unknown; idea?: unknown; ideaStale?: unknown;
 researchRevision?: unknown; ideaResearchRevision?: unknown; interviewReview?: unknown; contrastTests?: unknown; findings?: unknown; hypotheses?: unknown; business?: unknown;
 signalNature?: unknown; captive?: unknown; solver?: unknown; researchPriority?: unknown; promotedBy?: unknown;
};
type Evidence = { id: string; source?: string; kind?: string; outcome?: string };

const QUOTE_VERIFICATIONS = ['verbatim', 'cited'];

function plainObject(value: unknown): value is Record<string, unknown> {
 return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Real-signal cards come from quotes of real people; only the explicit provenance mark counts. */
export function isRealSignal(opportunity: { provenance?: unknown } | null | undefined): boolean {
 return plainObject(opportunity) && plainObject(opportunity.provenance) && opportunity.provenance.realSignal === true;
}

/** Quotes the server verified as literal text from a source. The model is never the source of a quote. */
export function verifiedSignalEvidence(opportunity: { signalEvidence?: unknown }): Record<string, unknown>[] {
 return (Array.isArray(opportunity.signalEvidence) ? opportunity.signalEvidence : []).filter((item): item is Record<string, unknown> =>
  plainObject(item) && QUOTE_VERIFICATIONS.includes(item.verification as string) && typeof item.quote === 'string' && item.quote.trim().length > 0);
}

export function researchBlockReason(opportunity: Case, events: Evidence[]): string | null {
 if(opportunity.diagnosticOnly)return 'Esta señal solo describe un límite del simulador, no una necesidad de producto.';
 if(opportunity.resolved||opportunity.status==='dismissed')return 'La señal está resuelta o descartada.';
 if(isRealSignal(opportunity)) {
  return verifiedSignalEvidence(opportunity).some(item=>externalUrl(item.url))?null:'Falta al menos una cita real con enlace a su fuente.';
 }
 const ids=new Set(opportunity.evidenceIds||[]);
 const evidence=[...new Map(events.filter(event=>ids.has(event.id)).map(event=>[event.id,event])).values()];
 const lived=evidence.filter(event=>['local','claude'].includes(event.source||'')&&event.outcome!=='rejected'
  &&(event.outcome==='applied'||['conversation','reflection','completion','tool','action','attendance'].includes(event.kind||'')));
 if(lived.length<2)return 'Faltan al menos dos experiencias ejecutadas que describan una necesidad. Los rechazos y límites del simulador no bastan.';
 return null;
}

function externalUrl(value: unknown): boolean {
 if(typeof value!=='string'||value.length>4096)return false;
 try {const url=new URL(value);return ['https:','http:'].includes(url.protocol)&&!url.username&&!url.password;}
 catch{return false;}
}

function hasExternalSource(research: any): boolean {
 return Array.isArray(research?.sources)&&research.sources.some((source:any)=>externalUrl(source?.url));
}

export function linkedEvidenceOrigins(opportunity: Case): number {
 return distinctOrigins(verifiedSignalEvidence(opportunity).filter(item=>externalUrl(item.url)));
}

/** A review covers all linked evidence for the researched task, even if the owner selects fewer quotes. */
export function interviewEvidenceIds(card: Case): string[] {
 return interviewEvidence(card).filter(item => item.url).map(item => item.id);
}

export function interviewEvidenceOrigins(card: Case): number {
 return linkedEvidenceOrigins({ signalEvidence: interviewEvidence(card) });
}

/** Validate the owner's selection against the actual quotes. Keep canonical order for retries. */
export function taskEvidenceSelection(card: Case, ids: unknown): string[] | null {
 if (!Array.isArray(ids) || ids.length < MIN_INDEPENDENT_SIGNALS || !ids.every(id => typeof id === 'string' && id)) return null;
 const chosen = new Set(ids);
 if (chosen.size !== ids.length || !currentFocus(card)) return null;
 const evidence = verifiedSignalEvidence({ signalEvidence: interviewEvidence(card) }).filter(item => chosen.has(item.id)
  && externalUrl(item.url) && typeof item.originKey === 'string' && item.originKey.trim());
 const selected = evidence.map(item => String(item.id));
 if (selected.length !== ids.length || new Set(selected).size !== ids.length
  || linkedEvidenceOrigins({ signalEvidence: evidence }) < MIN_INDEPENDENT_SIGNALS) return null;
 return selected;
}

export function supportsResearchVerdict(opportunity: Case, kind: 'covered'|'gap'): boolean {
 const report=opportunity.research;
 const evidence=report?.decisiveEvidence;
 const focus=focusOf(opportunity);
 return report?.assessment==='supported'&&plainObject(evidence)&&evidence.kind===kind&&externalUrl(evidence.url)
  &&typeof evidence.quote==='string'&&evidence.quote.trim().length>=20
  &&typeof evidence.criterion==='string'&&Boolean(evidence.criterion.trim())
  &&currentFocus(opportunity)
  &&!citationConcern(kind,evidence.quote,evidence.criterion,evidence.quote,focus ? {title:focus.task,problem:focus.task} : opportunity)
  &&Array.isArray(report.sources)&&report.sources.some((source:any)=>source?.url===evidence.url)
  &&(kind==='gap'||(typeof evidence.alternative==='string'&&Array.isArray(report.alternatives)
    &&report.alternatives.some((item:any)=>item?.sourceVerified===true&&item.url===evidence.url&&item.name===evidence.alternative)));
}

function ideaIsCurrent(opportunity: Case): boolean {
 return opportunity.ideaStale!==true
  &&(typeof opportunity.researchRevision!=='string'||opportunity.ideaResearchRevision===opportunity.researchRevision);
}

// Said instead of the generic reason when the report itself answered that no independent product can solve the problem.
const OWNER_ONLY_BLOCK='La investigación concluye que solo lo arregla su dueño: un producto independiente no lo quita.';
// Said when the problem of the card is classified as one only its owner can fix, whatever its report recommended:
// a report from before that classification may still say «explore». The owner's own correction lifts it.
const OWNER_ONLY_SOLVER_BLOCK='El problema está marcado como «Solo lo arregla su dueño». Si no es así, corrige su clasificación en Señales.';

/** The idea stage turns a researched problem into an app concept; it needs a report worth exploring. */
function validationBlock(opportunity: Case, review = false): string | null {
 if (!isRealSignal(opportunity)) return null;
 if (conflictingTest(opportunity)) return 'Revisa la contradicción entre tu prueba y el criterio del informe.';
 if (!currentFocus(opportunity)) return 'Las citas de la tarea han cambiado. Revisa la selección y vuelve a investigar la hipótesis.';
 if (review) return null;
 const round = interviewRound(opportunity).summary;
 if (round.completed === 5 && round.decision !== 'continue') {
  if (round.decision === 'stop') return 'Has decidido parar. Revisa el descarte o cambia la decisión.';
  if (round.decision === 'reframe') return 'Reformula la tarea y comprueba la nueva hipótesis antes de seguir.';
  return 'Decide cómo seguir tras las cinco conversaciones.';
 }
 return null;
}

export function ideaBlockReason(opportunity: Case, reviewingInterviews = false): string | null {
 if(opportunity.diagnosticOnly||opportunity.resolved||opportunity.status==='dismissed')return 'La señal está resuelta, descartada o corresponde a un límite del simulador.';
 if(opportunity.reviewRequired)return 'La señal se ha reabierto con nueva evidencia: revisa su investigación antes de generar una idea.';
 const conflict=validationBlock(opportunity,reviewingInterviews);
 if(conflict)return conflict;
 if(opportunity.solver==='owner_only')return OWNER_ONLY_SOLVER_BLOCK;
 if(!opportunity.research)return 'Investiga primero la necesidad y sus alternativas.';
 if(opportunity.research.recommendation!=='explore')return opportunity.research.addressable===false?OWNER_ONLY_BLOCK:'La investigación no recomienda explorar: hay una solución existente o falta evidencia.';
 if(isRealSignal(opportunity)&&!supportsResearchVerdict(opportunity,'gap'))return 'Falta una cita decisiva que respalde el hueco en la investigación.';
 if(!hasExternalSource(opportunity.research))return 'Faltan fuentes externas consultadas en la investigación antes de generar una idea.';
 if(opportunity.status!=='researched')return 'La investigación todavía no está lista para generar una idea.';
 return null;
}

/** A stored rehearsal can be read even when the evidence or idea changed. A new one uses the current idea. */
export function labBlockReason(opportunity: Case): string | null {
 if(opportunity.diagnosticOnly||opportunity.resolved||opportunity.status==='dismissed')return 'La señal está resuelta, descartada o corresponde a un límite del simulador.';
 if(!plainObject(opportunity.idea))return 'Genera primero la idea: el laboratorio ensaya un concepto concreto.';
 if(opportunity.reviewRequired)return 'Revisa la investigación antes de volver a ensayar la idea.';
 if(plainObject(opportunity.idea.routes)&&!['process','tool','product'].includes(String(opportunity.idea.selection)))return 'Elige una propuesta antes de ensayarla.';
 if(!ideaIsCurrent(opportunity))return 'Actualiza la idea con el informe vigente antes de ensayarla.';
 if(isRealSignal(opportunity))return ideaBlockReason(opportunity);
 return null;
}

/**
 * Asking the neighbourhood (src/neighborhood.ts) only makes sense for a problem real people told: a synthetic
 * hypothesis already came from it. It needs no research and no idea, and it never unlocks either.
 */
export function neighborhoodBlockReason(opportunity: Case): string | null {
 if(!isRealSignal(opportunity))return 'Al barrio solo se le pregunta por fichas de señal real: una hipótesis sintética ya salió de él.';
 if(opportunity.resolved||opportunity.status==='dismissed')return 'La ficha está descartada. Reábrela antes de preguntar al barrio.';
 return null;
}

export function prototypeBlockReason(opportunity: Case): string | null {
 const conflict=validationBlock(opportunity);
 if(conflict)return conflict;
 if(opportunity.diagnosticOnly||opportunity.resolved||opportunity.status==='dismissed')return 'La señal está resuelta, descartada o corresponde a un límite del simulador.';
 if(opportunity.reviewRequired)return 'La señal se ha reabierto con nueva evidencia: revisa su investigación antes de encargar otro prototipo.';
 if(opportunity.solver==='owner_only')return OWNER_ONLY_SOLVER_BLOCK;
 if(!opportunity.research)return 'Investiga primero la necesidad y sus alternativas.';
 if(opportunity.research.recommendation!=='explore')return opportunity.research.addressable===false?OWNER_ONLY_BLOCK:'La investigación no recomienda explorar un prototipo: hay una solución existente o falta evidencia.';
 if(isRealSignal(opportunity)&&!supportsResearchVerdict(opportunity,'gap'))return 'Falta una cita decisiva que respalde el hueco en la investigación.';
 if(!hasExternalSource(opportunity.research))return 'Faltan fuentes externas consultadas en la investigación antes de encargar un prototipo.';
 if(opportunity.status!=='researched')return 'La investigación todavía no está lista para encargar un prototipo.';
 if(!plainObject(opportunity.idea))return 'Genera primero la idea: el prototipo se encarga a partir de ella.';
 if(!ideaIsCurrent(opportunity))return 'Actualiza la idea con el informe vigente antes de encargar un prototipo.';
 if(opportunity.idea.routes && opportunity.idea.selection==='process')return 'Has elegido un proceso sin app. Ensáyalo con las personas que hacen la tarea.';
 if(opportunity.idea.routes && !['tool','product'].includes(String(opportunity.idea.selection)))return 'Elige una herramienta o un producto antes de encargar un prototipo.';
 return null;
}

/** Eligibility for a human decision, separate from a model recommendation. */
export function interviewReviewBlockedReason(opportunity: Case): string | null {
 if(!isRealSignal(opportunity))return 'Solo se pueden preparar entrevistas sobre señales reales.';
 const blocked=ideaBlockReason(opportunity,true);
 if(blocked)return blocked;
 if(interviewEvidenceOrigins(opportunity)<MIN_INDEPENDENT_SIGNALS)return `Faltan ${MIN_INDEPENDENT_SIGNALS} orígenes distintos con cita y enlace.`;
 return null;
}

export function activeHypothesisCount(opportunity: Case): number {
 return Array.isArray(opportunity.hypotheses)
  ? opportunity.hypotheses.filter(item => plainObject(item) && item.archived !== true).length : 0;
}

function hasManualWork(opportunity: Case): boolean {
 return (Array.isArray(opportunity.contrastTests)&&opportunity.contrastTests.length>0)
  || (Array.isArray(opportunity.findings)&&opportunity.findings.length>0)
  || (Array.isArray(opportunity.business)&&opportunity.business.length>0)
  || activeHypothesisCount(opportunity)>0;
}

function untouchedCandidate(opportunity: Case): boolean {
 return opportunity.status==='candidate'&&!opportunity.manualResearchOnly&&!opportunity.reviewRequired&&!opportunity.interviewReview&&!opportunity.research&&!opportunity.researchError
  &&!opportunity.researchAttemptedAt&&!opportunity.autoResearchAttemptedAt&&!hasManualWork(opportunity);
}

/**
 * A real-signal ficha the screening may still decide on (src/signals/coverage.ts): open, never researched or sent to
 * research, never promoted, reviewed or kept by the owner. Whatever the owner did, the screening leaves alone.
 */
export function screenableSignalCard(opportunity: Case): boolean {
 const history=Array.isArray(opportunity.reviewHistory)?opportunity.reviewHistory:[];
 return isRealSignal(opportunity)&&untouchedCandidate(opportunity)&&opportunity.promotedBy!=='owner'
  &&!history.some(entry=>plainObject(entry)&&entry.actor==='observer');
}

/**
 * A real-signal ficha the rules may dismiss, the rule of priority and the rule of research alike: anything that is
 * not already dismissed, being researched or building a stage, unless the owner promoted it by hand, reopened it or
 * kept it against a suggestion. Research does not protect it: what only its owner can fix, or what tools already
 * solve, is not an opportunity whatever a report says.
 */
export function ruleScreenable(opportunity: Case & { ideaStatus?: unknown; labStatus?: unknown; neighborhoodStatus?: unknown; prototypeStatus?: unknown }): boolean {
 const history=Array.isArray(opportunity.reviewHistory)?opportunity.reviewHistory:[];
 return isRealSignal(opportunity)&&['candidate','observing','researched'].includes(String(opportunity.status))&&opportunity.promotedBy!=='owner'
  &&!hasManualWork(opportunity)
  &&![opportunity.ideaStatus,opportunity.labStatus,opportunity.neighborhoodStatus,opportunity.prototypeStatus].includes('building')
  &&!history.some(entry=>plainObject(entry)&&entry.actor==='observer'&&['reopen','resolution_kept','interview_review'].includes(String(entry.kind)));
}

/**
 * Why the screening dismissed a ficha, while that dismissal is the last thing that happened to it: `coverage`, the
 * tools that exist already solve it; `priority`, its priority is low; `research`, its report closed it (see
 * researchClosure). Null for anything else, the owner's included.
 */
export function screenedOut(opportunity: Case): 'coverage' | 'priority' | 'research' | null {
 if(!isRealSignal(opportunity)||opportunity.status!=='dismissed'||!Array.isArray(opportunity.reviewHistory))return null;
 const last=opportunity.reviewHistory[opportunity.reviewHistory.length-1];
 return plainObject(last)&&last.kind==='dismiss'&&last.actor==='system'&&['coverage','priority','research'].includes(String(last.rule))?last.rule as 'coverage'|'priority'|'research':null;
}

/**
 * A real-signal report only closes automatically when a cited fragment supports a specific alternative.
 * Historical closures and owner decisions stay in their history.
 */
export function researchClosure(opportunity: Case): 'resolved' | null {
 return isRealSignal(opportunity)&&opportunity.research?.recommendation==='resolved'&&supportsResearchVerdict(opportunity,'covered')?'resolved':null;
}

// Neighbourhood auto-research only. Real-signal cards are excluded so the
// simulation tick never spends on them; their opt-in path is canAutoInvestigateSignal.
export function canAutoInvestigate(opportunity: Case, events: Evidence[]): boolean {
 return !isRealSignal(opportunity)&&untouchedCandidate(opportunity)&&!researchBlockReason(opportunity,events);
}

/**
 * Priority of a real-signal card, always derived from its nature, its captive mark and who can solve it;
 * the stored researchPriority is only a copy for the panel. A card saved before the nature filter has
 * none of the fields and counts as medium until its problem is classified; one saved before the solver
 * existed has no solver, which counts as a third party.
 */
export function signalResearchPriority(opportunity: Case | null | undefined): ResearchPriority {
 return plainObject(opportunity)?researchPriority(opportunity.signalNature,opportunity.captive,opportunity.solver):'medium';
}

/**
 * One automatic attempt for a new real-signal candidate, used by the opt-in autoResearch of a signal run.
 * Never a low-priority card: a broken or expensive app, or a problem only its owner can fix, is investigated only when the owner asks.
 */
export function canAutoInvestigateSignal(opportunity: Case): boolean {
 return isRealSignal(opportunity)&&untouchedCandidate(opportunity)&&!researchBlockReason(opportunity,[])&&signalResearchPriority(opportunity)!=='low';
}

const PRIORITY_RANK: Readonly<Record<ResearchPriority, number>> = Object.freeze({high:0,medium:1,low:2});

function evidenceOrigins(opportunity: Case): number {
 return linkedEvidenceOrigins(opportunity);
}

/**
 * Pure: the cards autoResearch may take, in the order it takes them. High priority first, then
 * medium; within each, recent corroboration, then distinct demand, then the one backed by more independent
 * origins. Ties keep the given order. `originsOf` lets the server use the stored count of the cluster
 * instead of the quotes on the card. `demandOf` counts distinct origins with a request or workaround.
 * `allWindows` supplies the full time distribution if the evidence on the card was truncated.
 */
export function rankAutoResearchSignals<T extends Case>(opportunities: readonly T[], originsOf: (opportunity: T) => number = evidenceOrigins,
 demandOf: (opportunity: T) => number = () => 0, now = Date.now(),
 allWindows?: (opportunity: T) => [number, number][] | undefined): T[] {
 // Priority still wins. Within it, prefer corroboration over a single recent
 // complaint. Undated testimony is retained, never dated from its ingestion.
 const freshness = (card: T) => {
  const windows = allWindows?.(card) ?? publicationWindows(verifiedSignalEvidence(card).filter(item => externalUrl(item.url)), now).windows;
  const index = windows.findIndex(([, origins]) => origins >= MIN_INDEPENDENT_SIGNALS);
  return index < 0 ? windows.length : index;
 };
 const count=(opportunity:T)=>{const value=Number(originsOf(opportunity));return Number.isFinite(value)&&value>0?value:evidenceOrigins(opportunity);};
 const demand=(opportunity:T)=>{const value=Number(demandOf(opportunity));return Number.isFinite(value)&&value>0?value:0;};
 return opportunities.filter(opportunity=>canAutoInvestigateSignal(opportunity))
  .map((opportunity,index)=>({opportunity,index,rank:PRIORITY_RANK[signalResearchPriority(opportunity)],freshness:freshness(opportunity),demand:demand(opportunity),origins:count(opportunity)}))
  .sort((a,b)=>a.rank-b.rank||a.freshness-b.freshness||b.demand-a.demand||b.origins-a.origins||a.index-b.index).map(entry=>entry.opportunity);
}

export function opportunityEligibility(opportunity: Case,events: Evidence[]) {
 const researchBlockedReason=researchBlockReason(opportunity,events);
 const prototypeBlockedReason=prototypeBlockReason(opportunity);
 const ideaBlockedReason=ideaBlockReason(opportunity);
 const labBlockedReason=labBlockReason(opportunity);
 const neighborhoodBlockedReason=neighborhoodBlockReason(opportunity);
 const real=isRealSignal(opportunity);
 const interviewBlocked=real?interviewReviewBlockedReason(opportunity):null;
 return {canInvestigate:researchBlockedReason===null,canPrototype:prototypeBlockedReason===null,
  canIdea:ideaBlockedReason===null,canLab:labBlockedReason===null,canAskNeighborhood:neighborhoodBlockedReason===null,
  researchBlockedReason,prototypeBlockedReason,ideaBlockedReason,labBlockedReason,neighborhoodBlockedReason,
  canDismiss:opportunity.status!=='dismissed',canReopen:opportunity.status==='dismissed',
  ...(real?{canReviewInterviews:interviewBlocked===null,interviewReviewBlockedReason:interviewBlocked,verifiedEvidenceOrigins:interviewEvidenceOrigins(opportunity)}:{}),
  // Simulator events are not evidence for a card built from real quotes.
  newEvidenceIds:real?[]:availableReviewEvidence(opportunity,events).map(event=>event.id)};
}
