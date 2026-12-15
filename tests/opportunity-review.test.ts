import test from 'node:test';
import assert from 'node:assert/strict';
import {availableReviewEvidence,buildOpportunityReview} from '../src/opportunity-review.ts';
import {SimulationEngine} from '../src/simulation/engine.ts';
import {Storage} from '../src/storage.ts';
import {BudgetLedger} from '../src/budget.ts';
import type {Opportunity,WorldEvent} from '../src/simulation/types.ts';

const clock={realTime:Date.parse('2026-11-11T18:00:00Z'),simTime:Date.parse('2026-11-12T08:00:00Z')};
function opportunity(patch:Partial<Opportunity>={}):Opportunity {
 return {id:'case',title:'Una necesidad por contrastar',problem:'Hipótesis sintética',status:'researched',agentIds:['lucia'],evidenceIds:['old'],counterEvidenceIds:['counter'],createdAt:clock.simTime-1000,updatedAt:clock.simTime-1000,confidenceLabel:'Hipótesis sintética',synthetic:true,limitations:['No valida demanda humana.'],resolved:true,
  research:{summary:'Informe anterior',recommendation:'explore',sources:[{title:'Fuente',url:'https://example.org/original'}]},researchError:'Fallo previo conservado',prototype:{id:'old-prototype',path:'old/index.html'},prototypeError:'Fallo de prototipo conservado',costUsd:1.25,reservations:[{id:'uncertain',maxUsd:.5}],reviewHistory:[{kind:'simulator_artifact',previousStatus:'candidate',reason:'Historial antiguo conservado'}],...patch};
}
function event(id:string,patch:Partial<WorldEvent>={}):WorldEvent {
 return {id,title:`Experiencia ${id}`,description:'Acontecimiento ejecutado',simTime:clock.simTime,realTime:clock.realTime,source:'local',kind:'action',outcome:'applied',agentIds:['lucia'],...patch};
}
function dismissed(patch:Partial<Opportunity>={}):Opportunity {
 return buildOpportunityReview(opportunity(patch),[],{action:'dismiss',reason:'La alternativa existente ya atiende este caso.'},clock);
}

test('discarding records the observer reason and preserves every report, prototype and obligation',()=>{
 const original=opportunity(),before=structuredClone(original);
 const reviewed=buildOpportunityReview(original,[],{action:'dismiss',reason:'  Una herramienta existente ya resuelve este caso.  '},clock);
 assert.equal(reviewed.status,'dismissed');assert.equal(reviewed.resolved,false);assert.equal(reviewed.dismissalReason,'Una herramienta existente ya resuelve este caso.');
 assert.equal(reviewed.dismissedAt,clock.realTime);assert.equal(reviewed.updatedAt,clock.simTime);
 for(const key of ['research','researchError','prototype','prototypeError','costUsd','reservations','evidenceIds','counterEvidenceIds'])assert.deepEqual(reviewed[key],original[key]);
 const history=reviewed.reviewHistory as any[];assert.equal(history.length,2);assert.deepEqual(history[0],(original.reviewHistory as any[])[0]);
 assert.deepEqual(history[1],{kind:'dismiss',reason:'Una herramienta existente ya resuelve este caso.',actor:'observer',realTime:clock.realTime,simTime:clock.simTime,previousStatus:'researched',evidenceIdsSnapshot:['old'],counterEvidenceIdsSnapshot:['counter']});
 assert.deepEqual(original,before);
});

test('only unused executed experiences are offered, capped at the latest thirty without mutating inputs',()=>{
 const original=opportunity({reviewHistory:[{kind:'reopen',evidenceIds:['previously-used']},{kind:'dismiss',evidenceIdsSnapshot:['historic-used']}]});
 const examples=[event('old'),event('counter'),event('previously-used'),event('historic-used'),event('rejected',{outcome:'rejected'}),event('initial',{source:'initial'}),event('intervention',{source:'intervention'}),event('unknown',{source:'mystery' as any}),event('unexecuted',{kind:'unknown',outcome:undefined}),event('reflection',{source:'claude',kind:'reflection',outcome:undefined})];
 assert.deepEqual(availableReviewEvidence(original,examples).map(item=>item.id),['reflection']);
 const many=Array.from({length:35},(_,index)=>event(`new-${index}`,{simTime:clock.simTime+index}));const before=structuredClone(many);
 const available=availableReviewEvidence(original,many);assert.equal(available.length,30);assert.equal(available[0].id,'new-34');assert.equal(available.at(-1)!.id,'new-5');
 available[0].title='Changed copy';assert.deepEqual(many,before);
 assert.equal(availableReviewEvidence({},[{id:'minimal',source:'local',kind:'completion'}])[0].id,'minimal');
});

test('reopening links new evidence and keeps independent research and prototype snapshots for review',()=>{
 const original=dismissed({diagnosticOnly:true}),events=[event('new-dialogue',{source:'claude',kind:'conversation',agentIds:['marcos']})];
 const reopened=buildOpportunityReview(original,events,{action:'reopen',reason:'El diálogo aporta un caso que conviene revisar.',evidenceIds:['new-dialogue']},clock);
 assert.equal(reopened.status,'observing');assert.equal(reopened.resolved,false);assert.equal(reopened.diagnosticOnly,false);assert.equal(reopened.dismissalReason,null);
 assert.equal(reopened.reviewRequired,true);assert.equal(reopened.manualResearchOnly,true);assert.equal(reopened.prototypeStale,true);
 assert.equal(reopened.researchReviewRequired,true);assert.equal(reopened.prototypeReviewRequired,true);assert.equal(reopened.reopenedAt,clock.realTime);
 assert.deepEqual(reopened.evidenceIds,['old','new-dialogue']);assert.deepEqual(reopened.agentIds,['lucia','marcos']);
 const entry=(reopened.reviewHistory as any[]).at(-1);
 assert.equal(entry.kind,'reopen');assert.equal(entry.actor,'observer');assert.equal(entry.humanValidated,false);assert.equal(entry.evidenceType,'simulation_events');
 assert.deepEqual(entry.researchSnapshot,original.research);assert.equal(entry.researchErrorSnapshot,original.researchError);assert.deepEqual(entry.prototypeSnapshot,original.prototype);
 assert.deepEqual(reopened.research,original.research);assert.deepEqual(reopened.prototype,original.prototype);
 (reopened.research as any).summary='Una investigación posterior';assert.equal(entry.researchSnapshot.summary,'Informe anterior');
 assert.equal(availableReviewEvidence(reopened,events).length,0);
});

test('a manual observation can reopen without fabricating an executed event or human validation',()=>{
 const original=dismissed({diagnosticOnly:true}),events=[event('old')],before=structuredClone(events);
 const note='He encontrado una situación distinta que merece contrastarse con personas.';
 const reopened=buildOpportunityReview(original,events,{action:'reopen',reason:note,sourceUrl:'https://example.org/nueva-observacion'},clock);
 const entry=(reopened.reviewHistory as any[]).at(-1);
 assert.equal(entry.evidenceNote,note);assert.equal(entry.evidenceType,'manual_note');assert.equal(entry.humanValidated,false);assert.equal(entry.actor,'observer');
 assert.equal(entry.sourceUrl,'https://example.org/nueva-observacion');assert.deepEqual(entry.evidenceIds,[]);
 assert.deepEqual(reopened.evidenceIds,original.evidenceIds);assert.deepEqual(events,before);assert.equal(reopened.reviewRequired,true);
});

test('used event IDs and normalized manual notes cannot reopen the same case repeatedly',()=>{
 const once=buildOpportunityReview(dismissed(),[],{action:'reopen',reason:'Apareció otra necesidad al hablar de los horarios.'},clock);
 const again=buildOpportunityReview(once,[],{action:'dismiss',reason:'La revisión no cambia el diagnóstico.'},clock);
 assert.throws(()=>buildOpportunityReview(again,[],{action:'reopen',reason:'  APARECIÓ  otra necesidad\nAL hablar de los horarios. '},clock),/ya se utilizó/);
 const byEvent=buildOpportunityReview(dismissed(),[event('new')],{action:'reopen',reason:'Nuevo diálogo relevante',evidenceIds:['new']},clock);
 const rejectedAgain=buildOpportunityReview(byEvent,[],{action:'dismiss',reason:'Revisión terminada sin cambios.'},clock);
 assert.throws(()=>buildOpportunityReview(rejectedAgain,[event('new')],{action:'reopen',reason:'Misma experiencia',evidenceIds:['new']},clock),/nuevos para esta ficha/);
 assert.throws(()=>buildOpportunityReview(dismissed(),[],{action:'dismiss',reason:'Segunda pulsación'},clock),/ya está descartada/);
 assert.throws(()=>buildOpportunityReview(once,[],{action:'reopen',reason:'Segunda pulsación con la misma nota.'},clock),/Solo se puede reabrir/);
});

test('invalid input, evidence and source URLs are rejected before changing the original case',()=>{
 const original=dismissed(),before=structuredClone(original);
 const bad=[null,{action:'delete',reason:'No autorizado'},{action:'reopen',reason:'ab'},{action:'reopen',reason:'x'.repeat(2001)},{action:'reopen',reason:'Corto'},{action:'reopen',reason:'Nueva razón',evidenceIds:['old']},{action:'reopen',reason:'Nueva razón',evidenceIds:['missing']},{action:'reopen',reason:'Nueva razón',evidenceIds:['new','new']},{action:'reopen',reason:'Nueva razón',evidenceIds:Array.from({length:11},(_,index)=>`id-${index}`)},{action:'reopen',reason:'Una nota nueva suficientemente larga',sourceUrl:'javascript:alert(1)'},{action:'reopen',reason:'Una nota nueva suficientemente larga',sourceUrl:'https://user:password@example.org/'},{action:'reopen',reason:'Nueva razón',evidenceNote:'x'.repeat(4001)}];
 for(const input of bad){assert.throws(()=>buildOpportunityReview(original,[event('new')],input,clock));assert.deepEqual(original,before);}
 for(const badEvent of [event('bad',{outcome:'rejected'}),event('bad',{source:'initial'}),event('bad',{source:'intervention'}),event('bad',{source:'unknown' as any}),event('bad',{kind:'other',outcome:undefined})])assert.throws(()=>buildOpportunityReview(original,[badEvent],{action:'reopen',reason:'Nueva evidencia',evidenceIds:['bad']},clock),/ejecutados nuevos/);
 assert.throws(()=>buildOpportunityReview(original,[],{action:'reopen',reason:'Una nota manual con nueva información.'},{...clock,realTime:NaN}),/fechas válidas/);
});

test('review persistence keeps manual reopening of a legacy artifact across restarts without API calls',async()=>{
 const storage=new Storage(':memory:');try{
  const engine=new SimulationEngine(storage,{now:()=>clock.realTime});let paid=0;
  engine.setDecisionProvider(async()=>{paid++;throw new Error('No debe llamarse durante revisión.');});
  engine.setExternalActionProvider(async()=>{paid++;throw new Error('No debe llamarse durante revisión.');});
  await engine.mutate(world=>{
   world.status='paused';world.pauseReason='Conservar esta pausa';
   world.events.push(event('rule-failure',{outcome:'rejected',issueKey:'food-access'}));
   world.opportunities.push(opportunity({id:'legacy',title:'Examinar una fricción cotidiana: food-access',issueKey:'food-access',status:'dismissed',diagnosticOnly:true,evidenceIds:['rule-failure']}));
  });
  const before=engine.getState();
  assert.throws(()=>engine.reviewOpportunity('missing',{action:'dismiss',reason:'No existe'}),/no encontrada/);
  engine.reviewOpportunity('legacy',{action:'reopen',reason:'Una observación manual distinta que merece una revisión posterior.'});
  const current=engine.getState();assert.equal(current.opportunities[0].status,'observing');assert.equal(current.status,before.status);assert.equal(current.pauseReason,before.pauseReason);
  assert.deepEqual(current.events,before.events);assert.deepEqual(current.agents,before.agents);assert.deepEqual(current.stats,before.stats);assert.equal(paid,0);
  const reopened=new SimulationEngine(storage,{now:()=>clock.realTime});assert.deepEqual(reopened.getState(),current);
  const snapshot=reopened.getState();assert.throws(()=>reopened.reviewOpportunity('legacy',{action:'reopen',reason:'Otra pulsación repetida'}));assert.deepEqual(reopened.getState(),snapshot);
 }finally{storage.close();}
});

test('discarding and reopening leave settled charges and uncertain budget reservations intact',async()=>{
 const storage=new Storage(':memory:');try{
  const budget=new BudgetLedger(storage,{now:()=>clock.realTime});budget.configure({cycleStart:'2026-11-01',cycleEnd:'2026-12-01'});
  budget.reserve({id:'paid',category:'life',maxUsd:1,model:'fake-model',purpose:'Coste anterior'});budget.settle('paid',{actualUsd:.75,usage:{}});
  budget.reserve({id:'uncertain',category:'life',maxUsd:.5,model:'fake-model',purpose:'Obligación conservada'});
  const engine=new SimulationEngine(storage,{now:()=>clock.realTime});await engine.mutate(world=>world.opportunities.push(opportunity()));
  const before=budget.summary();
  await engine.serialOperation(()=>engine.reviewOpportunity('case',{action:'dismiss',reason:'Existe una solución suficiente.'}));
  await engine.serialOperation(()=>engine.reviewOpportunity('case',{action:'reopen',reason:'Una observación nueva que debe contrastarse antes de invertir más.'}));
  assert.deepEqual(budget.summary(),before);
 }finally{storage.close();}
});
