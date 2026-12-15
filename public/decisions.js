import {trUI} from './language.js';
import {conflictingTest,interviewRound} from './validation.js';
import {caseHref} from './navigation.js';

const key='assay:mesa:read-v1';
const escapeText=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
let memory=new Map(),storageFailed=false;
function readVersions(){
 if(storageFailed)return memory;
 try{
  const entries=JSON.parse(localStorage.getItem(key)??'[]');
  if(Array.isArray(entries))memory=new Map(entries.slice(-2000).filter(row=>Array.isArray(row)&&row.length===2&&row.every(value=>typeof value==='string')));
 }catch{ /* Use the last readable version if the browser blocks storage. */ }
 return memory;
}
export function readCase(id,revision){
 if(!id||!revision)return;
 const seen=readVersions();
 seen.delete(id);seen.set(id,revision);
 if(seen.size>2000)seen.delete(seen.keys().next().value);
 try{localStorage.setItem(key,JSON.stringify([...seen]));}catch{storageFailed=true;}
}

export function nextStep(card){
 if(!card)return 'Crear';
 if(card.status==='dismissed'){
  if(card.comparison==='contradicts')return 'Revisar descarte';
  if(card.comparison==='confirms'||card.comparison==='inconclusive')return 'Comparada';
  return card.newSignalsSinceDismissal>0?'Comparar descarte':'Descartada';
 }
 if(card.status==='researching')return 'Investigando';
 if(card.conflict||conflictingTest(card))return 'Revisar contradicción';
 if(card.waitingCondition)return 'En espera';
 if(card.interviewReview?.stale||card.reviewRequired||(card.interviewReview?.ready&&card.approved===false))return 'Revalidar';
 const test=Array.isArray(card.contrastTests)?card.contrastTests.at(-1):null;
 if((card.lastTest??test?.outcome)==='waiting'&&(card.testAt??test?.createdAt)>=(card.signalsUpdatedAt??0)
  &&(!test||test.researchRevision===card.researchRevision))return 'En espera';
 if(card.approved){
  const round=card.round??interviewRound(card).summary;
  if(round.completed===5)return ({continue:'Probar propuesta',stop:'Revisar cierre',reframe:'Reformular'})[round.decision]||'Decidir tras entrevistas';
  return 'Entrevistar';
 }
 if(card.interviewReview&&!card.interviewReview.stale&&!card.interviewReview.ready)return 'Revisar cierre';
 if((card.taskOriginCount??card.eligibility?.verifiedEvidenceOrigins??card.originCount)<3&&card.research?.recommendation!=='resolved')return 'Acotar';
 if(!card.research)return 'Investigar';
 if(card.research.assessment!=='supported')return card.research.recommendation==='insufficient_evidence'?'Acotar':'Contrastar';
 if(card.research.recommendation==='explore')return 'Decidir entrevistas';
 return 'Revisar cierre';
}
export function changesSinceReview(cards){
 const read=readVersions(),order=['Revisar contradicción','Decidir tras entrevistas','Reformular','Probar propuesta','Revalidar','Revisar descarte','Decidir entrevistas','Contrastar','Entrevistar','Comparar descarte','Investigar','Revisar cierre','Acotar'];
 return cards.filter(card=>card.revision&&card.provenance?.realSignal&&card.title
  &&card.revision!==read.get(card.id)&&order.includes(nextStep(card))&&(card.researchPriority!=='low'||card.status==='dismissed'))
  .sort((a,b)=>order.indexOf(nextStep(a))-order.indexOf(nextStep(b))||(b.signalsUpdatedAt??0)-(a.signalsUpdatedAt??0));
}
export function renderChanges(cards){
 if(!cards?.some(card=>card.revision))return '';
 const changes=changesSinceReview(cards);
 const note=storageFailed?trUI('El navegador solo puede recordar las marcas mientras esta pestaña siga abierta.'):trUI('«Vista» guarda esta versión en el navegador. Si cambia, volverá a aparecer.');
 const title=changes.length?`${trUI("Qué cambió ·")} `+changes.length+` ${trUI("sin revisar")}`:trUI('Sin cambios pendientes');
 const rows=changes.map(card=>{
  const id=escapeText(card.id),step=trUI(nextStep(card));
  const pane=card.research&&card.status!=='dismissed'?'research':'signal';
  const notice=card.newSignalsSinceDismissal>0?' · +'+Number(card.newSignalsSinceDismissal)+` ${trUI("tras el descarte")}`:'';
  return '<li><a href="'+caseHref(card.id,pane)+'" data-open-opportunity="'+id+'" data-view="opportunities" data-focus-key="news:'+id+'"><b>'+step+notice+'</b><span>'+escapeText(card.title)+'</span></a>'+
   '<button class="text-button" type="button" data-mark-read="'+id+'" data-focus-key="mark-read:'+id+'" data-version="'+escapeText(card.revision)+'" aria-label="'+trUI('Marcar vista la versión de')+' '+escapeText(card.title)+'">'+trUI('Vista')+'</button></li>';
 }).join('');
 const first=changes[0];
 return '<details class="changes" data-evidence="changes"><summary data-focus-key="changes"><strong>'+title+'</strong>'+
 (first?'<span>'+trUI(nextStep(first))+' · '+escapeText(first.title)+'</span>':'')+'</summary><div>'+
 '<p class="source-note">'+note+'</p>'+
 (rows?'<ul>'+rows+'</ul>':'')+'</div></details>';
}
