import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {createWorld} from '../src/simulation/seed.ts';
import * as languages from '../public/language.js';
import * as navigation from '../public/navigation.js';
import {residentToolSummary} from '../public/resident-tools.js';
import {neighborhoodLighting} from '../public/neighborhood-model.js';
import * as decisions from '../public/decisions.js';
import * as business from '../public/business.js';
import * as hypotheses from '../public/hypotheses.js';
import {interviewEvidence} from '../public/validation.js';
import * as contrast from '../public/contrast.js';
import {renderPotential} from '../public/potential.js';
import * as signalsView from '../public/signals-view.js';

// Exercise the real UI controller and its returned markup without a browser or API.
function ui(hash='#overview',world=createWorld(0),options:any={}) {
 const elements=new Map<string,any>(),documentListeners=new Map<string,Function[]>(),windowListeners=new Map<string,Function[]>();
 const requests:any[]=[];let formValues:Record<string,any>={};
 function element(selector:string) {
  if(elements.has(selector))return elements.get(selector);
  const classes=new Set<string>(),attributes=new Map();
  const style:Record<string,any>={setProperty:(key:string,value:string)=>{style[key]=value;}};
  const value:any={textContent:'',innerHTML:'',dataset:{},style,hidden:false,isConnected:true,attributes,
   classList:{contains:(key:string)=>classes.has(key),add:(key:string)=>classes.add(key),remove:(key:string)=>classes.delete(key),toggle:(key:string,force:boolean)=>force?classes.add(key):classes.delete(key)},
   setAttribute:(key:string,value:string)=>attributes.set(key,value),removeAttribute:(key:string)=>attributes.delete(key),
   focus:()=>{},addEventListener:(type:string,handler:Function)=>{(value.listeners[type]??=[]).push(handler);},listeners:{},
   querySelector:()=>null,querySelectorAll:()=>[],contains:()=>false,matches:()=>false,
   value:'',open:false,reportValidity:()=>true,reset:()=>{formValues={};},append:()=>{},remove:()=>{},
   showModal:()=>{value.open=true;},close:()=>{value.open=false;for(const handler of value.listeners.close||[])handler();},
  };elements.set(selector,value);return value;
 }
 const nav=['overview','residents','conversations','signals','opportunities','budget'].map(view=>{const el=element(`nav-${view}`);el.dataset.view=view;return el;});
 // On a narrow screen the three views of the neighbourhood share one entry of the bottom bar.
 const barrio=element('nav-barrio');barrio.dataset.view='overview';barrio.dataset.navGroup='barrio';nav.push(barrio);
 const add=(map:Map<string,Function[]>,type:string,handler:Function)=>map.set(type,[...(map.get(type)||[]),handler]);
 const location:any={origin:'http://127.0.0.1:4317'};let currentHash=hash;
 Object.defineProperty(location,'hash',{get:()=>currentHash,set:value=>{currentHash=value;for(const handler of windowListeners.get('hashchange')||[])handler();}});
 const document:any={querySelector:element,querySelectorAll:(selector:string)=>selector==='.nav-item'?nav:selector==='dialog'?[...elements].filter(([key])=>/^#[a-z-]+-dialog$/.test(key)).map(([,item])=>item):[],createElement:()=>element(`created-${elements.size}`),body:{style:{}},activeElement:element('active'),hidden:false,addEventListener:(type:string,handler:Function)=>add(documentListeners,type,handler)};
 if(options.viewReads)document.documentElement={dataset:{panelReads:'view'}};
 const fixture:any={world,budget:{},connection:{},system:{},...options.fixture};
 class FormData {
  get(name:string){return formValues[name]??null;}
  getAll(name:string){return Array.isArray(formValues[name])?formValues[name]:formValues[name]?[formValues[name]]:[];}
 }
 const context=vm.createContext({...languages,...navigation,...signalsView,...decisions,...contrast,...hypotheses,...business,interviewEvidence,renderPotential,residentToolSummary,neighborhoodLighting,document,location,window:{addEventListener:(type:string,handler:Function)=>add(windowListeners,type,handler),scrollTo:()=>{}},
  icon:()=>'<svg aria-hidden="true"></svg>',mountIcons:()=>{},URL,Intl,Date,AbortController,FormData,setTimeout:()=>0,clearTimeout:()=>{},setInterval:()=>0,
  // The panel keeps its filters for the session; a test that cares hands in the storage, the rest run without one.
  ...(options.storage?{sessionStorage:options.storage}:{}),
  // The width of the window, for a test that cares; without it the panel takes a wide window, as before.
  ...(options.matchMedia?{matchMedia:options.matchMedia}:{}),
  fixture,fetch:async(path:string,init:any)=>{
   requests.push({path,...init});
   const error=init.method==='POST'?options.error:null;
   // Signal routes answer with the signals view; everything else with the state snapshot.
   const body=error?{error}:options.respond?.(path,init)??(path.startsWith('/api/signals')?options.signals??{}:fixture);
   return {ok:!error,status:error?400:200,headers:{get:(key:string)=>key==='etag'?'"fixture-tag"':'application/json'},json:async()=>body};
  },
 });
 const source=readFileSync(new URL('../public/app.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'').replace(/^void refresh\(\);$/m,'');
 vm.runInContext(source,context);vm.runInContext('snapshot=normalize(fixture);renderHeader();renderView();',context);
 function click(dataset:Record<string,string>,modifiers:Record<string,unknown>={}) {
  let prevented=false;
  const button={tagName:'A',disabled:false,dataset,classList:{contains:()=>false}};
  const event={target:{closest:(selector:string)=>selector==='.map-person'?null:button},button:0,preventDefault:()=>{prevented=true;},...modifiers};
  for(const handler of documentListeners.get('click')||[])handler(event);
  return prevented;
 }
 async function submitForm(selector:string,values:Record<string,any>,submitter?:{value:string}){formValues=values;const form=element(selector);for(const handler of form.listeners.submit||[])await handler({preventDefault:()=>{},currentTarget:form,submitter});}
 const submit=(values:Record<string,any>)=>submitForm('#opportunity-review-form',values);
 // Events that bubble to the view container: change, input and submit of controls rendered inside it.
 async function viewEvent(type:string,target:Record<string,any>){
  let prevented=false;
  for(const handler of element('#view-content').listeners[type]||[])await handler({target:{dataset:{},...target},preventDefault:()=>{prevented=true;}});
  return prevented;
 }
 // A key pressed anywhere on the page. `target` stands for the element that has the focus.
 function key(name:string,target:Record<string,any>={},modifiers:Record<string,unknown>={}){
  let prevented=false;
  const event={key:name,defaultPrevented:false,target:{matches:()=>false,closest:(selector:string)=>selector==='.review'?{}:null,dataset:{},...target},preventDefault:()=>{prevented=true;},...modifiers};
  for(const handler of documentListeners.get('keydown')||[])handler(event);
  return prevented;
 }
 const posts=()=>requests.filter(request=>request.method==='POST').map(request=>({path:request.path,body:JSON.parse(request.body)}));
 const toasts=()=>[...elements].filter(([key])=>key.startsWith('created-')).map(([,item])=>item.innerHTML);
 const run=(code:string)=>vm.runInContext(code,context);
 const signalRead=()=>run('signalReads.get(signalReadKey())?.promise');
 const focusIn=(target:any)=>{for(const handler of documentListeners.get('focusin')||[])handler({target});};
 return {context,location,elements,nav,click,key,submit,submitForm,viewEvent,focusIn,posts,toasts,run,signalRead,requests,fixture,markup:()=>elements.get('#view-content').innerHTML};
}

test('los datos del Resumen navegan por enlace y mantienen el destino al volver; el día se dice una vez, en la barra',async()=>{
 const app=ui(),overview=app.markup();
 // What the neighbourhood is, in one line of links: no grid of metric cards.
 const facts=overview.match(/<p class="barrio-facts">.*?<\/p>/s)![0];
 assert.match(facts.replace(/<[^>]+>/g,''),/^16 habitantes en 7 hogares · \d+ oportunidad(es)? simuladas?$/);
 // The day already heads the bar of the neighbourhood, and there it leads to the activity of each day.
 assert.match(readFileSync(new URL('../public/index.html',import.meta.url),'utf8'),/<a id="sim-day" href="#conversations\/days" data-view="conversations" data-section="days">/);
 assert.equal(app.click({view:'conversations',section:'days'}),true);assert.equal(app.location.hash,'#conversations/days');app.click({view:'overview'});
 // Each link keeps its key, so a poll that repaints the view returns the focus to it.
 assert.doesNotMatch(overview,/metric-card|metric-grid|metric-value/);
 const anchors=[...facts.matchAll(/<a ([^>]*)>/g)];assert.equal(anchors.length,3);
 assert.deepEqual(anchors.map(anchor=>/data-focus-key="([^"]+)"/.exec(anchor[1])?.[1]),['fact:residents','fact:households','fact:opportunities']);
 const visited:string[]=[];
 for(const anchor of anchors){
  const href=/href="([^"]+)"/.exec(anchor[1])![1],view=/data-view="([^"]+)"/.exec(anchor[1])![1],section=/data-section="([^"]+)"/.exec(anchor[1])?.[1],metric=/data-metric="([^"]+)"/.exec(anchor[1])![1];
  assert.equal(app.click({view,metric,...(section?{section}:{})}),true);assert.equal(app.location.hash,href);visited.push(href);
 }
 app.location.hash=visited[1];assert.equal(app.elements.get('#page-title').textContent,'Hogares');
 assert.equal(app.nav.find(item=>item.dataset.view==='residents').attributes.get('aria-current'),'page');
 const before=app.location.hash;assert.equal(app.click({view:'residents'},{ctrlKey:true}),false);assert.equal(app.location.hash,before);
 app.click({view:'opportunities'});
 await app.viewEvent('change',{id:'opportunity-status',value:'resolved'});
 await app.viewEvent('change',{id:'opportunity-origin',value:'synthetic'});
 await app.viewEvent('change',{id:'opportunity-stage',value:'researched'});
 await app.viewEvent('input',{id:'mesa-query',value:'búsqueda previa'});
 app.click({view:'overview'});app.click({view:'opportunities',metric:'opportunities',section:'list'});
 assert.deepEqual(JSON.parse(app.run('JSON.stringify([opportunityStatusFilter,opportunityStageFilter,opportunityOriginFilter,opportunityQuery,opportunityShowLow])')),['active','all','synthetic','',true]);
 // The search of Habitantes is cleared when its figure is the way in, and kept through its own tabs.
 app.run("residentQuery='lucía'");app.click({view:'residents',section:'households'});assert.equal(app.run('residentQuery'),'lucía');
 app.click({view:'overview'});app.click({view:'residents',metric:'residents',section:'people'});assert.equal(app.run('residentQuery'),'');
 app.click({view:'overview'});app.run("snapshot.world.status='running';renderView()");
 assert.doesNotMatch(app.markup(),/En vivo|En pausa/);
 app.run("snapshot.world.status='paused';renderView()");
 assert.match(app.markup(),/class="live-label">.*En pausa<\/span>/);
});

test('Hogares muestra siete grupos, conserva los dieciséis perfiles y abre el seleccionado',()=>{
 const app=ui('#residents/households');
 assert.equal((app.markup().match(/class="household-group"/g)||[]).length,7);
 assert.equal((app.markup().match(/class="household-member"/g)||[]).length,16);
 assert.equal(app.elements.get('#page-title').textContent,'Hogares');
 app.click({resident:'lucia'});
 assert.equal(vm.runInContext('selectedResident',app.context),'lucia');
 assert.match(app.elements.get('#resident-detail').innerHTML,/Lucía Vega/);
});

test('Días filtra la fecha elegida y el enlace de conversaciones funciona con acciones talk',()=>{
 const world=createWorld(0);world.events=[
  {id:'old',simTime:Date.parse('2026-11-10T21:00:00Z'),realTime:0,title:'Evento antiguo',description:'',source:'local',agentIds:[],kind:'action'},
  {id:'talk',simTime:Date.parse('2026-11-11T09:00:00Z'),realTime:0,title:'Conversación actual',description:'',source:'claude',agentIds:[],kind:'action',action:{kind:'talk',minutes:10}},
 ];
 const app=ui('#conversations/days',world);assert.match(app.markup(),/Conversación actual/);assert.doesNotMatch(app.markup(),/Evento antiguo/);
 const content=app.elements.get('#view-content');for(const handler of content.listeners.change)handler({target:{id:'activity-day',value:'2026-11-10'}});
 assert.match(app.markup(),/Evento antiguo/);assert.doesNotMatch(app.markup(),/Conversación actual/);
 app.location.hash='#conversations/talks';assert.match(app.markup(),/Conversación actual/);assert.doesNotMatch(app.markup(),/Evento antiguo/);
});


test('saltar al contenido mantiene la vista y no dispara una ruta ajena',()=>{
 const app=ui('#budget');let prevented=false;
 for(const handler of app.elements.get('.skip-link').listeners.click)handler({preventDefault:()=>{prevented=true;}});
 assert.equal(prevented,true);assert.equal(app.location.hash,'#budget');assert.equal(app.elements.get('#page-title').textContent,'Consumo');
});

test('una pausa con error conserva su motivo visible y la pausa manual no añade un aviso',()=>{
 const world=createWorld(0);world.status='paused';world.pauseReason='Respuesta incompleta: consumo registrado.';
 const app=ui('#overview',world);assert.equal(app.elements.get('#system-banner').hidden,false);
 assert.match(app.elements.get('#system-banner').innerHTML,/Respuesta incompleta: consumo registrado/);
 vm.runInContext("snapshot.world.pauseReason='Pausa del observador';renderHeader();",app.context);
 assert.equal(app.elements.get('#system-banner').hidden,true);
});

test('la velocidad real solo se dice mientras corre y difiere de la pedida, junto a la espera de Claude',()=>{
 const world=createWorld(0);world.speed=48;world.mode='claude';
 world.pendingDecision={id:'pending',agentId:'lucia',simTime:world.simTime};
 const app=ui('#overview',world);
 vm.runInContext('snapshot.connection.enabled=true;snapshot.system.effectiveSpeed=12.5;renderHeader();',app.context);
 assert.equal(app.elements.get('#speed-select').value,'48');
 assert.equal(app.elements.get('#effective-speed').textContent,'real 12,5×');
 // At the speed asked for there is nothing to add; before the first measure it says so.
 vm.runInContext('snapshot.system.effectiveSpeed=48;renderHeader();',app.context);assert.equal(app.elements.get('#effective-speed').textContent,'');
 vm.runInContext('snapshot.system.effectiveSpeed=undefined;renderHeader();',app.context);assert.equal(app.elements.get('#effective-speed').textContent,'Midiendo…');
 vm.runInContext('snapshot.system.effectiveSpeed=12.5;renderHeader();',app.context);
 assert.equal(app.elements.get('#simulation-wait').textContent,'Esperando a Claude');
 assert.equal(app.elements.get('#sync-status').hidden,true);
 vm.runInContext("snapshot.world.status='paused';renderHeader();",app.context);
 assert.equal(app.elements.get('#effective-speed').textContent,'');
 assert.equal(app.elements.get('#simulation-wait').textContent,'');
});

test('el selector usa la respuesta del control y revierte al objetivo confirmado si falla',async()=>{
 const world=createWorld(0);world.speed=6;
 const app=ui('#budget',world);
 const selector=app.elements.get('#speed-select');
 app.context.document.activeElement=selector;
 let releasePoll!: (data:unknown)=>void;
 const pendingPoll=new Promise(resolve=>{releasePoll=resolve;});
 const response=(data:unknown,ok=true)=>({ok,status:ok?200:400,headers:{get:()=> 'application/json'},json:async()=>data});
 app.context.fetch=async(path:string)=>path==='/api/state'?response(await pendingPoll):response({world:{...world,speed:48},system:{effectiveSpeed:null}});
 const earlierPoll=vm.runInContext('refresh()',app.context);
 selector.value='48';
 const control=vm.runInContext("control({action:'speed',speed:48})",app.context);
 assert.equal(selector.value,'6');
 assert.equal(await control,true);
 assert.equal(selector.value,'48');
 releasePoll({world,system:{effectiveSpeed:6}});
 await earlierPoll;
 assert.equal(vm.runInContext('snapshot.world.speed',app.context),48);
 assert.equal(app.elements.get('#effective-speed').textContent,'Midiendo…');

 app.context.fetch=async()=>response({error:'No se pudo cambiar la velocidad.'},false);
 selector.value='24';
 assert.equal(await vm.runInContext("control({action:'speed',speed:24})",app.context),false);
 assert.equal(selector.value,'48');
 assert.equal(selector.disabled,false);
});

test('el mapa 2D que queda en pantalla recibe las posiciones de cada instantánea',()=>{
 const world=createWorld(0),app=ui('#overview',world);
 const previousFallback={hidden:false,innerHTML:vm.runInContext('renderMap()',app.context)};
 const previousMap={contains:()=>false,querySelector:()=>previousFallback};
 world.agents.find(agent=>agent.id==='lucia')!.location='plaza';
 const nextFallback={innerHTML:vm.runInContext('renderMap()',app.context)};
 let restoredMap:any,lookups=0;
 const nextMap={querySelector:()=>nextFallback,replaceWith:(node:any)=>{restoredMap=node;}};
 app.elements.get('#view-content').querySelector=(selector:string)=>selector==='#neighborhood-visual'?(++lookups===1?previousMap:nextMap):null;
 vm.runInContext('neighborhoodAttempted=true;renderView();',app.context);
 assert.equal(restoredMap,previousMap);
 assert.match(previousFallback.innerHTML,/data-resident="lucia" transform="translate\(452 163\)"/);
});

test('Descartar solicita motivo, envía solo una revisión gratuita y cierra el diálogo',async()=>{
 const world=createWorld(0);world.opportunities=[{id:'case',title:'Lectura',problem:'Petición de un libro',status:'observing',agentIds:[],evidenceIds:[],eligibility:{canDismiss:true}} as any];
 const app=ui('#opportunities',world);assert.match(app.markup(),/data-review-dismiss="case"/);
 app.click({reviewDismiss:'case'});assert.equal(app.elements.get('#opportunity-review-dialog').open,true);
 assert.equal(app.elements.get('#opportunity-review-source-field').hidden,true);
 await app.submit({reason:'  '});assert.equal(app.requests.length,0);assert.equal(app.elements.get('#opportunity-review-error').hidden,false);
 await app.submit({reason:'  Intercambio normal sin dificultad  '});
 assert.equal(app.requests[0].path,'/api/opportunities/case/dismiss');
 assert.deepEqual(JSON.parse(app.requests[0].body),{reason:'Intercambio normal sin dificultad'});
 assert.equal(app.requests.filter(request=>request.method==='POST').length,1);
 assert.equal(app.elements.get('#opportunity-review-dialog').open,false);
});

test('Reabrir pide evidencia y admite una observación o acontecimientos sin reutilizar el informe',async()=>{
 const world=createWorld(0);world.events=[{id:'fresh',title:'Una necesidad expresada',source:'claude',kind:'conversation',simTime:world.simTime} as any];
 world.opportunities=[{id:'case',title:'Lectura',problem:'Petición de un libro',status:'dismissed',agentIds:[],evidenceIds:[],eligibility:{canReopen:true,newEvidenceIds:['fresh']}} as any];
 const app=ui('#opportunities',world);await app.viewEvent('change',{id:'opportunity-status',value:'resolved'});
 assert.match(app.markup(),/data-review-reopen="case"/);assert.doesNotMatch(app.markup(),/data-research=/);
 app.click({reviewReopen:'case'});assert.match(app.elements.get('#opportunity-review-options').innerHTML,/Una necesidad expresada/);
 assert.equal(app.elements.get('#opportunity-review-reason').maxLength,2000);
 await app.submit({reason:'Nueva'});assert.equal(app.requests.length,0);
 const reason='Ahora hay dos intentos fallidos documentados';
 await app.submit({reason,sourceUrl:'https://example.test/estudio'});
 assert.deepEqual(JSON.parse(app.requests[0].body),{reason,evidenceIds:[],evidenceNote:reason,sourceUrl:'https://example.test/estudio'});
 app.click({reviewReopen:'case'});await app.submit({reason:'Otra dificultad',evidenceIds:['fresh']});
 assert.deepEqual(JSON.parse(app.requests[2].body),{reason:'Otra dificultad',evidenceIds:['fresh']});
 assert.equal(app.requests.filter(request=>request.method==='POST').every(request=>request.path.endsWith('/reopen')),true);
});

test('una revisión rechazada mantiene el diálogo y el historial escapa la evidencia del observador',async()=>{
 const world=createWorld(0);world.opportunities=[{id:'case',title:'Lectura',problem:'Caso',status:'observing',agentIds:[],evidenceIds:[],reviewRequired:true,prototypeStale:true,prototype:{url:'/prototypes/12345678-1234-1234-1234-123456789abc/index.html'},research:{summary:'Informe previo'},reviewHistory:[{kind:'reopen',realTime:Date.now(),reason:'<script>nuevo</script>',evidenceType:'manual_note',evidenceNote:'<script>nuevo</script>',researchSnapshot:{summary:'Conservado'}}],eligibility:{canDismiss:true}} as any];
 const app=ui('#opportunities',world,{error:'Espera al encargo en curso.'});
 assert.match(app.markup(),/Informe anterior/);assert.match(app.markup(),/Ver prototipo anterior/);assert.match(app.markup(),/Conservado/);
 assert.match(app.markup(),/Aportación del observador/);assert.match(app.markup(),/&lt;script&gt;nuevo/);assert.doesNotMatch(app.markup(),/<script>nuevo/);
 const entry=(world.opportunities[0].reviewHistory as any[])[0];
 entry.prototypeSnapshot={url:'/prototypes/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/index.html'};
 vm.runInContext('renderView()',app.context);
 assert.match(app.markup(),/href="\/prototypes\/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa\/index.html"/);
 entry.prototypeSnapshot.url='javascript:alert(1)';vm.runInContext('renderView()',app.context);
 assert.doesNotMatch(app.markup(),/javascript:alert/);
 app.click({reviewDismiss:'case'});await app.submit({reason:'No hay dificultad'});
 assert.equal(app.elements.get('#opportunity-review-dialog').open,true);
 assert.equal(app.elements.get('#opportunity-review-error').textContent,'Espera al encargo en curso.');
 assert.equal(app.elements.get('#opportunity-review-submit').disabled,false);
});

test('el perfil atribuye el uso ejecutado al actor y separa herramientas conocidas y apps encontradas', () => {
 const world = createWorld(0);
 const lucia = world.agents.find(agent => agent.id === 'lucia')!;
 (world as any).solutionCatalog = [
  {id: 'google-calendar', name: 'Google Calendar', url: 'https://calendar.google.com/', sourceUrl: 'https://support.google.com/calendar/answer/37082', description: 'Calendario real'},
  {id: 'google-keep', name: 'Google Keep', url: 'https://keep.google.com/', sourceUrl: 'https://support.google.com/keep/answer/6101196'},
 ];
 lucia.knowledge = [
  {id: 'learn', eventId: 'learn-event', kind: 'web_search', query: 'Compartir turnos', summary: 'Consulta sobre horarios', sources: [{title: 'Ayuda de Calendar', url: 'https://support.google.com/calendar/answer/37082?hl=es'}], simTime: world.simTime, costUsd: 0.001, confidence: 'consulted_sources'},
  {id: 'unverified', eventId: 'unverified-event', kind: 'web_search', query: 'Probar notas', summary: 'Sin comprobación', sources: [{title: 'Ayuda de Keep', url: 'https://support.google.com/keep/answer/6101196'}], simTime: world.simTime, costUsd: 0, confidence: 'unverified'},
 ];
 const event = {simTime: world.simTime, realTime: 0, title: 'Uso de herramienta', source: 'local', kind: 'action', agentIds: ['lucia', 'marcos'], outcome: 'applied'} as const;
 world.events.push(
  {...event, agentIds: [...event.agentIds], id: 'send', toolId: 'messages', description: 'Envió a Marcos la hora del turno.', action: {kind: 'talk', minutes: 5, content: 'Llegaré a las <18:00>.'}},
  {...event, agentIds: [...event.agentIds], id: 'cancel', toolId: 'calendar', data: {actorId: 'marcos', operation: 'cancel'}, description: 'Canceló un compromiso.'},
  {...event, agentIds: ['lucia'], id: 'rejected', toolId: 'notes', outcome: 'rejected', description: 'La nota no se guardó.'},
  {...event, agentIds: ['lucia'], id: 'introduced', toolId: 'shopping', source: 'intervention', description: 'Lista sugerida.'},
 );
 const app = ui('#residents', world);
 app.click({resident: 'lucia'});
 const luciaMarkup = app.elements.get('#resident-detail').innerHTML;
 const used = luciaMarkup.match(/<h4>Usadas<\/h4>(.*?)<\/ul>/s)?.[1] ?? '';
 assert.match(used, /Mensajes/);
 assert.match(used, /Envió a Marcos la hora del turno/);
 assert.match(used, /«Llegaré a las &lt;18:00&gt;\.»/);
 assert.doesNotMatch(used, /Calendario|Notas|Lista de compra|Google/);
 const found = luciaMarkup.split('<h4>Encontradas en la web</h4>')[1].split('<h3>Búsquedas y consejos</h3>')[0];
 assert.match(found, /Google Calendar/);
 assert.match(found, /Búsqueda: Compartir turnos/);
 assert.match(found, /https:\/\/support.google.com\/calendar\/answer\/37082/);
 assert.doesNotMatch(found, /Google Keep/);
 app.click({resident: 'marcos'});
 const marcosUsed = app.elements.get('#resident-detail').innerHTML.match(/<h4>Usadas<\/h4>(.*?)<\/ul>/s)?.[1] ?? '';
 assert.match(marcosUsed, /Calendario compartido/);
 assert.doesNotMatch(marcosUsed, /Mensajes|Llegaré/);
});

test('los extractos de uso propio se acotan y omiten texto repetido o ajeno a la operación', () => {
 const world = createWorld(0);
 const lucia = world.agents.find(agent => agent.id === 'lucia')!;
 const event = {simTime: world.simTime, realTime: 0, title: 'Uso', source: 'local', kind: 'action', agentIds: ['lucia'], outcome: 'applied'} as const;
 world.events.push(
  {...event, id: 'note', toolId: 'notes', description: 'Guardó una nota personal.', action: {kind: 'note', minutes: 5, content: 'Otra nota', payload: {text: 'Planificar la cena. '.repeat(20)}}},
  {...event, id: 'expense', toolId: 'expenses', description: 'Registró la compra del pan.', action: {kind: 'note', minutes: 5, payload: {operation: 'record', description: '  COMPRA DEL PAN  '}}},
  {...event, id: 'read', toolId: 'messages', description: 'Leyó un mensaje del buzón.', action: {kind: 'note', minutes: 5, content: 'Texto que no se usó', payload: {operation: 'read'}}},
 );
 const summary = residentToolSummary(world, lucia);
 const excerpts = Object.fromEntries(summary.used.map(use => [use.tool.id, use.excerpt]));
 assert.match(excerpts.notes, /^Planificar la cena/);
 assert.match(excerpts.notes, /…$/);
 assert.ok(excerpts.notes.length <= 160);
 assert.equal(excerpts.expenses, '');
 assert.equal(excerpts.messages, '');
});

test('Resumen muestra el clima simulado y acota los cortes a los lugares afectados', () => {
 const world = createWorld(0);
 (world as any).environment = {
  weather: {kind: 'rain', label: 'Lluvia', temperatureC: 12, windKph: 18},
  services: {electricity: false, water: true},
  incidents: [
   {id: 'cut', kind: 'power_outage', title: 'Corte de luz', startsAt: world.simTime - 60, endsAt: world.simTime + 60, affectedPlaceIds: ['hogar-a']},
   {id: 'past', kind: 'maintenance', title: 'Mantenimiento finalizado', startsAt: world.simTime - 180, endsAt: world.simTime - 60, affectedPlaceIds: ['mercado']},
  ],
 };
 const app = ui('#overview', world);
 assert.match(app.markup(), /<dt>Clima<\/dt>/);
 assert.match(app.markup(), /Lluvia · 12 °C · Viento 18 km\/h/);
 assert.match(app.markup(), /Electricidad: corte en Hogar A/);
 assert.match(app.markup(), /Agua disponible/);
 assert.doesNotMatch(app.markup(), /Mantenimiento finalizado/);
});

test('el registro muestra tokens, importes y el estado de conciliación de las reservas', () => {
 const app = ui('#budget');
 vm.runInContext(`snapshot.budget.recent = [
  {purpose: 'Uso anterior', category: 'life', status: 'settled', actualUsd: 0.000137, usage: {input_tokens: 100, cache_creation_input_tokens: 50, cache_read_input_tokens: 30, output_tokens: 45}},
  {purpose: 'Reserva pendiente', category: 'research', status: 'reserved', reservedUsd: 2.125, usage: null},
  {purpose: 'Liberación manual', category: 'research', status: 'released', actualUsd: null, reservedUsd: 0, usage: {observerRelease: {reconciliationStatus: 'unconfirmed'}}},
  {purpose: 'Petición rechazada', category: 'life', status: 'released', actualUsd: null, reservedUsd: 0, usage: null},
 ]; renderView();`, app.context);
 assert.match(app.markup(), /<th scope="col" class="n">Tokens de entrada<\/th><th scope="col" class="n">Tokens de salida<\/th><th scope="col" class="n">USD estimados<\/th>/);
 assert.match(app.markup(), /<p class="cost-note">La entrada incluye tokens de caché\.<\/p>/);
 const rows = () => [...app.markup().matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map(match => match[1]);
 const row = (name: string) => rows().find(item => item.includes(name))!;
 // Input adds what was read from and written to the cache; every figure sits in its own right-aligned column.
 assert.match(row('Uso anterior'), /<td class="fund">Vida diaria<\/td>\s*<td class="model">—<\/td><td class="n" data-label="Entrada">180<\/td><td class="n" data-label="Salida">45<\/td><td class="n cost"><span class="num">0,0001<\/span> <span class="usage-mobile-currency">USD<\/span><\/td>$/);
 assert.match(row('Reserva pendiente'), /<td class="n" data-label="Entrada">—<\/td><td class="n" data-label="Salida">—<\/td><td class="n cost">Reservada · <span class="num">2,1250<\/span> USD<\/td>$/);
 assert.match(row('Liberación manual'), /<td class="n" data-label="Entrada">—<\/td><td class="n" data-label="Salida">—<\/td><td class="n cost">Liberada · cargo sin confirmar<\/td>$/);
 assert.match(row('Petición rechazada'), /<td class="n" data-label="Entrada">—<\/td><td class="n" data-label="Salida">—<\/td><td class="n cost">Liberada<\/td>$/);
 // Costs carry four fixed decimals in mono; one too small for them is never shown as zero.
 vm.runInContext(`snapshot.budget.recent = [{purpose: 'Céntimo', category: 'life', status: 'settled', actualUsd: 0.0123}, {purpose: 'Migaja', category: 'life', status: 'settled', actualUsd: 0.00003}]; renderView();`, app.context);
 assert.match(row('Céntimo'), /<td class="n cost"><span class="num">0,0123<\/span> <span class="usage-mobile-currency">USD<\/span><\/td>$/);
 assert.match(row('Migaja'), /<td class="n cost">menos de <span class="num">0,0001<\/span> <span class="usage-mobile-currency">USD<\/span><\/td>$/);
 // Thousands are always grouped, so four and five figures share a column.
 vm.runInContext(`snapshot.budget.recent = [{purpose: 'Miles', category: 'research', status: 'settled', actualUsd: 0.01, usage: {input_tokens: 3014, output_tokens: 26559}}]; renderView();`, app.context);
 assert.match(row('Miles'), /data-label="Entrada">3\.014<\/td><td class="n" data-label="Salida">26\.559<\/td>/);
 vm.runInContext('snapshot.budget.recent = []; renderView();', app.context);
 assert.doesNotMatch(app.markup(), /data-list-page="usage"/);
 // A date of this year leaves the year out; one of another year says it.
 const year = new Intl.DateTimeFormat('es-ES', {year: 'numeric', timeZone: 'Europe/Madrid'}).format(Date.now());
 vm.runInContext(`snapshot.budget.recent = Array.from({length: 25}, (_, index) => ({purpose: 'Llamada <b>' + index, category: 'research', status: 'settled', actualUsd: 0.01, createdAt: index === 1 ? '2025-11-14T10:00:00.000Z' : '${year}-11-14T10:00:00.000Z'})); renderView();`, app.context);
 assert.equal(rows().length, 11);
 assert.match(app.markup().replace(/<[^>]+>/g,''), /1–10 de 25/);
 assert.match(app.markup(), /Llamada &lt;b&gt;0/); assert.doesNotMatch(app.markup(), /Llamada <b>/);
 assert.match(row('Llamada &lt;b&gt;0'), /^<td class="when">14 nov, 11:00<\/td>/);
 assert.match(row('Llamada &lt;b&gt;1<'), /^<td class="when">14 nov 2025, 11:00<\/td>/);
 const document=app.context.document,heading=document.querySelector('#usage-title');
 let focused=false,scrolled=false;
 heading.dataset.focusKey='usage:list';
 app.elements.get('#view-content').querySelectorAll=(selector:string)=>selector==='[data-focus-key]'?[heading]:[];
 heading.focus=()=>{focused=true;document.activeElement=heading;};
 heading.scrollIntoView=()=>{scrolled=true;};
 app.click({listPage:'usage',pageOffset:'10'});
 assert.equal(rows().length,11);
 assert.match(app.markup().replace(/<[^>]+>/g,''), /11–20 de 25/);
 assert.doesNotMatch(app.markup(), /Llamada &lt;b&gt;0</);
 assert.match(app.markup(), /Llamada &lt;b&gt;10</);
 assert.ok(focused&&scrolled);
 app.click({listPage:'usage',pageOffset:'20'});
 assert.equal(rows().length,6);
 assert.match(app.markup().replace(/<[^>]+>/g,''), /21–25 de 25/);
 app.click({listPage:'usage',pageOffset:'10'});
 assert.match(app.markup().replace(/<[^>]+>/g,''), /11–20 de 25/);
 // A refresh that leaves only one page brings the history back to its first call.
 vm.runInContext('snapshot.budget.recent = snapshot.budget.recent.slice(0, 5); renderView();', app.context);
 assert.equal(rows().length,6);
 assert.match(app.markup(), /Llamada &lt;b&gt;0</);
 assert.doesNotMatch(app.markup(), /data-list-page="usage"/);
 // Without a single call the log says what fills it.
 vm.runInContext('snapshot.budget.recent = []; renderView();', app.context);
 assert.match(app.markup(), /Sin llamadas registradas\./);
});

test('Consumo dibuja el depósito del ciclo por partidas: gastado, reservado y libre de cada límite', () => {
 const categories = {life: {limitUsd: 55, spentUsd: 3.653296, reservedUsd: 0.5, remainingUsd: 50.846704}, research: {limitUsd: 20, spentUsd: 25, reservedUsd: 0, remainingUsd: 0, exhausted: true}, margin: {limitUsd: 10, spentUsd: 0, reservedUsd: 0, remainingUsd: 10}};
 const ready = readyFixture();
 const app = ui('#budget', createWorld(0), {fixture: {...ready, budget: {...ready.budget, limitUsd: 85, spentUsd: 28.653296, reservedUsd: 0.5, remainingUsd: 55.846704, billingDay: 16, categories, pilot: {enabled: false, limitUsd: 5, spentUsd: 0.001599, activeMs: 130226, limitMs: 86400000}}}});
 const markup = app.markup();
 const rows = [...markup.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map(match => match[1]).filter(row => row.includes('class="tank"'));
 assert.equal(rows.length, 4);
 // Each tank is as wide as its limit is of the cycle's, and inside it every length is an exact share of that limit.
 assert.match(rows[0], /<th scope="row">Vida diaria<\/th><td class="tank-cell"><div class="tank" style="width:64\.71%" role="img" aria-label="Vida diaria: gastado 3,65 USD, reservado 0,50 USD, libre 50,85 USD de 55,00 USD"><span class="spent" style="width:6\.64%"><\/span><span class="reserved" style="width:0\.91%"><\/span><\/div><\/td>/);
 // The four figures of each tank, each named for when the table becomes a list on a narrow screen.
 const figures = (row: string) => [...row.matchAll(/<td class="n" data-label="([^"]+)">([^<]*)<\/td>/g)].map(match => `${match[1]} ${match[2]}`);
 assert.deepEqual(figures(rows[0]), ['Gastado 3,65', 'Reservado 0,50', 'Libre 50,85', 'Límite 55,00']);
 // Spending past a limit never draws past the tank, and the fund says it is exhausted.
 assert.match(rows[1], /<th scope="row">Investigación <span class="run-state" data-status="failed">agotada<\/span><\/th>.*<span class="spent" style="width:100%"><\/span>/s);
 assert.deepEqual(figures(rows[1]), ['Gastado 25,00', 'Reservado 0,00', 'Libre 0,00', 'Límite 20,00']);
 assert.match(rows[2], /Prototipos y margen.*style="width:11\.76%"/s);
 assert.match(rows[3], /<th scope="row">Ciclo<\/th>.*style="width:100%"/s);
 assert.deepEqual(figures(rows[3]), ['Gastado 28,65', 'Reservado 0,50', 'Libre 55,85', 'Límite 85,00']);
 assert.match(markup, /<p class="cost-note">Importes estimados en USD\.<\/p>/);
 assert.match(markup, /<p class="budget-balance"><strong><span class="num">55,85<\/span> USD<\/strong><span>libres de <span class="num">85,00<\/span> USD<\/span><\/p>/);
 assert.match(markup, /<dt>Vigencia<\/dt><dd><span>[^<]+ — [^<]+<\/span><span>Renueva el 16 de cada mes<\/span><\/dd>/);
 // A pilot that is off has nothing to count; one that is on says what it has used of its two limits.
 assert.match(markup, /<dt>Piloto<\/dt><dd><span>Desactivado<\/span><\/dd>/);
 app.run("snapshot.budget.pilot.enabled=true;renderView();");
 assert.match(app.markup(), /<dt>Piloto<\/dt><dd><span>Activo<\/span><span><span class="num">0,00<\/span> de <span class="num">5,00<\/span> USD<\/span><span><span class="num">0<\/span> h <span class="num">2<\/span> min de <span class="num">24<\/span> h activas<\/span><\/dd>/);
 app.run("snapshot.budget.pilot.enabled=false;renderView();");
 assert.match(markup, /<dt>Modo<\/dt><dd><span>Local, sin Claude<\/span><button class="text-button" data-action="toggle-mode" data-focus-key="budget-mode" >Activar Claude<\/button>/);
 assert.doesNotMatch(markup, /NaN|undefined|budget-large|metric/);
 // A cycle that is over says so, and the mode needs the settings first.
 app.run("snapshot.budget.cycleEnd=new Date(Date.now()-1000).toISOString();renderView();");
 assert.match(app.markup(), /<span class="run-state" data-status="failed">No vigente<\/span>/);
 assert.match(app.markup(), /data-action="settings" data-focus-key="budget-mode" >Configurar Claude<\/button>/);
 // The mode asked for and what Claude can do now are two things: with Claude chosen and no way to call it, both are said.
 app.run("snapshot.world.mode='claude';renderView();");
 assert.match(app.markup(), /<dt>Modo<\/dt><dd><span>Con Claude<\/span><span class="run-state" data-status="stopped">no disponible: el ciclo de facturación no está vigente<\/span><button class="text-button" data-action="toggle-mode"/);
 app.run("snapshot.budget.cycleEnd=new Date(Date.now()+86400000).toISOString();renderView();");
 assert.match(app.markup(), /<dd><span>Con Claude<\/span><button class="text-button" data-action="toggle-mode" data-focus-key="budget-mode" >Usar modo local<\/button>/);
 // No budget at all: no tank is invented and the view says what to do first.
 const bare = ui('#budget').markup();
 assert.doesNotMatch(bare, /class="tank"|NaN|85,00/);
 assert.match(bare, /<p class="section-empty">Sin presupuesto configurado<\/p>/);
 assert.match(bare, /<button class="button small" data-action="settings" data-settings-focus="budget" data-focus-key="budget-settings">Ajustar presupuesto<\/button>/);
 assert.match(bare, /<dt>Vigencia<\/dt><dd><span>Sin configurar<\/span><\/dd>/);assert.doesNotMatch(bare, /<dt>Piloto<\/dt>/);
});

test('el mapa 2D conserva etiquetas y habitantes fuera de la iluminación del terreno', () => {
 const world = createWorld(0);
 world.simTime = Date.parse('2026-11-11T22:00:00Z');
 (world as any).environment = {weather: {kind: 'rain', cloudCover: 0.9, precipitation: 0.8}};
 const app = ui('#overview', world);
 const map = app.elements.get('#neighborhood-visual');
 assert.equal(map.dataset.lightPhase, 'night');
 assert.equal(map.style['--neighborhood-daylight'], '0');
 assert.equal(map.style['--neighborhood-cloud'], '0.9');
 assert.equal(map.style['--neighborhood-rain'], '0.8');
 assert.match(app.markup(), /<g class="map-terrain">.*<\/g><g aria-hidden="true"><circle class="map-lamp"/);
 assert.match(app.markup(), /class="map-place-labels"/);
 assert.match(app.markup(), /class="map-person"/);
 // The benches go under the place names, so «Calle de la Luz» keeps its halo over them.
 assert.match(app.markup(), /<g fill="#bfcaaa">(?:(?!<\/g>).)*<\/g><g class="map-place-labels"/);
 // The notice is not a label: it lives under the map, out of the group the narrow map hides.
 assert.doesNotMatch(app.markup(), /<g class="map-place-labels"[^>]*>(?:(?!<\/g>).)*aproximadas/);
 assert.match(app.markup(), /<\/svg><p class="field-help map-note">Ubicaciones aproximadas<\/p>/);
 vm.runInContext("snapshot.world.simTime=Date.parse('2026-11-12T12:00:00Z');updateNeighborhood();", app.context);
 assert.equal(map.dataset.lightPhase, 'day');
 assert.equal(map.style['--neighborhood-daylight'], '1');
});

// ---- Real signals -----------------------------------------------------------

const HOSTILE='<img src=x onerror=alert(1)>';
const CLUSTER_ID='11111111-1111-4111-8111-111111111111';
const readyFixture=()=>({connection:{configured:true,billingConfigured:true},budget:{cycleStart:new Date(Date.now()-86400000).toISOString(),cycleEnd:new Date(Date.now()+86400000).toISOString()}});
function evidenceQuote(overrides:Record<string,unknown>={}) {
 return {id:'q1',source:'app_store',url:'https://apps.apple.com/es/app/id100',originKey:'app_store:aaaa',quote:'Se me borran los turnos cada vez que actualizo',verification:'verbatim',problem:'La app borra los turnos',currentTool:'Turnos',failureMode:'pierde datos',...overrides};
}
function signalCard(overrides:Record<string,unknown>={}):any {
 return {id:'signal-1',title:'Turnos que se pierden',problem:'Quien trabaja a turnos pierde el cuadrante.',status:'candidate',confidenceLabel:'Señal real',synthetic:false,
  provenance:{initial:false,intervention:false,execution:false,realSignal:true},agentIds:[],evidenceIds:[],nicheId:'turnos',clusterId:CLUSTER_ID,
  signalEvidence:[evidenceQuote(),evidenceQuote({id:'q2',originKey:'hn:bbbb',source:'hacker_news',url:'javascript:alert(1)',quote:`Acabo en papel ${HOSTILE}`})],
  limitations:['Una cita demuestra que alguien lo dijo.'],eligibility:{canInvestigate:true,canIdea:false,canLab:false,canPrototype:false,canDismiss:true,canReopen:false,
   researchBlockedReason:null,ideaBlockedReason:'Investiga primero la necesidad y sus alternativas.',labBlockedReason:'Genera primero la idea: el laboratorio ensaya un concepto concreto.',prototypeBlockedReason:'Investiga primero la necesidad y sus alternativas.',newEvidenceIds:[]},...overrides};
}
function reviewPlan(overrides:Record<string,unknown>={}) {
 return {pending:1,stale:0,all:1,inactive:0,manual:0,version:'v3',token:'plan-123',
  reasons:{evidence:0,rules:0,uncertain:0,conflict:0},estimates:{pending:.01,stale:0,all:.01,includingInactive:.01},...overrides};
}
function signalsReply(overrides:Record<string,unknown>={}):any {
 const free={available:true,reason:null};
 const niche=(id:string,name:string,enabled=true)=>({id,name,description:'',language:'es',country:'es',appStoreTerms:['turnos'],appStoreIds:[],hnQueries:[],webQueries:['cuadrante turnos quejas'],enabled,createdAt:1,updatedAt:1});
 return {niches:[niche('turnos','Turnos'),niche('autonomos','Autónomos')],
  clusters:[{id:CLUSTER_ID,nicheId:'turnos',semanticKey:'k',title:`Turnos que se pierden ${HOSTILE}`,problem:'Se pierde el cuadrante',opportunityId:null,signalCount:3,independentOrigins:3,createdAt:1,updatedAt:2,signals:[evidenceQuote({id:'s1'})]}],
  unclustered:[],runs:[],pendingItems:0,running:false,classificationPlan:reviewPlan(),sources:{app_store:free,hacker_news:free,web_scout:free,manual:free},thresholds:{minIndependentSignals:3},schedule:'off',claude:free,maxAutoResearch:3,lastAutoResearch:null,...overrides};
}
// The options object is shared with the harness, so a test can change the replies between steps.
async function signalsApp(options:any={},world=createWorld(0)) {
 options.signals??=signalsReply();
 const app=ui('#signals',world,options);
 await app.run('loadSignals()');
 return app;
}

test('cargar citas del problema es reintentable y conserva cada cita una sola vez',async()=>{
 const quotes=Array.from({length:10},(_,index)=>evidenceQuote({id:`cita-${index+1}`,quote:`Cita literal de prueba ${index+1}`,url:`https://example.test/queja/${index+1}`}));
 const path=`/api/signals/clusters/${CLUSTER_ID}`,revision='2:10';
 const cluster={...signalsReply().clusters[0],signalCount:quotes.length};
 const detail={...cluster,quoteRevision:revision,signals:quotes.slice(0,8)};
 const app=await signalsApp({viewReads:true,respond:(request:string)=>{
  if(request===path)return detail;
  if(request.startsWith('/api/signals?'))return signalsReply({clusters:[cluster],page:{filter:'play',query:'',niche:'',offset:0,limit:4,total:1}});
 }});
 await app.run(`problemReads.get('${CLUSTER_ID}')`);
 const fetch=app.context.fetch;
 const requests:string[]=[];
 app.context.fetch=async (request:string,init:any)=>{
  if(!request.startsWith(`${path}/quotes?`))return fetch(request,init);
  requests.push(request);
  return {ok:requests.length>1,status:requests.length===1?503:200,headers:{get:()=> 'application/json'},json:async()=>requests.length===1?{error:'Inténtalo de nuevo.'}:{signals:quotes.slice(8),offset:8,total:10,nextOffset:null,quoteRevision:revision}};
 };
 assert.match(app.markup(),/<h3>10 citas<\/h3>/);
 assert.doesNotMatch(app.markup(),/Cita literal de prueba 10/);
 const load=()=>app.run(`loadMoreProblemQuotes('${CLUSTER_ID}')`);
 await load();
 assert.match(app.markup(),/Inténtalo de nuevo\./);
 assert.doesNotMatch(app.markup(),/Cita literal de prueba 10/);
 await Promise.all([load(),load()]);
 app.run('renderView()');
 assert.equal((app.markup().match(/Cita literal de prueba 10/g)||[]).length,1);
 assert.match(app.markup(),/https:\/\/example\.test\/queja\/10/);
 assert.doesNotMatch(app.markup(),/data-cluster-quotes-more/);
 assert.deepEqual(requests,[`${path}/quotes?offset=8&revision=2%3A10`,`${path}/quotes?offset=8&revision=2%3A10`]);
});

test('Problemas muestra cuatro filas, reutiliza la ventana y vuelve al inicio al cambiar de filtro',async()=>{
 const entries=Array.from({length:26},(_,index)=>({...signalsReply().clusters[0],id:`problema-${index}`}));
 const app=await signalsApp({viewReads:true,respond:(path:string)=>{
  if(path.includes('/clusters/'))return entries.find(entry=>entry.id===path.split('/').at(-1));
  if(!path.startsWith('/api/signals?'))return;
  const params=new URLSearchParams(path.split('?')[1]);
  const offset=Number(params.get('offset')),limit=Number(params.get('limit'));
  assert.equal(limit,12);
  return signalsReply({clusters:entries.slice(offset,offset+limit),
   page:{filter:params.get('filter'),niche:'',query:'',offset,limit,total:entries.length}});
 }});
 assert.match(app.markup(),/1–4 de 26/);
 assert.doesNotMatch(app.markup(),/data-cluster-choice="problema-4"/);
 app.click({listPage:'signals',pageOffset:'4'});await app.signalRead();
 assert.match(app.markup(),/5–8 de 26/);
 assert.match(app.markup(),/data-cluster-choice="problema-4"/);
 app.run("signalReadTimes.get('page').at-=30000");
 app.click({listPage:'signals',pageOffset:'8'});await app.signalRead();
 assert.match(app.markup(),/9–12 de 26/);
 assert.equal(app.requests.filter(r=>r.path.startsWith('/api/signals?')).length,1);
 app.click({listPage:'signals',pageOffset:'12'});await app.signalRead();
 assert.match(app.markup(),/13–16 de 26/);
 assert.equal(app.requests.filter(r=>r.path.startsWith('/api/signals?')).length,2);
 app.click({clusterFilter:'all'});await app.signalRead();
 assert.match(app.requests.filter(request=>request.path.startsWith("/api/signals?")).at(-1)?.path,/filter=all&offset=0&limit=12/);
 assert.match(app.markup(),/1–4 de 26/);
});

test('una revalidación realinea el final de la ventana si hay menos problemas tras un cambio de tamaño',async()=>{
 const entries=Array.from({length:26},(_,index)=>({...signalsReply().clusters[0],id:`problema-${index}`}));
 const app=await signalsApp({viewReads:true,respond:(path:string)=>{
  if(path.includes('/clusters/'))return entries.find(entry=>entry.id===path.split('/').at(-1));
  const params=new URLSearchParams(path.split('?')[1]);
  const limit=Number(params.get('limit'));
  const offset=Math.min(Number(params.get('offset')),(Math.ceil(entries.length/limit)-1)*limit);
  return signalsReply({clusters:entries.slice(offset,offset+limit),
   page:{filter:'play',query:'',niche:'',offset,limit,total:entries.length}});
 }});
 await app.run('signalsState.pageOffset=16;loadSignals()');
 await app.run('signalsState.pageLimit=8;loadSignals({reuse:true,positionOnly:true})');
 assert.match(app.markup(),/17–24 de 26/);
 entries.splice(14);
 await app.run('loadSignals()');
 assert.match(app.markup(),/9–14 de 14/);
 assert.equal((app.markup().match(/data-cluster-choice=/g)??[]).length,6);
 assert.match(app.markup(),/data-cluster-choice="problema-8"/);
});

test('la ficha integrada más reciente gana a una respuesta de detalle atrasada',async()=>{
 const previous=signalsReply().clusters[0],latest={...previous,updatedAt:7,signals:[evidenceQuote({id:'s2',quote:'Se perdió el último cambio de turno'})]};
 let answer!:(item:unknown)=>void;
 const deferred=new Promise(resolve=>{answer=resolve;});
 let lead=false;
 const app=await signalsApp({viewReads:true,respond:(path:string)=>{
  if(path.includes('/clusters/'))return deferred;
  return signalsReply({clusters:[lead?latest:previous],leadDetail:lead?latest:null,
   page:{filter:'play',query:'',niche:'',offset:0,limit:12,total:1}});
 }});
 const late=app.run('problemReads.get(signalsState.clusterId)');
 assert.ok(late);
 lead=true;
 await app.run('loadSignals()');
 answer(previous);
 await late;
 assert.match(app.markup(),/Se perdió el último cambio de turno/);
 assert.equal(app.run('problemDetails.get(signalsState.clusterId).updatedAt'),7);
 assert.equal(app.requests.filter(r=>r.path.includes('/clusters/')).length,1);
});

test('guardar una programación usa los datos devueltos sin pedir otra vez ni el informe ni la ficha',async()=>{
 const app=await signalsApp({viewReads:true,fixture:{view:'signals'},signals:signalsReply({
  page:{filter:'play',query:'',niche:'',offset:0,limit:12,total:1},leadDetail:signalsReply().clusters[0]})});
 const detail=app.run('problemDetails.get(signalsState.clusterId)');
 assert.ok(detail);
 const before=app.requests.length;
 await app.run("signalsPost('/api/signals/schedule',{schedule:'off'})");
 assert.equal(app.run('problemDetails.get(signalsState.clusterId)'),detail);
 app.click({view:'niches'});
 await app.run("signalsPost('/api/signals/niches',{id:'turnos',enabled:false})");
 app.run('pollSignals()');
 assert.deepEqual(app.requests.slice(before).map(r=>r.method),['POST','POST']);
});

test('el panel en reposo omite sondeos, revalida con ETag y detecta una ejecución entre lecturas',async()=>{
 const app=await signalsApp({viewReads:true,fixture:{view:'signals',system:{lastSignalRun:null,activeJobs:[]}},
  signals:signalsReply({page:{filter:'play',query:'',niche:'',offset:0,limit:12,total:1},leadDetail:signalsReply().clusters[0]})});
 const before=app.requests.length;
 app.run("snapshot.world.status='paused';lastRefresh=Date.now()-4000;pollPanel()");
 assert.equal(app.requests.length,before);
 app.run("lastRefresh=Date.now()-12000;pollPanel()");
 assert.equal(app.requests.at(-1)?.path,'/api/state?view=signals');
 await app.run("stateReads.get('/api/state?view=signals')?.promise");
 app.run("applySnapshot({...snapshot,system:{activeJobs:[],lastSignalRun:'run-2'}})");
 await app.signalRead();
 assert.equal(app.requests.filter(r=>r.path.startsWith('/api/signals?')).length,2);
 const previous=app.run('signalsData');
 let validator='';
 app.context.fetch=async (_path:string,init:any)=>{
  validator=init.headers['If-None-Match'];
  return {status:304};
 };
 await app.run('loadSignals()');
 assert.equal(validator,'"fixture-tag"');
 assert.equal(app.run('signalsData'),previous);
});

test('cambiar de sección abre el estado reciente y una lectura lenta de otra sección no lo bloquea',async()=>{
 const app=ui('#opportunities',createWorld(0),{viewReads:true});
 const reads=new Map<string,(result:unknown)=>void>();
 app.context.fetch=(path:string)=>new Promise(resolve=>reads.set(path,resolve));
 const response=(view:string)=>({ok:true,status:200,headers:{get:(key:string)=>key==='etag'?`"${view}"`:'application/json'},json:async()=>({...app.fixture,view})});

 const first=app.run('refresh()');
 reads.get('/api/state?view=opportunities')!(response('opportunities'));
 await first;
 app.click({view:'budget'});
 const pendingBudget=app.run('refresh()');
 app.click({view:'overview'});
 const pendingOverview=app.run('refresh()');
 reads.get('/api/state?view=overview')!(response('overview'));
 await pendingOverview;
 assert.match(app.markup(),/id="scene-title">Mapa/);
 reads.get('/api/state?view=budget')!(response('budget'));
 await pendingBudget;
 assert.match(app.markup(),/id="scene-title">Mapa/);

 reads.clear();
 app.click({view:'budget'});
 assert.match(app.markup(),/Presupuesto del ciclo/);
 app.click({view:'opportunities'});
 assert.doesNotMatch(app.markup(),/Cargando…/);
 assert.equal(reads.size,0);

 const expired=app.run("viewSnapshots.get('opportunities').at=0; refresh()");
 const respondToExpired=reads.get('/api/state?view=opportunities')!;
 const fresh=app.run('refresh({force:true})');
 reads.get('/api/state?view=opportunities')!(response('opportunities'));
 await fresh;
 // A write invalidates other route snapshots and cannot wait behind an earlier read of the same view.
 assert.notEqual(expired,fresh);
 respondToExpired({...response('opportunities'),json:async()=>({...app.fixture,view:'opportunities',system:{revision:'revisión antigua'}})});
 await expired;
 assert.notEqual(app.run('snapshot.system.revision'),'revisión antigua');
 app.click({view:'budget'});
 assert.match(app.markup(),/Cargando…/);
});

test('Señales y Nichos comparten la lectura inicial sin perder la última página de problemas',async()=>{
 const entries=Array.from({length:26},(_,index)=>({...signalsReply().clusters[0],id:`problema-${index}`}));
 const app=await signalsApp({viewReads:true,fixture:{view:'signals'},respond:(path:string)=>{
  if(path.startsWith('/api/signals/clusters/'))return entries.find(entry=>entry.id===path.split('/').at(-1));
  if(path==='/api/signals?brief=niches')return signalsReply({clusters:[]});
  if(!path.startsWith('/api/signals?'))return;
  const params=new URLSearchParams(path.split('?')[1]);
  const offset=Number(params.get('offset')),limit=Number(params.get('limit'));
  return signalsReply({clusters:entries.slice(offset,offset+limit),
   page:{filter:params.get('filter'),niche:'',query:'',offset,limit,total:entries.length}});
 }});
 app.click({listPage:'signals',pageOffset:'4'});await app.signalRead();
 const previousReads=app.requests.filter(request=>request.path.startsWith('/api/signals?')).length;
 app.click({view:'niches'});
 assert.match(app.markup(),/data-niche-row="turnos"/);
 assert.equal(app.requests.filter(request=>request.path.startsWith('/api/signals?')).length,previousReads);
 await app.run('loadSignals()');
 assert.equal(app.requests.at(-1)?.path,'/api/signals?brief=niches');
 app.click({view:'signals'});
 assert.match(app.markup(),/5–8 de 26/);
 assert.match(app.markup(),/data-cluster-choice="problema-4"/);
 assert.equal(app.requests.filter(request=>request.path.startsWith('/api/signals?')).length,previousReads+1);

 // A dismissal can finish while this page is open. The next poll reloads its invalidated list.
 app.run('invalidateSignalReads(); pollSignals()');
 await app.signalRead();
 assert.match(app.requests.filter(request=>request.path.startsWith('/api/signals?')).at(-1)?.path,/filter=play&offset=0&limit=12/);
 assert.equal(app.requests.filter(request=>request.path.startsWith('/api/signals?')).length,previousReads+2);
});

test('Señales es una ruta con entrada en la navegación y carga /api/signals al entrar',async()=>{
 const app=ui('#overview',createWorld(0),{signals:signalsReply()});
 assert.equal(app.requests.length,0);
 assert.equal(app.click({view:'signals'}),true);assert.equal(app.location.hash,'#signals');
 assert.equal(app.elements.get('#page-title').textContent,'Señales');
 assert.equal(app.nav.find(item=>item.dataset.view==='signals').attributes.get('aria-current'),'page');
 assert.match(app.markup(),/Cargando señales/);
 await app.run('loadSignals()');
 assert.deepEqual(app.requests.map(request=>[request.method,request.path]),[['GET','/api/signals']]);
 for(const expected of [/Buscar señales/,/Problemas detectados/,/Nichos/,/Pegar una queja/,/Búsqueda diaria/])assert.match(app.markup(),expected);
 // What is running is announced from one region outside the view, which a repaint never rebuilds.
 assert.match(readFileSync(new URL('../public/index.html',import.meta.url),'utf8'),/<p id="view-status" class="sr-only" role="status" aria-live="polite"><\/p>\s*<div id="view-content" aria-live="off">/);
 assert.doesNotMatch(app.markup(),/aria-live/);assert.equal(app.elements.get('#view-status').textContent,'');
 // Search controls precede the problem list in reading order.
 assert.match(app.markup(),/^<div class="mesa-signals"><aside [^>]+><section class="runbar".*<\/aside><section class="problems signals-clusters"/s);
 assert.doesNotMatch(app.markup(),/view-intro|panel-intro/);
 const keys=[...app.markup().matchAll(/data-focus-key="([^"]+)"/g)].map(match=>match[1]);
 assert.ok(keys.length>15);assert.deepEqual(keys.filter((key,index)=>keys.indexOf(key)!==index),[]);
 assert.match(app.markup(),/Turnos que se pierden &lt;img src=x onerror=alert\(1\)&gt;/);
 assert.doesNotMatch(app.markup(),/<img/);
 // Outside the view nothing asks for signals again until a run is known to be in progress.
 app.click({view:'overview'});app.run('pollSignals()');
 assert.equal(app.requests.filter(request=>request.path==='/api/signals').length,1);
});

test('la página no lleva código en línea y los diálogos nuevos tienen etiquetas y botones con texto',()=>{
 const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
 assert.match(html,/<a class="nav-item" href="#signals" data-view="signals" aria-current="page"><span data-icon="signal"><\/span><span>Señales<\/span><\/a>/);
 assert.doesNotMatch(html,/\son[a-z]+\s*=/i);assert.doesNotMatch(html,/javascript:/i);
 assert.deepEqual([...html.matchAll(/<script\b[^>]*>/g)].map(match=>match[0]),['<script type="module" src="/app.js">','<script type="module" src="/rail-motion.js">']);
 for(const id of ['niche-dialog','niche-delete-dialog','query-dialog'])assert.match(html,new RegExp(`<dialog id="${id}" aria-labelledby="[a-z-]+"`));
 const controls=[...html.matchAll(/<(?:input|select|textarea) id="((?:niche|query)-[a-z-]+)"/g)].map(match=>match[1]);
 assert.equal(controls.length,18);
 // A suggested query must fit in a niche as it is: the dialog and the store share the 120-character limit.
 assert.match(html,/<input id="query-text" name="query" required maxlength="120"/);
 for(const id of controls)assert.match(html,new RegExp(`<label[^>]*for="${id}"|<label class="checkbox-option"><input id="${id}"`),id);
 for(const source of ['app.js','signals-view.js','rail-motion.js'])assert.doesNotMatch(readFileSync(new URL(`../public/${source}`,import.meta.url),'utf8'),/\b(confirm|alert|prompt|eval)\(|document\.write|\son[a-z]+=/);
 const icons=readFileSync(new URL('../public/icons.js',import.meta.url),'utf8');
 for(const name of ['signal','bulb','flask'])assert.match(icons,new RegExp(`\\n ${name}:'<`));
});

test('cambiar de fuentes invalida la confirmación y reactivar la investigación requiere una acción propia',async()=>{
 const signals=signalsReply({scheduleSources:['hacker_news'],scheduleLimits:{runCapUsd:1,reserveUsd:11.25,hardCap:true},
  dailyResearch:{configured:true,paused:true,limit:2,consecutive:2},captureBudget:{research:{limitUsd:45,remainingUsd:25}}});
 const app=await signalsApp({signals,respond:()=>({...signals,dailyResearch:{...signals.dailyResearch,paused:false,consecutive:0}})});
 app.click({action:'signals-run'});
 await app.viewEvent('change',{dataset:{runSource:'web_scout'},checked:true});
 await app.viewEvent('submit',{id:'signals-run-confirm'});
 assert.deepEqual(app.posts(),[]);
 assert.doesNotMatch(app.markup(),/id="signals-run-confirm"/);
 app.click({action:'signals-resume-research'});
 await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(app.posts(),[{path:'/api/signals/schedule',body:{resumeResearch:true}}]);
 assert.doesNotMatch(app.markup(),/data-action="signals-resume-research"/);
});

test('personalizar o repetir la diaria exige confirmar y conserva separados los límites de investigación',async()=>{
 const signalData=signalsReply({scheduleSources:['hacker_news'],scheduleLimits:{runCapUsd:1,reserveUsd:11.25,hardCap:true},
  dailyResearch:{configured:true,paused:false,limit:2},captureBudget:{research:{limitUsd:45,remainingUsd:25},webQueriesPerNiche:8}});
 const options={signals:signalData,respond:()=>signalData};
 const app=await signalsApp(options);
 assert.doesNotMatch(app.markup(),/data-run-source="web_scout"[^>]* checked/);
 await app.viewEvent('change',{dataset:{runSource:'web_scout'},checked:true});
 app.click({action:'signals-run'});
 assert.deepEqual(app.posts(),[]);
 assert.match(app.markup(),/Búsqueda personalizada · 2 nichos.*2 consultas web posibles.*Sin investigación posterior/s);
 await app.viewEvent('input',{id:'signal-capture-cap',value:'0.75'});
 await app.viewEvent('submit',{id:'signals-run-confirm'});
 await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(app.posts(),[{path:'/api/signals/run',body:{sources:['hacker_news','web_scout'],autoResearch:0,nicheIds:['turnos','autonomos'],nicheRevisions:[1,1],captureCapUsd:0.75}}]);
 app.click({action:'signals-repeat-daily'});
 assert.match(app.markup(),/Repetir diaria · 2 nichos.*Hasta 2 investigaciones de fichas pendientes/s);
 assert.equal(app.posts().length,1);
 app.click({action:'signals-cancel-run'});
 assert.doesNotMatch(app.markup(),/id="signals-run-confirm"/);
 app.click({action:'signals-repeat-daily'});
 await app.viewEvent('submit',{id:'signals-run-confirm'});
 await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(app.posts()[1],{path:'/api/signals/run',body:{sources:['hacker_news'],autoResearch:2,nicheIds:['turnos','autonomos'],nicheRevisions:[1,1],repeatDaily:true}});
 await app.viewEvent('change',{id:'signal-daily-research',value:'0'});
 await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(app.posts()[2],{path:'/api/signals/schedule',body:{dailyResearch:0}});
});

test('analizar pendientes también confirma el tope sin buscar ni investigar fichas',async()=>{
 const signalData=signalsReply({scheduleSources:['hacker_news'],dailyResearch:{configured:true,paused:false,limit:3},
  pendingItems:119,pendingByNiche:{turnos:119},captureBudget:{research:{limitUsd:45,remainingUsd:25}}});
 const app=await signalsApp({signals:signalData,respond:()=>signalData});
 app.click({action:'signals-analyze'});
 assert.deepEqual(app.posts(),[]);
 assert.match(app.markup(),/Analizar pendientes · 1 nicho<.*40 entradas pendientes.*Sin investigación posterior.*79 entradas para otra pasada/s);
 await app.viewEvent('input',{id:'signal-capture-cap',value:'0.25'});
 await app.viewEvent('submit',{id:'signals-run-confirm'});
 await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(app.posts(),[{path:'/api/signals/run',body:{sources:[],autoResearch:0,nicheIds:['turnos'],nicheRevisions:[1],maxItemsPerNiche:40,captureCapUsd:0.25}}]);
});

test('Buscar envía las fuentes y los nichos elegidos, dice una sola vez que está buscando y avisa al terminar',async()=>{
 const started={...signalsReply({running:true}),accepted:true,message:'Búsqueda de señales iniciada; puedes seguir usando el panel.'};
 const options:any={signals:signalsReply(),respond:(path:string)=>path==='/api/signals/run'?started:undefined};
 const app=await signalsApp(options);
 await app.viewEvent('change',{dataset:{runSource:'hacker_news'},checked:false});
 await app.viewEvent('change',{dataset:{runNiche:'autonomos'},checked:false});
 await app.viewEvent('change',{id:'signal-auto-research',value:'2'});
 assert.doesNotMatch(app.markup(),/data-run-source="hacker_news"[^>]* checked/);assert.match(app.markup(),/data-run-source="app_store"[^>]* checked/);
 assert.doesNotMatch(app.markup(),/data-run-niche="autonomos"[^>]* checked/);assert.match(app.markup(),/<option value="2" selected>/);
 app.click({action:'signals-run'});await app.signalRead();await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(app.posts(),[{path:'/api/signals/run',body:{sources:['app_store','web_scout'],autoResearch:2,nicheIds:['turnos']}}]);
 assert.match(app.markup(),/<p class="run-plan running" id="signals-run-note"><span class="progress" aria-hidden="true"><\/span><span>Tarda varios minutos\.<\/span><\/p>/);
 assert.match(app.markup(),/data-action="signals-run"[^>]*>.*?Buscando…<\/button>/s);
 assert.equal(app.elements.get('#view-status').textContent,'Búsqueda en curso; puede tardar varios minutos.');
 assert.match(app.markup(),/data-action="signals-run"[^>]* disabled>/);
 // The row says it and the live region announces it: no toast says it a second time.
 assert.deepEqual(app.toasts(),[]);assert.equal((app.markup().match(/Tarda varios minutos/g)||[]).length,1);
 // While it runs the view keeps asking; when it ends the outcome is announced once.
 options.signals=signalsReply({running:true});options.respond=undefined;
 const before=app.requests.length;app.run('pollSignals()');await app.signalRead();
 assert.equal(app.requests.length,before+1);assert.equal(app.requests.at(-1).path,'/api/signals');
 assert.equal(app.toasts().some(toast=>toast.includes('Búsqueda terminada')),false);
 options.signals=signalsReply({runs:[{id:'run-1',startedAt:1,finishedAt:2,status:'completed',summary:{itemsBySource:{app_store:4},signals:3,opportunitiesCreated:1,costUsd:0.05}}]});
 app.click({view:'opportunities'});
 app.run('pollSignals()');await app.signalRead();
 assert.ok(app.toasts().some(toast=>toast.includes('Búsqueda terminada: 3 señales y 1 oportunidad nueva.')));
 const settled=app.requests.filter(request=>request.path==='/api/signals').length;
 app.run('pollSignals()');assert.equal(app.requests.filter(request=>request.path==='/api/signals').length,settled);
});

test('sin Claude disponible la búsqueda queda bloqueada con su motivo y no envía nada',async()=>{
 const reason='Durante el piloto de 5 USD desactiva el piloto en Configuración para buscar señales reales.';
 const blockedReply=()=>signalsReply({claude:{available:false,reason},sources:{app_store:{available:true},hacker_news:{available:true},web_scout:{available:false,reason},manual:{available:true}}});
 // The panel has nothing against Claude: the reason is the server's, said as it came.
 const app=await signalsApp({signals:blockedReply(),fixture:readyFixture()});
 assert.match(app.markup(),/data-action="signals-run"[^>]* disabled>/);
 assert.match(app.markup(),/id="signals-run-note">Durante el piloto de 5 USD/);
 assert.match(app.markup(),/data-run-source="web_scout"[^>]* disabled>/);
 app.click({action:'signals-run'});await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(app.posts(),[]);
 assert.ok(app.toasts().some(toast=>toast.includes('Durante el piloto de 5 USD')));
 // Without a key, Señales says it in the words of the rail and of the cards, with the same way out, and nowhere else.
 const keyless='Introduce tu clave de API en Configuración. Se guarda solo en este equipo.';
 const off=await signalsApp({signals:signalsReply({claude:{available:false,reason:keyless},sources:{app_store:{available:true},hacker_news:{available:true},web_scout:{available:false,reason:keyless},manual:{available:true}}})});
 assert.match(off.markup(),/<p class="run-plan blocked" id="signals-run-note">Falta la clave de API\. <button class="text-button" data-action="settings" data-focus-key="signals-settings">Abrir configuración/);
 assert.match(off.markup(),/data-run-source="web_scout"[^>]* disabled><span>Explorador web<small>Falta la clave de API\.<\/small>/);
 // «Más» says it once, above the two entries that spend, and both buttons point at it.
 assert.match(off.markup(),/<p class="run-note blocked" id="signals-more-note">Falta la clave de API\. <button class="text-button" data-action="settings" data-focus-key="more-settings">Abrir configuración<\/button><\/p>/);
 assert.doesNotMatch(off.markup(),/signals-reclassify-note|signals-merge-note|reclassify-settings|merge-settings/);
 assert.doesNotMatch(off.markup(),/Introduce tu clave|Se guarda solo/);
 assert.match(String(off.elements.get('#claude-state').innerHTML),/<span>Falta la clave de API<\/span>/);
 off.click({action:'signals-run'});await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(off.posts(),[]);assert.ok(off.toasts().some(toast=>toast.includes('Falta la clave de API.')));
});

test('un fallo al cargar las señales se muestra con reintento y no deja la vista en blanco',async()=>{
 const app=ui('#overview',createWorld(0),{signals:signalsReply()});
 app.context.fetch=async()=>({ok:false,status:500,headers:{get:()=> 'application/json'},json:async()=>({error:'Base de señales <ocupada>.'})});
 app.click({view:'signals'});await app.signalRead();
 assert.match(app.markup(),/No se pudieron cargar las señales/);assert.match(app.markup(),/Base de señales &lt;ocupada&gt;\./);
 assert.match(app.markup(),/data-action="signals-reload"/);
 app.context.fetch=async()=>({ok:true,status:200,headers:{get:()=> 'application/json'},json:async()=>signalsReply()});
 app.click({action:'signals-reload'});await app.signalRead();
 assert.match(app.markup(),/Problemas detectados/);assert.doesNotMatch(app.markup(),/No se pud/);
});

test('pegar una queja valida antes de enviar, conserva el borrador y lo limpia al guardar',async()=>{
 const saved={...signalsReply({pendingItems:1,pendingByNiche:{autonomos:1}}),saved:true,duplicate:false,itemId:'i1',message:'Queja guardada. Se analizará en la siguiente búsqueda de señales.'};
 const options:any={signals:signalsReply(),respond:(path:string)=>path==='/api/signals/manual'?saved:undefined};
 const app=await signalsApp(options);
 // Pasting is secondary: its form is not on the page until its panel is opened.
 assert.doesNotMatch(app.markup(),/manual-signal-form/);
 assert.equal(app.click({signalsPanel:'manual'}),false);
 assert.match(app.markup(),/data-signals-panel="manual"[^>]*aria-expanded="true"/);assert.match(app.markup(),/<form id="manual-signal-form"/);
 await app.viewEvent('input',{id:'manual-text',value:'Muy corta'});
 assert.equal(await app.viewEvent('submit',{id:'manual-signal-form'}),true);
 assert.deepEqual(app.posts(),[]);assert.match(app.markup(),/role="alert">El texto necesita entre 20 y 4\.000 caracteres\./);
 assert.match(app.markup(),/>Muy corta<\/textarea>/);
 const text='La app me cierra la sesión cada vez que cambio de turno <b>.';
 await app.viewEvent('input',{id:'manual-text',value:text});await app.viewEvent('input',{id:'manual-url',value:'javascript:alert(1)'});
 await app.viewEvent('submit',{id:'manual-signal-form'});
 assert.deepEqual(app.posts(),[]);assert.match(app.markup(),/role="alert">La dirección debe empezar por http/);
 await app.viewEvent('input',{id:'manual-url',value:'https://foro.example/hilo/1'});await app.viewEvent('change',{id:'manual-niche',value:'autonomos'});
 await app.viewEvent('submit',{id:'manual-signal-form'});await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(app.posts(),[{path:'/api/signals/manual',body:{nicheId:'autonomos',text,url:'https://foro.example/hilo/1'}}]);
 assert.match(app.markup(),/<textarea id="manual-text"[^>]*><\/textarea>/);assert.doesNotMatch(app.markup(),/role="alert"/);
 assert.match(app.markup(),/<option value="autonomos" selected>/);assert.match(app.markup(),/id="signals-pending-note"><span class="num">1<\/span> pendiente/);
 // A duplicate keeps the text and says so next to the form.
 options.respond=()=>({...signalsReply(),saved:false,duplicate:true,itemId:null,message:'Esa queja ya estaba guardada en este nicho.'});
 await app.viewEvent('input',{id:'manual-text',value:text});await app.viewEvent('submit',{id:'manual-signal-form'});await new Promise(resolve=>setImmediate(resolve));
 assert.match(app.markup(),/role="alert">Esa queja ya estaba guardada en este nicho\./);assert.ok(app.markup().includes('turno &lt;b&gt;.</textarea>'));
 // Closing the panel keeps the draft; the other panel takes its place, one at a time.
 const seen={focused:null as any},trigger=keyed(app,'panel:manual',seen);
 app.elements.get('#view-content').querySelectorAll=(selector:string)=>selector==='[data-focus-key]'?[trigger]:[];
 app.click({signalsPanel:'close'});
 assert.doesNotMatch(app.markup(),/manual-signal-form|id="signals-side-panel"/);assert.equal(app.run('signalsState.manual.text'),text);
 assert.equal(seen.focused,trigger);
 // Niches are a view of their own since 2026-11-16: «niches» is not a panel of Señales any more.
 app.click({signalsPanel:'niches'});
 assert.doesNotMatch(app.markup(),/niche-table|id="signals-side-panel"/);
 app.click({signalsPanel:'manual'});
 assert.ok(app.markup().includes('turno &lt;b&gt;.</textarea>'));assert.doesNotMatch(app.markup(),/niche-table/);
 // Clicking the control of the open panel closes it; a name nobody defined opens nothing.
 app.click({signalsPanel:'manual'});assert.equal(app.run('signalsState.panel'),null);
 app.click({signalsPanel:'<x>'});assert.equal(app.run('signalsState.panel'),null);
});

test('los nichos se crean y editan en un diálogo, se activan con un clic y se borran con confirmación propia',async()=>{
 const app=await signalsApp();
 app.click({action:'niche-new'});
 assert.equal(app.elements.get('#niche-dialog').open,true);assert.equal(app.elements.get('#niche-title').textContent,'Nuevo nicho');
 assert.equal(app.elements.get('#niche-name').value,'');assert.equal(app.elements.get('#niche-country').value,'es');assert.equal(app.elements.get('#niche-enabled').checked,true);
 await app.submitForm('#niche-form',{name:'x',language:'es',country:'es'});
 assert.deepEqual(app.posts(),[]);assert.equal(app.elements.get('#niche-error').hidden,false);assert.match(app.elements.get('#niche-error').textContent,/nombre necesita entre 2 y 80/);
 await app.submitForm('#niche-form',{name:'Piso compartido',description:'',language:'es',country:'ES',appStoreTerms:'gastos piso\nsplitwise',hnQueries:'',webQueries:'compartir gastos quejas',appStoreIds:'',enabled:'on'});
 assert.deepEqual(app.posts(),[{path:'/api/signals/niches',body:{name:'Piso compartido',description:'',language:'es',country:'es',enabled:true,appStoreTerms:['gastos piso','splitwise'],hnQueries:[],redditQueries:[],webQueries:['compartir gastos quejas'],appStoreIds:[]}}]);
 assert.equal(app.elements.get('#niche-dialog').open,false);

 app.click({nicheEdit:'turnos'});
 assert.equal(app.elements.get('#niche-title').textContent,'Editar nicho');assert.equal(app.elements.get('#niche-name').value,'Turnos');
 assert.equal(app.elements.get('#niche-web').value,'cuadrante turnos quejas');assert.equal(app.elements.get('#niche-advanced').open,false);
 await app.submitForm('#niche-form',{name:'Turnos',description:'Cuadrantes',language:'es',country:'es',appStoreTerms:'turnos',hnQueries:'',webQueries:'cuadrante turnos quejas\napp turnos falla',appStoreIds:''});
 assert.deepEqual(app.posts()[1],{path:'/api/signals/niches',body:{id:'turnos',name:'Turnos',description:'Cuadrantes',language:'es',country:'es',enabled:false,appStoreTerms:['turnos'],hnQueries:[],redditQueries:[],webQueries:['cuadrante turnos quejas','app turnos falla'],appStoreIds:[]}});

 app.click({nicheToggle:'autonomos'});await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(app.posts()[2],{path:'/api/signals/niches',body:{id:'autonomos',enabled:false}});

 app.click({nicheDelete:'turnos'});
 assert.equal(app.posts().length,3);assert.equal(app.elements.get('#niche-delete-dialog').open,true);assert.equal(app.elements.get('#niche-delete-name').textContent,'«Turnos»');
 app.click({closeDialog:'niche-delete-dialog'});assert.equal(app.elements.get('#niche-delete-dialog').open,false);
 await app.submitForm('#niche-delete-form',{});assert.equal(app.posts().length,3);
 app.click({nicheDelete:'turnos'});await app.submitForm('#niche-delete-form',{});
 assert.deepEqual(app.posts()[3],{path:'/api/signals/niches/turnos/delete',body:{}});assert.equal(app.elements.get('#niche-delete-dialog').open,false);
 app.click({nicheEdit:'inventado'});app.click({nicheDelete:'inventado'});
 assert.equal(app.elements.get('#niche-dialog').open,false);assert.equal(app.elements.get('#niche-delete-dialog').open,false);
});

test('un error del servidor al guardar un nicho se queda en el diálogo',async()=>{
 const app=await signalsApp({error:'No se admiten más de 40 nichos.'});
 app.click({action:'niche-new'});
 await app.submitForm('#niche-form',{name:'Otro nicho',language:'es',country:'es'});
 assert.equal(app.elements.get('#niche-dialog').open,true);assert.equal(app.elements.get('#niche-error').textContent,'No se admiten más de 40 nichos.');
 assert.equal(app.elements.get('#niche-submit').disabled,false);
});

test('el interruptor de programación diaria guarda el cambio y refleja la respuesta',async()=>{
 const options:any={signals:signalsReply(),respond:(path:string)=>path==='/api/signals/schedule'?signalsReply({schedule:'daily'}):undefined};
 const app=await signalsApp(options);
 assert.doesNotMatch(app.markup(),/id="signal-schedule"[^>]* checked/);
 await app.viewEvent('change',{id:'signal-schedule',checked:true});await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(app.posts(),[{path:'/api/signals/schedule',body:{schedule:'daily'}}]);
 assert.match(app.markup(),/id="signal-schedule"[^>]* checked/);
 options.respond=()=>signalsReply({schedule:'off'});
 await app.viewEvent('change',{id:'signal-schedule',checked:false});await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(app.posts()[1].body,{schedule:'off'});assert.doesNotMatch(app.markup(),/id="signal-schedule"[^>]* checked/);
});

test('promover un clúster crea la ficha y su enlace abre Oportunidades en esa ficha',async()=>{
 const world=createWorld(0);
 const twoOrigins=(reply:any)=>{Object.assign(reply.clusters[0],{signalCount:2,independentOrigins:2});return reply;};
 const linked=twoOrigins(signalsReply());linked.clusters[0].opportunityId='signal-1';
 const options:any={signals:twoOrigins(signalsReply()),respond:(path:string)=>path.endsWith('/promote')?{...linked,opportunityId:'signal-1'}:undefined};
 const app=await signalsApp(options,world);
 // With two origins the problem waits for one more: it is under «Falta evidencia», not in play.
 assert.doesNotMatch(app.markup(),/data-cluster-promote/);
 app.click({clusterFilter:'waiting'});
 assert.match(app.markup(),new RegExp(`data-cluster-promote="${CLUSTER_ID}"`));assert.match(app.markup(),/Falta 1 origen/);
 world.opportunities=[signalCard({status:'dismissed',eligibility:{canReopen:true}})];
 app.click({clusterPromote:CLUSTER_ID});await new Promise(resolve=>setImmediate(resolve));await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(app.posts(),[{path:`/api/signals/clusters/${CLUSTER_ID}/promote`,body:{}}]);
 assert.match(app.markup(),/data-open-opportunity="signal-1"/);assert.doesNotMatch(app.markup(),/data-cluster-promote/);
 // The list follows the problem to where it is now: its ficha was born dismissed, so it is decided.
 assert.equal(app.run('signalsState.clusterFilter'),'decided');
 let focused:any=null,scrolled=false;
 const header={getBoundingClientRect:()=>({top:-100,bottom:-50})};
 const card={dataset:{opportunityCard:'signal-1',focusKey:'review:card'},querySelector:()=>header,scrollIntoView:()=>{scrolled=true;},focus:()=>{focused=card;}};
 const content=app.elements.get('#view-content');
 content.querySelectorAll=(selector:string)=>selector==='[data-focus-key]'?[card]:[];
 content.querySelector=(selector:string)=>selector==='.mesa-case'?card:null;
 assert.equal(app.click({view:'opportunities',openOpportunity:'signal-1'}),true);
 assert.equal(app.location.hash,'#opportunities');assert.equal(app.run('opportunityStatusFilter'),'resolved');assert.equal(app.run('opportunityOriginFilter'),'all');
 assert.equal(focused,card);assert.equal(scrolled,true);assert.equal(app.run('pendingOpportunityFocus'),null);
 assert.match(app.markup(),/data-opportunity-card="signal-1" data-focus-key="review:card" tabindex="-1"/);
});

test('una ficha de señal real muestra su origen, sus citas con enlace seguro y el informe completo',async()=>{
 const world=createWorld(0);
 const research={summary:'Las alternativas fallan al sincronizar.',alternatives:[{name:'Turnify',url:'https://turnify.example/',fit:'Cubre el cuadrante',limitations:'',complaints:'Pierde cambios',sourceVerified:true,sourceType:'consulted'}],
  pain:{intensity:'high',frequency:'Cada semana',currentWorkaround:'Papel',whoPays:'El encargado'},saturation:'crowded',uncertainties:[],counterEvidence:[],nextTest:'Cinco entrevistas',recommendation:'explore',
  sources:[{title:'Falsa',url:'javascript:alert(1)'}],evidenceType:'Señal real con 4 fuentes consultadas'};
 world.opportunities=[signalCard({research,status:'observing'}),{id:'synthetic',title:'Lectura',problem:'Petición de un libro',status:'observing',agentIds:['lucia'],evidenceIds:[],eligibility:{canDismiss:true}} as any];
 const app=ui('#opportunities',world);
 const markup=app.markup();
 // The queue names each case, and the selected case gives the source its full context.
 assert.match(markup,/data-opportunity-choice="signal-1"[^>]* aria-current="true"/);
 assert.match(markup,/data-opportunity-choice="synthetic"[^>]*>.*Simulación/s);
 assert.match(markup,/<span class="origin-chip real">Señal real<\/span>/);
 assert.match(markup,/<div class="mesa-quote"><figure class="signal-quote"><blockquote>«Se me borran los turnos cada vez que actualizo»/);
 assert.match(markup,/<span class="verdict"><span class="swatch" data-pigment="hierro"><\/span>Por comprobar<\/span><small>Saturado<\/small>/);
 assert.match(markup,/Falta una cita decisiva/);
 assert.doesNotMatch(markup,/Informe anterior sin cita decisiva/);
 assert.match(markup,/<a href="https:\/\/apps\.apple\.com\/es\/app\/id100" target="_blank" rel="noopener noreferrer">Ver ficha de la app/);
 assert.match(markup,/«Acabo en papel &lt;img src=x onerror=alert\(1\)&gt;»/);assert.doesNotMatch(markup,/<img|javascript:/);assert.match(markup,/Sin enlace/);
 assert.match(markup,/<p class="source-note">2 citas reales · 1 origen independiente<\/p>/);
 for(const expected of [/<dt>Dolor<\/dt><dd>Alto<\/dd>/,/<dt>Frecuencia<\/dt><dd>Cada semana<\/dd>/,/<dt>Apaño actual<\/dt><dd>Papel<\/dd>/,/<dt>Quién paga<\/dt><dd>El encargado<\/dd>/,/<dt>Saturación<\/dt><dd>Saturado<\/dd>/,/Quejas según el informe<\/strong> · Pierde cambios/])assert.match(markup,expected);
 assert.match(markup,/Sin citas externas · Demanda sin validar/);assert.doesNotMatch(markup,/4 fuentes consultadas/);
 // The view carries no introduction: real and synthetic are told apart on each card, where it is decided.
 assert.doesNotMatch(markup,/Datos sintéticos; demanda sin validar\./);assert.doesNotMatch(markup,/view-intro|En las dos la demanda/);
 // Only a card of real signal offers to ask the neighbourhood; the old button that opened the intervention is gone.
 assert.match(markup,/data-neighborhood="signal-1"/);assert.doesNotMatch(markup,/data-neighborhood="synthetic"|data-ask-neighborhood/);
 // Origin filter: all, real signal, synthetic.
 assert.match(markup,/<select id="opportunity-origin"[^>]*><option value="all" selected>Cualquier origen<\/option><option value="real">Señal real<\/option><option value="synthetic">Simulación<\/option><\/select>/);
 await app.viewEvent('change',{id:'opportunity-origin',value:'synthetic'});
 assert.doesNotMatch(app.markup(),/data-opportunity-card="signal-1"/);assert.match(app.markup(),/data-opportunity-card="synthetic"/);
 assert.match(app.markup(),/<span class="origin-chip synthetic">Simulación<\/span>/);
 await app.viewEvent('change',{id:'opportunity-origin',value:'real'});
 assert.match(app.markup(),/data-opportunity-card="signal-1"/);assert.doesNotMatch(app.markup(),/data-opportunity-card="synthetic"/);
 await app.viewEvent('change',{id:'opportunity-status',value:'resolved'});assert.match(app.markup(),/<p class="section-empty">No hay oportunidades con esta selección\. .*Ajustar filtros<\/button><\/p>/);
 await app.viewEvent('change',{id:'opportunity-status',value:'active'});await app.viewEvent('change',{id:'opportunity-origin',value:'all'});
 assert.equal((app.markup().match(/data-opportunity-card=/g)||[]).length,1);
 assert.equal((app.markup().match(/data-opportunity-choice=/g)||[]).length,2);
});

test('sin oportunidades la vista lleva a Señales en vez de quedarse vacía',()=>{
 const world=createWorld(0);world.opportunities=[];
 const app=ui('#opportunities',world);
 assert.match(app.markup(),/Aún no hay oportunidades/);assert.match(app.markup(),/<a class="button primary" href="#signals" data-view="signals">Ir a Señales/);
 // Why paid work cannot run is said once: the rail carries it, and each card repeats it only beside its own disabled stages.
 assert.doesNotMatch(app.markup(),/necesita Claude|Falta la clave de API/);
 assert.match(String(app.elements.get('#claude-state').innerHTML),/<strong>Claude no disponible<\/strong><span>Falta la clave de API<\/span>/);
 const pilot=ui('#opportunities',world,{fixture:{...readyFixture(),budget:{...readyFixture().budget,pilot:{enabled:true}}}});
 assert.doesNotMatch(pilot.markup(),/piloto/i);
 assert.match(String(pilot.elements.get('#claude-state').innerHTML),/<strong>Claude limitado<\/strong><span>Piloto activo: buscar e investigar quedan bloqueados<\/span>/);
});

test('el aviso de resolución permite mantener la ficha con la ruta /keep o abrir el descarte',async()=>{
 const world=createWorld(0);
 const card=signalCard({status:'observing',resolutionSuggested:true,research:{summary:'Ya existe.',recommendation:'resolved',sources:[{title:'Fuente',url:'https://ok.example/'}]}});
 world.opportunities=[card];
 const kept=createWorld(0);kept.opportunities=[{...card,resolutionSuggested:false}];
 const app=ui('#opportunities',world,{respond:(path:string)=>path.endsWith('/keep')?{world:kept,budget:{},connection:{},system:{}}:undefined});
 assert.match(app.markup(),/La investigación apunta a una solución existente\./);assert.match(app.markup(),/<h3>Solución existente<\/h3>/);
 assert.equal((app.markup().match(/data-review-dismiss="signal-1"/g)||[]).length,1);
 assert.doesNotMatch(app.markup(),/Mira las alternativas del informe y decide/);
 app.click({reviewDismiss:'signal-1'});assert.equal(app.elements.get('#opportunity-review-dialog').open,true);app.click({closeDialog:'opportunity-review-dialog'});
 app.click({keep:'signal-1'});await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(app.posts(),[{path:'/api/opportunities/signal-1/keep',body:{}}]);
 assert.doesNotMatch(app.markup(),/La investigación apunta a una solución existente/);
 assert.ok(app.toasts().some(toast=>toast.includes('La oportunidad sigue activa.')));
});

test('Mesa oculta solo los encabezados genéricos y mantiene los avisos de informes anteriores',()=>{
 const world=createWorld(0);
 const report={summary:'Hay que contrastar la cobertura.',recommendation:'explore',assessment:'provisional',sources:[{url:'https://example.test/'}]};
 world.opportunities=[signalCard({research:report,idea:{oneLiner:'Ayuda con turnos.'},reviewHistory:[{kind:'research_replaced',researchSnapshot:report}]})];
 const app=ui('#opportunities',world);
 const current=app.markup();
 assert.match(current,/<h3 class="sr-only">Investigación<\/h3>/);
 assert.match(current,/<h3 class="sr-only">Idea<\/h3>/);
 assert.equal((current.match(/Falta una cita decisiva/g)||[]).length,1);
 assert.equal((current.match(/Conclusión provisional, sin cita decisiva\./g)||[]).length,1);
 assert.match(current,/<h3>Informe conservado<\/h3>.*Conclusión provisional/s);
 app.run("snapshot.world.opportunities[0].reviewRequired=true;renderView();");
 assert.match(app.markup(),/<summary[^>]*>Informe anterior.*<h3>Investigación<\/h3>.*Conclusión provisional/s);
});

test('Generar idea y Ensayar en laboratorio muestran su estado y el motivo que los bloquea',async()=>{
 const world=createWorld(0);
 const research={summary:'Merece explorarse.',recommendation:'explore',assessment:'supported',sources:[{title:'Fuente',url:'https://ok.example/'}]};
 const blockedReason='La investigación no recomienda explorar: hay una solución existente o falta evidencia.';
 const base=signalCard().eligibility;
 world.opportunities=[
  signalCard({id:'fresh'}),
  signalCard({id:'blocked',status:'observing',research:{...research,recommendation:'insufficient_evidence'},eligibility:{...base,ideaBlockedReason:blockedReason}}),
  signalCard({id:'ready',status:'researched',research,eligibility:{...base,canIdea:true,ideaBlockedReason:null}}),
  signalCard({id:'building',status:'researched',research,ideaStatus:'building',eligibility:{...base,canIdea:true,ideaBlockedReason:null}}),
  signalCard({id:'failed',status:'researched',research,ideaStatus:'failed',ideaError:'La idea llegó incompleta <b>.',labStatus:'failed',labError:'El ensayo llegó incompleto.',eligibility:{...base,canIdea:true,ideaBlockedReason:null}}),
 ];
 const app=ui('#opportunities',world,{fixture:readyFixture()});
 const card=(id:string)=>{app.click({opportunityChoice:id});return app.markup().split('<article class="mesa-case"')[1]||'';};
 assert.doesNotMatch(card('fresh'),/data-idea=|data-lab=/);assert.match(card('fresh'),/<button class="button primary " data-action="review-investigate" data-research-target="fresh"[^>]*>.*Investigar<\/button>/s);
 // A paid stage names its fund, even with no calls in the log yet.
 assert.match(card('fresh'),/<p class="cost-note" id="research-note:fresh">Presupuesto de investigación<\/p>/);
 // A stage that cannot run is disabled and says why right under its button, in text and not in a tooltip.
 assert.match(card('blocked'),new RegExp(`data-idea="blocked"[^>]* aria-describedby="idea-note:blocked" disabled>.*Generar idea</button><p class="action-why" id="idea-note:blocked">${blockedReason}</p>`,'s'));
 assert.match(card('blocked'),/data-lab="blocked"[^>]* aria-describedby="lab-note:blocked" disabled>.*Ensayar en laboratorio<\/button><p class="action-why" id="lab-note:blocked">Genera primero la idea[^<]*<\/p>/s);
 assert.doesNotMatch(app.markup(),/<button[^>]*data-(?:idea|lab|action="review-investigate")[^>]* title="/);
 assert.match(card('ready'),/<button class="button  " data-idea="ready" data-focus-key="idea:ready" aria-describedby="idea-note:ready" >/);
 assert.match(card('ready'),/<p class="cost-note" id="idea-note:ready">Presupuesto de investigación<\/p>/);assert.doesNotMatch(card('ready'),/id="idea-note:ready" class="action-why"|<p class="action-why" id="idea-note:ready"/);
 assert.match(card('building'),/class="button primary loading" data-idea="building"[^>]* disabled>.*Generando idea…/s);
 assert.match(card('building'),/data-research-target="building"[^>]* disabled/);
 // What runs is said in the row and in its button, once each; the fixed region of the view announces it.
 assert.doesNotMatch(app.markup(),/stage-progress|en curso\./);assert.equal((card('building').replace(/<[^>]+>/g,' ').match(/Generando idea…/g)||[]).length,1);
 assert.equal(app.elements.get('#view-status').textContent,'Generando la idea: Turnos que se pierden.');
 // The queue still exposes the job state when a different case is selected.
 assert.match(app.markup(),/<span class="progress" aria-hidden="true"><\/span>Generando idea…<\/span>/);
 assert.match(card('failed'),/<p class="form-error" role="status"><strong>Idea:<\/strong> La idea llegó incompleta &lt;b&gt;\.<\/p><p class="form-error" role="status"><strong>Laboratorio:<\/strong> El ensayo llegó incompleto\.<\/p>/);
 assert.match(card('failed'),/<small class="flag failed">Falló: idea, laboratorio<\/small>/);
 app.click({idea:'ready'});await new Promise(resolve=>setImmediate(resolve));
 app.click({lab:'ready'});await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(app.posts(),[{path:'/api/opportunities/ready/idea',body:{}},{path:'/api/opportunities/ready/lab',body:{}}]);
 assert.ok(app.toasts().some(toast=>toast.includes('Idea solicitada.')));assert.ok(app.toasts().some(toast=>toast.includes('Ensayo de laboratorio solicitado.')));
 // A stored "building" mark with no job behind it (a restart) does not lock the card for ever.
 app.run("snapshot.system.activeJobs=['otra'];renderView();");
 assert.doesNotMatch(card('building'),/data-idea="building"[^>]* disabled/);assert.equal(app.elements.get('#view-status').textContent,'');
 app.run("snapshot.system.activeJobs=['building'];renderView();");
 assert.match(card('building'),/data-idea="building"[^>]* disabled/);
 // With calls in the log the amount is the last settled call, not the historical maximum reservation.
 app.run(`snapshot.system.activeJobs=[];snapshot.budget.recent=[
  {purpose:'Investigar: una ficha',status:'settled',maxUsd:2.21582,actualUsd:0.09298},{purpose:'Investigar: otra',status:'settled',maxUsd:2.22014,actualUsd:0.088669},
  {purpose:'Investigar: en vuelo',status:'reserved',maxUsd:9,actualUsd:null},{purpose:'Idea: una',status:'settled',maxUsd:0.115988,actualUsd:0.036848},{purpose:'Señales: clasificar',status:'settled',maxUsd:50,actualUsd:1}];renderView();`);
 assert.match(card('fresh'),/<p class="cost-note" id="research-note:fresh">Presupuesto de investigación · Último cargo <span class="num">0,09<\/span> USD<\/p>/);
 assert.match(card('ready'),/<p class="cost-note" id="idea-note:ready">Presupuesto de investigación · Último cargo <span class="num">0,04<\/span> USD<\/p>/);
 assert.match(card('ready'),/<p class="cost-note" id="prototype-note:ready">Presupuesto de prototipos y margen<\/p>|id="prototype-note:ready">/);
 // The model's price table does not supply a quote for a new job.
 app.run("snapshot.budget.recent=[];snapshot.connection.researchModel='m';snapshot.connection.pricing={m:{contextTokens:1000000,inputPerMillion:2}};renderView();");
 assert.match(card('fresh'),/<p class="cost-note" id="research-note:fresh">Presupuesto de investigación<\/p>/);
 // Without Claude every paid stage is blocked for one reason, said once per card with the way to fix it.
 const off=ui('#opportunities',world);
 off.click({opportunityChoice:'ready'});const closed=off.markup().split('<article class="mesa-case"')[1]||'';
 assert.match(closed,/<p class="action-why blocked" id="blocked-note:ready">Falta la clave de API\. <button class="text-button" data-action="settings" data-focus-key="settings:ready">Abrir configuración<\/button><\/p>/);
 // Each disabled button points at that one reason, so a screen reader hears why it cannot be pressed.
 assert.match(closed,/data-idea="ready" data-focus-key="idea:ready" aria-describedby="blocked-note:ready" disabled>/);assert.doesNotMatch(closed,/cost-note|idea-note/);
});

test('Mesa mantiene la navegación de la ficha por encima de su única acción principal',()=>{
 const world=createWorld(0);
 const research={summary:'Merece explorarse.',recommendation:'explore',assessment:'supported',sources:[{title:'Fuente',url:'https://ok.example/'}]};
 const base=signalCard().eligibility,idea={oneLiner:'Una idea'},lab={cast:[]};
 world.opportunities=[
  signalCard({id:'fresh'}),
  signalCard({id:'explore',status:'researched',research,eligibility:{...base,canIdea:true,ideaBlockedReason:null}}),
  signalCard({id:'idea',status:'researched',research,idea,eligibility:{...base,canIdea:true,canLab:true,ideaBlockedReason:null,labBlockedReason:null}}),
  signalCard({id:'lab',status:'researched',research,idea,lab,eligibility:{...base,canIdea:true,canLab:true,canPrototype:true,ideaBlockedReason:null,labBlockedReason:null,prototypeBlockedReason:null}}),
  signalCard({id:'thin',status:'observing',research:{...research,recommendation:'insufficient_evidence'}}),
  signalCard({id:'solved',status:'observing',research:{...research,recommendation:'resolved'}}),
  signalCard({id:'noquote',eligibility:{...base,canInvestigate:false,researchBlockedReason:'Falta al menos una cita real verificada.'}}),
  signalCard({id:'working',status:'researching'}),
 ];
 const app=ui('#opportunities',world,{fixture:{...readyFixture(),system:{activeJobs:['working']}}});
 const card=(id:string)=>{app.click({opportunityChoice:id});return app.markup().split('<article class="mesa-case"')[1];};
 const actions=(id:string)=>card(id).split('<div class="mesa-case-tools">')[1]?.split('<section class="mesa-pane')[0]??'';
 assert.match(card('fresh'),/class="mesa-pagination".*class="mesa-tabs".*class="mesa-case-tools"/s);
 for(const id of ['fresh','explore','thin','working']){
  assert.match(card(id),new RegExp(`<div class="mesa-case-lifecycle"><button [^>]+data-review-dismiss="${id}"[^>]*>Descartar</button></div>`));
  assert.doesNotMatch(actions(id),/data-review-dismiss/);
 }
 const primary=(id:string)=>actions(id).match(/class="button primary(?: [^"]*)?"/g)||[];
 assert.match(actions('fresh'),/class="button primary " data-action="review-investigate"/);
 // A real case keeps the paid creative stages in Idea, even when all of them are available.
 for(const id of ['explore','idea','lab','thin','solved','noquote']){
  assert.match(actions(id),/class="button" data-contrast-open="contrast"/);
  assert.match(actions(id),/Anotar prueba manual/);
  assert.doesNotMatch(actions(id),/data-(?:idea|lab|prototype)=/);
  assert.equal(primary(id).length,0,id);
 }
 for(const [id,action] of [['explore','idea'],['idea','lab'],['lab','prototype']]){
  assert.match(card(id),new RegExp('id="mesa-pane-idea"[^>]*>.*data-'+action+'="'+id+'"[^>]* >','s'));
 }
 assert.equal(primary('fresh').length,1);
 assert.match(card('noquote'),/Falta al menos una cita real verificada/);
 assert.match(actions('working'),/class="button primary loading" data-action="review-investigate"/);
 assert.doesNotMatch(app.markup(),/Siguiente paso|Más acciones/);
});

test('Mesa encuentra fichas sin distinguir tildes y conserva la selección al alternar sus rutas',async()=>{
 const app=ui('#opportunities',reviewWorld(),{fixture:reviewFixture()});
 const ids=()=>Array.from(app.markup().matchAll(/data-opportunity-choice="([^"]+)"/g),match=>match[1]);
 await app.viewEvent('input',{id:'mesa-query',value:'segúnda ficha'});
 app.run('renderView()');
 assert.deepEqual(ids(),['media']);
 assert.equal(reviewed(app),'media');
 assert.match(app.markup(),/data-opportunity-choice="media"[^>]+aria-current="true"/);
 app.click({opportunityTab:'history'});
 app.click({view:'opportunities',section:'review'});
 assert.equal(reviewed(app),'media');
 assert.match(app.markup(),/data-opportunity-tab="history"[^>]+aria-selected="true"/);
 assert.match(app.markup(),/id="mesa-query"[^>]+value="segúnda ficha"/);
 app.click({action:'opportunities-clear-search'});
 await app.viewEvent('change',{id:'opportunity-stage',value:'decision'});
 assert.deepEqual(ids(),['alta']);
 assert.match(app.markup(),/<option value="decision" selected>Por decidir<\/option>/);
 assert.equal(app.posts().length,0);
});

test('las tarjetas de idea y de laboratorio se leen sin JSON y el historial conserva las versiones anteriores',()=>{
 const world=createWorld(0);
 const idea={oneLiner:'Cuadrante que no se pierde',targetUser:'Encargados',situation:'Cambian turnos por mensajería',currentWorkaround:'Papel',valueProposition:'Historial de cambios',differentiation:[{alternative:'Turnify',weakness:'Pierde cambios',angle:'Historial visible'}],
  mvpScope:['Cuadrante semanal'],outOfScope:['Nóminas'],whoPays:'El negocio',pricingHypothesis:'9 € al mes',cheapestTest:'Hoja compartida',interviewQuestions:['¿Cuándo perdiste un turno?'],riskiestAssumptions:['Que quieran cambiar'],createdAt:Date.UTC(2026,10,12),costUsd:0.03,evidenceType:'Idea sobre señal real; demanda sin validar'};
 const lab={cast:[{role:'Encargada',description:'Hace el cuadrante',anchoredOn:['q1'],stance:'Quiere probarlo'}],week:[{day:'Lunes',moment:'Apertura',whatHappens:'Se publica',friction:''}],objections:[{role:'Dueño',objection:'No pago por esto',severity:'high'}],
  adoptionBlockers:[],edgeCases:[],interviewGuide:[{role:'Encargada',questions:['¿Cómo avisas?']}],suggestedQueries:['app turnos pierde cambios'],killCriteria:['Nadie lo abre'],createdAt:Date.UTC(2026,10,12),costUsd:0.04,evidenceType:'Ensayo sintético; no valida demanda'};
 world.opportunities=[signalCard({status:'researched',research:{summary:'Explorar.',recommendation:'explore',sources:[{title:'F',url:'https://ok.example/'}]},idea,lab,labStale:true,
  reviewHistory:[{kind:'idea_replaced',realTime:Date.now(),ideaSnapshot:{...idea,oneLiner:`Idea vieja ${HOSTILE}`}},{kind:'lab_replaced',realTime:Date.now(),labSnapshot:lab},{kind:'resolution_kept',realTime:Date.now()}]})];
 const app=ui('#opportunities',world);const markup=app.markup();
 for(const expected of [/<section class="stage-section reading" aria-label="Idea">/,/<p class="stage-lead">Cuadrante que no se pierde<\/p>/,/<dt>Para quién<\/dt><dd>Encargados<\/dd>/,/<section class="stage-section reading" aria-label="Laboratorio">/,
  /1 rol · 1 objeción \(1 grave\) · 1 criterio para abandonar/,/Ensayo hecho con la idea anterior/,/data-add-query="signal-1" data-query-index="0"/,/Generar otra idea/,/Ensayar en laboratorio/,
  /Idea anterior/,/Ver idea conservada/,/Idea vieja &lt;img src=x onerror=alert\(1\)&gt;/,/Ensayo anterior/,/Ver ensayo conservado/,/Se mantuvo abierta pese a la sugerencia de resolución/])assert.match(markup,expected);
 assert.doesNotMatch(markup,/\{"|\[object Object\]|<img/);
 // Focus is restored by key after a re-render: two controls must never share one.
 const keys=[...markup.matchAll(/data-focus-key="([^"]+)"/g)].map(match=>match[1]);
 assert.ok(keys.length>10);assert.deepEqual(keys.filter((key,index)=>keys.indexOf(key)!==index),[]);
});

test('«Añadir al nicho» carga los nichos, propone el de la ficha y añade la consulta sin tocar las demás',async()=>{
 const world=createWorld(0);
 world.opportunities=[signalCard({nicheId:'autonomos',lab:{cast:[],suggestedQueries:['cuadrante turnos quejas','app turnos pierde cambios']}})];
 const app=ui('#opportunities',world,{signals:signalsReply()});
 app.click({addQuery:'signal-1',queryIndex:'1'});await app.signalRead();await new Promise(resolve=>setImmediate(resolve));
 assert.equal(app.requests.filter(request=>request.path==='/api/signals').length,1);
 assert.equal(app.elements.get('#query-dialog').open,true);assert.equal(app.elements.get('#query-text').value,'app turnos pierde cambios');
 assert.match(app.elements.get('#query-niche').innerHTML,/<option value="autonomos" selected>Autónomos<\/option>/);
 assert.match(app.elements.get('#query-field').innerHTML,/^<option value="webQueries">Consultas web<\/option><option value="hnQueries">/);
 await app.submitForm('#query-form',{query:'cuadrante turnos quejas',nicheId:'turnos',field:'webQueries'});
 assert.deepEqual(app.posts(),[]);assert.equal(app.elements.get('#query-error').textContent,'Esa consulta ya está en el nicho.');
 await app.submitForm('#query-form',{query:'app turnos pierde cambios',nicheId:'turnos',field:'webQueries'});
 assert.deepEqual(app.posts(),[{path:'/api/signals/niches',body:{id:'turnos',webQueries:['cuadrante turnos quejas','app turnos pierde cambios']}}]);
 assert.equal(app.elements.get('#query-dialog').open,false);assert.ok(app.toasts().some(toast=>toast.includes('Consulta añadida a «Turnos».')));
 app.click({addQuery:'signal-1',queryIndex:'7'});app.click({addQuery:'inventada',queryIndex:'0'});await new Promise(resolve=>setImmediate(resolve));
 assert.equal(app.elements.get('#query-dialog').open,false);
});

const barrioEligibility=(overrides:Record<string,unknown>={})=>({...signalCard().eligibility,canAskNeighborhood:true,neighborhoodBlockedReason:null,...overrides});
const barrioReply=(overrides:Record<string,unknown>={})=>({createdAt:Date.UTC(2026,10,15,10),costUsd:0.03,evidenceType:'Respuestas sintéticas del barrio; no cuentan como origen ni validan demanda',
 fit:'close',fitReason:'Dos vecinos trabajan a turnos.',
 respondents:[{residentId:'lucia',name:'Lucía Ferrer',age:34,occupation:'Enfermera',resemblance:'Trabaja a turnos.',answer:`Lo apunto en una hoja ${HOSTILE}`,saysItAs:'cómo cambio un turno'}],
 suggestedQueries:['cuadrante turnos quejas','cambiar turno sin llamar al jefe'],signalsAtAsk:2,originsAtAsk:2,...overrides});

test('«Preguntar al barrio» es una acción de pago de la ficha: dice lo que reserva, envía la petición y muestra su trabajo',async()=>{
 const world=createWorld(0);
 world.opportunities=[signalCard({eligibility:barrioEligibility()}),
  signalCard({id:'asking',neighborhoodStatus:'building',eligibility:barrioEligibility()}),
  signalCard({id:'failed',neighborhoodStatus:'failed',neighborhoodError:'La respuesta del barrio llegó incompleta <b>.',eligibility:barrioEligibility()}),
  signalCard({id:'closed',status:'dismissed',eligibility:barrioEligibility({canAskNeighborhood:false,canDismiss:false,canReopen:true,neighborhoodBlockedReason:'La ficha está descartada. Reábrela antes de preguntar al barrio.'})}),
  {id:'synthetic',title:'Lectura',problem:'Petición de un libro',status:'candidate',confidenceLabel:'Hipótesis sintética',synthetic:true,agentIds:['a'],evidenceIds:[],
   eligibility:barrioEligibility({canAskNeighborhood:false,neighborhoodBlockedReason:'Al barrio solo se le pregunta por fichas de señal real: una hipótesis sintética ya salió de él.'})}];
 const app=ui('#opportunities',world,{fixture:{...readyFixture(),system:{activeJobs:['asking']}}});
 const card=(id:string)=>{app.click({opportunityChoice:id});return app.markup().split('<article class="mesa-case"')[1]||'';};
 // With the other paid stages, last, with the same note of what it spends; never the primary action of the card.
 const first=card('signal-1');
 assert.match(first,/data-research-target="signal-1".*id="mesa-pane-research".*<h3>Barrio simulado<\/h3>.*data-neighborhood="signal-1" data-focus-key="neighborhood:signal-1" aria-describedby="neighborhood-note:signal-1" >.*Preguntar al barrio<\/button><p class="cost-note" id="neighborhood-note:signal-1">Presupuesto de investigación<\/p>/s);
 // A process from before this step says nothing about it: the button waits for a restart and says why, instead of failing on click.
 const stale=ui('#opportunities',(()=>{const old=createWorld(0);old.opportunities=[signalCard()];return old;})(),{fixture:readyFixture()});
 assert.match(stale.markup(),/data-neighborhood="signal-1" data-focus-key="neighborhood:signal-1" aria-describedby="neighborhood-note:signal-1" disabled>.*<p class="action-why" id="neighborhood-note:signal-1">Reinicia Assay para preguntar al barrio: el proceso en marcha es anterior a este paso\.<\/p>/s);
 // A synthetic card never offers it; a dismissed one has no paid stage at all.
 assert.doesNotMatch(card('synthetic'),/data-neighborhood|Preguntar al barrio/);await app.viewEvent('change',{id:'opportunity-status',value:'resolved'});assert.doesNotMatch(card('closed'),/data-neighborhood|Preguntar al barrio/);
 await app.viewEvent('change',{id:'opportunity-status',value:'active'});
 // While the job runs: the button, the row and the live region say it, and the card takes no other action.
 assert.match(card('asking'),/<button class="button primary loading" data-neighborhood="asking"[^>]* disabled><svg aria-hidden="true"><\/svg>Preguntando…<\/button>/);
 assert.match(app.markup(),/<span class="progress" aria-hidden="true"><\/span>Preguntando al barrio…<\/span>/);
 assert.match(card('asking'),/data-research-target="asking"[^>]* disabled/);assert.match(card('asking'),/data-review-dismiss="asking"[^>]* disabled/);
 assert.equal(app.elements.get('#view-status').textContent,'Pregunta al barrio en curso: Turnos que se pierden.');
 // A failure is said like any other stage's, escaped, and the question can be asked again.
 assert.match(card('failed'),/<p class="form-error" role="status"><strong>Barrio:<\/strong> La respuesta del barrio llegó incompleta &lt;b&gt;\.<\/p>/);
 assert.match(app.markup(),/<small class="flag failed">Falló: barrio<\/small>/);assert.doesNotMatch(card('failed'),/data-neighborhood="failed"[^>]* disabled/);

 // One click, one request: no dialog and no intervention form in between.
 app.click({neighborhood:'signal-1'});await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(app.posts(),[{path:'/api/opportunities/signal-1/neighborhood',body:{}}]);
 assert.ok(app.toasts().some(toast=>toast.includes('Pregunta al barrio enviada.')));
 assert.notEqual(app.elements.get('#intervention-dialog')?.open,true);
 // With calls in the log, the note is what it reserved at most and what the last one really cost.
 app.run(`snapshot.budget.recent=[{purpose:'Barrio: una ficha',status:'settled',maxUsd:0.4831,actualUsd:0.0312},{purpose:'Laboratorio: otra',status:'settled',maxUsd:9,actualUsd:1}];renderView();`);
 assert.match(card('signal-1'),/<p class="cost-note" id="neighborhood-note:signal-1">Presupuesto de investigación · Último cargo <span class="num">0,03<\/span> USD<\/p>/);
 // A stored "building" mark with no job behind it (a restart) does not lock the card for ever.
 app.run("snapshot.system.activeJobs=[];renderView();");
 assert.doesNotMatch(card('asking'),/data-neighborhood="asking"[^>]* disabled/);assert.equal(app.elements.get('#view-status').textContent,'');
 // Without Claude it is blocked for the same single reason as the other stages, and it spends nothing.
 const off=ui('#opportunities',world);
 const closed=off.markup().split('<li class="assay-row"').find(part=>part.includes('data-opportunity-card="signal-1"'))||'';
 assert.match(closed,/data-neighborhood="signal-1" data-focus-key="neighborhood:signal-1" aria-describedby="blocked-note:signal-1" disabled>/);
 off.click({neighborhood:'signal-1'});await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(off.posts(),[]);
});

test('un sondeo sin cambios no repinta ninguna vista, y el foco vuelve a su control al repintar',async()=>{
 const world=createWorld(0);world.opportunities=[signalCard()];
 const app=ui('#opportunities',world);const content=app.elements.get('#view-content');
 const painted=content.innerHTML;content.innerHTML='selección del usuario';
 app.run('renderView()');assert.equal(content.innerHTML,'selección del usuario');
 app.run("snapshot.world.opportunities[0].title='Otro título';renderView();");assert.match(content.innerHTML,/Otro título/);assert.notEqual(content.innerHTML,painted);
 // The same holds in Consumo and in the views of the neighbourhood: the focus of the keyboard survives every poll.
 for(const view of ['budget','residents','conversations','overview']){
  app.click({view});content.innerHTML='x';app.run('renderView()');assert.equal(content.innerHTML,'x',view);
  app.run(`snapshot.world.agents[0].name='Vecina de ${view}';snapshot.world.events.push({id:'nuevo-${view}',simTime:snapshot.world.simTime+1,title:'Suceso de ${view}',description:'',source:'local',agentIds:[]});snapshot.budget.recent=[...(snapshot.budget.recent||[]),{purpose:'Llamada de ${view}',createdAt:Date.now()}];renderView();`);
  assert.notEqual(content.innerHTML,'x',view);
 }
 // Rows, tabs and links of the neighbourhood carry a key, so the focus finds them again after a repaint.
 app.click({view:'residents'});
 assert.match(content.innerHTML,/<button class="resident-row" data-resident="lucia" data-focus-key="resident:lucia">/);
 assert.doesNotMatch(content.innerHTML,/residents-tab:/);
 assert.match(readFileSync(new URL('../public/index.html',import.meta.url),'utf8'),/href="#residents\/households" data-view="residents" data-section="households">Hogares<\/a>/);
 assert.match(content.innerHTML,/<input id="resident-search" type="search" data-focus-key="resident-search"/);
 app.click({view:'residents',section:'households'});assert.match(content.innerHTML,/<button class="household-member" data-resident="lucia" data-focus-key="household:lucia">/);
 app.click({view:'conversations'});
 assert.match(content.innerHTML,/<button class="event-person" data-resident="[a-z]+" data-focus-key="event:[^":]+:[a-z]+">/);
 assert.match(content.innerHTML,/href="#conversations" data-view="conversations" data-focus-key="activity-tab:all" aria-current="page">Toda<\/a><a class="filter-pill " href="#conversations\/days" data-view="conversations" data-section="days" data-focus-key="activity-tab:days">Días<\/a>/);
 app.click({view:'conversations',section:'days'});
 assert.match(content.innerHTML,/data-focus-key="activity-tab:days" aria-current="page">Días<\/a>/);assert.match(content.innerHTML,/<select id="activity-day" data-focus-key="activity-day">/);
 app.click({view:'overview'});
 assert.match(content.innerHTML,/<button class="resident-mini" data-resident="lucia" data-focus-key="resident-mini:lucia">/);
 assert.match(content.innerHTML,/data-view="conversations" data-focus-key="overview:activity" aria-label="Ver toda la actividad">Ver toda<\/a>/);

 const signals=await signalsApp();const view=signals.elements.get('#view-content');
 view.innerHTML='selección';signals.run('renderView()');assert.equal(view.innerHTML,'selección');
 let focused:any=null,caret:any=null;
 const field={dataset:{focusKey:'manual-text'},disabled:false,selectionStart:3,selectionEnd:5,matches:()=>true,focus:()=>{focused=field;},setSelectionRange:(start:number,end:number)=>{caret=[start,end];}};
 const button={dataset:{focusKey:'signals-run'},disabled:true,focus:()=>{focused=button;}};
 view.contains=(node:any)=>node===field;view.querySelectorAll=(selector:string)=>selector==='[data-focus-key]'?[button,field]:[];
 signals.context.document.activeElement=field;
 await signals.viewEvent('change',{dataset:{runSource:'hacker_news'},checked:false});
 assert.equal(focused,field);assert.deepEqual(caret,[3,5]);
 // A control that is disabled while its request runs gets the focus back afterwards.
 focused=null;field.dataset.focusKey='signals-run';signals.run("signalsState.panel='manual';signalsState.manualError='x';renderView();");
 assert.equal(focused,null);assert.equal(signals.run('parkedFocusKey'),'signals-run');
 signals.context.document.activeElement=signals.context.document.body;view.contains=()=>false;button.disabled=false;
 signals.run("signalsState.manualError='';renderView();");
 assert.equal(focused,button);assert.equal(signals.run('parkedFocusKey'),null);
});

// ---- Review round of 2026-11-13 ---------------------------------------------

test('los ítems con error se reintentan desde el panel y el aviso desaparece al volver a estar pendientes',async()=>{
 const retried={...signalsReply({pendingItems:2,pendingByNiche:{turnos:2}}),retried:2,message:'2 ítems vuelven a estar pendientes de análisis.'};
 const app=await signalsApp({signals:signalsReply({errorItems:2}),respond:(path:string)=>path==='/api/signals/items/retry'?retried:undefined});
 assert.match(app.markup(),/id="signals-error-note"><span class="failed"><span class="num">2<\/span> ítems con error<\/span> <button class="text-button" data-action="signals-retry-errors"/);
 app.click({action:'signals-retry-errors'});await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(app.posts(),[{path:'/api/signals/items/retry',body:{}}]);
 assert.ok(app.toasts().some(toast=>toast.includes('2 ítems vuelven a estar pendientes de análisis.')));
 assert.doesNotMatch(app.markup(),/signals-error-note/);assert.match(app.markup(),/id="signals-pending-note"><span class="num">2<\/span> pendientes/);
});

test('«Analizar ahora» lanza una búsqueda sin fuentes ni investigación posterior, solo con lo pendiente de los nichos elegidos',async()=>{
 const waiting=()=>signalsReply({pendingItems:5,pendingByNiche:{turnos:3,autonomos:2},errorItems:1});
 const started={...waiting(),running:true,accepted:true,message:'Búsqueda de señales iniciada; puedes seguir usando el panel.'};
 const options:any={signals:waiting(),respond:(path:string)=>path==='/api/signals/run'?started:undefined};
 const app=await signalsApp(options);
 // One line, only because something waits: the figure, its action as a link, and what failed after it.
 assert.match(app.markup(),/<ul class="run-pending dots"><li id="signals-pending-note"><span class="num">5<\/span> pendientes <button class="text-button" data-action="signals-analyze" data-focus-key="signals-analyze" >Analizar ahora<\/button><\/li><li id="signals-error-note"><span class="failed"><span class="num">1<\/span> con error<\/span> /);
 // What «Buscar» would send does not travel: the sources and the research chosen for a search stay out of it.
 await app.viewEvent('change',{id:'signal-auto-research',value:'2'});
 await app.viewEvent('change',{dataset:{runNiche:'autonomos'},checked:false});
 assert.match(app.markup(),/id="signals-pending-note"><span class="num">3<\/span> pendientes/);
 assert.match(app.markup(),/data-evidence="menu:settings".*id="signals-idle-note"><span><span class="num">2<\/span> ítems pendientes<\/span> en nichos inactivos o sin marcar/s);
 app.click({action:'signals-analyze'});await app.signalRead();await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(app.posts(),[{path:'/api/signals/run',body:{sources:[],autoResearch:0,nicheIds:['turnos'],maxItemsPerNiche:40}}]);
 // It is a search like any other: the row says so once, and its links wait.
 assert.match(app.markup(),/Buscando…<\/button><button[^>]*data-signals-panel="manual"[^>]*>.*?Pegar una queja<\/button><\/div><p class="run-plan dots" id="signals-run-plan">.*<div class="run-instrument" data-running>.*<p class="run-plan running" id="signals-run-note">/s);
 assert.match(app.markup(),/data-action="signals-analyze"[^>]* disabled>/);assert.deepEqual(app.toasts(),[]);
 // Without Claude nothing is sent and the reason is said.
 const reason='Falta la clave de API.';
 const blocked=await signalsApp({signals:signalsReply({pendingItems:5,pendingByNiche:{turnos:5},claude:{available:false,reason}})});
 assert.match(blocked.markup(),/data-action="signals-analyze"[^>]* disabled>/);
 blocked.click({action:'signals-analyze'});await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(blocked.posts(),[]);assert.ok(blocked.toasts().some((toast:string)=>toast.includes(reason)));
});

test('Buscar, Analizar y Unir refrescan su progreso en el sondeo y lo quitan al terminar',async()=>{
 const ready=signalsReply({pendingItems:5,pendingByNiche:{turnos:5},mergeCandidates:6});
 const examples=[
  {action:'signals-run',path:'/api/signals/run',runningKind:'search',kind:'search',phase:'download',unit:'niches',status:'Consultando fuentes',units:'nichos'},
  {action:'signals-analyze',path:'/api/signals/run',runningKind:'search',kind:'analysis',phase:'analyze',unit:'items',status:'Analizando',units:'entradas'},
  {action:'signals-merge',path:'/api/signals/merge-related',runningKind:'merge',kind:'merge',phase:'compare',unit:'niches',status:'Comparando problemas',units:'nichos'},
 ];
 for(const {action,path,runningKind,kind,phase,unit,status,units} of examples){
  const progress=(completed:number)=>({...ready,running:true,runningKind,jobProgress:{kind,phase,unit,total:2,completed,pending:2-completed}});
  const options:any={signals:ready,respond:(route:string)=>route===path?progress(0):undefined};
  const app=await signalsApp(options);
  app.click({action});await tick();
  assert.equal(app.posts().length,1,action);
  assert.match(app.markup(),/<progress[^>]* value="0" max="2"/);
  assert.equal(app.elements.get('#view-status').textContent,`${status}. 0 de 2 ${units}. 2 pendientes.`);
  assert.deepEqual(app.toasts(),[]);

  options.respond=undefined;options.signals=progress(1);
  app.run('pollSignals()');await app.signalRead();
  assert.match(app.markup(),/<progress[^>]* value="1" max="2"/);
  assert.equal(app.elements.get('#view-status').textContent,`${status}. 1 de 2 ${units}. 1 pendiente.`);
  assert.equal(app.posts().length,1,action);

  options.signals=ready;
  app.run('pollSignals()');await app.signalRead();
  assert.doesNotMatch(app.markup(),/<progress/);
  assert.equal(app.elements.get('#view-status').textContent,'');
 }
});

test('un fallo al actualizar Señales se reintenta solo en el siguiente sondeo y con su botón',async()=>{
 const app=await signalsApp();
 const healthy=app.context.fetch;
 app.context.fetch=async()=>({ok:false,status:500,headers:{get:()=> 'application/json'},json:async()=>({error:'Servidor reiniciando.'})});
 await app.run('loadSignals()');
 assert.match(app.markup(),/No se pudo actualizar: Servidor reiniciando\. <button class="text-button" data-action="signals-reload"/);
 assert.match(app.markup(),/Problemas detectados/);
 // Still failing: the notice stays. Once the server answers, the next poll clears it without the owner doing anything.
 app.run('pollSignals()');await app.signalRead();
 assert.match(app.markup(),/No se pudo actualizar/);
 app.context.fetch=healthy;
 app.run('pollSignals()');await app.signalRead();
 assert.doesNotMatch(app.markup(),/No se pudo actualizar/);
 // Outside the view a failed refresh is not retried.
 app.context.fetch=async()=>({ok:false,status:500,headers:{get:()=> 'application/json'},json:async()=>({error:'Otra vez.'})});
 await app.run('loadSignals()');app.click({view:'overview'});
 const before=app.requests.length;app.context.fetch=healthy;app.run('pollSignals()');
 assert.equal(app.requests.length,before);
});

test('un sondeo no reconstruye la queja que se está escribiendo; un cambio real conserva texto, cursor y desplazamiento',async()=>{
 const app=await signalsApp();const view=app.elements.get('#view-content');
 app.click({signalsPanel:'manual'});
 await app.viewEvent('input',{id:'manual-text',value:'Llevo tres párrafos de una queja larga'});
 await app.viewEvent('input',{id:'manual-url',value:'https://foro.example/hilo'});
 // Nothing else changed: the field under the cursor is left alone, poll after poll.
 view.innerHTML='campo con el texto del dueño';
 app.run('renderView()');app.run('applySignals(signalsData)');
 assert.equal(view.innerHTML,'campo con el texto del dueño');
 // Something did change: the form is rebuilt with the draft, the caret and the scroll position of the field.
 let caret:any=null;
 const old={dataset:{focusKey:'manual-text'},disabled:false,selectionStart:30,selectionEnd:30,scrollTop:420,matches:()=>true};
 const fresh:any={dataset:{focusKey:'manual-text'},disabled:false,scrollTop:0,focus:()=>{},setSelectionRange:(start:number,end:number)=>{caret=[start,end];}};
 view.contains=(node:any)=>node===old;view.querySelectorAll=(selector:string)=>selector==='[data-focus-key]'?[fresh]:[];
 app.context.document.activeElement=old;
 app.run("signalsData={...signalsData,pendingItems:1,pendingByNiche:{turnos:1}};renderView();");
 assert.match(view.innerHTML,/>Llevo tres párrafos de una queja larga<\/textarea>/);assert.match(view.innerHTML,/value="https:\/\/foro\.example\/hilo"/);
 assert.match(view.innerHTML,/id="signals-pending-note"><span class="num">1<\/span> pendiente/);
 assert.deepEqual([caret,fresh.scrollTop],[[30,30],420]);
 // Changing the niche of the draft is a real change too.
 view.innerHTML='x';await app.viewEvent('change',{id:'manual-niche',value:'autonomos'});app.run('renderView()');
 assert.match(view.innerHTML,/<option value="autonomos" selected>/);
});

test('tras guardar un nicho o mantener una ficha el foco vuelve a un control de la vista, no a la página',async()=>{
 const app=await signalsApp();const view=app.elements.get('#view-content');
 let focused:any=null;
 const control=(focusKey:string)=>{const item:any={dataset:{focusKey},disabled:false,focus:()=>{focused=item;}};return item;};
 const edit=control('niche-edit:turnos'),other=control('niche-new');
 view.querySelectorAll=(selector:string)=>selector==='[data-focus-key]'?[other,edit]:[];
 app.context.document.activeElement=edit;
 app.click({nicheEdit:'turnos'});
 // Saving repaints the view under the dialog: the button that opened it is gone and the browser drops the focus on the page.
 app.context.document.activeElement=app.context.document.body;
 await app.submitForm('#niche-form',{name:'Turnos',description:'Cuadrantes',language:'es',country:'es',appStoreTerms:'turnos',hnQueries:'',webQueries:'cuadrante turnos quejas',appStoreIds:'',enabled:'on'});
 assert.equal(app.elements.get('#niche-dialog').open,false);assert.equal(focused,edit);
 // Cancelling after a repaint gives it back the same way; a control that still has the focus keeps it.
 focused=null;app.context.document.activeElement=other;app.click({action:'niche-new'});
 app.context.document.activeElement=app.context.document.body;app.click({closeDialog:'niche-dialog'});
 assert.equal(focused,other);
 focused=null;app.context.document.activeElement=other;app.click({action:'niche-new'});app.click({closeDialog:'niche-dialog'});
 assert.equal(focused,null);

 const world=createWorld(0);
 const card=signalCard({status:'observing',resolutionSuggested:true,research:{summary:'Ya existe.',recommendation:'resolved',sources:[{title:'Fuente',url:'https://ok.example/'}]}});
 world.opportunities=[card];
 const kept=createWorld(0);kept.opportunities=[{...card,resolutionSuggested:false}];
 const cards=ui('#opportunities',world,{respond:(path:string)=>path.endsWith('/keep')?{world:kept,budget:{},connection:{},system:{}}:undefined});
 const content=cards.elements.get('#view-content');
 const keep=control('notice-keep:signal-1'),dismiss=control('dismiss:signal-1');
 content.contains=(node:any)=>node===keep;content.querySelectorAll=(selector:string)=>selector==='[data-focus-key]'?[dismiss]:[];
 cards.context.document.activeElement=keep;focused=null;
 cards.click({keep:'signal-1'});cards.context.document.activeElement=cards.context.document.body;
 await new Promise(resolve=>setImmediate(resolve));
 assert.doesNotMatch(cards.markup(),/La investigación apunta a una solución existente/);
 assert.equal(focused,dismiss);
});

test('con respuesta del barrio la ficha la enseña, el botón pasa a «Volver a preguntar» y sus búsquedas van al nicho por el mismo diálogo',async()=>{
 const world=createWorld(0);
 const lab={cast:[],suggestedQueries:['del laboratorio']};
 world.opportunities=[signalCard({nicheId:'autonomos',eligibility:barrioEligibility(),neighborhood:barrioReply(),neighborhoodStatus:'ready',signalCounts:{signals:5,origins:3},lab,
  reviewHistory:[{kind:'neighborhood_replaced',realTime:Date.now(),neighborhoodSnapshot:barrioReply({fit:'none',fitReason:`Antes nadie se parecía ${HOSTILE}`,respondents:[]})}]})];
 const app=ui('#opportunities',world,{fixture:readyFixture(),signals:signalsReply()});
 const markup=app.markup();
 // The answer lives in Investigación and keeps its synthetic label.
 assert.match(markup,/id="mesa-pane-research".*<section class="stage-section reading" aria-label="El barrio responde"><h3>El barrio responde<\/h3><p><strong>Hay vecinos parecidos a quien se queja\.<\/strong> Dos vecinos trabajan a turnos\.<\/p>.*<div class="opportunity-history"/s);
 assert.match(markup,/<strong>Desde que preguntaste al barrio:<\/strong> 3 señales reales nuevas \(1 origen nuevo\)<\/p>/);
 assert.match(markup,/<summary data-focus-key="neighborhood:signal-1:summary">Ver la respuesta<svg[^>]*><path d="m9 5 7 7-7 7"\/><\/svg><\/summary><ul><li><strong>Lucía Ferrer<\/strong> · 34 años · Enfermera<span class="stage-angle">Parecido: Trabaja a turnos\.<\/span>Lo apunto en una hoja &lt;img src=x onerror=alert\(1\)&gt;<span class="stage-angle">Lo diría así: «cómo cambio un turno»<\/span><\/li><\/ul><\/details>/);
 assert.match(markup,/Respuestas sintéticas del barrio; no cuentan como origen ni validan demanda · <span class="num">0,03<\/span> USD/);
 assert.doesNotMatch(markup,/<img/);
 // The quotes of the card and their count are the real ones, whatever the neighbourhood said.
 assert.match(markup,/<p class="source-note">2 citas reales · 1 origen independiente<\/p>/);
 assert.match(markup,/data-neighborhood="signal-1"[^>]*><svg aria-hidden="true"><\/svg>Volver a preguntar al barrio<\/button>/);assert.doesNotMatch(markup,/>Preguntar al barrio</);
 // The previous answer stays in the history, readable.
 assert.match(markup,/Respuesta anterior del barrio/);
 // An entry of the history with no address of its own offers no link to one.
 assert.doesNotMatch(markup,/Fuente aportada/);assert.match(markup,/<summary>Ver respuesta conservada<svg aria-hidden="true"><\/svg><\/summary><p><strong>Ningún vecino se parece a quien se queja\.<\/strong> Antes nadie se parecía &lt;img src=x onerror=alert\(1\)&gt;<\/p><\/details>/);
 // Every control keeps a focus key of its own, also with the searches of the lab on the same card.
 const keys=[...markup.matchAll(/data-focus-key="([^"]+)"/g)].map(match=>match[1]);
 assert.deepEqual(keys.filter((key,index)=>keys.indexOf(key)!==index),[]);
 assert.ok(keys.includes('add-query:signal-1:0')&&keys.includes('add-query:signal-1:barrio:0')&&keys.includes('add-query:signal-1:barrio:1'));

 // «Añadir al nicho» of the neighbourhood opens the dialog of the lab with its own query, by index.
 app.click({addQuery:'signal-1',queryIndex:'1',querySource:'neighborhood'});await app.signalRead();await new Promise(resolve=>setImmediate(resolve));
 assert.equal(app.elements.get('#query-dialog').open,true);assert.equal(app.elements.get('#query-text').value,'cambiar turno sin llamar al jefe');
 assert.match(app.elements.get('#query-niche').innerHTML,/<option value="autonomos" selected>Autónomos<\/option>/);
 // The same choice of where the query goes as for the lab.
 assert.match(app.elements.get('#query-field').innerHTML,/^<option value="webQueries">Consultas web<\/option><option value="hnQueries">/);
 await app.submitForm('#query-form',{query:'cambiar turno sin llamar al jefe',nicheId:'turnos',field:'hnQueries'});
 assert.deepEqual(app.posts(),[{path:'/api/signals/niches',body:{id:'turnos',hnQueries:['cambiar turno sin llamar al jefe']}}]);
 assert.equal(app.elements.get('#query-dialog').open,false);assert.ok(app.toasts().some(toast=>toast.includes('Consulta añadida a «Turnos».')));
 // One the niche already has is refused by the dialog, as with the lab.
 app.click({addQuery:'signal-1',queryIndex:'0',querySource:'neighborhood'});await new Promise(resolve=>setImmediate(resolve));
 assert.equal(app.elements.get('#query-text').value,'cuadrante turnos quejas');
 await app.submitForm('#query-form',{query:'cuadrante turnos quejas',nicheId:'turnos',field:'webQueries'});
 assert.equal(app.elements.get('#query-error').textContent,'Esa consulta ya está en el nicho.');assert.equal(app.posts().length,1);
 app.click({closeDialog:'query-dialog'});
 // Without a source the button is the lab's, as before; an index out of range opens nothing.
 app.click({addQuery:'signal-1',queryIndex:'0'});await new Promise(resolve=>setImmediate(resolve));
 assert.equal(app.elements.get('#query-text').value,'del laboratorio');
 app.click({closeDialog:'query-dialog'});
 app.click({addQuery:'signal-1',queryIndex:'7',querySource:'neighborhood'});await new Promise(resolve=>setImmediate(resolve));
 assert.equal(app.elements.get('#query-dialog').open,false);

 // Nothing new from the street is said as it is.
 app.run("snapshot.world.opportunities[0].signalCounts={signals:2,origins:2};renderView();");
 assert.match(app.markup(),/<p class="stage-angle">Aún sin señales reales nuevas desde que preguntaste<\/p>/);
});

test('«Intervenir» sigue igual desde el barrio: abre el formulario vacío, conserva lo escrito y no parte de ninguna ficha',()=>{
 const world=createWorld(0);world.opportunities=[signalCard({eligibility:barrioEligibility()})];
 const app=ui('#overview',world);
 const kinds=['event','tool','question'].map(value=>({value,checked:value==='event'}));
 let recipients:any[]=[];
 app.elements.get('#intervention-form').querySelectorAll=(selector:string)=>selector==='input[name="kind"]'?kinds
  :selector==='input[name="agentIds"]:checked'?recipients.filter(item=>item.checked):selector==='input[name="agentIds"]'?recipients:[];
 const name=app.context.document.querySelector('#intervention-name'),description=app.context.document.querySelector('#intervention-description');
 app.click({action:'intervene'});
 assert.deepEqual([app.elements.get('#intervention-dialog').open,kinds.filter(item=>item.checked).map(item=>item.value),name.value,description.value],[true,['event'],'','']);
 assert.doesNotMatch(app.elements.get('#recipient-options').innerHTML,/ checked/);
 // A draft closed halfway is still there when the dialog opens again, with its recipients.
 const first=world.agents[0].id;
 recipients=[{value:first,checked:true},{value:world.agents[1].id,checked:false}];
 name.value='Corte de agua';description.value='Mañana no hay agua de 9 a 12.';
 app.click({closeDialog:'intervention-dialog'});
 app.click({action:'intervene'});
 assert.deepEqual([name.value,description.value],['Corte de agua','Mañana no hay agua de 9 a 12.']);
 assert.match(app.elements.get('#recipient-options').innerHTML,new RegExp(`value="${first}" checked`));
 assert.equal(app.requests.length,0);
});

test('Consumo lista las reservas sin confirmar y permite liberarlas con un motivo',async()=>{
 const pending=[{id:'r-1',category:'research',model:'claude-sonnet-5-5',purpose:`Investigar: ficha ${HOSTILE}`,maxUsd:2.35,cause:'connection_error',createdAt:'2026-11-13T10:00:00.000Z'}];
 const released=createWorld(0);
 const app=ui('#budget',createWorld(0),{fixture:{budget:{uncertainReservations:pending}},respond:(path:string)=>path.endsWith('/release')?{world:released,budget:{uncertainReservations:[]},connection:{},system:{}}:undefined});
 assert.match(app.markup(),/<h2 id="uncertain-title" tabindex="-1" data-focus-key="uncertain-title">Reservas sin confirmar<\/h2>/);
 assert.match(app.markup(),/Investigar: ficha &lt;img src=x onerror=alert\(1\)&gt;/);assert.doesNotMatch(app.markup(),/<img/);
 assert.match(app.markup(),/Investigación · <span class="num">2,3500<\/span> USD retenidos · fallo de red o tiempo agotado/);
 assert.match(app.markup(),/<button class="button small" data-release-reservation="r-1" data-focus-key="release:r-1">Conciliar<\/button>/);
 // A reservation under a cent keeps its decimals instead of reading as nothing retained.
 app.run("snapshot.budget.uncertainReservations.push({id:'r-2',category:'life',purpose:'Decisión cotidiana',maxUsd:0.000948,cause:'inventada',createdAt:'2026-11-13T10:00:00.000Z'});renderView();");
 assert.match(app.markup(),/Vida diaria · <span class="num">0,0009<\/span> USD retenidos · cargo sin confirmar/);
 app.run("snapshot.budget.uncertainReservations.pop();renderView();");
 app.click({releaseReservation:'inventada'});assert.equal(app.elements.get('#reservation-dialog').open,false);
 app.click({releaseReservation:'r-1'});
 assert.equal(app.elements.get('#reservation-dialog').open,true);assert.match(app.elements.get('#reservation-summary').innerHTML,/<span class="num">2,3500<\/span> USD retenidos/);
 await app.submitForm('#reservation-form',{reason:' a '});
 assert.deepEqual(app.posts(),[]);assert.match(app.elements.get('#reservation-error').textContent,/entre 3 y 500 caracteres/);
 await app.submitForm('#reservation-form',{reason:' No hay cargo en la consola. '});
 assert.deepEqual(app.posts(),[]);assert.match(app.elements.get('#reservation-error').textContent,/cargo mayor que cero/);
 await app.submitForm('#reservation-form',{decision:'release',reason:' No hay cargo en la consola. '});
 assert.deepEqual(app.posts(),[{path:'/api/budget/reservations/r-1/release',body:{reason:'No hay cargo en la consola.'}}]);
 assert.equal(app.elements.get('#reservation-dialog').open,false);
 assert.ok(app.toasts().some(toast=>toast.includes('Reserva liberada.')));
 assert.doesNotMatch(app.markup(),/Reservas sin confirmar/);
 // A server refusal stays in the dialog.
 const refused=ui('#budget',createWorld(0),{fixture:{budget:{uncertainReservations:pending}},error:'No hay ninguna reserva sin confirmar con ese identificador.'});
 refused.click({releaseReservation:'r-1'});await refused.submitForm('#reservation-form',{decision:'release',reason:'Motivo válido'});
 assert.equal(refused.elements.get('#reservation-dialog').open,true);assert.match(refused.elements.get('#reservation-error').textContent,/ninguna reserva sin confirmar/);
 const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
 assert.match(html,/<dialog id="reservation-dialog" aria-labelledby="reservation-title"/);
 assert.match(html,/<label class="form-label" for="reservation-reason">Motivo<\/label><textarea id="reservation-reason" name="reason" required minlength="3" maxlength="500"/);
});

test('Consumo concilia el cargo exacto con el identificador de Anthropic visible',async()=>{
 const pending=[{id:'p',category:'research',purpose:'Investigar',maxUsd:2.1,requestId:'req_Example'}];
 const world=createWorld(0);
 const app=ui('#budget',world,{fixture:{budget:{uncertainReservations:pending}},respond:(path:string)=>path.endsWith('/reconcile')?{world,budget:{uncertainReservations:[]}}:undefined});
 app.click({releaseReservation:'p'});
 assert.equal(app.elements.get('#reservation-request-id').textContent,'Solicitud de Anthropic req_Example');
 await app.submitForm('#reservation-form',{reason:'Cargo comprobado',actualUsd:'-1'});
 assert.deepEqual(app.posts(),[]);
 await app.submitForm('#reservation-form',{reason:'Cargo comprobado',actualUsd:'0,037421'});
 assert.deepEqual(app.posts(),[{path:'/api/budget/reservations/p/reconcile',body:{reason:'Cargo comprobado',actualUsd:0.037421}}]);
 assert.doesNotMatch(app.markup(),/Reservas sin confirmar/);
});

test('una ficha elegible registra la decisión humana de entrevistar sin iniciar ideas ni búsquedas',async()=>{
 const world=createWorld(0),supported=signalCard({id:'interviews',status:'researched',
  signalEvidence:['a','b','c'].map(id=>evidenceQuote({id,originKey:id})),
  research:{recommendation:'explore',assessment:'supported',sources:[{url:'https://example.test/'}]},
  eligibility:{...signalCard().eligibility,canIdea:true,canReviewInterviews:true}});
 world.opportunities=[supported];
 const fixture=readyFixture();
 const confirmed={...world,opportunities:[{...supported,interviewReview:{ready:true,note:'Distinguir si el apaño falla cada semana.'}}]};
 const app=ui('#opportunities',world,{fixture,respond:(path:string)=>path.endsWith('/interview-review')?{...fixture,world:confirmed}:undefined});
 assert.match(app.markup(),/<button class="button primary" data-interview-decision="interviews"/);
 app.click({opportunityTab:'idea'});
 assert.match(app.markup(),/id="mesa-pane-idea"[^>]+tabindex="0">.*<button class="button  " data-idea="interviews"/s);
 app.click({interviewDecision:'interviews'});
 assert.equal(app.elements.get('#interview-dialog').open,true);
 await app.submitForm('#interview-form',{},{value:'yes'});
 assert.deepEqual(app.posts(),[]);assert.match(app.elements.get('#interview-error').textContent,/qué quieres comprobar/);
 app.elements.get('#interview-note').value=' Distinguir si el apaño falla cada semana. ';
 await app.submitForm('#interview-form',{},{value:'yes'});
 assert.deepEqual(app.posts(),[]);assert.match(app.elements.get('#interview-error').textContent,/3 orígenes/);
 const taskEvidenceIds=['a','b','c'];
 await app.submitForm('#interview-form',{taskEvidenceIds},{value:'yes'});
 assert.deepEqual(app.posts(),[{path:'/api/opportunities/interviews/interview-review',body:{ready:true,taskEvidenceIds,note:'Distinguir si el apaño falla cada semana.'}}]);
 assert.match(app.markup(),/Merece entrevistas<\/strong> · Distinguir si el apaño falla cada semana\./);
});

// The stylesheet is a set of tokens in :root and rules that only use them: contrast is computed from the tokens, never by eye.
function stylesheet() {
 const css=readFileSync(new URL('../public/styles.css',import.meta.url),'utf8').replace(/\/\*.*?\*\//gs,'');
 const root=css.match(/:root\s*\{([^}]*)\}/)![1];
 const tokens=new Map([...root.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)].map(match=>[match[1],match[2].trim()] as [string,string]));
 const resolve=(value:string):string=>{
  let current=value.trim();
  for(let depth=0;depth<8&&current.includes('var(');depth++)current=current.replace(/var\((--[a-z0-9-]+)\)/g,(_,name)=>{assert.ok(tokens.has(name),`token ${name}`);return tokens.get(name)!;});
  return current;
 };
 const token=(name:string)=>{assert.ok(tokens.has(name),`token ${name}`);return resolve(tokens.get(name)!);};
 // The first rule whose selector list names the selector exactly; base rules come before the responsive ones.
 const rule=(selector:string)=>{
  for(const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g))if(match[1].split(',').map(part=>part.trim()).includes(selector))return match[2];
  return assert.fail(`regla ${selector}`);
 };
 const value=(selector:string,property:string)=>{
  const found=rule(selector).match(new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+)`));
  assert.ok(found,`${selector} { ${property} }`);return resolve(found[1]);
 };
 const px=(size:string)=>{assert.match(size,/^[\d.]+(rem|px)$/,size);return parseFloat(size)*(size.endsWith('rem')?16:1);};
 const luminance=(color:string)=>{assert.match(color,/^#[0-9a-f]{6}$/,color);const [r,g,b]=[1,3,5].map(index=>parseInt(color.slice(index,index+2),16)/255).map(part=>part<=0.03928?part/12.92:((part+0.055)/1.055)**2.4);return 0.2126*r+0.7152*g+0.0722*b;};
 const contrast=(first:string,second:string)=>{const [light,dark]=[luminance(first),luminance(second)].sort((a,b)=>b-a);return (light+0.05)/(dark+0.05);};
 return {css,root,tokens,token,rule,value,px,contrast};
}

test('los avisos de error se leen: contraste de al menos 4,5:1 y 12 px',()=>{
 const {value,px,contrast,rule}=stylesheet();
 const ratio=contrast(value('.form-error','background'),value('.form-error','color'));
 assert.ok(ratio>=4.5,`contraste ${ratio.toFixed(2)}`);
 assert.ok(px(value('.form-error','font-size'))>=12);
 // The retry link inside a notice takes the colour of the notice, not the blue of other text buttons.
 assert.match(rule('.form-error .text-button'),/color:\s*inherit/);
});

test('el tipo usa tres pesos, ningún texto baja de 11 px y todo <small> tiene su tamaño de la escala',()=>{
 const {css,rule}=stylesheet();
 const scene=readFileSync(new URL('../public/neighborhood3d.css',import.meta.url),'utf8').replace(/\/\*.*?\*\//gs,'');
 // 400 to read, 500 for what is pressed or labelled, 600 for headings, the wordmark and <strong>. No 650, no 700.
 for(const sheet of [css,scene]){
  const weights=[...sheet.matchAll(/font-weight:\s*(\d+)|font:\s*(\d{3})\s/g)].map(match=>match[1]??match[2]);
  assert.ok(weights.length>0);
  assert.deepEqual([...new Set(weights)].filter(weight=>!['400','500','600'].includes(weight)),[]);
 }
 assert.match(css,/\nh1, h2, h3, h4 \{ font-weight: 600;/);
 assert.match(rule('strong'),/font-weight:\s*600/);
 // A <small> without a rule of its own never falls to the browser's «smaller».
 assert.match(rule('small'),/font-size:\s*var\(--t-2\)/);
 // The labels of the neighbourhood are set in rem from the scale, never in px below it, at any width.
 assert.doesNotMatch(scene,/font-size:\s*\d+px/);
 assert.match(rule('.rail-settings'),/font-size:\s*var\(--t-4\)/);
 // On the 2D map, initials and place names are 10 units of a 680-unit map: a map under 748 px would set them below
 // 11 px, so there they go, and the colour and aria-label of each dot still say who is who.
 assert.match(rule('.map-wrap'),/container-type: inline-size/);
 assert.match(css,/@container \(width < 748px\) \{ \.map-person text, \.map-place-labels \{ display: none; \} \}/);
 assert.match(rule('.deposit-table tfoot th'),/font-weight: 600/);
 // Block titles are 16 px: size, not weight, makes them titles.
 assert.match(rule('.panel-header h2'),/font-size:\s*var\(--t-5\)/);
});

test('la marca es la criba del juego sin baldosa, <main> no dibuja anillo y el barrio se mueve solo con transform y opacidad',()=>{
 const {rule,token}=stylesheet();
 const read=(name:string)=>readFileSync(new URL(`../public/${name}`,import.meta.url),'utf8');
 // The mark is the sieve of icons.js drawn inline beside the wordmark.
 assert.match(read('index.html'),/<a class="brand" [^>]*><span class="brand-mark" data-icon="brand"><\/span><span>Assay<\/span><\/a>/);
 assert.doesNotMatch(read('index.html'),/<img\b/);
 assert.match(rule('.brand-mark .icon'),/width: 20px; height: 20px; stroke-width: 2;/);
 assert.match(rule('.brand'),/font-size: var\(--t-lectura-titulo\); font-weight: 600; letter-spacing: 0;/);
 // The tab icon uses the same sieve on Mesa's dark accent.
 assert.equal(token('--azurita-800'),'#4e2241');
 for(const [name,size,radius] of [['favicon.svg','32','4'],['icon.svg','1024','128']]){
  const svg=read(name);
  assert.match(svg,new RegExp(`<rect width="${size}" height="${size}" rx="${radius}" fill="#4e2241"/>`),name);
  assert.match(svg,/<path fill="none" stroke="#ffffff" [^>]*stroke-linecap="round" d="M[^"]+H[^"]+M[^"]+H[^"]+M[^"]+H[^"]+"\/>/,name);
  assert.doesNotMatch(svg,/Gradient|chispa|lupa|bocadillo|#a8760f/i,name);
 }
 // <main> takes the focus from code on every change of view and draws no ring; every control keeps its own.
 assert.match(rule('main:focus'),/outline: 0/);
 assert.match(rule(':focus-visible'),/outline: 2px solid var\(--foco\)/);
 // The labels follow their figure and the camera by transform alone: nothing writes left or top in a frame.
 const scene=read('neighborhood3d.js');
 assert.doesNotMatch(scene,/style\.(left|top)\s*=/);
 assert.match(scene,/style\.transform=placedAt\(spot,PERSON_ANCHOR\)/);assert.match(scene,/style\.transform=placedAt\(spot,PLACE_ANCHOR\)/);
 // Night on the 2D map is a layer whose opacity rises, not a filter on the terrain, and every transition uses the one curve.
 const map=read('neighborhood3d.css').replace(/\/\*.*?\*\//gs,'');
 assert.doesNotMatch(map,/transition:[^;}]*filter/);
 assert.doesNotMatch(map,/\.map-terrain \{[^}]*filter/);
 const transitions=[...map.matchAll(/transition:([^;}]+)/g)].flatMap(match=>match[1].split(',').map(value=>value.trim())).filter(value=>value!=='none');
 assert.ok(transitions.length>=2,'se esperaba leer las transiciones del mapa');
 for(const value of transitions)assert.match(value,/^[a-z-]+ \d+ms var\(--salida\)$/,value);
 assert.match(map,/\.neighborhood-fallback \.map-night \{[^}]*fill:var\(--map-night\);[^}]*opacity:calc\(/);
 assert.match(read('app.js'),/<rect class="map-night" width="680" height="410"\/><\/g><g aria-hidden="true"><circle class="map-lamp"/);
 // Dawn and dusk warm the terrain and rain dulls it, each with a layer of its own under the night: what sepia and
 // saturate used to do, without a filter.
 assert.match(map,/\.neighborhood-fallback \.map-dusk \{[^}]*fill:var\(--ocre-500\);[^}]*opacity:calc\(\.21 \* var\(--neighborhood-twilight,0\)\)/);
 assert.match(map,/\.neighborhood-fallback \.map-rain \{[^}]*fill:var\(--n-200\);[^}]*opacity:calc\(\.12 \* var\(--neighborhood-rain,0\)\)/);
 assert.match(read('app.js'),/<rect class="map-rain" width="680" height="410"\/><rect class="map-dusk" width="680" height="410"\/><rect class="map-night"/);
});

test('la paleta vive en los tokens: texto a 4,5:1 sobre el fondo, el carril y los pigmentos, y ninguna sombra de caja',()=>{
 const {css,root,token,contrast}=stylesheet();
 // Changing the palette is changing tokens: no rule carries a colour written by hand.
 const rules=css.replace(root,'');
 assert.doesNotMatch(rules,/#[0-9a-fA-F]{3,8}\b/);assert.doesNotMatch(rules,/\b(rgb|rgba|hsl|hsla|oklch)\(/);
 // One elevation, the line.
 assert.doesNotMatch(css,/box-shadow|drop-shadow|text-shadow/);
 // A fixed ramp of neutrals, lightest to darkest, and the named pigments.
 const ramp=['--blanco','--caolin','--n-50','--n-100','--n-200','--n-300','--n-400','--n-500','--n-600','--n-700','--n-800','--grafito'].map(token);
 for(let index=1;index<ramp.length;index++)assert.ok(contrast(ramp[0],ramp[index])>contrast(ramp[0],ramp[index-1]),`paso ${index}`);
 const text:[string,string][]=[
  ['--tinta','--fondo'],['--tinta-2','--fondo'],['--tinta-3','--fondo'],['--tinta','--sobre'],['--tinta-2','--sobre'],['--tinta','--campo'],['--tinta-3','--campo'],['--enlace','--fondo'],['--enlace','--sobre'],
 // Mesa's masthead and navigation states.
  ['--rail-text','--rail-ink'],['--rail-muted','--rail-ink'],['--rail-text','--rail-hover'],['--rail-active-text','--rail-active'],
  ['--carril-tinta','--carril'],['--carril-tinta-2','--carril'],['--carril-tinta','--carril-fondo-2'],['--carril-tinta-2','--carril-fondo-2'],['--azurita-800','--fondo'],
  // Actions and what sits on a pigment.
  ['--accion-tinta','--accion'],['--accion-tinta','--accion-fuerte'],['--accion-tinta','--azurita-800'],['--caolin','--grafito'],['--blanco','--cinabrio-700'],
  ['--cinabrio-700','--cinabrio-100'],['--tinta','--cinabrio-100'],['--tinta','--ocre-100'],['--ocre-700','--ocre-100'],['--tinta','--azurita-100'],['--azurita-700','--azurita-100'],['--tinta','--hierro-100'],['--hierro-700','--hierro-100'],
  ['--tinta-2','--n-100'],
  // Each pigment has a step that works as text on the ground and on a hovered row.
  ...['--azurita-700','--ocre-700','--cinabrio-700','--hierro-700'].flatMap(name=>[[name,'--fondo'],[name,'--sobre']] as [string,string][]),
 ];
 for(const [ink,ground] of text){const ratio=contrast(token(ink),token(ground));assert.ok(ratio>=4.5,`${ink} sobre ${ground}: ${ratio.toFixed(2)}`);}
 // What is not text but must be seen: field borders, the focus ring and the fill of every bar.
 const graphic:[string,string][]=[['--borde','--fondo'],['--borde','--campo'],['--foco','--fondo'],['--foco','--sobre'],['--carril-tinta','--carril'],
  ['--azurita-600','--fondo'],['--ocre-500','--fondo'],['--cinabrio-600','--fondo'],['--hierro-500','--fondo'],['--azurita-600','--sobre'],['--ocre-500','--sobre'],['--hierro-500','--sobre']];
 for(const [mark,ground] of graphic){const ratio=contrast(token(mark),token(ground));assert.ok(ratio>=3,`${mark} sobre ${ground}: ${ratio.toFixed(2)}`);}
 // Inter is served from Assay, and its system fallbacks work without that file.
 assert.match(token('--sans'),/^"Inter", system-ui/);
 assert.match(token('--lectura'),/^Georgia/);
 assert.match(token('--mono'),/^ui-monospace/);
 const localFont=css.match(/@font-face\s*\{[^}]+\}/)?.[0];
 assert.ok(localFont);
 assert.match(localFont,/src: url\("\/vendor\/inter\/Inter-Variable\.woff2"\)/);
 assert.doesNotMatch(css.replace(localFont,''),/@import|@font-face|url\(/);
});

// ---- Nature filter (2026-11-14) ---------------------------------------------

const OTHER_CLUSTER_ID='22222222-2222-4222-8222-222222222222';
const tick=async()=>{await new Promise(resolve=>setImmediate(resolve));await new Promise(resolve=>setImmediate(resolve));};
function natureReply(clusters:Record<string,unknown>[],overrides:Record<string,unknown>={}):any {
 const base=signalsReply().clusters[0];
 return signalsReply({clusters:clusters.map(cluster=>({...base,...cluster})),...overrides});
}
const needCluster=(overrides:Record<string,unknown>={})=>({id:CLUSTER_ID,title:'Coordinar turnos entre varios',nature:'unmet_need',captive:false,natureSource:'model',natureReason:'Nadie nombra una app concreta.',researchPriority:'high',...overrides});
const defectCluster=(overrides:Record<string,unknown>={})=>({id:OTHER_CLUSTER_ID,title:'La app no abre',nature:'app_defect',captive:false,natureSource:'model',natureReason:`Describe un error al abrir ${HOSTILE}`,researchPriority:'low',...overrides});
const clusterTitles=(markup:string)=>[...markup.matchAll(/<li class="assay-row"[^>]*>.*?<span class="row-title">(.*?)<\/span>/gs)].map(match=>match[1]);

test('el selector de etapa cambia la lista de problemas y se conserva al repintar y en los sondeos',async()=>{
 const options:any={signals:natureReply([needCluster(),defectCluster()])};
 const app=await signalsApp(options);
 assert.deepEqual(clusterTitles(app.markup()),['Coordinar turnos entre varios']);
 assert.match(app.markup(),/aria-label="Etapa del problema, Para revisar, 1"/);
 assert.match(app.markup(),/<span>Falta evidencia<\/span><span class="num">0<\/span><\/button>/);
 assert.match(app.markup(),/<span>Decididos<\/span><span class="num">0<\/span><\/button>/);
 assert.match(app.markup(),/<span>Prioridad baja<\/span><span class="num">1<\/span><\/button>/);
 assert.match(app.markup(),/<span>Todos<\/span><span class="num">2<\/span><\/button>/);
 assert.match(app.markup(),/<span class="nature-tag unmet_need">.*Necesidad sin cubrir<\/span>/s);
 assert.match(app.markup(),/Nadie nombra una app concreta\./);

 app.click({clusterFilter:'defects'});
 assert.deepEqual(clusterTitles(app.markup()),['La app no abre']);
 assert.match(app.markup(),/data-cluster-filter="defects"[^>]*aria-current="true"/);
 assert.match(app.markup(),/Describe un error al abrir &lt;img src=x onerror=alert\(1\)&gt;/);assert.doesNotMatch(app.markup(),/<img/);
 assert.match(app.markup(),/Es un fallo de app o de precio: no pasa solo a Oportunidades/);
 // A poll with new data, a repaint and leaving the view all keep the choice.
 options.signals=natureReply([needCluster(),defectCluster({title:'La app sigue sin abrir'})]);
 await app.run('loadSignals()');app.run('renderView()');
 assert.deepEqual(clusterTitles(app.markup()),['La app sigue sin abrir']);
 app.click({view:'overview'});app.click({view:'signals'});await app.run('loadSignals()');
 assert.deepEqual(clusterTitles(app.markup()),['La app sigue sin abrir']);
 assert.equal(app.run('signalsState.clusterFilter'),'defects');
 // A value nobody defined changes nothing.
 app.click({clusterFilter:'x'});
 app.click({clusterFilter:HOSTILE});
 assert.equal(app.run('signalsState.clusterFilter'),'defects');
 app.click({clusterFilter:'all'});
 assert.deepEqual(clusterTitles(app.markup()),['Coordinar turnos entre varios','La app sigue sin abrir']);
 assert.equal(app.posts().length,0);
});

test('si el filtro por defecto deja la lista vacía lo dice y ofrece ver los problemas del otro',async()=>{
 const app=await signalsApp({signals:natureReply([defectCluster()])});
 assert.deepEqual(clusterTitles(app.markup()),[]);
 assert.match(app.markup(),/Nada en juego: ningún problema tiene una oportunidad activa ni reúne 3 orígenes\. Hay 1 en «Prioridad baja»\. <button class="text-button" data-cluster-filter="defects" data-focus-key="cluster-filter-other">Verlo<\/button>/);
 // The link leaves with the repaint, so focus moves to the stage selector.
 let focused:any=null;
 const stage={dataset:{focusKey:'cluster-filter'},disabled:false,focus:()=>{focused=stage;}};
 app.elements.get('#view-content').querySelectorAll=(selector:string)=>selector==='[data-focus-key]'?[stage]:[];
 app.click({clusterFilter:'defects'});
 assert.deepEqual(clusterTitles(app.markup()),['La app no abre']);assert.equal(focused,stage);
 assert.doesNotMatch(app.markup(),/filter-empty/);
});

test('corregir la clasificación guarda con la ruta /nature, muestra «Corregido por ti» y refresca la ficha',async()=>{
 const world=createWorld(0);world.opportunities=[signalCard({signalNature:'app_defect',captive:false,researchPriority:'low'})];
 const stored=natureReply([defectCluster({id:CLUSTER_ID,opportunityId:'signal-1'})]);
 const corrected=natureReply([defectCluster({id:CLUSTER_ID,opportunityId:'signal-1',nature:'unmet_need',captive:true,natureSource:'owner',natureReason:'',researchPriority:'high'})]);
 const options:any={signals:stored,respond:(path:string)=>path.endsWith('/nature')?{...corrected,cluster:corrected.clusters[0]}:undefined};
 const app=await signalsApp(options,world);
 app.click({clusterFilter:'defects'});
 assert.match(app.markup(),new RegExp(`<select id="nature-select-${CLUSTER_ID}" data-nature-select="${CLUSTER_ID}"`));
 assert.match(app.markup(),/<option value="app_defect" selected>/);assert.doesNotMatch(app.markup(),/Corregido por ti/);

 // The choice lives in state: a repaint or a poll never puts the stored value back under the owner's hand.
 await app.viewEvent('change',{dataset:{natureSelect:CLUSTER_ID},value:'unmet_need'});
 await app.viewEvent('change',{dataset:{natureCaptive:CLUSTER_ID},checked:true});
 await app.run('loadSignals()');app.run('renderView()');
 assert.match(app.markup(),/<option value="unmet_need" selected>/);assert.doesNotMatch(app.markup(),/<option value="app_defect" selected>/);
 assert.match(app.markup(),/data-nature-captive="[^"]*"[^>]* checked/);
 assert.match(app.markup(),/<span class="nature-tag app_defect">/);assert.match(app.markup(),/<p class="panel-note">Cambio sin guardar<\/p>/);
 assert.equal(app.posts().length,0);

 const before=app.requests.length;
 app.click({natureSave:CLUSTER_ID});
 assert.match(app.markup(),/data-nature-save="[^"]*"[^>]* disabled>.*Guardando…/s);
 await tick();await tick();
 assert.deepEqual(app.posts(),[{path:`/api/signals/clusters/${CLUSTER_ID}/nature`,body:{nature:'unmet_need',captive:true,solver:null}}]);
 // The card of the problem already carries the correction on the server: the snapshot is asked again.
 assert.deepEqual(app.requests.slice(before).map(request=>[request.method,request.path]),[['POST',`/api/signals/clusters/${CLUSTER_ID}/nature`],['GET','/api/state']]);
 assert.equal(app.run('signalsState.natureDrafts.size'),0);
 // It left «Prioridad baja»: the toast says where it went and the list in view no longer shows it.
 assert.ok(app.toasts().some(item=>/Clasificación guardada\. El problema pasa a «Prioridad alta y media»\./.test(item)));
 assert.deepEqual(clusterTitles(app.markup()),[]);
 // With its three origins and no ficha yet, it is in play.
 app.click({clusterFilter:'play'});
 assert.match(app.markup(),/<span class="nature-tag unmet_need">.*Necesidad sin cubrir<\/span><span class="nature-tag captive">.*Sin alternativa posible<\/span><span class="nature-owner">.*Corregido por ti<\/span>/s);
 assert.match(app.markup(),/>Guardar clasificación<\/button>/);assert.doesNotMatch(app.markup(),/Cambio sin guardar/);
});

test('una corrección rechazada conserva lo elegido, y sin naturaleza o con una búsqueda en curso no se envía nada',async()=>{
 const options:any={signals:natureReply([needCluster({nature:null,natureSource:null,natureReason:'',researchPriority:'medium'})])};
 const app=await signalsApp(options);
 assert.match(app.markup(),/<span class="nature-tag unclassified">.*Sin clasificar<\/span>/s);
 assert.match(app.markup(),/data-nature-save="[^"]*"[^>]* disabled>/);
 app.click({natureSave:CLUSTER_ID});await tick();
 assert.equal(app.posts().length,0);assert.ok(app.toasts().some(item=>/Elige la naturaleza del problema\./.test(item)));
 app.click({natureSave:'no-existe'});await tick();assert.equal(app.posts().length,0);

 await app.viewEvent('change',{dataset:{natureSelect:CLUSTER_ID},value:'pricing'});
 assert.match(app.markup(),/<option value="pricing" selected>/);assert.doesNotMatch(app.markup(),/data-nature-save="[^"]*"[^>]* disabled>/);
 options.error='La naturaleza del problema no es válida. <b>';
 app.click({natureSave:CLUSTER_ID});await tick();
 assert.deepEqual(app.posts(),[{path:`/api/signals/clusters/${CLUSTER_ID}/nature`,body:{nature:'pricing',captive:false,solver:null}}]);
 assert.ok(app.toasts().some(item=>/La naturaleza del problema no es válida\. &lt;b&gt;/.test(item)));
 assert.match(app.markup(),/<option value="pricing" selected>/);assert.match(app.markup(),/Sin clasificar/);
 assert.doesNotMatch(app.markup(),/Guardando…/);
 assert.equal(app.requests.filter(request=>request.path==='/api/state').length,0);

 // The server rejects corrections during a run; the panel does not even ask.
 options.error=null;options.signals={...options.signals,running:true};
 await app.run('loadSignals()');
 assert.match(app.markup(),/<p class="panel-note">Espera a que termine la búsqueda para corregir la clasificación<\/p>/);
 app.click({natureSave:CLUSTER_ID});await tick();
 assert.equal(app.posts().length,1);
});

test('Oportunidades oculta las fichas de prioridad baja hasta que se piden y ordena por prioridad y citas',async()=>{
 const world=createWorld(0);
 const quotes=(total:number)=>Array.from({length:total},(_,index)=>evidenceQuote({id:`q${index}`,originKey:`o${index}`}));
 world.opportunities=[
  signalCard({id:'baja',title:'La app cobra de más',signalNature:'pricing',captive:false,researchPriority:'low',signalEvidence:quotes(6)}),
  signalCard({id:'media',signalNature:'app_defect',captive:true,researchPriority:'medium',signalEvidence:quotes(1)}),
  {id:'synthetic',title:'Lectura',problem:'Petición de un libro',status:'observing',agentIds:['lucia'],evidenceIds:[],eligibility:{canDismiss:true}} as any,
  signalCard({id:'antigua',signalEvidence:quotes(3)}),
  signalCard({id:'alta',signalNature:'unmet_need',captive:false,researchPriority:'high',signalEvidence:quotes(2)}),
  signalCard({id:'baja-descartada',status:'dismissed',signalNature:'app_defect',captive:false,researchPriority:'low',eligibility:{canReopen:true}}),
 ];
 const app=ui('#opportunities',world);
 const ids=()=>[...app.markup().matchAll(/data-opportunity-choice="([^"]+)"/g)].map(match=>match[1]);
 const cardOf=(id:string)=>{app.click({opportunityChoice:id});return app.markup().split('<article class="mesa-case"')[1]||'';};
 assert.deepEqual(ids(),['alta','antigua','media','synthetic']);
 // One disclosure groups the filters, with the current selection on the summary and one count for the visible list.
 assert.match(app.markup(),/<details class="mesa-filters" data-evidence="opportunity-filters"><summary data-focus-key="opportunity-filters"><span>Filtros<\/span><span class="mesa-filter-selection">Activas<\/span>/);
 assert.match(app.markup(),/<select id="opportunity-status"[^>]*><option value="active" selected>Activas<\/option><option value="resolved">Descartadas<\/option><\/select>/);
 assert.match(app.markup(),/<select id="opportunity-stage"[^>]*>.*<option value="decision">Por decidir<\/option>.*<select id="opportunity-origin".*<input id="opportunity-low".*href="#opportunities\/review"/s);
 assert.match(app.markup(),/<h2 class="mesa-queue-title">.*?<span role="status"><span class="num">4<\/span> oportunidades<\/span><\/h2>/s);
 assert.doesNotMatch(app.markup(),/pill-count|opportunities-decide|opportunities-reset-filters/);
 assert.match(app.markup(),/<span class="num">2<\/span> por reclasificar/);
 assert.match(app.markup(),/<ol class="mesa-rows" id="mesa-rows" aria-label="Oportunidades">/);
 assert.match(cardOf('alta'),/<span class="nature-tag unmet_need">.*Necesidad sin cubrir<\/span>/s);
 assert.match(cardOf('media'),/<span class="nature-tag app_defect">.*Fallo de una app<\/span><span class="nature-tag captive">.*Sin alternativa posible<\/span>/s);
 assert.doesNotMatch(cardOf('antigua'),/nature-tag/);assert.doesNotMatch(cardOf('synthetic'),/nature-tag/);
 await app.viewEvent('change',{id:'opportunity-low',checked:true});
 assert.deepEqual(ids(),['alta','antigua','media','synthetic']);
 assert.match(app.markup(),/1–4 de 5/);
 assert.match(app.markup(),/<input id="opportunity-low"[^>]* checked>Incluir prioridad baja/);
 assert.match(app.markup(),/<span class="mesa-filter-selection">Activas · Incluye prioridad baja<\/span>/);
 app.click({listPage:'opportunities',pageOffset:'4'});
 assert.deepEqual(ids(),['baja']);
 assert.match(cardOf('baja'),/<span class="nature-tag pricing">.*Precio o cobro<\/span>/s);
 // Changing the origin leaves the checkbox in the chosen state for when it matters again.
 await app.viewEvent('change',{id:'opportunity-origin',value:'synthetic'});
 assert.deepEqual(ids(),['synthetic']);assert.match(app.markup(),/<input id="opportunity-low"[^>]* checked>/);
 await app.viewEvent('change',{id:'opportunity-origin',value:'real'});assert.deepEqual(ids(),['alta','antigua','media','baja']);
 await app.viewEvent('change',{id:'opportunity-low',checked:false});assert.deepEqual(ids(),['alta','antigua','media']);
 // Status: the only dismissed card is low, so the list says why it looks empty.
 await app.viewEvent('change',{id:'opportunity-status',value:'resolved'});
 assert.deepEqual(ids(),[]);
 assert.match(app.markup(),/<p class="section-empty">Solo hay oportunidades de prioridad baja\. <button class="text-button" data-action="opportunities-open-filters">Ajustar filtros<\/button><\/p>/);
 assert.doesNotMatch(app.markup(),/<option value="decision"/);
 await app.viewEvent('change',{id:'opportunity-low',checked:true});assert.deepEqual(ids(),['baja-descartada']);
 // A dismissed card is cinnabar whatever its priority, and says so with a word.
 assert.match(cardOf('baja-descartada'),/<span class="swatch" data-pigment="cinabrio"><\/span>Descartada<\/span>/);
 await app.viewEvent('change',{id:'opportunity-status',value:'active'});await app.viewEvent('change',{id:'opportunity-origin',value:'all'});
 assert.deepEqual(ids(),['alta','antigua','media','synthetic']);
 assert.match(app.markup(),/1–4 de 5/);
 const keys=[...app.markup().matchAll(/data-focus-key="([^"]+)"/g)].map(match=>match[1]);
 assert.deepEqual(keys.filter((key,index)=>keys.indexOf(key)!==index),[]);
});

test('«Ver oportunidad» de un problema de prioridad baja la muestra y Ajustar filtros recupera el control',async()=>{
 const world=createWorld(0);world.opportunities=[signalCard({signalNature:'unmet_need',captive:false,researchPriority:'high'})];
 const plain=ui('#opportunities',world);
 assert.match(plain.markup(),/<input id="opportunity-low"[^>]*type="checkbox">/);
 assert.match(plain.markup(),/data-opportunity-card="signal-1"/);

 const lowWorld=createWorld(0);lowWorld.opportunities=[signalCard({signalNature:'pricing',captive:false,researchPriority:'low'})];
 const app=await signalsApp({signals:natureReply([defectCluster({id:CLUSTER_ID,nature:'pricing',opportunityId:'signal-1'})])},lowWorld);
 app.click({clusterFilter:'defects'});
 assert.match(app.markup(),/data-open-opportunity="signal-1"[^>]*>Ver oportunidad/);
 assert.equal(app.run('opportunityShowLow'),false);
 assert.equal(app.click({view:'opportunities',openOpportunity:'signal-1'}),true);
 assert.equal(app.run('opportunityShowLow'),true);
 assert.match(app.markup(),/data-opportunity-card="signal-1"/);
 assert.match(app.markup(),/<input id="opportunity-low"[^>]* checked>/);
 // Hiding them again says why the list is empty and offers the way back.
 await app.viewEvent('change',{id:'opportunity-low',checked:false});
 assert.doesNotMatch(app.markup(),/data-opportunity-card=/);
 assert.match(app.markup(),/Solo hay oportunidades de prioridad baja\./);
 const seen={focused:null as any},summary=keyed(app,'opportunity-filters',seen),filters={open:false};
 const view=app.elements.get('#view-content');
 view.querySelector=(selector:string)=>selector==='.mesa-filters'?filters:null;
 view.querySelectorAll=(selector:string)=>selector==='[data-focus-key]'?[summary]:[];
 app.click({action:'opportunities-open-filters'});
 assert.equal(filters.open,true);assert.equal(seen.focused,summary);
});

test('las etiquetas de naturaleza se leen a 11 px con contraste de 4,5:1 y no dependen solo del color',()=>{
 const {token,rule,value,px,contrast}=stylesheet();
 const grounds=[token('--fondo'),token('--sobre')];
 const readable=(selector:string,minimum:number)=>{
  assert.ok(px(value(selector,'font-size'))>=minimum,selector);
  for(const ground of grounds)assert.ok(contrast(ground,value(selector,'color'))>=4.5,`${selector}: ${contrast(ground,value(selector,'color')).toFixed(2)}`);
 };
 readable('.nature-tag',11);
 // The tag is ink on the ground with its own drawing; unclassified and who can solve it change tone, never legibility.
 for(const selector of ['.nature-tag.unclassified','.nature-tag.solver.third_party','.nature-tag.solver.owner_only'])for(const ground of grounds)assert.ok(contrast(ground,value(selector,'color'))>=4.5,selector);
 // «Sin alternativa posible» is a fact, not a merit: it has no colour of its own and reads like the nature beside it.
 assert.doesNotMatch(readFileSync(new URL('../public/styles.css',import.meta.url),'utf8').replace(/\/\*.*?\*\//gs,''),/\.nature-tag\.captive/);
 for(const selector of ['.nature-reason','.nature-owner','.row-title','.row-quote','.row-source','.row-card','.stamp'])readable(selector,11);
 readable('.nature-form .form-label',12);
 assert.match(rule('.section-empty .text-button'),/font-size:\s*inherit/);
 // Colour is never the only cue. Each state pigment carries its own pattern: plain, striped, dotted, crossed.
 assert.match(rule('[data-pigment="azurita"]'),/background-color:\s*currentColor/);
 const patterns=['ocre','hierro','cinabrio'].map(name=>rule(`[data-pigment="${name}"]`).match(/background-image:\s*var\((--trama-[a-z]+)\)/)![1]);
 assert.deepEqual(patterns,['--trama-rayado','--trama-punteado','--trama-cruzado']);
 assert.equal(new Set(patterns.map(token)).size,3);
 assert.doesNotMatch(rule('[data-pigment="azurita"]'),/background-image/);
 const signals=readFileSync(new URL('../public/signals-view.js',import.meta.url),'utf8');
 // Priority to pigment, as the legend of the table says.
 assert.match(signals,/const PRIORITY_PIGMENTS=\{high:'azurita',medium:'ocre',low:'hierro'\};/);
 const icons=readFileSync(new URL('../public/icons.js',import.meta.url),'utf8');
 for(const name of ['alert','tag','lock','help'])assert.match(icons,new RegExp(`\\n ${name}:'<`));
 // Nothing new in the static page: the correction control is rendered by the view, with its own labels.
 const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
 assert.doesNotMatch(html,/nature/);
});

test('tras corregir con teclado un problema que sale de la lista, el foco va al que ocupa su sitio y queda a la vista',async()=>{
 const THIRD_ID='33333333-3333-4333-8333-333333333333';
 const three=()=>[needCluster({id:CLUSTER_ID,title:'Uno'}),needCluster({id:OTHER_CLUSTER_ID,title:'Dos'}),needCluster({id:THIRD_ID,title:'Tres'})];
 const asDefect=(id:string)=>three().map(cluster=>cluster.id===id?{...cluster,nature:'app_defect',natureSource:'owner',natureReason:'',researchPriority:'low'}:cluster);
 const options:any={signals:natureReply(three())};
 const app=await signalsApp(options);const view=app.elements.get('#view-content');
 let focused:any=null,scrolled:any=null;
 const control=(focusKey:string)=>{const item:any={dataset:{focusKey},disabled:false,focus:()=>{focused=item;app.context.document.activeElement=item;},scrollIntoView:(how:any)=>{scrolled=[item,how];}};return item;};
 // The fake page lists the visible rows in order after the stage selector.
 const stage=control('cluster-filter');
 view.querySelectorAll=(selector:string)=>selector==='[data-focus-key]'?[stage,...[...app.markup().matchAll(/data-focus-key="(cluster-row:[^"]+)"/g)].map(match=>control(match[1]))]:[];
 const save=async(id:string,clusters:any[])=>{
  options.respond=(path:string)=>path.endsWith('/nature')?{...natureReply(clusters),cluster:clusters.find(cluster=>cluster.id===id)}:undefined;
  focused=null;scrolled=null;
  await app.viewEvent('change',{dataset:{natureSelect:id},value:'app_defect'});
  app.click({natureSave:id});
  // The repaint removed the button that had the focus: the browser leaves it on the page.
  app.context.document.activeElement=app.context.document.body;
  await tick();await tick();
 };

 // The middle one leaves «Para revisar»: the third took its place.
 await save(OTHER_CLUSTER_ID,asDefect(OTHER_CLUSTER_ID));
 assert.deepEqual(clusterTitles(app.markup()),['Uno','Tres']);
 assert.equal(focused?.dataset.focusKey,`cluster-row:${THIRD_ID}`);
 assert.equal(scrolled?.[0],focused);assert.equal(scrolled?.[1]?.block,'nearest');

 // The last one leaves: the one before it gets the focus.
 const two=three().filter(cluster=>cluster.id!==OTHER_CLUSTER_ID);
 await save(THIRD_ID,two.map(cluster=>cluster.id===THIRD_ID?{...cluster,nature:'app_defect',natureSource:'owner',researchPriority:'low'}:cluster));
 assert.deepEqual(clusterTitles(app.markup()),['Uno']);
 assert.equal(focused?.dataset.focusKey,`cluster-row:${CLUSTER_ID}`);
 assert.equal(scrolled?.[0],focused);

 // An empty list sends focus to the stage selector and scrolls it into view.
 await save(CLUSTER_ID,[needCluster({id:CLUSTER_ID,title:'Uno',nature:'app_defect',natureSource:'owner',researchPriority:'low'})]);
 assert.deepEqual(clusterTitles(app.markup()),[]);
 assert.equal(focused,stage);assert.equal(scrolled?.[0],stage);assert.equal(scrolled?.[1]?.block,'nearest');

 // A problem that stays in the list keeps the focus on its own control.
 app.click({clusterFilter:'all'});
 await save(CLUSTER_ID,[needCluster({id:CLUSTER_ID,title:'Uno',nature:'app_defect',natureSource:'owner',researchPriority:'low'})]);
 assert.equal(focused?.dataset.focusKey,`cluster-row:${CLUSTER_ID}`);
});

test('promover a mano un fallo de app o de precio confirma la creación y conserva el filtro de prioridad',async()=>{
 const world=createWorld(0);world.opportunities=[];
 const linked=natureReply([defectCluster({id:CLUSTER_ID,opportunityId:'signal-1'})]);
 const options:any={signals:natureReply([defectCluster({id:CLUSTER_ID})]),respond:(path:string)=>path.endsWith('/promote')?{...linked,opportunityId:'signal-1'}:undefined};
 const app=await signalsApp(options,world);
 app.click({clusterFilter:'defects'});
 assert.match(app.markup(),/Es un fallo de app o de precio: no pasa solo a Oportunidades\. Puedes promoverlo tú\./);
 app.click({clusterPromote:CLUSTER_ID});await tick();await tick();
 assert.deepEqual(app.posts(),[{path:`/api/signals/clusters/${CLUSTER_ID}/promote`,body:{}}]);
 assert.ok(app.toasts().some(item=>item.includes('<span>Oportunidad creada.</span>')));
 assert.equal(app.run('opportunityShowLow'),false);

 // With those cards already in view, or for any other problem, the plain message is true.
 for(const setup of [(target:any)=>target.run('opportunityShowLow=true'),null]){
  const reply=natureReply([setup?defectCluster({id:CLUSTER_ID,opportunityId:'signal-1'}):needCluster({opportunityId:'signal-1'})]);
  const other=await signalsApp({signals:natureReply([setup?defectCluster({id:CLUSTER_ID}):needCluster()]),respond:(path:string)=>path.endsWith('/promote')?{...reply,opportunityId:'signal-1'}:undefined},createWorld(0));
  setup?.(other);
  other.click({clusterPromote:CLUSTER_ID});await tick();await tick();
  assert.ok(other.toasts().some(item=>item.includes('<span>Oportunidad creada.</span>')));
 }
});

test('sin oportunidades, el texto no promete que los fallos de app y de precio llegan solos',()=>{
 const world=createWorld(0);world.opportunities=[];
 const app=ui('#opportunities',world);
 assert.match(app.markup(),/<p>Los problemas con citas de tres orígenes pasan de Señales a Oportunidades si su prioridad es alta o media\.<\/p>/);
 // With nothing to filter or review there is no bar: only what to do first.
 assert.doesNotMatch(app.markup(),/opportunity-bar|review:enter|filter-pill/);
});

test('los problemas que agotaron sus intentos de clasificación se reintentan desde el panel',async()=>{
 const stalled=needCluster({nature:null,natureSource:null,natureReason:'',researchPriority:'medium',natureAttempts:2,natureStalled:true});
 const retried={...natureReply([{...stalled,natureAttempts:0,natureStalled:false}]),retried:1,message:'1 problema volverá a clasificarse en la próxima búsqueda.'};
 const app=await signalsApp({signals:natureReply([stalled],{classificationStalled:1}),respond:(path:string)=>path==='/api/signals/clusters/retry-classification'?retried:undefined});
 assert.match(app.markup(),/id="signals-stalled-note"><span class="num">1<\/span> problema sin clasificar <button class="text-button" data-action="signals-retry-classification"/);
 assert.match(app.markup(),/No se pudo clasificar y ya no se reintenta solo\./);
 app.click({action:'signals-retry-classification'});await tick();
 assert.deepEqual(app.posts(),[{path:'/api/signals/clusters/retry-classification',body:{}}]);
 assert.ok(app.toasts().some(toast=>toast.includes('1 problema volverá a clasificarse en la próxima búsqueda.')));
 assert.doesNotMatch(app.markup(),/signals-stalled-note/);assert.match(app.markup(),/hasta que una búsqueda lo clasifique o lo hagas tú/);
});

// ---- Assay (2026-11-14): shell, rail, the sieve as navigation and reclassification -----------

test('el panel abre en Señales y el barrio queda aparte: su ciudad, su reloj y sus controles solo salen en sus vistas',async()=>{
 const app=ui('',createWorld(0),{signals:signalsReply()});
 assert.equal(app.elements.get('#page-title').textContent,'Señales');
 assert.equal(app.context.document.title,'Señales · Assay');
 assert.match(app.markup(),/Cargando señales/);
 await app.signalRead();
 assert.deepEqual(app.requests.map(request=>request.path),['/api/signals']);
 assert.doesNotMatch(app.markup(),/Oportunidades de señal real/);
 const bar=app.elements.get('#barrio-bar'),tabs=app.elements.get('#barrio-tabs');
 const current=()=>app.nav.filter(item=>item.attributes.get('aria-current')==='page').map(item=>item.dataset.navGroup||item.dataset.view);
 assert.deepEqual([bar.hidden,tabs.hidden,current()],[true,true,['signals']]);
 for(const [view,title,barrio] of [['opportunities','Oportunidades',false],['budget','Consumo',false],['overview','Resumen',true],['residents','Habitantes',true],['conversations','Actividad',true],['signals','Señales',false]] as [string,string,boolean][]){
  assert.equal(app.click({view}),true);
  assert.equal(app.elements.get('#page-title').textContent,title);assert.equal(app.context.document.title,`${title} · Assay`);
  assert.deepEqual([bar.hidden,tabs.hidden],[!barrio,!barrio],view);
  // The single entry of the neighbourhood on a narrow screen is current in any of its three views.
  assert.deepEqual(current(),barrio?[view,'barrio']:[view]);
 }
 // A route nobody defined is Señales, not the neighbourhood.
 for(const hash of ['#no-existe','#overview/extra','#%E0%A4%A','']){
  app.click({view:'overview'});app.location.hash=hash;
  assert.equal(app.elements.get('#page-title').textContent,'Señales',hash);assert.equal(bar.hidden,true);
 }
 const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
 assert.match(html,/<title>Señales · Assay<\/title>/);assert.match(html,/<meta name="description" content="Assay: [^"]+">/);
 assert.match(html,/<a class="brand" href="#signals" data-view="signals" aria-label="Assay, ir a Señales">/);
 const mainNav=html.match(/<nav class="rail-nav"[^>]*>(.*?)<\/nav>/s)![1];
 assert.deepEqual([...mainNav.matchAll(/href="#([a-z]+)"/g)].map(match=>match[1]),['signals','niches','opportunities','budget','overview']);
 assert.deepEqual([...mainNav.matchAll(/<span>([^<]+)<\/span><\/a>/g)].map(match=>match[1]),['Señales','Nichos','Oportunidades','Consumo','Simulación']);
 const barrioNav=html.match(/<nav class="barrio-tabs"[^>]*>(.*?)<\/nav>/s)![1];
 assert.deepEqual([...barrioNav.matchAll(/href="#([^"]+)"/g)].map(match=>match[1]),['overview','residents','residents/households','residents/council','conversations']);
 // The city, the simulated clock, the speed, «Pausar» and «Intervenir» sit together in the bar of the neighbourhood.
 const barMarkup=html.match(/<div class="barrio-bar" id="barrio-bar" hidden>(.*?)<\/header>/s)![1];
 for(const id of ['city-name','sim-day','sim-clock','sim-date','speed-select','effective-speed','simulation-wait','pause-button'])assert.match(barMarkup,new RegExp(`id="${id}"`),id);
 assert.match(barMarkup,/data-action="intervene"/);
 assert.equal((html.match(/data-action="intervene"/g)||[]).length,1);assert.equal((html.match(/Puerto Claro/g)||[]).length,1);
 assert.doesNotMatch(html,/connection-pill|IdeasGenerator|page-footer/);
});

test('los avisos del barrio no salen fuera de sus vistas; un límite de gasto sale en todas',()=>{
 const world=createWorld(0);world.status='paused';world.pauseReason='Respuesta incompleta: consumo registrado.';
 const app=ui('#signals',world);const banner=app.elements.get('#system-banner');
 assert.equal(banner.hidden,true);
 app.click({view:'overview'});assert.equal(banner.hidden,false);assert.match(banner.innerHTML,/Respuesta incompleta/);
 app.click({view:'opportunities'});assert.equal(banner.hidden,true);
 app.run("snapshot.world.status='budget_paused';snapshot.world.pauseReason='Límite <alcanzado>.';renderHeader();");
 assert.equal(banner.hidden,false);assert.match(banner.innerHTML,/Límite &lt;alcanzado&gt;\./);assert.match(banner.innerHTML,/data-action="settings" data-settings-focus="budget">Revisar presupuesto/);
});

test('el indicador de investigación mide gasto y reservas y abre el saldo y la conexión',async()=>{
 const ready=readyFixture();
 const research={limitUsd:20,spentUsd:2.394282,reservedUsd:0.4,remainingUsd:17.205718};
 const app=ui('#signals',createWorld(0),{fixture:{...ready,budget:{...ready.budget,categories:{research}}}});
 const deposit=app.elements.get('#research-deposit'),claude=app.elements.get('#claude-state');
 assert.match(deposit.innerHTML,/<h2 id="deposit-title">Investigación<\/h2><span>20,00 USD<\/span>/);
 // A tank of hard capacity: every length is a share of the limit, and the three figures are there as text.
 const gauge=app.elements.get('#research-gauge-used'),description=app.elements.get('#service-summary-detail');
 assert.equal(gauge.attributes.get('stroke-dasharray'),'13.97 100');
 assert.equal(description.textContent,'Gastado 2,39 USD, reservado 0,40 USD, libre 17,21 USD de 20,00 USD');
 assert.match(deposit.innerHTML,/aria-hidden="true"><span class="spent" style="width:11\.97%"><\/span><span class="reserved" style="width:2%"><\/span>/);
 assert.match(deposit.innerHTML,/<dt>Gastado<\/dt><dd>2,39<\/dd>.*<dt>Reservado<\/dt><dd>0,40<\/dd>.*<dt>Libre<\/dt><dd>17,21<\/dd>/s);
 assert.match(deposit.innerHTML,/<p class="deposit-note">Se renueva el \d{1,2} [a-z]{3,4}( \d{4})?<\/p>/);
 assert.equal(claude.innerHTML,'<span class="state-mark" data-state="ok"></span><strong>Claude disponible</strong>');
 // A poll that changes nothing leaves the rail alone.
 deposit.innerHTML='selección';app.run('renderHeader()');assert.equal(deposit.innerHTML,'selección');
 app.run('snapshot.budget.categories.research.spentUsd=30;snapshot.budget.categories.research.remainingUsd=0;renderHeader()');
 assert.equal(gauge.attributes.get('stroke-dasharray'),'100 100');
 assert.match(deposit.innerHTML,/<span class="spent" style="width:100%">/);assert.match(deposit.innerHTML,/<dt>Libre<\/dt><dd>0,00<\/dd>/);
 app.run('delete snapshot.budget.categories.research;renderHeader()');
 assert.equal(gauge.attributes.get('stroke-dasharray'),'0 100');
 assert.equal(description.textContent,'Sin presupuesto configurado');

 // Why Claude cannot do paid work, one reason at a time, in the order the server checks them.
 const state=(fixture:any)=>ui('#signals',createWorld(0),{fixture}).elements.get('#claude-state').innerHTML;
 const off=(reason:string)=>`<span class="state-mark" data-state="off"></span><strong>Claude no disponible</strong><span>${reason}</span>`;
 // Under the state the reason is a caption: one sentence, without its period.
 assert.equal(state({}),off('Falta la clave de API'));
 assert.equal(state({connection:{configured:true}}),off('Falta el ciclo de facturación'));
 assert.equal(state({connection:{configured:true,billingConfigured:true},budget:{cycleStart:'2020-01-01T00:00:00.000Z',cycleEnd:'2020-02-01T00:00:00.000Z'}}),off('El ciclo de facturación no está vigente'));
 assert.equal(state({...ready,budget:{...ready.budget,blockedReason:'Límite <b>mensual</b> alcanzado.'}}),off('Límite &lt;b&gt;mensual&lt;/b&gt; alcanzado'));
 assert.equal(state({...ready,budget:{...ready.budget,exhausted:true}}),off('El presupuesto del ciclo está agotado'));
 assert.equal(state({...ready,budget:{...ready.budget,pilot:{enabled:true,exhausted:true}}}),off('El piloto ha terminado'));
 assert.equal(state({...ready,budget:{...ready.budget,pilot:{enabled:true}}}),'<span class="state-mark" data-state="limited"></span><strong>Claude limitado</strong><span>Piloto activo: buscar e investigar quedan bloqueados</span>');
 // No research budget: the rail says so instead of drawing an empty tank.
 const bare=ui('#signals',createWorld(0),{fixture:ready}).elements.get('#research-deposit').innerHTML;
 assert.match(bare,/<p class="deposit-note">Sin presupuesto configurado<\/p>/);assert.doesNotMatch(bare,/deposit-tank|NaN/);

 // A lost connection is said in the rail and goes away when the server answers again.
 const link=app.elements.get('#sync-status');
 assert.equal(link.hidden,true);
 // The failure is built inside the page's own realm, as a real fetch would raise it.
 const fetch=app.context.fetch;app.context.fetch=app.run("(async()=>{throw new TypeError('sin red');})");
 await app.run('refresh()');
 assert.equal(link.hidden,false);assert.match(link.innerHTML,/Sin conexión con el servidor local/);
 assert.ok(app.toasts().some(item=>item.includes('No hay conexión con el servidor local')));
 app.context.fetch=fetch;await app.run('refresh()');
 assert.equal(link.hidden,true);
});

test('La bandeja filtra oportunidades por etapa, origen y estado y conserva la selección al navegar',async()=>{
 const world=createWorld(0);
 const research=(recommendation:string)=>({summary:'Informe',recommendation,assessment:'supported',sources:[{title:'Fuente',url:'https://fuente.example/'}]});
 world.opportunities=[signalCard({id:'explorar',status:'researched',research:research('explore')}),signalCard({id:'resuelta',research:research('resolved')}),signalCard({id:'sin-informe'}),
  signalCard({id:'baja',signalNature:'pricing',captive:false,researchPriority:'low',research:research('explore')}),
  signalCard({id:'archivada',status:'dismissed'}),
  {id:'synthetic',title:'Lectura',problem:'Petición de un libro',status:'researched',research:research('explore'),agentIds:['lucia'],evidenceIds:[],eligibility:{canDismiss:true}} as any];
 const app=await signalsApp({signals:natureReply([needCluster(),defectCluster()])},world);
 assert.doesNotMatch(app.markup(), /Oportunidades de señal real/);
 app.run("signalsState.query='sin coincidencias';signalsState.niche='otro';");
 app.click({clusterFilter:'defects'});
 assert.equal(app.run("signalsState.query"),'sin coincidencias');
 assert.equal(app.run("signalsState.niche"),'otro');
 const ids=()=>[...app.markup().matchAll(/data-opportunity-choice="([^"]+)"/g)].map(match=>match[1]);
 assert.equal(app.click({view:'opportunities'}),true);assert.equal(app.location.hash,'#opportunities');
 await app.viewEvent('change',{id:'opportunity-origin',value:'real'});
 await app.viewEvent('change',{id:'opportunity-stage',value:'explore'});
 assert.deepEqual(ids().sort(),['explorar']);
 // The filter select and the closed summary both say which stage is in view.
 const stage=()=>/<option value="([a-z]+)" selected>([^<]*)<\/option>/.exec(app.markup().match(/<select id="opportunity-stage"[^>]*>.*?<\/select>/s)![0])!.slice(1);
 assert.deepEqual(stage(),['explore','Para explorar']);
 assert.match(app.markup(),/<span class="mesa-filter-selection">Activas · Para explorar · Señal real<\/span>/);
 assert.match(app.markup(),/<option value="all">Cualquier etapa<\/option><option value="pending">Sin informe<\/option><option value="researched">Con informe<\/option>/);
 assert.doesNotMatch(app.markup(),/<input id="opportunity-low"/);
 await app.viewEvent('change',{id:'opportunity-stage',value:'researched'});
 await app.viewEvent('change',{id:'opportunity-low',checked:true});
 assert.deepEqual(ids().sort(),['baja','explorar','resuelta']);assert.deepEqual(stage(),['researched','Con informe']);
 await app.viewEvent('change',{id:'opportunity-stage',value:'pending'});
 assert.deepEqual(ids(),['sin-informe']);assert.deepEqual(stage(),['pending','Sin informe']);
 await app.viewEvent('change',{id:'opportunity-status',value:'resolved'});
 assert.deepEqual(ids(),['archivada']);assert.equal(app.run('opportunityStatusFilter'),'resolved');
 await app.viewEvent('change',{id:'opportunity-status',value:'active'});
 // The owner changes it in the list itself; a value nobody offered narrows nothing.
 await app.viewEvent('change',{id:'opportunity-stage',value:'pending'});
 assert.deepEqual(ids(),['sin-informe']);assert.deepEqual(stage(),['pending','Sin informe']);
 await app.viewEvent('change',{id:'opportunity-stage',value:'<x>'});
 assert.deepEqual(ids().sort(),['baja','explorar','resuelta','sin-informe']);assert.deepEqual(stage(),['all','Cualquier etapa']);
 await app.viewEvent('change',{id:'opportunity-low',checked:false});
 await app.viewEvent('change',{id:'opportunity-stage',value:'explore'});
 // Global navigation and the review keep the selected filters.
 app.click({view:'signals'});app.click({view:'opportunities'});
 assert.deepEqual(stage(),['explore','Para explorar']);assert.deepEqual(ids(),['explorar']);
 app.click({view:'opportunities',section:'review'});assert.equal(app.location.hash,'#opportunities/review');assert.equal(app.run('opportunityStageFilter'),'explore');
 assert.match(app.markup(),/<span class="num">1<\/span> de <span class="num">1<\/span><\/span>/);
 app.click({view:'opportunities',section:'list'});assert.deepEqual(stage(),['explore','Para explorar']);
 // An empty selection offers to adjust the filters.
 app.run("opportunityStageFilter='explore';snapshot.world.opportunities.forEach(o=>{delete o.research;});renderView();");
 assert.match(app.markup(),/<p class="section-empty">Para explorar hace falta una recomendación vigente de explorar con evidencia suficiente\. <button class="text-button" data-action="opportunities-open-filters">Ajustar filtros<\/button><\/p>/);
 // Clearing only the stage preserves the selected origin and priority.
 await app.viewEvent('change',{id:'opportunity-stage',value:'all'});
 assert.deepEqual(ids().sort(),['explorar','resuelta','sin-informe']);
});

test('el salto de foco de WebKit durante un toque conserva abierto el menú de Señales',async()=>{
 const app=await signalsApp();
 const menu={open:true};
 app.elements.get('#view-content').querySelectorAll=(selector:string)=>selector==='details.menu[open]'?[menu]:[];
 app.focusIn({id:'main',closest:()=>null});
 assert.equal(menu.open,true);
 app.focusIn({id:'cluster-search',closest:()=>null});
 assert.equal(menu.open,false);
});

test('Reclasificar envía la petición solo cuando puede y anuncia el resultado de la reclasificación, no el de una búsqueda',async()=>{
 const summary={kind:'reclassify',clustersDue:1,clustersReviewed:1,clustersKept:0,natureChanged:1,captiveChanged:0,clustersClassified:0,priorityRaised:1,priorityLowered:0,costUsd:0.004,notes:[],errors:[],stopReason:null};
 const started={...natureReply([needCluster()],{running:true,runningKind:'reclassify'}),accepted:true,message:'Reclasificación iniciada; puedes seguir usando el panel.'};
 const options:any={signals:natureReply([needCluster()]),respond:(path:string)=>path==='/api/signals/reclassify'?started:undefined};
 const app=await signalsApp(options);
 // What it costs is on the page before anything is sent.
 assert.match(app.markup(),/Se conservan tus correcciones.*Presupuesto de investigación.*1 problema · Estimación <span class="num">0,01<\/span> USD.*Clasificar pendientes/s);
 assert.equal(app.posts().length,0);
 app.click({action:'signals-reclassify',planToken:'plan-123'});await tick();
 assert.deepEqual(app.posts(),[{path:'/api/signals/reclassify',body:{scope:'pending',planToken:'plan-123'}}]);
 // The row of the search says what is running: no toast says it a second time.
 assert.deepEqual(app.toasts(),[]);
 assert.match(app.markup(),/<span>Reclasificación en curso\.<\/span>/);
 // While it runs nothing else that reads the problems can start.
 assert.match(app.markup(),/data-action="signals-run"[^>]* disabled>/);assert.match(app.markup(),/data-action="signals-reclassify"[^>]* disabled>.*Reclasificando…/s);
 assert.match(app.markup(),/<p class="panel-note">Espera a que termine la reclasificación para corregir la clasificación<\/p>/);
 app.click({action:'signals-reclassify',planToken:'plan-123'});app.click({action:'signals-run'});await tick();
 assert.equal(app.posts().length,1);assert.ok(app.toasts().some(item=>item.includes('Hay una reclasificación en curso.')));

 options.respond=undefined;
 options.signals=natureReply([needCluster()],{running:true,runningKind:'reclassify',reclassificationProgress:{total:2976,reviewed:120,pending:2856}});
 app.run('pollSignals()');await app.signalRead();
 assert.match(app.markup(),/<span>120 de 2\.976 revisados<\/span><span>2\.856 pendientes<\/span>/);
 assert.match(app.markup(),/<progress[^>]*value="120" max="2976"/);
 assert.equal(app.elements.get('#view-status').textContent,'Reclasificación en curso. 120 de 2.976 revisados. 2.856 pendientes.');
 assert.equal(app.posts().length,1);

 options.signals=natureReply([needCluster({nature:'missing_feature',researchPriority:'medium'})],{runs:[{id:'r',kind:'reclassify',startedAt:1,finishedAt:2,status:'completed',summary},{id:'s',kind:'search',startedAt:1,finishedAt:1,status:'completed',summary:{signals:9,opportunitiesCreated:2,costUsd:0.1}}]});
 app.run('pollSignals()');await app.signalRead();
 assert.ok(app.toasts().some(item=>item.includes('Reclasificación terminada: 1 problema revisado, 1 cambia de naturaleza.')));
 assert.ok(!app.toasts().some(item=>item.includes('Búsqueda terminada')));
 assert.doesNotMatch(app.markup(),/<progress/);
 assert.match(app.markup(),/<h3 class="detail-label">Última reclasificación<\/h3>.*<span class="num">1<\/span> revisado/s);
 assert.match(app.markup(),/Función que falta/);

 // Without Claude, or with nothing the model may review, nothing is sent and the reason is said.
 const reason='Falta la clave de API.';
 const blocked=await signalsApp({signals:natureReply([needCluster()],{claude:{available:false,reason}})});
 assert.match(blocked.markup(),/id="signals-more-note">Falta la clave de API\. <button class="text-button" data-action="settings" data-focus-key="more-settings">Abrir configuración<\/button><\/p>.*data-action="signals-reclassify" data-focus-key="signals-reclassify" data-plan-token="plan-123" aria-describedby="signals-reclassify-scope signals-reclassify-cost signals-more-note" disabled>/s);
 blocked.click({action:'signals-reclassify',planToken:'plan-123'});await tick();
 assert.deepEqual(blocked.posts(),[]);assert.ok(blocked.toasts().some(item=>item.includes(reason)));
 const owned=await signalsApp({signals:natureReply([needCluster({natureSource:'owner'})],{classificationPlan:reviewPlan({pending:0,all:0,manual:1})})});
 owned.click({action:'signals-reclassify',planToken:'plan-123'});await tick();
 assert.deepEqual(owned.posts(),[]);assert.ok(owned.toasts().some(item=>item.includes('Nada que reclasificar: todos los problemas los clasificaste tú.')));
 // A refusal of the server is told and leaves the panel as it was.
 const refused=await signalsApp({signals:natureReply([needCluster()]),error:'No hay problemas que reclasificar <b>.'});
 refused.click({action:'signals-reclassify',planToken:'plan-123'});await tick();
 assert.equal(refused.posts().length,1);assert.ok(refused.toasts().some(item=>item.includes('No hay problemas que reclasificar &lt;b&gt;.')));
 assert.doesNotMatch(refused.markup(),/Reclasificando…|Reclasificación en curso/);
});


// ---- Review of one card per screen (2026-11-14) -----------------------------

function reviewWorld() {
 const world=createWorld(0);
 const quotes=(total:number)=>Array.from({length:total},(_,index)=>evidenceQuote({id:`q${index}`,originKey:`o${index}`,quote:`Cita ${index} de la ficha`}));
 world.opportunities=[
  signalCard({id:'media',title:'Segunda ficha',signalNature:'missing_feature',captive:false,researchPriority:'medium',signalEvidence:quotes(1)}),
  signalCard({id:'baja',title:'Fallo oculto',signalNature:'app_defect',captive:false,researchPriority:'low'}),
  signalCard({id:'alta',title:`Primera ficha ${HOSTILE}`,signalNature:'unmet_need',captive:true,researchPriority:'high',signalEvidence:quotes(3)}),
  signalCard({id:'ultima',title:'Tercera ficha',signalNature:'missing_feature',captive:false,researchPriority:'medium',signalEvidence:[]}),
  signalCard({id:'descartada',status:'dismissed',eligibility:{canReopen:true}}),
 ];
 return world;
}
function reviewFixture() {
 const ready=readyFixture();
 return {...ready,connection:{...ready.connection,researchModel:'claude-sonnet-5-5'},budget:{...ready.budget,categories:{research:{limitUsd:20,spentUsd:2.394282,reservedUsd:0,remainingUsd:17.605718}},
  recent:[{purpose:'Investigar: otra ficha',category:'research',status:'settled',maxUsd:2.22014,actualUsd:0.088669}]}};
}
const reviewed=(app:any)=>/<article class="mesa-case" data-opportunity-card="([^"]+)"/.exec(app.markup())?.[1];
const position=(app:any)=>/id="review-position"><span class="sr-only">Oportunidad <\/span><span class="num">(\d+)<\/span> de <span class="num">(\d+)<\/span>/.exec(app.markup())!.slice(1).map(Number);

test('la bandeja se pagina sin cambiar el detalle y sigue a la ficha cuando se abre desde Señales o en revisión',async()=>{
 const world=createWorld(0);
 const cards=Array.from({length:24},(_,index)=>signalCard({id:`ficha-${index+1}`,title:`Ficha numerada ${index+1}`,researchPriority:'high'}));
 world.opportunities=cards;
 const app=ui('#opportunities',world,{fixture:reviewFixture()});
 const ids=()=>[...app.markup().matchAll(/data-opportunity-choice="([^"]+)"/g)].map(match=>match[1]);
 const expectPage=(start:number,end:number)=>assert.deepEqual(ids(),cards.slice(start,end).map(card=>card.id));
 expectPage(0,4);
 assert.match(app.markup(),/aria-label="Páginas de oportunidades"/);
 let focused=false,scrolled=false;
 const row={dataset:{focusKey:'opportunity-row:ficha-5'},focus:()=>{focused=true;app.context.document.activeElement=row;},scrollIntoView:()=>{scrolled=true;}};
 app.elements.get('#view-content').querySelectorAll=(selector:string)=>selector==='[data-focus-key]'?[row]:[];
 app.click({listPage:'opportunities',pageOffset:'4'});
 expectPage(4,8);
 assert.equal(reviewed(app),'ficha-1');
 assert.deepEqual(position(app),[1,24]);
 assert.ok(focused&&scrolled);
 app.click({listPage:'opportunities',pageOffset:'20'});
 expectPage(20,24);
 assert.equal(reviewed(app),'ficha-1');
 app.click({view:'opportunities',openOpportunity:'ficha-20'});
 expectPage(16,20);
 assert.match(app.markup(),/data-opportunity-choice="ficha-20"[^>]+aria-current="true"/);
 assert.deepEqual(position(app),[20,24]);
 app.click({view:'opportunities',section:'review'});
 app.key('j');
 expectPage(20,24);
 assert.deepEqual(position(app),[21,24]);
 app.key('k');
 expectPage(16,20);
 assert.equal(reviewed(app),'ficha-20');
 await app.viewEvent('input',{id:'mesa-query',value:'numerada 24'});
 app.run('renderView()');
 expectPage(23,24);
 assert.equal(reviewed(app),'ficha-24');
 assert.doesNotMatch(app.markup(),/aria-label="Páginas de oportunidades"/);
 assert.equal(app.posts().length,0);
});

test('la revisión muestra una ficha por pantalla sobre la lista filtrada, con su cita de protagonista y su contador',async()=>{
 const app=ui('#opportunities/review',reviewWorld(),{fixture:reviewFixture()});
 assert.equal(app.elements.get('#page-title').textContent,'Revisión de oportunidades');assert.equal(app.context.document.title,'Revisión de oportunidades · Assay');
 // Still Oportunidades in the navigation, and nothing of the neighbourhood.
 assert.deepEqual(app.nav.filter(item=>item.attributes.get('aria-current')==='page').map(item=>item.dataset.view),['opportunities']);
 assert.equal(app.elements.get('#barrio-bar').hidden,true);
 // Same list, same order as the table: priority first; the low-priority card stays out, the dismissed one is another list.
 assert.equal(reviewed(app),'alta');assert.deepEqual(position(app),[1,3]);
 assert.equal((app.markup().match(/data-opportunity-card=/g)||[]).length,1);
 const markup=app.markup();
 assert.match(markup,/<h2 id="review-title">Primera ficha &lt;img src=x onerror=alert\(1\)&gt;<\/h2>.*<div class="mesa-quote"><figure class="signal-quote"><blockquote>«Cita 0 de la ficha»<\/blockquote>/s);
 assert.doesNotMatch(markup,/<img/);
 // The protagonist is not repeated in the list of quotes; the other two are one fold away.
 assert.equal((markup.match(/«Cita 0 de la ficha»/g)||[]).length,1);assert.match(markup,/Ver las otras 2 citas/);
 assert.match(markup,/<span class="origin-chip real">Señal real<\/span>/);assert.match(markup,/<span class="nature-tag unmet_need">/);
 assert.match(markup,/3 citas reales · 3 orígenes independientes/);
 // The tabs describe the case, and each shortcut retains a named control.
 for(const [key,name] of [['signal','Señal'],['research','Investigación'],['idea','Idea'],['history','Historial']])assert.match(markup,new RegExp(`id="mesa-tab-${key}"[^>]* role="tab"[^>]*>${name}<span class="mesa-tab-ink" aria-hidden="true"></span></button>`.replaceAll('\\$','$')));
 assert.match(markup,/<p class="keys" aria-label="Atajos de teclado">.*<kbd>J<\/kbd> siguiente.*<kbd>Esc<\/kbd> salir/s);
 assert.match(markup,/aria-label="Anterior" title="Anterior" aria-keyshortcuts="K" disabled>.*?<span>Anterior<\/span><\/button>.*aria-label="Siguiente" title="Siguiente" aria-keyshortcuts="J" >.*?<span>Siguiente<\/span><\/button>/s);
 assert.match(markup,/data-review-dismiss="alta" data-focus-key="dismiss:alta" aria-keyshortcuts="D" >Descartar/);
 // In the review «Investigar» is never one step away from spending: its button opens the confirmation.
 assert.match(markup,/<button class="button primary " data-action="review-investigate" data-research-target="alta" aria-expanded="false" aria-keyshortcuts="I" data-focus-key="research:alta" aria-describedby="research-note:alta" >/);
 assert.doesNotMatch(markup,/data-research=/);
 assert.match(markup,/Presupuesto de investigación · Último cargo <span class="num">0,09<\/span> USD<\/p>/);
 const keys=[...markup.matchAll(/data-focus-key="([^"]+)"/g)].map(match=>match[1]);
 assert.deepEqual(keys.filter((key,index)=>keys.indexOf(key)!==index),[]);

 // The filters of the list are the filters of the review.
 app.click({view:'opportunities',section:'list'});await app.viewEvent('change',{id:'opportunity-low',checked:true});app.click({view:'opportunities',section:'review'});
 assert.deepEqual(position(app),[1,4]);assert.match(app.markup(),/<input id="opportunity-low"[^>]* checked>/);
 app.click({view:'opportunities',section:'list'});await app.viewEvent('change',{id:'opportunity-status',value:'resolved'});app.click({view:'opportunities',section:'review'});
 assert.equal(reviewed(app),'descartada');assert.deepEqual(position(app),[1,1]);
 assert.doesNotMatch(app.markup(),/review-investigate|data-review-dismiss/);assert.match(app.markup(),/data-review-reopen="descartada"/);
 // An empty list says so instead of showing a blank card.
 app.click({view:'opportunities',section:'list'});await app.viewEvent('change',{id:'opportunity-origin',value:'synthetic'});app.click({view:'opportunities',section:'review'});
 assert.equal(reviewed(app),undefined);assert.match(app.markup(),/No hay oportunidades con esta selección.*Ajustar filtros/);assert.match(app.markup(),/data-focus-key="review:exit"/);
 assert.equal(app.key('j'),true);assert.equal(app.key('i'),true);assert.equal(app.posts().length,0);
 // The list read the signals once, for the proof of demand of its real cards; nothing else left the page.
 assert.deepEqual(app.requests.map(request=>request.path),['/api/signals']);
});

test('J y K cambian de ficha sin animación con foco en la revisión',()=>{
 const app=ui('#opportunities/review',reviewWorld(),{fixture:reviewFixture()});
 let focused:any=null;
 const card={dataset:{focusKey:'review:card'} as Record<string,string>,disabled:false,focus:()=>{focused=card;}};
 const content=app.elements.get('#view-content');
 content.querySelectorAll=(selector:string)=>selector==='[data-focus-key]'?[card]:[];
 content.querySelector=(selector:string)=>selector==='.mesa-case'?card:null;
 assert.equal(app.key('j',{closest:()=>null}),false);assert.equal(reviewed(app),'alta');
 assert.equal(app.key('j'),true);assert.equal(reviewed(app),'media');assert.deepEqual(position(app),[2,3]);
 assert.equal(focused,card);assert.equal(card.dataset.enter,undefined);
 assert.equal(app.key('J'),true);assert.equal(reviewed(app),'ultima');
 // The end of the list is the end: no wrapping, and the control says so.
 app.key('j');assert.equal(reviewed(app),'ultima');assert.match(app.markup(),/aria-keyshortcuts="J" disabled>.*?<span>Siguiente<\/span>/);
 assert.equal(app.key('k'),true);assert.equal(reviewed(app),'media');assert.equal(card.dataset.enter,undefined);
 app.click({action:'review-prev'});assert.equal(reviewed(app),'alta');app.click({action:'review-prev'});assert.equal(reviewed(app),'alta');
 app.click({action:'review-next'});assert.equal(reviewed(app),'media');
 // Typing in a field, a modifier or an open dialog: the letter belongs to someone else.
 for(const selector of ['input','textarea','select'])assert.equal(app.key('k',{matches:(list:string)=>list.split(',').includes(selector)}),false,selector);
 for(const modifier of ['metaKey','ctrlKey','altKey'])assert.equal(app.key('k',{},{[modifier]:true}),false,modifier);
 assert.equal(app.key('k',{},{defaultPrevented:true}),false);
 const dialog=app.context.document.querySelector('#settings-dialog');
 dialog.open=true;assert.equal(app.key('k'),false);assert.equal(app.key('escape'),false);dialog.open=false;
 assert.equal(reviewed(app),'media');
 // A poll that changes nothing does not repaint the card; one that changes it keeps the card in view.
 const painted=content.innerHTML;content.innerHTML='selección';app.run('renderView()');assert.equal(content.innerHTML,'selección');
 app.run("snapshot.world.opportunities.find(o=>o.id==='media').title='Segunda ficha, corregida';renderView();");
 assert.equal(reviewed(app),'media');assert.notEqual(app.markup(),painted);assert.match(app.markup(),/Segunda ficha, corregida/);
 // Esc leaves, and the list opens on the card that was on screen. In the list none of the letters does anything.
 const scrolled:any={value:false};
 Object.assign(card,{querySelector:()=>({
  getBoundingClientRect:()=>({top:100,bottom:120}),
  scrollIntoView:()=>{scrolled.value=true;},
 })});
 Object.assign(app.context.window,{innerHeight:900});
 assert.equal(app.key('Escape'),true);assert.equal(app.location.hash,'#opportunities');assert.equal(app.elements.get('#page-title').textContent,'Oportunidades');
 assert.equal(focused,card);assert.equal(scrolled.value,false);
 for(const name of ['j','k','i','d','escape'])assert.equal(app.key(name),false,name);
 assert.equal(app.location.hash,'#opportunities');assert.equal(app.elements.get('#opportunity-review-dialog').open,false);assert.equal(app.posts().length,0);
 // A link to a specific case and back keeps the selection.
 app.click({view:'opportunities',section:'review',reviewOpen:'ultima'});
 assert.equal(app.location.hash,'#opportunities/review');assert.equal(reviewed(app),'ultima');assert.deepEqual(position(app),[3,3]);
 app.click({view:'opportunities',section:'list'});app.click({view:'opportunities',section:'review'});assert.equal(reviewed(app),'ultima');
});

test('Investigar confirma el límite vigente en la lista y la revisión antes de iniciar una llamada',async()=>{
 const quoted={scope:'first_request',category:'research',maxUsd:0.127345};
 const options={fixture:reviewFixture(),respond:(path:string)=>path.endsWith('/research/quote')?quoted:undefined};
 const app=ui('#opportunities/review',reviewWorld(),options);
 let focused:any=null;
 const control=(focusKey:string)=>{const item:any={dataset:{focusKey},disabled:false,focus:()=>{focused=item;}};return item;};
 const note=control('research:confirm-note'),research=control('research:alta'),card=control('review:card');
 app.elements.get('#view-content').querySelectorAll=(selector:string)=>selector==='[data-focus-key]'?[card,research,note]:[];
 assert.equal(app.key('i'),true);
 assert.deepEqual(app.posts(),[]);
 assert.match(app.markup(),/Calculando la reserva inicial…/);
 assert.doesNotMatch(app.markup(),/data-research=/);
 app.click({research:'alta'});assert.deepEqual(app.posts(),[]);
 await new Promise(resolve=>setImmediate(resolve));
 assert.match(app.markup(),/Reserva inicial estimada de <span class="num">0,127345<\/span> USD/);
 assert.match(app.markup(),/Quedan <span class="num">17,61<\/span> USD libres en investigación/);
 assert.match(app.markup(),/id="research-note:alta"/);assert.equal((app.markup().match(/Último cargo <span class="num">0,09<\/span> USD/g)||[]).length,1);
 assert.match(app.markup(),/data-research-target="alta" aria-expanded="true" aria-keyshortcuts="I" data-focus-key="research:alta" aria-describedby="confirm-note:alta"/);
 assert.match(app.markup(),/data-research="alta" data-focus-key="review:confirm">Confirmar investigación/);
 assert.equal(focused,note);
 assert.equal(app.key('Enter'),false);
 // Esc withdraws the confirmation and stays in the review; the focus returns to «Investigar».
 assert.equal(app.key('Escape'),true);
 assert.doesNotMatch(app.markup(),/class="confirm"/);assert.equal(app.location.hash,'#opportunities/review');assert.equal(focused,research);assert.deepEqual(app.posts(),[]);
 // Moving to another card withdraws it too: a confirmation never follows the owner to a card it was not asked for.
 app.key('i');app.key('j');assert.equal(reviewed(app),'media');assert.doesNotMatch(app.markup(),/class="confirm"/);
 app.key('k');assert.doesNotMatch(app.markup(),/class="confirm"/);assert.deepEqual(app.posts(),[]);
 // The button does the same as the key, and pressing it again closes it.
 app.click({action:'review-investigate'});assert.match(app.markup(),/class="confirm"/);
 app.click({action:'review-investigate'});assert.doesNotMatch(app.markup(),/class="confirm"/);
 app.click({action:'review-investigate'});app.click({action:'review-cancel'});assert.doesNotMatch(app.markup(),/class="confirm"/);assert.deepEqual(app.posts(),[]);
 // The dispatch requires activating the named confirmation, not Enter elsewhere in the review.
 app.key('i');
 assert.equal(app.key('Enter',{closest:(selector:string)=>selector.includes('button')?{}:null}),false);assert.deepEqual(app.posts(),[]);
 await new Promise(resolve=>setImmediate(resolve));
 focused=null;app.click({research:'alta'});await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(app.posts(),[{path:'/api/opportunities/alta/research',body:{maxUsd:quoted.maxUsd}}]);
 assert.doesNotMatch(app.markup(),/class="confirm"/);assert.equal(reviewed(app),'alta');
 assert.ok(app.toasts().some(toast=>toast.includes('Investigación solicitada.')));
 // Without a confirmation on screen Intro does nothing.
 assert.equal(app.key('Enter'),false);assert.equal(app.posts().length,1);
 // A click on the confirmation spends once as well.
 app.key('j');app.key('i');await new Promise(resolve=>setImmediate(resolve));
 app.click({research:'media'});await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(app.posts().map(post=>post.path),['/api/opportunities/alta/research','/api/opportunities/media/research']);
 const list=ui('#opportunities',reviewWorld(),options);
 list.click({action:'review-investigate',researchTarget:'alta'});await new Promise(resolve=>setImmediate(resolve));
 assert.match(list.markup(),/data-research="alta" data-focus-key="review:confirm">Confirmar investigación/);
 assert.deepEqual(list.posts(),[]);
 list.click({research:'alta'});await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(list.posts(),[{path:'/api/opportunities/alta/research',body:{maxUsd:quoted.maxUsd}}]);
 const noQuote=ui('#opportunities',reviewWorld(),{fixture:reviewFixture()});
 noQuote.click({action:'review-investigate',researchTarget:'alta'});await new Promise(resolve=>setImmediate(resolve));
 assert.match(noQuote.markup(),/No se pudo calcular la reserva/);
 assert.doesNotMatch(noQuote.markup(),/data-research=/);

 // What cannot be researched says why and shows no confirmation: no Claude, a job in progress, a card the server blocks.
 const off=ui('#opportunities/review',reviewWorld());
 assert.equal(off.key('i'),true);assert.doesNotMatch(off.markup(),/class="confirm"/);assert.deepEqual(off.posts(),[]);
 assert.ok(off.toasts().some(toast=>toast.includes('Falta la clave de API.')));
 const blockedWorld=reviewWorld();(blockedWorld.opportunities[2] as any).eligibility={...signalCard().eligibility,canInvestigate:false,researchBlockedReason:'Motivo <b>del servidor</b>.'};
 const blocked=ui('#opportunities/review',blockedWorld,{fixture:reviewFixture()});
 blocked.key('i');assert.doesNotMatch(blocked.markup(),/class="confirm"/);assert.ok(blocked.toasts().some(toast=>toast.includes('Motivo &lt;b&gt;del servidor&lt;/b&gt;.')));
 const busyWorld=reviewWorld();(busyWorld.opportunities[2] as any).status='researching';
 const working=ui('#opportunities/review',busyWorld,{fixture:{...reviewFixture(),system:{activeJobs:['alta']}}});
 working.key('i');assert.doesNotMatch(working.markup(),/class="confirm"/);assert.ok(working.toasts().some(toast=>toast.includes('Hay un encargo en curso.')));
 assert.deepEqual([blocked.posts(),working.posts()],[[],[]]);
});

test('D abre el motivo de descarte, y al descartar la ficha siguiente ocupa su sitio con el foco',async()=>{
 const world=reviewWorld();
 const app=ui('#opportunities/review',world,{fixture:reviewFixture(),respond:(path:string)=>{if(path.endsWith('/dismiss')){const o:any=world.opportunities.find(item=>item.id==='media');o.status='dismissed';o.eligibility={canReopen:true};}return undefined;}});
 let focused:any=null;
 const card:any={dataset:{focusKey:'review:card'},disabled:false,focus:()=>{focused=card;}};
 app.elements.get('#view-content').querySelectorAll=(selector:string)=>selector==='[data-focus-key]'?[card]:[];
 app.key('j');assert.equal(reviewed(app),'media');assert.deepEqual(position(app),[2,3]);
 assert.equal(app.key('d'),true);
 assert.equal(app.elements.get('#opportunity-review-dialog').open,true);assert.equal(app.elements.get('#opportunity-review-title').textContent,'Descartar oportunidad');
 assert.deepEqual(app.posts(),[]);
 // With the dialog open the letters are text for its field, not shortcuts.
 assert.equal(app.key('j'),false);assert.equal(app.key('d'),false);assert.equal(reviewed(app),'media');
 focused=null;app.context.document.activeElement=app.context.document.body;
 await app.submit({reason:'Ya lo resuelve la app oficial'});
 assert.deepEqual(app.posts(),[{path:'/api/opportunities/media/dismiss',body:{reason:'Ya lo resuelve la app oficial'}}]);
 assert.equal(app.elements.get('#opportunity-review-dialog').open,false);
 // The decided card left the list: the one behind it is now second of two, and the focus is on it, not on the page.
 assert.equal(reviewed(app),'ultima');assert.deepEqual(position(app),[2,2]);assert.equal(focused,card);
 // Discarding the last one steps back instead of leaving an empty screen.
 const last:any=world.opportunities.find(item=>item.id==='ultima');last.status='dismissed';last.eligibility={canReopen:true};
 app.run('renderView()');assert.equal(reviewed(app),'alta');assert.deepEqual(position(app),[1,1]);
 // A card that cannot be dismissed ignores the key.
 const closed=ui('#opportunities/review',reviewWorld(),{fixture:reviewFixture()});
 closed.click({view:'opportunities',section:'list'});await closed.viewEvent('change',{id:'opportunity-status',value:'resolved'});closed.click({view:'opportunities',section:'review'});
 assert.equal(closed.key('d'),false);assert.equal(closed.elements.get('#opportunity-review-dialog').open,false);
});

// ---- Review round of 2026-11-14 ---------------------------------------------

// A control of the page as the panel sees it: it can take the focus and says so, and it is only in the page while
// the view in sight still paints it. A repaint that drops it leaves a detached node behind, as a browser does.
function keyed(owner:any,focusKey:string,seen:{focused:any}) {
 const item:any={dataset:{focusKey},disabled:false,focus:()=>{seen.focused=item;owner.context.document.activeElement=item;},scrollIntoView:()=>{},
  get isConnected(){return owner.markup().includes(`data-focus-key="${focusKey}"`);}};
 return item;
}

test('los filtros sobreviven a recargar la página, y un valor guardado que no toca se ignora',async()=>{
 const store=new Map<string,string>();
 const storage={getItem:(key:string)=>store.get(key)??null,setItem:(key:string,value:string)=>{store.set(key,String(value));}};
 const state=(app:any)=>JSON.parse(app.run('JSON.stringify([signalsState.clusterFilter,opportunityStatusFilter,opportunityOriginFilter,opportunityStageFilter,opportunityShowLow])'));
 const app=ui('#opportunities',reviewWorld(),{storage});
 assert.deepEqual(state(app),['play','active','all','all',false]);
 await app.viewEvent('change',{id:'opportunity-status',value:'resolved'});
 await app.viewEvent('change',{id:'opportunity-origin',value:'real'});
 await app.viewEvent('change',{id:'opportunity-stage',value:'researched'});
 await app.viewEvent('change',{id:'opportunity-low',checked:true});
 await app.viewEvent('input',{id:'mesa-query',value:'turnos'});app.run('renderView()');
 assert.deepEqual(JSON.parse(store.get('assay:filters')!),{cluster:'play',status:'resolved',origin:'real',stage:'researched',low:true,opportunityQuery:'turnos'});
 // A new page over the same session opens as it was left, in Oportunidades and in Señales.
 const restored=ui('#opportunities',reviewWorld(),{storage});
 assert.deepEqual(state(restored),['play','resolved','real','researched',true]);
 assert.match(restored.markup(),/id="mesa-query"[^>]+value="turnos"/);
 assert.match(restored.markup(),/<span class="mesa-filter-selection">Descartadas · Con informe · Señal real · Incluye prioridad baja<\/span>/);
 // Switching to the archive retains compatible filters, but there is no decision pending for a discarded opportunity.
 await app.viewEvent('change',{id:'opportunity-status',value:'active'});
 assert.deepEqual(state(app),['play','active','real','researched',true]);
 await app.viewEvent('change',{id:'opportunity-stage',value:'decision'});
 assert.match(app.markup(),/<option value="decision" selected>Por decidir<\/option>/);
 assert.doesNotMatch(app.markup(),/<input id="opportunity-low"/);
 await app.viewEvent('change',{id:'opportunity-status',value:'resolved'});
 assert.deepEqual(state(app),['play','resolved','real','all',true]);
 assert.doesNotMatch(app.markup(),/<option value="decision"/);
 await app.viewEvent('input',{id:'mesa-query',value:'sin coincidencias'});app.run('renderView()');
 assert.match(app.markup(),/<p class="section-empty">No hay oportunidades con esta selección\. .*Limpiar búsqueda/);
 await app.viewEvent('change',{id:'opportunity-stage',value:'decision'});
 assert.deepEqual(state(app),['play','resolved','real','all',true]);
 store.set('assay:filters',JSON.stringify({status:'resolved',origin:'real',stage:'decision',low:true,opportunityQuery:'turnos'}));
 assert.deepEqual(state(ui('#opportunities',reviewWorld(),{storage})),['play','resolved','real','all',true]);
 const seen={focused:null as any},summary=keyed(app,'opportunity-filters',seen);
 app.elements.get('#view-content').querySelectorAll=(selector:string)=>selector==='[data-focus-key]'?[summary]:[];
 app.click({action:'opportunities-reset-filters'});
 assert.deepEqual(state(app),['play','active','all','all',false]);
 assert.equal(seen.focused,summary);assert.match(app.markup(),/id="mesa-query"[^>]+value="sin coincidencias"/);
 assert.doesNotMatch(app.markup(),/opportunities-reset-filters/);
 app.click({action:'opportunities-clear-search'});
 assert.match(app.markup(),/id="mesa-query"[^>]+value=""/);assert.match(app.markup(),/data-opportunity-choice="alta"/);
 const signals=await signalsApp({storage});
 signals.click({clusterFilter:'defects'});
 assert.equal(JSON.parse(store.get('assay:filters')!).cluster,'defects');
 assert.match((await signalsApp({storage})).markup(),/aria-label="Etapa del problema, Prioridad baja,/);
 // What is stored is checked against what each filter may hold: anything else leaves the default.
 for(const stored of ['{"cluster":"needs"}','{"cluster":"<img src=x>","status":7,"origin":"__proto__","stage":"constructor","low":"sí"}','no es JSON','[1,2]','null','"texto"']){
  store.set('assay:filters',stored);
  const opened=ui('#opportunities',reviewWorld(),{storage});
  assert.deepEqual(state(opened),['play','active','all','all',false],stored);assert.doesNotMatch(opened.markup(),/<img|__proto__/);
 }
 // A browser that refuses the storage costs nothing but the memory.
 const refused=ui('#opportunities',reviewWorld(),{storage:{getItem:()=>{throw new Error('denegado');},setItem:()=>{throw new Error('denegado');}}});
 await refused.viewEvent('change',{id:'opportunity-status',value:'resolved'});assert.deepEqual(state(refused),['play','resolved','all','all',false]);
});

test('tras descartar en Mesa el foco pasa a la oportunidad siguiente y, si la lista queda vacía, al resumen de filtros',async()=>{
 const world=reviewWorld();
 const dismissOnServer=(path:string)=>{if(path.endsWith('/dismiss')){const o:any=world.opportunities.find(item=>path.includes(`/${item.id}/`));o.status='dismissed';o.eligibility={canReopen:true};}return undefined;};
 const app=ui('#opportunities',world,{fixture:reviewFixture(),respond:dismissOnServer});
 const seen={focused:null as any};
 const card=keyed(app,'review:card',seen),filters=keyed(app,'opportunity-filters',seen);
 app.elements.get('#view-content').querySelectorAll=(selector:string)=>selector==='[data-focus-key]'?[filters,...(reviewed(app)?[card]:[])]:[];
 const dismiss=async(id:string)=>{
  app.click({opportunityChoice:id});
  app.click({reviewDismiss:id});assert.equal(app.elements.get('#opportunity-review-dialog').open,true);
  // The case and its «Descartar» leave: the browser drops the focus on the page.
  seen.focused=null;app.context.document.activeElement=app.context.document.body;
  await app.submit({reason:'Ya lo resuelve la app oficial'});
 };
 // The list shows alta, media and ultima. The second one goes: the third takes its place and the focus.
 await dismiss('media');assert.equal(seen.focused,card);assert.equal(reviewed(app),'ultima');
 // The last of the list goes: the one before it gets the focus.
 await dismiss('ultima');assert.equal(seen.focused,card);assert.equal(reviewed(app),'alta');
 // Nothing left to list: the focus goes to the filter that says so.
 await dismiss('alta');assert.equal(seen.focused,filters);
 assert.match(app.markup(),/Solo hay oportunidades de prioridad baja\./);
 // A focus the owner moved elsewhere while the request ran is left where it is.
 const other=reviewWorld(),again=ui('#opportunities',other,{fixture:reviewFixture(),respond:(path:string)=>{if(path.endsWith('/dismiss')){const o:any=other.opportunities.find(item=>item.id==='media');o.status='dismissed';}return undefined;}});
 const elsewhere={focused:null as any},field=keyed(again,'opportunity-stage',elsewhere);
 again.elements.get('#view-content').querySelectorAll=(selector:string)=>selector==='[data-focus-key]'?[keyed(again,'opportunity-row:ultima',elsewhere)]:[];
 again.click({reviewDismiss:'media'});again.context.document.activeElement=field;
 await again.submit({reason:'Ya lo resuelve la app oficial'});
 assert.equal(elsewhere.focused,null);
});

test('tras promover, reintentar, borrar un nicho, liberar una reserva o pausar, el foco va a un control estable y no a la página',async()=>{
 const seen={focused:null as any};
 // «Promover» is replaced by «Ver ficha».
 const world=createWorld(0),linked=signalsReply();linked.clusters[0].opportunityId='signal-1';
 const app=await signalsApp({signals:signalsReply(),respond:(path:string)=>path.endsWith('/promote')?{...linked,opportunityId:'signal-1'}:undefined},world);
 const promote=keyed(app,`cluster-promote:${CLUSTER_ID}`,seen),open=keyed(app,`cluster-open:${CLUSTER_ID}`,seen);
 app.elements.get('#view-content').querySelectorAll=(selector:string)=>selector==='[data-focus-key]'?[app.markup().includes('data-cluster-promote')?promote:open]:[];
 world.opportunities=[signalCard()];app.context.document.activeElement=promote;
 let done=app.run(`promoteCluster('${CLUSTER_ID}')`);app.context.document.activeElement=app.context.document.body;await done;
 assert.match(app.markup(),/data-open-opportunity="signal-1"/);assert.equal(seen.focused,open);
 // Pressed with the pointer, with the focus elsewhere, it moves nothing.
 const pointer=await signalsApp({signals:signalsReply(),respond:(path:string)=>path.endsWith('/promote')?{...linked,opportunityId:'signal-1'}:undefined});
 seen.focused=null;pointer.elements.get('#view-content').querySelectorAll=(selector:string)=>selector==='[data-focus-key]'?[keyed(pointer,`cluster-open:${CLUSTER_ID}`,seen)]:[];
 await pointer.run(`promoteCluster('${CLUSTER_ID}')`);assert.equal(seen.focused,null);

 // The notice of failed items leaves with its button: the focus goes to the search it was about.
 const retried={...signalsReply(),retried:2,message:'2 ítems vuelven a estar pendientes de análisis.'};
 const failing=await signalsApp({signals:signalsReply({errorItems:2}),respond:(path:string)=>path==='/api/signals/items/retry'?retried:undefined});
 const retry=keyed(failing,'signals-retry-errors',seen),search=keyed(failing,'signals-run',seen);
 failing.elements.get('#view-content').querySelectorAll=(selector:string)=>selector==='[data-focus-key]'?[search]:[];
 failing.context.document.activeElement=retry;seen.focused=null;
 done=failing.run('retrySignalErrors()');failing.context.document.activeElement=failing.context.document.body;await done;
 assert.doesNotMatch(failing.markup(),/signals-error-note/);assert.equal(seen.focused,search);

 // A deleted niche takes its row with it: the focus stays in the panel, on «Nuevo nicho».
 const niches=await signalsApp({respond:(path:string)=>path.endsWith('/delete')?signalsReply({niches:[]}):undefined});
 const add=keyed(niches,'niche-new',seen);
 niches.elements.get('#view-content').querySelectorAll=(selector:string)=>selector==='[data-focus-key]'?[add]:[];
 niches.click({nicheDelete:'turnos'});niches.context.document.activeElement=niches.context.document.body;seen.focused=null;
 await niches.submitForm('#niche-delete-form',{});
 assert.equal(niches.elements.get('#niche-delete-dialog').open,false);assert.equal(seen.focused,add);

 // A released reservation leaves the list: the heading of its section takes the focus, or the deposit's after the last one.
 const reservation=(id:string)=>({id,category:'research',purpose:'Investigar: ficha',maxUsd:2.35,cause:'connection_error',createdAt:'2026-11-13T10:00:00.000Z'});
 let left=[reservation('r-2')];
 const budget=ui('#budget',createWorld(0),{fixture:{budget:{uncertainReservations:[reservation('r-1'),reservation('r-2')]}},respond:(path:string)=>path.endsWith('/release')?{world:createWorld(0),budget:{uncertainReservations:left},connection:{},system:{}}:undefined});
 const section=keyed(budget,'uncertain-title',seen),deposit=keyed(budget,'deposits-title',seen);
 budget.elements.get('#view-content').querySelectorAll=(selector:string)=>selector==='[data-focus-key]'?[deposit,...(budget.markup().includes('id="uncertain-title"')?[section]:[])]:[];
 const release=async(id:string)=>{budget.click({releaseReservation:id});budget.context.document.activeElement=budget.context.document.body;seen.focused=null;await budget.submitForm('#reservation-form',{decision:'release',reason:'No hay cargo en la consola.'});};
 await release('r-1');assert.equal(seen.focused,section);
 left=[];await release('r-2');assert.doesNotMatch(budget.markup(),/uncertain-title/);assert.equal(seen.focused,deposit);
 assert.match(budget.markup(),/<h2 id="deposits-title" tabindex="-1" data-focus-key="deposits-title">Presupuesto del ciclo<\/h2>/);

 // «Pausar» is disabled while its request runs and drops the focus: it gets it back.
 const bar=ui('#overview');let back=false;
 const pause={id:'pause-button',dataset:{},focus:()=>{back=true;}};
 bar.context.document.activeElement=pause;bar.click({action:'pause'});bar.context.document.activeElement=bar.context.document.body;
 await tick();await tick();
 assert.equal(back,true);
});

test('cerrar el perfil tras un repintado devuelve el foco al control que lo abrió, buscado por su clave',()=>{
 const app=ui('#residents');
 const seen={focused:null as any},row=keyed(app,'resident:lucia',seen);
 app.elements.get('#view-content').querySelectorAll=(selector:string)=>selector==='[data-focus-key]'?[row]:[];
 // The row that opened the profile was replaced by a poll: its node is gone, its key is not.
 app.click({resident:'lucia',focusKey:'resident:lucia'});
 assert.equal(app.run('selectedResident'),'lucia');assert.equal(seen.focused,null);
 app.click({action:'close-resident'});
 assert.equal(app.run('selectedResident'),null);assert.equal(seen.focused,row);
 // With no profile open, closing moves nothing: a change of route does not pull the focus back to an old row.
 seen.focused=null;app.click({action:'close-resident'});app.click({view:'conversations'});
 assert.equal(seen.focused,null);
});

test('el barrio habla en español y no se repite: «Mentores», la actividad sin su origen habitual y encabezados sin saltos',()=>{
 const world:any=createWorld(0);
 world.councilMentors=[{id:'socrates',name:`Sócrates ${HOSTILE}`,role:'Pregunta hasta dar con la contradicción',inspiration:'Diálogos',method:'Mayéutica',biases:['No da respuestas']}];
 const app=ui('#residents/council',world);
 assert.equal(app.elements.get('#page-title').textContent,'Mentores');
 assert.doesNotMatch(app.markup(),/residents-tab:|id="resident-search"/);
 assert.doesNotMatch(app.markup(),/Council|Consejer/);
 // Each mentor is a heading right under the title of the page, and its fold keeps its place through a repaint.
 assert.match(app.markup(),/<li class="council-mentor"><h2>Sócrates &lt;img src=x onerror=alert\(1\)&gt;<\/h2>/);assert.doesNotMatch(app.markup(),/<img|<h3/);
 assert.match(app.markup(),/<details class="fold" data-evidence="mentor:socrates"><summary data-focus-key="mentor:socrates">Método y límites<svg aria-hidden="true"><\/svg><\/summary>/);
 app.click({resident:'lucia'});assert.doesNotMatch(app.elements.get('#resident-detail').innerHTML,/Council/);
 const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
 assert.match(html,/href="#residents\/council" data-view="residents" data-section="council">Mentores<\/a>/);
 assert.doesNotMatch(html,/Council|Objetivo|efectivos/);assert.match(html,/<label for="speed-select">Velocidad<\/label>/);
 // Intervention starts at the title field. General settings starts on its heading for any opened section.
 assert.match(html,/<input id="intervention-name" name="title" required maxlength="180" autofocus>/);
 assert.match(html,/<h2 id="settings-title" tabindex="-1" autofocus>Configuración<\/h2>/);
 assert.match(html,/<input type="password" id="api-key" name="apiKey" autocomplete="new-password" spellcheck="false" aria-describedby="key-help">/);
 assert.match(html,/id="billing-help">A las 00:00 UTC\./);
 app.click({action:'settings'});assert.equal(app.elements.get('#billing-help').textContent,'A las 00:00 UTC.');
 app.run("$('#billing-day').value='31';updateBillingFields();");
 assert.equal(app.elements.get('#billing-help').textContent,'A las 00:00 UTC. En meses más cortos, el último día.');

 // Ordinary life comes from one engine: a row names its origin only when it is something else.
 const busy:any=createWorld(0);busy.mode='claude';
 const event=(id:string,source:string,offset:number)=>({id,simTime:busy.simTime+offset,realTime:0,title:`Suceso ${id}`,description:'',source,agentIds:['lucia'],kind:'action'});
 busy.events=[event('a','claude',3),event('b','intervention',2),event('c','local',1),event('d','claude',0)];
 const activity=ui('#conversations',busy);
 const origins=()=>[...activity.markup().matchAll(/<span class="activity-source">([^<]*)<\/span>/g)].map(match=>match[1]);
 assert.deepEqual(origins(),['Intervención','Vida cotidiana']);
 // The legacy event key 'claude' is shared by all providers. It does not identify the model used at the time.
 activity.run("snapshot.world.mode='local';renderView();");assert.deepEqual(origins(),['Modelo','Intervención','Modelo']);
 // The log has its own heading between the title of the page and its entries; the tab in view says so to a screen reader.
 assert.match(activity.markup(),/<h2 class="sr-only">Registro<\/h2><ol class="activity-list full-timeline">/);
 assert.match(activity.markup(),/data-focus-key="activity-tab:all" aria-current="page">Toda<\/a>/);
 activity.click({view:'conversations',section:'talks'});
 assert.match(activity.markup(),/data-focus-key="activity-tab:talks" aria-current="page">Conversaciones<\/a>/);assert.equal((activity.markup().match(/aria-current="page"/g)||[]).length,1);
 assert.match(ui('#residents').markup(),/<h2 class="sr-only">Personas<\/h2><div class="resident-head" aria-hidden="true">/);
});

test('la hoja de estilos sostiene las correcciones: foco a salvo de la navegación inferior, fila de acciones que salta de línea y lectura a su medida',()=>{
 const css=readFileSync(new URL('../public/styles.css',import.meta.url),'utf8');
 // Whatever takes the focus under the fixed bottom navigation is scrolled clear of it, with a key or without.
 const narrow=css.slice(css.indexOf('@media (max-width: 880px)'),css.indexOf('@media (max-width: 720px)'));
 assert.match(narrow,/--rail-bottom-space:[^;]+env\(safe-area-inset-bottom\)/);
 assert.match(narrow,/html \{ scroll-padding-bottom: calc\(var\(--rail-bottom-space\) \+ var\(--s-4\)\); \}/);
 assert.match(narrow,/\.rail-nav \{\s*position: fixed;/);assert.doesNotMatch(css,/scroll-margin-bottom/);
 // The row of the search wraps instead of pushing the page wide, and what it holds can shrink with it.
 assert.match(css,/\.runbar \{ display: grid; grid-template-columns: minmax\(0, 1fr\);/);
 assert.match(css,/\.run-action \{ position: relative; display: flex; flex-wrap: wrap;[^}]*min-width: 0;[^}]*\}/);
 assert.match(css,/\.run-plan \{[^}]*min-width: 0;/);assert.doesNotMatch(css,/\.run-controls \.spacer/);
 assert.match(css,/\.resident-head, \.resident-row \{ display: grid; grid-template-columns: 28px minmax\(0, 1\.2fr\) minmax\(0, 1fr\) minmax\(0, 1fr\) 16px;/);
 // Long reading: a body of 15 to 16 px, a subtitle as large as the body and a section title a clear step above.
 const rem=(name:string)=>Number(new RegExp(`--${name}: ([\\d.]+)rem;`).exec(css)![1]);
 assert.ok(rem('t-lectura')>=.9375&&rem('t-lectura')<=1);assert.ok(rem('t-lectura-titulo')/rem('t-lectura')>=1.15);
 assert.ok(rem('t-lectura')>rem('t-4'));
 const measure=Number(/--medida: (\d+)ch;/.exec(css)![1]);assert.ok(measure>=50&&measure<=62,String(measure));
 assert.match(css,/\.reading-column \{[^}]*max-width: var\(--medida\);/);
 assert.match(css,/\.reading \{ font-size: var\(--t-lectura\);/);
 assert.match(css,/\.reading h3 \{[^}]*font-size: var\(--t-lectura-titulo\);/);
 assert.match(css,/\.reading h4 \{ margin: var\(--s-5\) 0 var\(--s-1\); font-size: var\(--t-lectura\); font-weight: 600;/);
 assert.doesNotMatch(css,/\.reading h3 ~ h3 \{[^}]*font-size/);
 // Imported evidence and titles can wrap on narrow screens.
 const desk=readFileSync(new URL('../public/mesa-opportunities.css',import.meta.url),'utf8');
 assert.match(desk,/\.mesa-queue, \.mesa-case \{ min-width: 0; \}/);
 assert.match(desk,/\.mesa-case \{[^}]*overflow-wrap: anywhere;/);
 assert.match(css,/\.signal-quote blockquote \{[^}]*overflow-wrap: anywhere;/);
 assert.match(css,/\.dialog-heading h2 \{[^}]*overflow-wrap: anywhere;/);
 // The kind of an intervention is one joined control, like the filters.
 assert.match(css,/\.type-options \{ display: inline-flex;[^}]*border: 1px solid var\(--borde\);/);assert.match(css,/\.type-options label \+ label \{ border-left: 1px solid var\(--borde\); \}/);
 // On the map, the name of a house that has the focus comes above the labels of the people in it.
 const map=readFileSync(new URL('../public/neighborhood3d.css',import.meta.url),'utf8');
 assert.match(map,/\.neighborhood3d-place\[data-home\]:hover,\.neighborhood3d-place\[data-home\]:focus-visible \{z-index:3000;/);
 assert.match(map,/\.neighborhood3d-person:hover \.person-rest,\.neighborhood3d-person:focus-visible \.person-rest \{display:inline;\}/);
 assert.doesNotMatch(readFileSync(new URL('../public/neighborhood3d.js',import.meta.url),'utf8'),/PCFSoftShadowMap/);
});

// ---- Third version of the rules (2026-11-15): who can solve it, proof of demand, Reddit and the old names ----

const OWNER_ONLY_SENTENCE='La investigación concluye que solo lo arregla su dueño: un producto independiente no lo quita.';
const OTHER_BLOCK_SENTENCE='La investigación no recomienda explorar: hay una solución existente o falta evidencia.';

test('corregir quién puede resolverlo envía «solver», dice a qué grupo pasa el problema y «Prioridad baja» lo desglosa',async()=>{
 const stored=natureReply([needCluster({captive:true})]);
 const owned=needCluster({captive:true,solver:'owner_only',natureSource:'owner',natureReason:'',researchPriority:'low'});
 const corrected=natureReply([owned],{classificationPlan:reviewPlan({pending:0,manual:1,all:0}),clusterTotals:{all:1,needs:0,defects:1,ownerOnly:1,solverPending:0}});
 const options:any={signals:stored,respond:(path:string)=>path.endsWith('/nature')?{...corrected,cluster:corrected.clusters[0]}:undefined};
 const app=await signalsApp(options);
 // Nobody has decided yet: no mark on the row, and «Reclasificar» says the new rules still have to pass over it.
 assert.doesNotMatch(app.markup(),/nature-tag solver/);assert.match(app.markup(),/Se conservan tus correcciones.*1 problema · Estimación .*Sin categoría o responsable.*Clasificar pendientes/s);
 assert.match(app.markup(),new RegExp(`<select id="solver-select-${CLUSTER_ID}" data-nature-solver="${CLUSTER_ID}"[^>]*><option value="" selected>Sin decidir</option>`));

 // The choice lives in state like the rest of the correction, and the tag keeps showing what is stored.
 await app.viewEvent('change',{dataset:{natureSolver:CLUSTER_ID},value:'owner_only'});
 await app.run('loadSignals()');app.run('renderView()');
 assert.match(app.markup(),/<option value="owner_only" selected>Solo lo arregla su dueño<\/option>/);assert.match(app.markup(),/<p class="panel-note">Cambio sin guardar<\/p>/);
 assert.doesNotMatch(app.markup(),/nature-tag solver/);assert.equal(app.posts().length,0);
 // «Sin decidir» is a choice too: it undoes the one above and leaves nothing pending.
 await app.viewEvent('change',{dataset:{natureSolver:CLUSTER_ID},value:''});
 assert.match(app.markup(),/<option value="" selected>Sin decidir<\/option>/);assert.doesNotMatch(app.markup(),/Cambio sin guardar/);
 await app.viewEvent('change',{dataset:{natureSolver:CLUSTER_ID},value:'owner_only'});

 app.click({natureSave:CLUSTER_ID});await tick();await tick();
 assert.deepEqual(app.posts(),[{path:`/api/signals/clusters/${CLUSTER_ID}/nature`,body:{nature:'unmet_need',captive:true,solver:'owner_only'}}]);
 // A need nobody else can fix is out of reach: the toast names the group, and the list in view no longer shows it.
 assert.ok(app.toasts().some(item=>item.includes('Clasificación guardada. El problema pasa a «Prioridad baja»: solo lo arregla su dueño.')));
 assert.match(app.markup(),/1 corrección manual protegida.*data-action="signals-reclassify"[^>]* disabled>/s);
 assert.deepEqual(clusterTitles(app.markup()),[]);
 assert.match(app.markup(),/Nada en juego: ningún problema tiene una oportunidad activa ni reúne 3 orígenes\. Hay 1 en «Prioridad baja»\./);
 app.click({clusterFilter:'defects'});
 assert.deepEqual(clusterTitles(app.markup()),['Coordinar turnos entre varios']);
 assert.match(app.markup(),/<span class="nature-tag unmet_need">.*Necesidad sin cubrir<\/span><span class="nature-tag solver owner_only">.*Solo lo arregla su dueño<\/span><span class="nature-tag captive">.*Sin alternativa posible<\/span>/s);
 assert.match(app.markup(),/<p class="panel-note filter-breakdown" id="signals-low-priority">Solo lo arregla su dueño<\/p>/);
 assert.match(app.markup(),/Solo lo arregla su dueño: no pasa solo a Oportunidades\. Puedes promoverlo tú\./);
 assert.doesNotMatch(app.markup(),/por las reglas nuevas/);

 // Correcting something else on a problem that stays in its group says so instead of claiming it moved.
 options.respond=(path:string)=>path.endsWith('/nature')?{...corrected,cluster:corrected.clusters[0]}:undefined;
 await app.viewEvent('change',{dataset:{natureCaptive:CLUSTER_ID},checked:false});
 app.click({natureSave:CLUSTER_ID});await tick();await tick();
 assert.deepEqual(app.posts()[1].body,{nature:'unmet_need',captive:false,solver:'owner_only'});
 assert.ok(app.toasts().some(item=>item.includes('Clasificación guardada. El problema queda en «Prioridad baja»: solo lo arregla su dueño.')));
});

test('Configuración muestra una máscara visual y elige modelos del catálogo de la clave',async()=>{
 const models=[
  {id:'claude-haiku-5-5',name:'Claude Haiku 5.5',supported:true},
  {id:'claude-sonnet-5-5',name:'Claude Sonnet 5.5',supported:true},
  {id:'modelo-sin-tarifa',name:'Modelo sin tarifa',supported:false},
 ];
 const respond=(path:string)=>path==='/api/settings/models'?{models}:undefined;
 const firstTime=ui('#signals',createWorld(0),{respond});
 firstTime.click({action:'settings'});
 assert.equal(firstTime.elements.get('#api-key').placeholder,'');
 assert.equal(firstTime.elements.get('#load-models').disabled,true);
 assert.equal(firstTime.elements.get('#life-model').disabled,true);
 assert.deepEqual(firstTime.posts(),[]);

 const app=ui('#signals',createWorld(0),{fixture:readyFixture(),respond});
 app.click({action:'settings'});
 const key=app.elements.get('#api-key');
 const life=app.elements.get('#life-model'),research=app.elements.get('#research-model');
 assert.deepEqual([key.value,key.placeholder],['','••••••••']);
 await app.run('modelCatalog.pending');
 assert.deepEqual(app.posts(),[{path:'/api/settings/models',body:{}}]);
 assert.equal(life.disabled,false);
 assert.match(life.innerHTML,/<option value="claude-haiku-5-5">Claude Haiku 5\.5<\/option>/);
 assert.match(research.innerHTML,/<optgroup label="No compatibles con Assay" disabled><option value="modelo-sin-tarifa">/);

 const submit={disabled:false};app.elements.get('#settings-form').querySelector=()=>submit;
 const base={billingMode:'monthly',billingDay:'16',life:'55',research:'20',margin:'10',pilotEnabled:'on'};
 await app.submitForm('#settings-form',{...base,apiKey:key.value,lifeModel:life.value,researchModel:research.value});
 const saved=()=>app.posts().filter(post=>post.path==='/api/settings').map(post=>post.body);
 assert.equal(saved().length,1);
 assert.equal(Object.hasOwn(saved()[0],'apiKey'),false);

 app.click({action:'settings'});
 await app.run('modelCatalog.pending');
 key.value='  test-model-key-only  ';
 for(const handler of key.listeners.input)handler({});
 assert.equal(life.disabled,true);
 await app.submitForm('#settings-form',{...base,apiKey:key.value});
 assert.deepEqual(app.posts().at(-2),{path:'/api/settings/models',body:{apiKey:'test-model-key-only'}});
 assert.equal(saved()[1].apiKey,'test-model-key-only');
 assert.equal(saved()[1].lifeModel,'claude-haiku-5-5');
 assert.equal(saved()[1].researchModel,'claude-sonnet-5-5');
 assert.equal(key.value,'');
});

test('Reddit sin credenciales lleva a Configuración, que las guarda sin devolverlas y dice si están configuradas',async()=>{
 const free={available:true,reason:null};
 const reason='Faltan el identificador y el secreto de tu aplicación de Reddit.';
 const app=await signalsApp({signals:signalsReply({sources:{app_store:free,hacker_news:free,web_scout:free,reddit:{available:false,reason},manual:free}}),fixture:readyFixture()});
 assert.match(app.markup(),/data-run-source="reddit"[^>]* disabled><span>Reddit<small>Faltan el identificador y el secreto de tu aplicación de Reddit\.<\/small>/);
 assert.match(app.markup(),/<button class="text-button" data-action="settings" data-settings-focus="reddit" data-focus-key="run-source:reddit:settings">Abrir configuración<\/button>/);
 // A source that cannot run is never sent, even though the panel starts with every source marked.
 app.click({action:'signals-run'});await tick();
 assert.deepEqual(app.posts(),[{path:'/api/signals/run',body:{sources:['app_store','hacker_news','web_scout'],autoResearch:0}}]);

 // The link opens the dialog on the fields of Reddit, not on the key of Claude.
 let focused=0;
 const identifier=app.context.document.querySelector('#reddit-client-id'),secret=app.context.document.querySelector('#reddit-client-secret');
 identifier.focus=()=>{focused++;};identifier.value='resto';secret.value='resto';
 app.click({action:'settings',settingsFocus:'reddit'});
 assert.equal(app.elements.get('#settings-dialog').open,true);assert.equal(focused,1);
 assert.equal(app.elements.get('#reddit-state').textContent,'Sin configurar');
 assert.deepEqual([identifier.value,secret.value,identifier.placeholder,secret.placeholder],['','','','']);
 assert.equal(app.elements.get('#reddit-help').textContent,'Aplicación de tipo «script» en reddit.com/prefs/apps.');
 assert.equal(app.elements.get('#reddit-clear-option').hidden,true);
 app.click({closeDialog:'settings-dialog'});app.click({action:'settings'});assert.equal(focused,1);

 const form=app.elements.get('#settings-form'),submit={disabled:false};form.querySelector=()=>submit;
 const base={billingMode:'monthly',billingDay:'16',life:'55',research:'20',margin:'10',lifeModel:'claude-haiku-5-5',researchModel:'claude-sonnet-5-5',pilotEnabled:'on'};
 const sent=()=>app.posts().filter(post=>post.path==='/api/settings').map(post=>post.body);
 // Empty fields keep what is saved: nothing about Reddit travels.
 await app.submitForm('#settings-form',{...base,redditClientId:'  ',redditClientSecret:''});
 assert.equal(sent().length,1);for(const key of ['redditClientId','redditClientSecret','redditClear'])assert.equal(Object.hasOwn(sent()[0],key),false,key);
 await app.submitForm('#settings-form',{...base,redditClientId:' abcDEF123456 ',redditClientSecret:' s3cr3t-value '});
 assert.deepEqual([sent()[1].redditClientId,sent()[1].redditClientSecret,Object.hasOwn(sent()[1],'redditClear')],['abcDEF123456','s3cr3t-value',false]);
 // What was typed does not stay in the page once it is saved.
 assert.deepEqual([identifier.value,secret.value],['','']);
 await app.submitForm('#settings-form',{...base,redditClear:'on'});
 assert.equal(sent()[2].redditClear,true);assert.equal(Object.hasOwn(sent()[2],'redditClientId'),false);

 // With credentials saved the server only says so: the fields stay empty and offer to keep or to delete them.
 const ready=readyFixture();
 const configured=ui('#signals',createWorld(0),{fixture:{...ready,connection:{...ready.connection,redditConfigured:true}}});
 configured.click({action:'settings'});
 assert.equal(configured.elements.get('#reddit-state').textContent,'Configurado');
 assert.deepEqual([configured.elements.get('#reddit-client-id').value,configured.elements.get('#reddit-client-id').placeholder,configured.elements.get('#reddit-client-secret').placeholder],['','Guardado','Guardado']);
 assert.equal(configured.elements.get('#reddit-help').textContent,'Aplicación de tipo «script» en reddit.com/prefs/apps. En blanco, se conservan.');
 assert.equal(configured.elements.get('#reddit-clear-option').hidden,false);assert.equal(configured.elements.get('#reddit-clear').checked,false);

 const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
 assert.match(html,/id="settings-reddit" role="tabpanel"[^>]*>\s*<div class="settings-fields">\s*<span class="status-chip" id="reddit-state">Sin configurar<\/span>/);
 assert.match(html,/<label class="form-label" for="reddit-client-id">Identificador de la aplicación<\/label><input id="reddit-client-id" name="redditClientId" maxlength="200" autocomplete="off"/);
 assert.match(html,/<label class="form-label" for="reddit-client-secret">Secreto de la aplicación<\/label><input type="password" id="reddit-client-secret" name="redditClientSecret" maxlength="200" autocomplete="new-password"/);
 // Neither field ever carries a stored value in the page.
 assert.doesNotMatch(html,/id="reddit-client-(?:id|secret)"[^>]*\svalue=/);
});

test('Configuración dice cómo se busca en Reddit: por Chrome pliega los campos de la aplicación, y sin nada dice qué instalar',async()=>{
 const ready=readyFixture();
 const open=(connection:Record<string,unknown>,focus?:string)=>{
  const app=ui('#signals',createWorld(0),{fixture:{...ready,connection:{...ready.connection,...connection}}});
  app.click(focus?{action:'settings',settingsFocus:focus}:{action:'settings'});
  const get=(id:string)=>app.elements.get(id);
  return {state:get('#reddit-state').textContent,line:get('#reddit-via').hidden?null:get('#reddit-via').textContent,fields:get('#reddit-app').open,help:get('#reddit-help').textContent,clear:!get('#reddit-clear-option').hidden};
 };
 // Through the owner's Chrome: one line, and the credentials of an application folded away as the other option.
 assert.deepEqual(open({redditConfigured:false,redditVia:'opencli'}),{state:'Por Chrome',line:'Busca con tu sesión de Reddit en Chrome. Necesita Chrome abierto.',fields:false,
  help:'Aplicación de tipo «script» en reddit.com/prefs/apps.',clear:false});
 // A link that asks for the fields of Reddit finds them open.
 assert.equal(open({redditConfigured:false,redditVia:'opencli'},'reddit').fields,true);
 // With the owner's own application nothing is said about Chrome, installed or not.
 assert.deepEqual(open({redditConfigured:true,redditVia:'oauth'}),{state:'Configurado',line:null,fields:true,
  help:'Aplicación de tipo «script» en reddit.com/prefs/apps. En blanco, se conservan.',clear:true});
 // Neither way in: what to install, and the fields in sight.
 assert.deepEqual(open({redditConfigured:false,redditVia:null}),{state:'Sin configurar',line:'Instala OpenCLI y su extensión de Chrome o configura una aplicación de Reddit.',fields:true,
  help:'Aplicación de tipo «script» en reddit.com/prefs/apps.',clear:false});
 // A process from before this choice says nothing about it: the section reads as it always did.
 assert.deepEqual(open({redditConfigured:false}),{state:'Sin configurar',line:null,fields:true,help:'Aplicación de tipo «script» en reddit.com/prefs/apps.',clear:false});

 const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
 assert.match(html,/<section class="settings-section" id="settings-reddit" role="tabpanel" aria-labelledby="settings-tab-reddit"[^>]*>\s*<div class="settings-fields">\s*<span class="status-chip" id="reddit-state">[^<]*<\/span>\s*<p class="field-help" id="reddit-via" hidden>/);
 assert.match(html,/<details class="fold reddit-app" id="reddit-app" open><summary>Usar una aplicación de Reddit<span data-icon="chevron"><\/span><\/summary>\s*<div class="form-grid">/);
 // The fields, their help and the box that deletes them all live inside the fold.
 const redditForm=html.match(/<details class="fold reddit-app" id="reddit-app" open>(.*?)<\/details>/s)![1];
 for(const field of ['reddit-client-id','reddit-client-secret','reddit-help','reddit-clear'])assert.match(redditForm,new RegExp(`id="${field}"`));
 assert.doesNotMatch(html.slice(html.indexOf('id="settings-dialog"'),html.indexOf('id="niche-dialog"')),/opencli|oauth|transporte|backend/);
});

test('el formulario de nicho carga y envía las consultas de Reddit junto a las de Hacker News y la web',async()=>{
 const reply=signalsReply();reply.niches[0].redditQueries=['subreddit:spain cuadrante turnos','"alguna app para" turnos'];
 const app=await signalsApp({signals:reply});
 app.click({nicheEdit:'turnos'});
 assert.equal(app.elements.get('#niche-reddit').value,'subreddit:spain cuadrante turnos\n"alguna app para" turnos');
 await app.submitForm('#niche-form',{name:'Turnos',description:'',language:'es',country:'es',appStoreTerms:'turnos',hnQueries:'',redditQueries:'subreddit:spain cuadrante turnos\n"hay alguna app que" turnos',webQueries:'cuadrante turnos quejas',appStoreIds:'',enabled:'on'});
 assert.deepEqual(app.posts()[0].body.redditQueries,['subreddit:spain cuadrante turnos','"hay alguna app que" turnos']);
 // A niche from before the source opens with the field empty.
 app.click({nicheEdit:'autonomos'});assert.equal(app.elements.get('#niche-reddit').value,'');
 const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
 assert.match(html,/<label class="form-label" for="niche-hn">Consultas de Hacker News<\/label><textarea id="niche-hn"[^>]*><\/textarea><label class="form-label" for="niche-stack">Consultas de Stack Exchange<\/label><textarea id="niche-stack" name="stackQueries" rows="3" spellcheck="false" aria-describedby="niche-lines-help niche-stack-help"><\/textarea><p class="field-help" id="niche-stack-help">[^<]+<\/p><label class="form-label" for="niche-reddit">Consultas de Reddit<\/label><textarea id="niche-reddit" name="redditQueries" rows="3" spellcheck="false" aria-describedby="niche-lines-help niche-reddit-help"><\/textarea><p class="field-help" id="niche-reddit-help">[^<]+<\/p><label class="form-label" for="niche-web">Consultas web<\/label>/);
});

test('una ficha muestra la prueba de demanda de su problema y, si el informe dice que no es abordable, lo dice una sola vez',async()=>{
 const research={summary:'El fallo está en el sistema de citas.',recommendation:'insufficient_evidence',sources:[{title:'Fuente',url:'https://example.org/citas'}],addressable:false,addressableReason:`Las citas las abre la Seguridad Social ${HOSTILE}`,exploreWithheld:true};
 const blocked={...signalCard().eligibility,canInvestigate:true,ideaBlockedReason:OWNER_ONLY_SENTENCE,prototypeBlockedReason:OWNER_ONLY_SENTENCE};
 const world=createWorld(0);
 world.opportunities=[
  signalCard({id:'signal-1',status:'observing',research,eligibility:blocked,signalNature:'unmet_need',captive:true,solver:'owner_only',researchPriority:'medium'}),
  signalCard({id:'signal-2',title:'Otra ficha',clusterId:OTHER_CLUSTER_ID,status:'observing',research:{summary:'Ya hay quien lo resuelve.',recommendation:'resolved',sources:[{title:'Fuente',url:'https://example.org/otra'}]},
   eligibility:{...signalCard().eligibility,ideaBlockedReason:OTHER_BLOCK_SENTENCE,prototypeBlockedReason:OTHER_BLOCK_SENTENCE},signalNature:'missing_feature',captive:false,solver:'third_party',researchPriority:'medium'}),
 ];
 const signals=natureReply([needCluster({opportunityId:'signal-1',requestCount:2,workaroundCount:1}),defectCluster({nature:'missing_feature',researchPriority:'medium',requestCount:0,workaroundCount:0})]);
 const app=ui('#opportunities',world,{fixture:readyFixture(),signals});
 const rowOf=(id:string)=>{app.click({opportunityChoice:id});return app.markup().split('<article class="mesa-case"')[1]||'';};
 // Who can solve it travels with the card; the proof of demand belongs to its problem and waits for the signals.
 assert.match(rowOf('signal-1'),/<span class="nature-tag solver owner_only">.*Solo lo arregla su dueño<\/span>/s);
 assert.match(rowOf('signal-2'),/<span class="nature-tag solver third_party">.*Abordable<\/span>/s);
 assert.doesNotMatch(app.markup(),/class="demand"/);assert.equal(app.requests.length,0);
 // The list reads them once, on its own, and asks nothing else.
 app.run('loadDemand()');await app.signalRead();app.run('loadDemand()');await app.signalRead();
 assert.deepEqual(app.requests.map(request=>[request.method||'GET',request.path]),[['GET','/api/signals']]);
 assert.match(rowOf('signal-1'),/<span class="demand">2 piden una herramienta · 1 con apaño propio<\/span>/);
 assert.doesNotMatch(rowOf('signal-2'),/class="demand"/);

 // The conclusion and its reason are said once; the stages it blocks point at it instead of repeating the sentence.
 const said=(markup:string)=>(markup.match(/El informe indica que solo lo arregla su dueño/gi)||[]).length;
 assert.equal(said(rowOf('signal-1')),1);
 // One wording for it everywhere: the mark of the problem and the notice of the report say «solo lo arregla su dueño».
 assert.doesNotMatch(app.markup(),/lo puede resolver su dueño/i);
 assert.match(rowOf('signal-1'),/<p class="panel-note owner-only-note" id="addressable-note:signal-1">.*<strong>El informe indica que solo lo arregla su dueño<\/strong> · Las citas las abre la Seguridad Social &lt;img src=x onerror=alert\(1\)&gt; · Exploración desaconsejada<\/span><\/p>/s);
 assert.doesNotMatch(app.markup(),/un producto independiente no lo quita/);assert.doesNotMatch(app.markup(),/<img/);
 // The notice comes before the stages it blocks at any width: first in the detail, above both columns.
 assert.match(rowOf('signal-1'),/role="tablist".*class="mesa-case-tools">.*?<p[^>]*id="addressable-note:signal-1".*?<\/p>/s);
 assert.ok(rowOf('signal-1').indexOf('id="addressable-note:signal-1"')<rowOf('signal-1').indexOf('data-idea="signal-1"'));
 assert.match(rowOf('signal-1'),/<button class="button  " data-idea="signal-1" data-focus-key="idea:signal-1" aria-describedby="addressable-note:signal-1" disabled>/);
 assert.match(rowOf('signal-1'),/data-prototype="signal-1" data-focus-key="prototype:signal-1" aria-describedby="addressable-note:signal-1" disabled>/);
 // A blocked stage shows neither a cost nor a second reason; the one that can run keeps its cost.
 assert.doesNotMatch(rowOf('signal-1'),/id="idea-note:signal-1"|id="prototype-note:signal-1"/);assert.match(rowOf('signal-1'),/id="research-note:signal-1"/);
 // A stage blocked for another reason keeps saying it beside its button.
 assert.match(rowOf('signal-2'),/<p class="action-why" id="idea-note:signal-2">La investigación no recomienda explorar: hay una solución existente o falta evidencia\.<\/p>/);
 assert.match(rowOf('signal-2'),/data-idea="signal-2" data-focus-key="idea:signal-2" aria-describedby="idea-note:signal-2" disabled>/);

 // The review of that card carries the same three things: the mark, the demand and the notice, once.
 app.click({view:'opportunities',section:'review',reviewOpen:'signal-1'});
 assert.equal(reviewed(app),'signal-1');assert.equal(said(rowOf('signal-1')),1);
 assert.match(app.markup(),/<div class="mesa-case-facts">.*<span class="nature-tag solver owner_only">.*<span class="demand">2 piden una herramienta · 1 con apaño propio<\/span>/s);
 assert.ok(app.markup().indexOf('id="addressable-note:signal-1"')<app.markup().indexOf('data-idea="signal-1"'));
 assert.equal(app.posts().length,0);

 // A list of synthetic cards has no problem behind it: nothing is read.
 const synthetic=createWorld(0);synthetic.opportunities=[{id:'case',title:'Lectura',problem:'Petición de un libro',status:'observing',agentIds:[],evidenceIds:[],eligibility:{canDismiss:true}} as any];
 const plain=ui('#opportunities',synthetic,{fixture:readyFixture()});plain.run('loadDemand()');assert.equal(plain.requests.length,0);
 // A read that failed is not repeated from here; Señales says so and offers to retry.
 const failing=ui('#opportunities',world,{fixture:readyFixture()});
 failing.context.fetch=async(path:string)=>{failing.requests.push({path});throw new Error('sin red');};
 failing.run('loadDemand()');await failing.signalRead();failing.run('loadDemand()');
 assert.equal(failing.requests.length,1);
});

test('el origen de un suceso del sistema se rotula «Sistema» y el panel no conserva nombres antiguos',()=>{
 const world:any=createWorld(0);
 world.events=[{id:'s',simTime:world.simTime,realTime:0,title:'Presupuesto renovado',description:'',source:'system',agentIds:[],kind:'action'}];
 const app=ui('#conversations',world);
 assert.deepEqual([...app.markup().matchAll(/<span class="activity-source">([^<]*)<\/span>/g)].map(match=>match[1]),['Sistema']);
 const read=(name:string)=>readFileSync(new URL(`../public/${name}`,import.meta.url),'utf8');
 const html=read('index.html');
 for(const name of ['index.html','app.js','signals-view.js','navigation.js','resident-tools.js'])assert.doesNotMatch(read(name),/Observatorio|observatorio/,name);
 // The main simulation link works at every width and the simulation has its own secondary navigation.
 assert.match(html,/<title>Señales · Assay<\/title>/);assert.match(html,/<header class="rail">/);
 assert.match(html, /data-nav-group="barrio"><span data-icon="home"><\/span><span>Simulación<\/span><\/a>/);
 assert.match(html, /<nav class="barrio-tabs" id="barrio-tabs" aria-label="Vistas de simulación" hidden>/);
 assert.doesNotMatch(html, /Barrio Vivo/);
 for(const name of ['app.js','signals-view.js'])assert.doesNotMatch(read(name).replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm,''),/Barrio Vivo/,name);
 // «Clúster» is a word of the code: no text of the panel says it.
 for(const name of ['index.html','app.js','signals-view.js'])assert.doesNotMatch(read(name),/[Cc]lúster/,name);
});

// ---- Corrections after the two reviews of the solver rules (2026-11-15) -------

const SOLVER_BLOCK_SENTENCE='El problema está marcado como «Solo lo arregla su dueño». Si no es así, corrige su clasificación en Señales.';

test('una ficha investigada con «explorar» cuyo problema solo lo arregla su dueño sale de «Para explorar» y no ofrece idea ni prototipo',()=>{
 const research={summary:'Hay quejas documentadas.',recommendation:'explore',assessment:'supported',sources:[{title:'Fuente',url:'https://example.org/citas'}]};
 // As the server gives it once the problem is reclassified: the report and the status stay, the two stages are blocked.
 const blocked={...signalCard().eligibility,canInvestigate:true,canIdea:false,canPrototype:false,ideaBlockedReason:SOLVER_BLOCK_SENTENCE,prototypeBlockedReason:SOLVER_BLOCK_SENTENCE};
 const world=createWorld(0);
 world.opportunities=[
  signalCard({id:'clave',title:'Cl@ve es difícil de entender',status:'researched',research,eligibility:blocked,signalNature:'unmet_need',captive:true,solver:'owner_only',researchPriority:'low'}),
  signalCard({id:'cuadrante',title:'Cuadrante a mano',status:'researched',research,eligibility:{...signalCard().eligibility,canIdea:true,ideaBlockedReason:null},signalNature:'unmet_need',captive:false,solver:'third_party',researchPriority:'high'}),
 ];
 const app=ui('#opportunities',world,{fixture:readyFixture()});
 const ids=()=>[...app.markup().matchAll(/data-opportunity-choice="([^"]+)"/g)].map(match=>match[1]);
 const rowOf=(id:string)=>{app.click({opportunityChoice:id});return app.markup().split('<article class="mesa-case"')[1]||'';};
 // Both are researched; only the one a third party can solve is left to explore.
 assert.match(app.markup(),/<option value="researched">Con informe<\/option><option value="explore">Para explorar<\/option>/);
 assert.deepEqual(ids(),['cuadrante']);
 app.run("opportunityStageFilter='explore';opportunityShowLow=true;renderView();");
 assert.deepEqual(ids(),['cuadrante']);
 app.run("opportunityStageFilter='researched';renderView();");
 assert.deepEqual(ids(),['cuadrante','clave']);
 // The reason is said once, under the first stage it blocks; the other stage points at it. Neither shows a cost.
 const row=rowOf('clave');
 assert.equal(row.split(SOLVER_BLOCK_SENTENCE).length-1,1);
 assert.match(row,/<button class="button  " data-idea="clave" data-focus-key="idea:clave" aria-describedby="idea-note:clave" disabled>.*?<\/button><p class="action-why" id="idea-note:clave">El problema está marcado como «Solo lo arregla su dueño»\. Si no es así, corrige su clasificación en Señales\.<\/p>/s);
 assert.match(row,/data-prototype="clave" data-focus-key="prototype:clave" aria-describedby="idea-note:clave" disabled>/);
 assert.doesNotMatch(row,/id="prototype-note:clave"/);
 // Researching again is still the owner's to ask for, with its cost.
 assert.match(row,/data-research-target="clave"[^>]*aria-describedby="research-note:clave" >/);
 // The other card is untouched: its idea stage is on, with its cost.
 assert.match(rowOf('cuadrante'),/<button class="button  " data-idea="cuadrante" data-focus-key="idea:cuadrante" aria-describedby="idea-note:cuadrante" >/);
 // Decided as addressable, both cards carry a solver: nothing is left to review with the new rules.
 assert.doesNotMatch(app.markup(),/sin revisar con las reglas nuevas/);
});

test('sin un plan válido o con un botón de otro plan no se lanza ninguna clasificación',async()=>{
 for(const classificationPlan of [undefined,reviewPlan({token:'plan-new'})]){
  const app=await signalsApp({signals:signalsReply({classificationPlan})});
  const before=app.requests.length;
  for(const action of ['signals-reclassify','signals-reclassify-stale','signals-reclassify-all']){
   app.click({action});
   app.click({action,planToken:'plan-123'});
  }
  await tick();
  assert.equal(app.requests.length,before);
  assert.match(app.toasts().join(' '),/plan de clasificación válido|plan ha cambiado/);
 }
});

test('un conflicto entre pestañas renueva el plan sin repetir la petición de pago',async()=>{
 for(const status of [400,409]){
  const options={signals:signalsReply(),error:'El plan de clasificación ha cambiado.'};
  const app=await signalsApp(options);
  const fetch=app.context.fetch;
  app.context.fetch=async(path:string,init:any)=>{
   const response=await fetch(path,init);
   return init.method==='POST'?{...response,status}:response;
  };
  options.signals=signalsReply({classificationPlan:reviewPlan({token:'otra-version'})});
  const before=app.requests.length;
  app.click({action:'signals-reclassify',planToken:'plan-123'});
  await tick();await tick();
  assert.deepEqual(app.requests.slice(before).map(request=>[request.method,request.path]),[['POST','/api/signals/reclassify'],['GET','/api/signals']]);
  assert.match(app.markup(),/data-action="signals-reclassify"[^>]+data-plan-token="otra-version"/);
  assert.ok(app.toasts().some(message=>message.includes('plan de clasificación ha cambiado')));
  app.click({action:'signals-reclassify',planToken:'plan-123'});
  await tick();
  assert.equal(app.posts().length,1);
 }
});

test('la confirmación de todo se invalida al cambiar de alcance o cerrar el menú sin tocar la red',async()=>{
 for(const includeInactive of [false,true]){
  const reply=signalsReply({classificationPlan:reviewPlan({all:6,inactive:4,estimates:{pending:.01,stale:null,all:.12,includingInactive:.2}})});
  const path='/api/signals/reclassify';
  const app=await signalsApp({signals:reply,respond:(route:string)=>route===path?{...reply,running:true,runningKind:'reclassify',accepted:true}:undefined});
  const before=app.requests.length;
  const get=app.context.document.querySelector;
  const inactive=get('#signals-reclassify-inactive'),confirm=get('#signals-reclassify-confirm'),advanced=get('[data-evidence="reclassify-advanced"]');
  const submit=get('[data-action="signals-reclassify-all"]');
  submit.dataset.planToken='plan-123';
  const press=()=>app.click({action:'signals-reclassify-all',planToken:'plan-123'});
  const check=async(control:any,id:string,value:boolean)=>{
   control.checked=value;
   await app.viewEvent('change',{id,checked:value});
  };
  advanced.open=true;
  await check(confirm,'signals-reclassify-confirm',true);
  assert.equal(submit.disabled,false);
  await check(inactive,'signals-reclassify-inactive',true);
  assert.deepEqual([submit.disabled,confirm.checked,get('#signals-reclassify-active-count').hidden,get('#signals-reclassify-all-count').hidden],[true,false,true,false]);
  press();
  await check(confirm,'signals-reclassify-confirm',true);
  await app.viewEvent('toggle',{dataset:{evidence:'menu:more'},open:false});
  assert.deepEqual([advanced.open,inactive.checked,submit.disabled,confirm.checked],[false,false,true,false]);
  press();
  advanced.open=true;
  await check(inactive,'signals-reclassify-inactive',includeInactive);
  assert.deepEqual([get('#signals-reclassify-active-count').hidden,get('#signals-reclassify-all-count').hidden],[includeInactive,!includeInactive]);
  await check(confirm,'signals-reclassify-confirm',true);
  assert.equal(submit.disabled,false);
  assert.equal(app.requests.length,before);
  press();press();await tick();
  assert.deepEqual(app.posts(),[{path,body:{scope:'all',planToken:'plan-123',confirmAll:true,includeInactive}}]);
 }
});

test('Clasificar pendientes tras una parada usa el plan actual y el aviso abre el menú sin gastar',async()=>{
 const stoppedRun={id:'r1',kind:'reclassify',finishedAt:5,status:'stopped',summary:{kind:'reclassify',clustersDue:2,clustersReviewed:1,costUsd:0.004}};
 const reply=natureReply([needCluster({solver:'owner_only',researchPriority:'low'}),defectCluster()],{runs:[stoppedRun],clusterTotals:{all:2,needs:0,defects:2,ownerOnly:1,solverPending:1}});
 const started={...reply,running:true,runningKind:'reclassify',accepted:true,message:'Reclasificación iniciada; puedes seguir usando el panel.'};
 const options:any={signals:reply,fixture:readyFixture(),respond:(path:string)=>path==='/api/signals/reclassify'?started:undefined};
 const app=await signalsApp(options);
 app.click({clusterFilter:'all'});
 assert.match(app.markup(),/1 problema · Estimación .*Clasificar pendientes<\/button>.*Reclasificar todo.*data-action="signals-reclassify-all"[^>]* disabled>/s);
 // The notice under the tabs says what is pending and opens «Más», with the focus on the button that says its cost before it: it sends nothing by itself.
 assert.match(app.markup(),/id="signals-solver-pending">1 problema sin revisar con las reglas nuevas: cuenta como abordable hasta que reclasifiques\./);
 const seen={focused:null as any};
 const menu:any={dataset:{evidence:'menu:more'},open:false},other:any={dataset:{evidence:'menu:settings'},open:true},button=keyed(app,'signals-reclassify',seen),summary=keyed(app,'menu:more',seen);
 const view=app.elements.get('#view-content');
 view.querySelectorAll=(selector:string)=>selector==='details.menu'?[other,menu]:selector==='details.menu[open]'?[other,menu].filter(item=>item.open):selector==='[data-focus-key]'?[summary,button]:[];
 app.click({action:'signals-open-reclassify',opensMenu:'menu:more'});
 assert.deepEqual([menu.open,other.open,seen.focused,app.posts().length],[true,false,button,0]);
 // When that button cannot be used, the focus rests on the menu that holds it.
 menu.open=false;button.disabled=true;seen.focused=null;
 app.click({action:'signals-open-reclassify',opensMenu:'menu:more'});
 assert.deepEqual([menu.open,seen.focused,app.posts().length],[true,summary,0]);
 view.querySelectorAll=()=>[];

 // The primary button uses the current plan. A direct click on all without confirmation never spends.
 app.click({action:'signals-reclassify',planToken:'plan-123'});await tick();
 assert.deepEqual(app.posts(),[{path:'/api/signals/reclassify',body:{scope:'pending',planToken:'plan-123'}}]);
 options.signals=reply;options.respond=(path:string)=>path==='/api/signals/reclassify'?started:undefined;
 const whole=await signalsApp({signals:reply,fixture:readyFixture(),respond:options.respond});
 whole.click({action:'signals-reclassify-all',planToken:'plan-123'});await tick();
 assert.deepEqual(whole.posts(),[]);

 // Against a process from before the rules nothing is sent: the button is off and the action refuses with the same sentence.
 const old=await signalsApp({signals:natureReply([needCluster(),defectCluster()],{clusterTotals:{all:2,needs:1,defects:1}}),fixture:readyFixture()});
 assert.match(old.markup(),/Reinicia Assay para aplicar las reglas nuevas: el proceso en marcha es anterior a ellas\.<\/p><div class="run-actions"><button[^>]*data-action="signals-reclassify"[^>]* disabled>/);
 old.click({action:'signals-reclassify',planToken:'plan-123'});old.click({action:'signals-reclassify-all',planToken:'plan-123'});await tick();
 assert.equal(old.posts().length,0);
 assert.ok(old.toasts().some(item=>item.includes('Reinicia Assay para aplicar las reglas nuevas')));
});

test('«Gestionar nichos» aplica la lista nueva de ejemplo con lo que el dueño marcó, y el botón dice antes qué cambia',async()=>{
 const nicheDefaults={add:[{id:'peticiones-app-sin-respuesta',name:'Peticiones de app sin respuesta'}],update:[{id:'turnos',name:'Turnos'}],edited:[],retire:[{id:'mayores-tramites-digitales',name:'Mayores y trámites digitales'}]};
 const adopted=signalsReply({nicheDefaults:{add:[],update:[],edited:[],retire:nicheDefaults.retire}});
 const options:any={signals:signalsReply({nicheDefaults}),respond:(path:string)=>path==='/api/signals/niches/defaults'?{...adopted,defaults:{added:['peticiones-app-sin-respuesta'],updated:['turnos'],retired:[],kept:[]},message:'Nichos de ejemplo actualizados. No se ha borrado ningún problema.'}:undefined};
 const app=await signalsApp(options);
 assert.doesNotMatch(app.markup(),/niche-defaults/);
 app.click({view:'niches'});
 assert.match(app.markup(),/<li>Añade 1: «Peticiones de app sin respuesta»\.<\/li><li>Actualiza 1 que no has editado: «Turnos»\.<\/li>/);
 assert.match(app.markup(),/data-niche-retire data-focus-key="niche-retire"\s+><span>Desactivar «Mayores y trámites digitales»/);
 assert.equal(app.posts().length,0);
 // Unticked, the dropped niche is left alone.
 app.click({action:'niche-defaults'});await tick();
 assert.deepEqual(app.posts(),[{path:'/api/signals/niches/defaults',body:{retire:false}}]);
 assert.ok(app.toasts().some(item=>item.includes('Nichos de ejemplo actualizados. No se ha borrado ningún problema.')));
 // What is left is only the dropped niche: the block says so and its button is the whole action.
 assert.match(app.markup(),/«Mayores y trámites digitales» ya no está en la lista de ejemplo\..*>Desactivarlo<\/button>/s);
 app.click({action:'niche-defaults'});await tick();
 assert.deepEqual(app.posts()[1],{path:'/api/signals/niches/defaults',body:{retire:true}});

 // Ticked, it travels with the adoption; the tick lives in state, so a repaint keeps it.
 const ticking=await signalsApp({signals:signalsReply({nicheDefaults}),respond:options.respond});
 ticking.click({view:'niches'});
 await ticking.viewEvent('change',{dataset:{nicheRetire:''},checked:true});
 ticking.run('renderView()');
 assert.match(ticking.markup(),/data-niche-retire data-focus-key="niche-retire" checked /);
 ticking.click({action:'niche-defaults'});await tick();
 assert.deepEqual(ticking.posts(),[{path:'/api/signals/niches/defaults',body:{retire:true}}]);
 // A refusal of the server is said and nothing is assumed.
 const failing=await signalsApp({signals:signalsReply({nicheDefaults}),error:'Espera a que termine la búsqueda de señales antes de cambiar los nichos de ejemplo.'});
 failing.click({view:'niches'});failing.click({action:'niche-defaults'});await tick();
 assert.ok(failing.toasts().some(item=>item.includes('Espera a que termine la búsqueda de señales')));
 assert.match(failing.markup(),/Aplicar la lista nueva<\/button>/);
});

test('al guardar las credenciales de Reddit desde los ajustes de búsqueda el foco pasa a su menú, y un par a medias se queda en el formulario con su motivo',async()=>{
 const free={available:true,reason:null};
 const missing=signalsReply({sources:{app_store:free,hacker_news:free,web_scout:free,reddit:{available:false,reason:'Faltan el identificador y el secreto de tu aplicación de Reddit.'},manual:free}});
 const ready=signalsReply({sources:{app_store:free,hacker_news:free,web_scout:free,reddit:free,manual:free}});
 const options:any={signals:missing,fixture:readyFixture()};
 const app=await signalsApp(options);
 const view=app.elements.get('#view-content'),seen={focused:null as any};
 const link=keyed(app,'run-source:reddit:settings',seen),menu=keyed(app,'menu:settings',seen);
 view.querySelectorAll=(selector:string)=>selector==='[data-focus-key]'?[menu,...(app.markup().includes('run-source:reddit:settings')?[link]:[])]:[];
 view.contains=(node:any)=>node===link||node===menu;
 // The dialog opens from the link under Reddit and, once closed, returns the focus to it while it exists.
 app.context.document.activeElement=link;
 app.click({action:'settings',settingsFocus:'reddit'});
 app.context.document.activeElement=app.context.document.body;
 app.click({closeDialog:'settings-dialog'});
 assert.equal(seen.focused,link);
 // Saved: Reddit becomes available, the link leaves with the repaint, and the focus goes to the menu it sat in.
 options.signals=ready;seen.focused=null;
 await app.run('loadSignals()');
 assert.doesNotMatch(app.markup(),/run-source:reddit:settings/);
 assert.equal(seen.focused,menu);
 // The same heir when the dialog closes after the link is already gone.
 const late=await signalsApp({signals:missing,fixture:readyFixture()});
 const lateView=late.elements.get('#view-content'),lateSeen={focused:null as any},lateMenu=keyed(late,'menu:settings',lateSeen);
 late.context.document.activeElement={dataset:{focusKey:'run-source:reddit:settings'}};
 late.click({action:'settings',settingsFocus:'reddit'});
 late.context.document.activeElement=late.context.document.body;
 lateView.querySelectorAll=(selector:string)=>selector==='[data-focus-key]'?[lateMenu]:[];
 late.click({closeDialog:'settings-dialog'});
 assert.equal(lateSeen.focused,lateMenu);
 // A click inside the dialog folds the menu: the link is still in the page but cannot take the focus. Same heir.
 const folded=await signalsApp({signals:missing,fixture:readyFixture()});
 const foldedSeen={focused:null as any},foldedMenu=keyed(folded,'menu:settings',foldedSeen);
 const hiddenLink={dataset:{focusKey:'run-source:reddit:settings'},disabled:false,focus:()=>{}};
 folded.context.document.activeElement=hiddenLink;
 folded.click({action:'settings',settingsFocus:'reddit'});
 folded.context.document.activeElement=folded.context.document.body;
 folded.elements.get('#view-content').querySelectorAll=(selector:string)=>selector==='[data-focus-key]'?[hiddenLink,foldedMenu]:[];
 folded.click({closeDialog:'settings-dialog'});
 assert.equal(foldedSeen.focused,foldedMenu);
 // Any other control that leaves keeps the earlier behaviour: nothing is focused in its place.
 const plain=await signalsApp({signals:missing,fixture:readyFixture()});
 const plainSeen={focused:null as any};
 plain.context.document.activeElement={dataset:{focusKey:'reclassify-settings'}};
 plain.click({action:'settings'});plain.context.document.activeElement=plain.context.document.body;
 plain.elements.get('#view-content').querySelectorAll=(selector:string)=>selector==='[data-focus-key]'?[keyed(plain,'menu:settings',plainSeen)]:[];
 plain.click({closeDialog:'settings-dialog'});
 assert.equal(plainSeen.focused,null);

 // Half a pair: the server refuses it, and the sentence stays in the form with the dialog open.
 const refusal='Reddit necesita los dos datos: falta el secreto de la aplicación.';
 const half=await signalsApp({signals:missing,fixture:readyFixture(),error:refusal});
 half.click({action:'settings',settingsFocus:'reddit'});
 const form=half.elements.get('#settings-form'),submit={disabled:false};form.querySelector=()=>submit;
 await half.submitForm('#settings-form',{billingMode:'monthly',billingDay:'16',life:'55',research:'20',margin:'10',lifeModel:'claude-haiku-5-5',researchModel:'claude-sonnet-5-5',pilotEnabled:'on',redditClientId:'abcDEF123456'});
 assert.deepEqual([half.elements.get('#settings-error').textContent,half.elements.get('#settings-error').hidden,half.elements.get('#settings-dialog').open],[refusal,false,true]);
});

test('el aviso que explica las etapas bloqueadas ocupa su fila antes que las acciones a cualquier ancho',()=>{
 const app=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
 assert.match(app,/\$\{renderAddressableNotice\(o\)\}\$\{actions\.header\}/);
 assert.equal((app.match(/renderAddressableNotice\((?:o|card)\)/g)||[]).length,1);
});

// ---- Stack Exchange source and the sources of the daily search (2026-11-15) ----

const CURRENT_SOURCES=(()=>{const free={available:true,reason:null};return {app_store:free,hacker_news:free,stack_exchange:free,web_scout:free,reddit:{available:false,reason:'Faltan el identificador y el secreto de tu aplicación de Reddit.'},manual:free};})();

test('cada casilla de «Búsqueda diaria» guarda la lista entera de fuentes y el menú refleja la respuesta; el interruptor sigue yendo aparte',async()=>{
 const current=(extra:Record<string,unknown>={})=>signalsReply({sources:CURRENT_SOURCES,scheduleLimits:{runCapUsd:1,reserveUsd:5,blockedReason:null},scheduleSources:['hacker_news','stack_exchange'],...extra});
 const options:any={signals:current(),respond:(path:string,init:any)=>path==='/api/signals/schedule'?current({scheduleSources:JSON.parse(init.body).sources??['hacker_news','stack_exchange'],schedule:JSON.parse(init.body).schedule??'off'}):undefined};
 const app=await signalsApp(options);
 const ticked=()=>[...app.markup().matchAll(/data-schedule-source="([a-z_]+)" data-focus-key="schedule-source:[a-z_]+" checked/g)].map(match=>match[1]);
 assert.deepEqual(ticked(),['hacker_news','stack_exchange']);
 assert.match(app.markup(),/id="signals-schedule-cost">La descarga es gratuita\. El análisis se cobra\. La última llamada puede superar el umbral de <span class="num">1,00<\/span> USD\.<\/p>/);
 // Ticking the paid one sends the whole list, in the order of the menu, and the line of cost changes with the answer.
 await app.viewEvent('change',{dataset:{scheduleSource:'web_scout'},checked:true});await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(app.posts(),[{path:'/api/signals/schedule',body:{sources:['hacker_news','stack_exchange','web_scout']}}]);
 assert.deepEqual(ticked(),['hacker_news','stack_exchange','web_scout']);
 assert.match(app.markup(),/id="signals-schedule-cost">El explorador web y el análisis son de pago\./);
 // Unticking takes it out of the list that is sent.
 await app.viewEvent('change',{dataset:{scheduleSource:'hacker_news'},checked:false});await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(app.posts()[1],{path:'/api/signals/schedule',body:{sources:['stack_exchange','web_scout']}});
 assert.deepEqual(ticked(),['stack_exchange','web_scout']);
 // The switch sends only itself: the sources are not rewritten by turning the search on.
 await app.viewEvent('change',{id:'signal-schedule',checked:true});await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(app.posts()[2],{path:'/api/signals/schedule',body:{schedule:'daily'}});
 // A name that is not a source of the menu is never sent.
 for(const scheduleSource of ['manual','mastodon','__proto__'])await app.viewEvent('change',{dataset:{scheduleSource},checked:true});
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(app.posts().length,3);
 // The run sources of the button are their own choice: the menu of the daily search does not move them.
 assert.match(app.markup(),/data-run-source="hacker_news"[^>]* checked/);

 // Against a process that does not know the choice there are no boxes, and a stray event sends nothing.
 const old=await signalsApp({signals:signalsReply({schedule:'daily'})});
 assert.doesNotMatch(old.markup(),/data-schedule-source/);
 assert.match(old.markup(),/Reinicia Assay para elegir sus fuentes\./);
 await old.viewEvent('change',{dataset:{scheduleSource:'hacker_news'},checked:false});await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(old.posts(),[]);
});

test('el formulario de nicho carga y envía las consultas de Stack Exchange, dice por qué rechaza un sitio inválido y espera al reinicio si el proceso es anterior',async()=>{
 const reply=signalsReply({sources:CURRENT_SOURCES});reply.niches[0].stackQueries=['shift scheduling small business','webapps: split expenses'];
 const app=await signalsApp({signals:reply});
 const form={name:'Turnos',description:'',language:'es',country:'es',appStoreTerms:'turnos',hnQueries:'',redditQueries:'',webQueries:'cuadrante turnos quejas',appStoreIds:'',enabled:'on'};
 app.click({nicheEdit:'turnos'});
 assert.equal(app.elements.get('#niche-stack').value,'shift scheduling small business\nwebapps: split expenses');
 assert.equal(app.elements.get('#niche-stack').disabled,false);
 assert.equal(app.elements.get('#niche-stack-help').textContent,'En inglés. Por defecto, Software Recommendations. Para otro sitio, usa su prefijo, como «webapps: split expenses».');
 // A site that is not a valid name stops in the form, with the way to write it.
 await app.submitForm('#niche-form',{...form,stackQueries:'shift scheduling\na/b: rota'});
 assert.deepEqual(app.posts(),[]);
 assert.equal(app.elements.get('#niche-error').hidden,false);
 assert.equal(app.elements.get('#niche-error').textContent,'Consultas de Stack Exchange: «a/b: rota» no nombra un sitio válido o no tiene qué buscar. El sitio es una sola palabra, sin espacios, y va delante con dos puntos: «webapps: split expenses».');
 // So does a site misspelt with spaces: it is not saved as words to search for.
 await app.submitForm('#niche-form',{...form,stackQueries:'shift scheduling\nWeb Apps!: split expenses'});
 assert.deepEqual(app.posts(),[]);
 assert.match(app.elements.get('#niche-error').textContent,/^Consultas de Stack Exchange: «Web Apps!: split expenses» no nombra un sitio válido/);
 await app.submitForm('#niche-form',{...form,stackQueries:'shift scheduling small business\nandroid: is there an app'});
 assert.deepEqual(app.posts()[0].body.stackQueries,['shift scheduling small business','android: is there an app']);
 // A niche without queries for it opens with the field empty.
 app.click({nicheEdit:'autonomos'});assert.equal(app.elements.get('#niche-stack').value,'');
 // The row of the niche counts them.
 app.click({view:'niches'});
 assert.match(app.markup(),/App Store <span class="num">1<\/span>, Stack Exchange <span class="num">2<\/span>, Web <span class="num">1<\/span>/);

 // A process started before the source would drop the queries without a word: the field is off, says so, and nothing is sent for it.
 const stale=signalsReply();stale.niches[0].stackQueries=['shift scheduling'];
 const old=await signalsApp({signals:stale});
 old.click({nicheEdit:'turnos'});
 assert.deepEqual([old.elements.get('#niche-stack').disabled,old.elements.get('#niche-stack').value],[true,'']);
 assert.equal(old.elements.get('#niche-stack-help').textContent,'Reinicia Assay para guardar consultas de Stack Exchange.');
 await old.submitForm('#niche-form',{...form,stackQueries:'esto no debe viajar: x'});
 assert.equal(old.posts().length,1);
 assert.equal(Object.hasOwn(old.posts()[0].body,'stackQueries'),false);
});

test('«Añadir al nicho» ofrece Stack Exchange solo si el proceso que responde lo conoce: uno anterior diría «Consulta añadida» y la perdería',async()=>{
 const card=()=>{const world=createWorld(0);world.opportunities=[signalCard({nicheId:'turnos',lab:{cast:[],suggestedQueries:['shift swap board']}})];return world;};
 const open=async(reply:any)=>{
  const app=ui('#opportunities',card(),{signals:reply});
  app.click({addQuery:'signal-1',queryIndex:'0'});await app.signalRead();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(app.elements.get('#query-dialog').open,true);
  return app;
 };
 const options=(app:any)=>[...app.elements.get('#query-field').innerHTML.matchAll(/<option value="([A-Za-z]+)">/g)].map(match=>match[1]);
 // The current process: the option is there and the query travels.
 const current=await open(signalsReply({sources:CURRENT_SOURCES}));
 assert.deepEqual(options(current),['webQueries','hnQueries','stackQueries','redditQueries','appStoreTerms']);
 await current.submitForm('#query-form',{query:'shift swap board',nicheId:'turnos',field:'stackQueries'});
 assert.deepEqual(current.posts(),[{path:'/api/signals/niches',body:{id:'turnos',stackQueries:['shift swap board']}}]);
 assert.ok(current.toasts().some((toast:string)=>toast.includes('Consulta añadida a «Turnos».')));
 // A process started before the source: the option is not offered.
 const old=await open(signalsReply());
 assert.deepEqual(options(old),['webQueries','hnQueries','redditQueries','appStoreTerms']);
 // And a form sent with it all the same stops there, with the way out, instead of saying it was added.
 await old.submitForm('#query-form',{query:'shift swap board',nicheId:'turnos',field:'stackQueries'});
 assert.deepEqual(old.posts(),[]);
 assert.equal(old.elements.get('#query-error').hidden,false);
 assert.equal(old.elements.get('#query-error').textContent,'Reinicia Assay para guardar consultas de Stack Exchange.');
 assert.equal(old.elements.get('#query-dialog').open,true);
 assert.equal(old.toasts().some((toast:string)=>toast.includes('Consulta añadida')),false);
 // The other lists still work against that process.
 await old.submitForm('#query-form',{query:'shift swap board',nicheId:'turnos',field:'webQueries'});
 assert.deepEqual(old.posts(),[{path:'/api/signals/niches',body:{id:'turnos',webQueries:['cuadrante turnos quejas','shift swap board']}}]);
});

test('la barra de «Problemas detectados» ya no lleva menú: su leyenda va a la derecha, y los dos menús de buscar siguen anclados a su fila en pantallas estrechas',()=>{
 const css=readFileSync(new URL('../public/styles.css',import.meta.url),'utf8');
 // What was the menu of the table lives in «Más», beside the search: the bar keeps its title, its filter and its legend.
 assert.match(css,/\.table-bar \.legend \{ margin-left: auto; \}/);assert.doesNotMatch(css,/\.table-bar > \.menu/);
 // Under 720 px menus open in flow and take the whole line. The two of the search stay floating, anchored to their row and as wide as it: opening one never moves the other.
 assert.match(css,/@media \(max-width: 720px\) \{[^@]*\.menu-panel, \.menu\.end \.menu-panel \{ position: static;[^@]*\.run-tools \.menu \{ position: static; \}[^@]*\.run-tools \.menu > \.menu-panel \{ position: absolute; left: 0; right: 0; margin-top: 0; \}/);
});

test('el grupo de casillas de un menú lleva su rótulo con los tokens del sistema, sin color propio ni sombra',()=>{
 const css=readFileSync(new URL('../public/styles.css',import.meta.url),'utf8');
 assert.match(css,/\.menu-panel legend \{ margin-bottom: var\(--s-2\); font-size: var\(--t-2\); font-weight: 500; color: var\(--tinta-2\); \}/);
 // The menu opens in flow under 720 px: the boxes of the daily search wrap with it instead of overflowing.
 assert.match(css,/\.menu-panel, \.menu\.end \.menu-panel \{ position: static; width: auto; min-width: 0; max-width: none;/);
 assert.match(css,/\.check-option small, \.checkbox-option small, \.switch-option small \{ display: block;/);
});

test('un único estilo de control: botones, campos, selectores y menús comparten alto y relleno horizontal, y el selector lleva su flecha separada del borde',()=>{
 const {css,value,px,token}=stylesheet();
 // One token for the horizontal padding of every control, never under 12 px, and one height.
 assert.ok(px(token('--control-x'))>=12);assert.equal(px(token('--control')),36);
 assert.equal(value('.button','padding'),`0 ${token('--control-x')}`);
 assert.equal(value('.menu > summary','padding'),`0 ${token('--control-x')}`);
 // Fields and selects share one rule; its first selector names it.
 const field='input:not([type="checkbox"]):not([type="radio"])';
 assert.match(css,/\ninput:not\(\[type="checkbox"\]\):not\(\[type="radio"\]\), textarea, select \{/);
 assert.equal(value(field,'padding'),`4px ${token('--control-x')}`);
 for(const selector of ['.button','.menu > summary',field])assert.equal(px(value(selector,'min-height')),36,selector);
 // The arrow of a select is drawn one padding away from the border, with room between the text and it; the native one sits against the border.
 assert.match(css,/\nselect \{\s*appearance: none;\s*padding-right: calc\(var\(--control-x\) \* 2 \+ 10px\);\s*background-image: linear-gradient\(to top right,[^;]*var\(--tinta-2\)[^;]*\), linear-gradient\(to top left,[^;]*var\(--tinta-2\)[^;]*\);\s*background-position: right calc\(var\(--control-x\) \+ 5px\) center, right var\(--control-x\) center;/);
 // A disabled select keeps its arrow: only the colour of its ground changes.
 assert.match(css,/input:disabled, textarea:disabled, select:disabled \{ background-color: var\(--n-50\);/);
 // One style, no patch per place: no other rule gives a select or a menu its own padding.
 assert.equal((css.match(/select \{[^}]*padding:/g)||[]).length,1);
 assert.equal((css.match(/\.menu[^{}]*> summary \{[^}]*padding:/g)||[]).length,1);
});

test('un renglón de datos separados por puntos no deja ninguno colgando al partirse: el punto se dibuja en el hueco y se recorta el que abriría línea',()=>{
 const {css}=stylesheet();
 assert.match(css,/\.dots \{ --punto: var\(--s-4\); display: flex; flex-wrap: wrap;[^}]*gap: 0 var\(--punto\);[^}]*clip-path: inset\(-6px -6px -6px -4px\); \}/);
 assert.match(css,/\.dots > \*::before \{ content: "·"; position: absolute; left: calc\(-1 \* var\(--punto\)\); width: var\(--punto\);/);
 // The strip of the search writes no separator of its own: every one of its lines is such a row.
 assert.doesNotMatch(css,/\.run(?:bar|-last|-pending|-plan|-detail)[^{}]*::(?:before|after) \{ content: "·"/);
});

// ---- Unions of related problems -------------------------------------------------

const MERGE_ID='22222222-2222-4222-8222-222222222222';
const unionOf=(overrides:Record<string,unknown>={})=>({id:MERGE_ID,nicheId:'turnos',survivorId:CLUSTER_ID,title:'Coordinar turnos entre varios',problem:'p',solution:'Un tablón de cambios de turno',reason:'La misma encargada',retitled:true,runId:'r1',createdAt:5,undoneAt:null,
 members:[{id:CLUSTER_ID,title:'Rehacer el cuadrante a mano',signalCount:2,independentOrigins:2,survivor:true},{id:OTHER_CLUSTER_ID,title:'Permutar turnos por mensajes',signalCount:1,independentOrigins:1,survivor:false}],...overrides});

test('«Unir ahora» envía la petición desde «Más», y al terminar la unión el aviso dice cuántas hizo',async()=>{
 const reply=natureReply([needCluster(),needCluster({id:OTHER_CLUSTER_ID,title:'Permutar turnos por mensajes'})],{mergeCandidates:2,clusterTotals:{all:2,needs:2,defects:0,ownerOnly:0,solverPending:0}});
 const started={...reply,running:true,runningKind:'merge',accepted:true,message:'Unión de problemas iniciada; puedes seguir usando el panel.'};
 const options:any={signals:reply,fixture:readyFixture(),respond:(path:string)=>path==='/api/signals/merge-related'?started:undefined};
 const app=await signalsApp(options);
 assert.match(app.markup(),/<h3 id="signals-merge-title">Unir problemas relacionados<\/h3><p>Agrupa problemas con la misma solución entre <strong>2 problemas abordables<\/strong>\. Puedes separarlos después\.<\/p>/);
 app.click({action:'signals-merge'});await tick();
 assert.deepEqual(app.posts(),[{path:'/api/signals/merge-related',body:{}}]);
 // The row says what is running and every paid button waits; no toast repeats it.
 assert.match(app.markup(),/<span>Unión de problemas en curso\.<\/span>/);
 assert.match(app.markup(),/data-action="signals-merge"[^>]* disabled><svg.*?<\/svg>Uniendo…<\/button>/);
 assert.equal(app.toasts().length,0);
 // The job ends: the problems come back united and the toast gives the figures of the run.
 const run={id:'r1',kind:'merge',status:'completed',finishedAt:9,summary:{kind:'merge',merges:1,problemsMerged:2,mergeCards:1,costUsd:0.01}};
 options.signals=natureReply([needCluster({merges:[unionOf()],signalCount:3,independentOrigins:3})],{runs:[run],mergeCandidates:0,clusterTotals:{all:1,needs:1,defects:0,ownerOnly:0,solverPending:0}});
 await app.run('loadSignals()');
 assert.ok(app.toasts().some(item=>item.includes('Unión terminada: 1 unión · 1 oportunidad nueva.')));
 assert.match(app.markup(),/<span class="row-merge"><strong>Une 2 problemas<\/strong> · Un tablón de cambios de turno<\/span>/);

 // Nothing to compare, or a process from before this step: nothing is sent and the reason is said.
 const none=await signalsApp({signals:natureReply([needCluster()],{mergeCandidates:0,clusterTotals:{all:1,needs:1,defects:0,ownerOnly:0,solverPending:0}}),fixture:readyFixture()});
 none.click({action:'signals-merge'});await tick();
 assert.deepEqual([none.posts().length,none.toasts().some(item=>item.includes('Nada que unir: hace falta un nicho con al menos dos problemas abordables.'))],[0,true]);
 const old=await signalsApp({signals:natureReply([needCluster()],{clusterTotals:{all:1,needs:1,defects:0,ownerOnly:0,solverPending:0}}),fixture:readyFixture()});
 old.click({action:'signals-merge'});await tick();
 assert.deepEqual([old.posts().length,old.toasts().some(item=>item.includes('Reinicia Assay para unir problemas'))],[0,true]);
});

test('lanzar «Clasificar pendientes», «Revisar desactualizadas» o «Unir ahora» con el teclado pliega «Más» y deja el foco en el menú, no en ninguna parte',async()=>{
 const reply=natureReply([needCluster(),needCluster({id:OTHER_CLUSTER_ID,title:'Permutar turnos por mensajes'})],{classificationPlan:reviewPlan({all:2,stale:1,reasons:{evidence:1,rules:0,uncertain:0,conflict:0}}),mergeCandidates:2,clusterTotals:{all:2,needs:2,defects:0,ownerOnly:0,solverPending:0}});
 const cases:[string,string,string][]=[['signals-merge','/api/signals/merge-related','merge'],['signals-reclassify','/api/signals/reclassify','reclassify'],['signals-reclassify-stale','/api/signals/reclassify','reclassify']];
 for(const [action,path,kind] of cases){
  const started={...reply,running:true,runningKind:kind,accepted:true,message:'Iniciado.'};
  const app=await signalsApp({signals:reply,fixture:readyFixture(),respond:(asked:string)=>asked===path?started:undefined});
  const seen={focused:null as any},button=keyed(app,action,seen),summary=keyed(app,'menu:more',seen),elsewhere=keyed(app,'signals-run',seen);
  const menu:any={dataset:{evidence:'menu:more'},open:true};
  const view=app.elements.get('#view-content');
  view.querySelectorAll=(selector:string)=>selector==='details.menu[open]'?[menu].filter(item=>item.open):selector==='[data-focus-key]'?[summary,button,elsewhere]:[];
  // Enter on the button: the focus is on it when the job starts.
  app.context.document.activeElement=button;
  app.click({action,planToken:'plan-123'});await tick();
  assert.deepEqual(app.posts(),[{path,body:kind==='merge'?{}:{scope:action.endsWith('-stale')?'stale':'pending',planToken:'plan-123'}}],action);
  // The menu is folded with the button inside, now disabled: the focus rests on «Más».
  assert.deepEqual([menu.open,seen.focused===summary,app.context.document.activeElement===summary],[false,true,true],action);

  // A focus that was never on the button, or that the owner moved elsewhere meanwhile, is not taken away.
  const other=await signalsApp({signals:reply,fixture:readyFixture(),respond:(asked:string)=>asked===path?started:undefined});
  const kept={focused:null as any},field=keyed(other,'signals-run',kept),otherSummary=keyed(other,'menu:more',kept);
  other.elements.get('#view-content').querySelectorAll=(selector:string)=>selector==='[data-focus-key]'?[otherSummary,field]:[];
  other.context.document.activeElement=field;
  other.click({action,planToken:'plan-123'});await tick();
  assert.deepEqual([other.posts().length,kept.focused,other.context.document.activeElement===field],[1,null,true],action);
  // A request that is refused starts nothing: the button is still there to be pressed again and the focus is not moved.
  const refused=await signalsApp({signals:reply,fixture:readyFixture(),respond:(asked:string)=>{if(asked===path)throw new Error('No se pudo iniciar.');return undefined;}});
  const still={focused:null as any},pressed=keyed(refused,action,still),top=keyed(refused,'menu:more',still);
  refused.elements.get('#view-content').querySelectorAll=(selector:string)=>selector==='[data-focus-key]'?[top,pressed]:[];
  refused.context.document.activeElement=pressed;
  refused.click({action,planToken:'plan-123'});await tick();
  assert.deepEqual([still.focused,refused.context.document.activeElement===pressed,refused.toasts().some(item=>item.includes('No se pudo iniciar.'))],[null,true,true],action);
 }
});

test('«Separar» deshace la unión sin preguntar, dice lo que pasó con la ficha y deja el foco en el problema que quedó',async()=>{
 const united=natureReply([needCluster({merges:[unionOf()],signalCount:3,independentOrigins:3,opportunityId:'signal-1'})]);
 const apart=natureReply([needCluster({signalCount:2,independentOrigins:2}),needCluster({id:OTHER_CLUSTER_ID,title:'Permutar turnos por mensajes',signalCount:1,independentOrigins:1})]);
 const message='Problema separado: vuelve a la lista como estaba. La ficha que nació de la unión se retira: sin ella no llega al umbral.';
 const options:any={signals:united,respond:(path:string)=>path.endsWith('/undo')?{...apart,undone:MERGE_ID,restored:[OTHER_CLUSTER_ID],card:'removed',message}:undefined};
 const app=await signalsApp(options);
 assert.match(app.markup(),new RegExp(`data-merge-undo="${MERGE_ID}"[^>]*>Separar</button>`));
 const seen={focused:null as any},row=keyed(app,`cluster-row:${CLUSTER_ID}`,seen),button=keyed(app,`merge-undo:${MERGE_ID}`,seen);
 const view=app.elements.get('#view-content');
 view.querySelectorAll=(selector:string)=>selector==='[data-focus-key]'?[row,button]:[];
 button.focus();seen.focused=null;
 app.click({mergeUndo:MERGE_ID});await tick();await tick();
 assert.deepEqual(app.posts(),[{path:`/api/signals/merges/${MERGE_ID}/undo`,body:{}}]);
 assert.ok(app.toasts().some(item=>item.includes(message)));
 // Both problems are back in the list, without the line of the union, and the focus did not fall to the page.
 // Apart they lack the origins for a ficha: the list follows the one that stayed to «Falta evidencia».
 assert.equal(app.run('signalsState.clusterFilter'),'waiting');
 assert.deepEqual(clusterTitles(app.markup()),['Coordinar turnos entre varios','Permutar turnos por mensajes']);
 assert.doesNotMatch(app.markup(),/row-merge|data-merge-undo/);
 assert.equal(seen.focused,row);
 view.querySelectorAll=()=>[];

 // While a job runs nothing is sent: the button is off and the action refuses with the reason.
 const busy=await signalsApp({signals:{...united,running:true,runningKind:'search'}});
 assert.match(busy.markup(),/data-merge-undo="[^"]+"[^>]* disabled>Separar<\/button>/);
 busy.click({mergeUndo:MERGE_ID});await tick();
 assert.deepEqual([busy.posts().length,busy.toasts().some(item=>item.includes('Espera a que termine la búsqueda para separar.'))],[0,true]);
});

test('en Oportunidades la ficha de un problema unido lleva la misma línea que su problema en Señales',async()=>{
 const world=createWorld(0);world.opportunities=[signalCard({research:undefined})];
 const options:any={signals:natureReply([needCluster({merges:[unionOf()],opportunityId:'signal-1'})])};
 const app=ui('#opportunities',world,options);
 await app.run('loadSignals()');
 assert.match(app.markup(),/<div class="mesa-case-facts">.*<span class="row-merge"><strong>Une 2 problemas<\/strong> · Un tablón de cambios de turno<\/span>/);
 // Without a union the card reads as before.
 const plain=ui('#opportunities',world,{signals:natureReply([needCluster({opportunityId:'signal-1'})])});
 await plain.run('loadSignals()');
 assert.doesNotMatch(plain.markup(),/row-merge/);
});

test('la línea de la unión se dibuja con los tokens del sistema: sin color propio, sin sombra y en una sola línea hasta abrir la fila',()=>{
 const css=readFileSync(new URL('../public/styles.css',import.meta.url),'utf8').replace(/\/\*.*?\*\//gs,'');
 const rule=(selector:string)=>{const match=css.match(new RegExp(`(?:^|\\n)${selector.replace(/[.[\]>+()]/g,'\\$&')} \\{([^}]*)\\}`));assert.ok(match,`falta la regla ${selector}`);return match![1];};
 const line=rule('.row-merge');
 assert.match(line,/min-width: 0;/);
 assert.match(line,/overflow: hidden;.*text-overflow: ellipsis; white-space: nowrap;/);
 assert.match(line,/color: var\(--tinta-2\);/);
 assert.match(rule('details[open] > summary .row-merge, .mesa-case-facts .row-merge'),/white-space: normal;/);
 for(const selector of ['.row-merge','.row-merge strong','.merge-group','.merge-group + .merge-group','.merge-solution','.merge-list','.merge-list li','.merge-list small']){
  const body=rule(selector);
  assert.doesNotMatch(body,/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|box-shadow|text-shadow/i,selector);
 }
});

test('«Búsqueda semanal»: el interruptor va aparte y cada casilla de nicho guarda la lista entera; un nicho que no existe no se envía',async()=>{
 const weekly=(body:any={})=>({schedule:body.weekly??'off',niches:body.weeklyNiches??[],sources:['web_scout'],lastAt:null,nextAt:null});
 let saved:any={};
 const current=(extra:Record<string,unknown>={})=>signalsReply({sources:CURRENT_SOURCES,scheduleLimits:{runCapUsd:1,reserveUsd:5,blockedReason:null},scheduleSources:['hacker_news','stack_exchange'],weekly:weekly(saved),...extra});
 const options:any={signals:current(),respond:(path:string,init:any)=>{if(path!=='/api/signals/schedule')return undefined;saved={...saved,...JSON.parse(init.body)};return current();}};
 const app=await signalsApp(options);
 const ticked=()=>[...app.markup().matchAll(/data-weekly-niche="([a-z0-9-]+)" data-focus-key="weekly-niche:[a-z0-9-]+" checked/g)].map(match=>match[1]);
 const niches=(JSON.parse(JSON.stringify(current())).niches as any[]).filter(niche=>niche.enabled).map(niche=>niche.id);
 assert.ok(niches.length>=2,'hacen falta dos nichos activos');
 assert.deepEqual(ticked(),[]);
 assert.match(app.markup(),/Nichos · ninguno marcado/);
 await app.viewEvent('change',{dataset:{weeklyNiche:niches[1]},checked:true});await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(app.posts(),[{path:'/api/signals/schedule',body:{weeklyNiches:[niches[1]]}}]);
 await app.viewEvent('change',{dataset:{weeklyNiche:niches[0]},checked:true});await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(app.posts()[1],{path:'/api/signals/schedule',body:{weeklyNiches:[niches[1],niches[0]]}});
 assert.deepEqual(ticked().sort(),[niches[0],niches[1]].sort());
 await app.viewEvent('change',{dataset:{weeklyNiche:niches[1]},checked:false});await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(app.posts()[2],{path:'/api/signals/schedule',body:{weeklyNiches:[niches[0]]}});
 // The switch sends only itself, and the folded control says the pass is on.
 await app.viewEvent('change',{id:'signal-weekly',checked:true});await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(app.posts()[3],{path:'/api/signals/schedule',body:{weekly:'weekly'}});
 assert.match(app.markup(),/id="signal-weekly"[^>]* checked/);
 assert.match(app.markup(),/data-focus-key="setting:weekly"><span>Búsqueda semanal<\/span><span class="setting-status">Activa<\/span>/);
 for(const weeklyNiche of ['no-existe','__proto__'])await app.viewEvent('change',{dataset:{weeklyNiche},checked:true});
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(app.posts().length,4);
});

test('Nichos es una vista con entrada en la navegación: carga /api/signals, activa con el interruptor y borra desde el editor',async()=>{
 const app=ui('#overview',createWorld(0),{signals:signalsReply({running:false})});
 assert.equal(app.click({view:'niches'}),true);assert.equal(app.location.hash,'#niches');
 assert.equal(app.elements.get('#page-title').textContent,'Nichos');
 await app.signalRead();
 assert.ok(app.requests.some((request:any)=>request.path==='/api/signals'));
 // Without counts yet, by name.
 assert.match(app.markup(),/<ul class="niche-table">.*data-niche-row="autonomos".*data-niche-row="turnos"/s);
 // The switch saves at once; it is the only control of a row besides the name.
 await app.viewEvent('change',{dataset:{nicheSwitch:'turnos'},checked:false});await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(app.posts(),[{path:'/api/signals/niches',body:{id:'turnos',enabled:false}}]);
 // The name opens the editor; deleting lives there, for an existing niche only.
 app.click({nicheEdit:'autonomos'});
 assert.equal(app.elements.get('#niche-dialog').open,true);assert.equal(app.elements.get('#niche-title').textContent,'Editar nicho');
 assert.equal(app.elements.get('#niche-delete-open').hidden,false);assert.equal(app.elements.get('#niche-delete-open').disabled,false);
 assert.equal(app.elements.get('#niche-delete-busy').hidden,true);
 for(const handler of app.elements.get('#niche-delete-open').listeners.click)handler({});
 assert.equal(app.elements.get('#niche-dialog').open,false);assert.equal(app.elements.get('#niche-delete-dialog').open,true);
 assert.equal(app.elements.get('#niche-delete-name').textContent,'«Autónomos»');
 app.click({action:'niche-new'});
 assert.equal(app.elements.get('#niche-delete-open').hidden,true);
 // With a job running, deleting waits and says why.
 const busy=ui('#niches',createWorld(0),{signals:signalsReply({running:true,runningKind:'search'})});await busy.run('loadSignals()');
 busy.click({nicheEdit:'turnos'});
 assert.equal(busy.elements.get('#niche-delete-open').disabled,true);assert.equal(busy.elements.get('#niche-delete-busy').hidden,false);
});

test('Señales sitúa los controles de búsqueda antes de los problemas a cualquier ancho',async()=>{
 let listener:any=null;
 const query={matches:true,addEventListener:(type:string,handler:Function)=>{if(type==='change')listener=handler;}};
 const world=createWorld(0);world.opportunities=[signalCard()];
 const app=await signalsApp({matchMedia:(wanted:string)=>{
  if(wanted==='(prefers-reduced-motion: reduce)')return {matches:false};
  assert.equal(wanted,'(max-width: 720px)');
  return query;
 }},world);
 const expected=/^<div class="mesa-signals"><aside [^>]+><section class="runbar".*<\/aside><section class="problems signals-clusters"/s;
 assert.match(app.markup(),expected);
 query.matches=false;listener();
 assert.match(app.markup(),expected);
 // Outside Señales a change of width repaints nothing.
 app.click({view:'overview'});const before=app.markup();query.matches=true;listener();assert.equal(app.markup(),before);
});

test('el barrio excluye oportunidades reales y el enlace solo muestra las simuladas',()=>{
 const world=createWorld(0);
 world.opportunities=[signalCard(),signalCard({id:'simulada',provenance:{realSignal:false},synthetic:true}),signalCard({id:'archivada',status:'dismissed',provenance:{realSignal:false},synthetic:true})];
 const app=ui('#overview',world);
 assert.match(app.markup(),/1<\/span> oportunidad simulada<\/a>/);
 app.click({view:'opportunities',metric:'opportunities',section:'list'});
 assert.equal(app.run('opportunityOriginFilter'),'synthetic');
 assert.deepEqual(JSON.parse(app.run('JSON.stringify(opportunityList().shown.map(item=>item.id))')),['simulada']);
});

test('Nichos busca sin tildes y las cifras aplican el filtro de casos sin editar',async()=>{
 const world=createWorld(0);
 world.opportunities=[signalCard(),signalCard({id:'otro',nicheId:'autonomos'})];
 const app=await signalsApp({},world);
 app.click({view:'niches'});
 await app.viewEvent('input',{id:'niche-search',value:'autonomos'});
 assert.match(app.markup(),/data-niche-row="autonomos"/);
 assert.doesNotMatch(app.markup(),/data-niche-row="turnos"/);
 app.click({nicheCases:'autonomos',scope:'ready'});
 assert.equal(app.location.hash,'#signals');
 assert.equal(app.run('signalsState.niche'),'autonomos');
 assert.equal(app.run('signalsState.threshold'),'ready');
 app.click({view:'niches'});
 app.click({nicheCases:'autonomos',scope:'active'});
 assert.equal(app.location.hash,'#opportunities');
 assert.equal(app.run('opportunityQuery'),'nicho:autonomos');
 assert.deepEqual(JSON.parse(app.run('JSON.stringify(opportunityList().shown.map(item=>item.id))')),['otro']);
 assert.equal(app.run('opportunityOriginFilter'),'real');
 assert.deepEqual(app.posts(),[]);
});

test('el desglose de las últimas 50 llamadas distingue fase, ficha, coste y retenciones',async()=>{
 const recent=[
  {id:'captar',operationGroup:'diaria',operationPhase:'capture',purpose:'Captar',actualUsd:1.75,status:'settled'},
  {id:'estudiar',operationGroup:'diaria',operationPhase:'auto_research',purpose:'Explorar',cardTitle:HOSTILE,nicheName:'Dietética',reservedUsd:.25,status:'reserved'},
  {id:'liberar',operationGroup:'diaria',operationPhase:'auto_research',purpose:'Consultar',maxUsd:2,status:'released',usage:{observerRelease:{reconciliationStatus:'unconfirmed'}}},
 ];
 const app=ui('#budget',createWorld(0),{fixture:{budget:{recent}}});
 assert.match(app.markup(),/Últimas 50 llamadas/);
 assert.equal((app.markup().match(/class="usage-group"/g)||[]).length,1);
 assert.match(app.markup().replace(/<[^>]+>/g,''),/3 llamadas · 1,7500 USD registrado · 0,2500 USD reservado · hasta 2,0000 USD liberado sin confirmar/);
 assert.doesNotMatch(app.markup(),/<img/);
 await app.viewEvent('input',{id:'usage-search',value:'dietetica'});
 assert.match(app.markup(),/Explorar/);assert.doesNotMatch(app.markup(),/Captar/);
 await app.viewEvent('change',{id:'usage-phase',value:'Captación'});
 assert.match(app.markup(),/Ninguna llamada coincide/);
});

test('conciliar una liberación histórica sin cargo requiere una elección explícita',async()=>{
 const released={id:'p',category:'research',purpose:'Investigar',released:true,maxUsd:2,cycleStart:'2025-03-01',cycleEnd:'2025-04-01'};
 const app=ui('#budget',createWorld(0),{fixture:{budget:{cycleStart:'2026-03-01',unconfirmedReleases:[released]}}});
 assert.match(app.markup(),/Liberada sin confirmar/);
 assert.match(app.markup(),/Ciclo de origen del 1 mar 2025/);
 app.click({releaseReservation:'p'});
 assert.equal(app.elements.get('#reservation-release-option').disabled,true);
 await app.submitForm('#reservation-form',{decision:'charge',reason:'Cargo revisado',actualUsd:'0'});
 assert.deepEqual(app.posts(),[]);
 await app.submitForm('#reservation-form',{decision:'none',reason:'No aparece en el extracto'});
 assert.deepEqual(app.posts(),[{path:'/api/budget/reservations/p/reconcile',body:{actualUsd:0,reason:'No aparece en el extracto'}}]);
});

test('redistribuir conserva el límite del ciclo y aumentarlo requiere marcarlo',async()=>{
 const app=ui('#budget',createWorld(0),{fixture:{budget:{limitUsd:85}}});
 app.run("openSettings('budget')");
 const form=app.elements.get('#settings-form');
 form.querySelector=()=>({disabled:false});
 const values={life:'30',research:'50',margin:'10',billingMode:'monthly',billingDay:'16'};
 await app.submitForm('#settings-form',values);
 assert.deepEqual(app.posts(),[]);
 assert.match(app.elements.get('#settings-error').textContent,/superan el límite/);
 await app.submitForm('#settings-form',{...values,research:'40'});
 assert.equal(Object.hasOwn(app.posts()[0].body,'monthlyLimitUsd'),false);
 assert.deepEqual(app.posts()[0].body.allocations,{life:30,research:40,margin:10});
 app.run("openSettings('budget')");
 await app.submitForm('#settings-form',{...values,changeBudgetLimit:'on'});
 assert.equal(app.posts()[1].body.monthlyLimitUsd,90);
});
test('un enlace directo a una descartada de prioridad baja abre la pestaña pedida y otro inexistente oculta las acciones',()=>{
 const world=createWorld(0);
 world.opportunities=[signalCard({id:'active'}),signalCard({id:'stored',status:'dismissed',researchPriority:'low',dismissalReason:'Ya existe'})];
 const app=ui('#opportunities/case/stored/history',world);
 assert.match(app.markup(),/data-opportunity-card="stored"/);
 assert.match(app.markup(),/id="mesa-tab-history"[^>]+aria-selected="true"/);
 assert.doesNotMatch(app.markup(),/data-opportunity-card="active"/);
 app.location.hash='#opportunities/case/missing/signal';
 assert.match(app.markup(),/Expediente no disponible/);
 assert.doesNotMatch(app.markup(),/data-review-dismiss|data-opportunity-card=/);
 app.location.hash='#opportunities';
 assert.match(app.markup(),/data-opportunity-card="stored"/);
});

test('la bandeja de un nicho coincide por identificador y la búsqueda textual recupera más que la primera cita',()=>{
 const world=createWorld(0);
 world.opportunities=[signalCard({id:'short'}),signalCard({id:'long',nicheId:'turnos-medicos',research:{alternatives:[{name:'Tándem'}]}})];
 const app=ui('#opportunities',world);
 app.run("opportunityQuery='nicho:turnos';renderView()");
 assert.match(app.markup(),/data-opportunity-choice="short"/);
 assert.doesNotMatch(app.markup(),/data-opportunity-choice="long"/);
 app.run("opportunityQuery='tandem';renderView()");
 assert.match(app.markup(),/data-opportunity-choice="long"/);
 assert.match(app.markup(),/<span class="mesa-match">Tándem/);
 app.run("opportunityQuery='inexistente';renderView()");
 assert.doesNotMatch(app.markup(),/Usar modo revisión|data-opportunity-card=/);
});

test('un informe provisional muestra cita, conclusión y contraste en orden, una decisión negativa mantiene la creación manual en Idea',()=>{
 const world=createWorld(0);
 world.opportunities=[signalCard({id:'comparison',status:'observing',research:{summary:'Informe extenso',recommendation:'explore',
  assessment:'provisional',nextTest:'Agotar la despensa',counterEvidence:['Existe el cálculo de la compra'],
  citationDiagnostics:{results:17,reason:'Falta comprobar <un paso>'}},
  interviewReview:{ready:false,note:'Falta tiempo'},eligibility:{...signalCard().eligibility,canIdea:true,canReviewInterviews:true}})];
 const app=ui('#opportunities',world,{fixture:readyFixture()});
 const html=app.markup();
 assert.match(html,/class="mesa-proof".*<blockquote>«Se me borran los turnos.*Informe extenso.*Falta comprobar &lt;un paso&gt;.*Agotar la despensa.*Existe el cálculo de la compra.*17 resultados/s);
 assert.equal(html.split('Informe extenso').length,2);
 assert.equal(html.split('Agotar la despensa').length,2);
 assert.match(html,/class="button" data-contrast-open="contrast"/);
 assert.match(html,/Opcional · Guarda lo que pasó/);
 assert.doesNotMatch(html,/class="button primary[^"]*" data-(?:idea|lab|prototype)=/);
 assert.match(html,/id="mesa-pane-idea".*data-idea="comparison"/s);
});

test('Consumo consulta el coste acumulado solo bajo petición, escapa títulos y diferencia coste incompleto',async()=>{
 const app=ui('#budget',createWorld(0),{respond:(path:string)=>path.startsWith('/api/budget/cohort?')?{
  approvals:1,approvalsMissingCost:1,approvalsWithinTarget:0,costPerApprovalUsd:null,signalWorkUsd:2,
  ledgerUsd:2,asOf:1000,allocationMicroUsd:{direct:2000000},cards:[{id:'one',title:'<Caso>',directUsd:2,sharedUsd:0,integralUsd:null}],
 }:undefined});
 assert.ok(!app.requests.some(r=>r.path.includes('/cohort')));
 await app.viewEvent('change',{id:'cohort-since',value:'2026-01-01'});
 app.click({action:'cohort'});
 await new Promise(resolve=>setImmediate(resolve));
 assert.ok(app.requests.some(r=>r.path==='/api/budget/cohort?since=2026-01-01'));
 assert.match(app.markup(),/0 de 5 fichas dentro del objetivo/);
 assert.match(app.markup(),/#opportunities\/case\/one\/history.*&lt;Caso&gt;.*Coste incompleto/s);
 assert.deepEqual(app.posts(),[]);
});

test('Idea distingue un informe antiguo de los resultados sin citas y deja la prueba manual en segundo plano',()=>{
 for(const [report,label] of [
  [{sources:[{url:'https://example.test/'}]},'Revisar el informe anterior'],
  [{assessment:'provisional',searchResults:[{url:'https://example.test/'}],sources:[]},'Ver qué evidencia falta'],
 ] as const){
  const world=createWorld(0);
  world.opportunities=[signalCard({caseVersion:'v1',status:'observing',research:{...report,recommendation:'explore'},
   eligibility:{...signalCard().eligibility,ideaBlockedReason:'Falta una cita decisiva que respalde el hueco en la investigación.'}})];
  const app=ui('#opportunities/case/signal-1/idea',world,{fixture:readyFixture()});
  const html=app.markup().split('id="mesa-pane-idea"')[1].split('id="mesa-pane-history"')[0];
  assert.ok(html.includes(label));
  assert.match(html,/Explorar hipótesis.*aria-describedby="idea-guide:signal-1"[^>]*disabled.*Anotar prueba manual/s);
  assert.doesNotMatch(html,/Sin idea vigente|Falta una cita decisiva/);
 }
});

test('Consumo explica el denominador de evidencia y distingue la ausencia de comparaciones de un cero',()=>{
 const app=ui('#budget',createWorld(0),{fixture:{budget:{researchOutcomes:{
  total:9,legacy:4,withCitations:2,supported:1,comparablePairs:0,verdictChanges:0,contradictions:1,reviewedContradictions:0,
 }}}});
 assert.match(app.markup(),/Evidencia de las investigaciones.*2 de 5.*1 de 5.*Sin casos.*0 de 1/s);
});
