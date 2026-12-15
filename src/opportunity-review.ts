import type { Opportunity } from './simulation/types.ts';

export type OpportunityReviewInput={action:'dismiss'|'reopen';reason:string;evidenceIds?:string[];evidenceNote?:string;sourceUrl?:string};
type Reviewable={evidenceIds?:string[];counterEvidenceIds?:string[];reviewHistory?:unknown};
type ReviewEvent={id:string;source?:string;kind?:string;outcome?:string;simTime?:number;agentIds?:string[]};
type ReviewClock={realTime:number;simTime:number};
const EXECUTED_KINDS=new Set(['conversation','reflection','completion','tool','action','attendance','learning']);
const record=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value)&&[Object.prototype,null].includes(Object.getPrototypeOf(value));
const historyOf=(value:unknown):unknown[]=>Array.isArray(value)?value:value===undefined?[]:[value];
const normalizeNote=(value:string)=>value.normalize('NFKC').trim().replace(/\s+/g,' ').toLocaleLowerCase('es');

function reviewedIds(opportunity:Reviewable):Set<string> {
 const used=new Set([...(opportunity.evidenceIds??[]),...(opportunity.counterEvidenceIds??[])]);
 for(const entry of historyOf(opportunity.reviewHistory)) {
  if(!record(entry))continue;
  for(const key of ['evidenceIds','newEvidenceIds','evidenceIdsSnapshot','counterEvidenceIdsSnapshot']) {
   const ids=entry[key];if(Array.isArray(ids))for(const id of ids)if(typeof id==='string')used.add(id);
  }
 }
 return used;
}

function eligibleEvidence<E extends ReviewEvent>(opportunity:Reviewable,events:E[]):E[] {
 const used=reviewedIds(opportunity);
 const unique=new Map((Array.isArray(events)?events:[]).filter(event=>event&&typeof event.id==='string'&&event.id.trim()).map(event=>[event.id,event]));
 return [...unique.values()].filter(event=>!used.has(event.id)&&['local','claude'].includes(event.source??'')&&event.outcome!=='rejected'&&(event.outcome==='applied'||EXECUTED_KINDS.has(event.kind??'')));
}

/** "New" means not previously linked to this case; no real-world validation is implied. */
export function availableReviewEvidence<E extends ReviewEvent>(opportunity:Reviewable,events:E[]):E[] {
 return eligibleEvidence(opportunity,events).map((event,index)=>({event,index}))
  .sort((a,b)=>((Number.isFinite(b.event.simTime)?b.event.simTime!:Number.NEGATIVE_INFINITY)-(Number.isFinite(a.event.simTime)?a.event.simTime!:Number.NEGATIVE_INFINITY))||b.index-a.index)
  .slice(0,30).map(entry=>structuredClone(entry.event));
}

function requiredText(value:unknown,label:string,min:number,max:number):string {
 if(typeof value!=='string'||value.length>max||value.trim().length<min)throw new Error(`${label}: escribe entre ${min} y ${max} caracteres.`);
 return value.trim();
}

function reviewUrl(value:unknown):string|undefined {
 if(value===undefined||value==='')return undefined;
 if(typeof value!=='string'||value.length>4096)throw new Error('La fuente debe ser una URL HTTP o HTTPS válida.');
 let url:URL;try{url=new URL(value.trim());}catch{throw new Error('La fuente debe ser una URL HTTP o HTTPS válida.');}
 if(!['http:','https:'].includes(url.protocol)||url.username||url.password)throw new Error('La fuente debe ser HTTP o HTTPS y no contener credenciales.');
 return url.href;
}

/** Validate a whole transition before returning a new case; the caller owns persistence. */
export function buildOpportunityReview(opportunity:Opportunity,events:ReviewEvent[],input:unknown,clock:ReviewClock):Opportunity {
 if(!record(input)||!['dismiss','reopen'].includes(String(input.action)))throw new Error('Revisión de oportunidad no válida.');
 const action=input.action as 'dismiss'|'reopen',reason=requiredText(input.reason,'Motivo',3,2000);
 if(!Number.isFinite(clock.realTime)||!Number.isFinite(clock.simTime)||!Number.isFinite(new Date(clock.realTime).getTime())||!Number.isFinite(new Date(clock.simTime).getTime()))throw new Error('La revisión necesita fechas válidas del servidor.');
 const evidenceIds=input.evidenceIds===undefined?[]:input.evidenceIds;
 if(!Array.isArray(evidenceIds)||evidenceIds.length>10||evidenceIds.some(id=>typeof id!=='string'||!id.trim()||id.length>200)||new Set(evidenceIds).size!==evidenceIds.length)throw new Error('Selecciona hasta diez acontecimientos distintos.');
 const suppliedNote=input.evidenceNote===undefined||input.evidenceNote===''?undefined:requiredText(input.evidenceNote,'Evidencia nueva',10,4000);
 const sourceUrl=reviewUrl(input.sourceUrl);
 const previousHistory=historyOf(opportunity.reviewHistory);
 const entry:Record<string,unknown>={kind:action,reason,actor:'observer',realTime:clock.realTime,simTime:clock.simTime,previousStatus:opportunity.status,evidenceIdsSnapshot:[...opportunity.evidenceIds],counterEvidenceIdsSnapshot:[...(opportunity.counterEvidenceIds??[])]};
 let evidenceNote=suppliedNote;
 let selected:ReviewEvent[]=[];
 if(action==='dismiss') {
  if(opportunity.status==='dismissed')throw new Error('La oportunidad ya está descartada.');
 } else {
  if(opportunity.status!=='dismissed')throw new Error('Solo se puede reabrir una oportunidad descartada.');
  if(evidenceIds.length) {
   const available=new Map(eligibleEvidence(opportunity,events).map(event=>[event.id,event]));
   if(evidenceIds.some(id=>!available.has(id)))throw new Error('La evidencia debe contener acontecimientos ejecutados nuevos para esta ficha; no se aceptan rechazos, condiciones iniciales ni intervenciones.');
   selected=evidenceIds.map(id=>available.get(id)!);
  } else evidenceNote=evidenceNote??requiredText(reason,'Evidencia nueva',10,4000);
  if(evidenceNote) {
   const normalized=normalizeNote(evidenceNote);
   if(previousHistory.some(previous=>record(previous)&&typeof previous.evidenceNote==='string'&&normalizeNote(previous.evidenceNote)===normalized))throw new Error('Esta observación ya se utilizó para reabrir la ficha; aporta evidencia diferente.');
   entry.evidenceNote=evidenceNote;entry.evidenceNoteNormalized=normalized;
  }
  entry.evidenceIds=[...evidenceIds];entry.evidenceType=evidenceIds.length?'simulation_events':'manual_note';entry.humanValidated=false;
  if(sourceUrl)entry.sourceUrl=sourceUrl;
  for(const [key,snapshot]of [['research','researchSnapshot'],['researchError','researchErrorSnapshot'],['prototype','prototypeSnapshot'],['prototypeError','prototypeErrorSnapshot']] as const) {
   if(opportunity[key]!==undefined)entry[snapshot]=structuredClone(opportunity[key]);
  }
 }
 const next=structuredClone(opportunity);
 next.reviewHistory=[...structuredClone(previousHistory),entry];next.updatedAt=clock.simTime;next.resolved=false;
 if(action==='dismiss') {
  next.status='dismissed';next.dismissalReason=reason;next.dismissedAt=clock.realTime;
 } else {
  next.status='observing';next.diagnosticOnly=false;next.dismissalReason=null;next.reopenedAt=clock.realTime;
  next.reviewRequired=true;next.manualResearchOnly=true;
  next.researchReviewRequired=Boolean(opportunity.research);next.prototypeReviewRequired=Boolean(opportunity.prototype);next.prototypeStale=Boolean(opportunity.prototype);
  if(opportunity.idea)next.ideaStale=true;
  if(opportunity.lab)next.labStale=true;
  if(opportunity.interviewReview)next.interviewReview={...opportunity.interviewReview,stale:true};
  next.evidenceIds=[...new Set([...opportunity.evidenceIds,...evidenceIds])];
  next.agentIds=[...new Set([...opportunity.agentIds,...selected.flatMap(event=>event.agentIds??[])])];
 }
 return next;
}
