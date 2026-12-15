import test from 'node:test';
import { interviewReviewBlockedReason, linkedEvidenceOrigins, ruleScreenable, screenableSignalCard } from '../src/opportunities.ts';
import assert from 'node:assert/strict';
import {researchBlockReason,prototypeBlockReason,canAutoInvestigate,canAutoInvestigateSignal,isRealSignal,ideaBlockReason,labBlockReason,neighborhoodBlockReason,opportunityEligibility,signalResearchPriority,rankAutoResearchSignals,researchClosure,screenedOut} from '../src/opportunities.ts';

const events=[{id:'one',source:'claude',kind:'conversation'},{id:'two',source:'local',kind:'reflection'}];
const opportunity={status:'candidate',evidenceIds:['one','two']};
const idea={oneLiner:'Cuadrante que avisa de solapes'};
const quote=(patch:Record<string,unknown>={})=>({id:'signal-1',source:'app_store',url:'https://apps.apple.com/es/app/id1',originKey:'app_store:abc',quote:'Pierdo los turnos cada semana.',verification:'verbatim',problem:'Turnos perdidos',currentTool:'App de turnos',failureMode:'Pierde datos',...patch});
const signal={status:'candidate',evidenceIds:[] as string[],provenance:{initial:false,intervention:false,execution:false,realSignal:true},signalEvidence:[quote()]};
const researched={...opportunity,status:'researched',research:{recommendation:'explore',sources:[{url:'https://example.test/source'}]}};
const supported={...researched.research,assessment:'supported',decisiveEvidence:{kind:'gap',url:'https://example.test/source',
 quote:'La aplicación exige confirmar el cambio por teléfono.',criterion:'Confirmar cambios desde el móvil.'}};

test('una prueba o una espera del dueño impide investigar y descartar automáticamente',()=>{
 for(const outcome of ['waiting','gap','covered','inconclusive']){
  const card={...signal,contrastTests:[{outcome}]};
  assert.equal(canAutoInvestigateSignal(card),false);
  assert.equal(screenableSignalCard(card),false);
  assert.equal(ruleScreenable(card),false);
  assert.equal(researchBlockReason(card,[]),null);
 }
});

test('solo cuentan orígenes distintos no vacíos y con un enlace web seguro',()=>{
 const signalEvidence=[quote(),quote({originKey:' app_store:abc '}),quote({originKey:'  '}),
   quote({originKey:'2',url:['https://example.test/']}),quote({originKey:'3',url:'https://me:password@example.test'}),
   quote({originKey:'4',url:'https://example.test/ok'})];
 assert.equal(linkedEvidenceOrigins({...signal,signalEvidence}),2);
});

test('un informe histórico marcado como respaldado no puede usar el tema de pantalla como prueba de generar un menú',()=>{
 const card={...signal,title:'Generar menús semanales',problem:'Generar menús a partir de la despensa',status:'researched',
  signalEvidence:['1','2','3'].map(originKey=>quote({originKey,id:originKey}))};
 const url=supported.decisiveEvidence.url;
 for (const criterion of ['Generar un menú semanal', 'Elegir el tema claro u oscuro']) {
  const gap={...supported,decisiveEvidence:{...supported.decisiveEvidence,criterion,quote:'No se puede elegir el tema claro u oscuro.'}};
  assert.ok(ideaBlockReason({...card,research:gap}));
  assert.ok(interviewReviewBlockedReason({...card,research:gap}));
  const covered={...supported,recommendation:'resolved',alternatives:[{name:'Menú',url,sourceVerified:true}],
   decisiveEvidence:{kind:'covered',criterion,url,alternative:'Menú',quote:'Se puede elegir el tema claro u oscuro.'}};
  assert.equal(researchClosure({...card,research:covered}),null);
 }
});

test('investigar requiere dos experiencias ejecutadas distintas, no rechazos, semilla o intervenciones',()=>{
 assert.equal(researchBlockReason(opportunity,events),null);
 for(const invalid of [[],[events[0]],events.map(e=>({...e,outcome:'rejected'})),events.map(e=>({...e,source:'initial'})),events.map(e=>({...e,source:'intervention'})),[events[0],events[0]]])assert.match(researchBlockReason(opportunity,invalid)!,/experiencias/);
 assert.match(researchBlockReason({...opportunity,diagnosticOnly:true},events)!,/simulador/);
});
test('un fallo o intento manual nunca desencadena otro intento automático',()=>{
 assert.equal(canAutoInvestigate(opportunity,events),true);
 for(const extra of [{researchError:'Truncada'},{researchAttemptedAt:1},{autoResearchAttemptedAt:1},{research:{recommendation:'insufficient_evidence'}},{resolved:true},{status:'observing'}])assert.equal(canAutoInvestigate({...opportunity,...extra},events),false);
});
test('prototipar exige recomendación de explorar, fuentes consultadas, vigencia y una idea',()=>{
 const ready={...researched,idea};
 assert.equal(prototypeBlockReason(ready),null);
 for(const recommendation of ['resolved','insufficient_evidence',undefined])assert.ok(prototypeBlockReason({...ready,research:{...ready.research,recommendation}}));
 for(const url of ['javascript:alert(1)','file:///secret','https://key:password@example.test'])assert.ok(prototypeBlockReason({...ready,research:{...ready.research,sources:[{url}]}}));
 for(const extra of [{status:'observing'},{diagnosticOnly:true},{resolved:true}])assert.ok(prototypeBlockReason({...ready,...extra}));
 assert.ok(prototypeBlockReason({...ready,research:{...ready.research,sources:[]}}));
 for(const missing of [undefined,null,'una idea',[],0])assert.match(prototypeBlockReason({...ready,idea:missing})!,/idea/);
 // The research gates still answer first, so their messages do not change.
 assert.match(prototypeBlockReason({...opportunity})!,/Investiga/);
 assert.match(prototypeBlockReason({...ready,idea:undefined,research:{recommendation:'resolved',sources:[]}})!,/no recomienda/);
});

test('isRealSignal exige la marca explícita de procedencia',()=>{
 assert.equal(isRealSignal(signal),true);
 for(const other of [opportunity,{provenance:{realSignal:'true'}},{provenance:{realSignal:1}},{provenance:null},{provenance:[]},{confidenceLabel:'Señal real',synthetic:false},null,undefined])assert.equal(isRealSignal(other as any),false);
});
test('una señal real se investiga con una cita verificada y sin experiencias del simulador',()=>{
 assert.equal(researchBlockReason(signal,[]),null);
 assert.equal(researchBlockReason({...signal,signalEvidence:[quote({verification:'paraphrase'}),quote({verification:'cited'})]},[]),null);
 for(const signalEvidence of [undefined,[],[quote({verification:'paraphrase'})],[quote({verification:undefined})],[quote({quote:'   '})],[quote({quote:7})],[null],'cita'])assert.match(researchBlockReason({...signal,signalEvidence} as any,events)!,/cita/);
 assert.match(researchBlockReason({...signal,status:'dismissed'},[])!,/descartada/);
 assert.match(researchBlockReason({...signal,resolved:true},[])!,/resuelta/);
 assert.match(researchBlockReason({...signal,diagnosticOnly:true},[])!,/simulador/);
 // Quotes do not unlock a synthetic card: its rule is unchanged.
 assert.match(researchBlockReason({...opportunity,evidenceIds:[],signalEvidence:[quote()]},events)!,/experiencias/);
});
test('la investigación automática del barrio no gasta en señales reales; estas tienen su propia comprobación',()=>{
 assert.equal(canAutoInvestigate(signal,events),false);
 assert.equal(canAutoInvestigateSignal(signal),true);
 assert.equal(canAutoInvestigateSignal(opportunity),false);
 for(const extra of [{researchError:'Truncada'},{researchAttemptedAt:1},{autoResearchAttemptedAt:1},{research:{recommendation:'explore'}},{status:'observing'},{status:'dismissed'},{reviewRequired:true},{manualResearchOnly:true},{signalEvidence:[]}])assert.equal(canAutoInvestigateSignal({...signal,...extra}),false,JSON.stringify(extra));
});
test('la idea exige explorar, una fuente externa, estado investigado y ninguna revisión pendiente',()=>{
 assert.equal(ideaBlockReason(researched),null);
 assert.equal(ideaBlockReason({...signal,status:'researched',research:supported}),null);
 assert.match(ideaBlockReason(opportunity)!,/Investiga/);
 for(const recommendation of ['resolved','insufficient_evidence',undefined])assert.match(ideaBlockReason({...researched,research:{...researched.research,recommendation}})!,/no recomienda/);
 for(const sources of [[],undefined,'https://example.test',[{url:'javascript:alert(1)'}],[{url:'https://key:password@example.test'}],[null]])assert.match(ideaBlockReason({...researched,research:{recommendation:'explore',sources}})!,/fuentes externas/);
 for(const status of ['candidate','observing','researching'])assert.match(ideaBlockReason({...researched,status})!,/todavía/);
 assert.match(ideaBlockReason({...researched,reviewRequired:true})!,/reabierto/);
 for(const extra of [{status:'dismissed'},{resolved:true},{diagnosticOnly:true}])assert.ok(ideaBlockReason({...researched,...extra}));
 // An existing idea does not block generating it again.
 assert.equal(ideaBlockReason({...researched,idea}),null);
});
test('el laboratorio exige una idea y una ficha vigente',()=>{
 assert.equal(labBlockReason({...researched,idea}),null);
 for(const missing of [undefined,null,'una idea',[],0])assert.match(labBlockReason({...researched,idea:missing})!,/idea/);
 for(const extra of [{status:'dismissed'},{resolved:true},{diagnosticOnly:true}])assert.ok(labBlockReason({...researched,idea,...extra}));
 // A later inconclusive report keeps the lab available for the idea already written.
 assert.equal(labBlockReason({...researched,idea,status:'observing'}),null);
});
test('una ficha real conserva etapas históricas, pero genera solo sobre el informe y la idea vigentes',()=>{
 const ready={...signal,status:'researched',research:supported,idea,researchRevision:'r2',ideaResearchRevision:'r2'};
 assert.equal(labBlockReason(ready),null);
 assert.equal(prototypeBlockReason(ready),null);
 assert.match(labBlockReason({...ready,reviewRequired:true})!,/revisa/i);
 for(const blocked of [{...ready,ideaStale:true},{...ready,ideaResearchRevision:'r1'}]){
  assert.match(labBlockReason(blocked)!,/informe vigente/);
  assert.match(prototypeBlockReason(blocked)!,/informe vigente/);
 }
 assert.match(labBlockReason({...ready,research:{recommendation:'insufficient_evidence'}})!,/no recomienda/);
});
test('preparar entrevistas exige el informe sustentado y tres orígenes enlazados, sin idea ni laboratorio',()=>{
 const ready={...signal,status:'researched',research:supported,
  signalEvidence:[quote(),quote({id:'s2',originKey:'hn:2'}),quote({id:'s3',originKey:'reddit:3'})]};
 assert.equal(opportunityEligibility(ready,[]).canReviewInterviews,true);
 const suspect={...ready,signalEvidence:[quote(),quote({id:'s2',originKey:'hn:2'}),quote({id:'s3',originKey:'reddit:3',url:''})]};
 assert.equal(opportunityEligibility(suspect,[]).verifiedEvidenceOrigins,2);
 assert.equal(opportunityEligibility(suspect,[]).canReviewInterviews,false);
 assert.equal(opportunityEligibility({...ready,research:researched.research},[]).canReviewInterviews,false);
});
test('la elegibilidad expone idea, laboratorio y la pregunta al barrio junto a las acciones existentes',()=>{
 assert.deepEqual(opportunityEligibility(opportunity,events),{
  canInvestigate:true,canPrototype:false,canIdea:false,canLab:false,canAskNeighborhood:false,
  researchBlockedReason:null,prototypeBlockedReason:prototypeBlockReason(opportunity),
  ideaBlockedReason:ideaBlockReason(opportunity),labBlockedReason:labBlockReason(opportunity),
  neighborhoodBlockedReason:neighborhoodBlockReason(opportunity),
  canDismiss:true,canReopen:false,newEvidenceIds:[],
 });
 const withoutIdea=opportunityEligibility(researched,events);
 assert.equal(withoutIdea.canIdea,true);assert.equal(withoutIdea.ideaBlockedReason,null);
 assert.equal(withoutIdea.canLab,false);assert.equal(withoutIdea.canPrototype,false);
 const withIdea=opportunityEligibility({...researched,idea},events);
 assert.equal(withIdea.canLab,true);assert.equal(withIdea.labBlockedReason,null);assert.equal(withIdea.canPrototype,true);
 const real=opportunityEligibility(signal,events);
 assert.equal(real.canInvestigate,true);assert.equal(real.canIdea,false);
 // A real card may ask the neighbourhood before any research; a synthetic one never, and a dismissed one not until reopened.
 assert.deepEqual([real.canAskNeighborhood,real.neighborhoodBlockedReason],[true,null]);
 assert.match(opportunityEligibility({...researched,idea},events).neighborhoodBlockedReason!,/solo se le pregunta por fichas de señal real/);
 assert.match(opportunityEligibility({...signal,status:'dismissed'},events).neighborhoodBlockedReason!,/descartada/);
 // Simulator events are never offered as new evidence for a real-signal card.
 assert.deepEqual(real.newEvidenceIds,[]);
});

// ---- Nature filter (2026-11-14) ----------------------------------------------
test('la prioridad de una ficha de señal real sale de su naturaleza; una ficha anterior al filtro es media',()=>{
 const priority=(patch:Record<string,unknown>)=>signalResearchPriority({...signal,...patch});
 assert.equal(priority({signalNature:'unmet_need',captive:false}),'high');
 assert.equal(priority({signalNature:'missing_feature',captive:true}),'high');
 assert.equal(priority({signalNature:'missing_feature',captive:false}),'medium');
 assert.equal(priority({signalNature:'app_defect',captive:true}),'medium');
 assert.equal(priority({signalNature:'pricing',captive:true}),'medium');
 assert.equal(priority({signalNature:'app_defect',captive:false}),'low');
 assert.equal(priority({signalNature:'pricing'}),'low');
 // Cards stored before the filter have none of the fields; unknown values never hide a card.
 for(const patch of [{},{signalNature:null},{signalNature:undefined,captive:true},{signalNature:'otra-cosa',captive:false},{signalNature:7},{researchPriority:'low'},{signalNature:null,researchPriority:'low'}])assert.equal(priority(patch),'medium',JSON.stringify(patch));
 // The stored priority is never trusted over the nature it derives from.
 assert.equal(priority({signalNature:'pricing',captive:false,researchPriority:'high'}),'low');
 assert.equal(priority({signalNature:'pricing',captive:'true'}),'low');
 for(const other of [null,undefined,'x',[]])assert.equal(signalResearchPriority(other as any),'medium');
});
test('la investigación automática nunca toma una ficha de prioridad baja; a mano sigue permitida',()=>{
 for(const patch of [{signalNature:'app_defect',captive:false},{signalNature:'pricing',captive:false},{signalNature:'pricing'}]){
  assert.equal(canAutoInvestigateSignal({...signal,...patch}),false,JSON.stringify(patch));
  assert.equal(researchBlockReason({...signal,...patch},[]),null);
  assert.equal(opportunityEligibility({...signal,...patch},[]).canInvestigate,true);
 }
 for(const patch of [{},{signalNature:null},{signalNature:'unmet_need'},{signalNature:'missing_feature'},{signalNature:'app_defect',captive:true},{signalNature:'pricing',captive:true}])assert.equal(canAutoInvestigateSignal({...signal,...patch}),true,JSON.stringify(patch));
});
test('las candidatas a investigación automática van por prioridad y, dentro de ella, por orígenes independientes',()=>{
 const card=(id:string,origins:number,patch:Record<string,unknown>={})=>({...signal,id,signalEvidence:Array.from({length:origins},(_,index)=>quote({id:`${id}-${index}`,originKey:`app_store:${id}-${index}`})),...patch});
 const cards=[
  card('media-5',5,{signalNature:'missing_feature'}),
  card('baja-9',9,{signalNature:'app_defect',captive:false}),
  card('alta-3',3,{signalNature:'unmet_need'}),
  card('antigua-4',4),
  card('alta-4',4,{signalNature:'missing_feature',captive:true}),
  card('alta-ya-investigada',8,{signalNature:'unmet_need',researchAttemptedAt:1}),
  card('alta-3-bis',3,{signalNature:'unmet_need'}),
  {...opportunity,id:'sintetica'},
 ];
 const frozen=structuredClone(cards);
 assert.deepEqual(rankAutoResearchSignals(cards).map(item=>item.id),['alta-4','alta-3','alta-3-bis','media-5','antigua-4']);
 assert.deepEqual(cards,frozen);
 // Two quotes of one author are one origin.
 const repeated=card('alta-repetida',1,{signalNature:'unmet_need'});
 repeated.signalEvidence=[quote({originKey:'hn:uno'}),quote({originKey:'hn:uno'}),quote({originKey:'hn:uno'}),quote({originKey:'hn:uno'}),quote({originKey:'hn:uno'})];
 assert.deepEqual(rankAutoResearchSignals([repeated,cards[2]]).map(item=>item.id),['alta-3','alta-repetida']);
 // The server passes the stored count of the cluster, which is not capped at the 30 quotes a card keeps.
 assert.deepEqual(rankAutoResearchSignals(cards,item=>item.id==='alta-3-bis'?40:0).map(item=>item.id),['alta-3-bis','alta-4','alta-3','media-5','antigua-4']);
 assert.deepEqual(rankAutoResearchSignals(cards,()=>Number.NaN).map(item=>item.id),['alta-4','alta-3','alta-3-bis','media-5','antigua-4']);
 assert.deepEqual(rankAutoResearchSignals([]),[]);
});

// ---- Who can solve it (2026-11-15) ---------------------------------------------
test('una ficha que solo arregla su dueño es de prioridad baja sea cual sea su naturaleza, y no se investiga sola',()=>{
 const priority=(patch:Record<string,unknown>)=>signalResearchPriority({...signal,...patch});
 for(const signalNature of ['unmet_need','missing_feature','app_defect','pricing',null,undefined,'otra-cosa'])for(const captive of [true,false]){
  assert.equal(priority({signalNature,captive,solver:'owner_only'}),'low',`${signalNature}/${captive}`);
  // A third party, or nobody having decided, leaves the priority the nature gives.
  assert.equal(priority({signalNature,captive,solver:'third_party'}),priority({signalNature,captive}));
  assert.equal(priority({signalNature,captive,solver:null}),priority({signalNature,captive}));
 }
 assert.equal(priority({signalNature:'unmet_need',captive:true,solver:'third_party'}),'high');
 // The stored copy is never trusted, and only the exact value lowers a card.
 assert.equal(priority({signalNature:'unmet_need',captive:true,solver:'owner_only',researchPriority:'high'}),'low');
 for(const solver of ['OWNER_ONLY','dueño',true,1,{}])assert.equal(priority({signalNature:'unmet_need',solver}),'high',String(solver));
 // The administration's waiting list hurts, and nobody but its owner can shorten it: the run never pays to research it.
 const official={...signal,signalNature:'unmet_need',captive:true,solver:'owner_only'};
 assert.equal(canAutoInvestigateSignal(official),false);
 assert.equal(canAutoInvestigateSignal({...official,solver:'third_party'}),true);
 assert.equal(canAutoInvestigateSignal({...official,solver:null}),true);
 // By hand it is still allowed: the owner decides.
 assert.equal(researchBlockReason(official,[]),null);
 assert.equal(opportunityEligibility(official,[]).canInvestigate,true);
 assert.deepEqual(rankAutoResearchSignals([official,{...official,id:'abordable',solver:'third_party'}]).map(item=>(item as any).id),['abordable']);
});
test('dentro de una prioridad la investigación automática toma antes lo que más demanda prueba, y después lo de más orígenes',()=>{
 const card=(id:string,origins:number,patch:Record<string,unknown>={})=>({...signal,id,signalNature:'unmet_need',signalEvidence:Array.from({length:origins},(_,index)=>quote({id:`${id}-${index}`,originKey:`app_store:${id}-${index}`})),...patch});
 const cards=[card('alta-5-quejas',5),card('alta-2-piden',2),card('media-3-piden',3,{signalNature:'missing_feature'}),card('alta-3-piden',3),card('del-dueno',9,{solver:'owner_only'}),card('alta-4-quejas',4)];
 const demand:Record<string,number>={'alta-2-piden':2,'media-3-piden':6,'alta-3-piden':2,'del-dueno':9};
 const frozen=structuredClone(cards);
 // Demand never crosses a priority, and what only its owner can fix is out whatever its demand.
 assert.deepEqual(rankAutoResearchSignals(cards,undefined,item=>demand[item.id]??0).map(item=>item.id),['alta-3-piden','alta-2-piden','alta-5-quejas','alta-4-quejas','media-3-piden']);
 assert.deepEqual(cards,frozen);
 // Without that count, or with one that is not a number, the order is the earlier one: by origins.
 const byOrigins=['alta-5-quejas','alta-4-quejas','alta-3-piden','alta-2-piden','media-3-piden'];
 assert.deepEqual(rankAutoResearchSignals(cards).map(item=>item.id),byOrigins);
 for(const odd of [Number.NaN,-3,'x' as any,null as any,undefined as any])assert.deepEqual(rankAutoResearchSignals(cards,undefined,()=>odd).map(item=>item.id),byOrigins);
});
test('si la investigación dice que solo lo resuelve su dueño, la idea y el prototipo lo explican en vez del motivo genérico',()=>{
 const sources=[{url:'https://example.test/source'}];
 const withheld={...signal,status:'observing',research:{recommendation:'insufficient_evidence',addressable:false,addressableReason:'Solo la administración abre citas.',exploreWithheld:true,sources}};
 assert.equal(ideaBlockReason(withheld),'La investigación concluye que solo lo arregla su dueño: un producto independiente no lo quita.');
 assert.equal(prototypeBlockReason(withheld),'La investigación concluye que solo lo arregla su dueño: un producto independiente no lo quita.');
 assert.deepEqual([opportunityEligibility(withheld,[]).canIdea,opportunityEligibility(withheld,[]).canPrototype,opportunityEligibility(withheld,[]).canInvestigate],[false,false,true]);
 // A report stored before the field existed, or one that is addressable, keeps the earlier wording.
 for(const research of [{recommendation:'insufficient_evidence',sources},{recommendation:'resolved',addressable:true,sources},{recommendation:'insufficient_evidence',addressable:'false',sources}]){
  assert.match(String(ideaBlockReason({...signal,status:'observing',research})),/no recomienda explorar: hay una solución existente o falta evidencia/);
  assert.match(String(prototypeBlockReason({...signal,status:'observing',research})),/no recomienda explorar un prototipo/);
 }
 // Historical reports are readable, but a real card needs the decisive citation to generate an idea.
 assert.match(ideaBlockReason({...signal,status:'researched',research:{recommendation:'explore',sources}})!,/cita decisiva/);
 assert.equal(ideaBlockReason({...signal,status:'researched',research:{...supported,addressable:true,addressableReason:'Se lleva a mano.'}}),null);
});
test('una ficha ya investigada con «explorar» cuyo problema pasa a «solo lo arregla su dueño» no genera idea ni prototipo hasta que se corrija',()=>{
 const sources=[{url:'https://example.test/source'}];
 // As the reports from before the solver existed are: «explore», and no word on who can solve it.
 const explored={...signal,status:'researched',research:supported,idea};
 assert.deepEqual([ideaBlockReason(explored),prototypeBlockReason(explored)],[null,null]);
 const owned={...explored,solver:'owner_only',researchPriority:'low'};
 const reason='El problema está marcado como «Solo lo arregla su dueño». Si no es así, corrige su clasificación en Señales.';
 assert.deepEqual([ideaBlockReason(owned),prototypeBlockReason(owned)],[reason,reason]);
 const eligibility=opportunityEligibility(owned,[]);
 assert.deepEqual([eligibility.canIdea,eligibility.canPrototype,eligibility.ideaBlockedReason,eligibility.prototypeBlockedReason],[false,false,reason,reason]);
 // The card keeps what it has and allows another investigation or dismissal.
 assert.deepEqual([eligibility.canInvestigate,eligibility.canLab,eligibility.canDismiss],[true,false,true]);
 // The classification answers before the report does, so the reason is the one the owner can act on.
 assert.equal(ideaBlockReason({...owned,research:undefined}),reason);
 assert.equal(ideaBlockReason({...owned,status:'observing',research:{recommendation:'insufficient_evidence',addressable:false,sources}}),reason);
 // The owner's correction lifts it, and an undecided solver never blocked anything.
 for(const solver of ['third_party',null,undefined,'OWNER_ONLY'])assert.deepEqual([ideaBlockReason({...owned,solver}),prototypeBlockReason({...owned,solver})],[null,null],String(solver));
 // What already closed the card still answers first.
 assert.match(ideaBlockReason({...owned,status:'dismissed'})!,/descartada/);
 assert.match(ideaBlockReason({...owned,reviewRequired:true})!,/reabierto/);
});

// ---- Neighbourhood answers (2026-11-15) -----------------------------------------
test('una respuesta del barrio guardada en la ficha no desbloquea ninguna etapa ni cambia su prioridad',()=>{
 const answer={createdAt:1,costUsd:0.05,evidenceType:'Respuestas sintéticas del barrio; no cuentan como origen ni validan demanda',fit:'close',fitReason:'Se parecen.',
  respondents:[{residentId:'lucia',name:'Lucía',age:34,occupation:'Encargada',resemblance:'Turnos',answer:'Me pasa.',saysItAs:'se me pierden los turnos'}],
  suggestedQueries:['se me pierden los turnos'],signalsAtAsk:1,originsAtAsk:1,
  // Fields a careless writer could add: none of them is read as evidence anywhere.
  signalEvidence:[quote({id:'falsa',originKey:'barrio:1'}),quote({id:'falsa-2',originKey:'barrio:2'})],research:{recommendation:'explore',sources:[{url:'https://example.test/x'}]}};
 // Without a verified quote a real card cannot be investigated, whatever the neighbourhood said.
 const bare={...signal,signalEvidence:[]};
 for(const card of [signal,bare,{...signal,signalNature:'app_defect',captive:false},{...signal,signalNature:'unmet_need',captive:false,solver:'owner_only'}]){
  const asked={...card,neighborhood:answer,neighborhoodStatus:'ready',neighborhoodError:null};
  const strip=(eligibility:any)=>{const {canAskNeighborhood,neighborhoodBlockedReason,...rest}=eligibility;return rest;};
  assert.deepEqual(strip(opportunityEligibility(asked,events)),strip(opportunityEligibility(card,events)));
  assert.equal(researchBlockReason(asked,[]),researchBlockReason(card,[]));
  assert.equal(signalResearchPriority(asked),signalResearchPriority(card));
  assert.equal(canAutoInvestigateSignal(asked),canAutoInvestigateSignal(card));
  assert.deepEqual(rankAutoResearchSignals([asked]).length,rankAutoResearchSignals([card]).length);
 }
 assert.match(researchBlockReason({...bare,neighborhood:answer},[])!,/cita real con enlace/);
 // A synthetic card that somehow carries one is no more real for it.
 assert.equal(isRealSignal({...opportunity,neighborhood:answer} as any),false);
 assert.match(ideaBlockReason({...signal,neighborhood:answer})!,/Investiga primero/);
});

test('researchClosure: solo cierra si tiene la cita decisiva y la alternativa corresponde a esa fuente', () => {
 const real={provenance:{realSignal:true},signalEvidence:[]} as any,sources=[{title:'Fuente',url:'https://example.test/fuente'}];
 const report=(patch:Record<string,unknown>)=>({...real,research:{sources,recommendation:'insufficient_evidence',saturation:'crowded',...patch}});
 assert.equal(researchClosure(report({recommendation:'resolved',saturation:'open'})),null);
 assert.equal(researchClosure(report({})),null);
 const decisiveEvidence={kind:'covered',url:sources[0].url,alternative:'Turnario',quote:'Se intercambian turnos con un toque en el móvil.',criterion:'Intercambiar turnos desde el móvil.'};
 const resolved={recommendation:'resolved',assessment:'supported',decisiveEvidence,alternatives:[{name:'Turnario',url:sources[0].url,sourceVerified:true}]};
 assert.equal(researchClosure(report(resolved)),'resolved');
 assert.equal(researchClosure(report({...resolved,alternatives:[]})),null);
 assert.equal(researchClosure(report({...resolved,assessment:'provisional'})),null);
 for(const saturation of ['open','contested','unknown'])assert.equal(researchClosure(report({saturation})),null);
 assert.equal(researchClosure(report({recommendation:'explore'})),null);
 assert.equal(researchClosure(report({sources:[]})),null);
 assert.equal(researchClosure(report({recommendation:'resolved',sources:[{url:'javascript:alert(1)'}]})),null);
 assert.equal(researchClosure({...report({recommendation:'resolved'}),provenance:{realSignal:false}}),null);
 assert.equal(researchClosure(real),null);
 const dismissed=(rule:string,actor='system')=>({...real,status:'dismissed',reviewHistory:[{kind:'dismiss',actor,rule}]});
 assert.equal(screenedOut(dismissed('research')),'research');
 assert.equal(screenedOut(dismissed('research','observer')),null);
 assert.equal(screenedOut(dismissed('otra')),null);
});
