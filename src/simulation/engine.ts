import { createWorld } from './seed.ts';
import { executeTool, PRODUCT_CATALOG } from './tools.ts';
import { COUNCIL_MENTORS, getMentor } from '../council.ts';
import { buildOpportunityReview } from '../opportunity-review.ts';
import { environmentAt, environmentTransitions, minutesUntilCivilTime, serviceAt, temporarilyClosed } from './environment.ts';
import type { EnvironmentTransition } from './environment.ts';
import { WEB_SEARCH_FITS } from './types.ts';
import type { ActionKind, DecisionProvider, ExternalActionProvider, ExternalActionResult, Opportunity, Resident, SimulationAction, WorldEvent, WorldState, WorldStorage } from './types.ts';

const MINUTE = 60_000;
const MAX_WALL_GAP = 15_000;
export const CLAUDE_DECISION_COOLDOWN_MS = 60 * MINUTE;
export const SIMULATION_TICK_MS = 3_000;
export const ACTION_KINDS: readonly ActionKind[] = ['rest','eat','work','travel','talk','calendar','note','shop','leisure','wait','reflect','web_search','consult'];
const LEARNING_COOLDOWNS={web_search:24*60*MINUTE,consult:6*60*MINUTE};
const OUTDOOR_PLACES = new Set(['parque', 'plaza']);
const LATE_RESIDENTS = new Set(['dani', 'diego', 'tania']);
const bedtimeMinute = (actor: Resident) => actor.age >= 65 ? 22 * 60 + 15 : LATE_RESIDENTS.has(actor.id) ? 24 * 60 + 20 : 23 * 60 + 15;
// `label` is what the resident is offered and does, in the infinitive; `doing` is how the panel says it is doing it.
type Hobby = { label: string; doing: string; place: string; minutes: number; quiet?: boolean; service?: 'electricity' | 'water' };
type LeisureOption = { label: string; locationId: string; minutes: number };
const HOBBIES: Record<string, Hobby[]> = {
  dibujo: [{ label: 'Bocetar en su cuaderno', doing: 'Bocetando en su cuaderno', place: 'home', minutes: 30, quiet: true }, { label: 'Dibujar en el parque', doing: 'Dibujando en el parque', place: 'parque', minutes: 35 }],
  senderismo: [{ label: 'Dar un paseo por el río', doing: 'Dando un paseo por el río', place: 'parque', minutes: 40 }, { label: 'Planear una ruta a pie', doing: 'Planeando una ruta a pie', place: 'home', minutes: 20, quiet: true }],
  cocina: [{ label: 'Practicar una receta', doing: 'Practicando una receta', place: 'home', minutes: 35, service: 'water' }, { label: 'Apuntar ideas para cocinar', doing: 'Apuntando ideas para cocinar', place: 'home', minutes: 20, quiet: true }],
  cine: [{ label: 'Ver una película', doing: 'Viendo una película', place: 'home', minutes: 90, quiet: true, service: 'electricity' }],
  lectura: [{ label: 'Leer un capítulo', doing: 'Leyendo un capítulo', place: 'home', minutes: 30, quiet: true }, { label: 'Leer en la biblioteca', doing: 'Leyendo en la biblioteca', place: 'centrocivico', minutes: 40 }],
  ciclismo: [{ label: 'Dar una vuelta en bici', doing: 'Dando una vuelta en bici', place: 'parque', minutes: 30 }, { label: 'Planear un recorrido en bici', doing: 'Planeando un recorrido en bici', place: 'home', minutes: 20, quiet: true }],
  música: [{ label: 'Practicar un instrumento', doing: 'Practicando un instrumento', place: 'home', minutes: 25 }, { label: 'Repasar una partitura', doing: 'Repasando una partitura', place: 'home', minutes: 20, quiet: true }],
  baloncesto: [{ label: 'Practicar manejo del balón', doing: 'Practicando manejo del balón', place: 'parque', minutes: 30 }],
  cerámica: [{ label: 'Dibujar un diseño de cerámica', doing: 'Dibujando un diseño de cerámica', place: 'home', minutes: 30, quiet: true }, { label: 'Practicar un diseño de cerámica', doing: 'Practicando un diseño de cerámica', place: 'centrocivico', minutes: 45 }],
  fotografía: [{ label: 'Ordenar fotografías', doing: 'Ordenando fotografías', place: 'home', minutes: 35, quiet: true }, { label: 'Buscar motivos para fotografiar', doing: 'Buscando motivos para fotografiar', place: 'plaza', minutes: 25 }],
  paseos: [{ label: 'Pasear junto al río', doing: 'Paseando junto al río', place: 'parque', minutes: 30 }],
  'historia local': [{ label: 'Consultar una lectura de historia local', doing: 'Consultando una lectura de historia local', place: 'centrocivico', minutes: 35 }, { label: 'Repasar apuntes de historia local', doing: 'Repasando apuntes de historia local', place: 'home', minutes: 25, quiet: true }],
  reparación: [{ label: 'Revisar un objeto pendiente de reparar', doing: 'Revisando un objeto pendiente de reparar', place: 'home', minutes: 30 }],
  ajedrez: [{ label: 'Resolver un problema de ajedrez', doing: 'Resolviendo un problema de ajedrez', place: 'home', minutes: 25, quiet: true }, { label: 'Repasar una partida de ajedrez', doing: 'Repasando una partida de ajedrez', place: 'cafe', minutes: 30 }],
  jardinería: [{ label: 'Cuidar las plantas', doing: 'Cuidando las plantas', place: 'home', minutes: 20, service: 'water' }, { label: 'Observar las plantas del parque', doing: 'Observando las plantas del parque', place: 'parque', minutes: 25 }],
  carrera: [{ label: 'Correr junto al río', doing: 'Corriendo junto al río', place: 'parque', minutes: 30 }, { label: 'Hacer ejercicios de movilidad', doing: 'Haciendo ejercicios de movilidad', place: 'home', minutes: 20, quiet: true }],
  idiomas: [{ label: 'Repasar vocabulario', doing: 'Repasando vocabulario', place: 'home', minutes: 25, quiet: true }, { label: 'Leer un texto en otro idioma', doing: 'Leyendo un texto en otro idioma', place: 'cafe', minutes: 30 }],
  bicicletas: [{ label: 'Revisar la bicicleta', doing: 'Revisando la bicicleta', place: 'home', minutes: 25 }, { label: 'Dar una vuelta en bici', doing: 'Dando una vuelta en bici', place: 'parque', minutes: 30 }],
  teatro: [{ label: 'Ensayar un texto', doing: 'Ensayando un texto', place: 'centrocivico', minutes: 40 }, { label: 'Leer una escena de teatro', doing: 'Leyendo una escena de teatro', place: 'home', minutes: 25, quiet: true }],
  tecnología: [{ label: 'Practicar un ejercicio técnico', doing: 'Practicando un ejercicio técnico', place: 'home', minutes: 35, quiet: true, service: 'electricity' }],
  escalada: [{ label: 'Preparar su próxima sesión de escalada', doing: 'Preparando su próxima sesión de escalada', place: 'home', minutes: 20, quiet: true }],
  videojuegos: [{ label: 'Jugar una partida', doing: 'Jugando una partida', place: 'home', minutes: 35, quiet: true, service: 'electricity' }],
};
/**
 * What each interest looks like while it is being done, for when a resident takes leisure without naming it or names
 * only the interest: `doing` for the panel, in the gerund like every other activity; `phrase` for the log («dedica
 * 30 minutos a correr»). An interest that is not here is «Tiempo libre», never its key.
 */
const INTEREST_ACTIVITIES: Record<string, { doing: string; phrase: string }> = {
  dibujo: { doing: 'Dibujando', phrase: 'dibujar' },
  senderismo: { doing: 'Haciendo senderismo', phrase: 'hacer senderismo' },
  cocina: { doing: 'Cocinando', phrase: 'cocinar' },
  cine: { doing: 'Viendo una película', phrase: 'ver una película' },
  lectura: { doing: 'Leyendo', phrase: 'leer' },
  ciclismo: { doing: 'Montando en bici', phrase: 'montar en bici' },
  música: { doing: 'Tocando música', phrase: 'tocar música' },
  baloncesto: { doing: 'Jugando al baloncesto', phrase: 'jugar al baloncesto' },
  cerámica: { doing: 'Haciendo cerámica', phrase: 'hacer cerámica' },
  fotografía: { doing: 'Haciendo fotos', phrase: 'hacer fotos' },
  paseos: { doing: 'Paseando', phrase: 'pasear' },
  'historia local': { doing: 'Leyendo historia local', phrase: 'leer historia local' },
  reparación: { doing: 'Reparando cosas', phrase: 'reparar cosas' },
  ajedrez: { doing: 'Jugando al ajedrez', phrase: 'jugar al ajedrez' },
  jardinería: { doing: 'Cuidando el jardín', phrase: 'cuidar el jardín' },
  carrera: { doing: 'Saliendo a correr', phrase: 'correr' },
  idiomas: { doing: 'Estudiando idiomas', phrase: 'estudiar idiomas' },
  bicicletas: { doing: 'Revisando la bici', phrase: 'revisar la bici' },
  teatro: { doing: 'Ensayando teatro', phrase: 'ensayar teatro' },
  tecnología: { doing: 'Practicando con la tecnología', phrase: 'practicar con la tecnología' },
  escalada: { doing: 'Preparando la escalada', phrase: 'preparar la escalada' },
  videojuegos: { doing: 'Jugando a videojuegos', phrase: 'jugar a videojuegos' },
};
// Leisure the engine proposes beyond the hobbies: an encounter of the neighbourhood and a quiet pause.
const LEISURE_DOINGS = new Map<string, string>([
  ...Object.values(HOBBIES).flat().map(hobby => [hobby.label.toLocaleLowerCase('es'), hobby.doing] as [string, string]),
  ['pasar por el encuentro vecinal', 'Pasando por el encuentro vecinal'],
  ['tomarse una pausa tranquila', 'Tomándose una pausa tranquila'],
]);
const lowerFirst = (value: string) => value.charAt(0).toLocaleLowerCase('es') + value.slice(1);
/** A resident's own words as an activity: no closing punctuation and at most 80 characters. */
const ownWords = (value: string) => {
  const bare = value.replace(/[\s.;:,]+$/u, '');
  return bare.length > 80 ? `${bare.slice(0, 79).trimEnd()}…` : bare;
};
/**
 * How a leisure action reads: `doing` for the activity of the resident and `what` for the log, after «dedica N minutos
 * a». Without content it is the first interest; content that is an interest or a known option maps to its words, in
 * the gerund. A scheduled commitment is said by its title («En «Taller del barrio»») and a resident's own sentence by
 * its own words, capitalised, in the activity and in the log: neither is ever a key, and the title of the event keeps
 * what was actually done. Nothing unmapped ever shows a key.
 */
function leisureWords(resident: Resident, content: string | undefined): { doing: string; what: string } {
  const own = (content ?? '').replace(/\s+/g, ' ').trim(), key = own.toLocaleLowerCase('es');
  const interest = (name: string | undefined) => name && Object.hasOwn(INTEREST_ACTIVITIES, name.toLocaleLowerCase('es')) ? INTEREST_ACTIVITIES[name.toLocaleLowerCase('es')] : null;
  if (!own) {
    const first = interest(resident.interests[0]);
    return first ? { doing: first.doing, what: first.phrase } : { doing: 'Tiempo libre', what: 'su tiempo libre' };
  }
  if (resident.commitments.some(commitment => commitment.status === 'scheduled' && commitment.title.replace(/\s+/g, ' ').trim().toLocaleLowerCase('es') === key)) {
    return { doing: `En «${ownWords(own)}»`, what: `«${own}»` };
  }
  if (resident.interests.some(name => name.toLocaleLowerCase('es') === key) || Object.hasOwn(INTEREST_ACTIVITIES, key)) {
    const named = interest(own);
    return named ? { doing: named.doing, what: named.phrase } : { doing: 'Tiempo libre', what: 'su tiempo libre' };
  }
  const known = LEISURE_DOINGS.get(key);
  if (known) return { doing: known, what: lowerFirst(own) };
  // The fallback option for an interest without hobbies names that interest: it is said as free time.
  if (/^dedicar un rato a /u.test(key)) return { doing: 'Tiempo libre', what: 'su tiempo libre' };
  const words = ownWords(own);
  return { doing: words.charAt(0).toLocaleUpperCase('es') + words.slice(1), what: `«${own}»` };
}
const externalKind=(action:SimulationAction)=>action.kind==='web_search'||action.kind==='consult';
const bound = (value: number) => Math.min(100, Math.max(0,value));
const home = (a: Resident) => `hogar-${a.household.toLowerCase()}`;
const maxRestMinutes = (resident: Resident) => resident.location === home(resident) ? 480 : 30;
const availableToTalk = (resident: Resident) => !resident.activeAction || !['rest', 'work', 'travel'].includes(resident.activeAction.kind);
const CITY_TIME = new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Madrid',hour:'2-digit',minute:'2-digit',weekday:'short',hourCycle:'h23'});
function cityClock(at:number):{hour:number;day:number} {
  const parts=Object.fromEntries(CITY_TIME.formatToParts(at).map(p=>[p.type,p.value]));
  return {hour:Number(parts.hour)+Number(parts.minute)/60,day:['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].indexOf(parts.weekday)};
}
const hour = (at:number) => cityClock(at).hour;
const text = (value: unknown, max = 2000): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= max;
const plain = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value) && [Object.prototype,null].includes(Object.getPrototypeOf(value));
// The question the server asks about a real card restates a problem real people told. A resident keeps that
// it was asked and never what it said: neither the memory nor what the resident is shown when deciding or
// learning carries the problem. What residents do next reaches the observer, and a hypothesis grown from the
// restated problem would be a synthetic copy of the real one.
const asksForCard = (event: WorldEvent): boolean => event.source === 'intervention' && event.data?.neighborhoodAsk === true;
const CARD_ASK_TITLE = 'Pregunta sobre una ficha real';
const CARD_ASK_MEMORY = 'Me preguntaron por un problema de una ficha real y ya respondí.';

export type DecisionFormatFailure = 'json' | 'envelope' | 'payload' | 'conflicting_payload' | 'empty_content' | 'invalid_content' | 'incomplete';

/** The provider settled the turn, but its response could not be used as a decision. */
export class SettledDecisionFormatError extends Error {
  readonly reason: DecisionFormatFailure;

  constructor(reason: DecisionFormatFailure = 'json') {
    super('La respuesta de Claude no contenía una decisión utilizable. Su consumo ya está registrado.');
    this.name = 'SettledDecisionFormatError';
    this.reason = reason;
  }
}

/** The model proposes a bounded action; the engine remains the authority for all effects. */
export function validateAction(value: unknown): SimulationAction {
  if (!plain(value) || !ACTION_KINDS.includes(value.kind as ActionKind)) throw new Error('Tipo de acción no permitido.');
  if (!Number.isSafeInteger(value.minutes) || (value.minutes as number)<1 || (value.minutes as number)>480) throw new Error('La duración debe ser de 1 a 480 minutos enteros.');
  if (value.kind !== 'rest' && (value.minutes as number)>120) throw new Error('Esta acción no puede durar más de dos horas.');
  if (value.targetId !== undefined && !text(value.targetId,80)) throw new Error('Destinatario no válido.');
  if (value.destination !== undefined && !text(value.destination,80)) throw new Error('Destino no válido.');
  if (value.content !== undefined && !text(value.content,3000)) throw new Error('Contenido no válido.');
  if (value.payload !== undefined && (!plain(value.payload) || JSON.stringify(value.payload).length>16000)) throw new Error('Datos de acción no válidos.');
  if(value.kind==='web_search'||value.kind==='consult') {
    const payload=value.payload as Record<string,unknown>|undefined;
    if((value.minutes as number)<5||(value.minutes as number)>60)throw new Error('Aprender necesita de 5 a 60 minutos simulados.');
    if(!payload||!text(payload.query,400)||payload.query.trim().length<3)throw new Error('La pregunta de aprendizaje debe tener entre 3 y 400 caracteres.');
    if(value.kind==='consult'&&!getMentor(payload.mentorId))throw new Error('Selecciona un mentor conocido del consejo.');
  }
  return {kind:value.kind as ActionKind,minutes:value.minutes as number,
    ...(value.targetId ? {targetId:value.targetId as string}:{}),...(value.destination ? {destination:value.destination as string}:{}),
    ...(value.content ? {content:(value.content as string).trim()}:{}),...(value.payload ? {payload:structuredClone(value.payload as Record<string,unknown>)}:{})};
}

export class SimulationEngine {
  private storage: WorldStorage;
  private world: WorldState;
  private clock: () => number;
  private lastWallNow: number;
  private previousTickWorkMs = 0;
  private provider: DecisionProvider | null;
  private externalProvider:ExternalActionProvider|null=null;
  private queue: Promise<unknown> = Promise.resolve();
  private persistedRevision = 0;

  constructor(storage: WorldStorage, options: {now?:()=>number;decisionProvider?:DecisionProvider} = {}) {
    this.storage=storage; this.clock=options.now ?? Date.now; this.provider=options.decisionProvider ?? null;
    const saved=storage.loadWorld<WorldState>();
    if (saved && saved.version !== 1) throw new Error('Versión de mundo no compatible; conserva una copia antes de migrar.');
    this.world=saved ?? createWorld(this.clock());
    const initializedEnvironment = !this.world.environment;
    this.world.environment ??= environmentAt(this.world.simTime);
    // A restart deliberately discards unavailable wall time; no historical actions are replayed.
    this.lastWallNow=this.clock();
    const retiredArtifacts=saved?this.retireRuleArtifacts():false;
    const wordedLeisure=saved?this.wordStoredLeisure():false;
    const pending=this.world.pendingDecision;
    const pendingActor=pending&&this.world.agents.find(resident=>resident.id===pending.agentId);
    const uncertain=pending?.externalStatus==='uncertain'&&!pending.externalResult;
    const localCooldown=pending&&pending.simTime<(pendingActor?.claudeDecisionCooldownUntil??0);
    const unconfirmedDecision=this.world.mode==='claude'&&pending&&!pending.action&&!pending.externalResult&&!localCooldown;
    const needsDecisionRecovery=unconfirmedDecision&&(this.world.status==='running'||!this.world.pauseReason);
    if(uncertain) {
      if(this.world.status!=='budget_paused')this.world.status='paused';
      this.world.pauseReason='Aprendizaje externo de resultado incierto: revisa su consumo antes de reanudar explícitamente. No se repetirá automáticamente.';
    } else if(needsDecisionRecovery) {
      if(this.world.status!=='budget_paused')this.world.status='paused';
      this.world.pauseReason=`Decisión pendiente de ${pendingActor?.name??'habitante'} con resultado incierto tras la interrupción: revisa su consumo y reanuda explícitamente. No se repetirá automáticamente.`;
    }
    if (!saved||initializedEnvironment||retiredArtifacts||wordedLeisure||uncertain||needsDecisionRecovery) this.persist();
  }

  /**
   * A world saved before leisure was worded can still hold an interest's bare key as what someone is doing
   * («carrera»): it reads as the interest's gerund from the first load. Past events keep their text; they are history.
   */
  private wordStoredLeisure():boolean {
    let changed=false;
    for(const resident of this.world.agents) {
      const key=String(resident.activity??'').trim().toLocaleLowerCase('es');
      if(!Object.hasOwn(INTEREST_ACTIVITIES,key))continue;
      resident.activity=INTEREST_ACTIVITIES[key].doing;changed=true;
    }
    return changed;
  }

  getState(): WorldState { return structuredClone(this.world); }
  /** Read a small projection without cloning unrelated history. The caller must only read the input. */
  project<T>(select: (world: Readonly<WorldState>) => T): T { return structuredClone(select(this.world)); }
  get revision(): number { return this.persistedRevision; }
  setDecisionProvider(fn: DecisionProvider | null): void {
    if (fn !== null && typeof fn !== 'function') throw new Error('Proveedor de decisiones no válido.');
    this.provider=fn;
  }
  setExternalActionProvider(fn:ExternalActionProvider|null):void {
    if(fn!==null&&typeof fn!=='function')throw new Error('Proveedor de aprendizaje no válido.');
    this.externalProvider=fn;
  }
  private persist(): void { this.storage.saveWorld(this.world); this.persistedRevision++; }
  /** Earlier versions promoted validator refusals by count; retain them as diagnostics. */
  private retireRuleArtifacts():boolean {
    let changed=false;
    const events=new Map(this.world.events.map(event=>[event.id,event]));
    for(const opportunity of this.world.opportunities) {
      const manualReview=Array.isArray(opportunity.reviewHistory)&&opportunity.reviewHistory.some(entry=>plain(entry)&&entry.actor==='observer'&&['dismiss','reopen'].includes(String(entry.kind)));
      if(manualReview)continue;
      if(opportunity.diagnosticOnly||opportunity.semanticKey||!opportunity.issueKey||opportunity.issueKey.startsWith('narrative:'))continue;
      const generatedTitle=opportunity.title==='Examinar la coordinación de compromisos'||opportunity.title.startsWith('Examinar una fricción cotidiana: ');
      if(!generatedTitle||!opportunity.evidenceIds.length||!opportunity.evidenceIds.every(id=>events.get(id)?.outcome==='rejected'))continue;
      const reason='Artefacto del simulador: esta ficha se creó contando acciones rechazadas por sus reglas. Esos diagnósticos no demuestran una necesidad de mercado ni una carencia de aplicaciones existentes.';
      const previousReview=opportunity.reviewHistory;
      opportunity.reviewHistory=[...(Array.isArray(previousReview)?previousReview:previousReview===undefined?[]:[previousReview]),{kind:'simulator_artifact',simTime:this.world.simTime,previousStatus:opportunity.status,reason}];
      opportunity.status='dismissed';opportunity.resolved=false;opportunity.diagnosticOnly=true;
      opportunity.dismissalReason=reason;opportunity.updatedAt=this.world.simTime;changed=true;
    }
    return changed;
  }
  private nextLearningAt(actor:Resident,kind:'web_search'|'consult'):number {
    const recorded=kind==='web_search'?actor.lastWebSearchAt:actor.lastConsultAt;
    const known=(actor.knowledge??[]).filter(entry=>entry.kind===kind&&Number.isFinite(entry.simTime)).map(entry=>entry.simTime);
    if(typeof recorded==='number'&&Number.isFinite(recorded))known.push(recorded);
    return known.length?Math.max(...known)+LEARNING_COOLDOWNS[kind]:0;
  }
  private externalActionIssue(actor:Resident,action:SimulationAction):string|null {
    if(!externalKind(action))return null;
    if(this.world.mode!=='claude'||!this.externalProvider)return 'El aprendizaje externo no está habilitado; no se realizó ninguna consulta.';
    const kind=action.kind as 'web_search'|'consult';
    if(this.world.simTime<this.nextLearningAt(actor,kind))return kind==='web_search'?'Espera 24 horas simuladas entre búsquedas de una misma persona.':'Espera 6 horas simuladas entre consultas al consejo de una misma persona.';
    if(actor.busyUntil>this.world.simTime)return 'La persona sigue ocupada con una acción anterior.';
    return null;
  }
  private validateLearningResult(value:unknown,action:SimulationAction):ExternalActionResult {
    if(!plain(value)||value.kind!==action.kind||!text(value.summary,4000)||!Array.isArray(value.sources)||value.sources.length>8||typeof value.costUsd!=='number'||!Number.isFinite(value.costUsd)||value.costUsd<0)throw new Error('El aprendizaje externo no devolvió un resultado verificable; revisa su consumo antes de reintentar.');
    const sources=value.sources.map(source=>{
      if(!plain(source)||!text(source.title,500)||!text(source.url,4096))throw new Error('El aprendizaje devolvió una referencia no válida.');
      let url:URL;try{url=new URL(source.url);}catch{throw new Error('El aprendizaje devolvió una URL no válida.');}
      if(!['https:','http:'].includes(url.protocol)||url.username||url.password)throw new Error('El aprendizaje devolvió una URL no permitida.');
      return {title:source.title.trim(),url:url.href};
    });
    if(action.kind==='consult'&&value.mentorId!==action.payload?.mentorId)throw new Error('La respuesta no corresponde al mentor consultado.');
    if(value.confidence!==undefined&&!['consulted_sources','unverified','fictional_advice'].includes(String(value.confidence)))throw new Error('El aprendizaje no identifica la procedencia de su respuesta.');
    const webFit = action.kind === 'web_search' && value.webFit !== undefined
      ? (sources.length && WEB_SEARCH_FITS.find(fit => fit === value.webFit)) || 'inconclusive' : undefined;
    return {kind:action.kind as 'web_search'|'consult',summary:value.summary.trim(),sources,costUsd:value.costUsd,
      ...(action.kind==='consult'?{mentorId:String(action.payload?.mentorId)}:{}),
      ...(webFit ? { webFit } : {}),
      confidence:action.kind==='consult'?'fictional_advice':sources.length?'consulted_sources':'unverified'};
  }
  private pauseDecision(actor:Resident,error:unknown):void {
    const detail=error instanceof Error?error.message:'Error de proveedor';
    const code=error&&typeof error==='object'&&'code' in error?String(error.code):'';
    // Output truncation is a paid response failure, not proof of an exhausted budget.
    const budgetFailure=code!=='incomplete_response'&&/budget|presupuest|quota|limit/i.test(`${code} ${detail}`);
    this.world.status=budgetFailure?'budget_paused':'paused';
    this.world.pauseReason=`Decisión pendiente de ${actor.name}: ${detail}`;
    this.persist();
  }
  private async applyDecision(actor:Resident,value:unknown,actionId:string):Promise<WorldEvent> {
    let action:SimulationAction;
    try{action=validateAction(value);}catch{return this.apply(actor,value,actionId);}
    if(!externalKind(action)||Object.hasOwn(this.world.appliedActions,actionId)||this.externalActionIssue(actor,action))return this.apply(actor,action,actionId);
    let pending=this.world.pendingDecision;
    if(pending&&(pending.id!==actionId||pending.agentId!==actor.id))throw new Error('Hay otra decisión pendiente; no se enviará una consulta externa adicional.');
    if(!pending){pending={id:actionId,agentId:actor.id,simTime:this.world.simTime};this.world.pendingDecision=pending;}
    if(pending.action&&JSON.stringify(pending.action)!==JSON.stringify(action))throw new Error('La acción pendiente tiene otra consulta; conserva su identidad antes de reintentar.');
    if(pending.externalResult)return this.apply(actor,action,actionId,this.validateLearningResult(pending.externalResult,action));
    if(pending.externalStatus==='uncertain')throw new Error('La consulta anterior tiene resultado incierto; revisa su consumo y reanuda explícitamente antes de intentarlo otra vez.');
    pending.action=structuredClone(action);pending.externalStatus='uncertain';this.persist();
    try {
      const result=await this.externalProvider!({actionId,action:structuredClone(action),context:this.getObservation(actor.id),simTime:this.world.simTime});
      const verified=this.validateLearningResult(result,action);
      pending.externalResult=verified;pending.externalStatus='completed';this.persist();
      return this.apply(actor,action,actionId,verified);
    } catch(error) {
      pending.externalError=error instanceof Error?error.message:'No se confirmó el resultado del aprendizaje.';
      this.persist();throw error;
    }
  }
  private serial<T>(fn:()=>T|Promise<T>): Promise<T> {
    const operation=this.queue.then(fn); this.queue=operation.catch(()=>undefined); return operation;
  }
  /** Queue calls to synchronous public mutations such as control, intervene and updateOpportunity.
   * Do not call tick/act/mutate here: they already enter the same queue. */
  serialOperation<T>(fn:()=>T|Promise<T>):Promise<T> { return this.serial(async()=>{const result=await fn();this.persist();return structuredClone(result);}); }
  /** Pure draft mutation: the callback must only change its supplied world. */
  mutate<T>(fn:(world:WorldState)=>T|Promise<T>): Promise<T> {
    return this.serial(async()=>{
      const draft=structuredClone(this.world); const result=await fn(draft);
      if (draft.simTime !== this.world.simTime) draft.environment = environmentAt(draft.simTime);
      this.world=draft; this.persist(); return structuredClone(result);
    });
  }

  control(input:{action:'pause'|'resume'|'speed'|'mode';speed?:number;mode?:'local'|'claude'}):void {
    if (!input || !['pause','resume','speed','mode'].includes(input.action)) throw new Error('Control desconocido.');
    if (input.action==='speed') {
      if (!Number.isFinite(input.speed) || input.speed!<1 || input.speed!>48) throw new Error('La velocidad debe estar entre 1× y 48×.');
      this.world.speed=input.speed!;
    } else if (input.action==='mode') {
      if (!['local','claude'].includes(input.mode!)) throw new Error('Modo desconocido.');
      if (input.mode==='claude' && !this.provider) throw new Error('Configura un proveedor de Claude antes de activar este modo.');
      this.world.mode=input.mode!;
    } else if (input.action==='pause') { this.world.status='paused';this.world.pauseReason='Pausa del observador'; }
    else {
      if (this.world.mode==='claude' && !this.provider) throw new Error('Falta el proveedor de Claude para reanudar.');
      this.world.status='running';this.world.pauseReason=null;
      if(this.world.pendingDecision?.externalStatus==='uncertain'&&!this.world.pendingDecision.externalResult)this.world.pendingDecision.externalStatus='retry_approved';
    }
    this.lastWallNow=this.clock();
    this.previousTickWorkMs=0;
    this.persist();
  }

  getObservation(agentId:string):Record<string,unknown> {
    const a=this.find(agentId);
    const environment = this.world.environment!;
    const electricityHere = serviceAt(environment, a.location, 'electricity');
    const workMinutes = this.scheduledWorkMinutes(a);
    const canWork = workMinutes > 0 && a.busyUntil <= this.world.simTime && a.energy >= 15 && electricityHere;
    const knownPeople=this.world.agents.filter(b=>b.id!==a.id && Object.hasOwn(a.relationships,b.id));
    const nearby=knownPeople.filter(b=>b.location===a.location);
    const inPersonTargetIds = nearby.filter(availableToTalk).map(person => person.id);
    const knowsMessages = a.knownTools.includes('messages');
    const messageRecipientIds = knowsMessages ? knownPeople.filter(person => person.knownTools.includes('messages')).map(person => person.id) : [];
    const noteAction = {
      kind:'note', minutes:'1..30', messageReadIds: [] as string[],
      requires: knowsMessages
        ? 'Para una nota, usa content. Para leer un mensaje, usa payload con toolId messages, operation read y messageId exacto de messageReadIds. Para gastos o actividades, usa la herramienta y operación conocidas con sus datos.'
        : 'Para una nota, usa content. Para gastos o actividades, usa la herramienta y operación conocidas con sus datos.',
    };
    const restMinutes = maxRestMinutes(a);
    const shoppingList = a.shoppingList.filter(item => !item.done && !item.cancelled).slice(0, 10);
    const buyItemIds = a.location === 'mercado' && this.open('mercado') ? shoppingList.slice(0, 6).filter(item => {
      const product = PRODUCT_CATALOG.find(entry => entry.id === item.productId);
      return product && Number.isSafeInteger(item.quantity) && item.quantity >= 1 && item.quantity <= 99
        && a.moneyCents >= product.unitPriceCents * item.quantity;
    }).map(item => item.id) : [];
    const clip=(value:string,max=400)=>value.length>max?`${value.slice(0,max-1)}…`:value;
    const commitments=a.commitments.filter(c=>c.status==='scheduled'&&c.endAt>=this.world.simTime)
      .sort((x,y)=>x.startAt-y.startAt).slice(0,8)
      .map(c=>({...c,title:clip(c.title,120),participantIds:c.participantIds.slice(0,16)}));
    const learningEnabled=this.world.mode==='claude'&&Boolean(this.externalProvider);
    const recentKnowledge=(a.knowledge??[]).slice(-6).map(entry=>({id:entry.id,eventId:entry.eventId,kind:entry.kind,query:clip(entry.query,200),summary:clip(entry.summary,600),simTime:entry.simTime,confidence:entry.confidence,mentorId:entry.mentorId,...(entry.webFit ? { webFit: entry.webFit } : {}),sources:entry.sources.slice(0,3).map(source=>({title:clip(source.title,100),url:clip(source.url,512)}))}));
    const recentReflections = a.memories.filter(memory => memory.kind === 'reflection'
      && memory.simTime >= this.world.simTime - 24 * 60 * MINUTE && memory.simTime <= this.world.simTime)
      .slice(-2).map(({ eventId, text, simTime }) => ({ eventId, text: clip(text, 280), simTime }));
    const context={simulation:'Comunidad ficticia; estados y experiencias sintéticos. Reloj civil de la ciudad en Europe/Madrid.',
      environment: { ...structuredClone(environment), availableHere: { electricity: electricityHere, water: serviceAt(environment, a.location, 'water') } },
      leisureOptions: this.availableLeisure(a).slice(0, 6),
      simulationLimits:{webSearch:learningEnabled,consult:learningEnabled,realApps:false,
        tools:learningEnabled?'Solo puedes ejecutar los adaptadores genéricos locales que conoces. Puedes buscar información y consultar al consejo mediante las acciones disponibles, sin instalar ni conectar aplicaciones reales.':'Solo puedes ejecutar los adaptadores genéricos locales que conoces. No hay acceso a aplicaciones reales ni a búsquedas web.',
        evidenceRule:'Los rechazos de validación son diagnósticos de las reglas del simulador. No demuestran carencias de aplicaciones existentes ni necesidades de mercado.'},
      availableCouncil:learningEnabled?COUNCIL_MENTORS.map(mentor=>({id:mentor.id,name:mentor.name,role:mentor.role,method:mentor.method,biases:mentor.biases,fictional:true})):[],
      recentKnowledge, recentReflections,
      learningAvailability:{webSearchNextAt:this.nextLearningAt(a,'web_search'),consultNextAt:this.nextLearningAt(a,'consult'),cooldownSimHours:{web_search:24,consult:6}},
      decisionId:this.world.pendingDecision?.agentId===a.id ? this.world.pendingDecision.id : null,
      simTime:this.world.simTime,city:this.world.city,timeZone:this.world.timeZone,
      resident:{id:a.id,name:a.name,age:a.age,household:a.household,occupation:clip(a.occupation,160),bio:clip(a.bio),origin:clip(a.origin,100),
        personality:a.personality.slice(0,8).map(v=>clip(v,80)),goals:a.goals.slice(0,6).map(v=>clip(v,160)),interests:a.interests.slice(0,8).map(v=>clip(v,80)),
        knownTools:a.knownTools.slice(0,12),location:a.location,activity:clip(a.activity,160),energy:a.energy,hunger:a.hunger,social:a.social,moneyCents:a.moneyCents,
        workLocation:a.workLocation,workStart:a.workStart,workEnd:a.workEnd,workDays:a.workDays,hourlyPayCents:a.hourlyPayCents,pantryMeals:a.pantryMeals,
        busyUntil:a.busyUntil,nextDecisionAt:a.nextDecisionAt,commitments,
        inbox:[...a.inbox.filter(m=>!m.read).slice(-6),...a.inbox.filter(m=>m.read).slice(-2)].map(m=>({...m,text:clip(m.text,350)})),
        notes:a.notes.slice(-3).map(n=>({...n,text:clip(n.text,300)})),
        shoppingList:shoppingList.map(i=>({...i,name:clip(i.name,100)}))},
      observations:this.world.events.filter(e=>e.kind!=='decision_format'&&e.kind!=='decision_unconfirmed'&&e.agentIds.includes(a.id)).slice(-8).map(e=>({id:e.id,simTime:e.simTime,title:clip(asksForCard(e)?CARD_ASK_TITLE:e.title,140),description:clip(asksForCard(e)?CARD_ASK_MEMORY:e.description,450),source:e.source,agentIds:e.agentIds.slice(0,16),kind:e.kind,outcome:e.outcome,actionId:e.actionId,actionKind:e.action?.kind})),
      memories:a.memories.slice(-8).map(m=>({...m,text:clip(m.text,450)})),
      nearbyKnownRelations:nearby.slice(0,16).map(b=>({id:b.id,name:b.name,location:b.location,activity:clip(b.activity,120),relationship:a.relationships[b.id]})),
      knownRelations:Object.keys(a.relationships).slice(0,32).flatMap(id=>{const b=this.world.agents.find(p=>p.id===id);return b?[{id,name:b.name,relationship:a.relationships[id]}]:[];}),
      accessiblePlaces:this.world.places.filter(p=>p.kind==='public'||p.id===home(a)).map(p=>({...structuredClone(p),openNow:this.open(p.id)})),
      knownTools:this.world.toolCatalog.filter(t=>a.knownTools.includes(t.id)).map(t=>structuredClone(t)),
      simulatedProducts:a.knownTools.includes('shopping')?structuredClone(PRODUCT_CATALOG):[],
      actionsAvailable: [
        {kind:'rest',minutes:`1..${restMinutes}`,maxMinutes:restMinutes,requires:'En casa para descansar más de 30 minutos.'},
        {kind:'eat',minutes:'10..60',requires:`Para usar tu despensa debes estar en tu hogar propio (${home(a)}) y tener comidas disponibles. Fuera de casa solo puedes comer estando físicamente en cafe o mercado, abiertos y con saldo suficiente; desde otro lugar debes desplazarte primero.`},
        ...(canWork ? [{kind:'work',minutes:`1..${workMinutes}`,maxMinutes:workMinutes}] : []),
        {kind:'travel',minutes:'10..120',requires:'destination de los lugares accesibles; solo hogar propio o espacio público.'},
        ...(inPersonTargetIds.length || messageRecipientIds.length ? [{
          kind:'talk',minutes:'1..60',inPersonTargetIds,messageRecipientIds,
          requires:'En persona, usa targetId de inPersonTargetIds y content. Para enviar, usa targetId de messageRecipientIds, content y payload con toolId messages y operation send.',
        }] : []),
        {kind:'calendar',minutes:'1..30',payload:{operation:'create|cancel',title:'texto',participantIds:['id conocido'],startAt:'epoch ms futuro',endAt:'epoch ms posterior',location:'id lugar'}},
        noteAction,
        ...(a.knownTools.includes('shopping') ? [{
          kind:'shop',minutes:'1..60',operations:['add',...(shoppingList.length ? ['cancel'] : []),...(buyItemIds.length ? ['buy'] : [])],buyItemIds,
          payload:{operation:'una opción de operations',productId:'id de simulatedProducts para añadir',name:'texto libre para añadir a la lista',quantity:'entero 1..99 para add',itemId:'id de buyItemIds para buy o de shoppingList para cancel'},
          requires:'Para comprar debes estar en el mercado abierto, con saldo y un artículo de buyItemIds. Si estás en otro lugar, desplázate al mercado primero. El motor fija el precio y las comidas.',
        }] : []),
        {kind:'leisure',minutes:'1..120',requires:'Interés cotidiano a elección; no implica compras ni reservas.'},
        {kind:'wait',minutes:'1..120'}, {kind:'reflect',minutes:'1..30',requires:'content es una reflexión subjetiva, no un hecho externo.'},
        ...(learningEnabled&&this.world.simTime>=this.nextLearningAt(a,'web_search')?[{kind:'web_search',minutes:'5..60',payload:{query:'pregunta concreta de 3..400 caracteres'},requires:'Una búsqueda cada 24 horas simuladas por persona. Sirve para aprender de fuentes; no instala ni usa aplicaciones reales.'}]:[]),
        ...(learningEnabled&&this.world.simTime>=this.nextLearningAt(a,'consult')?[{kind:'consult',minutes:'5..60',payload:{query:'pregunta concreta de 3..400 caracteres',mentorId:'id de availableCouncil'},requires:'Una consulta cada 6 horas simuladas por persona. El mentor es una interpretación ficticia con límites y sesgos, no una autoridad real.'}]:[]),
      ],
      instructions:'Devuelve solo {kind,minutes,targetId?,destination?,content?,payload?}. No inventes recursos, respuestas ajenas ni hechos externos. No tienes una misión comercial. Las herramientas son réplicas genéricas locales.',
      historyWindow:'Extracto reciente y acotado; el historial completo se conserva. Un texto recortado no implica que no exista información anterior.'};
    // Trim complete records, never serialized JSON, so instructions and action schemas survive.
    while(JSON.stringify(context).length>24_000) {
      if(context.observations.length>2)context.observations.shift();
      else if(context.memories.length>2)context.memories.shift();
      else if(context.recentKnowledge.length>2)context.recentKnowledge.shift();
      else if(context.resident.inbox.length>2)context.resident.inbox.shift();
      else if(context.resident.notes.length>1)context.resident.notes.shift();
      else break;
    }
    if (knowsMessages) noteAction.messageReadIds = context.resident.inbox.filter(message => !message.read).slice(-3).map(message => message.id);
    return context;
  }

  tick(now=this.clock()):Promise<void> {
    return this.serial(async()=>{
      const startedAt = this.clock();
      let ran = false;
      try {
      if (!Number.isFinite(now)) throw new Error('Reloj no válido.');
      const elapsed=now-this.lastWallNow;this.lastWallNow=Math.max(this.lastWallNow,now);
      if (this.world.status!=='running' || elapsed<0) return;
      if (elapsed>MAX_WALL_GAP) {
        this.world.status='paused';this.world.pauseReason='Interrupción del reloj: reanuda desde el último estado; no se recupera el tiempo ausente.';
        this.persist();return;
      }
      // Recover work time within one regular tick. Long waits do not build a backlog.
      const recoveredMs = Math.min(this.previousTickWorkMs, Math.max(0, SIMULATION_TICK_MS - elapsed));
      if (elapsed + recoveredMs === 0) return;
      const target=Math.floor(this.world.simTime+(elapsed+recoveredMs)*this.world.speed);
      ran = true;
      // Advance only as far as each decision boundary. A refusal never skips an unexecuted decision.
      while (this.world.status==='running') {
        const next=this.world.agents.reduce((earliest,a)=>Math.min(earliest,a.nextDecisionAt),Infinity);
        if (next>target) {this.advanceTo(target);break;}
        this.advanceTo(Math.max(this.world.simTime,next));
        const due=this.world.agents.filter(a=>a.nextDecisionAt<=this.world.simTime).sort((a,b)=>a.nextDecisionAt-b.nextDecisionAt||a.id.localeCompare(b.id));
        if (!due.length) break;
        for (const a of due) {
          if (this.world.status!=='running') break;
          if (!this.world.pendingDecision && a.nextDecisionAt>this.world.simTime) continue;
          if (!this.world.pendingDecision) {
            this.world.pendingDecision={id:this.id('decision'),agentId:a.id,simTime:this.world.simTime};this.persist();
          }
          // A persisted pending decision takes precedence over other residents after recovery.
          const pending=this.world.pendingDecision;
          const actor=this.find(pending.agentId);
          try {
            let proposed: unknown = pending.action;
            let useLocal = this.world.mode === 'local';
            if (proposed === undefined) {
              useLocal ||= pending.simTime < (actor.claudeDecisionCooldownUntil ?? 0);
              if (!useLocal) {
                if (!this.provider) throw new Error('Configura el proveedor de Claude para continuar.');
                try {
                  proposed = await this.provider(this.getObservation(actor.id));
                } catch (error) {
                  if (!(error instanceof SettledDecisionFormatError)) throw error;
                  actor.claudeDecisionCooldownUntil = pending.simTime + CLAUDE_DECISION_COOLDOWN_MS;
                  this.record({
                    title: `${actor.name} · decisión de Claude no utilizable`,
                    description: 'El turno se resuelve con reglas locales. Se conserva el consumo de Claude y se aplican reglas locales a esta persona durante una hora simulada.',
                    source: 'claude', agentIds: [actor.id], kind: 'decision_format', outcome: 'rejected', directEvidence: false,
                    actionId: pending.id, data: { actorId: actor.id, reason: error.reason },
                  });
                  useLocal = true;
                }
              }
              if (useLocal) proposed = this.localDecision(actor);
            }
            const event = useLocal
              ? this.apply(actor, proposed, pending.id, undefined, 'local')
              : await this.applyDecision(actor, proposed, pending.id);
            this.world.stats.decisions++;
            if (event.outcome==='rejected') actor.nextDecisionAt=this.world.simTime+5*MINUTE;
            this.world.pendingDecision=null;this.persist();
          } catch(error) {
            this.pauseDecision(actor,error);break;
          }
        }
      }
      this.persist();
      } finally {
        const finishedAt = this.clock();
        const workMs = finishedAt - Math.max(startedAt, now);
        this.previousTickWorkMs = ran && this.world.status === 'running' && workMs > 0 && workMs <= MAX_WALL_GAP
          ? Math.min(workMs, SIMULATION_TICK_MS)
          : 0;
        // The suspension check measures the gap since processing ended.
        this.lastWallNow=Math.max(this.lastWallNow,finishedAt);
      }
    });
  }

  /** The caller has confirmed that this pending Claude turn was already settled. */
  skipSettledDecision(id: string): WorldEvent {
    return this.closePendingDecision(id, 'decision_format');
  }

  /** Close an uncertain ordinary turn without touching its reservation or repeating it. */
  deferUnconfirmedDecision(id: string): WorldEvent {
    if (this.world.status !== 'paused') throw new Error('El barrio debe estar pausado para aplazar una decisión incierta.');
    return this.closePendingDecision(id, 'decision_unconfirmed');
  }

  private closePendingDecision(id: string, kind: 'decision_format' | 'decision_unconfirmed'): WorldEvent {
    const pending = this.world.pendingDecision;
    if (!text(id, 128) || ['__proto__', 'constructor', 'prototype'].includes(id) || !pending || pending.id !== id) {
      throw new Error('La decisión pendiente no coincide con el turno indicado.');
    }
    if (this.world.mode !== 'claude' || pending.action !== undefined || pending.externalStatus !== undefined || pending.externalResult !== undefined) {
      throw new Error('Solo se puede cerrar una decisión ordinaria de Claude sin acción registrada.');
    }
    if (Object.hasOwn(this.world.appliedActions, id)) throw new Error('El turno ya tiene un resultado registrado.');
    const actor = this.find(pending.agentId);
    const formatFailure = kind === 'decision_format';
    const event = this.record({
      title: `${actor.name} · decisión de Claude sin acción`,
      description: formatFailure
        ? 'La respuesta no contenía una decisión en JSON válido. Se conserva el consumo registrado y se cierra el turno.'
        : 'El resultado de Claude quedó sin confirmar. Se cierra el turno y la reserva sigue pendiente de conciliación.',
      source: 'claude', agentIds: [actor.id], kind, outcome: 'rejected', directEvidence: false,
      actionId: id, data: { actorId: actor.id },
    });
    this.world.appliedActions[id] = event.id;
    this.world.stats.decisions++;
    this.world.stats.rejectedActions++;
    actor.nextDecisionAt = this.world.simTime + 5 * MINUTE;
    this.world.pendingDecision = null;
    this.persist();
    return structuredClone(event);
  }

  act(agentId:string,action:unknown,actionId?:string):Promise<WorldEvent> {
    return this.serial(async()=>{
      const a=this.find(agentId);
      const id=actionId??this.id('manual-action');
      if (!text(id,128) || ['__proto__','constructor','prototype'].includes(id)) throw new Error('Identificador de acción no válido.');
      try {
        const event=await this.applyDecision(a,action,id);
        if(this.world.pendingDecision?.id===id&&this.world.pendingDecision.agentId===agentId)this.world.pendingDecision=null;
        this.persist();return structuredClone(event);
      } catch(error){this.pauseDecision(a,error);throw error;}
    });
  }

  /**
   * `link` is never read from `input`: only the server sets it, to tie the question it asks for a real card
   * (src/neighborhood.ts) to that card. The observer leaves such an event out, and the residents asked remember
   * that they were asked, not the problem: the event keeps its description for the activity log only.
   */
  intervene(input:{kind:'event'|'tool'|'question';title:string;description:string;agentIds:string[]},link?:{opportunityId:string}):WorldEvent {
    if (!input || !['event','tool','question'].includes(input.kind)||!text(input.title,180)||!text(input.description,3000)||!Array.isArray(input.agentIds)||input.agentIds.some(id=>typeof id!=='string'||!this.world.agents.some(a=>a.id===id))) throw new Error('Intervención no válida.');
    const ids=[...new Set(input.agentIds.length?input.agentIds:this.world.agents.map(a=>a.id))];
    let toolId: string | undefined;
    if (input.kind==='tool') {
      const matches=this.world.toolCatalog.filter(t=>input.title===t.id||input.title.toLowerCase()===t.name.toLowerCase());
      toolId=matches[0]?.id;
    }
    const event=this.record({title:input.title.trim(),description:input.description.trim(),source:'intervention',agentIds:ids,kind:'intervention',interventionKind:input.kind,...(toolId?{toolId}:{}),
      ...(link&&text(link.opportunityId,128)?{data:{neighborhoodAsk:true,opportunityId:link.opportunityId}}:{})});
    if (toolId) for (const id of ids) {const a=this.find(id);if (!a.knownTools.includes(toolId)) a.knownTools.push(toolId);}
    for (const id of ids) this.remember(this.find(id),event,'observed');
    this.persist();return structuredClone(event);
  }

  updateOpportunity(id:string,patch:Partial<Opportunity>):Opportunity {
    const o=this.world.opportunities.find(item=>item.id===id);if(!o) throw new Error('Oportunidad no encontrada.');
    if (!plain(patch)||patch.id&&patch.id!==id||patch.status&&!['observing','candidate','researching','researched','dismissed'].includes(patch.status)) throw new Error('Cambio de oportunidad no válido.');
    // A real-signal card keeps its label through every patch; it is decided by the stored provenance, never by the patch.
    const real=o.provenance?.realSignal===true;
    Object.assign(o,structuredClone(patch),{id:o.id,confidenceLabel:real?'Señal real':'Hipótesis sintética',synthetic:!real,updatedAt:this.world.simTime});
    this.persist();return structuredClone(o);
  }

  reviewOpportunity(id:string,input:unknown):Opportunity {
    const index=this.world.opportunities.findIndex(opportunity=>opportunity.id===id);
    if(index<0)throw new Error('Oportunidad no encontrada.');
    const next=buildOpportunityReview(this.world.opportunities[index],this.world.events,input,{realTime:this.clock(),simTime:this.world.simTime});
    this.world.opportunities[index]=next;this.persist();return structuredClone(next);
  }

  private find(id:string):Resident { const a=this.world.agents.find(a=>a.id===id);if (!a) throw new Error('Habitante no encontrado.');return a; }
  private id(prefix:string):string {return `${prefix}-${++this.world.sequence}`;}
  private record(input:Omit<WorldEvent,'id'|'simTime'|'realTime'>):WorldEvent {
    const event:WorldEvent={id:this.id('event'),simTime:this.world.simTime,realTime:this.clock(),...input};this.world.events.push(event);return event;
  }
  private remember(a:Resident,e:WorldEvent,kind:'observed'|'received'|'reflection'):void {
    const sources=e.kind==='learning'&&Array.isArray(e.data?.sources)?e.data.sources as Array<{title:string;url:string}>:[];
    const sourceNote=e.kind==='learning'?sources.length?`\nFuentes consultadas: ${sources.map(source=>`${source.title}: ${source.url}`).join(' · ')}`:'\nSin fuentes web verificadas.':'';
    a.memories.push({id:`memory:${e.id}:${a.id}`,eventId:e.id,kind,text:asksForCard(e)?CARD_ASK_MEMORY:e.description+sourceNote,simTime:e.simTime});
  }
  private open(placeId:string):boolean {
    const place = this.world.places.find(place => place.id === placeId);
    const h = hour(this.world.simTime);
    const environment = this.world.environment!;
    return Boolean(place && h >= place.openHour && h < place.closeHour && !temporarilyClosed(environment, placeId)
      && (placeId !== 'cafe' || serviceAt(environment, placeId, 'water')));
  }
  private recordEnvironment(transition: EnvironmentTransition): void {
    if (this.world.events.some(event => event.id === transition.id)) return;
    const affected = new Set(transition.affectedPlaceIds);
    const publicNotice = transition.eventType === 'weather' || transition.kind === 'community';
    const agentIds = this.world.agents.filter(resident => publicNotice || affected.has(resident.location) || affected.has(home(resident))).map(resident => resident.id);
    this.world.events.push({
      id: transition.id, simTime: transition.at, realTime: this.clock(),
      title: transition.title, description: transition.description, source: 'local', kind: 'environment',
      agentIds, directEvidence: false,
      data: { eventType: transition.eventType, phase: transition.phase, kind: transition.kind, affectedPlaceIds: transition.affectedPlaceIds },
    });
  }
  private advanceTo(target:number):void {
    if (target<=this.world.simTime) return;
    for (const transition of environmentTransitions(this.world.simTime, target)) {
      this.advanceInterval(transition.at);
      this.world.environment = environmentAt(transition.at);
      this.recordEnvironment(transition);
    }
    this.advanceInterval(target);
    this.world.environment = environmentAt(target);
  }
  private advanceInterval(target:number):void {
    if (target<=this.world.simTime) return;
    const previous=this.world.simTime;
    const weather = this.world.environment!.weather;
    for (const a of this.world.agents) {
      const duration=(target-previous)/MINUTE;
      a.hunger=bound(a.hunger+duration*0.075);a.social=bound(a.social-duration*0.025);
      const active=a.activeAction;
      const activeMinutes=active?Math.max(0,Math.min(target,active.endAt)-Math.max(previous,active.startAt))/MINUTE:0;
      const exposedMinutes = OUTDOOR_PLACES.has(a.location) ? duration : active?.kind === 'travel' ? activeMinutes : 0;
      const heatCost = weather.kind === 'heat' && weather.temperatureC >= 25 ? exposedMinutes * .015 : 0;
      a.energy=bound(a.energy-duration*0.027-heatCost+(active?.kind==='rest'?activeMinutes*0.62:active?.kind==='leisure'?activeMinutes*0.08:0));
      for(const c of a.commitments) {
        if(c.status!=='scheduled')continue;
        const from=Math.max(previous,c.startAt),to=Math.min(target,c.endAt);
        if(to<=from)continue;
        // A travelling resident is absent from their departure location; count only
        // time after an actual arrival, rather than the displayed stale location.
        let present=0;
        if(active?.kind==='travel') {
          if(active.destination===c.location)present=Math.max(0,to-Math.max(from,active.endAt));
        } else if(a.location===c.location&&active?.kind!=='rest')present=to-from;
        c.attendedMinutes=(c.attendedMinutes??0)+present/MINUTE;
      }
    }
    this.world.simTime=target;this.world.stats.elapsedSimMinutes+=(target-previous)/MINUTE;
    for(const a of this.world.agents) {
      if(a.activeAction && a.activeAction.endAt<=target) {
        const completed=a.activeAction;
        if(completed.kind==='travel'&&completed.destination) a.location=completed.destination;
        if(completed.incomeCents) a.moneyCents+=completed.incomeCents;
        a.activeAction=null;a.activity='Disponible';
        if(completed.kind==='travel'||completed.kind==='work') {
          const event=this.record({title:completed.kind==='travel'?`${a.name} llega a su destino`:`${a.name} termina su tramo de trabajo`,description:completed.kind==='travel'?`${a.name} llegó a ${this.world.places.find(p=>p.id===a.location)?.name??a.location}.`:`${a.name} completó un tramo de ${a.occupation.toLowerCase()}; ingreso simulado: ${((completed.incomeCents??0)/100).toFixed(2)} €.`,source:completed.source??this.world.mode,agentIds:[a.id],kind:'completion',actionId:`${completed.id}:completion`});this.remember(a,event,'observed');
        }
      }
      for(const c of a.commitments) if(c.status==='scheduled'&&c.endAt<=target) {
        const attended=(c.attendedMinutes??0)>0;
        c.status=attended?'completed':'missed';c.attendance=attended?'attended':'missed';
        const event=this.record({title:attended?`${a.name}: presencia registrada en «${c.title}»`:`${a.name}: compromiso sin asistencia registrada`,
          description:attended?`Se registraron ${Math.round((c.attendedMinutes??0)*10)/10} minutos de presencia de ${a.name} en ${c.location} durante «${c.title}». Esto acredita presencia, no el cumplimiento de todos los objetivos.`:`Terminó el horario de «${c.title}» sin presencia observada de ${a.name} en ${c.location}; no se considera completado.`,
          source:'local',agentIds:[a.id],kind:'attendance',directEvidence:true,data:{commitmentId:c.id,attendance:c.attendance,attendedMinutes:c.attendedMinutes??0,startAt:c.startAt,endAt:c.endAt}});
        c.attendanceEventId=event.id;this.remember(a,event,'observed');
      }
    }
    for(const activity of this.world.activities) {
      const commitments=this.world.agents.flatMap(a=>a.commitments).filter(c=>c.id===activity.id);
      if(activity.status==='scheduled'&&commitments.length&&commitments.every(c=>c.endAt<=target))activity.status=commitments.some(c=>c.status==='completed')?'completed':'missed';
    }
  }

  private scheduledWorkMinutes(a: Resident): number {
    const { hour, day } = cityClock(this.world.simTime);
    const civilMinute = Math.round(hour * 60);
    if (!a.workDays.includes(day) || civilMinute < a.workStart * 60 || a.location !== a.workLocation) return 0;
    return Math.max(0, Math.min(120, Math.floor(a.workEnd * 60 - civilMinute)));
  }

  private apply(a:Resident,value:unknown,actionId:string,externalResult?:ExternalActionResult,source=this.world.mode):WorldEvent {
    if (Object.hasOwn(this.world.appliedActions,actionId)) return this.world.events.find(e=>e.id===this.world.appliedActions[actionId])!;
    let action:SimulationAction;
    const reject=(reason:string,issueKey?:string):WorldEvent=>{
      const event=this.record({title:`${a.name}: acción no aplicada`,description:reason,source,agentIds:[a.id],kind:'action',actionId,outcome:'rejected',...(action?{action}:{}),...(issueKey?{issueKey,directEvidence:true}:{})});
      this.world.appliedActions[actionId]=event.id;this.world.stats.rejectedActions++;this.remember(a,event,'observed');return event;
    };
    try{action=validateAction(value);}catch(error){return reject(error instanceof Error?error.message:'Acción no válida.');}
    if(a.busyUntil>this.world.simTime)return reject('La persona sigue ocupada con una acción anterior.');
    let minutes=action.minutes;
    const payload=action.payload??{};
    let summary='',participants=[a.id],data:Record<string,unknown>|undefined,toolId:string|undefined,incomeCents:number|undefined,destination:string|undefined,leisure:{doing:string;what:string}|undefined;
    if(externalKind(action)) {
      const issue=this.externalActionIssue(a,action);if(issue)return reject(issue);
      if(!externalResult)return reject('El aprendizaje necesita un resultado confirmado por el proveedor; el contenido propuesto no sustituye una consulta.');
      summary=externalResult.summary;
      data={kind:'learning',learningKind:action.kind,query:String(action.payload?.query).trim(),sources:structuredClone(externalResult.sources),costUsd:externalResult.costUsd,confidence:externalResult.confidence,...(externalResult.mentorId?{mentorId:externalResult.mentorId}:{}),...(externalResult.webFit?{webFit:externalResult.webFit}:{})};
    } else if(action.kind==='travel') {
      const p=this.world.places.find(p=>p.id===action.destination);
      if(!p||p.kind==='home'&&p.id!==home(a)||minutes<10)return reject('El desplazamiento necesita al menos 10 minutos y un destino accesible.');
      if(p.id===a.location)return reject('La persona ya se encuentra en ese lugar.');
      if(!this.open(p.id))return reject('Ese lugar está cerrado por su horario o por una incidencia vigente.');
      if(a.energy<5)return reject('No hay energía suficiente para iniciar el trayecto.','energy');
      const weather = this.world.environment!.weather.kind;
      const delay = weather === 'rain' ? 5 : weather === 'wind' ? 3 : 0;
      const adjusted = Math.min(120, minutes + delay);
      if (adjusted > minutes) {
        data = { weatherDelayMinutes: adjusted - minutes };
        minutes = adjusted;
        action = { ...action, minutes };
      }
      destination=p.id;summary=`${a.name} sale hacia ${p.name}; llegará en ${minutes} minutos simulados.`;
    } else if(action.kind==='rest') {
      if(minutes>maxRestMinutes(a))return reject('El descanso largo requiere volver al hogar propio.');
      summary=`${a.name} descansa ${minutes} minutos${a.location===home(a)?' en casa':''}.`;
    } else if(action.kind==='eat') {
      if(minutes<10||minutes>60)return reject('Una comida necesita de 10 a 60 minutos.');
      if(a.location===home(a)&&a.pantryMeals>0)a.pantryMeals--;
      else if(['cafe','mercado'].includes(a.location)&&this.open(a.location)) {
        const price=a.location==='cafe'?650:450;
        if(a.moneyCents<price)return reject('No hay saldo para esta comida simulada.','food-budget');a.moneyCents-=price;
      } else return reject('No hay una comida disponible aquí; puede usar su despensa o un establecimiento abierto.','food-access');
      a.hunger=bound(a.hunger-55);summary=`${a.name} toma una comida y reduce su hambre simulada.`;
    } else if(action.kind==='work') {
      if(minutes>this.scheduledWorkMinutes(a))return reject('El trabajo necesita el lugar y el horario propios de esta ocupación.');
      if(a.energy<15)return reject('La energía es insuficiente para este tramo de trabajo.','energy');
      if(!serviceAt(this.world.environment!, a.location, 'electricity'))return reject('La electricidad está interrumpida en este lugar de trabajo.','service-power');
      incomeCents=Math.round(a.hourlyPayCents*minutes/60);
      // Keep what the person says they are working on: the observer only reads event descriptions.
      let task=(action.content??'').replace(/\s+/g,' ').trim();
      if(task.length>240)task=`${task.slice(0,239).replace(/[\uD800-\uDBFF]$/,'')}…`;
      summary=`${a.name} dedica ${minutes} minutos a ${a.occupation.toLowerCase()}${task?`: «${task}»`:''}. El posible ingreso se registra al terminar.`;
    } else if(action.kind==='talk'&&payload.toolId!=='messages') {
      if(minutes>60)return reject('El encuentro supera la duración permitida.');
      const other=this.world.agents.find(p=>p.id===action.targetId);
      if(!other||!Object.hasOwn(a.relationships,other.id)||other.location!==a.location||other.id===a.id)return reject('La conversación requiere una persona conocida presente.');
      if(!availableToTalk(other))return reject('La otra persona no está disponible para conversar.');
      if(!action.content)return reject('Falta el comentario cotidiano de la persona.');
      a.social=bound(a.social+12);other.social=bound(other.social+6);a.relationships[other.id]=Math.min(100,a.relationships[other.id]+2);other.relationships[a.id]=Math.min(100,(other.relationships[a.id]??20)+2);
      participants=[a.id,other.id];this.world.stats.conversations++;
      other.busyUntil=this.world.simTime+minutes*MINUTE;other.nextDecisionAt=other.busyUntil;
      other.activeAction={id:actionId,kind:'talk',source,startAt:this.world.simTime,endAt:other.busyUntil};other.activity='Conversando';
      summary=`${a.name} comenta a ${other.name}: «${action.content}». La simulación registra el encuentro, sin atribuir una respuesta no ejecutada.`;
    } else if(['calendar','note','shop'].includes(action.kind)||(action.kind==='talk'&&payload.toolId==='messages')) {
      toolId=typeof payload.toolId==='string'?payload.toolId:action.kind==='calendar'?'calendar':action.kind==='shop'?'shopping':'notes';
      const operation=typeof payload.operation==='string'?payload.operation:toolId==='messages'?'send':toolId==='calendar'?'create':'add';
      const toolPayload={...payload,...(action.content&&payload.text===undefined?{text:action.content}:{}),...(action.targetId&&payload.toId===undefined?{toId:action.targetId}:{})};
      if(toolId==='shopping'&&operation==='buy'&&!this.open('mercado'))return reject('El mercado está cerrado en el horario simulado.');
      const result=executeTool(this.world,a,{toolId,operation,payload:toolPayload,actionId,simTime:this.world.simTime});
      if(!result.ok)return reject(result.summary,toolId==='calendar'||toolId==='activities'?'coordination':toolId==='shopping'?'shopping':undefined);
      summary=result.summary;participants=result.agentIds;data={...result.data,actorId:a.id,operation};
    } else if(action.kind==='leisure') {
      leisure=leisureWords(a,action.content);
      summary=`${a.name} dedica ${minutes} minutos a ${leisure.what}.`;
    } else if(action.kind==='reflect') {
      if(!action.content)return reject('La reflexión necesita un texto.');
      summary=`Reflexión subjetiva de ${a.name}: ${action.content}`;
    } else summary=`${a.name} deja un margen de ${minutes} minutos antes de decidir de nuevo.`;
    a.busyUntil=this.world.simTime+minutes*MINUTE;a.nextDecisionAt=a.busyUntil;
    a.activeAction={id:actionId,kind:action.kind,source,startAt:this.world.simTime,endAt:a.busyUntil,...(destination?{destination}:{}),...(incomeCents!==undefined?{incomeCents}:{})};
    const noteActivity = toolId === 'messages' ? (data?.operation === 'read' ? 'Leyendo un mensaje' : 'Enviando un mensaje') : 'Usando herramientas';
    const label:Record<ActionKind,string>={rest:'Descansando',eat:'Comiendo',work:a.occupation,travel:'En camino',talk:'Conversando',calendar:'Organizando la agenda',note:noteActivity,shop:'Organizando la compra',leisure:leisure?.doing??'Tiempo libre',wait:'En pausa cotidiana',reflect:'Reflexionando',web_search:'Aprendiendo de fuentes web',consult:'Consultando al consejo'};
    a.activity=label[action.kind];
    const event=this.record({title:`${a.name} · ${a.activity}${source==='local'?' (reglas locales)':''}`,description:summary,source,agentIds:participants,kind:externalKind(action)?'learning':'action',actionId,action,outcome:'applied',...(toolId?{toolId}:{}),...(data?{data}:{}),directEvidence:true});
    this.world.appliedActions[actionId]=event.id;this.world.stats.actions++;
    for(const id of participants)this.remember(this.find(id),event,action.kind==='reflect'?'reflection':id===a.id?'observed':'received');
    if(externalResult&&externalKind(action)) {
      a.knowledge=[...(a.knowledge??[]),{...structuredClone(externalResult),id:`knowledge:${actionId}`,eventId:event.id,query:String(action.payload?.query).trim(),simTime:this.world.simTime}].slice(-100);
      if(action.kind==='web_search')a.lastWebSearchAt=this.world.simTime;else a.lastConsultAt=this.world.simTime;
    }
    if((toolId==='calendar'||toolId==='activities')&&(payload.operation??'create')==='create')this.resolve('coordination',event);
    if(toolId==='shopping'&&payload.operation==='buy')this.resolve('shopping',event);
    return event;
  }

  private outdoorLeisureAvailable(actor: Resident, h: number): boolean {
    const weather = this.world.environment!.weather;
    return h >= 8 && h < 21 && actor.energy >= 40 && weather.precipitation === 0 && weather.windKph < 30 && weather.temperatureC < 28;
  }

  private availableLeisure(actor: Resident): LeisureOption[] {
    const h = hour(this.world.simTime);
    const quietHours = h >= 21 || h < 7;
    const minute = Math.round(h * 60);
    const bedtime = bedtimeMinute(actor);
    const minutesBeforeBed = bedtime >= 24 * 60 && h < 1 ? bedtime - 24 * 60 - minute : bedtime - minute;
    const homeMinutes = quietHours && minutesBeforeBed > 0 ? Math.min(120, minutesBeforeBed) : 120;
    const environment = this.world.environment!;
    const options: LeisureOption[] = [];
    for (const interest of actor.interests) {
      const key = interest.toLocaleLowerCase('es');
      const hobbies: Hobby[] = Object.hasOwn(HOBBIES, key) ? HOBBIES[key]
        : [{ label: `Dedicar un rato a ${interest.slice(0, 100)}`, doing: 'Tiempo libre', place: 'home', minutes: 25, quiet: true }];
      for (const hobby of hobbies) {
        const locationId = hobby.place === 'home' ? home(actor) : hobby.place;
        if (quietHours && !hobby.quiet) continue;
        if (OUTDOOR_PLACES.has(locationId) && !this.outdoorLeisureAvailable(actor, h)) continue;
        if (!this.open(locationId) || (hobby.service && !serviceAt(environment, locationId, hobby.service))) continue;
        const place = this.world.places.find(place => place.id === locationId)!;
        const travelMinutes = locationId === actor.location ? 0 : 20;
        const remainingOpen = place.kind === 'home' ? homeMinutes : Math.floor((place.closeHour - h) * 60) - travelMinutes;
        const minutes = Math.min(hobby.minutes, remainingOpen);
        if (minutes >= 5) options.push({ label: hobby.label, locationId, minutes });
      }
    }
    return options;
  }

  private nightRestMinutes(actor: Resident, h: number, day: number): number {
    const minute = Math.round(h * 60);
    const lateResident = LATE_RESIDENTS.has(actor.id);
    const bedtime = bedtimeMinute(actor);
    const wakeDay = minute >= bedtime ? (day + 1) % 7 : day;
    const earlyShift = actor.workDays.includes(wakeDay) && actor.workStart >= 7 && actor.workStart <= 9;
    const wake = earlyShift ? actor.workStart * 60 - 45 : lateResident ? 8 * 60 : 7 * 60 + 15;
    const sleeping = bedtime >= 24 * 60
      ? minute >= bedtime - 24 * 60 && minute < wake
      : minute >= bedtime || minute < wake;
    return sleeping ? Math.min(480, minutesUntilCivilTime(this.world.simTime, wake)) : 0;
  }

  private localDecision(a:Resident):SimulationAction {
    const h=hour(this.world.simTime),day=cityClock(this.world.simTime).day;
    const travel=(destination:string):SimulationAction=>({kind:'travel',destination,minutes:15});
    const scheduled=a.commitments.find(c=>c.status==='scheduled'&&c.startAt<=this.world.simTime+20*MINUTE&&c.endAt>this.world.simTime);
    const nightRest = this.nightRestMinutes(a, h, day);
    if(a.energy<22||nightRest>0) {
      if(a.location!==home(a))return travel(home(a));
      return {kind:'rest',minutes:nightRest||90};
    }
    if(a.hunger>62) {
      if(a.location===home(a)&&a.pantryMeals>0||['cafe','mercado'].includes(a.location)&&this.open(a.location)&&a.moneyCents>=650)return {kind:'eat',minutes:25};
      if(a.pantryMeals>0)return travel(home(a));
      if(this.open('cafe')&&a.moneyCents>=650&&a.location!=='cafe')return travel('cafe');
    }
    if(scheduled&&this.open(scheduled.location)) {
      if(scheduled.location!==a.location)return travel(scheduled.location);
      return {kind:'leisure',minutes:Math.max(1,Math.min(60,Math.ceil((scheduled.endAt-this.world.simTime)/MINUTE))),content:scheduled.title};
    }
    const unread=a.inbox.find(m=>!m.read);
    if(unread)return {kind:'note',minutes:5,payload:{toolId:'messages',operation:'read',messageId:unread.id}};
    if(a.workDays.includes(day)&&a.workStart!==a.workEnd&&h>=a.workStart-.3&&h<a.workEnd-.1&&serviceAt(this.world.environment!,a.workLocation,'electricity')) {
      if(a.location!==a.workLocation&&this.open(a.workLocation))return travel(a.workLocation);
      const minutes=Math.floor(Math.min(60,(a.workEnd-h)*60));
      if(h>=a.workStart&&minutes>=1&&a.location===a.workLocation)return {kind:'work',minutes};
    }
    if(a.pantryMeals<2&&this.open('mercado')&&a.moneyCents>=1800) {
      const item=a.shoppingList.find(i=>!i.done&&!i.cancelled&&i.productId==='meal-pack');
      if(!item)return {kind:'shop',minutes:5,payload:{operation:'add',productId:'meal-pack',quantity:1}};
      if(a.location!=='mercado')return travel('mercado');
      return {kind:'shop',minutes:20,payload:{operation:'buy',itemId:item.id}};
    }
    if(a.social<58) {
      const other=this.world.agents.find(b=>b.id!==a.id&&Object.hasOwn(a.relationships,b.id)&&b.location===a.location&&availableToTalk(b));
      if(other)return {kind:'talk',minutes:15,targetId:other.id,content:`Hoy me apetece ${INTEREST_ACTIVITIES[a.interests[0]?.toLocaleLowerCase('es') ?? '']?.phrase ?? 'tener un rato libre'}. ¿Qué tal llevas el día?`};
      const encounter = this.world.environment!.incidents.find(incident => incident.kind === 'community');
      const meeting = encounter?.affectedPlaceIds[0];
      if (meeting && this.open(meeting) && (!OUTDOOR_PLACES.has(meeting) || this.outdoorLeisureAvailable(a, h))) {
        const minutesLeft = Math.floor((encounter.endsAt - this.world.simTime) / MINUTE);
        if (meeting !== a.location && minutesLeft >= 25) return travel(meeting);
        if (meeting === a.location && minutesLeft > 0) return { kind: 'leisure', minutes: Math.min(30, minutesLeft), content: 'Pasar por el encuentro vecinal' };
      }
      if(a.location!=='plaza'&&this.outdoorLeisureAvailable(a,h))return travel('plaza');
    }
    if((h>=21||h<7)&&a.location!==home(a))return travel(home(a));
    const options = this.availableLeisure(a);
    const onsite = options.filter(option => option.locationId === a.location);
    const outings = options.filter(option => option.locationId !== a.location);
    const rotation = Math.floor(this.world.simTime / (45 * MINUTE)) + [...a.id].reduce((sum, character) => sum + character.charCodeAt(0), 0);
    const goOut = a.location === home(a) && a.energy > 45 && h >= 8 && h < 20 && rotation % 3 === 0;
    const choices = goOut && outings.length ? outings : onsite.length ? onsite : outings;
    const chosen = choices.length ? choices[rotation % choices.length] : undefined;
    if (chosen && chosen.locationId !== a.location) return travel(chosen.locationId);
    if (chosen) return { kind: 'leisure', minutes: chosen.minutes, content: chosen.label };
    return {kind:'leisure',minutes:25,content:'Tomarse una pausa tranquila'};
  }

  private resolve(key:string,event:WorldEvent):void {
    const discriminator=key==='coordination'?'title':'itemId';
    const positions=new Map(this.world.events.map((e,index)=>[e.id,index]));
    for(const o of this.world.opportunities.filter(o=>o.issueKey===key&&o.status!=='dismissed'&&o.agentIds.includes(event.agentIds[0]))) {
      o.counterEvidenceIds=[...new Set([...(o.counterEvidenceIds??[]),event.id])];
      // Each actor/request is an independent case. The newest rejection must have
      // a later successful action for that same case before it is considered resolved.
      const cases=new Map<string,{agentId:string;request:unknown;latestFailure:number;evidenceIds:string[]}>();
      for(const id of o.evidenceIds) {
        const failure=this.world.events.find(e=>e.id===id);
        if(!failure||failure.outcome!=='rejected')continue;
        const request=failure.action?.payload?.[discriminator];
        const caseKey=JSON.stringify([failure.agentIds[0],request??{unknownRequest:id}]);
        const existing=cases.get(caseKey);
        cases.set(caseKey,{agentId:failure.agentIds[0],request,latestFailure:Math.max(existing?.latestFailure??-1,positions.get(id)??-1),evidenceIds:[...(existing?.evidenceIds??[]),id]});
      }
      const pendingCases=[];
      const resolvedCases=[];
      for(const item of cases.values()) {
        const successId=item.request!==undefined?o.counterEvidenceIds.find(id=>{
          const success=this.world.events.find(e=>e.id===id);
          return success?.outcome==='applied'&&success.agentIds[0]===item.agentId&&success.action?.payload?.[discriminator]===item.request&&(positions.get(id)??-1)>item.latestFailure;
        }):undefined;
        const summary={agentId:item.agentId,request:item.request??null,evidenceIds:item.evidenceIds,...(successId?{successEventId:successId}:{})};
        if(successId)resolvedCases.push(summary);else pendingCases.push(summary);
      }
      o.pendingCases=pendingCases;o.resolvedCases=resolvedCases;
      o.resolved=cases.size>0&&pendingCases.length===0;
      if(o.resolved)o.status='observing';
      o.updatedAt=this.world.simTime;
    }
  }
}
