import {test} from 'node:test';
import assert from 'node:assert/strict';
import {projectWorld, isCurrentApproval, searchOpportunities} from '../src/panel-state.ts';
import {caseHref,parseNavigation} from '../public/navigation.js';
import {renderClusters, renderEvidenceCounts} from '../public/signals-view.js';

const url='https://example.test/plan';
function approved():any {
 const signalEvidence=[1,2,3].map(id=>({id:String(id),source:'app_store',url:url+id,originKey:'author'+id,
   quote:id===2?'Quisiera planificar los miércoles con la despensa.':'Demanda real.',verification:'verbatim'}));
 return {id:'signal-one',title:'Menú semanal',problem:'Despensa',signalEvidence,provenance:{realSignal:true},solver:'third_party',
  status:'researched',researchRevision:'rev',research:{recommendation:'explore',assessment:'supported',
    sources:[{url}],alternatives:[{name:'Cooklist',sourceVerified:true,url}],decisiveEvidence:{kind:'gap',url,alternative:'Cooklist',
    quote:'No se puede generar un menú semanal usando la despensa.',criterion:'Generar un menú semanal usando la despensa'}},
  interviewReview:{ready:true,reviewedAt:100,researchRevision:'rev',evidenceIds:['1','2','3'],note:'Una prueba'},
  interviewNotes:[{note:'secreto-local'}]};
}
test('solo una aprobación vigente suma a Nichos y al resumen de Señales',()=>{
 const card=approved();
 const read=()=>projectWorld({opportunities:[card],agents:[]} as any,'niches').opportunities[0] as any;
 assert.equal(isCurrentApproval(card),true);
 assert.equal(read().interviewReview.ready,true);
 card.interviewReview.stale=true;
 assert.equal(read().interviewReview?.ready===true,false);
 card.interviewReview.stale=false;
 card.researchRevision='nueva';
 assert.equal(isCurrentApproval(card),false);
 card.interviewReview.researchRevision='nueva';
 assert.equal(isCurrentApproval(card),true);
 card.signalEvidence[1].url='';
 assert.equal(isCurrentApproval(card),false);
 assert.match(renderEvidenceCounts(card),/2 orígenes/);
 assert.equal(JSON.stringify(read()).includes('secreto-local'),false);
});
test('corroborar el paso requiere tres procedencias dentro de la selección y una corrección cambia la versión',()=>{
 const card=approved();
 const read=()=>projectWorld({opportunities:[card],agents:[]} as any,'signals').opportunities[0] as any;
 const original=read().revision;
 card.signalEvidence[0].url+='-corregida';
 assert.notEqual(read().revision,original);
 card.signalEvidence.push({...card.signalEvidence[0],id:'4'});
 card.interviewReview.evidenceIds.push('4');
 card.interviewReview.taskEvidenceIds=['1','2','4'];
 assert.equal(isCurrentApproval(card),false);
 card.interviewReview.taskEvidenceIds=['1','2','3'];
 assert.equal(isCurrentApproval(card),true);
 card.signalEvidence[2].verification='unverified';
 assert.equal(isCurrentApproval(card),false);
});
test('búsqueda ampliada recupera citas posteriores, alternativas y motivos sin volcar datos privados',()=>{
 const card=approved();
 const search=(s:string)=>searchOpportunities([card],s);
 assert.equal(search('miercoles Cooklist')[0].id,card.id);
 assert.match(search('cooklist')[0].excerpt,/Cooklist/);
 assert.deepEqual(search('secreto-local'),[]);
 card.dismissalReason='Ya lo soluciona otra aplicación';
 assert.equal(search('aplicacion')[0].id,card.id);
 assert.deepEqual(search('no-existe'),[]);
});
test('el enlace a un caso incluye la pestaña y solo permite identificadores opacos',()=>{
 for(const pane of ['signal','research','idea','history']){
  assert.deepEqual(parseNavigation(caseHref('signal-123',pane)),{view:'opportunities',section:'list',caseId:'signal-123',pane});
 }
 for(const hash of ['#opportunities/case/../idea','#opportunities/case/%2F/idea','#opportunities/case/a/__proto__'])
  assert.deepEqual(parseNavigation(hash),{view:'signals'});
});
test('al cambiar filtros, ni el error ni la espera conservan la acción del expediente anterior',()=>{
 const cluster={id:'a',nicheId:'n',title:'Problema anterior',signals:[{quote:'Una evidencia'}],independentOrigins:3};
 const data={niches:[],clusters:[cluster],page:{filter:'play',query:'',niche:'',offset:0,limit:10,total:1},minIndependentSignals:3,
  clusterTotals:{all:1},clusterStages:{play:1}};
 const state={clusterFilter:'play',query:'',niche:'',pageOffset:0,pageLimit:10};
 assert.match(renderClusters(data,state),/data-cluster-promote/);
 for(const error of ['', 'Fallo de red'])assert.doesNotMatch(renderClusters(data,{...state,query:'otra',error}),/data-cluster-promote/);
});
import {changesSinceReview,readCase,renderChanges,nextStep} from '../public/decisions.js';
test('la bandeja de cambios recuerda solo versiones marcadas y escapa títulos',()=>{
 const card={...approved(),revision:'one',title:'<b>Prueba</b>'};
 assert.match(renderChanges([card]),/&lt;b&gt;/);
 assert.equal(changesSinceReview([card]).length,1);
 readCase(card.id,'one');
 assert.equal(changesSinceReview([card]).length,0);
 assert.equal(changesSinceReview([{...card,revision:'two'}]).length,1);
});
test('la espera y la comparación caducan con la evidencia, y una decisión negativa no vuelve a pedir entrevistas',()=>{
 const card=approved();
 card.interviewReview.ready=false;
 assert.equal(nextStep(card),'Revisar cierre');
 card.contrastTests=[{outcome:'waiting',createdAt:100,researchRevision:card.researchRevision}];
 card.signalsUpdatedAt=90;
 assert.equal(nextStep(card),'En espera');
 card.signalsUpdatedAt=110;
 assert.equal(nextStep(card),'Revisar cierre');
 card.status='dismissed';card.dismissedAt=10;card.newSignalsSinceDismissal=1;card.dismissalReason='Ya hay una alternativa';
 card.dismissalComparison={outcome:'contradicts',dismissedAt:10,newSignalsSinceDismissal:1,reason:card.dismissalReason,signalsUpdatedAt:110,evidenceIds:['1','2','3'],researchRevision:card.researchRevision};
 const row=()=>projectWorld({opportunities:[card],agents:[]} as any,'signals').opportunities[0];
 assert.equal(nextStep(row()),'Revisar descarte');
 card.signalEvidence[0].id='nueva';
 assert.equal(nextStep(row()),'Comparar descarte');
});

test('una condición de revisión vigente mantiene el caso en espera hasta que se cumple',()=>{
 const row={...approved(),waitingCondition:true};
 assert.equal(nextStep(row),'En espera');
 assert.deepEqual(changesSinceReview([{...row,revision:'new'}]),[]);
 assert.equal(nextStep({...row,waitingCondition:false,approved:true}),'Entrevistar');
});

test('la marca Vista se conserva en memoria cuando se agota la cuota del navegador',async()=>{
 const original=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
 try{
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
   getItem(){return '[]';},setItem(){throw Error('Storage quota');}
  }});
  const decisions=await import('../public/decisions.js?quota');
  const row={...approved(),revision:'one'};
  decisions.readCase(row.id,row.revision);
  assert.deepEqual(decisions.changesSinceReview([row]),[]);
  assert.equal(decisions.changesSinceReview([{...row,revision:'two'}]).length,1);
  assert.match(decisions.renderChanges([row]),/esta pestaña siga abierta/);
 }finally{
  if(original)Object.defineProperty(globalThis,'localStorage',original);
  else Reflect.deleteProperty(globalThis,'localStorage');
 }
});
