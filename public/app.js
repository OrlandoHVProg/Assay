import {trUI,appLocale,language,initializeLanguage} from './language.js';
import {icon, mountIcons} from './icons.js';
import {readCase,nextStep} from './decisions.js';
import {renderBusiness,installBusiness} from './business.js';
import {researchNotice,citationCounts,citationReason,installHypotheses,renderHypotheses} from './hypotheses.js';
import {interviewEvidence} from './validation.js';
import {renderPotential} from './potential.js';
import {bindContrast,renderContrast,renderContrastHistory} from './contrast.js';
import {caseHref,METRIC_DESTINATIONS,metricHref,parseNavigation,navigationHref,householdGroups,dayGroups,HOME_VIEW,NEIGHBORHOOD_VIEWS} from './navigation.js';
import {residentToolSummary} from './resident-tools.js';
import {neighborhoodLighting} from './neighborhood-model.js';
import {cardsById,clusterStage,matchesClusterFilter,RUN_SOURCES,REDDIT_CHROME_HELP,STACK_QUERY_HELP,QUERY_FIELD_OPTIONS,isRealSignal,matchesOrigin,renderOriginChip,renderNewSignalsNote,renderSimilarNote,renderCoverageNote,renderEvidenceCounts,renderSignalEvidence,renderResearchReport,researchHeading,renderResolutionNotice,renderIdea,renderIdeaBody,renderLab,renderLabBody,renderNeighborhood,renderNeighborhoodBody,verifiedQuotes,independentOrigins,renderTaskChoices,suggestedQueries,normalizeSignals,runPlan,capturePlan,pendingAnalysisPlan,runOutcome,renderSignalsView,renderNiches,signalsStatus,manualInput,nicheSchedule,nicheFormValues,nicheInput,queryAddition,CLUSTER_FILTERS,clusterPriority,opportunityPriority,sortOpportunities,hasExplorableReport,renderOpportunityNature,natureInput,natureSavedMessage,reclassifyPlan,mergePlan,renderMergeLine,signalsJobNoun,nicheDefaultsInput,unreviewedCards,SIGNAL_PANELS,renderQuote,renderStages,renderRowLead,renderRowNature,researchVerdict,STAGE_NAMES,renderDemand,renderAddressableNotice,unaddressable,OWNER_ONLY_REASON,formatDate,QUEUE_PAGE_SIZE,listPage,renderListPagination} from './signals-view.js';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const num = (value, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback;
// Amounts of the budget carry two decimals everywhere. Only Consumo, for the cost of each call and a retained
// reservation, carries four fixed ones, so its column reads down the comma. A figure too small for its decimals is
// never shown as zero: it is «menos de 0,0001».
const TWO_DECIMALS = new Intl.NumberFormat(appLocale, {minimumFractionDigits:2, maximumFractionDigits:2});
const usd = value => TWO_DECIMALS.format(num(value));
const FOUR_DECIMALS = new Intl.NumberFormat(appLocale, {minimumFractionDigits:4, maximumFractionDigits:4});
const RESERVATION_DECIMALS = new Intl.NumberFormat(appLocale, {minimumFractionDigits:2, maximumFractionDigits:6});
const usdFine = value => num(value)>0&&num(value)<0.00005?`${trUI("menos de")} <span class="num">${FOUR_DECIMALS.format(0.0001)}</span>`:`<span class="num">${FOUR_DECIMALS.format(num(value))}</span>`;
// An amount always goes in mono, with «USD» behind it.
const amount = value => `<span class="num">${usd(value)}</span> USD`;
const fineAmount = value => `${usdFine(value)} USD`;
const INTEGER = new Intl.NumberFormat(appLocale, {useGrouping: 'always'});
const integer = value => INTEGER.format(num(value));
const CLOCK = new Intl.DateTimeFormat(appLocale,{hour:'2-digit',minute:'2-digit',timeZone:'Europe/Madrid'});
const SIM_DATE = new Intl.DateTimeFormat(appLocale,{weekday:'long',day:'numeric',month:'short',timeZone:'Europe/Madrid'});
// Every date of the panel comes from one format (formatDate, in signals-view.js): «22 nov», «22 nov, 13:56», and the year only when it is not this one.
const dateText = (value, options) => formatDate(value, options) || trUI('Sin fecha');
const array = value => Array.isArray(value) ? value : [];
const initials = name => String(name || '?').trim().split(/\s+/).slice(0,2).map(part=>part[0]).join('').toUpperCase();
const agentName = id => snapshot?.world?.agents?.find(agent => agent.id === id)?.name || trUI('Habitante');
let snapshot = null;
const initialRoute=parseNavigation(location.hash);
let currentView=initialRoute.view;
let currentSection=initialRoute.section;
let activityDate=null;
const ACTIVITY_PAGE_SIZE=80;
let activityLimit=ACTIVITY_PAGE_SIZE;
let neighborhoodView = null;
let neighborhoodMount = null;
let neighborhoodAttempted = false;
let parkedNeighborhood = null, neighborhoodExpiry;
let prefer2D = false;
try { prefer2D=sessionStorage.getItem('assay:map')==='2d'; } catch { /* Optional preference. */ }
let selectedResident = null;
let residentDetail = null, residentRequest = null, residentError = '';
let opportunityReview=null;
let residentTrigger = null;
let residentTriggerKey = null;
let residentQuery = '';
let opportunityFilter=currentSection==='talks'?'conversations':'all';
let opportunityStatusFilter = 'active';
let opportunityOriginFilter = 'all';
let opportunityShowLow = false;
let opportunityStageFilter = 'all';
let opportunityQuery = '';
let opportunitySearchTimer;
let opportunityQueueOpen = false;
let opportunityPageOffset = 0;
let opportunityPageLimit = QUEUE_PAGE_SIZE;
let queueFitFrame = null;
let queueResizeTimer;
const opportunityReading = new Map();
let loadingCaseFolds=null;
const opportunityAnimations = new Map();
const motionPreference = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
const opportunityEasing = 'cubic-bezier(.16, 1, .3, 1)';
// The selected card in both routes, its place in the queue, and the research waiting for confirmation.
let reviewId = null;
let reviewIndex = 0;
let reviewConfirm = null;
let researchQuote = null;
let interviewDecision = null;
let usagePageOffset = 0;
const usageFilters={query:'',cycle:'',phase:'',mode:'group'};
let pendingOpportunityFocus = initialRoute.caseId??null;
if(initialRoute.caseId)opportunityReading.set(initialRoute.caseId,initialRoute.pane);
let caseMatches=null;
const keepDrafts=new Map();
let signalsData = null;
let signalsVersion = 0;
let signalsReadSequence = 0;
let signalsMetadataSequence = 0;
let signalsPageReady = false;
const viewReads = document.documentElement?.dataset.panelReads==='view';
const NAVIGATION_MAX_AGE_MS = 10000;
const viewSnapshots = new Map(), stateReads = new Map();
const signalReads = new Map(), signalReadTimes = new Map(), signalReadErrors = new Map();
const opportunityDetails = new Map(), opportunityReads = new Map(), opportunityErrors = new Map();
const problemDetails = new Map(), problemReads = new Map(), problemErrors = new Map();
// clusterFilter and natureDrafts live here, not in the page: a poll or a repaint never resets the filter or an unsaved correction.
// `panel` is the secondary panel open under the row of actions: 'niches', 'manual' or none.
const signalsState = {sources:RUN_SOURCES.filter(name=>!['github_issues','discourse'].includes(name)),customSources:false,confirmRun:null,captureCap:'1.00',nicheIds:null,nicheSearch:{run:'',weekly:''},autoResearch:0,clusterFilter:'play',threshold:'',heldRun:'',looseOffset:0,pageOffset:0,pageLimit:QUEUE_PAGE_SIZE,query:'',niche:'',clusterId:null,clusterDetailOpen:false,natureDrafts:new Map(),manual:{nicheId:'',text:'',url:''},manualError:'',panel:null,retireDefaults:false};
let nichePageOffset = 0, nicheQuery = '', nicheSort = 'decision', nicheDays = 30;
let nicheEditing = null;
let nicheDeleting = null;
let queryTarget = null;
let reservationReleasing = null;
const dialogTriggers = new Map();
// A control that leaves the page for good hands the focus to a stable neighbour instead of dropping it on the page:
// the link to Configuración under Reddit goes once its credentials are saved, and the menu it sat in stays.
const FOCUS_HEIRS=Object.freeze({'run-source:reddit:settings':'menu:settings'});
let renderedView = null;
let renderedMarkup = null;
let parkedFocusKey = null;
let controlVersion = 0;
let lastPollError = '';
let initialTime = null;
let lastRefresh = null;
let modeBusy = false;
let modelCatalog = {};
let editingSettingsRevision;
let railMarkup = '';
const busy = new Set();
const headings={overview:trUI('Resumen'),residents:trUI('Habitantes'),conversations:trUI('Actividad'),signals:trUI('Señales'),niches:trUI('Nichos'),opportunities:trUI('Oportunidades'),budget:trUI('Consumo')};
// The filters survive a reload of the tab: they are kept for the session, and each one is checked against what it may hold.
const FILTERS_KEY='assay:filters';
let savedFilters=null;
function storedFilters(){
 try{const value=JSON.parse(sessionStorage.getItem(FILTERS_KEY)||'null');return value&&typeof value==='object'&&!Array.isArray(value)?value:{};}
 catch{return {};}
}
function saveFilters(){
 const value=JSON.stringify({cluster:signalsState.clusterFilter,status:opportunityStatusFilter,origin:opportunityOriginFilter,stage:opportunityStageFilter,low:opportunityShowLow,opportunityQuery});
 if(value===savedFilters)return;
 savedFilters=value;
 try{sessionStorage.setItem(FILTERS_KEY,value);}catch{/* No storage (private mode, tests): the filters last as long as the page. */}
}
{
 const kept=storedFilters();
 if(CLUSTER_FILTERS.includes(kept.cluster))signalsState.clusterFilter=kept.cluster;
 if(['active','resolved'].includes(kept.status))opportunityStatusFilter=kept.status;
 if(['all','real','synthetic'].includes(kept.origin))opportunityOriginFilter=kept.origin;
 if(['all','pending','researched','explore','decision','contrast','missing','waiting','changed','contradiction','interviews'].includes(kept.stage)&&allowedStage(kept.stage))opportunityStageFilter=kept.stage;
 if(typeof kept.opportunityQuery==='string')opportunityQuery=kept.opportunityQuery.slice(0,200);
 if(typeof kept.low==='boolean')opportunityShowLow=kept.low;
}
/** True when the focus fell to the page: its control was removed or disabled by what just happened. */
function focusLost(){const active=document.activeElement;return !active||active===document.body||active.isConnected===false;}

initializeLanguage();
mountIcons();

async function api(path, options = {}) {
 const controller = new AbortController();
 const timeout = setTimeout(() => controller.abort(), options.long ? 180000 : 15000);
 try {
   const headers={'Content-Type':'application/json','X-Assay-Language':language};
   if(options.validator)headers['If-None-Match']=options.validator;
   const response = await fetch(path, {method:options.method || 'GET',headers,...(options.body ? {body:JSON.stringify(options.body)} : {}),signal:controller.signal,cache:'no-store'});
   if(response.status===304&&options.includeTag)return {data:null,tag:options.validator};
   const type = response.headers.get('content-type') || '';
   const result = type.includes('json') ? await response.json() : null;
   if (!response.ok) throw Object.assign(new Error(trUI(result?.error?.message || result?.error || result?.message) || `${trUI("No se pudo completar la acción (")}${response.status}).`),{status:response.status,originalMessage:result?.error?.message || result?.error || result?.message});
   return options.includeTag?{data:result,tag:response.headers.get('etag')}:result;
 } catch (error) {
   if (error.name === 'AbortError') throw new Error(trUI('El servidor está tardando en responder. Puedes volver a intentarlo.'));
   if (error instanceof TypeError) throw new Error(trUI('No hay conexión con el servidor local. Comprueba que siga en marcha.'));
   throw error;
 } finally { clearTimeout(timeout); }
}

function normalize(data) {
 const world = data?.world || {};
 return {...data,world:{...world,agents:array(world.agents),events:array(world.events),opportunities:array(world.opportunities),stats:world.stats || {},toolCatalog:array(world.toolCatalog)},budget:data?.budget || {},connection:data?.connection || {},system:data?.system || {}};
}

function applySnapshot(data, {force = false} = {}) {
 const sameSignalState=data?.view==='signals'&&panelStateView(snapshot?.view)==='signals';
 const previousCards=sameSignalState?snapshot.world.opportunities:null;
 // A scheduled run can begin and end between two idle polls, without creating any cards.
 const missedRun=sameSignalState&&data.system?.lastSignalRun&&snapshot.system.lastSignalRun!==data.system.lastSignalRun
  &&!signalsData?.running&&!signalsData?.runs.some(run=>run.id===data.system.lastSignalRun);
 snapshot = normalize(data);
 if(missedRun||(previousCards&&signalCardMembershipChanged(previousCards,snapshot.world.opportunities))){
  invalidateSignalReads();
  pollSignals();
 }
 lastRefresh = Date.now();
 lastPollError = '';
 if (!initialTime && snapshot.world.simTime) initialTime = Number(snapshot.world.simTime);
 renderHeader({syncSpeed:force});
 const focused = $('#view-content').contains(document.activeElement) && document.activeElement.matches('input,textarea,select');
 if (force || !focused) renderView();
 if(currentView==='opportunities'&&!reviewActive()&&pendingOpportunityFocus)focusPendingOpportunity();
 loadDemand();
 if(selectedResident){
  const person=snapshot.world.agents.find(item=>item.id===selectedResident);
  if(person?.detailRevision!==undefined&&residentDetail?.revision!==person.detailRevision&&!residentError)void loadResident(selectedResident);
  if(!$('#resident-detail').contains(document.activeElement))renderResident();
 }
}
function signalCardMembershipChanged(before,after){
 const previousCards=before.filter(isRealSignal),currentCards=after.filter(isRealSignal);
 return previousCards.length!==currentCards.length||currentCards.some((card,index)=>{
  const previous=previousCards[index];
  return card.id!==previous.id||(card.status==='dismissed')!==(previous.status==='dismissed');
 });
}

// Signals and Niches receive the same compact world, budget and connection data.
const panelStateView = view => view==='niches'?'signals':view;
function cachedSnapshot(view) {
 const cached=viewSnapshots.get(panelStateView(view));
 return cached?.version===controlVersion?cached:null;
}
function freshRead(read) {return read && Date.now()-read.at<NAVIGATION_MAX_AGE_MS;}
function refresh({force = false, reuse = false} = {}) {
 if(force)controlVersion++;
 const version=controlVersion, view=panelStateView(currentView);
 const path=viewReads?`/api/state?view=${view}`:'/api/state';
 const cached=cachedSnapshot(view);
 if(reuse&&!force&&freshRead(cached))return Promise.resolve();
 if(stateReads.get(path)?.version===version)return stateReads.get(path).promise;
 const current=()=>version===controlVersion&&(!viewReads||view===panelStateView(currentView));
 const request={version,promise:null};
 request.promise=api(path,{includeTag:viewReads,validator:cached?.tag}).then(result=>{
  if(version!==controlVersion)return;
  const data=viewReads?(result.data??cached?.data):result;
  if(viewReads&&data)viewSnapshots.set(view,{data,tag:result.tag,version,at:Date.now()});
  if(!current())return;
  if(data&&(result.data||!viewReads||panelStateView(snapshot?.view)!==view))applySnapshot(data,{force});
  else {lastRefresh=Date.now();lastPollError='';$('#sync-status').hidden=true;}
 },error=>{
  if(!current())return;
  const link=$('#sync-status');link.hidden=false;
  link.innerHTML=`<span class="state-mark" data-state="off"></span><strong>${trUI("Sin conexión con el servidor local")}</strong>`;
  if(!snapshot)$('#view-content').innerHTML=`<div class="empty-state"><h2>${trUI("Sin conexión")}</h2><p>${esc(error.message)}</p><button class="button primary error-retry" data-action="refresh">${icon('refresh')}${trUI("Volver a conectar")}</button></div>`;
  else if(lastPollError!==error.message)toast(error.message,true);
  lastPollError=error.message;
 }).finally(()=>{if(stateReads.get(path)===request)stateReads.delete(path);});
 stateReads.set(path,request);
 return request.promise;
}

function isCycleValid() {
 const start = new Date(snapshot?.budget?.cycleStart || '').getTime();
 const end = new Date(snapshot?.budget?.cycleEnd || '').getTime();
 const now = Date.now();
 return Boolean(snapshot?.connection?.billingConfigured && Number.isFinite(start) && Number.isFinite(end) && end > start && now >= start && now < end);
}
function claudeReady() { return Boolean(snapshot?.connection?.localModel || snapshot?.connection?.configured && isCycleValid()); }
/** Whether paid work can run and, if not, the one thing in the way. Mirrors the gate of the server, from the snapshot. */
function claudeStatus() {
 const {connection,budget}=snapshot,pilot=budget.pilot||{};
 const label=esc(connection.providerLabel||'Claude');
 const off=reason=>({state:'off',label:label+` ${trUI("no disponible")}`,reason});
 if(connection.demo)return {state:'off',label:trUI('Demo local'),reason:trUI('Ejemplos ficticios. Sin gasto.')};
 if(connection.localModel)return {state:'ok',label:'Ollama · Local',reason:''};
 if(!connection.configured)return off(trUI('Falta la clave de API.'));
 if(!connection.billingConfigured)return off(trUI('Falta el ciclo de facturación.'));
 if(!isCycleValid())return off(trUI('El ciclo de facturación no está vigente.'));
 if(budget.blockedReason||budget.exhausted)return off(typeof budget.blockedReason==='string'&&budget.blockedReason?budget.blockedReason:trUI('El presupuesto del ciclo está agotado.'));
 if(pilot.enabled&&(pilot.exhausted||pilot.timeExhausted))return off(trUI('El piloto ha terminado.'));
 if(pilot.enabled)return {state:'limited',label:label+` ${trUI("limitado")}`,reason:trUI('Piloto activo: buscar e investigar quedan bloqueados.')};
 return {state:'ok',label:label+` ${trUI("disponible")}`,reason:''};
}
/** Keep the research balance and Claude status available from every screen. */
function renderRail() {
 const {budget}=snapshot,research=budget.categories?.research,limit=num(research?.limitUsd),claude=claudeStatus();
 let occupied=0,balance=trUI('Sin presupuesto configurado');
 let deposit=`<div class="deposit-head"><h2 id="deposit-title">${trUI("Investigación")}</h2></div><p class="deposit-note">${trUI("Sin presupuesto configurado")}</p>`;
 if(research&&limit>0){
  const spent=Math.max(0,num(research.spentUsd)),reserved=Math.max(0,num(research.reservedUsd)),free=Math.max(0,research.remainingUsd!=null?num(research.remainingUsd):limit-spent-reserved);
  const share=value=>Math.min(100,Math.round(value/limit*10000)/100);
  occupied=share(spent+reserved);
  balance=`${trUI("Gastado")} ${usd(spent)} ${trUI("USD, reservado")} ${usd(reserved)} ${trUI("USD, libre")} ${usd(free)} ${trUI("USD de")} ${usd(limit)} USD`;
  const renewal=isCycleValid()?formatDate(budget.cycleEnd):'';
  deposit=`<div class="deposit-head"><h2 id="deposit-title">${trUI("Investigación")}</h2><span>${usd(limit)} USD</span></div><div class="deposit-tank" aria-hidden="true"><span class="spent" style="width:${share(spent)}%"></span><span class="reserved" style="width:${share(reserved)}%"></span></div><dl class="deposit-figures"><div><dt>${trUI("Gastado")}</dt><dd>${usd(spent)}</dd></div><div><dt>${trUI("Reservado")}</dt><dd>${usd(reserved)}</dd></div><div><dt>${trUI("Libre")}</dt><dd>${usd(free)}</dd></div></dl>${renewal?`<p class="deposit-note">${trUI("Se renueva el")} ${esc(renewal)}</p>`:''}`;
 }
 // Under the state, the reason is a caption of one sentence: it goes without its period.
 const state=`<span class="state-mark" data-state="${claude.state}"></span><strong>${claude.label}</strong>${claude.reason?`<span>${esc(claude.reason.replace(/\.$/u,''))}</span>`:''}`;
 // A poll that changes nothing leaves the rail alone: no lost selection, nothing announced twice.
 const markup=deposit+state+occupied;
 if(railMarkup===markup)return;
 railMarkup=markup;
 $('#research-gauge-used').setAttribute('stroke-dasharray',`${occupied} 100`);
 $('#service-summary-detail').textContent=balance;
 $('#research-deposit').innerHTML=deposit;$('#claude-state').innerHTML=state;
}
/** Notices of the simulated neighbourhood stay in its views; a spending limit is everybody's business. */
function renderBanner() {
 const {world}=snapshot,banner=$('#system-banner'),barrio=NEIGHBORHOOD_VIEWS.includes(currentView);
 if(snapshot.connection.demo){
  banner.hidden=false;
  banner.innerHTML=`<span>${trUI("Demo · Datos ficticios. Los cambios se borran al salir.")}</span><a href="#opportunities/case/demo-turnos/idea">${trUI("Evaluar un ejemplo")}</a>`;
 } else if(!snapshot.connection.localModel&&!snapshot.connection.billingConfigured&&snapshot.connection.provider&&currentView==='signals'){
  banner.hidden=false;
  banner.innerHTML=`<span>${trUI("Empieza por elegir un nicho. Para analizar señales, configura la IA y asigna un presupuesto.")}</span><button class="text-button" data-action="settings">${trUI("Configurar")}</button>`;
 } else if (world.status === 'budget_paused') {
  banner.hidden = false;
  banner.innerHTML = `<span>${icon('info')} ${esc(trUI(world.pauseReason) || trUI('Simulación pausada por límite de consumo.'))}</span><button class="text-button" data-action="settings" data-settings-focus="budget">${trUI("Revisar presupuesto")} ${icon('arrow-right')}</button>`;
 } else if (barrio && world.mode === 'claude' && !isCycleValid()) {
  banner.hidden = false; banner.innerHTML = `<span>${trUI("La simulación de pago requiere un ciclo de facturación vigente.")}</span><button class="text-button" data-action="settings" data-settings-focus="budget">${trUI("Configurar ciclo")}</button>`;
 } else if(barrio&&world.status==='paused'&&world.pauseReason&&world.pauseReason!=='Pausa del observador'){
  banner.hidden=false;banner.innerHTML=`<span>${icon('info')} ${esc(trUI(world.pauseReason))}</span>`;
 } else {banner.hidden = true;}
}

function renderHeader({syncSpeed = false} = {}) {
 const {world,connection,system,budget} = snapshot;
 $('#city-name').textContent = world.city?.name || world.city || 'Puerto Claro';
 const activeClaude = world.mode === 'claude' && connection.enabled;
 renderRail();
 const time = new Date(num(world.simTime, Date.now()));
 $('#sim-clock').textContent = CLOCK.format(time);
 $('#sim-date').textContent = SIM_DATE.format(time).replace('.','');
 const started = num(world.startedAt || world.simStartedAt || system.simulationStartedAt || (world.stats.elapsedSimMinutes != null ? num(world.simTime)-num(world.stats.elapsedSimMinutes)*60000 : initialTime), initialTime);
 const day = world.day ?? world.simDay ?? (Math.max(1,Math.floor((num(world.simTime) - started)/86400000) + 1));
 $('#sim-day').textContent = `${trUI("Día")} ${integer(day)}`;
 const paused = world.status !== 'running';
 const speedSelect = $('#speed-select');
 if (syncSpeed || document.activeElement !== speedSelect) speedSelect.value = String(world.speed || 1);
 // The measured speed is only worth a word while the barrio runs and it differs from the one asked for.
 const measured = system.effectiveSpeed, asked = num(world.speed, 1);
 const real = paused ? '' : !Number.isFinite(measured) ? trUI('Midiendo…') : Math.abs(measured - asked) < 0.05 ? '' : `real ${new Intl.NumberFormat(appLocale,{maximumFractionDigits:1}).format(measured)}×`;
 if ($('#effective-speed').textContent !== real) $('#effective-speed').textContent = real;
 const waiting = activeClaude && !paused && (world.hasPendingDecision??Boolean(world.pendingDecision)) ? (connection.provider&&connection.provider!=='anthropic'?trUI('Esperando al modelo'):trUI('Esperando a Claude')) : '';
 const waitStatus = $('#simulation-wait');
 if (waitStatus.textContent !== waiting) waitStatus.textContent = waiting;
 $('#pause-button').dataset.action = paused ? 'resume' : 'pause';
 $('#pause-button').setAttribute('aria-label',paused ? trUI('Reanudar simulación') : trUI('Pausar simulación'));
 $('#pause-button').innerHTML = `${icon(paused?'play':'pause')}<span>${paused?trUI('Reanudar'):trUI('Pausar')}</span>`;
 $('#pause-button').disabled = busy.has('control');
 speedSelect.disabled = busy.has('control');
 renderBanner();
 $('#sync-status').hidden = true;
}

function renderNavigation(){
 const title=currentView==='residents'&&currentSection==='households'?trUI('Hogares'):currentView==='residents'&&currentSection==='council'?trUI('Mentores'):reviewActive()?trUI('Revisión de oportunidades'):headings[currentView]||headings[HOME_VIEW];
 $('#page-title').textContent=title;
 // The city, its clock and its controls belong to the simulated neighbourhood: they only show in its views.
 const barrio=NEIGHBORHOOD_VIEWS.includes(currentView);
 $$('.nav-item').forEach(el=>{
  const active=el.dataset.navGroup==='barrio'?barrio:el.dataset.view===currentView&&(!el.dataset.section||el.dataset.section===currentSection);
  el.classList.toggle('active',active);
  if(active)el.setAttribute('aria-current','page');else el.removeAttribute('aria-current');
 });
 $('#barrio-bar').hidden=!barrio;$('#barrio-tabs').hidden=!barrio;
 if(snapshot)renderBanner();
 document.title=`${title} · Assay`;
}
// Only save the position of the originating list. Reading a case never marks it as resolved.
function rememberSignals(link){
 if(currentView!=='signals'||!window.history?.replaceState)return;
 const list=$('.changes[open] ul');
 window.history.replaceState({signalsReturn:{key:link.dataset.focusKey,top:window.scrollY,changes:list?.scrollTop}},'');
}
function restoreSignals(){
 const saved=window.history?.state?.signalsReturn;
 if(!saved||currentView!=='signals')return;
 const changes=$('.changes');
 if(changes&&saved.changes!==undefined){
  changes.open=true;
  const list=$('ul',changes);
  if(list)list.scrollTop=saved.changes;
 }
 window.scrollTo({top:saved.top,behavior:'instant'});
 if(!focusKeyed(saved.key))focusKeyed('changes');
}
function applyRoute(){
 const wasReview=reviewActive(),route=parseNavigation(location.hash);currentView=route.view;currentSection=route.section;
 if(route.caseId){
  pendingOpportunityFocus=route.caseId;
  opportunityReading.set(route.caseId,route.pane);
  opportunityQueueOpen=false;
 }
 activityLimit=ACTIVITY_PAGE_SIZE;timeline=null;
 if(currentView==='conversations')opportunityFilter=currentSection==='talks'?'conversations':'all';
 // Back from the review, the list opens on the card that was on screen.
 if(wasReview&&currentView==='opportunities'&&!reviewActive()&&reviewId&&!pendingOpportunityFocus)pendingOpportunityFocus=reviewId;
 parkedFocusKey=null;reviewConfirm=null;
 $('#connection-panel').open=false;
 const stateView=panelStateView(currentView), changedState=Boolean(viewReads&&panelStateView(snapshot?.view)!==stateView);
 if(changedState){
  const cached=cachedSnapshot(stateView);
  if(cached){const disconnected=!$('#sync-status').hidden;snapshot=normalize(cached.data);renderHeader();if(disconnected)$('#sync-status').hidden=false;}
 }
 closeResident();renderNavigation();renderView();window.scrollTo({top:0,behavior:'instant'});$('#main').focus({preventScroll:true});
 if(changedState)void refresh({reuse:!pendingOpportunityFocus});
 if(currentView==='signals')restoreSignals();
 if(currentView==='signals'||currentView==='niches')void loadSignals({reuse:true});else loadDemand();
 if(reviewActive()){pendingOpportunityFocus=null;focusKeyed('review:card');}
 else if(currentView==='opportunities'){if(!changedState||snapshot?.view==='opportunities'&&snapshot.world.opportunities.some(card=>card.id===pendingOpportunityFocus))focusPendingOpportunity();}else pendingOpportunityFocus=null;
}
function focusPendingOpportunity(){
 const id=pendingOpportunityFocus;
 if(!id)return;
 const list=opportunityList();
 if(list.pending)return;
 pendingOpportunityFocus=null;
 if(!list.shown.some(item=>item.id===id))return;
 selectOpportunity(id,false,true);
}
/**
 * Oportunidades reads the signals once, for the proof of demand of the problem behind each real card. A failed
 * read is not repeated from here: Señales says so and offers to retry.
 */
function loadDemand(){
 if(currentView==='opportunities'&&!snapshot?.view&&!signalsData&&!signalReadError()&&snapshot?.world.opportunities.some(isRealSignal))void loadSignals();
}
function navigate(view,section){
 const href=navigationHref(view,section);
 if(location.hash===href)applyRoute();else location.hash=href;
}
window.addEventListener('hashchange',applyRoute);
renderNavigation();

/** What tells one unkeyed control from another: its kind, its id, where it leads and the data it carries. */
function focusSign(element){
 const summaryOf=element.tagName==='SUMMARY'?element.parentElement?.dataset?.evidence||'':'';
 return [element.tagName,element.id||'',element.getAttribute?.('href')||'',JSON.stringify(element.dataset||{}),summaryOf].join('|');
}
/** A control without a focus key is found again after a repaint by its sign and its place among the ones that share it. */
function focusMarkOf(element,root){
 if(!element?.tagName||typeof element.focus!=='function')return null;
 const tag=element.tagName.toLowerCase(),sign=focusSign(element);
 return {tag,sign,index:Math.max(0,$$(tag,root).filter(item=>focusSign(item)===sign).indexOf(element))};
}
/** One fixed live region says what is running in the view: a status rebuilt with every repaint is not announced. */
function viewStatus(){
 if(currentView==='signals')return signalsStatus(signalsData);
 if(currentView!=='opportunities')return '';
 const doing={research:trUI('Investigación en curso'),idea:trUI('Generando la idea'),lab:trUI('Ensayo de laboratorio en curso'),neighborhood:trUI('Pregunta al barrio en curso'),prototype:trUI('Prototipo en curso')};
 return snapshot.world.opportunities.map(o=>{const state=opportunityState(o),what=state.doing?doing[state.doing]:state.reviewing?trUI('Guardando la revisión'):'';return what?`${what}: ${String(o.title||trUI('oportunidad sin título')).slice(0,120)}.`:'';}).filter(Boolean).slice(0,3).join(' ');
}
/** Continue the reported fill from its current visible value across partial updates to the same phase. */
function readSignalMeter(content){
 if(currentView!=='signals'||motionPreference?.matches)return null;
 const track=$('.signals-meter',content);
 const meter=track&&$('.signals-meter-fill',track);
 if(!meter?.getBoundingClientRect)return null;
 const width=track.getBoundingClientRect().width;
 if(!width)return null;
 return {phase:track.dataset.phase,fraction:Number(track.style.getPropertyValue('--signal-fraction')),
  visible:meter.getBoundingClientRect().width/width,animation:meter.getAnimations?.().find(item=>item.id==='signals-progress')};
}
function continueSignalMeter(content,previous){
 if(!previous)return;
 const track=$('.signals-meter',content);
 if(!track||track.dataset.phase!==previous.phase)return;
 const meter=$('.signals-meter-fill',track);
 if(!meter?.animate)return;
 const next=Number(track.style.getPropertyValue('--signal-fraction'));
 if(next===previous.fraction){
  if(previous.animation?.effect)previous.animation.effect.target=meter;
 }else if(Number.isFinite(next)&&Math.abs(previous.visible-next)>.001){
  meter.animate([{transform:`scaleX(${previous.visible})`},{transform:`scaleX(${next})`}],
   {id:'signals-progress',duration:260,easing:'cubic-bezier(.16, 1, .3, 1)'});
 }
}
function renderView() {
 if (!snapshot) return;
 saveFilters();
 const status=$('#view-status'),statusNow=viewStatus();
 if(status.textContent!==statusNow)status.textContent=statusNow;
 const content = $('#view-content');
 const priorScroll = $('.activity-list',content)?.scrollTop || 0;
 const changesScroll = $('.changes[open] ul',content)?.scrollTop || 0;
 const noticePositions = new Map($$('.run-diagnostics[open]',content).map(el=>[el.dataset.evidence,$('ul',el)?.scrollTop]));
 const menuScroll = $('.run-tools > details[open] > .menu-panel',content)?.scrollTop || 0;
 const priorManualScroll = $('.manual-fields',content)?.scrollTop ?? 0;
 const sheetMotion = $('#signals-side-panel',content)?.getAnimations?.().find(animation=>animation.id==='manual-sheet');
 const openEvidence = $$('details[open][data-evidence]',content).map(el=>el.dataset.evidence);
 const priorCaseId=currentView==='opportunities'?$('.mesa-case',content)?.dataset?.opportunityCard:null;
 const openingSignal = currentView==='signals'?$('details.signal-opening[open]',content):null;
 const openHistory=$$('details[open][data-review-history]',content).map(el=>el.dataset.reviewHistory);
 const preservedNeighborhood=currentView==='overview'?$('#neighborhood-visual',content)??parkedNeighborhood:null;
 const activeElement = document.activeElement;
 const focusedMapResident = preservedNeighborhood?.contains(activeElement) && activeElement.matches('.map-person') ? activeElement.dataset.resident : null;
 if(currentView!=='overview'&&!parkedNeighborhood&&neighborhoodAttempted){
  const visual=$('#neighborhood-visual',content);
  if(neighborhoodView&&visual){
   parkedNeighborhood=visual;
   neighborhoodView.suspend();
   neighborhoodExpiry=setTimeout(releaseNeighborhood,30000);
  }else releaseNeighborhood();
 }
 const loadingView=snapshot.view&&panelStateView(snapshot.view)!==panelStateView(currentView);
 const markup = loadingView?`<p role="status" class="panel-note">${trUI("Cargando…")}</p>`:({overview:renderOverview,residents:renderResidents,conversations:renderConversations,signals:renderSignals,niches:renderNichesPage,opportunities:reviewActive()?renderReview:renderOpportunities,budget:renderBudget}[currentView] || renderSignals)();
 // Each poll would otherwise rebuild the view and drop text selection, scroll and focus.
 // What is being typed in the manual form already lives in the page: it is left out of the comparison,
 // so a poll that changes nothing else does not replace the field under the cursor.
 const draft=signalsState.manual;
 const comparable=!loadingView&&currentView==='signals'&&signalsState.panel==='manual'&&(draft.text||draft.url)?renderSignals({nicheId:draft.nicheId,text:'',url:''}):markup;
 // The 3D scene is not part of the markup: it takes every snapshot even when nothing around it changed.
 if(renderedView===currentView&&renderedMarkup===comparable){if(currentView==='overview')updateNeighborhood();return;}
 const focusedInside = content.contains(activeElement);
 let focusKey = focusedInside ? activeElement.dataset?.focusKey || null : null;
 // The scene is moved to the new markup as it is: what had the focus inside it gets it back as the same node.
 const focusedInScene = !focusKey && preservedNeighborhood?.contains(activeElement) ? activeElement : null;
 const focusMark = focusedInside && !focusKey && !focusedInScene ? focusMarkOf(activeElement,content) : null;
 const caret = focusKey && typeof activeElement.selectionStart === 'number' ? [activeElement.selectionStart,activeElement.selectionEnd] : null;
 const fieldScroll = focusKey && typeof activeElement.scrollTop === 'number' ? activeElement.scrollTop : 0;
 if(!focusKey&&parkedFocusKey&&(!activeElement||activeElement===document.body))focusKey=parkedFocusKey;
 const previousMeter=readSignalMeter(content);
 if(currentView==='budget')replaceBudgetContents(content,markup);
 else content.innerHTML=markup;
 renderedView=currentView;renderedMarkup=comparable;
 continueSignalMeter(content,previousMeter);
 retainOpportunityMotion(content);
 if(preservedNeighborhood){
   const nextNeighborhood = $('#neighborhood-visual',content);
   if(nextNeighborhood){
     const previousFallback = $('.neighborhood-fallback',preservedNeighborhood);
     const nextFallback = $('.neighborhood-fallback',nextNeighborhood);
     if(previousFallback && !previousFallback.hidden && nextFallback) previousFallback.innerHTML = nextFallback.innerHTML;
     nextNeighborhood.replaceWith(preservedNeighborhood);
     if(parkedNeighborhood){
      clearTimeout(neighborhoodExpiry);
      parkedNeighborhood=null;
      neighborhoodView?.resume();
     }
     if(focusedMapResident) $$('.map-person',preservedNeighborhood).find(item=>item.dataset.resident===focusedMapResident)?.focus({preventScroll:true});
     else if(focusedInScene?.isConnected) focusedInScene.focus({preventScroll:true});
   }
 }
 if(currentView==='overview')updateNeighborhood();
 if ($('.activity-list',content)) $('.activity-list',content).scrollTop = priorScroll;
 // The queue and the dossier arrive separately. Keep the same case's
 // disclosures open across the intermediate loading state after a save.
 const nextCase=currentView==='opportunities'?$('.mesa-case',content):null;
 const sameCase=priorCaseId&&priorCaseId===nextCase?.dataset?.opportunityCard;
 const reloadingCase=sameCase&&!nextCase.dataset.caseVersion;
 if(sameCase&&loadingCaseFolds)openEvidence.push(...loadingCaseFolds);
 loadingCaseFolds=reloadingCase?[...new Set(openEvidence.filter(key=>key!=='opportunity-filters'))]:null;
 $$('details[data-evidence]',content).forEach(el=>{if(openEvidence.includes(el.dataset.evidence))el.open=true;});
 // A signal's detail arrives after the summary is opened. Its reveal keeps the original click's timing.
 if(openingSignal){
  const elapsed=performance.now()-Number(openingSignal.dataset.signalOpeningAt);
  if(elapsed<280){
   const detail=$$('details[open][data-evidence]',content).find(el=>el.dataset.evidence===openingSignal.dataset.evidence);
   if(detail){
    detail.dataset.signalOpeningAt=openingSignal.dataset.signalOpeningAt;
    detail.style.setProperty('--signal-reveal-delay',`-${elapsed}ms`);
    detail.classList.add('signal-opening');
   }
  }
 }
 const sheet=$('#signals-side-panel',content);
 if(sheet){
  fitSignalSheet(sheet);
  const fields=$('.manual-fields',sheet);
  if(fields)fields.scrollTop=priorManualScroll;
  if(sheetMotion?.effect)sheetMotion.effect.target=sheet;
 }
 const menuPanel=menuScroll?$('.run-tools > details[open] > .menu-panel',content):null;
 if(menuPanel)menuPanel.scrollTop=menuScroll;
 const changesList=changesScroll?$('.changes[open] ul',content):null;
 if(changesList)changesList.scrollTop=changesScroll;
 if(noticePositions.size)$$('.run-diagnostics[open] ul',content).forEach(list=>{
  list.scrollTop=noticePositions.get(list.parentElement.dataset.evidence)||0;
 });
 $$('details[data-review-history]',content).forEach(el=>{if(openHistory.includes(el.dataset.reviewHistory))el.open=true;});
 parkedFocusKey=null;
 if(focusKey){
  const keyed=key=>$$('[data-focus-key]',content).find(el=>el.dataset.focusKey===key);
  const target=keyed(focusKey)||(Object.hasOwn(FOCUS_HEIRS,focusKey)?keyed(FOCUS_HEIRS[focusKey]):undefined);
  // Keep the focus key when its control is unavailable during a request.
  if(target?.disabled||target?.closest?.('[inert]')||(!target&&reloadingCase))parkedFocusKey=focusKey;
  else if(target){target.focus({preventScroll:true});if(caret&&typeof target.setSelectionRange==='function'){try{target.setSelectionRange(caret[0],caret[1]);}catch{/* Not a text field. */}}if(fieldScroll)target.scrollTop=fieldScroll;}
 }else if(focusMark){
  const target=$$(focusMark.tag,content).filter(item=>focusSign(item)===focusMark.sign)[focusMark.index];
  if(target&&!target.disabled)target.focus({preventScroll:true});
 }
 scheduleQueueFit();
}

function measureQueueLimit(queue){
 if(!queue)return null;
 if(window.innerWidth<901)return QUEUE_PAGE_SIZE;
 const rows=$('.mesa-rows',queue),row=rows?.firstElementChild;
 if(!row||$('.loose-signals[open]',queue))return null;
 const rowHeight=row.getBoundingClientRect().height;
 if(!rowHeight)return null;
 const listHeight=rows.getBoundingClientRect().height;
 // The workspace starts where the queue sits in normal flow, even after it sticks.
 const naturalTop=queue.parentElement.getBoundingClientRect().top+window.scrollY;
 const free=window.innerHeight-naturalTop-queue.getBoundingClientRect().height-1;
 const available=listHeight-rows.clientTop+free;
 const pager=$('.list-page',queue);
 const withNoPager=available+(pager?.getBoundingClientRect().height??0);
 const total=Number(queue.dataset.queueTotal);
 const rowSpace=total*rowHeight<=withNoPager?withNoPager:available-(pager?0:52);
 const capacity=Math.floor(rowSpace/rowHeight);
 return Math.min(60,Math.max(1,capacity));
}
function fitQueue(){
 // An open disclosure changes the queue's position, not its capacity.
 if(currentView==='signals'&&$('details.cluster-stage[open],.changes[open],.run-last[open],.loose-signals[open],#signals-run-confirm',$('#view-content')))return;
 const queue=$('[data-queue-limit]',$('#view-content'));
 const limit=measureQueueLimit(queue);
 if(!limit)return;
 if(currentView==='signals'){
  const page=currentSignalPage();
  if(!viewReads||!page||limit===page.limit)return;
  const selected=signalsData.clusters.findIndex(cluster=>cluster.id===signalsState.clusterId);
  signalsState.pageOffset=listPage(page.total,page.offset+Math.max(0,selected),limit).offset;
  signalsState.pageLimit=limit;
  void loadSignals({reuse:true,positionOnly:true});
  if(!currentSignalPage())renderView();
 }else if(currentView==='opportunities'&&limit!==opportunityPageLimit){
  const total=opportunityList().shown.length;
  const selectedOnPage=reviewIndex>=opportunityPageOffset&&reviewIndex<opportunityPageOffset+opportunityPageLimit;
  opportunityPageOffset=listPage(total,selectedOnPage?reviewIndex:opportunityPageOffset,limit).offset;
  opportunityPageLimit=limit;
  renderView();
 }
}
function scheduleQueueFit(){
 if(queueFitFrame!==null||!['signals','opportunities'].includes(currentView)||!globalThis.requestAnimationFrame)return;
 queueFitFrame=requestAnimationFrame(()=>{queueFitFrame=null;fitQueue();});
}
window.addEventListener('resize',()=>{
 clearTimeout(queueResizeTimer);
 queueResizeTimer=setTimeout(scheduleQueueFit,120);
});
/** Moves the focus to the control of the current view that carries this key. */
function focusKeyed(key){
 const target=$$('[data-focus-key]',$('#view-content')).find(el=>el.dataset.focusKey===key);
 if(!target||target.disabled)return false;
 target.focus({preventScroll:true});return true;
}
function focusListStart(key){
 if(focusKeyed(key))document.activeElement?.scrollIntoView?.({block:'start'});
}

function revealCase(card,heading){
 const bounds=heading?.getBoundingClientRect?.();
 const viewport=window.visualViewport;
 const top=viewport?.offsetTop??0;
 const bottom=top+(viewport?.height??window.innerHeight);
 if(!bounds||(bounds.top>=top&&bounds.bottom<=bottom))return false;
 card.scrollIntoView?.({block:'start'});
 return true;
}

// Keep one suspended scene on quick round trips, without rendering offscreen.
function releaseNeighborhood(){
 clearTimeout(neighborhoodExpiry);
 parkedNeighborhood=null;
 neighborhoodMount=null;
 neighborhoodAttempted=false;
 neighborhoodView?.dispose();
 neighborhoodView=null;
}
function toggleMap(){
 const fallback=$('.neighborhood-fallback');
 if(!fallback)return;
 prefer2D=!prefer2D&&(!neighborhoodAttempted||!!neighborhoodMount);
 try { sessionStorage.setItem('assay:map',prefer2D?'2d':'3d'); } catch { /* Keep it for this visit. */ }
 neighborhoodMount=null;
 neighborhoodView?.dispose();neighborhoodView=null;neighborhoodAttempted=false;
 $('#scene-feedback').hidden=true;
 $('#neighborhood-3d').hidden=true;
 fallback.hidden=false;fallback.innerHTML=renderMap();
 renderView();focusKeyed('map-mode');
}
function updateNeighborhood(){
 const visual = $('#neighborhood-visual');
 if (visual) {
  const light = neighborhoodLighting(snapshot.world);
  visual.dataset.map = prefer2D||neighborhoodAttempted&&!neighborhoodMount?'2d':'3d';
  visual.dataset.lightPhase = light.phase;
  visual.style.setProperty('--neighborhood-daylight', String(light.daylight));
  visual.style.setProperty('--neighborhood-twilight', String(light.twilight));
  visual.style.setProperty('--neighborhood-cloud', String(light.cloudCover));
  visual.style.setProperty('--neighborhood-rain', String(light.precipitation));
 }
 const host=$('#neighborhood-3d');if(!host)return;
 const toggle=$('[data-action="map-mode"]');
 if(toggle)toggle.textContent=prefer2D?trUI('Ver en 3D'):neighborhoodAttempted&&!neighborhoodMount?trUI('Reintentar 3D'):trUI('Ver en 2D');
 if(prefer2D)return;
 if(neighborhoodView){neighborhoodView.update(snapshot.world);return;}
 if(neighborhoodAttempted)return;
 neighborhoodAttempted=true;neighborhoodMount=host;
 const showFallback=()=>{
   if(neighborhoodMount!==host)return;
   if(parkedNeighborhood){releaseNeighborhood();return;}
   const failedView=neighborhoodView;
   neighborhoodView=null;
   neighborhoodMount=null;
   failedView?.dispose();
   const retry=$('[data-action="map-mode"]');
   if(retry)retry.textContent=trUI('Reintentar 3D');
   visual.dataset.map='2d';
   host.hidden=true;
   const fallback=$('.neighborhood-fallback',host.parentElement);if(fallback){fallback.innerHTML=renderMap();fallback.hidden=false;}
   const feedback=$('#scene-feedback',host.parentElement);if(feedback){feedback.hidden=false;feedback.textContent=trUI('Mapa 2D · 3D no disponible');}
 };
 import('./neighborhood3d.js').then(({mountNeighborhood3D})=>{
   if(neighborhoodMount!==host||!host.isConnected)return;
   host.hidden=false;
   neighborhoodView=mountNeighborhood3D(host,{onResidentSelect:(id,trigger)=>openResident(id,trigger),onUnavailable:showFallback});
   if(!neighborhoodView){showFallback();return;}
   $('.neighborhood-fallback',host.parentElement).hidden=true;
   neighborhoodView.update(snapshot.world);
 }).catch(showFallback);
}
window.addEventListener('pageshow',event=>{if(event.persisted&&currentView==='overview'&&snapshot)updateNeighborhood();});
window.addEventListener('pagehide',releaseNeighborhood);
function avatar(agent) { return `<span class="avatar" aria-hidden="true">${esc(initials(agent.name))}</span>`; }
function sortedEvents() { return [...snapshot.world.events].reverse().sort((a,b)=>num(b.simTime)-num(a.simTime)); }
function eventTime(event) { const date = new Date(num(event.simTime,Date.now())); return CLOCK.format(date); }
function eventDay(event) { return dateText(num(event.simTime,Date.now())); }
// Ordinary life comes from one engine, named once in Consumo. A row says where it comes from only when it is something else.
function unusualSource(source){
 if(!source)return '';
 const usual=snapshot.world.mode==='claude'?['claude']:['local','simulation'];
 return usual.includes(source)?'':sourceLabel(source);
}
/** One line of the activity log: when, what happened and, if it is not ordinary life, where it came from. `full` adds the day and the people involved. */
function eventItem(event, full=false) {
 const people=full?array(event.agentIds):[],origin=unusualSource(event.source);
 const personKey=id=>typeof event.id==='string'&&event.id?` data-focus-key="event:${esc(event.id)}:${esc(id)}"`:'';
 return `<li class="activity-item"><time>${full?`<span>${esc(eventDay(event))}</span> `:''}<span class="hour">${esc(eventTime(event))}</span></time><div class="activity-text"><h3>${esc(event.title || trUI('Novedad en el barrio'))}</h3>${event.description?`<p class="overflow-text">${esc(event.description)}</p>`:''}${people.length?`<div class="event-people">${people.map(id=>`<button class="event-person" data-resident="${esc(id)}"${personKey(id)}>${esc(agentName(id))}</button>`).join('')}</div>`:''}</div>${origin?`<span class="activity-source">${esc(origin)}</span>`:''}</li>`;
}
function sourceLabel(source){return ({initial:trUI('Condición inicial'),local:trUI('Vida cotidiana'),simulation:trUI('Vida cotidiana'),claude:trUI('Modelo'),conversation:trUI('Conversación'),intervention:trUI('Intervención'),event:trUI('Evento'),tool:trUI('Herramienta'),research:trUI('Investigación'),system:trUI('Sistema')})[source] || String(source).replace(/_/g,' ');}
function placeLabel(id) {return snapshot?.world?.places?.find(place=>place.id===id)?.name || id || 'Puerto Claro';}

function renderEnvironment(world) {
 const {weather, services, incidents} = world.environment ?? {};
 if (!weather && !services) return '';
 const active = array(incidents).filter(item => item.startsAt <= world.simTime && world.simTime < item.endsAt);
 const weatherSummary = weather ? [weather.label, Number.isFinite(weather.temperatureC) ? `${weather.temperatureC} °C` : '',
  Number.isFinite(weather.windKph) ? `${trUI("Viento")} ${weather.windKph} km/h` : ''].filter(Boolean).join(' · ') : '';
 const utilities = [['electricity', trUI('Electricidad'), 'power_outage'], ['water', trUI('Agua'), 'water_outage']];
 const utilitySummary = utilities.flatMap(([key, name, kind]) => {
  if (typeof services?.[key] !== 'boolean') return [];
  if (services[key]) return `${name} ${trUI("disponible")}`;
  const outages = active.filter(item => item.kind === kind);
  if (!outages.length) return `${name}${trUI(": corte registrado")}`;
  return outages.map(item => {
   const affected = array(item.affectedPlaceIds).map(placeLabel).join(', ');
   return `${name}${trUI(": corte")}${affected ? ` ${trUI("en")} ${affected}` : ''} ${trUI("hasta las")} ${eventTime({simTime:item.endsAt})}`;
  });
 });
 const otherIncidents = active.filter(item => !utilities.some(([, , kind]) => item.kind === kind));
 const row = (name, values) => `<div><dt>${name}</dt><dd>${values.map(value => `<span>${esc(value)}</span>`).join('')}</dd></div>`;
 return `<section class="environment" aria-labelledby="environment-title"><div class="panel-header"><h2 id="environment-title">${trUI("Clima y servicios")}</h2></div><dl class="runlog">
  ${weatherSummary ? row(trUI('Clima'), [weatherSummary]) : ''}${utilitySummary.length ? row(trUI('Servicios'), utilitySummary) : ''}
  ${otherIncidents.map(item => row(esc(item.title), [...array(item.affectedPlaceIds).map(placeLabel), `${trUI("Hasta las")} ${eventTime({simTime:item.endsAt})}`])).join('')}</dl></section>`;
}

/** Resumen of the simulated neighbourhood: one line of what it is, the scene, and what is happening in it. */
function renderOverview() {
 const {world}=snapshot;
 const households=householdGroups(world.agents).filter(group=>group.id!==null).length;
 const opportunities=world.opportunities.filter(o=>o.status!=='dismissed'&&!isRealSignal(o));
 const events=sortedEvents(),running=world.status==='running';
 const fact=(name,content)=>{const route=METRIC_DESTINATIONS[name];return `<a href="${metricHref(name)}" data-view="${route.view}" data-metric="${name}"${route.section?` data-section="${route.section}"`:''} data-focus-key="fact:${name}">${content}</a>`;};
 const figure=(value,one,many)=>`<span class="num">${integer(value)}</span> ${num(value)===1?one:many}`;
 return `<div class="barrio-workspace">
  <div class="barrio-layout">
   <section class="scene" aria-labelledby="scene-title">
    <div class="panel-header"><h2 id="scene-title">${trUI("Mapa")}</h2><button class="text-button" data-action="map-mode" data-focus-key="map-mode" aria-controls="neighborhood-visual">${prefer2D?trUI('Ver en 3D'):trUI('Ver en 2D')}</button>${running?'':`<span class="live-label"><span class="status-dot" aria-hidden="true"></span>${trUI("En pausa")}</span>`}</div>
    <div class="map-wrap" id="neighborhood-visual"><div id="neighborhood-3d" class="neighborhood3d-host" hidden></div><div class="neighborhood-fallback">${renderMap()}</div><p id="scene-feedback" class="field-help scene-feedback" hidden></p></div>
    <p class="barrio-facts">${fact('residents',figure(world.agents.length,trUI('habitante'),trUI('habitantes')))} ${trUI("en")} ${fact('households',figure(households,trUI('hogar'),trUI('hogares')))}<span aria-hidden="true"> · </span>${fact('opportunities',figure(opportunities.length,trUI('oportunidad simulada'),trUI('oportunidades simuladas')))}</p>
   </section>
   <div class="barrio-side">
    <section class="activity-card" aria-labelledby="recent-title"><div class="panel-header"><h2 id="recent-title">${trUI("Actividad reciente")}</h2><a class="text-button" href="#conversations" data-view="conversations" data-focus-key="overview:activity" aria-label="${trUI("Ver toda la actividad")}">${trUI("Ver toda")}</a></div>${events.length?`<ol class="activity-list">${events.slice(0,5).map(e=>eventItem(e)).join('')}</ol>`:`<p class="section-empty">${trUI("Sin actividad")}</p>`}</section>
    ${renderEnvironment(world)}
   </div>
  </div>
  <section class="resident-preview" aria-labelledby="preview-title"><div class="panel-header"><h2 id="preview-title">${trUI("Habitantes")}</h2><a class="text-button" href="#residents" data-view="residents" data-focus-key="overview:residents">${trUI("Ver todos")}</a></div><div class="resident-strip agent-activity-list" id="agent-activity-list">${world.agents.map(a=>`<button class="resident-mini" data-resident="${esc(a.id)}" data-focus-key="resident-mini:${esc(a.id)}">${avatar(a)}<span><strong>${esc(a.name)}</strong><small>${esc(a.activity||trUI('Disponible'))} · ${esc(placeLabel(a.location))}</small></span></button>`).join('')}</div></section>
 </div>`;
}

function renderMap() {
 const places = {'hogar-a':[86,97],'hogar-b':[225,95],'hogar-c':[310,100],'hogar-d':[455,90],'hogar-e':[584,105],'hogar-f':[85,325],'hogar-g':[225,325],plaza:[452,163],mercado:[85,216],cafe:[455,326],cowork:[455,216],parque:[267,217],taller:[312,335],centrocivico:[580,215]};
 const {unpoweredPlaceIds = []} = neighborhoodLighting(snapshot.world);
 const placePower = place => unpoweredPlaceIds.includes(place) ? ' data-power="off"' : '';
 const groups = {};
 const dots = snapshot.world.agents.map((agent,i)=>{const [x,y] = places[agent.location] || [335,268];const slot=groups[agent.location]||0;groups[agent.location]=slot+1;const angle=slot*2.4;const distance=slot?16+slot*3:0;const dx=Math.cos(angle)*distance,dy=Math.sin(angle)*distance;const colors=['#517b60','#b58d73','#859562','#687e75','#a99b70'];return `<g class="map-person" tabindex="0" role="button" aria-label="${trUI("Ver perfil de")} ${esc(agent.name)}; ${esc(placeLabel(agent.location))}" data-resident="${esc(agent.id)}" transform="translate(${x+dx} ${y+dy})"><circle r="14"/><circle r="9" fill="${colors[i%colors.length]}"/><text y=".4">${esc(initials(agent.name).slice(0,1))}</text></g>`;}).join('');
 return `<svg class="neighborhood-map" viewBox="0 0 680 410" preserveAspectRatio="xMidYMid slice" role="group" aria-label="${trUI("Vista ilustrada de Puerto Claro. Las posiciones de los habitantes son aproximadas.")}"><defs><pattern id="map-grain" width="17" height="17" patternUnits="userSpaceOnUse"><circle cx="3" cy="5" r=".55" fill="#a1ad8b" opacity=".13"/><circle cx="13" cy="14" r=".5" fill="#a1ad8b" opacity=".13"/></pattern><pattern id="park-lines" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(40)"><path d="M0 0v8" stroke="#c1d0ab" stroke-width=".8" opacity=".25"/></pattern></defs><g class="map-terrain"><rect width="680" height="410" fill="#eff0e4"/><rect width="680" height="410" fill="url(#map-grain)"/><path d="M677 39C599 89 641 166 605 231S565 285 603 346s31 81 11 98" fill="none" stroke="#d6e3dd" stroke-width="65"/><path d="M677 39C599 89 641 166 605 231S565 285 603 346s31 81 11 98" fill="none" stroke="#b8d0c8" stroke-width="35"/><path d="M677 39C599 89 641 166 605 231S565 285 603 346s31 81 11 98" fill="none" stroke="#d7e6df" stroke-width="2" stroke-dasharray="5 12"/><path d="M-20 163 711 163M-20 268H690M159-20V440M378-20V440M539-20V440" fill="none" stroke="#e3e5d7" stroke-width="29"/><path d="M-20 163H711M-20 268H690M159-20V440M378-20V440M539-20V440" fill="none" stroke="#faf9ef" stroke-width="22"/><path d="M-20 163H711M-20 268H690M159-20V440M378-20V440M539-20V440" fill="none" stroke="#e7e8da" stroke-width="1" stroke-dasharray="4 7"/><rect x="184" y="190" width="165" height="53" rx="15" fill="#d8e2c5" stroke="#cbd8b7"/><rect x="185" y="191" width="163" height="51" rx="14" fill="url(#park-lines)"/><path d="M205 218c31-13 63 14 116-7" stroke="#eaf0d8" stroke-width="8" fill="none"/><circle cx="271" cy="218" r="10" fill="#c5d6b0" stroke="#e6edd5" stroke-width="4"/><g fill="#acbf94" stroke="#9db186" stroke-width=".7"><circle cx="199" cy="199" r="10"/><circle cx="219" cy="201" r="8"/><circle cx="335" cy="227" r="8"/><circle cx="322" cy="232" r="9"/><circle cx="288" cy="198" r="7"/></g><g class="map-building"><rect x="51" y="68" width="70" height="58" rx="5"/><rect x="64" y="68" width="44" height="5" rx="1" fill="#d1c7b2" stroke="none"/><rect class="map-window"${placePower('hogar-a')} x="52" y="88" width="68" height="1" fill="#d5cbb6" stroke="none"/><rect x="192" y="52" width="62" height="79" rx="5"/><rect class="map-window"${placePower('hogar-b')} x="206" y="64" width="34" height="15" rx="2" fill="#e0d5bd" stroke="#cfc4ad"/><rect x="282" y="64" width="56" height="67" rx="5"/><rect class="map-window"${placePower('hogar-c')} x="295" y="79" width="30" height="36" rx="2" fill="#e0d5bd" stroke="#cfc4ad"/><rect x="410" y="54" width="90" height="63" rx="6"/><rect class="map-window"${placePower('hogar-d')} x="428" y="69" width="53" height="32" rx="2" fill="#ded4be" stroke="#cfc4ad"/><rect x="45" y="192" width="80" height="47" rx="5"/><rect class="map-window"${placePower('mercado')} x="60" y="202" width="50" height="27" rx="2" fill="#ded4be" stroke="#cfc4ad"/><rect x="403" y="191" width="103" height="51" rx="5"/><rect class="map-window"${placePower('cowork')} x="418" y="203" width="72" height="26" rx="2" fill="#ded4be" stroke="#cfc4ad"/><rect x="52" y="297" width="69" height="65" rx="5"/><rect class="map-window"${placePower('hogar-f')} x="64" y="307" width="45" height="45" rx="2" fill="#ded4be" stroke="#cfc4ad"/><rect x="191" y="297" width="67" height="63" rx="5"/><rect class="map-window"${placePower('hogar-g')} x="204" y="310" width="41" height="36" rx="2" fill="#ded4be" stroke="#cfc4ad"/><rect x="282" y="311" width="59" height="49" rx="5"/><rect class="map-window"${placePower('taller')} x="295" y="321" width="33" height="29" rx="2" fill="#ded4be" stroke="#cfc4ad"/></g><g class="map-building-pink"><rect x="566" y="71" width="39" height="67" rx="5"/><rect class="map-window"${placePower('hogar-e')} x="576" y="90" width="19" height="18" rx="2" fill="#e0d5bd"/><rect x="412" y="294" width="90" height="65" rx="6"/><rect class="map-window"${placePower('cafe')} x="428" y="307" width="57" height="38" rx="2" fill="#e0ccbe"/><rect x="565" y="189" width="31" height="48" rx="4"/><rect class="map-window"${placePower('centrocivico')} x="572" y="201" width="17" height="15" rx="2" fill="#e0d5bd"/></g><g fill="#9caf86" stroke="#8f9f7c" stroke-width=".7"><circle cx="41" cy="48" r="10"/><circle cx="128" cy="57" r="8"/><circle cx="41" cy="139" r="8"/><circle cx="134" cy="210" r="7"/><circle cx="355" cy="49" r="8"/><circle cx="354" cy="131" r="7"/><circle cx="513" cy="42" r="9"/><circle cx="514" cy="133" r="7"/><circle cx="414" cy="133" r="8"/><circle cx="351" cy="285" r="7"/><circle cx="511" cy="377" r="8"/><circle cx="44" cy="378" r="8"/><circle cx="131" cy="378" r="8"/><circle cx="349" cy="378" r="9"/><circle cx="193" cy="374" r="7"/><circle cx="562" cy="382" r="8"/></g><path d="M550 264h77" stroke="#d8d4bf" stroke-width="22"/><path d="M550 264h77" stroke="#f9f5e7" stroke-width="15"/><path d="M550 254h77m-77 20h77" stroke="#b9bda6" stroke-width="1.5"/><rect class="map-rain" width="680" height="410"/><rect class="map-dusk" width="680" height="410"/><rect class="map-night" width="680" height="410"/></g><g aria-hidden="true"><circle class="map-lamp"${placePower('parque')} cx="161" cy="150" r="2"/><circle class="map-lamp"${placePower('plaza')} cx="378" cy="175" r="2"/><circle class="map-lamp"${placePower('plaza')} cx="541" cy="150" r="2"/><circle class="map-lamp"${placePower('parque')} cx="160" cy="281" r="2"/><circle class="map-lamp"${placePower('parque')} cx="377" cy="280" r="2"/></g><g fill="#bfcaaa"><rect x="233" y="145" width="15" height="4" rx="1"/><rect x="304" y="145" width="15" height="4" rx="1"/><rect x="360" y="200" width="4" height="14" rx="1"/><rect x="392" y="308" width="4" height="14" rx="1"/></g><g class="map-place-labels" fill="#959e86" font-size="10"><text x="236" y="254">Parque del Río</text><text x="410" y="183">Plaza del Olmo</text><text x="182" y="154">Calle de la Luz</text></g>${dots}</svg><p class="field-help map-note">${trUI("Ubicaciones aproximadas")}</p>`;
}

function residentRow(a){return `<li><button class="resident-row" data-resident="${esc(a.id)}" data-focus-key="resident:${esc(a.id)}">${avatar(a)}<span class="resident-who"><strong>${esc(a.name)}</strong><small>${esc([a.age?`${a.age} ${trUI("años")}`:'',a.occupation||''].filter(Boolean).join(' · '))}</small></span><span class="resident-now">${esc(a.activity||trUI('Disponible'))}<small>${esc(placeLabel(a.location))}</small></span><span class="resident-interests">${esc(array(a.interests).slice(0,3).join(' · '))}</span><span class="row-chevron" aria-hidden="true">${icon('chevron')}</span></button></li>`;}
function renderResidents(){
 if(currentSection==='council')return `<div class="barrio-workspace">${renderCouncil()}</div>`;
 const agents=snapshot.world.agents.filter(a=>mesaText([a.name,a.occupation,...array(a.interests)].join(' ')).includes(mesaText(residentQuery.trim())));
 const toolbar=`<div class="table-bar resident-finder"><label class="inline-field search-field" for="resident-search"><span class="sr-only">${trUI("Buscar habitantes")}</span><input id="resident-search" type="search" data-focus-key="resident-search" value="${esc(residentQuery)}" placeholder="${trUI("Nombre, oficio o interés")}" autocomplete="off"></label></div>`;
 const none=`<p class="section-empty not-found">${trUI("Nadie coincide con «")}${esc(residentQuery)}»</p>`;
 if(!agents.length)return `<div class="barrio-workspace">${toolbar}${none}</div>`;
 const rows=currentSection==='households'
  ? `<div class="households-grid">${householdGroups(agents).map(group=>`<section class="household-group"><h2>${group.id===null?trUI('Sin hogar asignado'):`${trUI("Hogar")} ${esc(group.id)}`}</h2><ul>${group.members.map(a=>`<li><button class="household-member" data-resident="${esc(a.id)}" data-focus-key="household:${esc(a.id)}">${avatar(a)}<span><strong>${esc(a.name)}</strong><small>${esc(a.activity||trUI('Disponible'))} · ${esc(placeLabel(a.location))}</small></span><span class="row-chevron" aria-hidden="true">${icon('chevron')}</span></button></li>`).join('')}</ul></section>`).join('')}</div>`
  : `<h2 class="sr-only">${trUI("Personas")}</h2><div class="resident-head" aria-hidden="true"><span></span><span>${trUI("Habitante")}</span><span>${trUI("Ahora")}</span><span>${trUI("Intereses")}</span><span></span></div><ol class="resident-rows">${agents.map(residentRow).join('')}</ol>`;
 return `<div class="barrio-workspace">${toolbar}${rows}</div>`;
}

function renderCouncil(){
 const mentors=array(snapshot.world.councilMentors);
 if(!mentors.length)return `<p class="section-empty">${trUI("Sin mentores")}</p>`;
 return `<section class="council-section" aria-label="${trUI("Mentores")}"><p class="panel-note">${trUI("Mentores ficticios. Consultas con cargo a Vida diaria.")}</p><ul class="council-list">${mentors.map(m=>`<li class="council-mentor"><h2>${esc(m.name)}</h2><p>${esc(m.role)}</p><details class="fold" data-evidence="mentor:${esc(m.id)}"><summary data-focus-key="mentor:${esc(m.id)}">${trUI("Método y límites")}${icon('chevron')}</summary><p>${esc(m.inspiration)}</p><p>${esc(m.method)}</p><ul>${array(m.biases).map(b=>`<li>${esc(b)}</li>`).join('')}</ul></details></li>`).join('')}</ul></section>`;
}
function renderLearning(agent){
 const knowledge=array(agent.knowledge).slice(-8).reverse();
 const enabled=snapshot.world.capabilities?.publicWebSearch&&snapshot.connection.configured;
 return `<section class="drawer-section"><h3>${trUI("Búsquedas y consejos")}</h3>${knowledge.length&&!enabled?`<p class="field-help">${trUI("Las nuevas consultas requieren un modelo activo.")}</p>`:''}${knowledge.length?knowledge.map(k=>`<article class="learning-entry"><h4>${k.kind==='consult'?esc(snapshot.world.councilMentors?.find(m=>m.id===k.mentorId)?.name||trUI('Consejo registrado')):trUI('Búsqueda web')}</h4><p class="learning-query">${esc(k.query)}</p><p class="overflow-text">${esc(k.summary)}</p>${array(k.sources).filter(source=>safeURL(source.url)).length?`<ul class="source-list">${k.sources.filter(source=>safeURL(source.url)).map(source=>`<li><a href="${esc(safeURL(source.url))}" target="_blank" rel="noopener noreferrer">${esc(source.title||new URL(source.url).hostname)}${icon('external')}</a></li>`).join('')}</ul>`:''}<small>${esc(dateText(k.simTime))} · ${k.kind==='consult'?trUI('Consejo ficticio'):k.confidence==='unverified'?trUI('Sin fuentes comprobadas'):trUI('Fuentes consultadas')}</small></article>`).join(''):`<p class="drawer-empty">${enabled?trUI('Sin búsquedas ni consejos.'):trUI('Requiere un modelo activo.')}</p>`}</section>`;
}

function renderResidentTools(agent) {
 const world=residentDetail?.agent?.id===agent.id?{...snapshot.world,events:residentDetail.events}:snapshot.world;
 const {used, known, discovered} = residentToolSummary(world, agent);
 return `<section class="drawer-section"><h3>${trUI("Herramientas y apps")}</h3>
  ${used.length ? `<div class="learning-entry"><h4>${trUI("Usadas")}</h4><ul class="drawer-list">${used.map(({tool, count, lastUse, excerpt}) => `<li><div><strong>${esc(tool.name)}</strong>
    <p class="overflow-text">${esc(lastUse.description || tool.description)}</p>
    ${excerpt ? `<p class="overflow-text">«${esc(excerpt)}»</p>` : ''}
    <small>${integer(count)} ${count === 1 ? trUI('uso') : trUI('usos')} · ${esc(dateText(lastUse.simTime))}</small></div></li>`).join('')}</ul></div>` : ''}
  ${known.length ? `<div class="learning-entry"><h4>${trUI("Conocidas sin uso")}</h4><ul class="drawer-list">${known.map(tool => `<li><div><strong>${esc(tool.name)}</strong>${tool.description ? `<p>${esc(tool.description)}</p>` : ''}</div></li>`).join('')}</ul></div>` : ''}
  ${discovered.length ? `<div class="learning-entry"><h4>${trUI("Encontradas en la web")}</h4><ul class="drawer-list">${discovered.map(({product, source, query}) => `<li><div><strong>${esc(product.name)}</strong>
   ${query ? `<p>${trUI("Búsqueda:")} ${esc(query)}</p>` : ''}
   <ul class="source-list"><li><a href="${esc(source.url)}" target="_blank" rel="noopener noreferrer">${esc(source.title)} ${icon('external')}</a></li></ul></div></li>`).join('')}</ul></div>` : ''}
  ${used.length||known.length||discovered.length?'':`<p class="drawer-empty">${trUI("Sin herramientas registradas.")}</p>`}
 </section>`;
}

// The server sends only a revision while polling. Keep earlier pages fixed as new events arrive.
let timeline=null;
async function loadActivity({append=false}={}){
 const previous=append?timeline:null;
 const feed=timeline={entries:[],days:timeline?.days??[],...previous,pending:true,error:''};
 const day=currentSection==='days'&&activityDate?'&day='+encodeURIComponent(activityDate):'';
 const before=previous?.entries.at(-1)?.id;
 const cursor=before?'&before='+encodeURIComponent(before):'';
 try{
  const result=await api('/api/activity?section='+currentSection+day+cursor);
  if(timeline!==feed)return;
  if(result.day)activityDate=result.day;
  Object.assign(feed,result);
  if(previous){
   feed.entries=[...previous.entries,...result.entries];
   feed.version=previous.version;
  }
 }catch(error){feed.error=error.message;}
 finally{
  feed.pending=false;
  if(timeline===feed&&currentView==='conversations'){
   renderView();
   if(previous&&!feed.error)focusActivity(previous.entries.length);
  }
 }
}
function focusActivity(index){
 const next=$$('.activity-list > li',$('#view-content'))[index];
 if(next){next.tabIndex=-1;next.focus();}
}
function renderConversations(){
 const version=snapshot.world.activityVersion;
 const paged=typeof version==='string';
 if(paged&&!timeline)void loadActivity();
 const feed=paged?timeline:null;
 const events=feed?.entries??sortedEvents();
 let shown=events;
 let days=feed?.days.map(date=>({date}));
 if(!feed){
  if(opportunityFilter==='conversations')shown=events.filter(e=>e.action?.kind==='talk'||/conversation|talk|convers|social/i.test(`${e.source||''} ${e.kind||''}`));
  days=dayGroups(shown);
  if(!days.some(day=>day.date===activityDate))activityDate=days[0]?.date||null;
  if(currentSection==='days')shown=days.find(day=>day.date===activityDate)?.events||[];
 }
 const tab=(section,label,active)=>`<a class="filter-pill ${active?'active':''}" href="${navigationHref('conversations',section)}" data-view="conversations"${section==='all'?'':` data-section="${section}"`} data-focus-key="activity-tab:${section}"${active?' aria-current="page"':''}>${label}</a>`;
 const tabs=`<nav class="filter-pills" aria-label="${trUI("Vista de actividad")}">${tab('all',trUI('Toda'),currentSection==='all')}${tab('days',trUI('Días'),currentSection==='days')}${tab('talks',trUI('Conversaciones'),currentSection==='talks')}</nav>`;
 const next=feed?.next??Math.min(ACTIVITY_PAGE_SIZE,shown.length-activityLimit);
 const refresh=feed?.version&&feed.version!==version&&!feed.pending&&!feed.error;
 const more=feed?.error?trUI('Reintentar'):next>0?`${trUI("Ver")} ${integer(next)} ${trUI("anteriores")}`:'';
 return `<div class="barrio-workspace">
  <div class="table-bar activity-filter">${tabs}${currentSection==='days'&&days.length?`<div class="inline-field day-select"><label for="activity-day">${trUI("Fecha")}</label><select id="activity-day" data-focus-key="activity-day">${days.map(day=>`<option value="${day.date}" ${day.date===activityDate?'selected':''}>${esc(dateText(`${day.date}T12:00:00Z`))}</option>`).join('')}</select></div>`:''}</div>
  ${refresh?`<button class="button small" data-action="activity-refresh" data-focus-key="activity:refresh">${trUI("Ver actividad nueva")}</button>`:''}
  <h2 class="sr-only">${trUI("Registro")}</h2>${shown.length?`<ol class="activity-list full-timeline">${(feed?shown:shown.slice(0,activityLimit)).map(e=>eventItem(e,true)).join('')}</ol>`:feed?.pending||feed?.error?'':`<p class="section-empty">${opportunityFilter==='conversations'?trUI('Sin conversaciones'):trUI('Sin actividad')}</p>`}
  ${feed?.error?`<p role="alert" class="form-error">${esc(feed.error)}</p>`:''}
  ${feed?.pending?`<p role="status">${trUI("Cargando actividad…")}</p>`:more?`<button class="button small" data-action="activity-more" data-focus-key="activity:more">${more}</button>`:''}
 </div>`;
}

function safeURL(value, {prototype = false} = {}) {
 // Nothing to link: without this, a missing address would resolve against the page and read as one.
 if(typeof value!=='string'||!value)return null;
 try {const url = new URL(value,location.origin);if(prototype)return url.origin===location.origin && /^\/prototypes\/[a-zA-Z0-9_-]+\/index\.html$/.test(url.pathname) ? url.pathname : null;return ['http:','https:'].includes(url.protocol)&&!url.username&&!url.password?url.href:null;}catch{return null;}
}
function reviewTime(value){return dateText(value,{time:true});}
// A stored "in progress" mark only locks a card while the server still runs that job.
function opportunityJobActive(o){
 const jobs=snapshot.system.activeJobs;
 return Array.isArray(jobs)?jobs.includes(o.id):o.status==='researching'||o.prototypeStatus==='building'||o.ideaStatus==='building'||o.labStatus==='building'||o.neighborhoodStatus==='building';
}
// ---- Oportunidades: the list, its filters and the review of one card per screen ----

const OPPORTUNITY_STATUSES=Object.freeze({active:trUI('Activas'),resolved:trUI('Descartadas')});
const OPPORTUNITY_ORIGINS=Object.freeze({all:trUI('Cualquier origen'),real:trUI('Señal real'),synthetic:trUI('Simulación')});
const STAGE_FILTERS=Object.freeze({all:trUI('Cualquier etapa'),pending:trUI('Sin informe'),researched:trUI('Con informe'),explore:trUI('Para explorar'),decision:trUI('Por decidir'),contrast:trUI('Por comprobar'),missing:trUI('Falta evidencia'),waiting:trUI('En espera'),interviews:trUI('Para entrevistas'),changed:trUI('Con nuevas citas'),contradiction:trUI('Contradicen el descarte')});
const MESA_PANES=Object.freeze({signal:trUI('Señal'),research:trUI('Investigación'),idea:'Idea',history:trUI('Historial')});
const MESA_JOB_PANE={research:'research',neighborhood:'research',idea:'idea',lab:'idea',prototype:'idea'};
const mesaText=value=>String(value??'').normalize('NFD').replace(/\p{Mark}/gu,'').toLocaleLowerCase('es');
const opportunityNiche=o=>problemOf(o)?.nicheName||o.nicheName||signalsData?.niches?.find(niche=>niche.id===o.nicheId)?.name;
const provisionalOpportunity=o=>isRealSignal(o)&&o.research&&o.research.assessment!=='supported'
 &&['explore','resolved'].includes(o.research.recommendation);
function needsOpportunityDecision(o){
 if(o.status==='dismissed'||opportunityPriority(o)==='low'||nextStep(o)==='En espera')return false;
 if(o.resolutionSuggested||['Revisar contradicción','Decidir tras entrevistas','Reformular','Revisar cierre'].includes(nextStep(o)))return true;
 const origins=o.taskOriginCount??o.eligibility?.verifiedEvidenceOrigins??o.originCount??new Set(verifiedQuotes(o).filter(quote=>quote.url).map(quote=>quote.originKey).filter(Boolean)).size;
 return isRealSignal(o)&&origins>=3&&(!o.research||o.reviewRequired||provisionalOpportunity(o)
  ||(researchVerdict(o.research)?.key==='explore'&&(!o.interviewReview||o.interviewReview.stale)));
}
function matchesStage(o,stage){
 switch(stage){
  case 'decision':return needsOpportunityDecision(o);
  case 'pending':return !o.research;
  case 'researched':return Boolean(o.research);
  case 'explore':return hasExplorableReport(o);
  case 'contrast':return isRealSignal(o)&&nextStep(o)==='Contrastar';
  case 'missing':return isRealSignal(o)&&nextStep(o)==='Acotar';
  case 'waiting':return nextStep(o)==='En espera';
  case 'changed':return o.newSignalsSinceDismissal>0;
  case 'contradiction':return o.comparison==='contradicts'||(o.comparison===undefined&&o.dismissalComparison?.outcome==='contradicts'
   &&o.dismissalComparison.dismissedAt===o.dismissedAt&&o.dismissalComparison.signalsUpdatedAt===o.signalsUpdatedAt
   &&o.dismissalComparison.newSignalsSinceDismissal===o.newSignalsSinceDismissal&&o.dismissalComparison.researchRevision===o.researchRevision);
  case 'interviews':return isRealSignal(o)&&o.approved===true;
  default:return true;
 }
}
function allowedStage(stage){
 return opportunityStatusFilter==='resolved'?!['decision','contrast','missing','waiting','interviews'].includes(stage):!['changed','contradiction'].includes(stage);
}
// A compact response never serializes all evidence. Fetch just the matching excerpts when needed.
function lookupOpportunityText(all,query){
 if(!viewReads||!all.some(o=>o.summaryOnly))return null;
 const key=JSON.stringify([query,all.map(o=>[o.id,o.detailRevision])]);
 if(caseMatches?.key!==key){
  const lookup=caseMatches={key,hits:new Map(),pending:true};
  void api('/api/opportunity-search?q='+encodeURIComponent(query)).then(rows=>{
   if(!Array.isArray(rows))throw new Error(trUI('El servidor no admite la búsqueda completa.'));
   lookup.hits=new Map(rows.map(row=>[row.id,row.excerpt]));
  }).catch(error=>{lookup.error=error.message;}).finally(()=>{
   lookup.pending=false;
   if(caseMatches!==lookup||currentView!=='opportunities'||opportunityQuery.trim()!==query)return;
   renderView();
   if(pendingOpportunityFocus)focusPendingOpportunity();
   else if(lookup.intent&&document.activeElement?.id==='mesa-query')focusSearchResult(lookup.intent);
  });
 }
 return caseMatches;
}
function focusSearchResult(intent){
 const {shown,pending}=opportunityList();
 if(pending){caseMatches.intent=intent;return;}
 if(intent==='open'&&shown.length===1)selectOpportunity(shown[0].id);
 else if(shown[0])focusKeyed(`opportunity-row:${shown[0].id}`);
}
function opportunityList(){
 const all=snapshot.world.opportunities;
 const query=opportunityQuery.trim(),exact=query.startsWith('nicho:')?query.slice(6):'';
 const words=mesaText(query).split(/\s+/).filter(Boolean);
 const lookup=query&&!exact?lookupOpportunityText(all,query):null;
 const hits=lookup?.hits??new Map();
 if(query&&!lookup){
  for(const o of all){
   if(exact){if(o.nicheId===exact)hits.set(o.id,'');continue;}
   const lines=[o.title,o.problem,opportunityNiche(o),String(o.nicheId??'').replace(/[-_]+/g,' '),o.dismissalReason,
    ...array(o.signalEvidence).flatMap(s=>[s.quote,s.currentTool,s.problem,s.failureMode,s.workaround,s.who,s.url]),
    ...array(o.research?.alternatives).flatMap(item=>[item.name,item.fit,item.limitations,...(Array.isArray(item.complaints)?item.complaints:[item.complaints]),item.url]),
    o.research?.summary,o.research?.nextTest,
    ...array(o.reviewHistory).filter(h=>h.kind==='dismiss').map(h=>h.reason)].filter(Boolean);
   const search=mesaText(lines.join(' '));
   if(words.every(word=>search.includes(word)))hits.set(o.id,lines.find(line=>mesaText(line).includes(words[0]))?.slice(0,125));
  }
 }
 const matches=query?all.filter(o=>hits.has(o.id)):all;
 const inStatus=matches.filter(o=>opportunityStatusFilter==='resolved'?o.status==='dismissed':o.status!=='dismissed');
 const found=inStatus.filter(o=>matchesOrigin(o,opportunityOriginFilter)&&matchesStage(o,opportunityStageFilter));
 const shown=sortOpportunities(opportunityShowLow?found:found.filter(o=>opportunityPriority(o)!=='low'),problemOf);
 return {all,found,shown,hits,hiddenCount:query?matches.length-shown.length:found.length-shown.length,pending:lookup?.pending,error:lookup?.error};
}
/** What a card is doing right now. A stored "in progress" mark only counts while the server still runs that job. */
function opportunityState(o){
 const jobs=snapshot.system.activeJobs,jobActive=!Array.isArray(jobs)||jobs.includes(o.id);
 const working=busy.has(`research:${o.id}`)||(o.status==='researching'&&jobActive);
 const prototypeBusy=busy.has(`prototype:${o.id}`)||((o.prototypeStatus==='building'||o.prototype?.status==='building'||o.prototype?.status==='generating')&&jobActive);
 const ideaBusy=busy.has(`idea:${o.id}`)||(o.ideaStatus==='building'&&jobActive);
 const labBusy=busy.has(`lab:${o.id}`)||(o.labStatus==='building'&&jobActive);
 const neighborhoodBusy=busy.has(`neighborhood:${o.id}`)||(o.neighborhoodStatus==='building'&&jobActive);
 const reviewing=busy.has(`review:${o.id}`);
 const failures=[[trUI('Investigación'),o.researchError],['Idea',o.ideaError],[trUI('Laboratorio'),o.labError],[trUI('Barrio'),o.neighborhoodError],[trUI('Prototipo'),o.prototypeError]].filter(([,message])=>typeof message==='string'&&message);
 return {busyStage:{research:working,idea:ideaBusy,lab:labBusy,neighborhood:neighborhoodBusy,prototype:prototypeBusy},reviewing,failures,open:o.status!=='dismissed',
  doing:working?'research':ideaBusy?'idea':labBusy?'lab':neighborhoodBusy?'neighborhood':prototypeBusy?'prototype':null,locked:(Array.isArray(jobs)&&jobActive)||working||prototypeBusy||ideaBusy||labBusy||neighborhoodBusy||reviewing};
}
function stageMessage(message) {
 if(language!=='en'||typeof message!=='string')return message;
 const failed='No se pudo completar la tarea prevista sin red. Revisa el ejemplo y el cambio de estado.';
 if(message.startsWith(failed))return trUI(failed);
 const missing=message.match(/^(La idea llegó incompleta|El ensayo llegó incompleto): falta «([\w.-]+)»\. (El consumo de la llamada quedó registrado y no se ha repetido\.)$/);
 if(missing)return trUI(missing[1])+'. Missing field “'+missing[2]+'”. '+trUI(missing[3]);
 return trUI(message);
}
const STAGE_PURPOSES={research:'Investigar:',idea:'Idea:',lab:'Laboratorio:',neighborhood:'Barrio:',prototype:'Prototipo elegido:'};
/** Show the fund and the last settled call for this stage. The server checks the reservation for the new request. */
function costNote(action){
 const fund=action==='prototype'?trUI('Presupuesto de prototipos y margen'):trUI('Presupuesto de investigación');
 const last=array(snapshot.budget.recent).find(call=>call?.status==='settled'&&typeof call.purpose==='string'
  &&call.purpose.startsWith(STAGE_PURPOSES[action])&&Number.isFinite(call.actualUsd));
 return `${fund}${last?` ${trUI("· Último cargo")} ${last.actualUsd>0&&last.actualUsd<0.005?`${trUI("menor de")} `+amount(0.01):amount(last.actualUsd)}`:''}`;
}

function renderVerdict(o,state,{showSaturation=true}={}){
 const verdict=provisionalOpportunity(o)?researchVerdict({...o.research,assessment:'provisional'}):researchVerdict(o.research),lines=[];
 if(!state.open)lines.push(`<span class="verdict"><span class="swatch" data-pigment="cinabrio"></span>${trUI("Descartada")}</span>`);
 if(state.doing)lines.push(`<span class="verdict"><span class="progress" aria-hidden="true"></span>${{research:trUI('Investigando…'),idea:trUI('Generando idea…'),lab:trUI('Ensayando…'),neighborhood:trUI('Preguntando al barrio…'),prototype:trUI('Creando prototipo…')}[state.doing]}</span>`);
 else if(verdict)lines.push(`<span class="verdict"><span class="swatch" data-pigment="${verdict.pigment}"></span>${verdict.label}</span>${showSaturation&&verdict.saturation?`<small>${verdict.saturation}</small>`:''}`);
 else if(state.open)lines.push(`<span class="verdict none">${trUI("Sin informe")}</span>`);
 if(state.open&&o.resolutionSuggested===true)lines.push(`<small class="flag">${trUI("Pide tu decisión")}</small>`);
 if(state.failures.length)lines.push(`<small class="flag failed">${trUI("Falló:")} ${state.failures.map(([name])=>name.toLowerCase()).join(', ')}</small>`);
 return lines.join('');
}
function renderOpportunityHistory(o){
 const history=array(o.reviewHistory).filter(entry=>entry&&typeof entry==='object');if(!history.length)return '';
 const labels={dismiss:trUI('Descartada'),reopen:trUI('Reabierta'),simulator_artifact:trUI('Diagnóstico del simulador'),research_replaced:trUI('Informe anterior'),prototype_replaced:trUI('Prototipo anterior'),idea_replaced:trUI('Idea anterior'),lab_replaced:trUI('Ensayo anterior'),neighborhood_replaced:trUI('Respuesta anterior del barrio'),resolution_kept:trUI('Se mantuvo abierta pese a la sugerencia de resolución'),screen_reopen:trUI('Reabierta automáticamente')};
 const real=isRealSignal(o),quotes=verifiedQuotes(o);
 return `<div class="opportunity-history">${[...history].reverse().map(entry=>{
  const prototypeUrl=safeURL(entry.prototypeSnapshot?.url,{prototype:true});
  if(entry.kind==='interview_review')return `<article class="opportunity-history-entry"><h4>${entry.ready?trUI('Marcada para entrevistas'):trUI('Entrevistas descartadas')} <time>${esc(reviewTime(entry.realTime??entry.simTime))}</time></h4>${entry.note?`<p>${esc(entry.note)}</p>`:''}</article>`;
  return `<article class="opportunity-history-entry"><h4>${esc(entry.kind==='dismiss'&&entry.actor==='system'&&entry.rule==='coverage'?trUI('Descartada: ya hay herramientas que lo resuelven'):entry.kind==='dismiss'&&entry.actor==='system'&&entry.rule==='priority'?trUI('Descartada por prioridad baja'):entry.kind==='dismiss'&&entry.actor==='system'&&entry.rule==='research'?trUI('Descartada por su investigación'):labels[entry.kind]||trUI('Revisión'))} <time>${esc(reviewTime(entry.realTime??entry.simTime))}</time></h4>${entry.reason?`<p>${esc(entry.reason)}</p>`:''}${entry.kind==='resolution_kept'&&entry.condition?`<p>${trUI("Revisar cuando ·")} ${esc(entry.condition)}</p>`:''}${entry.evidenceType==='manual_note'||entry.evidenceNote?`<small>${trUI("Aportación del observador; sin validación independiente")}</small>`:''}${entry.evidenceNote&&entry.evidenceNote!==entry.reason?`<p>${esc(entry.evidenceNote)}</p>`:''}${array(entry.evidenceIds).length?`<ul>${entry.evidenceIds.map(eventId=>{const event=(o.contextEvents??snapshot.world.events).find(item=>item.id===eventId);return `<li>${esc(event?.title||eventId)}</li>`;}).join('')}</ul>`:''}${safeURL(entry.sourceUrl)?`<a href="${esc(safeURL(entry.sourceUrl))}" target="_blank" rel="noopener noreferrer">${trUI("Fuente aportada")} ${icon('external')}</a>`:''}${entry.researchSnapshot?`<details class="fold"><summary>${trUI("Ver informe conservado")}${icon('chevron')}</summary>${renderResearchReport(entry.researchSnapshot,trUI('Informe conservado'),{real})}</details>`:''}${entry.ideaSnapshot?`<details class="fold stage-section"><summary>${trUI("Ver idea conservada")}${icon('chevron')}</summary>${renderIdeaBody(entry.ideaSnapshot,{lead:true})}</details>`:''}${entry.labSnapshot?`<details class="fold stage-section"><summary>${trUI("Ver ensayo conservado")}${icon('chevron')}</summary>${renderLabBody(entry.labSnapshot,quotes)}</details>`:''}${entry.neighborhoodSnapshot?`<details class="fold stage-section"><summary>${trUI("Ver respuesta conservada")}${icon('chevron')}</summary>${renderNeighborhoodBody(entry.neighborhoodSnapshot,{lead:true})}</details>`:''}${prototypeUrl?`<a href="${esc(prototypeUrl)}" target="_blank" rel="noopener noreferrer">${trUI("Ver prototipo conservado")} ${icon('external')}</a>${renderPrototypeTests({prototype:entry.prototypeSnapshot,prototypeStale:true})}`:''}</article>`;
 }).join('')}</div>`;
}
function renderAttributedCost(o){
 const cost=o.attributedCost;
 if(cost?.scope!=='attributed_stages'||!Number.isFinite(cost.knownUsd))return '';
 const label=cost.knownUsd>0?`${trUI("Gastado")} ${fineAmount(cost.knownUsd)}`:trUI('Sin cargos registrados');
 const detail=[label,cost.reservedUsd>0?`${fineAmount(cost.reservedUsd)} ${trUI("reservados")}`:'',
  cost.unconfirmedUsd>0?`${fineAmount(cost.unconfirmedUsd)} ${trUI("de la reserva sin confirmar")}`:''].filter(Boolean).join(' · ');
 const id=esc(o.id);
 return `<details class="fold attributed-cost" data-evidence="card-cost:${id}"><summary data-focus-key="cost:${id}">${trUI("Coste registrado")}${icon('chevron')}</summary><p>${detail}</p><p class="source-note">${trUI("Solo llamadas asociadas a esta oportunidad.")}</p></details>`;
}
function firstProof(o,lead){
 const report=o.research;
 if(!report||o.reviewRequired)return '';
 const id=esc(o.id),diagnostics=report.citationDiagnostics;
 const objection=array(report.counterEvidence).find(value=>typeof value==='string'&&value.trim());
 const task=typeof report.nextTest==='string'?report.nextTest.trim():'';
 const summary=typeof report.summary==='string'?report.summary.trim():'';
 const proof=lead?renderQuote({...lead,who:'',frequency:'',currentTool:'',failureMode:'',workaround:'',itemId:null,rawItemId:null}):'';
 const why=report.priorVerdict?trUI('La prueba guardada requiere revisión con las reglas actuales.'):diagnostics?.reason||'';
 const then=Array.isArray(report.examinedSignalIds)?new Set(report.examinedSignalIds):null;
 const fresh=then?verifiedQuotes(o).filter(item=>!then.has(item.id)).length:0;
 const date=Number.isFinite(report.researchedAt)?dateText(report.researchedAt,{year:true}):'';
 const scope=then?(date?trUI('Informe del')+' '+esc(date):trUI('Informe'))+' · '+integer(then.size)+' '+(then.size===1?trUI('cita de partida'):trUI('citas de partida'))+
  (fresh?' · '+integer(fresh)+` ${trUI("en la ficha actual que no se examinaron en ese informe")}`:''):
  date?`${trUI("Informe del")} `+esc(date)+` ${trUI("· Sin desglose de las citas de partida")}`:'';
 const rejected=Object.entries({type:trUI('tipo'),url:trUI('enlace'),empty:trUI('sin texto'),duplicate:trUI('repetida'),limit:trUI('límite'),format:trUI('formato')})
  .filter(([key])=>diagnostics?.rejected?.[key]>0).map(([key,label])=>label+' · '+num(diagnostics.rejected[key]));
 const counts=diagnostics?
  `<details class="proof-counts fold" data-evidence="proof-counts:${id}"><summary data-focus-key="proof-counts:${id}">${trUI("Cómo se verificaron las citas")}${icon('chevron')}</summary>`+
   citationCounts(diagnostics)+
   (rejected.length?'<p>'+rejected.join(' / ')+'</p>':'')+
   array(diagnostics.reasons).filter(reason=>reason!==why).map(reason=>'<p>'+esc(citationReason(reason))+'</p>').join('')+'</details>':'';
 // Preserve the full report. Fold only at a sentence boundary so the
 // visible conclusion is never a fragment cut short by layout.
 const excerpt=summary.length>300?summary.match(/^[\s\S]{90,240}?[.!?](?=\s)/u)?.[0]:null;
 const more=excerpt?`<details class="proof-more fold" data-evidence="proof-more:${id}"><summary data-focus-key="proof-more:${id}">${trUI("Ampliar conclusión")}${icon('chevron')}</summary><p>${esc(summary.slice(excerpt.length).trim())}</p></details>`:'';
 const finding=summary||why?`<section class="proof-finding"><h3>${trUI("Conclusión del informe")}</h3>
  ${isRealSignal(o)&&array(report.sources).length===1?`<p class="source-note">${trUI('Solo hay una fuente citada. Contrasta otras alternativas antes de sacar conclusiones sobre el mercado.')}</p>`:''}
  ${summary?`<p>${esc(excerpt||summary)}</p>${more}`:''}
  ${why?`<p class="proof-reason">${esc(trUI(why))}</p>`:''}</section>`:'';
 const next=task||objection?`<section class="proof-next">
  <h3>${o.status==='dismissed'||nextStep(o)==='En espera'?trUI('Sugerencia del informe'):task?trUI('Siguiente contraste'):trUI('Objeción')}</h3>
  ${task?`<p>${esc(task.slice(0,1000))}</p>`:''}
  ${objection?`<p>${task?`<strong>${trUI("Objeción")}</strong> · `:''}${esc(objection.trim().slice(0,500))}</p>`:''}</section>`:'';
 if(!proof&&!finding&&!next&&!counts&&!scope)return '';
 return `<div class="mesa-proof">
  ${proof?`<div class="proof-signal">${proof}<p class="source-note">${renderEvidenceCounts(o)}</p></div>`:''}
  ${finding||next?`<div class="proof-reading">${finding}${next}</div>`:''}
  ${scope?`<p class="source-note">${scope}</p>`:''}${counts}</div>`;
}
function ideaGuidance(o){
 const report=o.research,eligible=o.eligibility?.canIdea;
 if(eligible)return '';
 const counts=report?.citationDiagnostics,hits=counts?.results??array(report?.searchResults).length;
 const why=unaddressable(o)?trUI('Para generar una idea, investiga otro paso y comprueba con una cita externa que una herramienta independiente podría resolverlo.')
  :o.reviewRequired?trUI('Revisa el informe con las citas actuales antes de continuar.')
  :!report?trUI('Investiga una tarea y comprueba qué parte queda sin resolver.')
  :!report.assessment?`${trUI("El informe anterior contiene")} ${integer(array(report.sources).length)} ${trUI("enlaces. Hace falta verificar qué paso deja sin resolver una alternativa.")}`
  :hits>0&&!(counts?.admitted??array(report.sources).length)?`${trUI("Se encontraron")} ${integer(hits)} ${trUI("resultados, pero ninguno aportó una cita verificable. Acota la tarea y comprueba un paso concreto.")}`
  :report.assessment==='provisional'?trUI('La investigación necesita una cita externa que demuestre qué paso queda sin resolver.')
  :'';
 if(!why)return '';
 const link=!report?trUI('Ir a investigación'):!report.assessment?trUI('Revisar el informe anterior'):report.assessment==='provisional'&&!unaddressable(o)?trUI('Ver qué evidencia falta'):trUI('Ver investigación');
 return `<p class="idea-guidance" id="idea-guide:${esc(o.id)}">${esc(why)} <button type="button" class="text-button" data-action="see-research" data-focus-key="see-research:${esc(o.id)}">${link}</button></p>`;
}
function renderOpportunityPanes(o,state,actions,{hasCitationNotice}){
 const id=esc(o.id),real=isRealSignal(o),research=o.research;
 const heading=researchHeading(research);
 const repeatedVerdict=!state.doing&&!provisionalOpportunity(o)&&heading===researchVerdict(research)?.label;
 const hideHeading=!o.reviewRequired&&(heading===MESA_PANES.research||repeatedVerdict);
 const report=research?renderResearchReport(research,heading,{real,hideHeading,leadingProof:real&&!o.reviewRequired,comparisonShown:actions.comparisonShown,showMissingCitation:o.reviewRequired||!(hasCitationNotice||research.citationDiagnostics?.reason)}):'';
 const evidence=real?[]:array(o.evidenceIds).map(eventId=>(o.contextEvents??snapshot.world.events).find(e=>e.id===eventId)).filter(Boolean).slice(-4);
 const lead=real?verifiedQuotes(o)[0]:null;
 const problem=o.problem&&o.problem.trim()!==lead?.quote?.trim()?`<p class="detail-problem overflow-text">${esc(o.problem)}</p>`:'';
 const guided=real&&state.open&&o.caseVersion;
 const focused=research?.focus?{...o,signalEvidence:interviewEvidence(o)}:o;
 const scope=research?.focus?`<p class="source-note"><strong>${trUI("Tarea seleccionada")}</strong> · ${esc(research.focus.task)} · ${integer(focused.signalEvidence.length)} ${trUI("de")} ${integer(verifiedQuotes(o).length)} ${trUI("citas de la ficha")}</p>`:'';
 const previous=guided&&research&&research.assessment!=='supported'&&!o.eligibility?.canIdea;
 const preserved=(stage,caption,html)=>html&&(o[`${stage}Stale`]||previous&&stage==='idea')?`<details class="fold previous-research" data-evidence="${stage}-previous:${id}"><summary data-focus-key="${stage}-previous:${id}">${caption}${icon('chevron')}</summary>${html}</details>`:html;
 const section=(title,body)=>body?`<section class="mesa-section"><h3>${title}</h3>${body}</section>`:'';
 const history=(real?renderContrastHistory(o):'')+renderOpportunityHistory(o);
 const guidedIdea=guided?actions.guidance:'';
 const idea=preserved('idea',trUI('Idea anterior'),renderIdea(o,{hideHeading:true,locked:state.locked||previous}))||(guided?'':`<p class="panel-note">${trUI("Sin idea vigente")}</p>`);
 const later=`${preserved('lab',trUI('Ensayo anterior'),renderLab(o))||section(trUI('Laboratorio'),actions.lab)}${o.lab?actions.lab:''}${section(trUI('Prototipo'),actions.prototype)}${section(trUI('Entrevistas'),actions.interviews)}`;
 const collapsed=guided&&later&&!o.idea&&!o.lab&&!o.prototype&&!o.interviewReview&&!o.eligibility?.canIdea;
 const stages=collapsed?`<details class="fold" data-evidence="later:${id}"><summary data-focus-key="later:${id}">${trUI("Requisitos del laboratorio y el prototipo")}${icon('chevron')}</summary>${later}</details>`:later;
 const signal=real?`${lead?`<div class="mesa-quote">${renderQuote(lead)}</div>`:''}${problem}<section class="reading" aria-label="${trUI("Citas")}"><p class="source-note">${renderEvidenceCounts(o)}</p>${renderSignalEvidence(o,{lead:false,problem:problemOf(o)})}</section>`
  :`${problem}${evidence.length?`<details class="fold evidence-details" data-evidence="${id}"><summary data-focus-key="evidence:${id}">${trUI("Evidencias del barrio simulado (")}${evidence.length})${icon('chevron')}</summary>${evidence.map(e=>`<div class="memory"><p><strong>${esc(e.title)}</strong></p><p>${esc(e.description)}</p></div>`).join('')}</details>`:''}`;
 return {
  signal:`${signal}${real?renderPotential(o,verifiedQuotes(o),{cards:snapshot.world.opportunities,total:problemOf(o)?.signalCount,canEdit:state.open&&!state.locked&&!reviewConfirm&&o.status!=='researching'}):''}${renderSimilarNote(o)}${renderCoverageNote(o)}`,
  research:`${scope}${real?firstProof(focused,verifiedQuotes(focused)[0]):''}${renderResolutionNotice(o,{locked:state.locked,showDismiss:false,draft:keepDrafts.get(o.id)})}${report?o.reviewRequired?`<details class="fold previous-research" data-evidence="report:${id}"><summary data-focus-key="report:${id}">${trUI("Informe anterior")}${icon('chevron')}</summary>${report}</details>`:report:`<p class="panel-note">${trUI("Sin informe")}</p>`}${actions.research}${renderNeighborhood(o)||section(trUI('Barrio simulado'),actions.neighborhood)}${o.neighborhood?actions.neighborhood:''}`,
  idea:`${scope}${actions.hypotheses}${guidedIdea}${idea}${actions.idea}${real&&o.caseVersion?renderBusiness(o,state.locked):''}${stages}${actions.manual}`,
  history:`${history||`<p class="panel-note">${trUI("Sin decisiones registradas")}</p>`}${renderAttributedCost(o)}`,
 };
}
const INTERVIEW_LABEL=trUI('Decidir si merece entrevistas');
function renderResearchConfirm(o,{review}){
 const id=esc(o.id),quote=researchQuote?.id===o.id?researchQuote:null;
 const task=quote?.hypothesisId&&array(o.hypotheses).find(item=>item.id===quote.hypothesisId);
 const question=task?task.question:o.researchQuestion;
 const prompt=task?trUI('¿Investigar solo «')+esc(task.task)+'»?':o.research?.focus?trUI('¿Investigar la ficha completa y sustituir el informe seleccionado?'):trUI('¿Investigar esta oportunidad?');
 const impact=task?'<p>'+(task.evidenceIds.length===1?trUI('1 cita seleccionada'):integer(task.evidenceIds.length)+` ${trUI("citas seleccionadas")}`)+'. '+(task.active?trUI('La idea y las etapas posteriores quedarán pendientes de revisión.'):trUI('El informe de la ficha se conserva.'))+'</p>':'';
 const changed=quote?.caseVersion&&quote.caseVersion!==o.caseVersion;
 const error=changed?trUI('La ficha cambió. Revisa la pregunta y vuelve a calcular la reserva.'):quote?.error;
 const free=num(snapshot.budget.categories?.research?.remainingUsd,NaN);
 const priced=!changed&&Number.isFinite(quote?.maxUsd),affordable=!Number.isFinite(free)||free>=quote?.maxUsd;
 const cost=priced&&quote.maxUsd===0?trUI("Modelo local · Sin coste de IA. La búsqueda usa internet."):priced?`${trUI("Reserva inicial estimada de")} <span class="num">${RESERVATION_DECIMALS.format(quote.maxUsd)}</span> USD. ${affordable?trUI('Cada llamada adicional tiene su propia reserva.'):trUI('Saldo insuficiente.')}`
  :error?esc(error):trUI('Calculando la reserva inicial…');
 const confirmButton=priced&&affordable?`<button class="button primary small" data-research="${id}" data-focus-key="review:confirm">${trUI("Confirmar investigación")}</button>`
  :error?`<button class="button small" data-action="research-quote-retry" data-research-target="${id}" data-focus-key="research-quote-retry">${trUI("Recalcular")}</button>`
  :`<button class="button primary small" type="button" disabled>${trUI("Confirmar investigación")}</button>`;
 return `<div class="confirm" role="group" aria-label="${trUI("Confirmar la investigación")}"><p id="confirm-note:${id}" data-focus-key="research:confirm-note" tabindex="-1"><strong>${prompt}</strong>${!snapshot.connection.localModel&&Number.isFinite(free)?` ${trUI("Quedan")} ${amount(free)} ${trUI("libres en investigación.")}`:''}</p>${impact}${question?`<p>${trUI("Pregunta para esta investigación ·")} `+esc(question)+'</p>':''}<p class="source-note">${esc(researchNotice(snapshot.connection,Boolean(task)))}</p><p class="mesa-confirm-cost" role="status">${cost}</p><div class="run-actions">${confirmButton}<button class="button small" data-action="review-cancel" data-focus-key="review:cancel">${trUI("Cancelar")}${review?'<kbd>Esc</kbd>':''}</button></div></div>`;
}

/** Keep the case action beside the pager, even while the detail loads. */
function renderOpportunityLifecycle(o,state,review){
 const id=esc(o.id),locked=state.locked||o.summaryOnly,eligibility=o.eligibility||{};
 if(eligibility.canReopen||(!state.open&&o.summaryOnly))return `<button class="button small primary" data-review-reopen="${id}" data-focus-key="reopen:${id}" ${locked?'disabled':''}>${trUI("Reabrir")}</button>`;
 if(eligibility.canDismiss||(state.open&&o.summaryOnly))return `<button class="text-button mesa-dismiss" data-review-dismiss="${id}" data-focus-key="dismiss:${id}"${review?' aria-keyshortcuts="D"':''} ${locked?'disabled':''}>${trUI("Descartar")}</button>`;
 return '';
}

function renderPrototypeTests(card,editable=false,locked=false){
 const proto=card.prototype,scenario=proto?.scenario;
 if(!scenario)return `<p class="source-note">${trUI("Generado sin tarea verificable. No consta un recorrido técnico ni una prueba humana.")}</p>`;
 const id=esc(card.id),checks=array(proto.checks).filter(item=>item&&typeof item==='object');
 const technical=checks.findLast(item=>item.kind==='technical');
 const human=checks.filter(item=>item.kind==='human');
 const outcomes={completed:trUI('Sin ayuda'),assisted:trUI('Con ayuda'),failed:trUI('No completada')};
 const records=checks.slice().reverse().map(item=>{
  const label=item.kind==='technical'?`${trUI("Recorrido técnico ·")} `+(item.outcome==='passed'?trUI('Superado'):trUI('Fallido'))
   :`${trUI("Prueba humana ·")} `+(Object.hasOwn(outcomes,item.outcome)?outcomes[item.outcome]:trUI('Sin resultado'));
  return '<li><strong>'+label+'</strong> · '+esc(reviewTime(item.at))+'<p>'+esc(item.kind==='technical'?stageMessage(item.note):item.note)+'</p></li>';
 }).join('');
 const flags=locked?'disabled':'';
 const controls=editable?
  '<div class="context-actions"><button type="button" class="button small" data-prototype-test="'+id+'" data-kind="technical" data-focus-key="technical:'+id+'" '+flags+'>'+trUI('Comprobar en Chromium sin red')+'</button></div>'+
  `<p class="source-note">${trUI("Recorrido opcional de un botón a 390 px con Playwright. No demuestra que una persona pueda completar la tarea.")}</p>`+
  '<details class="fold" data-evidence="prototype-human:'+id+'"><summary data-focus-key="human:'+id+'">'+trUI('Registrar prueba con una persona')+icon('chevron')+'</summary>'+
    '<form class="prototype-observation"><label>'+trUI('¿Completó la tarea?')+'<select required name="outcome" data-focus-key="prototype-outcome:'+id+`"><option value="">${trUI("Elige el resultado")}</option>`+
    `<option value="completed">${trUI("Sí, sin ayuda")}</option><option value="assisted">${trUI("Sí, con ayuda")}</option><option value="failed">${trUI("No la completó")}</option></select></label>`+
    '<label>'+trUI('¿Qué ocurrió?')+' <textarea required maxlength="800" rows="3" name="note" data-focus-key="prototype-note:'+id+'"></textarea></label>'+
    `<p class="source-note">${trUI("Solo se guarda en este equipo. Omite nombres y datos de contacto.")}</p>`+
    '<button type="button" class="button small" data-kind="human" data-prototype-test="'+id+'" data-focus-key="save-prototype:'+id+'" '+flags+'>'+trUI('Guardar observación')+'</button></form></details>':'';
 return '<div class="prototype-scenario">'+
  '<p class="prototype-progress"><strong>'+(card.prototypeStale?trUI('Generado para la idea anterior'):proto.guided?trUI('Prototipo guiado de un paso'):trUI('Generado'))+'</strong>'+
  `<span>${trUI("Recorrido técnico ·")} `+(!technical?trUI('Pendiente'):technical.outcome==='passed'?trUI('Superado'):trUI('Fallido'))+'</span>'+
  `<span>${trUI("Prueba humana ·")} `+(!human.length?trUI('Pendiente'):human.filter(check=>check.outcome==='completed').length+` ${trUI("de")} `+human.length+` ${trUI("sin ayuda")}`)+'</span></p>'+
  (proto.syntheticObjection?`<p><strong>${trUI("Objeción simulada")}</strong> · `+esc(proto.syntheticObjection)+'</p>':'')+
  `<p><strong>${trUI("Tarea")}</strong> · `+esc(scenario.task)+'</p>'+
  `<dl class="stage-facts"><dt>${trUI("Datos ficticios")}</dt><dd>`+esc(scenario.example)+`</dd><dt>${trUI("Estado inicial")}</dt><dd>`+esc(scenario.initialState)+'</dd>'+
  `<dt>${trUI("Acción")}</dt><dd>`+esc(scenario.action)+`</dd><dt>${trUI("Resultado esperado")}</dt><dd>`+esc(scenario.expected)+'</dd></dl>'+
  (proto.notes?'<p>'+esc(proto.notes)+'</p>':'')+
  (records?`<details class="fold"><summary>${trUI("Resultados registrados ·")} `+checks.length+icon('chevron')+'</summary><ol>'+records+'</ol></details>':'')+
  controls+'</div>';
}

/** One next action above the case, with other actions in their own tabs. */
function renderOpportunityActions(o,state,{review=false}={}){
 const id=esc(o.id),eligibility=o.eligibility||{},open=state.open,claude=claudeStatus(),ready=claude.state==='ok'&&open,locked=state.locked;
 const research=o.research,hasIdea=Boolean(o.idea)&&!o.ideaStale,hasLab=Boolean(o.lab)&&!o.labStale,real=isRealSignal(o);
 const webIssue=ready&&snapshot.connection.webReady===false?researchNotice(snapshot.connection):'';
 const can={research:ready&&!webIssue&&eligibility.canInvestigate===true,idea:ready&&eligibility.canIdea===true,lab:ready&&eligibility.canLab===true,neighborhood:ready&&eligibility.canAskNeighborhood===true,prototype:ready&&eligibility.canPrototype===true};
 const reasons={research:webIssue||trUI(eligibility.researchBlockedReason),idea:trUI(eligibility.ideaBlockedReason),lab:trUI(eligibility.labBlockedReason),prototype:trUI(eligibility.prototypeBlockedReason),
  // A process from before this step answers nothing about it: asking would fail, so the button waits for a restart and says so.
  neighborhood:eligibility.canAskNeighborhood===undefined?trUI('Reinicia Assay para preguntar al barrio: el proceso en marcha es anterior a este paso.'):trUI(eligibility.neighborhoodBlockedReason)};
 // One primary action: the next stage this card can take.
 const interview=o.interviewReview,canInterview=real&&open&&eligibility.canReviewInterviews===true;
 const decide=canInterview&&(!interview||interview.stale||(interview.ready&&o.approved===false));
 const scoped=reviewConfirm===o.id&&researchQuote?.hypothesisId;
 const confirming=reviewConfirm===o.id&&!scoped&&can.research&&!locked;
 function nextAction(){
  if(state.doing)return o.researchingHypothesisId?null:state.doing;
  if(scoped)return null;
  if(confirming)return 'research';
  if(!open)return null;
  if(real&&nextStep(o)==='En espera')return null;
  if(real&&nextStep(o)==='Probar propuesta'&&!hasIdea&&can.idea)return 'idea';
  if(real&&Number.isFinite(o.eligibility?.verifiedEvidenceOrigins)&&o.eligibility.verifiedEvidenceOrigins<3)return 'contrast';
  if(!inIdea&&(!research||o.reviewRequired)&&can.research)return 'research';
  if(decide)return 'interview';
  if(real)return 'contrast';
  if(!hasIdea&&can.idea)return 'idea';
  if(hasIdea&&!hasLab&&can.lab)return 'lab';
  if(hasIdea&&(!o.prototype||o.prototypeStale)&&can.prototype)return 'prototype';
  return null;
 }
 const inIdea=real&&open&&o.caseVersion&&opportunityActivePane(o,state)==='idea';
 const guidance=real&&open&&o.caseVersion?ideaGuidance(o):'';
 const next=nextAction();
 // Without Claude every paid stage is blocked for one reason: it is said once, and every button points at it.
 const stopped=open&&claude.state!=='ok'&&!snapshot.connection.demo;
 const paid=(action,label,busyLabel,symbol)=>{
  const stageBusy=state.busyStage[action],reason=ready&&!can[action]&&typeof reasons[action]==='string'?reasons[action]:'';
  // That only the owner can solve it is said once, above what there is to read: the stage it blocks points there.
  const said=reason.startsWith(OWNER_ONLY_REASON)&&unaddressable(o);
  // A problem marked as one only its owner can fix blocks idea and prototype with one sentence: the prototype points at the idea's.
  const echoed=!said&&action==='prototype'&&reason!==''&&o.solver==='owner_only'&&reason===reasons.idea&&!can.idea;
  const guided=action==='idea'&&guidance&&!said&&(!reason||reason.startsWith('Falta una cita decisiva')||reason.startsWith('Investiga primero'));
  const why=said||echoed||guided?'':reason;
  // Keep the stage note in its slot while the supplementary quote is open.
  const asking=confirming&&action==='research';
  const note=guided?'':why?`<p class="action-why" id="${action}-note:${id}">${esc(why)}</p>`:ready&&!said&&!echoed&&!stageBusy?`<p class="cost-note" id="${action}-note:${id}">${costNote(action)}</p>`:'';
  const described=asking?`confirm-note:${id}`:guided?`idea-guide:${id}`:said?`addressable-note:${id}`:echoed?`idea-note:${id}`:note?`${action}-note:${id}`:stopped?`blocked-note:${id}`:'';
  const trigger=action==='research'?`data-action="review-investigate" data-research-target="${id}" aria-expanded="${confirming}"${review?' aria-keyshortcuts="I"':''}`:`data-${action}="${id}"`;
  return `<div class="action mesa-action"><button class="button ${next===action&&can[action]&&!confirming?'primary':''} ${stageBusy?'loading':''}" ${trigger} data-focus-key="${action}:${id}"${described?` aria-describedby="${described}"`:''} ${locked||!can[action]?'disabled':''}>${icon(stageBusy?'refresh':symbol)}${stageBusy?busyLabel:label}</button>${note}${asking?renderResearchConfirm(o,{review}):''}</div>`;
 };
 const stages=open?{
  research:paid('research',research?.focus?trUI('Investigar la ficha completa'):research?trUI('Investigar de nuevo'):trUI('Investigar'),trUI('Investigando…'),'search'),
  ...(research||o.idea||o.lab||real&&o.caseVersion?{idea:paid('idea',hasIdea?trUI('Generar otra idea'):trUI('Generar idea'),trUI('Generando idea…'),'bulb'),lab:paid('lab',hasLab?trUI('Repetir ensayo'):trUI('Ensayar en laboratorio'),trUI('Ensayando…'),'flask')}:{}),
  ...(research?{prototype:paid('prototype',o.prototype&&!o.prototypeStale?trUI('Crear otro prototipo'):trUI('Crear prototipo'),trUI('Creando…'),'code')}:{}),
  ...(real?{neighborhood:paid('neighborhood',o.neighborhood?trUI('Volver a preguntar al barrio'):trUI('Preguntar al barrio'),trUI('Preguntando…'),'people')}:{}),
 }:{};
 const decisionButton=open&&(canInterview||interview?.ready===true)?`<button class="button${next==='interview'?' primary':''}" data-interview-decision="${id}" data-focus-key="interview:${id}" ${locked?'disabled':''}>${interview&&!interview.stale&&!decide?trUI('Revisar decisión sobre entrevistas'):INTERVIEW_LABEL}</button>`:'';
 const decisionState=interview?`<p class="panel-note"><strong>${interview.stale||interview.ready&&o.approved===false?`${trUI("Decisión anterior ·")} `:''}${interview.ready?trUI('Merece entrevistas'):trUI('Entrevistas descartadas')}</strong>${interview.note?` · ${esc(interview.note)}`:''}</p>`:'';
 const preview=safeURL(o.prototype?.url,{prototype:true});
 const shareCounts=can.idea&&array(o.contrastTests).some(test=>test?.researchRevision===o.researchRevision&&['gap','covered','inconclusive'].includes(test?.outcome))?
  '<label class="idea-share-counts"><input id="idea-share-counts" type="checkbox" data-focus-key="idea-counts:'+id+`"><span>${trUI("Compartir con la próxima idea solo el recuento de pruebas por resultado. Las notas y entrevistas se quedan aquí.")}</span></label>`:'';
 const prototypeTests=preview?renderPrototypeTests(o,open&&!o.prototypeStale&&!o.ideaStale&&!o.reviewRequired,locked):'';
 const prototype=preview?`<div class="context-actions"><button class="button small" data-preview="${id}" data-focus-key="preview:${id}">${icon('eye')}${o.prototypeStale?trUI('Ver prototipo anterior'):trUI('Ver prototipo')}</button></div>`:'';
 // What a card is doing shows in its row and in its button; the live region of the view announces it.
 const needed=real&&open&&Number.isFinite(eligibility.verifiedEvidenceOrigins)&&eligibility.verifiedEvidenceOrigins<3?
  `<p class="source-note">${trUI("Faltan orígenes enlazados para decidir entrevistas ·")} `+integer(eligibility.verifiedEvidenceOrigins)+` ${trUI("de 3. Puedes vincular una fuente o registrar qué falta.")}</p>`:'';
 const running=array(o.hypotheses).find(item=>item.id===o.researchingHypothesisId);
 const taskProgress=running?`<p role="status" class="source-note">${trUI("Investigando solo «")}${esc(running.task)}»…</p>`:'';
 const blocked=stopped?`<p class="action-why blocked" id="blocked-note:${id}">${esc(claude.reason||claude.label)} <button class="text-button" data-action="settings" data-focus-key="settings:${id}">${trUI("Abrir configuración")}</button></p>`:'';
 const explore=real&&open&&o.caseVersion&&verifiedQuotes(o).length&&next==='contrast'&&!scoped&&!eligibility.canIdea
  &&opportunityActivePane(o,state)!=='idea'&&nextStep(o)!=='Revisar contradicción'&&!o.approved;
 const shortcut=explore?array(o.hypotheses).some(item=>!item.archived)?
  `<button type="button" class="button primary" data-action="see-hypotheses" data-focus-key="see-hypotheses:${id}">${trUI("Ver hipótesis")}</button>`:
  `<button type="button" class="button primary" data-hypothesis-new="${id}" data-case-version="${esc(o.caseVersion)}" data-focus-key="start-task:${id}" aria-haspopup="dialog" ${locked?'disabled':''}>${unaddressable(o)?trUI('Acotar la tarea'):trUI('Explorar hipótesis')}</button><span class="source-note">${trUI("Sin coste · Elige una cita y prepara una propuesta")}</span>`:'';
 const prominent=next==='interview'?decisionButton:stages[next]||shortcut;
 const hypotheses=real&&o.caseVersion?renderHypotheses(o,{connection:snapshot.connection,locked:locked||Boolean(reviewConfirm),canResearch:ready&&!webIssue,
  reason:webIssue||claude.reason||claude.label,confirmId:scoped||'',confirmHTML:scoped?renderResearchConfirm(o,{review}):''}):'';
 const context=action=>next===action?'':stages[action]||'';
 const manual=real&&!confirming?renderContrast(o,{locked:locked||Boolean(scoped),primary:next==='contrast',cards:snapshot.world.opportunities}):'';
 const after=inIdea&&!o.approved&&nextStep(o)!=='Revisar contradicción'&&!o.waitingCondition;
 return {
  hypotheses,guidance,manual:after?manual:'',comparisonShown:real&&open&&!confirming&&!o.resolved&&!o.reviewRequired,
  header:(prominent?`<div class="mesa-commands">${prominent}</div>`:'')+(after?'':manual),
  notices:`${taskProgress}${needed}${blocked}${state.failures.map(([stageName,message])=>`<p class="form-error" role="status"><strong>${stageName}:</strong> ${esc(stageMessage(message))}</p>`).join('')}`,
  research:context('research'),idea:shareCounts+context('idea'),lab:context('lab'),neighborhood:context('neighborhood'),prototype:prototype+prototypeTests+context('prototype'),
  interviews:decisionState+(next==='interview'?'':decisionButton),
 };
}
/** The problem behind a real card, once Señales has been read: it carries the proof of demand. Null until then. */
function problemOf(o){
 return o.demand??(isRealSignal(o)&&signalsData?signalsData.clusters.find(cluster=>cluster.opportunityId===o.id||cluster.id===o.clusterId)||null:null);
}

function detailFor(card) {
 const entry=opportunityDetails.get(card.id);
 return card.summaryOnly&&entry&&entry.revision===(card.detailRevision??snapshot.system.revision)?entry.card:card;
}
function readOpportunity(id) {
 const card=snapshot?.world.opportunities.find(item=>item.id===id);
 return card?detailFor(card):null;
}
function loadOpportunityDetail(id) {
 const summary=snapshot?.world.opportunities.find(item=>item.id===id);
 if(!summary?.summaryOnly||detailFor(summary)!==summary||opportunityReads.has(id)||opportunityErrors.has(id))return;
 const revision=summary.detailRevision??snapshot.system.revision;
 opportunityReads.set(id,api(`/api/opportunities/${encodeURIComponent(id)}`).then(async ({card,demand,events})=>{
  // A fast job may finish between the queue request and this read. Never
  // associate a newer dossier with the older summary's controls or job lock.
  const actual=card.caseVersion??revision;
  opportunityDetails.delete(id);opportunityDetails.set(id,{revision:actual,card:{...card,demand,contextEvents:events}});
  if(opportunityDetails.size>12)opportunityDetails.delete(opportunityDetails.keys().next().value);
  if(actual!==revision&&currentView==='opportunities'&&reviewId===id){
   await refresh({force:true});
   const current=snapshot?.world.opportunities.find(item=>item.id===id);
   if(current?.detailRevision===revision)opportunityErrors.set(id,trUI('La ficha cambió. Vuelve a cargarla para continuar.'));
  }
 },error=>opportunityErrors.set(id,error.message)).finally(()=>{
  opportunityReads.delete(id);if(currentView==='opportunities')renderView();
 }));
}
function opportunityDetailStatus(id) {
 const message=opportunityErrors.get(id);
 return message?`<p class="form-error" role="status">${esc(message)} <button class="text-button" data-opportunity-reload="${esc(id)}">${trUI("Reintentar")}</button></p>`
  :`<p class="panel-note" role="status">${trUI("Cargando detalle…")}</p>`;
}
function renderOpportunityRow(o,excerpt){
 const match=excerpt&&excerpt!==o.title?'<span class="mesa-match">'+esc(excerpt)+'</span>':'';
 const id=esc(o.id),state=opportunityState(o);
 const title=esc(o.title||trUI('Oportunidad sin título')),niche=opportunityNiche(o);
 return `<li data-priority="${opportunityPriority(o)}"><a href="${caseHref(o.id,opportunityActivePane(o,state))}" class="mesa-choice" data-opportunity-choice="${id}" data-focus-key="opportunity-row:${id}" aria-label="${title}" aria-describedby="mesa-row-meta:${id}"${o.id===reviewId?' aria-current="true"':''}><strong>${title}</strong>${match}<span id="mesa-row-meta:${id}" class="mesa-choice-meta">${niche?`<span>${esc(niche)}</span>`:''}${renderVerdict(o,state)}${o.hypothesisCount?'<span>'+integer(o.hypothesisCount)+` ${trUI("hipótesis")}</span>`:''}${isRealSignal(o)?'':`<span>${trUI("Simulación")}</span>`}</span>${icon('chevron')}</a></li>`;
}
function renderOpportunityFilters(list) {
 const {all}=list;
 const stages=Object.entries(STAGE_FILTERS).filter(([value])=>allowedStage(value));
 const showOrigin=opportunityOriginFilter!=='all'||(all.some(isRealSignal)&&all.some(card=>!isRealSignal(card)));
 const showPriority=!['decision','explore'].includes(opportunityStageFilter);
 const applied=[OPPORTUNITY_STATUSES[opportunityStatusFilter],opportunityStageFilter!=='all'&&STAGE_FILTERS[opportunityStageFilter],
  opportunityOriginFilter!=='all'&&OPPORTUNITY_ORIGINS[opportunityOriginFilter],showPriority&&opportunityShowLow&&trUI('Incluye prioridad baja')].filter(Boolean);
 const field=(id,label,options,selected)=>`<div class="mesa-filter-field"><label for="${id}">${label}</label><select id="${id}" data-focus-key="${id}">${options.map(([value,name])=>`<option value="${value}"${value===selected?' selected':''}>${name}</option>`).join('')}</select></div>`;
 const canReset=opportunityStatusFilter!=='active'||opportunityStageFilter!=='all'||opportunityOriginFilter!=='all'||opportunityShowLow;
 return `<details class="mesa-filters" data-evidence="opportunity-filters"><summary data-focus-key="opportunity-filters"><span>${trUI("Filtros")}</span><span class="mesa-filter-selection">${applied.join(' · ')}</span>${icon('chevron')}</summary>
 <div class="mesa-filter-fields">${field('opportunity-status',trUI('Estado'),Object.entries(OPPORTUNITY_STATUSES),opportunityStatusFilter)}${field('opportunity-stage',trUI('Etapa'),stages,opportunityStageFilter)}${showOrigin?field('opportunity-origin',trUI('Origen'),Object.entries(OPPORTUNITY_ORIGINS),opportunityOriginFilter):''}${showPriority?`<label class="checkbox-option mesa-filter-priority"><input id="opportunity-low" data-focus-key="opportunity-low" type="checkbox"${opportunityShowLow?' checked':''}>${trUI("Incluir prioridad baja")}</label>`:''}${canReset?`<button type="button" class="text-button mesa-filter-reset" data-action="opportunities-reset-filters" data-focus-key="opportunity-reset-filters">${trUI("Restablecer filtros")}</button>`:''}</div></details>`;
}
function applyOpportunityFilters(){
 replaceCaseRoute();
 reviewIndex=0;opportunityPageOffset=0;renderView();
}
function renderOpportunityQueue(list,review,page){
 const {found,shown}=list;
 const visible=shown.slice(page.offset,page.offset+page.limit);
 const empty=list.pending?trUI('Buscando en citas, alternativas y descartes…'):list.error?trUI('No se pudo completar la búsqueda.'):found.length?trUI('Solo hay oportunidades de prioridad baja.'):opportunityStageFilter==='explore'?trUI('Para explorar hace falta una recomendación vigente de explorar con evidencia suficiente.'):trUI('No hay oportunidades con esta selección.');
 const excluded=list.hiddenCount?'<p class="source-note">'+integer(list.hiddenCount)+` ${trUI("fuera de la selección ·")} <button class="text-button" data-action="opportunities-open-filters">${trUI("Revisar filtros")}</button></p>`:'';
 const adjust=`<button class="text-button" data-action="opportunities-open-filters">${trUI("Ajustar filtros")}</button>`;
 const figure=value=>`<span class="num">${integer(value)}</span>`;
 const count=`${figure(shown.length)} ${shown.length===1?trUI('oportunidad'):trUI('oportunidades')}`;
 const unreviewed=unreviewedCards(shown,problemOf);
 const pending=unreviewed?`<p class="source-note">${figure(unreviewed)} ${trUI("por reclasificar")} <a class="text-button" href="#signals" data-view="signals" data-focus-key="opportunity-unreviewed">${trUI("Ir a Señales")}</a></p>`:'';
 const mobileToggle=shown.length?`<button class="button small mesa-queue-toggle" data-action="opportunities-queue" data-focus-key="mesa-queue-toggle" aria-controls="mesa-queue-content" aria-expanded="${opportunityQueueOpen}"><span class="sr-only">${opportunityQueueOpen?`${trUI("Plegar")} `:`${trUI("Ver")} `}</span><span>${count}</span>${icon('chevron')}</button>`:`<p class="mesa-queue-empty" role="status">${count}</p>`;
 const route=review?`<a class="text-button" href="#opportunities" data-view="opportunities" data-section="list" data-focus-key="review:exit" aria-keyshortcuts="Escape">${trUI("Salir de revisión")}</a>`
  :!shown.length?'':`<a class="text-button" href="#opportunities/review" data-view="opportunities" data-section="review" data-focus-key="review:enter">${trUI("Usar modo revisión")}</a>`;
 return `<aside class="mesa-queue" aria-label="${trUI("Lista de oportunidades")}" data-queue-open="${opportunityQueueOpen||!shown.length}" data-queue-limit="${page.limit}" data-queue-total="${page.total}">
 <h2 class="mesa-queue-title"><span class="sr-only">${trUI("En la lista:")} </span><span role="status">${count}</span></h2>
 <form id="mesa-search" class="mesa-search" role="search"><label class="sr-only" for="mesa-query">${trUI("Buscar oportunidades")}</label>${icon('search')}<input id="mesa-query" type="search" value="${esc(opportunityQuery)}" maxlength="200" enterkeyhint="search" autocomplete="off" placeholder="${trUI("Buscar oportunidades")}" data-focus-key="mesa-query" aria-controls="mesa-rows"></form>
 ${renderOpportunityFilters(list)}${mobileToggle}
 <div class="mesa-queue-content" id="mesa-queue-content"><ol class="mesa-rows" id="mesa-rows" aria-label="${trUI("Oportunidades")}">${visible.map(item=>renderOpportunityRow(item,list.hits.get(item.id))).join('')}</ol>${renderListPagination(page,{list:'opportunities',label:trUI('Páginas de oportunidades')})}${shown.length?'':`<p class="section-empty">${empty} ${list.pending?'':list.error?`<button class="text-button" data-action="opportunities-retry-search">${trUI("Reintentar")}</button>`:!found.length&&opportunityQuery.trim()?`<button class="text-button" data-action="opportunities-clear-search">${trUI("Limpiar búsqueda")}</button>`:adjust}</p>`}${excluded}${pending}${route}</div></aside>`;
}

function reviewActive(){return currentView==='opportunities'&&currentSection==='review';}
function opportunityActivePane(o,state){
 return opportunityReading.get(o.id)||(o.status==='dismissed'?'signal':MESA_JOB_PANE[state.doing]||(o.hypothesisCount||array(o.hypotheses).some(item=>!item.archived)?'idea':provisionalOpportunity(o)?'research':o.idea&&!o.ideaStale?'idea':o.research?'research':'signal'));
}
function renderMesaTabs(o,state,actions,{hasCitationNotice}) {
 const active=opportunityActivePane(o,state);
 const panes=actions?renderOpportunityPanes(o,state,actions,{hasCitationNotice}):null;
 const tabs=Object.entries(MESA_PANES);
 const tools=actions?`${renderAddressableNotice(o)}${actions.header}${actions.notices}${o.dismissalReason?`<p class="panel-note dismissal"><strong>${trUI("Motivo del descarte")}</strong> · ${esc(o.dismissalReason)}</p>`:''}${hasCitationNotice&&!(active==='idea'&&actions.guidance)?`<p class="mesa-provisional source-note">${trUI("Falta una cita decisiva")}</p>`:''}${renderNewSignalsNote(o)}`:'';
 return `<div class="mesa-tabs" role="tablist" aria-label="${trUI("Detalle de la oportunidad")}">${tabs.map(([key,label])=>`<button type="button" id="mesa-tab-${key}" role="tab" data-opportunity-tab="${key}" data-focus-key="mesa-tab:${key}" aria-controls="mesa-pane-${key}" aria-selected="${active===key}" tabindex="${active===key?0:-1}">${label}<span class="mesa-tab-ink" aria-hidden="true"></span></button>`).join('')}</div>
 ${tools?`<div class="mesa-case-tools">${tools}</div>`:''}
 ${tabs.map(([key])=>`<section class="mesa-pane reading-column" id="mesa-pane-${key}" role="tabpanel" aria-labelledby="mesa-tab-${key}" data-focus-key="mesa-pane:${key}" tabindex="0"${active===key?'':' hidden'}>${panes?.[key]??(active===key?opportunityDetailStatus(o.id):'')}</section>`).join('')}`;
}
function renderMesaCase(card,shown,review){
 const o=detailFor(card),state=opportunityState(o),id=esc(o.id),index=shown.indexOf(card);
 if(o.summaryOnly)loadOpportunityDetail(o.id);
 const actions=o.summaryOnly?null:renderOpportunityActions(o,state,{review});
 const hasCitationNotice=state.open&&provisionalOpportunity(o)&&!o.research?.citationDiagnostics?.reason;
 const niche=opportunityNiche(card)||opportunityNiche(o);
 const keys=review?`<p class="keys" aria-label="${trUI("Atajos de teclado")}"><span><kbd>J</kbd> ${trUI("siguiente")}</span> <span><kbd>K</kbd> ${trUI("anterior")}</span> <span><kbd>I</kbd> ${trUI("investigar")}</span> ${isRealSignal(o)&&state.open?`<span><kbd>C</kbd> ${trUI("comprobar")}</span>`:''} <span><kbd>D</kbd> ${trUI("descartar")}</span> <span><kbd>Esc</kbd> ${trUI("salir")}</span></p>`:'';
 const stepButton=(step,label,shortcut,enabled)=>`<button class="button small" data-action="review-${step}" data-focus-key="review:${step}" aria-label="${label}" title="${label}"${review?` aria-keyshortcuts="${shortcut}"`:''} ${enabled?'':'disabled'}>${step==='prev'?icon('arrow-left'):icon('arrow-right')}<span>${label}</span></button>`;
 const pagination=`<nav class="mesa-pagination" aria-label="${trUI("Recorrer oportunidades")}">${stepButton('prev',trUI('Anterior'),'K',index>0)}<span id="review-position"><span class="sr-only">${trUI("Oportunidad")} </span><span class="num">${integer(index+1)}</span> ${trUI("de")} <span class="num">${integer(shown.length)}</span></span>${stepButton('next',trUI('Siguiente'),'J',index<shown.length-1)}</nav>`;
 return `<article class="mesa-case" data-opportunity-card="${id}" data-focus-key="review:card" tabindex="-1" aria-labelledby="review-title review-position" data-case-version="${esc(o.caseVersion)}">
 <header class="mesa-case-heading">
 <h2 id="review-title">${esc(card.title||trUI('Oportunidad sin título'))}</h2>
 <div class="mesa-case-toolbar">${pagination}<div class="mesa-case-lifecycle">${renderOpportunityLifecycle(o,state,review)}</div></div>
 <div class="mesa-case-meta">${state.doing?'':renderVerdict(card,state,{showSaturation:false})}${isRealSignal(card)&&!snapshot.world.opportunities.some(item=>!isRealSignal(item))?`<span class="sr-only">${renderOriginChip(card,{showCount:false})}</span>`:renderOriginChip(card,{showCount:false})}${niche?`<span>${esc(niche)}</span>`:''}</div>
 </header>
 ${renderMesaTabs(o,state,actions,{hasCitationNotice})}
 <div class="mesa-case-facts">${unaddressable(o)&&o.solver==='third_party'?`<span>${trUI("Clasificación inicial del grupo")}</span>`:''}${renderOpportunityNature(o)}${renderDemand(problemOf(o))}${renderMergeLine(problemOf(o))}</div>
 ${keys}</article>`;
}
function renderOpportunities(){
 let list=opportunityList();
 const linked=parseNavigation(location.hash).caseId;
 if(linked&&!list.all.some(card=>card.id===linked)){
  return `<div class="empty-state"><h2>${trUI("Expediente no disponible")}</h2><a class="button" href="#opportunities" data-view="opportunities">${trUI("Volver a la lista")}</a></div>`;
 }
 // The search result is still unknown. Hide the previous case, preserving
 // the link and filters until the requested card's inclusion can be checked.
 if(list.pending)return `<div class="review mesa-workspace">${renderOpportunityQueue(list,reviewActive(),listPage(0,0,opportunityPageLimit))}</div>`;
 if(linked&&pendingOpportunityFocus===linked&&!list.shown.some(card=>card.id===linked)){
  const target=list.all.find(card=>card.id===linked);
  opportunityQuery='';opportunityStageFilter='all';opportunityOriginFilter='all';
  opportunityStatusFilter=target.status==='dismissed'?'resolved':'active';
  if(opportunityPriority(target)==='low')opportunityShowLow=true;
  list=opportunityList();
 }
 const {all,shown}=list,review=reviewActive();
 if(!all.length)return `<div class="empty-state"><h2>${trUI("Aún no hay oportunidades")}</h2><p>${trUI("Los problemas con citas de tres orígenes pasan de Señales a Oportunidades si su prioridad es alta o media.")}</p><a class="button primary" href="#signals" data-view="signals">${trUI("Ir a Señales")} ${icon('arrow-right')}</a></div>`;
 let index=shown.findIndex(o=>o.id===(pendingOpportunityFocus||reviewId));
 if(index<0)index=Math.min(Math.max(reviewIndex,0),shown.length-1);
 const selected=shown[index];
 if(linked&&!pendingOpportunityFocus&&selected?.id!==linked)replaceCaseRoute();
 if(selected?.id!==reviewId)reviewConfirm=null;
 reviewId=selected?.id||null;
 reviewIndex=Math.max(0,index);
 if(pendingOpportunityFocus&&selected?.id===pendingOpportunityFocus)opportunityPageOffset=reviewIndex;
 const page=listPage(shown.length,opportunityPageOffset,opportunityPageLimit);
 opportunityPageOffset=page.offset;
 return `<div class="review mesa-workspace">${renderOpportunityQueue(list,review,page)}${selected?renderMesaCase(selected,shown,review):''}</div>`;
}
function renderReview(){return renderOpportunities();}
function reviewCurrent(){return reviewActive()&&reviewId&&!opportunityList().pending?readOpportunity(reviewId):null;}
function setOpportunityPage(offset){
 const shown=opportunityList().shown,page=listPage(shown.length,offset,opportunityPageLimit);
 const first=shown[page.offset];
 if(!first||page.offset===opportunityPageOffset)return;
 opportunityPageOffset=page.offset;opportunityQueueOpen=true;
 renderView();
 if(focusKeyed(`opportunity-row:${first.id}`))document.activeElement?.scrollIntoView?.({block:'nearest'});
}
/** Same-case refreshes can replace markup mid-motion. Move the effect to the new node without resetting its clock. */
function retainOpportunityMotion(content){
 if(!opportunityAnimations.size)return;
 const card=currentView==='opportunities'?$('.mesa-case',content):null;
 for(const {id,selector,animation} of opportunityAnimations.values()){
  const target=card?.dataset.opportunityCard===id?(selector?$(selector,card):card):null;
  if(!target||motionPreference?.matches)animation.cancel();
  else if(animation.effect.target!==target)animation.effect.target=target;
 }
}
function animateOpportunity(slot,card,selector,frames,duration){
 const target=selector?$(selector,card):card;
 if(motionPreference?.matches||!target?.animate)return;
 opportunityAnimations.get(slot)?.animation.cancel();
 const animation=target.animate(frames,{id:`mesa-${slot}`,duration,easing:opportunityEasing});
 opportunityAnimations.set(slot,{id:card.dataset.opportunityCard,selector,animation});
 const release=()=>{if(opportunityAnimations.get(slot)?.animation===animation)opportunityAnimations.delete(slot);};
 animation.finished.then(release,release);
}
function replaceCaseRoute(id,pane){
 if(reviewActive()||currentView!=='opportunities')return;
 const href=id?caseHref(id,pane):'#opportunities';
 if(location.hash!==href)window.history?.replaceState(null,'',href);
}
function selectOpportunity(id,withMotion=false,fromLink=false){
 const index=opportunityList().shown.findIndex(o=>o.id===id);
 if(index<0)return;
 const direction=reviewId&&reviewId!==id?Math.sign(index-reviewIndex):0;
 opportunityPageOffset=index;reviewId=id;reviewConfirm=null;opportunityQueueOpen=false;
 renderView();
 if(!fromLink)replaceCaseRoute(id,opportunityReading.get(id)||$('.mesa-tabs [aria-selected="true"]')?.dataset?.opportunityTab);
 const card=$('.mesa-case',$('#view-content'));
 revealCase(card,card?.querySelector?.('.mesa-case-heading'));
 focusKeyed('review:card');
 if(withMotion&&card&&direction)animateOpportunity('case',card,'',[
  {transform:`translate(calc(${direction} * var(--mesa-case-travel)), 6px) scale(.989)`,opacity:.76},
  {transform:`translateX(${-direction*2}px) scale(1.002)`,opacity:1,offset:.77},
  {transform:'none',opacity:1},
 ],280);
}
function reviewStep(delta,withMotion=false){
 const shown=opportunityList().shown,index=shown.findIndex(o=>o.id===reviewId),target=shown[index+delta];
 if(index>=0&&target)selectOpportunity(target.id,withMotion);
}
function setOpportunityPane(pane,withMotion=false){
 if(!reviewId||!Object.hasOwn(MESA_PANES,pane))return;
 if(researchQuote?.hypothesisId&&pane!=='idea'){reviewConfirm=null;researchQuote=null;}
 const previous=$('.mesa-tabs [aria-selected="true"]');
 const previousInk=previous&&$('.mesa-tab-ink',previous);
 const previousRect=withMotion&&!motionPreference?.matches?previousInk?.getBoundingClientRect?.():null;
 opportunityReading.set(reviewId,pane);
 replaceCaseRoute(reviewId,pane);
 renderView();
 focusKeyed(`mesa-tab:${pane}`);
 if(!previousRect?.width||previous.dataset.opportunityTab===pane)return;
 const card=$('.mesa-case',$('#view-content'));
 if(!card)return;
 const inkSelector=`#mesa-tab-${pane}[aria-selected="true"] .mesa-tab-ink`;
 const nextRect=$(inkSelector,card)?.getBoundingClientRect?.();
 if(!nextRect?.width)return;
 const distance=previousRect.left-nextRect.left,direction=Math.sign(-distance);
 animateOpportunity('ink',card,inkSelector,[
  {transform:`translate(${distance}px, ${previousRect.top-nextRect.top}px) scaleX(${previousRect.width/nextRect.width})`},
  {transform:'none'},
 ],240);
 animateOpportunity('pane',card,`#mesa-pane-${pane}:not([hidden])`,[
  {transform:`translate(${direction*12}px, 8px)`,opacity:.72},
  {transform:'none',opacity:1},
 ],240);
}
async function loadResearchQuote(id,returnKey=researchQuote?.id===id?researchQuote.returnKey:null,hypothesisId=researchQuote?.id===id?researchQuote.hypothesisId:null){
 const pending={id,returnKey,hypothesisId,caseVersion:readOpportunity(id)?.caseVersion};researchQuote=pending;renderView();
 try{
  const target=hypothesisId?'?hypothesisId='+encodeURIComponent(hypothesisId):'';
  const quote=await api(`/api/opportunities/${encodeURIComponent(id)}/research/quote${target}`);
  if(hypothesisId&&(quote.hypothesisId!==hypothesisId||!quote.quoteKey))throw new Error(trUI('No se pudo confirmar la tarea elegida.'));
  if(quote?.scope!=='first_request'||!Number.isFinite(quote.maxUsd)||quote.maxUsd<0||(quote.maxUsd===0&&!(snapshot.connection.localModel&&snapshot.connection.webProvider==='searxng')))throw new Error(trUI('No se pudo calcular la reserva.'));
  if(quote.caseVersion&&quote.caseVersion!==pending.caseVersion)throw new Error(trUI('La ficha cambió. Revisa la pregunta y vuelve a calcular la reserva.'));
  if(reviewConfirm===id&&researchQuote===pending)researchQuote={...pending,maxUsd:quote.maxUsd,quoteKey:quote.quoteKey};
 }catch(error){
  if(reviewConfirm===id&&researchQuote===pending)researchQuote={...pending,error:error.message};
 }
 if(reviewConfirm!==id)return;
 renderView();
 const card=$('.mesa-case',$('#view-content'));
 if(card&&Number.isFinite(researchQuote?.maxUsd))animateOpportunity('quote',card,'.mesa-confirm-cost',[
  {transform:'translateY(4px)',opacity:.65},
  {transform:'none',opacity:1},
 ],190);
}
/** The button and the I key open the same confirmation, with a bound for the first paid request. */
function reviewInvestigate(id=reviewCurrent()?.id,fromTrigger=false,hypothesisId=null){
 const o=readOpportunity(id);if(!o||o.summaryOnly)return;
 const state=opportunityState(o),claude=claudeStatus();
 const task=hypothesisId&&array(o.hypotheses).find(item=>item.id===hypothesisId);
 if(snapshot.connection.webReady===false){toast(researchNotice(snapshot.connection),true);return;}
 if(hypothesisId&&!task?.canResearch){toast(trUI(task?.reason)||trUI('Revisa las citas seleccionadas.'),true);return;}
 const why=!state.open?trUI('La oportunidad está descartada.'):claude.state!=='ok'?(claude.reason||claude.label):state.locked?trUI('Hay un encargo en curso.'):!task&&o.eligibility?.canInvestigate!==true?(trUI(o.eligibility?.researchBlockedReason)||trUI('Esta oportunidad no se puede investigar.')):'';
 if(why){toast(why,true);return;}
 if(reviewConfirm===o.id){reviewCancel();return;}
 const active=document.activeElement,card=$('.mesa-case',$('#view-content'));
 const trigger=card?.querySelector?.('[data-action="review-investigate"]');
 if(!task&&trigger?.closest?.('[hidden]'))opportunityReading.set(o.id,'research');
 opportunityAnimations.get('case')?.animation.cancel();
 const returnKey=task?active?.dataset?.focusKey:fromTrigger?`research:${o.id}`:card?.contains?.(active)?active.dataset?.focusKey:null;
 reviewConfirm=o.id;void loadResearchQuote(o.id,returnKey,hypothesisId);
 if(focusKeyed('research:confirm-note'))document.activeElement?.scrollIntoView?.({block:'nearest'});
}
function reviewCancel(){
 if(!reviewConfirm)return false;
 const id=reviewConfirm,from=researchQuote?.returnKey;
 reviewConfirm=null;researchQuote=null;renderView();
 const available=$$('[data-focus-key]',$('#view-content')).filter(el=>!el.disabled&&!el.closest?.('[hidden]'));
 const trigger=available.find(el=>from&&el.dataset.focusKey===from)||available.find(el=>el.dataset.focusKey===`research:${id}`);
 if(trigger)trigger.focus({preventScroll:true});
 else focusKeyed('review:card');
 return true;
}
const FUNDS={life:trUI('Vida diaria'),research:trUI('Investigación'),margin:trUI('Prototipos y margen')};
function setUsagePage(offset){
 usagePageOffset=offset;renderView();
 focusListStart('usage:list');
}
/** The log of calls to Claude: a dense table, figures in tabular columns. */
function renderUsageHistory(recent) {
 const tokenCount = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
 // Token counts always group their thousands, so 3.014 and 26.559 line up in the same column.
 const tokens = new Intl.NumberFormat(appLocale, {useGrouping: 'always'});
 const when = value => formatDate(value, {time: true}) || '—';
 const phases={capture:trUI('Captación'),auto_research:trUI('Investigación automática'),manual:trUI('Trabajo manual'),simulation:trUI('Simulación')};
 const phase=request=>Object.hasOwn(phases,request.operationPhase)?phases[request.operationPhase]:trUI('Sin fase');
 const cycle=request=>request.chargedCycleStart||request.cycleStart||'';
 const cycles=[...new Set(recent.map(cycle).filter(Boolean))].sort().reverse();
 if(usageFilters.cycle&&!cycles.includes(usageFilters.cycle))usageFilters.cycle='';
 const term=mesaText(usageFilters.query.trim());
 const filtered=recent.filter(request=>(!usageFilters.cycle||cycle(request)===usageFilters.cycle)
  &&(!usageFilters.phase||phase(request)===usageFilters.phase)
  &&(!term||mesaText([request.purpose,request.model,request.nicheName,request.nicheId,request.cardId,request.cardTitle,request.operationId,request.operationGroup].join(' ')).includes(term)));
 const grouped=usageFilters.mode==='group'&&recent.some(request=>request.operationGroup||request.operationId);
 const groups=new Map();
 for(const request of filtered){
  const key=grouped&&(request.operationGroup||request.operationId)||request;
  if(!groups.has(key))groups.set(key,[]);
  groups.get(key).push(request);
 }
 const page=listPage(groups.size,usagePageOffset);
 usagePageOffset=page.offset;
 const shown=[...groups].slice(page.offset,page.offset+page.limit);
 const row = request => {
  const usage = request.usage ?? {};
  const uncached = tokenCount(usage.input_tokens);
  const input = uncached === null ? null : uncached + (tokenCount(usage.cache_creation_input_tokens) ?? 0) + (tokenCount(usage.cache_read_input_tokens) ?? 0);
  const output = tokenCount(usage.output_tokens);
  const cost = request.actualUsd ?? request.reservedUsd ?? request.costUsd ?? request.estimatedUsd;
  // Settled costs share four decimals so the column reads down its comma; the header already says USD.
  let costLabel = Number.isFinite(cost) ? usdFine(cost) : '—';
  if (request.status === 'released') {
   costLabel = usage.observerRelease?.reconciliationStatus === 'unconfirmed' ? trUI('Liberada · cargo sin confirmar') : trUI('Liberada');
  } else if (request.status === 'reserved') {
   const reserved = request.reservedUsd ?? request.maxUsd;
   costLabel = Number.isFinite(reserved) ? `${trUI("Reservada ·")} ${fineAmount(reserved)}` : trUI('Reservada');
  }
  const category = Object.hasOwn(FUNDS, request.category) ? FUNDS[request.category] : request.category || '—';
  return `<tr><td class="when">${esc(when(request.createdAt))}</td><td class="what">${esc(request.purpose || request.description || request.title || trUI('Llamada al modelo'))}${request.operationPhase?`<small>${esc([phase(request),request.nicheName,request.cardTitle||request.cardId].filter(Boolean).join(' · '))}</small>`:''}${usage.observerReconciliation?.reason?`<small>${trUI("Conciliada ·")} ${esc(usage.observerReconciliation.reason)} · ${RESERVATION_DECIMALS.format(num(request.actualUsd))} USD</small>`:''}${request.chargedCycleStart&&request.chargedCycleStart!==request.cycleStart?`<small>${trUI("Cargo en ciclo del")} ${esc(formatDate(request.chargedCycleStart,{year:true}))}</small>`:''}</td><td class="fund">${esc(category)}</td>
   <td class="model">${esc(request.model || '—')}</td><td class="n" data-label="${trUI("Entrada")}">${input === null ? '—' : tokens.format(input)}</td><td class="n" data-label="${trUI("Salida")}">${output === null ? '—' : tokens.format(output)}</td><td class="n cost">${costLabel}${Number.isFinite(cost) && request.status !== 'released' && request.status !== 'reserved' ? ' <span class="usage-mobile-currency">USD</span>' : ''}</td></tr>`;
 };
 const table=calls=>`<div class="table-scroll"><table class="usage-table"><thead><tr><th scope="col">${trUI("Cuándo")}</th><th scope="col">${trUI("Actividad")}</th><th scope="col">${trUI("Partida")}</th><th scope="col">${trUI("Modelo")}</th>
   <th scope="col" class="n">${trUI("Tokens de entrada")}</th><th scope="col" class="n">${trUI("Tokens de salida")}</th><th scope="col" class="n">${trUI("USD estimados")}</th>
   </tr></thead><tbody>${calls.map(row).join('')}</tbody></table></div>`;
 const option=(value,label,selected)=>`<option value="${esc(value)}" ${selected===value?'selected':''}>${esc(label)}</option>`;
 const tools=recent.length?`<div class="secondary-tools">
  <label>${trUI("Buscar llamadas")}<input id="usage-search" type="search" data-focus-key="usage-search" value="${esc(usageFilters.query)}" placeholder="${trUI("Nicho, ficha o actividad")}" maxlength="160"></label>
  <label>${trUI("Ciclo de cargo")}<select id="usage-cycle" data-focus-key="usage-cycle"><option value="">${trUI("Todos")}</option>${cycles.map(key=>option(key,`${trUI("Desde")} `+formatDate(key,{year:true}),usageFilters.cycle)).join('')}</select></label>
  <label>${trUI("Fase")}<select id="usage-phase" data-focus-key="usage-phase"><option value="">${trUI("Todas")}</option>${[...Object.values(phases),trUI('Sin fase')].map(key=>option(key,key,usageFilters.phase)).join('')}</select></label>
  <label>${trUI("Vista")}<select id="usage-mode" data-focus-key="usage-mode">${option('group',trUI('Por ejecución'),usageFilters.mode)}${option('calls',trUI('Por llamada'),usageFilters.mode)}</select></label>
 </div><p class="field-help">${trUI("Últimas 50 llamadas. Las sumas solo incluyen las llamadas filtradas de este registro. La captación compartida queda sin asignar a fichas.")}</p>`:'';
 const rollup=calls=>{
  const totals={known:0,held:0,unknown:0};
  for(const request of calls){
   if(request.status==='settled')totals.known+=num(request.actualUsd);
   if(request.status==='reserved')totals.held+=num(request.reservedUsd??request.maxUsd);
   if(request.status==='released'&&request.usage?.observerRelease?.reconciliationStatus==='unconfirmed')totals.unknown+=num(request.maxUsd);
  }
  return [`${fineAmount(totals.known)} ${trUI("registrado")}`,totals.held&&`${fineAmount(totals.held)} ${trUI("reservado")}`,totals.unknown&&`${trUI("hasta")} ${fineAmount(totals.unknown)} ${trUI("liberado sin confirmar")}`].filter(Boolean).join(' · ');
 };
 const group=([key,calls])=>{
  const names=[...new Set(calls.map(phase))],title=names.join(` ${trUI("y")} `);
  const phases=names.length<2?'':`<dl class="runlog budget-facts">${names.map(name=>`<div><dt>${esc(name)}</dt><dd>${rollup(calls.filter(call=>phase(call)===name))}</dd></div>`).join('')}</dl>`;
  const id=typeof key==='string'?key:calls[0].id;
  return `<details class="usage-group" data-evidence="usage:${esc(id)}"><summary data-focus-key="usage:${esc(id)}"><strong>${esc(title)} · ${esc(when(calls[0].createdAt))}</strong><span>${integer(calls.length)} ${calls.length===1?trUI('llamada'):trUI('llamadas')} · ${rollup(calls)}</span>${icon('chevron')}</summary>${phases}${table(calls)}</details>`;
 };
 const content=grouped?shown.map(group).join(''):table(shown.flatMap(([,calls])=>calls));
 return `<section class="usage-history" aria-labelledby="usage-title"><div class="table-bar"><h2 id="usage-title" data-focus-key="usage:list" tabindex="-1"${page.total>page.limit?' aria-describedby="page-usage-range"':''}>${trUI("Registro de llamadas")}</h2></div>
  ${tools}${shown.length ? `${content}${renderListPagination(page,{list:'usage',label:grouped?trUI('Páginas de ejecuciones'):trUI('Páginas de llamadas')})}<p class="cost-note">${trUI("La entrada incluye tokens de caché.")}</p>` : `<p class="section-empty">${recent.length?trUI('Ninguna llamada coincide con estos filtros.'):trUI('Sin llamadas registradas.')}</p>`}</section>`;
}

const RECEIPT_CAUSES={connection_error:trUI('fallo de red o tiempo agotado'),http_error:trUI('error del proveedor'),unreadable_response:trUI('respuesta ilegible'),missing_usage:trUI('sin datos de consumo'),missing_web_search_usage:trUI('sin recuento de búsquedas'),invalid_usage:trUI('consumo sin valorar'),unpriced_usage:trUI('consumo sin valorar'),interrupted:trUI('cargo pendiente tras interrupción')};
function uncertainReservations(){
 const budget=snapshot?.budget;
 return [...array(budget?.uncertainReservations),...array(budget?.unconfirmedReleases)].filter(item=>item&&typeof item.id==='string'&&item.id);
}
function reservationHold(item){
 return item.released?`${trUI("Liberada sin confirmar · máximo original")} ${fineAmount(item.maxUsd)}`:`${fineAmount(item.maxUsd)} ${trUI("retenidos")}`;
}
function reservationCycle(item){
 const start=formatDate(item.cycleStart,{year:true}),end=formatDate(item.cycleEnd,{year:true});
 if(!start||!end)return '';
 return `${trUI("Ciclo de origen del")} ${start} ${trUI("al")} ${end}${snapshot.budget.cycleStart&&snapshot.budget.cycleStart!==item.cycleStart?trUI('. Un cargo confirmado se imputará al ciclo vigente.'):''}`;
}
function renderUncertainReservations(){
 const list=uncertainReservations();
 if(!list.length)return '';
 const detail=item=>[esc(Object.hasOwn(FUNDS,item.category)?FUNDS[item.category]:trUI('Sin partida')),reservationHold(item),esc(typeof item.cause==='string'&&Object.hasOwn(RECEIPT_CAUSES,item.cause)?RECEIPT_CAUSES[item.cause]:trUI('cargo sin confirmar')),esc(dateText(item.createdAt)),esc(reservationCycle(item))].filter(Boolean).join(' · ');
 return `<section class="uncertain" aria-labelledby="uncertain-title"><div class="table-bar"><h2 id="uncertain-title" tabindex="-1" data-focus-key="uncertain-title">${trUI("Reservas sin confirmar")}</h2></div><p class="panel-note">${trUI("Comprueba el cargo con tu proveedor.")}</p><ul class="uncertain-list">${list.map(item=>`<li><div><strong>${esc(item.purpose||trUI('Llamada al modelo'))}</strong><span>${detail(item)}</span></div><button class="button small" data-release-reservation="${esc(item.id)}" data-focus-key="release:${esc(item.id)}">${trUI("Conciliar")}</button></li>`).join('')}</ul></section>`;
}
function openReservationRelease(id){
 const item=uncertainReservations().find(entry=>entry.id===id);if(!item)return;
 reservationReleasing={id:item.id,released:item.released===true};
 $('#reservation-summary').innerHTML=[esc(item.purpose||trUI('Llamada al modelo')),reservationHold(item),esc(reservationCycle(item))].filter(Boolean).join(' · ');
 $('#reservation-release-option').disabled=$('#reservation-release-option').hidden=reservationReleasing.released;
 $('#reservation-decision').value='charge';updateReservationDecision();
 $('#reservation-request-id').hidden=!item.requestId;
 $('#reservation-request-id').textContent=item.requestId?`${trUI("Solicitud de Anthropic")} ${item.requestId}`:'';
 $('#reservation-cost').value='';
 $('#reservation-reason').value='';$('#reservation-error').hidden=true;$('#reservation-submit').disabled=false;
 openDialog('reservation-dialog');
}
/** One tank: its width is its limit as a share of the cycle's, and inside it spent, reserved and free are exact shares of that limit. */
function renderTank(name,{limit,spent,reserved,free},total){
 const share=(value,of)=>`${Math.min(100,Math.max(0,Math.round(value/of*10000)/100))}%`;
 return `<div class="tank" style="width:${share(limit,total)}" role="img" aria-label="${esc(name)}${trUI(": gastado")} ${usd(spent)} ${trUI("USD, reservado")} ${usd(reserved)} ${trUI("USD, libre")} ${usd(free)} ${trUI("USD de")} ${usd(limit)} USD"><span class="spent" style="width:${share(spent,limit)}"></span><span class="reserved" style="width:${share(reserved,limit)}"></span></div>`;
}
/** Retarget the painted portions of each tank while the figures and the table layout update immediately. */
function replaceBudgetContents(content,markup){
 const track=()=>$$('.deposit-table .tank',content).map(tank=>{
  const [spent,reserved]=[...tank.children].map(fill=>Number.parseFloat(fill.style.width));
  const label=tank.closest('tr')?.querySelector('th')?.firstChild?.textContent.trim();
  return {tank,label,capacity:tank.style.width,edges:[Math.min(spent,100),Math.min(spent+reserved,100)]};
 });
 const before=motionPreference?.matches||document.hidden?null:new Map(track().map(item=>[item.label,item]));
 content.innerHTML=markup;
 if(!before?.size)return;
 const clip=(start,end)=>`inset(0 ${100-end}% 0 ${start}%)`;
 for(const {tank,label,capacity,edges:[spent,total]} of track()){
  const old=before.get(label);
  if(!old||old.capacity!==capacity||!tank.animate)continue;
  const [wasSpent,wasTotal]=old.edges;
  if(spent===wasSpent&&total===wasTotal)continue;
  const from=[clip(0,wasSpent),clip(wasSpent,wasTotal)];
  const to=[clip(0,spent),clip(spent,total)];
  tank.classList.add('is-morphing');
  const moves=[...tank.children].map((fill,index)=>fill.animate(
   [{clipPath:from[index]},{clipPath:to[index]}],{duration:340,easing:'cubic-bezier(.16, 1, .3, 1)',fill:'both'}
  ));
  Promise.allSettled(moves.map(move=>move.finished)).then(()=>{
   tank.classList.remove('is-morphing');
   moves.forEach(move=>move.cancel());
  });
 }
}
/** Consumo: the budget of the cycle as tanks of hard capacity, one per fund, and the log of calls. */
let cohortSince='',cohortResult=null;
async function loadCohort(){
 if(!cohortSince)return;
 const request=cohortResult={since:cohortSince,pending:true};
 renderView();
 try{request.data=await api('/api/budget/cohort?since='+encodeURIComponent(request.since));}
 catch(error){request.error=error.message;}
 finally{
  request.pending=false;
  if(currentView==='budget'&&request===cohortResult){renderView();focusKeyed('cohort-result');}
 }
}
function renderCohort(){
 const match=cohortResult?.since===cohortSince?cohortResult:null;
 const report=match?.data;
 const when=report?dateText(report.asOf,{time:true,year:true}):'';
 const total=report?.allocationMicroUsd||{};
 const diagnostic=[
  [trUI('Coste directo'),total.direct],[trUI('Captación repartida'),total.shared],[trUI('Trabajo sin ficha'),total.noCard],
  [trUI('Sin datos para repartir'),total.unallocated],[trUI('Sin vínculo a operación'),total.unlinked],[trUI('Otros gastos, incluida simulación'),total.other]
 ].map(([label,micro])=>'<div><dt>'+label+'</dt><dd>'+fineAmount(num(micro)/1e6)+'</dd></div>').join('');
 const rows=array(report?.cards).map(card=>{
  const label=card.integralUsd==null?trUI('Coste incompleto'):fineAmount(card.integralUsd)+(card.withinTarget?` ${trUI("· Dentro del objetivo")}`:` ${trUI("· Supera 1 USD")}`);
  return '<li><a href="'+caseHref(card.id,'history')+'" data-view="opportunities" data-open-opportunity="'+esc(card.id)+'">'+esc(card.title||card.id)+'</a>'+
   '<p>'+label+` ${trUI("· Directo")} `+fineAmount(card.directUsd)+` ${trUI("· Compartido")} `+fineAmount(card.sharedUsd)+'</p></li>';
 }).join('');
 const result=!report?'<p>'+esc(match?.error||(match?.pending?trUI('Calculando…'):''))+'</p>':
  '<p><strong>'+integer(report.approvalsWithinTarget)+` ${trUI("de 5 fichas dentro del objetivo")}</strong> · `+integer(report.approvals)+` ${trUI("aprobadas ·")} `+integer(report.approvalsMissingCost)+` ${trUI("con coste incompleto")}</p>`+
  `<p>${trUI("Gasto de señales identificado ·")} `+fineAmount(report.signalWorkUsd)+` ${trUI("· Coste global por aprobación ·")} `+(report.costPerApprovalUsd==null?trUI('Sin calcular'):fineAmount(report.costPerApprovalUsd))+'</p>'+
  `<p class="source-note">${trUI("Corte del")} `+esc(when)+`${trUI(". Se cuentan las aprobaciones vigentes registradas desde la fecha elegida. El promedio incluye trabajo sin ficha. Sin aprobaciones o con cargos sin vincular queda sin calcular.")}</p>`+
  (rows?'<ul>'+rows+'</ul>':'')+'<dl class="runlog budget-facts">'+diagnostic+'</dl>'+
  `<p>${trUI("Registro completo ·")} `+fineAmount(report.ledgerUsd)+` ${trUI("· Reservado ·")} `+fineAmount(report.reservedUsd)+` ${trUI("· Liberado sin confirmar, hasta")} `+fineAmount(report.unconfirmedUsd)+'</p>';
 return `<details class="fold cohort" data-evidence="cohort"><summary data-focus-key="cohort">${trUI("Coste por ficha aprobada")} `+icon('chevron')+'</summary>'+
  `<p>${trUI("Objetivo de Assay · 5 fichas con tres orígenes, informe respaldado y aprobación para cinco entrevistas, por un máximo de 1 USD cada una.")}</p>`+
  '<div class="run-actions"><label>Desde (UTC) <input type="date" id="cohort-since" data-focus-key="cohort-since" value="'+esc(cohortSince)+'" max="'+new Date().toISOString().slice(0,10)+'"></label>'+
  '<button class="button small" data-action="cohort" data-focus-key="cohort-run" '+(!cohortSince||match?.pending?'disabled':'')+'>Calcular</button></div>'+
  '<div tabindex="-1" data-focus-key="cohort-result" role="status">'+result+'</div>'+
  `<p class="source-note">${trUI("La captación se distribuye por entradas analizadas en cada nicho y entre fichas beneficiarias distintas. Se conserva el gasto histórico sin traza fuera del coste individual.")}</p></details>`;
}
function renderResearchOutcomes(counts){
 if(!counts?.total)return '';
 const {total,legacy,withCitations,supported,comparablePairs,verdictChanges,contradictions,reviewedContradictions}=counts;
 const ratio=(n,d)=>d?integer(n)+` ${trUI("de")} `+integer(d):trUI('Sin casos');
 const rows=[
  [trUI('Informes con citas externas admitidas'),ratio(withCitations,total-legacy)],
  [trUI('Informes con una cita que respalda la conclusión'),ratio(supported,total-legacy)],
  [trUI('Cambios de conclusión al repetir la misma investigación'),ratio(verdictChanges,comparablePairs)],
  [trUI('Contradicciones resueltas manteniendo el criterio del informe'),ratio(reviewedContradictions,contradictions)],
 ];
 return `<details class="fold budget-runtime" data-evidence="research-outcomes">
  <summary data-focus-key="research-outcomes">${trUI("Evidencia de las investigaciones")} ${icon('chevron')}</summary>
  <p class="source-note">${trUI("Histórico de fichas reales, incluidas las descartadas. De")} ${integer(total)} ${trUI("informes guardados,")} ${integer(legacy)} ${trUI("son anteriores a la verificación de citas y quedan fuera del cálculo.")}</p>
  <dl class="runlog budget-facts">${rows.map(([name,value])=>`<div><dt>${name}</dt><dd>${value}</dd></div>`).join('')}</dl>
  <p class="source-note">${trUI("Solo se comparan dos informes consecutivos con respaldo sobre la misma tarea. Una prueba manual puede contradecir un informe sin cambiar su conclusión.")}</p>
 </details>`;
}
function renderBudget(){
 const {budget,world}=snapshot;
 const amounts=(source,fallbackLimit=0)=>{const limit=num(source?.limitUsd,fallbackLimit),spent=Math.max(0,num(source?.spentUsd)),reserved=Math.max(0,num(source?.reservedUsd));return {limit,spent,reserved,free:Math.max(0,source?.remainingUsd!=null?num(source.remainingUsd):limit-spent-reserved),exhausted:source?.exhausted===true};};
 const total=amounts(budget),funds=Object.entries(FUNDS).map(([id,name])=>({name,...amounts(budget.categories?.[id])})).filter(fund=>fund.limit>0);
 const pilot=budget.pilot,recent=array(budget.recent),cycleValid=isCycleValid();
 const row=(name,fund,scope='row')=>`<tr><th scope="${scope}">${name}${fund.exhausted?` <span class="run-state" data-status="failed">${trUI("agotada")}</span>`:''}</th><td class="tank-cell">${renderTank(name,fund,total.limit)}</td><td class="n" data-label="${trUI("Gastado")}">${usd(fund.spent)}</td><td class="n" data-label="${trUI("Reservado")}">${usd(fund.reserved)}</td><td class="n" data-label="${trUI("Libre")}">${usd(fund.free)}</td><td class="n" data-label="${trUI("Límite")}">${usd(fund.limit)}</td></tr>`;
 const settings=`<button class="button small" data-action="settings" data-settings-focus="budget" data-focus-key="budget-settings">${trUI("Ajustar presupuesto")}</button>`;
 const deposit=total.limit>0?`<ul class="legend" aria-label="${trUI("Leyenda del presupuesto")}"><li><span class="swatch tank-spent" aria-hidden="true"></span>${trUI("Gastado")}</li><li><span class="swatch tank-reserved" aria-hidden="true"></span>${trUI("Reservado")}</li><li><span class="swatch tank-free" aria-hidden="true"></span>${trUI("Libre")}</li></ul>
  <div class="table-scroll"><table class="deposit-table"><thead><tr><th scope="col">${trUI("Partida")}</th><th scope="col"><span class="sr-only">${trUI("Distribución")}</span></th><th scope="col" class="n"><span class="swatch tank-spent" aria-hidden="true"></span>${trUI("Gastado")}</th><th scope="col" class="n"><span class="swatch tank-reserved" aria-hidden="true"></span>${trUI("Reservado")}</th><th scope="col" class="n"><span class="swatch tank-free" aria-hidden="true"></span>${trUI("Libre")}</th><th scope="col" class="n">${trUI("Límite")}</th></tr></thead><tbody>${funds.map(fund=>row(fund.name,fund)).join('')}</tbody><tfoot>${row(trUI('Ciclo'),total)}</tfoot></table></div><p class="cost-note">${trUI("Importes estimados en USD.")}</p>`
  :`<p class="section-empty">${trUI("Sin presupuesto configurado")}</p>`;
 const elapsed=budget.cycleStart?(Date.now()-new Date(budget.cycleStart).getTime())/86400000:0;
 const totalDays=budget.cycleStart&&budget.cycleEnd?(new Date(budget.cycleEnd)-new Date(budget.cycleStart))/86400000:0;
 const projection=budget.projectionUsd??(cycleValid&&elapsed>=1&&total.spent>0?total.spent/elapsed*totalDays:null);
 const figure=value=>`<span class="num">${usd(value)}</span>`;
 // The mode asked for and what Claude can do now are two things: with Claude chosen but not available, both are said.
 const claude=claudeStatus(),stopReason=String(claude.reason||claude.label).replace(/\.$/,'');
 const lifeStopped=world.mode==='claude'&&claude.state==='off'?`<span class="run-state" data-status="stopped">${trUI("no disponible:")} ${esc(stopReason.charAt(0).toLowerCase()+stopReason.slice(1))}</span>`:'';
 const period=budget.cycleStart&&budget.cycleEnd?`<span>${esc(dateText(budget.cycleStart))} — ${esc(dateText(budget.cycleEnd))}</span>${budget.billingDay!=null?`<span>${trUI("Renueva el")} ${esc(budget.billingDay)} ${trUI("de cada mes")}</span>`:''}${cycleValid?'':`<span class="run-state" data-status="failed">${trUI("No vigente")}</span>`}`:`<span>${trUI("Sin configurar")}</span>`;
 const providerName=esc(snapshot.connection.providerLabel||'Claude');
 const providerCopy=key=>trUI(key).replace('Claude',()=>providerName);
 const facts=[
  // A pilot that is off has nothing to count.
  !pilot||typeof pilot!=='object'?null:pilot.enabled===false?[trUI('Piloto'),`<span>${trUI("Desactivado")}</span>`]:[trUI('Piloto'),`<span>${pilot.exhausted||pilot.timeExhausted?trUI('Terminado'):trUI('Activo')}</span>${Number.isFinite(pilot.limitUsd)?`<span>${figure(pilot.spentUsd)} ${trUI("de")} ${figure(pilot.limitUsd)} USD</span>`:''}${Number.isFinite(pilot.limitMs)?`<span><span class="num">${Math.floor(num(pilot.activeMs)/3600000)}</span> h <span class="num">${Math.floor(num(pilot.activeMs)%3600000/60000)}</span> ${trUI("min de")} <span class="num">${pilot.limitMs/3600000}</span> ${trUI("h activas")}</span>`:''}`],
  [trUI('Modo'),`<span>${world.mode==='claude'?providerCopy('Con Claude'):providerCopy('Local, sin Claude')}</span>${lifeStopped}<button class="text-button" data-action="${world.mode==='claude'||claudeReady()?'toggle-mode':'settings'}" data-focus-key="budget-mode" ${modeBusy?'disabled':''}>${world.mode==='claude'?trUI('Usar modo local'):claudeReady()?providerCopy('Activar Claude'):providerCopy('Configurar Claude')}</button>`],
 ].filter(Boolean);
 return `<div class="budget-workspace">
  <section class="deposits" aria-labelledby="deposits-title">
   <div class="table-bar"><h2 id="deposits-title" tabindex="-1" data-focus-key="deposits-title">${trUI("Presupuesto del ciclo")}</h2>${settings}</div>
   <dl class="runlog budget-period"><div><dt>${trUI("Vigencia")}</dt><dd>${period}</dd></div></dl>
   ${total.limit>0?`<p class="budget-balance"><strong>${figure(total.free)} USD</strong><span>${trUI("libres de")} ${figure(total.limit)} USD</span></p>`:''}
   ${projection!=null?`<p class="budget-projection">${trUI("Previsión al cierre")} <strong>${figure(projection)} USD</strong></p>`:''}
   ${deposit}
  </section>
  ${renderUncertainReservations()}
  ${renderCohort()}
  ${renderResearchOutcomes(budget.researchOutcomes)}
  <details class="fold budget-runtime" data-evidence="budget-runtime">
   <summary data-focus-key="budget-runtime">${trUI("Modo y piloto de Simulación")} ${icon('chevron')}</summary>
   <dl class="runlog budget-facts">${facts.map(([name,content])=>`<div><dt>${name}</dt><dd>${content}</dd></div>`).join('')}</dl>
  </details>
  ${renderUsageHistory(recent)}
 </div>`;
}

function renderResident() {
 const summary=snapshot.world.agents.find(a=>a.id===selectedResident);
 const heading=agent=>`<div class="drawer-person">${avatar(agent)}<div><h2 id="resident-drawer-title">${esc(agent.name)}</h2><p>${esc(agent.age?`${agent.age} ${trUI("años ·")} `:'')}${esc(agent.occupation||trUI('Habitante de Puerto Claro'))}</p></div></div>`;
 if(snapshot.view&&residentDetail?.agent?.id!==selectedResident){
  if(!summary)return;
  $('#resident-detail').innerHTML=`${heading(summary)}<p role="status">${residentError?`${esc(residentError)} <button class="text-button" data-action="resident-reload">${trUI("Reintentar")}</button>`:trUI('Cargando perfil…')}</p>`;
  return;
 }
 const agent = snapshot.view?{...residentDetail?.agent,...summary}:summary;
 if (!agent) return;
 const relationships = Object.entries(agent.relationships||{}).sort((a,b)=>num(b[1])-num(a[1])).slice(0,6);
 const need = (label,value) => {const score=Math.min(100,Math.max(0,num(value,0)));return `<div><div class="need-label"><span>${label}</span><span class="num">${Math.round(score)} %</span></div><div class="need-bar" role="img" aria-label="${label}: ${Math.round(score)} %"><span style="width:${score}%"></span></div></div>`;};
 const tags = values => array(values).length?`<div class="tag-list">${array(values).map(value=>`<span class="tag">${esc(value)}</span>`).join('')}</div>`:'';
 $('#resident-detail').innerHTML = `${heading(agent)}${agent.bio||agent.origin?`<p class="drawer-bio overflow-text">${esc(agent.bio||agent.origin)}</p>`:''}<p class="drawer-location">${icon('pin')}<span>${esc(placeLabel(agent.location))} · ${esc(agent.activity||trUI('Disponible'))}</span></p>${tags(agent.personality)}<button class="button primary drawer-action" data-action="resident-intervention">${trUI("Intervenir con")} ${esc(String(agent.name||'').split(' ')[0]||trUI('este habitante'))}</button><section class="drawer-section"><h3>${trUI("Estado")}</h3><div class="needs">${need(trUI('Energía'),agent.energy)}${need(trUI('Hambre'),agent.hunger)}${need('Social',agent.social)}</div><p class="field-help">Saldo: <span class="num">${usd(num(agent.moneyCents)/100)}</span> €</p></section><section class="drawer-section"><h3>${trUI("Objetivos")}</h3>${array(agent.goals).length?`<ul class="drawer-list">${agent.goals.map(g=>`<li>${esc(typeof g==='object'?g.text||g.title||g.description:g)}</li>`).join('')}</ul>`:`<p class="drawer-empty">${trUI("Sin objetivos")}</p>`}${tags(agent.interests)}</section><section class="drawer-section"><h3>${trUI("Recuerdos")}</h3>${array(agent.memories).length?array(agent.memories).slice(-6).reverse().map(m=>`<article class="memory"><p class="overflow-text">${esc(m.text)}</p><small>${esc(m.simTime?dateText(m.simTime):trUI('Sin fecha'))}</small></article>`).join(''):`<p class="drawer-empty">${trUI("Sin recuerdos")}</p>`}</section><section class="drawer-section"><h3>${trUI("Relaciones")}</h3>${relationships.length?relationships.map(([id,value])=>{const person=snapshot.world.agents.find(a=>a.id===id);return `<button class="relationship-row" data-resident="${esc(id)}">${avatar(person||{id,name:agentName(id)})}<span>${esc(agentName(id))}</span><span>${esc(relationshipLabel(value))}</span></button>`;}).join(''):`<p class="drawer-empty">${trUI("Sin relaciones")}</p>`}</section>${renderResidentTools(agent)}${renderLearning(agent)}`;
}
function relationshipLabel(value){const n=num(typeof value==='object'?value.value||value.score:value);return n>65?trUI('Gran cercanía'):n>30?trUI('Buena relación'):n<0?trUI('Cierta tensión'):trUI('Se van conociendo');}

async function loadResident(id) {
 if(!snapshot?.view||residentRequest?.id===id)return;
 const revision=snapshot.world.agents.find(agent=>agent.id===id)?.detailRevision;
 const request={id};residentRequest=request;residentError='';
 try {const detail=await api(`/api/residents/${encodeURIComponent(id)}?context=1`);if(residentRequest===request)residentDetail={...detail,revision};}
 catch(error){if(residentRequest===request)residentError=error.message;}
 finally {if(residentRequest===request){residentRequest=null;if(selectedResident===id)renderResident();}}
}
function openResident(id, trigger) {
 if (!snapshot.world.agents.some(a=>a.id===id)) return;
 if (!selectedResident) {residentTrigger = trigger || document.activeElement;residentTriggerKey = residentTrigger?.dataset?.focusKey || null;}
 const changedPerson=selectedResident!==id;
 selectedResident = id;
 residentError='';
 if(snapshot.view)void loadResident(id);
 renderResident();
 const drawer=$('#resident-drawer');
 drawer.hidden=false;
 if(changedPerson)drawer.scrollTop=0;
 $('#drawer-backdrop').hidden=false;
 document.body.style.overflow='hidden';
 $('#resident-drawer [data-action="close-resident"]').focus({preventScroll:true});
}
function closeResident() {
 const wasOpen=Boolean(selectedResident),trigger=residentTrigger,key=residentTriggerKey;
 selectedResident=null;residentTrigger=null;residentTriggerKey=null;
 residentDetail=null;residentRequest=null;residentError='';
 $('#resident-drawer').hidden=true;
 $('#drawer-backdrop').hidden=true;
 document.body.style.overflow='';
 if(!wasOpen)return;
 // The view may have been repainted while the profile was open: the control that opened it is found by key, not by node.
 if (trigger?.isConnected) trigger.focus();
 else if (key) focusKeyed(key);
}
function openDialog(id) {
 const dialog=$(`#${id}`);if(dialog.open)return;
 // The view may be repainted while the dialog is open, so the control that opened it is remembered by key, not by node.
 if(!dialogTriggers.has(id))dialog.addEventListener('close',()=>restoreDialogFocus(id));
 dialogTriggers.set(id,document.activeElement?.dataset?.focusKey||null);
 dialog.showModal();
 const scrollArea=$('.dialog-body',dialog);
 if(scrollArea)scrollArea.scrollTop=0;
}
function restoreDialogFocus(id) {
 const key=dialogTriggers.get(id);dialogTriggers.set(id,null);
 if(!key)return;
 const active=document.activeElement;
 if(active&&active!==document.body&&active.isConnected!==false&&!$(`#${id}`).contains(active))return;
 // The trigger may be gone, or folded away inside a menu that a click in the dialog closed: then it cannot take
 // the focus, and its heir, which is always in sight, does.
 if((!focusKeyed(key)||focusLost())&&Object.hasOwn(FOCUS_HEIRS,key))focusKeyed(FOCUS_HEIRS[key]);
}
function closeDialog(id) {$(`#${id}`).close();if(id==='prototype-dialog')$('#prototype-frame').removeAttribute('src');if(id==='opportunity-review-dialog')opportunityReview=null;restoreDialogFocus(id);}

const MODEL_FIELDS=[['life-model','lifeModel','claude-haiku-5-5'],['research-model','researchModel','claude-sonnet-5-5']];
function renderModelCatalog({reset=false}={}){
 const {models,pending,error}=modelCatalog;
 const {connection}=snapshot;
 const supported=array(models).filter(model=>model.supported===true);
 const unsupported=array(models).filter(model=>model.supported!==true);
 const option=model=>`<option value="${esc(model.id)}">${esc(model.name)}</option>`;
 const available=supported.map(option).join('');
 const unavailable=unsupported.length?`<optgroup label="${trUI("No compatibles con Assay")}" disabled>${unsupported.map(option).join('')}</optgroup>`:'';
 for(const [id,key,fallback] of MODEL_FIELDS){
  const field=$('#'+id);
  const selected=(!reset&&field.value)||connection[key]||(key==='lifeModel'&&connection.model)||fallback;
  const matches=supported.some(model=>model.id===selected);
  const hint=unsupported.some(model=>model.id===selected)?` ${trUI("· No compatible")}`:models?` ${trUI("· Fuera del catálogo")}`:'';
  field.innerHTML=(matches?'':`<option value="${esc(selected)}" selected disabled>${esc(selected+hint)}</option>`)+available+unavailable;
  field.value=selected;
  field.disabled=!supported.length;
 }
 const hasKey=Boolean($('#api-key').value.trim()||connection.configured);
 const load=$('#load-models');
 load.disabled=Boolean(pending)||!hasKey;
 load.setAttribute('aria-busy',String(Boolean(pending)));
 load.textContent=pending?trUI('Cargando…'):models?trUI('Actualizar modelos'):error?trUI('Reintentar'):trUI('Cargar modelos');
 $('#models-status').textContent=error||(pending||supported.length?'':models?trUI('Sin modelos compatibles.'):hasKey?'':trUI('Introduce la clave.'));
}

async function loadModelCatalog(){
 if(snapshot?.connection?.demo || snapshot?.connection?.provider && snapshot.connection.provider!=='anthropic')return;
 if(modelCatalog.pending)return modelCatalog.pending;
 const key=$('#api-key').value.trim();
 if(!key&&!snapshot.connection.configured)return null;
 // Each new key or closed dialog discards the in-flight response.
 const request={};
 request.pending=api('/api/settings/models',{method:'POST',body:key?{apiKey:key}:{}}).then(result=>{
  if(modelCatalog!==request)return null;
  if(!Array.isArray(result?.models)){
   request.error=trUI('No se pudo leer el catálogo de Anthropic.');
   return null;
  }
  request.models=result.models;
  return request.models;
 },error=>{
  if(modelCatalog===request)request.error=error.message;
  return null;
 }).finally(()=>{
  if(modelCatalog===request){
   delete request.pending;
   renderModelCatalog();
  }
 });
 modelCatalog=request;
 renderModelCatalog();
 return request.pending;
}

function loadSavedModelCatalog(){
 if($('#settings-dialog').open&&snapshot?.connection.configured&&!$('#api-key').value&&Object.keys(modelCatalog).length===0)void loadModelCatalog();
}

const SETTINGS_PANES=['claude','budget','reddit'];
function selectSettingsPane(name,{focus=false,animate=false}={}){
 const tabs=$('#settings-tabs');
 const previous=tabs.dataset.active??'claude';
 tabs.dataset.active=name;
 for(const key of SETTINGS_PANES){
  const active=key===name,tab=$('#settings-tab-'+key),pane=$('#settings-'+key);
  tab.setAttribute('aria-selected',String(active));tab.tabIndex=active?0:-1;
  pane.hidden=!active;
 }
 if(previous!==name){
  const body=$('#settings-form .dialog-body');
  body.scrollTop=0;
  if(animate&&!motionPreference?.matches){
   const pane=$('#settings-'+name);
   const shift=SETTINGS_PANES.indexOf(name)>SETTINGS_PANES.indexOf(previous)?10:-10;
   pane.getAnimations?.().forEach(animation=>animation.cancel());
   pane.animate?.([{opacity:.7,transform:`translateX(${shift}px)`},{opacity:1,transform:'none'}],{duration:225,easing:opportunityEasing});
  }
 }
 if(focus)$('#settings-tab-'+name).focus({preventScroll:true});
 if(name==='claude')loadSavedModelCatalog();
}
$('#settings-tabs').addEventListener('click',event=>{
 const name=event.target.closest?.('[data-settings-pane]')?.dataset.settingsPane;
 if(SETTINGS_PANES.includes(name))selectSettingsPane(name,{focus:true,animate:true});
});
$('#settings-tabs').addEventListener('keydown',event=>{
 const index=SETTINGS_PANES.indexOf(event.target.dataset.settingsPane);
 const length=SETTINGS_PANES.length;
 if(index<0)return;
 const target={ArrowLeft:(index-1+length)%length,ArrowRight:(index+1)%length,Home:0,End:length-1}[event.key];
 if(target===undefined)return;
 event.preventDefault();selectSettingsPane(SETTINGS_PANES[target],{focus:true});
});
/** `focus` names the section a link asked for: 'reddit' lands on its first field instead of on the key of Claude. */
function openSettings(focus=null) {
 if (!snapshot) return;
 const section=focus==='budget'||focus==='reddit'?focus:'claude';
 selectSettingsPane(section);
 const {budget,connection}=snapshot,reddit=connection.redditConfigured===true;
 editingSettingsRevision=connection.settingsRevision;
 const alternative=connection.provider&&connection.provider!=='anthropic';
 $('#anthropic-controls').hidden=Boolean(alternative||connection.demo);
 const webInfo=connection.webReady
  ? [trUI('Investigación con citas'),connection.webProvider==='searxng'?'SearXNG + '+connection.providerLabel:'Anthropic',connection.webModel].filter(Boolean).join(' · ')
  : connection.webProvider==='off'?trUI('La investigación web está desactivada.'):trUI('Falta configurar la clave para la investigación web.');
 $('#provider-info').textContent=connection.demo?trUI('Esta demo no usa credenciales.'):
  (alternative?connection.providerLabel+' · '+connection.lifeModel+trUI(". Configurado en .env."):
  trUI('Claude usa la clave de Anthropic. Para usar OpenAI, Gemini u Ollama, elige ASSAY_PROVIDER en .env. En Presupuesto, asigna un límite antes de empezar.'))+' '+webInfo;
 // Without credentials Reddit is searched inside the owner's Chrome when OpenCLI is installed. The section says
 // which way it goes, and folds the fields of the application while the other way is the one in use.
 const chrome=!reddit&&connection.redditVia==='opencli',missing=!reddit&&!chrome&&connection.redditVia===null;
 // The credentials of Reddit are write-only, like the key: the server only says whether they are saved.
 $('#reddit-client-id').value='';$('#reddit-client-secret').value='';
 $('#reddit-client-id').placeholder=$('#reddit-client-secret').placeholder=reddit?trUI('Guardado'):'';
 $('#reddit-state').textContent=reddit?trUI('Configurado'):chrome?trUI('Por Chrome'):trUI('Sin configurar');
 const check=connection.redditCheck??signalsData?.sourceChecks?.reddit;
 const success=check?.lastSuccessAt||(check?.received>0?check.checkedAt:0);
 $('#reddit-check').textContent=check?.checkedAt?
  `${trUI("Último intento el")} ${formatDate(check.checkedAt,{time:true})} · ${integer(check.received)} ${trUI("entradas")}${check.notes?` ${trUI("con incidencias")}`:''}. ${success?`${trUI("Última lectura con entradas el")} ${formatDate(success,{time:true})}.`:trUI('Sin lecturas con entradas en el historial disponible.')}`:
  trUI('Sin lecturas verificadas en el historial disponible. Configurar el acceso no garantiza resultados.');
 $('#coverage-model').textContent=connection.coverageModel?`${trUI("La criba de alternativas usa")} ${connection.coverageModel} ${trUI("y se carga a Investigación.")}`:trUI('La criba de alternativas usa un modelo independiente.');
 $('#reddit-via').textContent=chrome?REDDIT_CHROME_HELP:trUI('Instala OpenCLI y su extensión de Chrome o configura una aplicación de Reddit.');
 $('#reddit-via').hidden=!chrome&&!missing;
 $('#reddit-app').open=!chrome||focus==='reddit';
 $('#reddit-help').textContent=`${trUI("Aplicación de tipo «script» en reddit.com/prefs/apps.")}${reddit?` ${trUI("En blanco, se conservan.")}`:''}`;
 $('#reddit-clear').checked=false;$('#reddit-clear-option').hidden=!reddit;
 $('#api-key').value='';
 $('#api-key').placeholder=connection.configured?'••••••••':'';
 $('#key-help').textContent=connection.configured?trUI('En blanco, se conserva.'):trUI('Se guarda en este equipo.');
 modelCatalog={};
 renderModelCatalog({reset:true});
 $('#billing-start').value=String(budget.cycleStart||'').slice(0,10);
 $('#billing-end').value=String(budget.cycleEnd||'').slice(0,10);
 $('#billing-mode').value=budget.billingDay!=null||!budget.configured?'monthly':'fixed';
 $('#billing-day').value=budget.billingDay||Number(String(budget.cycleStart||'').slice(8,10))||1;
 updateBillingFields();
 for(const [id,fallback] of [['life',0],['research',0],['margin',0]])$(`#${id}-budget`).value=num(budget.categories?.[id]?.limitUsd,fallback);
 $('#change-budget-limit').checked=!budget.configured&&budget.limitUsd===0;
 $('#pilot-enabled').checked=budget.pilot?.enabled!==false;
 $('#settings-error').hidden=true;
 updateBudgetTotal();openDialog('settings-dialog');
 if(section==='claude')loadSavedModelCatalog();
 if(focus==='reddit')$('#reddit-client-id').focus();
 if(focus==='budget')$('#billing-mode').focus();
}
$('#load-models').addEventListener('click',()=>void loadModelCatalog());
$('#api-key').addEventListener('input',()=>{
 modelCatalog={};
 renderModelCatalog();
});
$('#settings-dialog').addEventListener('close',()=>{
 $('#api-key').value='';$('#reddit-client-id').value='';$('#reddit-client-secret').value='';
 modelCatalog={};
});
$('#settings-form').addEventListener('invalid',event=>{
 const first=$('input:invalid, select:invalid, textarea:invalid',event.currentTarget);
 const section=first?.closest('.settings-section');
 if(section&&event.target===first)selectSettingsPane(section.dataset.settingsPane);
},true);
function updateBillingFields(){
 const monthly=$('#billing-mode').value==='monthly';
 $('#billing-monthly').hidden=!monthly;$('#billing-fixed').hidden=monthly;
 $('#billing-day').disabled=!monthly;
 $('#billing-start').disabled=monthly;$('#billing-end').disabled=monthly;
 const day=Number($('#billing-day').value);
 $('#billing-help').textContent=Number.isInteger(day)&&day>=1&&day<=31?`${trUI("A las 00:00 UTC.")}${day>28?` ${trUI("En meses más cortos, el último día.")}`:''}`:trUI('Elige un día entre el 1 y el 31.');
}
$('#billing-mode').addEventListener('change',updateBillingFields);
$('#billing-day').addEventListener('input',updateBillingFields);
function sumAllocations(values){return values.reduce((sum,n)=>sum+Math.round(n*1e6),0)/1e6;}
function updateBudgetTotal(){
 const total=sumAllocations(['life','research','margin'].map(id=>num($(`#${id}-budget`).value)));
 const current=num(snapshot.budget.limitUsd,total),change=$('#change-budget-limit').checked;
 const limit=change?total:current;
 $('#settings-budget-total').textContent=`${usd(limit)} USD`;
 $('#settings-budget-help').textContent=change?`${trUI("Límite anterior de")} ${usd(current)} ${trUI("USD. Nuevo límite de")} ${usd(total)} USD.`:
  `${trUI("Partidas por")} ${usd(total)} USD. ${total>limit?`Reduce ${usd(total-limit)} ${trUI("USD o autoriza cambiar el límite.")}`:total<limit?`${trUI("Quedan")} ${usd(limit-total)} ${trUI("USD sin asignar.")}`:trUI('Todo el límite está asignado.')}`;
}
$('#change-budget-limit').addEventListener('change',updateBudgetTotal);
function openIntervention(target=null) {
 if (!snapshot) return;
 const form=$('#intervention-form');
 const checked = new Set($$('input[name="agentIds"]:checked',form).map(el=>el.value));
 if(target)checked.add(target);
 $('#recipient-options').innerHTML=snapshot.world.agents.map(a=>`<label><input type="checkbox" name="agentIds" value="${esc(a.id)}" ${checked.has(a.id)?'checked':''}>${esc(a.name)}</label>`).join('');
 $('#intervention-error').hidden=true;
 openDialog('intervention-dialog');
}

async function control(body) {
 if(busy.has('control'))return;
 // The control that was used is disabled while its request runs: it gets the focus back when it is usable again.
 const used=document.activeElement,held=used&&(used.id==='pause-button'||used.id==='speed-select')?used:null;
 busy.add('control');if(snapshot)renderHeader({syncSpeed:body.action==='speed'});
 try {
   const data = await api(viewReads?'/api/control?brief=1':'/api/control',{method:'POST',body});
   if(viewReads)await refresh({force:true});
   else {controlVersion++;applySnapshot(data,{force:true});}
   return true;
 }
 catch(error){toast(error.message,true);return false;}
 finally{busy.delete('control');if(snapshot)renderHeader({syncSpeed:true});if(held&&focusLost())held.focus({preventScroll:true});}
}
async function toggleMode() {
 if(modeBusy)return;
 if(snapshot.world.mode!=='claude'&&!claudeReady()){openSettings();return;}
 modeBusy=true;renderView();
 const mode = snapshot.world.mode==='claude'?'local':'claude';
 try {const success=await control({action:'mode',mode});if(success)toast(mode==='claude'?trUI('Claude activado.').replace('Claude',()=>snapshot.connection.providerLabel||'Claude'):trUI('Modo local activado.'));}
 finally{modeBusy=false;renderView();}
}

async function runOpportunity(id,action) {
 const key=`${action}:${id}`;
 if(busy.has(key))return;
 if(!claudeReady()){openSettings();return;}
 const card=readOpportunity(id);
 if(!card||card.summaryOnly||opportunityState(card).locked)return;
 const confirmed=action==='research'&&reviewConfirm===id&&researchQuote?.id===id&&Number.isFinite(researchQuote.maxUsd);
 if(action==='research'&&(!confirmed||num(snapshot.budget.categories?.research?.remainingUsd,Infinity)<researchQuote.maxUsd))return;
 const hypothesisId=confirmed&&researchQuote.hypothesisId;
 const body={caseVersion:confirmed?researchQuote.caseVersion:card.caseVersion,...(confirmed?{maxUsd:researchQuote.maxUsd}:{}),
  ...(hypothesisId?{hypothesisId,quoteKey:researchQuote.quoteKey}:{})};
 if(action==='idea'&&$('#idea-share-counts')?.checked)body.shareTestCounts=true;
 if(confirmed){reviewConfirm=null;researchQuote=null;}
 const pane=currentView==='opportunities'&&reviewId===id?(hypothesisId?'idea':MESA_JOB_PANE[action]):null;
 if(pane)opportunityReading.set(id,pane);
 busy.add(key);renderView();
 if(pane&&!focusKeyed(`mesa-pane:${pane}`))focusKeyed('review:card');
 try {
  const result = await api(`/api/opportunities/${encodeURIComponent(id)}/${action}`,{method:'POST',body,long:true});
  if(action==='research')invalidateSignalReads();
  toast({research:trUI('Investigación solicitada.'),prototype:trUI('Prototipo solicitado.'),idea:trUI('Idea solicitada.'),lab:trUI('Ensayo de laboratorio solicitado.'),neighborhood:trUI('Pregunta al barrio enviada.')}[action]||result?.message||trUI('Encargo iniciado.'));
  await refresh({force:true});
 } catch(error){toast(error.message,true);}
 finally{busy.delete(key);renderView();}
}
// Scoped reads keep the current search, case and filter state after a decision.
// A legacy server returns the whole world, so keep that fallback out of Mesa.
async function saveDecision(id,action,body){
 const data=await api(`/api/opportunities/${encodeURIComponent(id)}/${action}${viewReads?'?brief=1':''}`,{method:'POST',body,long:true});
 invalidateSignalReads();
 if(viewReads)await refresh({force:true});
 else {controlVersion++;applySnapshot(data,{force:true});}
}
async function saveStageChoice(button){
 const id=button.dataset.ideaRoute||button.dataset.prototypeTest;
 const card=readOpportunity(id),key='stage-choice:'+id;
 if(!card||card.summaryOnly||busy.has(key)||opportunityState(card).locked)return;
 const {choice,kind}=button.dataset;
 const action=choice?'idea-selection':'prototype-test';
 const body={caseVersion:card.caseVersion,...(choice?{choice}:{kind,prototypeId:card.prototype?.id})};
 if(kind==='human'){
  const form=button.closest('form');
  if(!form.reportValidity())return;
  const values=new FormData(form);
  body.note=values.get('note');body.outcome=values.get('outcome');
 }
 const label=button.textContent;
 busy.add(key);button.disabled=true;
 if(kind==='technical')button.textContent=trUI('Comprobando en Chromium…');
 try{
  await api('/api/opportunities/'+encodeURIComponent(id)+'/'+action,{method:'POST',body,long:true});
  await refresh({force:true});
  toast(choice?trUI('Elección guardada.'):kind==='technical'?trUI('Recorrido terminado. Consulta el resultado en Prototipo.'):trUI('Prueba humana registrada.'));
 }catch(error){toast(error.message,true);}
 finally{busy.delete(key);button.disabled=false;button.textContent=label;}
}
async function keepOpportunity(id){
 const key=`review:${id}`;
 if(busy.has(key))return;
 const card=readOpportunity(id),draft=keepDrafts.get(id);
 if(!card||card.summaryOnly)return;
 if(draft?.caseVersion&&draft.caseVersion!==card.caseVersion){
  draft.caseVersion=card.caseVersion;
  toast(trUI('La ficha cambió. Revisa el motivo y la condición antes de volver a pulsar Mantener.'),true);
  focusKeyed(`keep:${id}`);
  return;
 }
 const focused=document.activeElement?.dataset?.focusKey===`notice-keep:${id}`;
 let kept=false;
 busy.add(key);renderView();
 try{
  await saveDecision(id,'keep',{...draft,caseVersion:card.caseVersion});
  keepDrafts.delete(id);
  toast(trUI('La oportunidad sigue activa.'));kept=true;
 }catch(error){toast(error.message,true);}
 finally{busy.delete(key);if(snapshot)renderView();}
 // «Mantener» leaves with its notice: the focus goes to the next action of the same card instead of the page.
 if(kept&&focused&&!focusKeyed(`dismiss:${id}`))$$('[data-opportunity-card]',$('#view-content')).find(item=>item.dataset.opportunityCard===id)?.focus({preventScroll:true});
}
function openOpportunityReview(id,action){
 const o=readOpportunity(id);if(!o||o.summaryOnly)return;
 if(busy.has(`review:${id}`)||opportunityJobActive(o))return;
 const reopening=action==='reopen';
 if(reopening?o.status!=='dismissed':o.status==='dismissed')return;
 opportunityReview={id,action,caseVersion:o.caseVersion};
 $('#opportunity-review-form').reset();
 $('#opportunity-review-title').textContent=reopening?trUI('Reabrir oportunidad'):trUI('Descartar oportunidad');
 $('#opportunity-review-label').textContent=reopening?trUI('Evidencia nueva'):trUI('Motivo');
 $('#opportunity-review-reason').maxLength=2000;
 $('#opportunity-review-reason').minLength=reopening?10:3;
 $('#opportunity-review-submit').textContent=reopening?trUI('Reabrir'):trUI('Descartar');
 $('#opportunity-review-submit').disabled=false;
 $('#opportunity-review-source-field').hidden=!reopening;
 $('#opportunity-review-source').disabled=!reopening;
 const ids=new Set(array(o.eligibility?.newEvidenceIds));
 const events=[...(o.contextEvents??snapshot.world.events)].reverse().filter(event=>ids.has(event.id)).slice(0,30);
 $('#opportunity-review-evidence').hidden=!reopening||!events.length;
 $('#opportunity-review-options').innerHTML=events.map(event=>`<label><input type="checkbox" name="evidenceIds" value="${esc(event.id)}"><span>${esc(event.title)}<small>${esc(reviewTime(event.simTime))}</small></span></label>`).join('');
 $('#opportunity-review-error').hidden=true;
 openDialog('opportunity-review-dialog');
}
function countTaskOrigins(ids){
 const selected=new Set(ids);
 const count=independentOrigins(interviewDecision.quotes.filter(item=>selected.has(item.id)));
 $('#interview-count').textContent=`${count} ${count===1?trUI('origen seleccionado'):trUI('orígenes seleccionados')} ${trUI("· mínimo")} ${interviewDecision.minimum}`;
 return count;
}
$('#interview-evidence').addEventListener('change',()=>{
 if(!interviewDecision)return;
 countTaskOrigins(new FormData($('#interview-form')).getAll('taskEvidenceIds'));
 $('#interview-error').hidden=true;
});
function openInterviewDecision(id){
 const o=readOpportunity(id);
 if(!o||o.summaryOnly||o.status==='dismissed'||busy.has(`review:${id}`)||opportunityJobActive(o))return;
 const canApprove=o.eligibility?.canReviewInterviews===true;
 if(!canApprove&&o.interviewReview?.ready!==true)return;
 const quotes=canApprove?verifiedQuotes({...o,signalEvidence:interviewEvidence(o)}).filter(item=>item.id&&independentOrigins([item])):[];
 const chosen=new Set(o.interviewReview?.taskEvidenceIds??[]);
 interviewDecision={id,caseVersion:o.caseVersion,quotes,minimum:signalsData?.minIndependentSignals||3};
 $('#interview-evidence').hidden=!canApprove;
 $('#interview-choices').innerHTML=renderTaskChoices(quotes,chosen);
 countTaskOrigins(chosen);
 $('#interview-context').textContent=canApprove?(o.research?.focus?.task??o.title):trUI(o.eligibility?.interviewReviewBlockedReason)||trUI('Necesitas una investigación vigente.');
 $('#interview-note').value=o.interviewReview?.note||'';
 $('#interview-error').hidden=true;
 $('#interview-yes').hidden=!canApprove;
 openDialog('interview-dialog');
}
$('#interview-dialog').addEventListener('close',()=>{interviewDecision=null;});
$('#interview-form').addEventListener('submit',async event=>{
 event.preventDefault();
 const decision=interviewDecision,id=decision?.id,key=`review:${id}`,ready=event.submitter?.value==='yes';
 if(!id||busy.has(key))return;
 const note=$('#interview-note').value.trim();
 if(ready&&!note){showFormError('interview',trUI('Escribe qué quieres comprobar en las entrevistas.'));return;}
 if(note.length>500){showFormError('interview',trUI('El motivo admite hasta 500 caracteres.'));return;}
 const taskEvidenceIds=ready?new FormData(event.currentTarget).getAll('taskEvidenceIds'):[];
 if(ready&&countTaskOrigins(taskEvidenceIds)<decision.minimum){showFormError('interview',`${trUI("Selecciona citas de al menos")} ${decision.minimum} ${trUI("orígenes sobre el mismo paso.")}`);return;}
 busy.add(key);
 $('#interview-yes').disabled=$('#interview-no').disabled=true;
 $('#interview-error').hidden=true;
 try{
  await saveDecision(id,'interview-review',{ready,note,...(ready&&{taskEvidenceIds}),caseVersion:decision.caseVersion});
  if(interviewDecision===decision)closeDialog('interview-dialog');
  toast(ready?trUI('Marcada para entrevistas.'):trUI('Decisión sobre entrevistas guardada.'));
 }catch(error){if(interviewDecision===decision)showFormError('interview',error.message);else toast(error.message,true);}
 finally{
  busy.delete(key);
  $('#interview-yes').disabled=$('#interview-no').disabled=false;
  renderView();
  if(focusLost()&&currentView==='opportunities')focusKeyed(reviewActive()?'review:card':`opportunity-row:${id}`);
 }
});
$('#opportunity-review-options').addEventListener('change',()=>{
 if(opportunityReview?.action==='reopen')$('#opportunity-review-reason').minLength=$$('input[name="evidenceIds"]:checked',$('#opportunity-review-options')).length?3:10;
});
$('#opportunity-review-dialog').addEventListener('close',()=>{opportunityReview=null;});
$('#opportunity-review-form').addEventListener('submit',async event=>{
 event.preventDefault();const form=event.currentTarget,review=opportunityReview;
 if(!review||busy.has(`review:${review.id}`)||!form.reportValidity())return;
 const data=new FormData(form),reason=String(data.get('reason')||'').trim();
 const evidenceIds=review.action==='reopen'?data.getAll('evidenceIds').map(String):[];
 if(reason.length<(review.action==='reopen'&&!evidenceIds.length?10:3)){showFormError('opportunity-review',review.action==='reopen'?trUI('Vincula un acontecimiento o describe la evidencia nueva (mínimo 10 caracteres).'):trUI('Escribe un motivo de al menos 3 caracteres.'));return;}
 const body={reason,caseVersion:review.caseVersion,...(review.action==='reopen'?{evidenceIds,...(!evidenceIds.length?{evidenceNote:reason}:{}),...(String(data.get('sourceUrl')||'').trim()?{sourceUrl:String(data.get('sourceUrl')).trim()}:{})}:{})};
 const key=`review:${review.id}`;busy.add(key);$('#opportunity-review-submit').disabled=true;$('#opportunity-review-error').hidden=true;
 try{
  await api(`/api/opportunities/${encodeURIComponent(review.id)}/${review.action}${viewReads?'?brief=1':''}`,{method:'POST',body,long:true});
  invalidateSignalReads();
  if(opportunityReview===review)closeDialog('opportunity-review-dialog');
  toast(review.action==='dismiss'?trUI('Oportunidad descartada.'):trUI('Oportunidad reabierta.'));
  await refresh({force:true});
  // When the decision removes a case, focus its successor or the visible filter if the queue is empty.
  if(currentView==='opportunities'&&focusLost()){
   if(focusKeyed('review:card')||focusKeyed('opportunity-filters'))document.activeElement?.scrollIntoView?.({block:'nearest'});
  }
 }catch(error){if(opportunityReview===review)showFormError('opportunity-review',error.message);else toast(error.message,true);}
 finally{busy.delete(key);$('#opportunity-review-submit').disabled=Boolean(opportunityReview&&busy.has(`review:${opportunityReview.id}`));if(snapshot)renderView();}
});

/**
 * The signals as the view and its plans read them. Why Claude is off is said in the same words as in the rail and
 * in the cards; the server's own sentence stays for what only the server knows.
 */
function signalsNow(){
 if(!signalsData||signalsData.claude.available||!snapshot)return signalsData;
 const claude=claudeStatus(),given=signalsData.claude.reason;
 if(claude.state==='ok'||!claude.reason)return signalsData;
 const sources=Object.fromEntries(Object.entries(signalsData.sources).map(([name,source])=>[name,!source.available&&source.reason===given?{...source,reason:claude.reason}:source]));
 return {...signalsData,claude:{available:false,reason:claude.reason},sources};
}
const COMPACT_QUERY='(max-width: 720px)';
const compactScreen=()=>globalThis.matchMedia?.(COMPACT_QUERY)?.matches===true;
globalThis.matchMedia?.(COMPACT_QUERY)?.addEventListener?.('change',()=>{
 if(currentView==='signals'){renderView();loadVisibleProblemDetail();}
});
function currentSignalPage(){
 const page=signalsData?.page;
 if(!page||(page.heldRun||'')!==signalsState.heldRun||(page.threshold||'')!==signalsState.threshold||(signalsData?.unclusteredPage?.offset||0)!==signalsState.looseOffset||page.filter!==signalsState.clusterFilter||page.query!==signalsState.query||page.niche!==signalsState.niche||page.offset!==signalsState.pageOffset||page.limit!==signalsState.pageLimit)return null;
 return page;
}
function selectedSignalCluster(){
 if(!currentSignalPage())return null;
 return signalsData.clusters.find(item=>item.id===signalsState.clusterId)??signalsData.clusters[0];
}
function loadVisibleProblemDetail(){
 if(currentView!=='signals'||(compactScreen()&&!signalsState.clusterDetailOpen))return;
 const cluster=selectedSignalCluster();
 if(cluster)loadProblemDetail(cluster.id);
}
function renderSignals(manual=signalsState.manual){
 const data=viewReads&&!signalsPageReady?null:signalsNow();
 const clusters=data?.page?data.clusters.map(cluster=>{
  const cached=problemDetails.get(cluster.id);
  return cached?.updatedAt===cluster.updatedAt&&cached?.signalCount===cluster.signalCount?cached.data:{...cluster,summaryOnly:true};
 }):data?.clusters;
 return renderSignalsView(data?{...data,clusters}:data,{...signalsState,manual,busy,problemErrors,opportunities:snapshot.world.opportunities,error:signalReadError(),compact:compactScreen()});
}
/** Nichos reads the same answer as Señales: what each niche yields comes with it. */
function renderNichesPage(){
 const error=signalReadError();
 if(!signalsData)return error
  ?`<div class="empty-state"><h3>${trUI("No se pudieron leer los nichos")}</h3><p>${esc(error)}</p><button class="button" data-action="signals-reload" data-focus-key="signals-reload">${trUI("Reintentar")}</button></div>`
  :`<div class="loading-state"><span class="loading-ring"></span><h2>${trUI("Cargando")}</h2></div>`;
 return renderNiches(signalsData,{...signalsState,pageOffset:nichePageOffset,nicheQuery,nicheSort,nicheDays,busy,opportunities:snapshot.world.opportunities});
}
function applySignals(data,{brief=false,keepMetadata=false}={}){
 // What the job was doing when it was last seen running: a search and a reclassification end with different news.
 const ended=signalsData?.running===true?signalsData.runningKind:null;
 const received=normalizeSignals(data),list=brief?signalsData:received;
 signalsData={...(keepMetadata?signalsData:received),page:list?.page??null,clusters:list?.clusters??[],unclustered:list?.unclustered??[],unclusteredPage:list?.unclusteredPage??null};
 if(signalsData.dailyResearch&&signalsData.scheduleSources&&!signalsState.customSources)signalsState.sources=[...signalsData.scheduleSources];
 if(signalsData.dailyResearch?.paused)signalsState.autoResearch=0;
 if(signalsData.running)signalsState.confirmRun=null;
 if(!brief)signalsPageReady=true;
 nichePageOffset=listPage(signalsData.niches.length,nichePageOffset).offset;
 if(ended&&!signalsData.running){
  if(brief)invalidateSignalReads('page');
  const outcome=runOutcome(signalsData,ended);toast(outcome.message,outcome.error);void refresh({force:true});
 }
 if(currentView==='signals'){
  const cluster=selectedSignalCluster();
  if(cluster&&cluster.id!==signalsState.clusterId){
   signalsState.clusterDetailOpen=false;
   signalsState.clusterId=cluster.id;
  }
  renderView();
  if(!brief)loadVisibleProblemDetail();
 }else if(currentView==='niches'||currentView==='opportunities')renderView();
}
function signalReadKey(){return !viewReads?'legacy':currentView==='signals'?'page':'brief';}
function signalReadError(){return signalReadErrors.get(signalReadKey())||'';}
function invalidateSignalReads(key){
 signalsVersion++;
 if(key){signalReadTimes.delete(key);signalReadErrors.delete(key);}
 else {signalReadTimes.clear();signalReadErrors.clear();}
}
// The list fits the viewport. The server reads a small, aligned group of summaries
// so measuring a row or moving to the next page doesn't refetch the whole report.
function problemWindow(read,local){
 const {clusterFilter,query,niche,heldRun,threshold,looseOffset,pageOffset,pageLimit}=signalsState;
 const filters=JSON.stringify([clusterFilter,query,niche,heldRun,threshold,looseOffset]);
 const page=read?.data?.page;
 const same=page&&read.filters===filters;
 const end=pageOffset+pageLimit;
 // An incomplete last page fits locally. On a network refresh the total can shrink
 // or grow, so a nonzero window must still align to the new page size.
 if(same&&pageOffset>=page.offset&&pageOffset<Math.max(1,page.total)
  &&(local?Math.min(end,page.total):end)<=page.offset+page.limit
  &&(local||page.offset===0||page.limit%pageLimit===0))return {filters,path:read.path};
 const limit=Math.ceil(12/pageLimit)*pageLimit;
 const offset=Math.floor(pageOffset/limit)*limit;
 const selected=same&&read.data.clusters.findIndex(c=>c.id===signalsState.clusterId);
 const preserve=same&&selected>=0&&page.offset+selected>=pageOffset&&page.offset+selected<end;
 const detail=preserve?signalsState.clusterId:offset===pageOffset?'first':'';
 const path=`/api/signals?filter=${clusterFilter}&offset=${offset}&limit=${limit}&niche=${encodeURIComponent(niche)}&q=${encodeURIComponent(query)}`+
  (heldRun?`&heldRun=${encodeURIComponent(heldRun)}`:'')+
  (threshold?`&threshold=${encodeURIComponent(threshold)}`:'')+
  (looseOffset?`&looseOffset=${looseOffset}`:'')+
  (!detail||(compactScreen()&&!signalsState.clusterDetailOpen)?'':`&detail=${encodeURIComponent(detail)}`);
 return {filters,path};
}
function showProblemPage(data,keepMetadata){
 const page={...data.page,...listPage(data.page.total,signalsState.pageOffset,signalsState.pageLimit)};
 const first=page.offset-data.page.offset;
 signalsState.pageOffset=page.offset;
 signalsState.looseOffset=data.unclusteredPage?.offset||0;
 applySignals({...data,page,clusters:data.clusters.slice(first,first+page.limit)},{keepMetadata});
}
function rememberProblem(summary,data){
 const cached=problemDetails.get(summary.id);
 if(cached?.data.quoteRevision&&cached.data.quoteRevision===data.quoteRevision&&cached.data.signals.length>data.signals.length)return;
 problemDetails.delete(summary.id);
 problemDetails.set(summary.id,{updatedAt:summary.updatedAt,signalCount:summary.signalCount,data});
 problemErrors.delete(summary.id);
 if(problemDetails.size>24)problemDetails.delete(problemDetails.keys().next().value);
}
function loadSignals({reuse=false,positionOnly=false}={}){
 const key=signalReadKey(),brief=key==='brief';
 const read=signalReadTimes.get(key),existing=signalReads.get(key);
 const local=reuse&&viewReads&&(positionOnly||freshRead(read))&&!signalReadError()&&!signalsData?.running&&!array(snapshot?.system?.activeJobs).includes('__signals');
 const {path,filters}=key==='page'?problemWindow(read,local):{path:brief?'/api/signals?brief=niches':'/api/signals'};
 if(existing?.path===path&&existing.version===signalsVersion)return existing.promise;
 // A slower, abandoned filter must not override a return to the cached list.
 if(existing)signalReads.delete(key);
 const same=read?.path===path;
 if(local&&same){
  if(read.data?.page&&!currentSignalPage())showProblemPage(read.data,true);
  else if(existing)renderView();
  return Promise.resolve();
 }
 const paged=brief&&reuse?signalReads.get('page'):null;
 if(paged?.version===signalsVersion)return paged.promise.then(()=>{
  if(currentView==='niches'&&!freshRead(signalReadTimes.get('brief')))return loadSignals({reuse:true});
 });
 const version=signalsVersion;
 const order=++signalsReadSequence,request={path,version,promise:null};
 const current=()=>signalReads.get(key)===request&&version===signalsVersion;
 request.promise=api(path,{includeTag:true,validator:same?read.tag:null})
  .then(({data:received,tag})=>{
   if(!current())return;
   const at=Date.now(),data=received??read.data;
   signalReadTimes.set(key,{path,filters,at,tag,data});
   const recovered=signalReadErrors.delete(key);
   const keepMetadata=order<signalsMetadataSequence;
   if(brief&&keepMetadata){if(currentView==='niches')renderView();return;}
   if(!brief&&viewReads&&!keepMetadata){
    signalReadTimes.set('brief',{path:'/api/signals?brief=niches',at});
    signalReadErrors.delete('brief');
   }
   signalsMetadataSequence=Math.max(order,signalsMetadataSequence);
   if(!received&&!recovered&&(brief||currentSignalPage()))return;
   if(data.page){
    const lead=data.leadDetail;
    const summary=lead&&data.clusters.find(item=>item.id===lead.id);
    if(summary)rememberProblem(summary,lead);
    for(const cluster of data.clusters){
     const prior=read?.data?.clusters?.find(item=>item.id===cluster.id);
     if(prior?.updatedAt!==cluster.updatedAt||prior?.signalCount!==cluster.signalCount)problemErrors.delete(cluster.id);
    }
    showProblemPage(data,keepMetadata);
   }else applySignals(data,{brief,keepMetadata});
  },error=>{
    if(current()){
     signalReadErrors.set(key,error.message);
     if(key===signalReadKey()&&(currentView==='signals'||currentView==='niches'))renderView();
    }
  }).finally(()=>{if(signalReads.get(key)===request)signalReads.delete(key);});
 signalReads.set(key,request);return request.promise;
}
function loadProblemDetail(id) {
 const summary=signalsData?.clusters.find(item=>item.id===id);
 const cached=problemDetails.get(id);
 if(!signalsData?.page||!summary||problemReads.has(id)||problemErrors.has(id)||(cached?.updatedAt===summary.updatedAt&&cached?.signalCount===summary.signalCount))return;
 const version=signalsVersion;
 const current=()=>version===signalsVersion&&signalsData?.clusters.some(item=>
  item.id===id&&item.updatedAt===summary.updatedAt&&item.signalCount===summary.signalCount);
 problemReads.set(id,api(`/api/signals/clusters/${encodeURIComponent(id)}`).then(data=>{
  if(!current())return;
  if(data.id!==id||data.updatedAt!==summary.updatedAt||data.signalCount!==summary.signalCount){
   problemErrors.set(id,trUI('La lista de problemas ha cambiado.'));
   void loadSignals();
  }else rememberProblem(summary,data);
 },error=>{if(current())problemErrors.set(id,error.message);}).finally(()=>{
  problemReads.delete(id);
  if(currentView==='signals'&&selectedSignalCluster()?.id===id){
   renderView();loadVisibleProblemDetail();
  }
 }));
}

/** Load the next stored quotes for the revision already visible in the selected problem. */
async function loadMoreProblemQuotes(id){
 const cached=problemDetails.get(id),summary=selectedSignalCluster();
 const key=`cluster-quotes-more:${id}`;
 if(!cached||summary?.id!==id||summary.updatedAt!==cached.updatedAt||summary.signalCount!==cached.signalCount||busy.has(key))return;
 const {quoteRevision,signalCount}=cached.data,signals=array(cached.data.signals),offset=signals.length;
 if(!quoteRevision||offset>=signalCount)return;
 const version=signalsVersion;
 const current=()=>version===signalsVersion&&problemDetails.get(id)===cached;
 const visible=()=>currentView==='signals'&&selectedSignalCluster()?.id===id;
 const recoverFocus=()=>parkedFocusKey===key&&focusLost();
 let firstNew='';
 busy.add(key);cached.data={...cached.data,quoteError:''};renderView();
 try{
  const page=await api(`/api/signals/clusters/${encodeURIComponent(id)}/quotes?offset=${offset}&revision=${encodeURIComponent(quoteRevision)}`);
  if(!current())return;
  const more=array(page?.signals),end=offset+more.length;
  const combined=[...signals,...more],ids=new Set(combined.map(item=>item?.id));
  if(!more.length||ids.has(undefined)||ids.size!==combined.length||page.offset!==offset||page.total!==signalCount||page.quoteRevision!==quoteRevision||end>signalCount||page.nextOffset!==(end<signalCount?end:null)){
   throw new Error(trUI('No se pudieron cargar las citas. Inténtalo de nuevo.'));
  }
  cached.data={...cached.data,signals:combined};
  firstNew=`cluster-quote:${id}:${more[0].id}`;
 }catch(error){
  if(!current())return;
  if(error.status===409){
   problemDetails.delete(id);
   if(visible()){
    if(recoverFocus())parkedFocusKey=`signal-quotes:${id}`;
    await loadSignals();loadVisibleProblemDetail();
   }
  }else cached.data={...cached.data,quoteError:error.message};
 }finally{
  busy.delete(key);
  if(visible()){
   const nextFocus=firstNew&&recoverFocus();
   if(nextFocus)parkedFocusKey=firstNew;
   renderView();
   if(nextFocus&&document.activeElement?.dataset?.focusKey===firstNew)document.activeElement.scrollIntoView?.({block:'nearest'});
  }
 }
}
// Periodic reload only while a run is known to be in progress, to notice one the schedule started,
// or to clear a failed refresh once the server answers again.
function pollSignals(){
 const jobRunning=array(snapshot?.system?.activeJobs).includes('__signals');
 const missing=viewReads&&!signalReadTimes.has(signalReadKey());
 if(signalsData?.running||((currentView==='signals'||currentView==='niches')&&(!signalsData||jobRunning||signalReadError()||missing)))void loadSignals({reuse:true});
}
async function signalsPost(path,body){
 const data=await api(viewReads?`${path}?brief=niches`:path,{method:'POST',body});
 // Mutations already return the niche report. Updating a schedule also leaves
 // the page and its open quotes untouched.
 const samePage=viewReads&&path==='/api/signals/schedule'&&currentSignalPage()&&!signalReads.has('page');
 invalidateSignalReads(samePage?'brief':undefined);
 if(!samePage){problemDetails.clear();problemErrors.clear();}
 if(viewReads)signalReadTimes.set('brief',{path:'/api/signals?brief=niches',at:Date.now()});
 applySignals(data,{brief:viewReads});
 if(viewReads&&currentView==='signals'&&!samePage)await loadSignals();
 return data;
}
async function signalsTask(key,work){
 if(busy.has(key))return;
 busy.add(key);renderView();
 try{await work();}
 catch(error){toast(error.message,true);}
 finally{busy.delete(key);if(snapshot)renderView();}
}
/** Starts a search. `pendingOnly` is «Analizar ahora»: the same search with no sources and no research after it. */
function startSignalsRun(pendingOnly=false,daily=false){
 if(!signalsData||busy.has('signals:retry')||busy.has('signals:run'))return;
 if(signalsData.dailyResearch){
  const plan=capturePlan(signalsNow(),signalsState,daily,pendingOnly);
  if(plan.blockedReason){toast(plan.blockedReason,true);return;}
  signalsState.confirmRun=plan;
  closeMenus();renderView();
  if(focusKeyed(daily||signalsData.captureBudget?.localModel?'confirm-run':'capture-cap'))document.activeElement?.scrollIntoView?.({block:'nearest'});
  return;
 }
 const plan=pendingOnly?pendingAnalysisPlan(signalsNow(),signalsState.nicheIds):runPlan(signalsNow(),signalsState);
 if(plan.blockedReason){toast(plan.blockedReason,true);return;}
 // The row says a search is running and the live region announces it: no toast says it a second time.
 return signalsTask('signals:run',async()=>{await signalsPost('/api/signals/run',plan.body);});
}
async function confirmSignalsRun(){
 const preview=signalsState.confirmRun;
 if(!preview||!signalsData||busy.has('signals:run'))return;
 const claimed=capturePlan(signalsNow(),signalsState,preview.daily,preview.analysis);
 if(claimed.blockedReason||JSON.stringify(claimed)!==JSON.stringify(preview)){
  signalsState.confirmRun=null;renderView();focusKeyed('signals-run');
  toast(claimed.blockedReason||trUI('Ha cambiado el alcance. Revisa la búsqueda antes de confirmar.'),true);return;
 }
 const body={...claimed.body};
 if(!preview.daily&&!signalsData.captureBudget?.localModel){
  const cap=Number(signalsState.captureCap);
  if(!Number.isFinite(cap)||cap<0.01||Math.round(cap*100)/100!==cap){toast(trUI('Elige un tope positivo con hasta dos decimales.'),true);return;}
  body.captureCapUsd=cap;
 }
 signalsState.confirmRun=null;
 await signalsTask('signals:run',async()=>{await signalsPost('/api/signals/run',body);});
 if(currentView==='signals'&&focusLost()&&!focusKeyed('signals-run'))focusKeyed('menu:settings');
}
/** «Analizar ahora» may leave with what it analysed: the focus then goes to the search it stood for. */
async function analyzePending(){
 const keyed=document.activeElement?.dataset?.focusKey==='signals-analyze';
 await startSignalsRun(true);
 if(keyed&&currentView==='signals'&&focusLost()&&!focusKeyed('signals-run'))focusKeyed('menu:settings');
}
// The buttons of «Más» that start a job. Once it is under way the menu folds, with the pressed button inside.
const MORE_ACTIONS=['signals-reclassify','signals-reclassify-stale','signals-reclassify-all','signals-merge'];
const onMoreAction=()=>MORE_ACTIONS.includes(document.activeElement?.dataset?.focusKey);
/** Folds «Más» after one of its jobs started. `keyed`: the focus was on the button that started it, so it goes to the menu and never nowhere. */
function foldMore(keyed){
 closeMenus();
 if(keyed&&currentView==='signals'&&(focusLost()||onMoreAction()))focusKeyed('menu:more');
}
/** A confirmation is good for one visible scope only. Changing the selection never needs a request. */
function updateClassificationScope(reset=false){
 const confirm=$('#signals-reclassify-confirm'),inactive=$('#signals-reclassify-inactive');
 const submit=$('[data-action="signals-reclassify-all"]');
 if(!signalsData||!confirm||!submit)return;
 if(reset){
  if(inactive)inactive.checked=false;
  const advanced=$('[data-evidence="reclassify-advanced"]');
  if(advanced?.open)advanced.open=false;
 }
 const includeInactive=inactive?.checked===true;
 const total=$('#signals-reclassify-all-count');
 if(total){
  total.hidden=!includeInactive;
  $('#signals-reclassify-active-count').hidden=includeInactive;
 }
 const plan=reclassifyPlan(signalsNow(),{scope:'all',includeInactive,confirmAll:true});
 confirm.disabled=!plan.body||plan.body.planToken!==submit.dataset.planToken||classificationBusy();
 if(reset||confirm.disabled)confirm.checked=false;
 submit.disabled=confirm.disabled||!confirm.checked;
}
const classificationBusy=()=>['signals:run','signals:reclassify','signals:merge'].some(key=>busy.has(key));
function startReclassification(scope,displayedToken){
 if(!signalsData||classificationBusy())return;
 const all=scope==='all',confirm=all&&$('#signals-reclassify-confirm');
 const confirmAll=all&&$('[data-evidence="reclassify-advanced"]')?.open===true&&confirm?.checked===true&&!confirm.disabled;
 const includeInactive=all&&$('#signals-reclassify-inactive')?.checked===true;
 const plan=reclassifyPlan(signalsNow(),{scope,confirmAll,includeInactive});
 if(plan.blockedReason){toast(plan.blockedReason,true);return;}
 if(!plan.body||plan.body.planToken!==displayedToken){toast(trUI('El plan ha cambiado. Revisa el alcance y el coste.'),true);return;}
 const keyed=onMoreAction();
 // The menu folds and the row says what is running: no toast says it a second time.
 return signalsTask('signals:reclassify',async()=>{
  try{
   await signalsPost('/api/signals/reclassify',plan.body);
   foldMore(keyed);
  }catch(error){
   // A concurrent decision can change the plan even when the totals stay the same. Never replay a paid request.
   const changed=error.status===409||(error.status===400&&String(error.originalMessage||error.message).startsWith('El plan de clasificación ha cambiado.'));
   if(changed&&signalsData?.classificationPlan?.token===displayedToken){
    invalidateSignalReads();
    signalsData={...signalsData,classificationPlan:null};
    if(currentView==='signals')await loadSignals();
   }
   throw error;
  }
 });
}
/** Unites the problems one product would solve. «Más» says what it costs before this button is reachable. */
function startMerge(){
 if(!signalsData)return;
 const plan=mergePlan(signalsNow());
 if(plan.blockedReason){toast(plan.blockedReason,true);return;}
 const keyed=onMoreAction();
 // The menu folds and the row says what is running: no toast says it a second time.
 return signalsTask('signals:merge',async()=>{await signalsPost('/api/signals/merge-related',plan.body);foldMore(keyed);});
}
/** «Separar»: free. The problems come back as they were and the server settles the card of the one that stayed. */
async function undoMerge(id){
 if(!signalsData)return;
 if(signalsData.running){toast(`${trUI("Espera a que termine la")} ${signalsJobNoun(signalsData)} ${trUI("para separar.")}`,true);return;}
 const keyed=document.activeElement?.dataset?.focusKey===`merge-undo:${id}`;
 const holder=signalsData.clusters.find(cluster=>array(problemDetails.get(cluster.id)?.data?.merges??cluster.merges).some(merge=>merge?.id===id));
 await signalsTask(`signals:merge-undo:${id}`,async()=>{
  const data=await signalsPost(`/api/signals/merges/${encodeURIComponent(id)}/undo`,{});
  toast(data?.message||trUI('Problemas separados.'));
  // A card may have lost quotes or left with the union: the snapshot brings what is true now.
  await refresh({force:true});
  // Apart, the problem that stayed may have fewer origins or no ficha: the list follows it to its tab.
  if(holder)followCluster(holder.id);
 });
 // «Separar» leaves with the union: the focus goes to the row of the problem that stayed.
 if(keyed&&holder&&currentView==='signals'&&focusLost()&&!focusKeyed(`signal-classification:${holder.id}`))focusKeyed(`cluster-row:${holder.id}`);
}
/** Opens «Más», where «Reclasificar» says what it costs before its button, and takes the focus to that button, or to the menu when it cannot be used. */
function openReclassifyMenu(){
 const menu=$$('details.menu',$('#view-content')).find(el=>el.dataset.evidence==='menu:more');
 if(!menu)return;
 closeMenus(menu);menu.open=true;
 if(focusKeyed('signals-reclassify')||focusKeyed('signals-reclassify-stale')||focusKeyed('menu:more'))document.activeElement?.scrollIntoView?.({block:'nearest'});
}
/** Adopts the current default niches. The panel has said what changes; nothing is deleted. */
function applyNicheDefaults(){
 if(!signalsData)return;
 const body=nicheDefaultsInput(signalsData,signalsState);
 return signalsTask('signals:niche-defaults',async()=>{
  const data=await signalsPost('/api/signals/niches/defaults',body);signalsState.retireDefaults=false;
  toast(data?.message||trUI('Nichos de ejemplo actualizados.'));
  // The block leaves with what it offered: the focus goes to the list it changed.
  if((currentView==='signals'||currentView==='niches')&&focusLost())focusKeyed('niche-new');
 });
}
/** Folded menus close when the owner acts elsewhere. `except` is the one being used. */
function closeMenus(except=null){
 $$('details.menu[open]',$('#view-content')).forEach(menu=>{if(menu!==except)menu.open=false;});
 const filters=currentView==='opportunities'?$('.mesa-filters[open]',$('#view-content')):null;
 if(filters&&filters!==except)filters.open=false;
}
/** Keeps the floating controls inside the visible area, clear of the mobile navigation and keyboard. */
function fitSignalsMenu(){
 if(currentView!=='signals')return;
 const panel=$('.run-tools > details[open] > .menu-panel, .cluster-stage[open] > .cluster-stage-options',$('#view-content'));
 if(!panel)return;
 const row=panel.parentElement.parentElement.getBoundingClientRect(),nav=$('.rail-nav'),viewport=window.visualViewport;
 const visibleTop=viewport?.offsetTop??0,visibleBottom=visibleTop+(viewport?.height??window.innerHeight);
 const rail=$('.rail').getBoundingClientRect();
 const top=rail.right>row.left&&rail.left<row.right?Math.max(visibleTop,rail.bottom):visibleTop;
 const bottom=getComputedStyle(nav).position==='fixed'?Math.min(visibleBottom,nav.getBoundingClientRect().top):visibleBottom;
 const below=bottom-row.bottom-8,above=row.top-top-8;
 const stage=panel.classList.contains('cluster-stage-options');
 const needed=stage?panel.scrollHeight+panel.offsetHeight-panel.clientHeight:240;
 const openAbove=below<needed&&above>below;
 panel.toggleAttribute('data-above',openAbove);
 panel.style.setProperty(stage?'--cluster-stage-space':'--run-menu-space',`${Math.max(0,openAbove?above:below)}px`);
}
window.addEventListener('resize',fitSignalsMenu);
window.addEventListener('scroll',fitSignalsMenu,{passive:true});
window.visualViewport?.addEventListener('resize',fitSignalsMenu);
function fitSignalSheet(sheet=$('#signals-side-panel')){
 const viewport=window.visualViewport;
 if(!sheet||!viewport)return;
 const keyboard=Math.max(0,window.innerHeight-viewport.height-viewport.offsetTop);
 sheet.style.setProperty('--manual-keyboard-space',`${keyboard}px`);
}
window.visualViewport?.addEventListener('resize',()=>fitSignalSheet());
window.visualViewport?.addEventListener('scroll',()=>fitSignalSheet());
/** Opens the entry sheet, or returns to the control that opened it. */
function setSignalsPanel(name){
 const previous=signalsState.panel,next=SIGNAL_PANELS.includes(name)&&name!==previous?name:null;
 signalsState.panel=next;closeMenus();renderView();
 if(next){
  const sheet=$('#signals-side-panel');
  if(!motionPreference?.matches)sheet?.animate?.([
   {transform:'translateY(12px) scale(.97)',opacity:0},
   {transform:'none',opacity:1},
  ],{id:'manual-sheet',duration:240,easing:'cubic-bezier(.16, 1, .3, 1)'});
  if(!focusKeyed('manual-niche'))focusKeyed('panel:close');
 }else if(previous)focusKeyed('panel:manual');
}
async function promoteCluster(id){
 if(signalsData?.page&&selectedSignalCluster()?.id!==id){toast(trUI('Espera a que se cargue el problema seleccionado.'));return;}
 const keyed=document.activeElement?.dataset?.focusKey===`cluster-promote:${id}`;
 await signalsTask(`signals:promote:${id}`,async()=>{
  const data=await signalsPost(`/api/signals/clusters/${encodeURIComponent(id)}/promote`,{});
  const cluster=data?.cluster??signalsData?.clusters.find(item=>item.id===id);
  toast(trUI('Oportunidad creada.'));await refresh({force:true});
  await followCluster(id,cluster);
 });
 // «Crear oportunidad» is replaced by «Ver oportunidad»: the focus goes to it instead of falling to the page.
 if(keyed&&currentView==='signals'&&focusLost()&&!focusKeyed(`cluster-open:${id}`))focusKeyed(`cluster-row:${id}`);
}
/** After a change that moves a problem to another tab, the list follows it there, so the owner keeps it in view. */
async function followCluster(id,updated){
 const cluster=updated??signalsData?.clusters.find(item=>item.id===id),cards=cardsById(snapshot?.world?.opportunities),minimum=signalsData?.minIndependentSignals;
 if(cluster&&!matchesClusterFilter(cluster,signalsState.clusterFilter,cards,minimum)){
  setClusterFilter(clusterStage(cluster,cards,minimum),{keepDetail:true});
  if(viewReads)await loadSignals();
 }
}
function setClusterFilter(value,{keepDetail=false}={}){
 if(!CLUSTER_FILTERS.includes(value))return;
 if(!keepDetail)signalsState.clusterDetailOpen=false;
 signalsState.clusterFilter=value;signalsState.looseOffset=0;signalsState.pageOffset=0;renderView();
 if(viewReads)void loadSignals();
 if(!keepDetail&&focusKeyed('cluster-filter'))document.activeElement?.scrollIntoView?.({block:'nearest'});
}
function selectSignalCluster(id){
 if(!signalsData?.page||!signalsData.clusters.some(cluster=>cluster.id===id))return;
 signalsState.clusterId=id;signalsState.clusterDetailOpen=true;
 renderView();loadVisibleProblemDetail();
 const card=$('[data-signal-case]');
 if(compactScreen()){
  focusKeyed('signals:detail');
  card?.scrollIntoView?.({block:'start'});
 }else if(revealCase(card,$('#signal-case-title'))){
  focusKeyed('signals:detail');
 }else focusKeyed(`cluster-row:${id}`);
}
function closeSignalCluster(){
 signalsState.clusterDetailOpen=false;renderView();
 if(focusKeyed(`cluster-row:${signalsState.clusterId}`))document.activeElement?.scrollIntoView?.({block:'nearest'});
}
async function setClusterPage(offset){
 signalsState.pageOffset=offset;signalsState.clusterDetailOpen=false;
 const loading=viewReads&&loadSignals({reuse:true,positionOnly:true});
 if(!currentSignalPage())renderView();
 if(loading)await loading;
 // A detail read can finish after the next keypress. Keep focus in the stage selector
 // if the reader has already moved there instead of taking it back to the list.
 if(currentView==='signals'&&!signalReadError()&&signalsState.pageOffset===offset&&
    !document.activeElement?.closest?.('details.cluster-stage'))focusListStart('signals:list');
}
function setNichePage(offset){
 nichePageOffset=listPage(signalsData?.niches.length??0,offset).offset;
 renderView();
 focusListStart('niches:list');
}
function setNatureDraft(id,change){
 signalsState.natureDrafts.set(id,{...signalsState.natureDrafts.get(id),...change});renderView();
}
/** Ids of the problems on screen, in order, read from the summaries of their rows. */
function shownClusterIds(){
 return $$('[data-focus-key]',$('#view-content')).map(el=>el.dataset.focusKey||'').filter(key=>key.startsWith('cluster-row:')).map(key=>key.slice('cluster-row:'.length));
}
async function saveClusterNature(id,automatic=false){
 const cluster=signalsData?.clusters.find(item=>item.id===id),key=`signals:nature:${id}`;
 if(!cluster||busy.has(key))return;
 // The server rejects a correction while a run reads the clusters; no need to ask.
 if(signalsData.running){toast(`${trUI("Espera a que termine la")} ${signalsJobNoun(signalsData)} ${trUI("para corregir la clasificación.")}`,true);return;}
 const input=automatic?{body:{automatic:true}}:natureInput(cluster,signalsState.natureDrafts.get(id));
 if(input.error){toast(input.error,true);return;}
 let saved=false;
 const place=shownClusterIds().indexOf(id);
 busy.add(key);renderView();
 try{
  const data=await signalsPost(`/api/signals/clusters/${encodeURIComponent(id)}/nature`,input.body);
  signalsState.natureDrafts.delete(id);saved=true;
  toast(automatic?(data?.cluster?.nature?trUI('Clasificación automática restaurada.'):trUI('La próxima clasificación revisará el problema.')):natureSavedMessage(data?.cluster??signalsData.clusters.find(item=>item.id===id),cluster));
  // The card of the problem, if it has one, already carries the correction: the snapshot brings it.
  if(typeof data?.cluster?.opportunityId==='string')await refresh({force:true});
 }catch(error){toast(error.message,true);}
 finally{busy.delete(key);if(snapshot)renderView();}
 if(!saved||currentView!=='signals')return;
 // Saved: the row stays as it was and the focus goes to its summary. When the problem left the list, it goes to
 // the row that took its place, or the one before if it was the last; only an empty list sends it to the filter.
 // A focus the owner moved elsewhere meanwhile is left alone.
 const panel=$('[data-signal-case]',$('#view-content'));
 const row=panel?.dataset.signalCase===id?panel:$$('details[data-evidence]',$('#view-content')).find(el=>el.dataset.evidence===`cluster:${id}`);
 const active=document.activeElement,inRow=Boolean(row&&active&&row.contains(active));
 if(inRow||!active||active===document.body||active.isConnected===false){
  if(panel===row&&focusKeyed(`signal-classification:${id}`))return;
  const shown=shownClusterIds(),heir=shown.includes(id)?id:shown[Math.min(Math.max(place,0),shown.length-1)];
  // The filter sits far above a long list: wherever the focus lands, it is brought into view.
  if((heir!==undefined&&focusKeyed(`cluster-row:${heir}`))||focusKeyed('cluster-filter'))document.activeElement?.scrollIntoView?.({block:'nearest'});
 }
}
/** A notice that leaves with its own button sends the focus to the search it was about. */
async function retryFromNotice(key,task,work){
 const keyed=document.activeElement?.dataset?.focusKey===key;
 await signalsTask(task,work);
 if(!keyed||currentView!=='signals'||!focusLost())return;
 if(key==='signals-retry-errors'&&focusKeyed('signals-analyze'))return;
 if(!focusKeyed('signals-run'))focusKeyed('menu:settings');
}
function retrySignalErrors(){
 return retryFromNotice('signals-retry-errors','signals:retry',async()=>{const data=await signalsPost('/api/signals/items/retry',{});toast(data?.message||trUI('Los ítems con error vuelven a estar pendientes.'));});
}
function retryClassification(){
 return retryFromNotice('signals-retry-classification','signals:retry-classification',async()=>{const data=await signalsPost('/api/signals/clusters/retry-classification',{});toast(data?.message||trUI('Los problemas volverán a clasificarse en la próxima búsqueda.'));});
}
function toggleNiche(id){
 const niche=signalsData?.niches.find(item=>item.id===id);if(!niche)return;
 const enabled=niche.enabled!==true;
 return signalsTask(`signals:niche:${id}`,async()=>{await signalsPost('/api/signals/niches',{id,enabled});toast(enabled?trUI('Nicho activado.'):trUI('Nicho desactivado.'));});
}
function setSchedule(daily){
 return signalsTask('signals:schedule',async()=>{await signalsPost('/api/signals/schedule',{schedule:daily?'daily':'off'});toast(daily?trUI('Búsqueda diaria activada.'):trUI('Búsqueda diaria desactivada.'));});
}
function setDailyResearch(change){
 return signalsTask('signals:schedule',async()=>{
  await signalsPost('/api/signals/schedule',change);
  toast(change.resumeResearch?trUI('Investigación automática reactivada.'):trUI('Límite diario guardado.'));
 });
}
function setWeekly(on){
 return signalsTask('signals:weekly',async()=>{await signalsPost('/api/signals/schedule',{weekly:on?'weekly':'off'});toast(on?trUI('Pasada semanal activada.'):trUI('Pasada semanal desactivada.'));});
}
// Same as the sources of the daily search: one tick saves the whole list of niches of the weekly pass.
function toggleWeeklyNiche(id,checked){
 const current=signalsData?.weekly?.niches;if(!Array.isArray(current)||!signalsData.niches.some(niche=>niche.id===id))return;
 const chosen=new Set(current);
 if(checked)chosen.add(id);else chosen.delete(id);
 return signalsTask('signals:weekly',async()=>{await signalsPost('/api/signals/schedule',{weeklyNiches:[...chosen]});});
}
// One tick saves the whole list: the server stores what it is sent, and the default stops applying.
function toggleScheduleSource(source,checked){
 const current=signalsData?.scheduleSources;if(!Array.isArray(current)||!RUN_SOURCES.includes(source))return;
 const chosen=new Set(current);
 if(checked)chosen.add(source);else chosen.delete(source);
 return signalsTask('signals:schedule',async()=>{await signalsPost('/api/signals/schedule',{sources:RUN_SOURCES.filter(name=>chosen.has(name))});});
}
function toggleRunSource(source,checked){
 signalsState.customSources=true;
 const chosen=new Set(signalsState.sources);
 if(checked)chosen.add(source);else chosen.delete(source);
 signalsState.sources=RUN_SOURCES.filter(name=>chosen.has(name));renderView();
}
function toggleRunNiche(id,checked){
 if(!signalsData)return;
 const chosen=new Set(runPlan(signalsData,signalsState).selectedNicheIds);
 if(checked)chosen.add(id);else chosen.delete(id);
 signalsState.nicheIds=[...chosen];renderView();
}
function clearManualFeedback(){
 if(!signalsState.manualError&&!signalsState.manualOverlap)return;
 signalsState.manualOverlap=false;
 signalsState.manualError='';
 renderView();
}
async function submitManualSignal(){
 if(!signalsData||busy.has('signals:manual'))return;
 const input=manualInput(signalsData,signalsState.manual);
 if(input.error){signalsState.manualError=input.error;renderView();return;}
 const checkOverlap=signalsData.manualOverlapCheck&&!signalsState.manualOverlap;
 signalsState.manualOverlap=false;
 signalsState.manualError='';busy.add('signals:manual');renderView();
 try{
  const data=await signalsPost('/api/signals/manual',checkOverlap?{...input.body,checkOverlap}:input.body);
  signalsState.manualOverlap=data?.possibleDuplicate===true;
  if(data?.saved===false)signalsState.manualError=data.message||trUI('Esa queja ya estaba guardada en este nicho.');
  else{signalsState.manual={nicheId:input.body.nicheId,text:'',url:''};toast(data?.message||trUI('Queja guardada.'));}
 }catch(error){signalsState.manualError=error.message;}
 finally{busy.delete('signals:manual');if(snapshot)renderView();}
}
const nicheFields={'niche-github':'githubRepos','niche-discourse':'discourseFeeds','niche-app-terms':'appStoreTerms','niche-hn':'hnQueries','niche-stack':'stackQueries','niche-reddit':'redditQueries','niche-web':'webQueries','niche-app-ids':'appStoreIds'};
function updateNichePlan(){
 const niche={id:nicheEditing?.id,enabled:$('#niche-enabled').checked};
 const entries=key=>[...new Set($('#'+key).value.split(/\r?\n/).map(term=>term.trim()).filter(Boolean))];
 const ids=entries('niche-app-ids');
 const maximum=(signalsData.captureBudget?.appsPerNiche??6)-(entries('niche-app-terms').length?1:0);
 const next=signalsData.nicheReport[niche.id]?.appStoreNext;
 const index=ids.length>maximum?Math.max(0,ids.indexOf(next)):0;
 const order=[...ids.slice(index),...ids.slice(0,index)];
 const backlog=signalsData.captureBudget?.appBacklog;
 const rows=Object.entries(nicheFields).flatMap(([key,field])=>{
  const terms=entries(key);
  if(!terms.length)return [];
  const label=QUERY_FIELD_OPTIONS.find(([value])=>value===field)?.[1]||({githubRepos:'GitHub Issues',discourseFeeds:'Discourse'})[field]||trUI('Apps concretas');
  let plan=nicheSchedule(signalsData,niche,field);
  if(niche.enabled&&field.startsWith('appStore')){
   if(backlog&&signalsData.pendingByNiche[niche.id]>=backlog)plan=`${trUI("En espera hasta que queden menos de")} ${backlog} ${trUI("entradas pendientes.")}`;
   else if(field==='appStoreTerms'&&ids.length>=maximum)plan+=` ${trUI("Una plaza reservada para términos.")}`;
   else if(field==='appStoreTerms'&&terms.includes(signalsData.nicheReport[niche.id]?.appStoreTermNext))plan+=` ${trUI("Próximo término ·")} `+signalsData.nicheReport[niche.id].appStoreTermNext+'.';
   else if(field==='appStoreIds'&&ids.length>maximum)plan+=` ${trUI("Próximo turno ·")} ${order.slice(0,maximum).join(', ')}${trUI(". Quedan fuera ·")} ${order.slice(maximum).join(', ')}.`;
  }
  return [`<li><strong>${esc(label)} · ${integer(terms.length)}</strong> ${esc(plan)}</li>`];
 });
 $('#niche-plan').innerHTML=rows.join('')||`<li>${trUI("Sin consultas.")}</li>`;
}
$('#niche-form').addEventListener('input',updateNichePlan);
$('#niche-add-site').addEventListener('click',()=>{
 const task=$('#niche-task').value.trim().replace(/\s+/g,' '),web=$('#niche-web'),result=$('#niche-site-result');
 const phrase=$('#niche-language').value==='es'?'problema':'problem';
 const query=`site:${$('#niche-site').value} ${task} ${phrase}`;
 const entries=web.value.split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
 if(task.length<3){result.textContent=trUI('Describe la tarea que quieres comprobar.');$('#niche-task').focus();return;}
 if(query.length>120||entries.length>=8){result.textContent=trUI('Acorta la consulta o deja una línea libre. Caben ocho consultas de 120 caracteres.');return;}
 if(entries.some(line=>line.toLowerCase()===query.toLowerCase())){result.textContent=trUI('Esta consulta ya figura en la lista.');return;}
 web.value=[...entries,query].join('\n');
 result.textContent=trUI('Consulta añadida. Guarda el nicho para conservarla.');
 updateNichePlan();
});
function openNicheDialog(id=null){
 if(!signalsData)return;
 const niche=id?signalsData.niches.find(item=>item.id===id):null;
 if(id&&!niche)return;
 nicheEditing={id:niche?niche.id:null};
 const values=nicheFormValues(niche || (language==='en'?{language:'en',country:'us',enabled:true}:null));
 $('#niche-title').textContent=niche?trUI('Editar nicho'):trUI('Nuevo nicho');
 $('#niche-name').value=values.name;$('#niche-description').value=values.description;
 $('#niche-language').value=values.language;$('#niche-country').value=values.country;
 $('#niche-github').value=values.githubRepos;$('#niche-discourse').value=values.discourseFeeds;
 $('#niche-communities').hidden=!signalsData.sources.github_issues&&!signalsData.sources.discourse;
 $('#niche-communities').open=Boolean(values.githubRepos||values.discourseFeeds);
 $('#niche-hosts').textContent=`${trUI("Categorías o etiquetas públicas de")} `+signalsData.discourseHosts.join(', ')+'.';
 $('#niche-guided').open=false;$('#niche-task').value='';$('#niche-site-result').textContent='';
 $('#niche-app-terms').value=values.appStoreTerms;$('#niche-hn').value=values.hnQueries;$('#niche-reddit').value=values.redditQueries;
 // A process from before Stack Exchange was a source would drop these queries without a word: the field waits for a restart.
 const stackOff=signalsData.stackOutdated===true;
 $('#niche-stack').value=stackOff?'':values.stackQueries;$('#niche-stack').disabled=stackOff;
 $('#niche-stack-help').textContent=stackOff?trUI('Reinicia Assay para guardar consultas de Stack Exchange.'):STACK_QUERY_HELP;$('#niche-web').value=values.webQueries;
 $('#niche-app-ids').value=values.appStoreIds;$('#niche-advanced').open=Boolean(values.appStoreIds);
 $('#niche-enabled').checked=values.enabled;
 updateNichePlan();
 $('#niche-error').hidden=true;$('#niche-submit').disabled=false;
 // Deleting lives in the editor of an existing niche, not in its row; it waits while a job runs.
 const remove=$('#niche-delete-open');remove.hidden=!niche;remove.disabled=signalsData.running===true;
 $('#niche-delete-busy').hidden=!(niche&&signalsData.running===true);
 openDialog('niche-dialog');
}
function openNicheDelete(id){
 const niche=signalsData?.niches.find(item=>item.id===id);if(!niche)return;
 nicheDeleting={id:niche.id};
 $('#niche-delete-name').textContent=`«${nicheFormValues(niche).name||niche.id}»`;
 const stats=signalsData.nicheStats[id];
 $('#niche-delete-impact').textContent=stats?`${integer(stats.items)} ${trUI("entradas ·")} ${integer(stats.signals)} ${trUI("señales ·")} ${integer(stats.problems)} ${trUI("problemas. Para conservarlos, desactiva el nicho.")}`:trUI('Para conservar el historial, desactiva el nicho.');
 $('#niche-delete-error').hidden=true;$('#niche-delete-submit').disabled=false;
 openDialog('niche-delete-dialog');
}
/** `source` is the stage that proposed the query: the lab, or the answer of the neighbourhood. One dialog serves both. */
async function openQueryDialog(opportunityId,index,source='lab'){
 const o=readOpportunity(opportunityId);if(!o)return;
 const query=suggestedQueries(o,source)[Number(index)];if(!query)return;
 if(!signalsData)await loadSignals();
 if(!signalsData){toast(signalReadError()||trUI('No se pudieron cargar los nichos.'),true);return;}
 if(!signalsData.niches.length){toast(trUI('Crea un nicho en Señales antes de añadir consultas.'),true);return;}
 queryTarget={opportunityId};
 $('#query-text').value=query;
 $('#query-niche').innerHTML=signalsData.niches.map(niche=>`<option value="${esc(niche.id)}" ${niche.id===o.nicheId?'selected':''}>${esc(nicheFormValues(niche).name||niche.id)}</option>`).join('');
 // A process from before Stack Exchange was a source would drop the query and answer as if it had saved it: the option waits for a restart.
 $('#query-field').innerHTML=QUERY_FIELD_OPTIONS.filter(([value])=>value!=='stackQueries'||signalsData.stackOutdated!==true).map(([value,label])=>`<option value="${esc(value)}">${esc(label)}</option>`).join('');
 $('#query-error').hidden=true;$('#query-submit').disabled=false;
 updateQueryPlan();
 openDialog('query-dialog');
}
function updateQueryPlan(){
 const niche=signalsData?.niches.find(item=>item.id===$('#query-niche').value);
 $('#query-plan').textContent=nicheSchedule(signalsData,niche,$('#query-field').value);
}
$('#query-niche').addEventListener('change',updateQueryPlan);
$('#query-field').addEventListener('change',updateQueryPlan);
$('#niche-form').addEventListener('submit',async event=>{
 event.preventDefault();const editing=nicheEditing;
 if(!editing||busy.has('signals:niche-save'))return;
 const data=new FormData(event.currentTarget),field=name=>String(data.get(name)??'');
 const input=nicheInput({name:field('name'),description:field('description'),language:field('language'),country:field('country'),githubRepos:signalsData.sources.github_issues?field('githubRepos'):undefined,discourseFeeds:signalsData.sources.discourse?field('discourseFeeds'):undefined,appStoreTerms:field('appStoreTerms'),hnQueries:field('hnQueries'),stackQueries:signalsData?.stackOutdated===true?undefined:field('stackQueries'),redditQueries:field('redditQueries'),webQueries:field('webQueries'),appStoreIds:field('appStoreIds'),enabled:data.get('enabled')==='on'},editing.id);
 if(input.error){showFormError('niche',input.error);return;}
 if(input.body.discourseFeeds?.some(link=>!signalsData.discourseHosts.includes(new URL(link).hostname))){
  $('#niche-communities').open=true;showFormError('niche',trUI('Elige un foro de la lista de Discourse.'));$('#niche-discourse').focus();return;
 }
 busy.add('signals:niche-save');$('#niche-submit').disabled=true;$('#niche-error').hidden=true;
 try{
  await signalsPost('/api/signals/niches',input.body);
  if(nicheEditing===editing)closeDialog('niche-dialog');
  toast(editing.id?trUI('Nicho guardado.'):trUI('Nicho creado.'));
 }catch(error){if(nicheEditing===editing)showFormError('niche',error.message);else toast(error.message,true);}
 finally{busy.delete('signals:niche-save');$('#niche-submit').disabled=false;}
});
$('#niche-dialog').addEventListener('close',()=>{nicheEditing=null;});
$('#niche-delete-open').addEventListener('click',()=>{const id=nicheEditing?.id;if(!id)return;closeDialog('niche-dialog');openNicheDelete(id);});
$('#niche-delete-form').addEventListener('submit',async event=>{
 event.preventDefault();const deleting=nicheDeleting;
 if(!deleting||busy.has('signals:niche-delete'))return;
 busy.add('signals:niche-delete');$('#niche-delete-submit').disabled=true;$('#niche-delete-error').hidden=true;
 try{
  await signalsPost(`/api/signals/niches/${encodeURIComponent(deleting.id)}/delete`,{});
  if(nicheDeleting===deleting)closeDialog('niche-delete-dialog');
  // The row and its button are gone: the focus stays in the panel of niches.
  if(focusLost())focusKeyed('niche-new');
  toast(trUI('Nicho borrado.'));
 }catch(error){if(nicheDeleting===deleting)showFormError('niche-delete',error.message);else toast(error.message,true);}
 finally{busy.delete('signals:niche-delete');$('#niche-delete-submit').disabled=false;}
});
$('#niche-delete-dialog').addEventListener('close',()=>{nicheDeleting=null;});
$('#query-form').addEventListener('submit',async event=>{
 event.preventDefault();const target=queryTarget;
 if(!target||!signalsData||busy.has('signals:query'))return;
 const data=new FormData(event.currentTarget);
 const niche=signalsData.niches.find(item=>item.id===String(data.get('nicheId')??''));
 const field=String(data.get('field')??'');
 if(field==='stackQueries'&&signalsData.stackOutdated===true){showFormError('query',trUI('Reinicia Assay para guardar consultas de Stack Exchange.'));return;}
 const input=queryAddition(niche,field,String(data.get('query')??''));
 if(input.error){showFormError('query',input.error);return;}
 busy.add('signals:query');$('#query-submit').disabled=true;$('#query-error').hidden=true;
 try{
  await signalsPost('/api/signals/niches',input.body);
  if(queryTarget===target)closeDialog('query-dialog');
  toast(`${trUI("Consulta añadida a «")}${nicheFormValues(niche).name||niche.id}». ${nicheSchedule(signalsData,niche,field)}`);
 }catch(error){if(queryTarget===target)showFormError('query',error.message);else toast(error.message,true);}
 finally{busy.delete('signals:query');$('#query-submit').disabled=false;}
});
$('#query-dialog').addEventListener('close',()=>{queryTarget=null;});
function updateReservationDecision(){
 const decision=$('#reservation-decision').value,charge=decision==='charge';
 $('#reservation-cost-label').hidden=$('#reservation-cost').disabled=$('#reservation-cost').hidden=!charge;
 $('#reservation-cost-help').textContent=charge?trUI('Introduce el importe verificado con el proveedor.'):
  decision==='none'?trUI('Quedará registrado un cargo confirmado de 0 USD.'):trUI('El saldo volverá a estar disponible. El posible cargo seguirá pendiente de conciliación.');
 $('#reservation-submit').textContent=charge?trUI('Registrar importe'):decision==='none'?trUI('Confirmar 0 USD'):trUI('Liberar sin confirmar');
 $('#reservation-error').hidden=true;
}
$('#reservation-decision').addEventListener('change',updateReservationDecision);
$('#reservation-form').addEventListener('submit',async event=>{
 event.preventDefault();const releasing=reservationReleasing;
 if(!releasing||busy.has('reservation'))return;
 const data=new FormData(event.currentTarget),reason=String(data.get('reason')??'').trim();
 if(reason.length<3||reason.length>500){showFormError('reservation',trUI('Escribe el motivo, entre 3 y 500 caracteres.'));return;}
 const decision=String(data.get('decision')??'charge');
 if(!['charge','none','release'].includes(decision)||(releasing.released&&decision==='release')){showFormError('reservation',trUI('Elige un resultado válido.'));return;}
 const measured=String(data.get('actualUsd')??'').trim(),actualUsd=decision==='none'?0:Number(measured.replace(',','.'));
 if(decision==='charge'&&(!/^\d+(?:[.,]\d{1,6})?$/.test(measured)||!Number.isFinite(actualUsd)||actualUsd<=0)){
  showFormError('reservation',trUI('Indica un cargo mayor que cero con hasta seis decimales, o elige «Sin cargo confirmado».'));return;
 }
 const reconciliation=decision!=='release';
 busy.add('reservation');$('#reservation-submit').disabled=true;$('#reservation-error').hidden=true;
 try{
  const updated=await api(`/api/budget/reservations/${encodeURIComponent(releasing.id)}/${reconciliation?'reconcile':'release'}${viewReads?'?brief=1':''}`,{method:'POST',body:{reason,...(reconciliation?{actualUsd}:{})}});
  cohortResult=null;
  if(viewReads)await refresh({force:true});
  else {controlVersion++;applySnapshot(updated,{force:true});}
  if(reservationReleasing===releasing)closeDialog('reservation-dialog');
  // The released line is gone: the focus goes to the heading of its section, or of the deposit when it was the last one.
  if(currentView==='budget'&&focusLost()&&!focusKeyed('uncertain-title'))focusKeyed('deposits-title');
  toast(reconciliation?trUI('Cargo registrado.'):trUI('Reserva liberada. El cargo sigue sin confirmar.'));
 }catch(error){if(reservationReleasing===releasing)showFormError('reservation',error.message);else toast(error.message,true);}
 finally{busy.delete('reservation');$('#reservation-submit').disabled=false;}
});
$('#reservation-dialog').addEventListener('close',()=>{reservationReleasing=null;});

function openPrototype(id) {
 const opportunity=readOpportunity(id);
 const url=safeURL(opportunity?.prototype?.url,{prototype:true});
 if(!url){toast(trUI('Prototipo no disponible.'),true);return;}
 $('#prototype-title').textContent=opportunity.title||trUI('Prototipo');
 $('#prototype-frame').src=url;
 $('#prototype-link').href=url;
 openDialog('prototype-dialog');
}

$('.skip-link')?.addEventListener('click',event=>{event.preventDefault();$('#main').focus({preventScroll:true});});

document.addEventListener('click',event=>{
 // A row of Nichos opens its editor from anywhere but its own controls; the name is the button for the keyboard.
 const button=event.target.closest('button,a[data-action],a[data-view],a[data-opportunity-choice]');
 if(!button||button.disabled)return;
 const displayed=button.closest?.('[data-opportunity-card]');
 if(displayed?.dataset?.caseVersion&&displayed.dataset.caseVersion!==readOpportunity(displayed.dataset.opportunityCard)?.caseVersion){
  event.preventDefault();
  renderView();
  toast(trUI('La ficha cambió. Revisa los cambios antes de continuar.'),true);
  return;
 }
 if(button.dataset.markRead){
  const marks=$$('[data-mark-read]');
  const index=marks.indexOf(button);
  const next=marks[index+1]??marks[index-1];
  readCase(button.dataset.markRead,button.dataset.version);
  renderView();
  if(next&&focusKeyed(next.dataset.focusKey))document.activeElement?.scrollIntoView?.({block:'nearest'});
  else focusKeyed('changes');
  return;
 }
 if(button.dataset.view){
  if(button.tagName==='A'&&(event.metaKey||event.ctrlKey||event.shiftKey||event.altKey||event.button!==0))return;
  event.preventDefault();
  const href=button.getAttribute?.('href');
  if(button.dataset.openOpportunity&&href?.startsWith('#opportunities/case/')){
   rememberSignals(button);
   if(location.hash===href)applyRoute();else location.hash=href;
   return;
  }
  if(button.id==='sim-day')activityDate=null;
  if(button.dataset.view==='residents'&&button.dataset.metric)residentQuery='';
  if(button.dataset.view==='opportunities'&&button.dataset.metric){
   opportunityStatusFilter='active';opportunityOriginFilter='synthetic';opportunityStageFilter='all';opportunityQuery='';opportunityShowLow=true;opportunityPageOffset=0;
  }
  if(button.dataset.reviewOpen){reviewId=button.dataset.reviewOpen;reviewIndex=Math.max(0,opportunityList().shown.findIndex(item=>item.id===reviewId));opportunityPageOffset=reviewIndex;}
  if(button.dataset.view==='opportunities'&&button.dataset.openOpportunity){
   const card=snapshot?.world.opportunities.find(item=>item.id===button.dataset.openOpportunity);
   if(card){opportunityQuery='';opportunityStageFilter='all';opportunityStatusFilter=card.status==='dismissed'?'resolved':'active';opportunityOriginFilter='all';if(opportunityPriority(card)==='low')opportunityShowLow=true;pendingOpportunityFocus=card.id;}
  }
  navigate(button.dataset.view,button.dataset.section);
 }
 else if(button.dataset.resident)openResident(button.dataset.resident,button);
 else if(button.dataset.opportunityChoice){
  if(event.metaKey||event.ctrlKey||event.shiftKey||event.altKey||event.button!==0)return;
  event.preventDefault();
  selectOpportunity(button.dataset.opportunityChoice,event.detail>0);
 }
 else if(button.dataset.opportunityTab)setOpportunityPane(button.dataset.opportunityTab,event.detail>0);
 else if(button.dataset.closeDialog)closeDialog(button.dataset.closeDialog);
 else if(button.dataset.reviewDismiss)openOpportunityReview(button.dataset.reviewDismiss,'dismiss');
 else if(button.dataset.reviewReopen)openOpportunityReview(button.dataset.reviewReopen,'reopen');
 else if(button.dataset.interviewDecision)openInterviewDecision(button.dataset.interviewDecision);
 else if(button.dataset.research)void runOpportunity(button.dataset.research,'research');
 else if(button.dataset.ideaRoute||button.dataset.prototypeTest)void saveStageChoice(button);
 else if(button.dataset.prototype)void runOpportunity(button.dataset.prototype,'prototype');
 else if(button.dataset.idea)void runOpportunity(button.dataset.idea,'idea');
 else if(button.dataset.lab)void runOpportunity(button.dataset.lab,'lab');
 else if(button.dataset.keep)void keepOpportunity(button.dataset.keep);
 else if(button.dataset.neighborhood)void runOpportunity(button.dataset.neighborhood,'neighborhood');
 else if(button.dataset.addQuery)void openQueryDialog(button.dataset.addQuery,button.dataset.queryIndex,button.dataset.querySource);
 else if(button.dataset.releaseSignal)void signalsTask('signals:requeue',async()=>{
  await signalsPost('/api/signals/requeue',{signalId:button.dataset.releaseSignal});
  toast(trUI('Señal recuperada para la próxima agrupación.'));
 });
 else if(button.dataset.clusterPromote)void promoteCluster(button.dataset.clusterPromote);
 else if(button.dataset.clusterChoice)selectSignalCluster(button.dataset.clusterChoice);
 else if(button.dataset.compareQuote){
  const target=$$('.signal-case .signal-quote').find(quote=>quote.dataset.focusKey===`cluster-quote:${signalsState.clusterId}:${button.dataset.compareQuote}`);
  if(!target)return;
  const fold=target.closest('details');
  if(fold)fold.open=true;
  target.focus({preventScroll:true});
  target.scrollIntoView({block:'center'});
 }
 else if(button.dataset.clearSignalFilters){
  Object.assign(signalsState,{heldRun:'',threshold:'',query:'',niche:''});
  setClusterFilter(signalsState.clusterFilter);
 }
 else if(button.dataset.heldRun){
  Object.assign(signalsState,{heldRun:button.dataset.heldRun,threshold:'',query:'',niche:''});
  setClusterFilter('all');
 }
 else if(button.dataset.clusterFilter){
  const menu=button.closest?.('details.cluster-stage');
  if(menu){
   menu.open=false;
   if(button.dataset.clusterFilter===signalsState.clusterFilter){focusKeyed('cluster-filter');return;}
  }
  setClusterFilter(button.dataset.clusterFilter);
 }
 else if(button.dataset.listPage!==undefined){
  const offset=Number(button.dataset.pageOffset);
  if(Number.isSafeInteger(offset)&&offset>=0){
   if(button.dataset.listPage==='loose'){
    signalsState.looseOffset=offset;
    renderView();
    void loadSignals().then(()=>{if(currentView==='signals')focusKeyed('loose-signals');});
   }
   else if(button.dataset.listPage==='signals')void setClusterPage(offset);
   else if(button.dataset.listPage==='niches')setNichePage(offset);
   else if(button.dataset.listPage==='opportunities')setOpportunityPage(offset);
   else if(button.dataset.listPage==='usage')setUsagePage(offset);
  }
 }
 else if(button.dataset.clusterReload){problemErrors.delete(button.dataset.clusterReload);loadProblemDetail(button.dataset.clusterReload);renderView();}
 else if(button.dataset.clusterQuotesMore)void loadMoreProblemQuotes(button.dataset.clusterQuotesMore);
 else if(button.dataset.opportunityReload){opportunityErrors.delete(button.dataset.opportunityReload);loadOpportunityDetail(button.dataset.opportunityReload);renderView();}
 else if(button.dataset.signalsPanel)setSignalsPanel(button.dataset.signalsPanel);
 else if(button.dataset.natureAuto)void saveClusterNature(button.dataset.natureAuto,true);
 else if(button.dataset.natureSave)void saveClusterNature(button.dataset.natureSave);
 else if(button.dataset.mergeUndo)void undoMerge(button.dataset.mergeUndo);
 else if(button.dataset.nicheToggle)void toggleNiche(button.dataset.nicheToggle);
 else if(button.dataset.nicheCases){
  const {nicheCases:niche,scope}=button.dataset;
  if(scope==='active'){
   clearTimeout(opportunitySearchTimer);
   opportunityOriginFilter='real';opportunityStatusFilter='active';opportunityStageFilter='all';
   opportunityQuery='nicho:'+niche;opportunityShowLow=true;opportunityPageOffset=0;opportunityQueueOpen=true;reviewId=null;
   navigate('opportunities');
  }else{
   Object.assign(signalsState,{niche,threshold:['needs','ready'].includes(scope)?scope:'',clusterFilter:'all',heldRun:'',looseOffset:0,pageOffset:0,query:'',clusterId:null,clusterDetailOpen:false,panel:null});
   navigate('signals');
  }
 }
 else if(button.dataset.nicheEdit)openNicheDialog(button.dataset.nicheEdit);
 else if(button.dataset.nicheDelete)openNicheDelete(button.dataset.nicheDelete);
 else if(button.dataset.releaseReservation)openReservationRelease(button.dataset.releaseReservation);
 else if(button.dataset.preview)openPrototype(button.dataset.preview);
 else if(button.dataset.eventFilter){navigate('conversations',button.dataset.eventFilter==='conversations'?'talks':'all');}
 else switch(button.dataset.action){
  case 'cohort':void loadCohort();break;
  case 'settings':openSettings(button.dataset.settingsFocus);break;
  case 'map-mode':toggleMap();break;
  case 'intervene':openIntervention();break;
  case 'resident-intervention':{const target=selectedResident;closeResident();openIntervention(target);break;}
  case 'close-resident':closeResident();break;
  case 'resident-reload':if(selectedResident){void loadResident(selectedResident);renderResident();}break;
  case 'pause':void control({action:'pause'});break;
  case 'resume':void control({action:'resume'});break;
  case 'toggle-mode':void toggleMode();break;
  case 'refresh':void refresh({force:true});break;
  case 'signals-run':void startSignalsRun();break;
  case 'signals-repeat-daily':void startSignalsRun(false,true);break;
  case 'signals-cancel-run':signalsState.confirmRun=null;renderView();focusKeyed('signals-run');break;
  case 'signals-resume-research':void setDailyResearch({resumeResearch:true});break;
  case 'signals-analyze':void analyzePending();break;
  case 'signals-reclassify':void startReclassification('pending',button.dataset.planToken);break;
  case 'signals-reclassify-stale':void startReclassification('stale',button.dataset.planToken);break;
  case 'signals-reclassify-all':void startReclassification('all',button.dataset.planToken);break;
  case 'signals-open-reclassify':openReclassifyMenu();break;
  case 'signals-merge':void startMerge();break;
  case 'niche-defaults':void applyNicheDefaults();break;
  case 'opportunities-open-filters':{
   const filters=$('.mesa-filters',$('#view-content'));
   if(filters)filters.open=true;
   focusKeyed('opportunity-filters');break;
  }
  case 'opportunities-reset-filters':
   opportunityStatusFilter='active';opportunityOriginFilter='all';opportunityStageFilter='all';opportunityShowLow=false;
   applyOpportunityFilters();focusKeyed('opportunity-filters');break;
  case 'opportunities-retry-search':caseMatches=null;renderView();break;
  case 'opportunities-clear-search':replaceCaseRoute();opportunityQuery='';opportunityPageOffset=0;renderView();focusKeyed('mesa-query');break;
  case 'opportunities-queue':opportunityQueueOpen=!opportunityQueueOpen;renderView();break;
  case 'review-next':reviewStep(1,event.detail>0);break;
  case 'review-prev':reviewStep(-1,event.detail>0);break;
  case 'see-hypotheses':setOpportunityPane('idea',true);break;
  case 'see-research':setOpportunityPane('research',true);break;
  case 'review-investigate':reviewInvestigate(button.dataset.researchTarget,true);break;
  case 'research-quote-retry':if(reviewConfirm===button.dataset.researchTarget){void loadResearchQuote(reviewConfirm);focusKeyed('research:confirm-note');}break;
  case 'review-cancel':reviewCancel();break;
  case 'activity-refresh':activityDate=null;timeline=null;renderView();break;
  case 'activity-more':{
   if(timeline){void loadActivity({append:timeline.entries.length>0});renderView();break;}
   const previous=activityLimit;activityLimit+=ACTIVITY_PAGE_SIZE;renderView();
   focusActivity(previous);break;
  }
  case 'signals-reload':void loadSignals();break;
  case 'signal-back':closeSignalCluster();break;
  case 'signals-retry-errors':void retrySignalErrors();break;
  case 'signals-retry-classification':void retryClassification();break;
  case 'niche-new':openNicheDialog();break;
 }
});
document.addEventListener('click',event=>{const person=event.target.closest('.map-person');if(person)openResident(person.dataset.resident,person);});
document.addEventListener('click',event=>{
 const panel=$('#connection-panel');
 if(panel.open&&!event.target.closest?.('#connection-panel'))panel.open=false;
});
// A click outside a folded menu closes it; so does Escape, which returns the focus to its summary.
document.addEventListener('click',event=>{
 const action=event.target.closest?.('button')?.dataset;
 if(action?.opensMenu||action?.action==='opportunities-open-filters')return;
 closeMenus(event.target.closest?.('details.menu')||event.target.closest?.('.mesa-filters')||null);
});
// WebKit can focus the page landmark before delivering the tap on a button in the menu.
document.addEventListener('focusin',event=>{
 if(currentView==='signals'&&event.target.id!=='main')closeMenus(event.target.closest?.('details.menu')||null);
});
function closeCompactOpportunityQueue(target){
 if(currentView!=='opportunities'||!opportunityQueueOpen||target.id==='main'||target.closest?.('.mesa-queue')||!$('.mesa-queue-toggle')?.getClientRects?.().length)return;
 opportunityQueueOpen=false;renderView();
}
document.addEventListener('click',event=>closeCompactOpportunityQueue(event.target));
document.addEventListener('focusin',event=>{
 if(currentView!=='opportunities'||event.target.id==='main')return;
 if(!event.target.closest?.('.mesa-filters')){
  const filters=$('.mesa-filters[open]',$('#view-content'));
  if(filters)filters.open=false;
 }
 closeCompactOpportunityQueue(event.target);
});
function moveClusterStageFocus(event){
 if(!['ArrowDown','ArrowUp','Home','End'].includes(event.key))return false;
 const menu=event.target.closest?.('details.cluster-stage');
 if(!menu)return false;
 const options=$$('[data-cluster-filter]',menu),index=options.indexOf(event.target);
 if(!options.length||(!menu.open&&(event.key==='Home'||event.key==='End')))return false;
 const next={
  ArrowDown:index<0?options.findIndex(option=>option.dataset.clusterFilter===signalsState.clusterFilter):(index+1)%options.length,
  ArrowUp:index<0?options.length-1:(index+options.length-1)%options.length,
  Home:0,End:options.length-1,
 }[event.key];
 event.preventDefault();
 if(!menu.open){menu.open=true;fitSignalsMenu();}
 (options[next]??options[0]).focus();
 return true;
}
document.addEventListener('keydown',event=>{
 if(moveClusterStageFocus(event))return;
 if(event.key==='Tab'&&currentView==='signals'&&signalsState.panel==='manual'&&!event.target.closest?.('dialog')){
  const panel=$('#signals-side-panel');
  if(panel){
   const controls=$$('button, input, textarea, select, a[href], summary',panel).filter(el=>!el.disabled&&el.getClientRects().length);
   const from=event.shiftKey?controls[0]:controls.at(-1),to=event.shiftKey?controls.at(-1):controls[0];
   if(to&&(!panel.contains(event.target)||document.activeElement===from)){event.preventDefault();to.focus();return;}
  }
 }
 if(currentView==='opportunities'){
  const tab=event.target.closest?.('[data-opportunity-tab]');
  if(tab?.dataset?.opportunityTab){
   const tabs=Object.keys(MESA_PANES),i=tabs.indexOf(tab.dataset.opportunityTab);
   const pane={ArrowLeft:tabs[(i+tabs.length-1)%tabs.length],ArrowRight:tabs[(i+1)%tabs.length],Home:tabs[0],End:tabs.at(-1)}[event.key];
   if(pane){event.preventDefault();setOpportunityPane(pane);return;}
  }
  if(event.key==='Escape'&&opportunityQueueOpen&&event.target.closest?.('.mesa-queue')&&!event.target.closest?.('.mesa-filters[open]')&&$('.mesa-queue-toggle')?.getClientRects?.().length){
   event.preventDefault();opportunityQueueOpen=false;renderView();focusKeyed('mesa-queue-toggle');return;
  }
  if(event.target.id==='mesa-query'&&event.key==='ArrowDown'){
   event.preventDefault();clearTimeout(opportunitySearchTimer);opportunityQuery=event.target.value.slice(0,200);opportunityPageOffset=0;opportunityQueueOpen=true;renderView();
   focusSearchResult('first');
   return;
  }
 }
 if(event.key==='Escape'&&!selectedResident){
  if(currentView==='signals'&&signalsState.panel==='manual'&&!event.target.closest?.('dialog')){
   event.preventDefault();setSignalsPanel('close');return;
  }
  const menu=event.target.closest?.('details.menu[open], #connection-panel[open]')||event.target.closest?.('details.mesa-filters[open]');
  if(menu){event.preventDefault();menu.querySelector('summary')?.focus({preventScroll:true});menu.open=false;}
  else if(currentView==='signals'&&compactScreen()&&event.target.closest?.('[data-signal-case]')){event.preventDefault();closeSignalCluster();}
  else if(currentView==='opportunities'&&!reviewActive()&&event.target.closest?.('.action')&&reviewCancel())event.preventDefault();
 }
 if(event.target.matches('.map-person')&&['Enter',' '].includes(event.key)){event.preventDefault();openResident(event.target.dataset.resident,event.target);}
 if(selectedResident){
  if(event.key==='Escape'){event.preventDefault();closeResident();}
  if(event.key==='Tab'){const focusable=$$('button,a[href],input,select,textarea,[tabindex="0"]',$('#resident-drawer')).filter(el=>!el.disabled);const first=focusable[0],last=focusable.at(-1);if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}}
 }
});
// Shortcuts of the review. Only in that route, never while typing or with a dialog open, and never with a modifier:
// a screen reader in browse mode keeps these letters for itself, and every action also has its button.
document.addEventListener('keydown',event=>{
 if(!reviewActive()||!snapshot||event.defaultPrevented||event.metaKey||event.ctrlKey||event.altKey)return;
 if(selectedResident||$$('dialog').some(dialog=>dialog.open))return;
 const target=event.target;
 if(target?.matches?.('input,textarea,select,[contenteditable=""],[contenteditable="true"]'))return;
 const key=typeof event.key==='string'?event.key.toLowerCase():'';
 if(/^[jkicd]$/.test(key)&&!target?.closest?.('.review'))return;
 if(key==='escape'){event.preventDefault();if(!reviewCancel())navigate('opportunities','list');}
 else if(key==='j'){event.preventDefault();reviewStep(1);}
 else if(key==='k'){event.preventDefault();reviewStep(-1);}
 else if(key==='i'){event.preventDefault();reviewInvestigate();}
 else if(key==='c'){
  const trigger=$('.mesa-case [data-contrast-open="contrast"]');
  if(trigger&&!trigger.disabled){event.preventDefault();trigger.click?.();}
 }
 else if(key==='d'){const o=reviewCurrent();if(o?.eligibility?.canDismiss){event.preventDefault();openOpportunityReview(o.id,'dismiss');}}
});
$('#drawer-backdrop').addEventListener('click',closeResident);
$('#speed-select').addEventListener('change',event=>void control({action:'speed',speed:Number(event.target.value)}));
$('#view-content').addEventListener('change',event=>{
 const target=event.target,data=target.dataset||{};
 if(target.id==='signals-reclassify-inactive'||target.id==='signals-reclassify-confirm'){
  if(target.id==='signals-reclassify-inactive')$('#signals-reclassify-confirm').checked=false;
  updateClassificationScope();
  return;
 }
 if(target.id==='cohort-since'){cohortSince=target.value;cohortResult=null;renderView();return;}
 if(['usage-cycle','usage-phase','usage-mode'].includes(target.id)){usageFilters[target.id.slice(6)]=target.value;usagePageOffset=0;renderView();return;}
 if(target.id==='niche-sort'){nicheSort=target.value;nichePageOffset=0;renderView();}
 else if(target.id==='niche-days'){nicheDays=Number(target.value);nichePageOffset=0;renderView();}
 else if(target.id==='activity-day'){activityDate=target.value;activityLimit=ACTIVITY_PAGE_SIZE;if(timeline)void loadActivity();renderView();}
 else if(target.id==='opportunity-status'){
  opportunityStatusFilter=Object.hasOwn(OPPORTUNITY_STATUSES,target.value)?target.value:'active';
  if(!allowedStage(opportunityStageFilter))opportunityStageFilter='all';
  const filters=target.closest?.('.mesa-filters');
  if(filters)filters.open=false;
  applyOpportunityFilters();
  focusKeyed('opportunity-filters');
 }else if(target.id==='opportunity-stage'){
  opportunityStageFilter=Object.hasOwn(STAGE_FILTERS,target.value)&&allowedStage(target.value)?target.value:'all';
  applyOpportunityFilters();
 }else if(target.id==='opportunity-origin'){
  opportunityOriginFilter=Object.hasOwn(OPPORTUNITY_ORIGINS,target.value)?target.value:'all';
  applyOpportunityFilters();
 }else if(target.id==='opportunity-low'){
  opportunityShowLow=target.checked;applyOpportunityFilters();
 }
 else if(data.runSource)toggleRunSource(data.runSource,target.checked);
 else if(data.scheduleSource)void toggleScheduleSource(data.scheduleSource,target.checked);
 else if(data.weeklyNiche)void toggleWeeklyNiche(data.weeklyNiche,target.checked);
 else if(data.nicheSwitch)void toggleNiche(data.nicheSwitch);
 else if(data.runNiche)toggleRunNiche(data.runNiche,target.checked);
 else if(target.id==='signal-auto-research'){signalsState.autoResearch=Number(target.value)||0;renderView();}
 else if(target.id==='signal-schedule')void setSchedule(target.checked);
 else if(target.id==='signal-daily-research')void setDailyResearch({dailyResearch:Number(target.value)});
 else if(target.id==='signal-weekly')void setWeekly(target.checked);
 else if(target.id==='manual-niche'){signalsState.manual.nicheId=target.value;clearManualFeedback();}
 else if('nicheRetire' in data){signalsState.retireDefaults=target.checked===true;renderView();}
 else if(data.natureSelect)setNatureDraft(data.natureSelect,{nature:target.value});
 else if(data.natureSolver)setNatureDraft(data.natureSolver,{solver:target.value||null});
 else if(data.natureCaptive)setNatureDraft(data.natureCaptive,{captive:target.checked===true});
});
$('#view-content').addEventListener('submit',event=>{
 if(event.target.id==='signals-run-confirm'){event.preventDefault();void confirmSignalsRun();return;}
 if(event.target.id==='mesa-search'){
  event.preventDefault();clearTimeout(opportunitySearchTimer);
  opportunityQuery=$('#mesa-query').value.slice(0,200);opportunityPageOffset=0;opportunityQueueOpen=true;renderView();
  focusSearchResult('open');
  return;
 }
 if(event.target.dataset?.linkSource){
  event.preventDefault();
  const itemId=event.target.dataset.linkSource,url=String(new FormData(event.target).get('url')||'').trim();
  void signalsTask(`link:${itemId}`,async()=>{
   const reply=await signalsPost('/api/signals/manual',{itemId,url});
   toast(reply.message);await refresh({force:true});
  });
  return;
 }
 if(event.target.dataset?.assignSignal){
  event.preventDefault();
  const signalId=event.target.dataset.assignSignal,id=String(new FormData(event.target).get('cluster')||'');
  if(!id)return;
  void signalsTask(`assign:${signalId}`,async()=>{
   const reply=await signalsPost(`/api/signals/clusters/${encodeURIComponent(id)}/assign`,{signalId});
   toast(`${trUI("Señal asignada a «")}${reply.cluster.title}».`);
   if(reply.cluster.opportunityId)await refresh({force:true});
  });
  return;
 }
 if(event.target.id==='cluster-search'){
  Object.assign(signalsState,{looseOffset:0,threshold:'',heldRun:''});
  event.preventDefault();
  const form=new FormData(event.target);
  signalsState.query=String(form.get('q')??'').trim();
  signalsState.niche=String(form.get('niche')??'');
  signalsState.pageOffset=0;signalsState.clusterDetailOpen=false;
  closeMenus();
  renderView();
  focusKeyed('signals:list');
  void loadSignals();
  return;
 }
 if(event.target.id==='manual-signal-form'){event.preventDefault();void submitManualSignal();}
});
$('#view-content').addEventListener('click',event=>{
 if(motionPreference?.matches||event.defaultPrevented||event.target.closest?.('button, a'))return;
 const detail=event.target.closest?.('.assay-row > details > summary')?.parentElement;
 if(!detail?.dataset.evidence?.startsWith('cluster:')||detail.open)return;
 detail.dataset.signalOpeningAt=String(performance.now());
 detail.classList.add('signal-opening');
});
$('#view-content').addEventListener('toggle',event=>{
 const key=event.target.dataset.evidence??'';
 if(!event.target.open&&['run-detail','loose-signals','changes','menu:cluster-stage'].includes(key))scheduleQueueFit();
 if(event.target.open!==true){
  if(key==='menu:more'||key==='reclassify-advanced')updateClassificationScope(true);
  if(key.startsWith('cluster:')&&event.target.classList.contains('signal-opening')){
   event.target.classList.remove('signal-opening');
   event.target.style.removeProperty('--signal-reveal-delay');
   delete event.target.dataset.signalOpeningAt;
  }
  return;
 }
 if(key==='menu:settings'||key==='menu:more'||key==='menu:cluster-stage')fitSignalsMenu();
 else if(key==='reclassify-advanced'){
  // Reveal the confirmation in the menu's own scroll area, leaving the page and the keyboard focus in place.
  const panel=event.target.closest?.('.more-panel');
  if(panel){
   const section=event.target.getBoundingClientRect(),box=panel.getBoundingClientRect();
   panel.scrollTop+=Math.max(0,Math.min(section.top-box.top,section.bottom-box.bottom+8));
  }
 }
 else if(key.startsWith('cluster:'))loadProblemDetail(key.slice('cluster:'.length));
 else if(key.startsWith('opportunity:'))loadOpportunityDetail(key.slice('opportunity:'.length));
},true);
$('#view-content').addEventListener('input',event=>{
 const keep=event.target.dataset?.keepField;
 if(reviewId&&['reason','condition'].includes(keep)){
  keepDrafts.set(reviewId,{caseVersion:event.target.closest?.('[data-opportunity-card]')?.dataset?.caseVersion,...keepDrafts.get(reviewId),[keep]:event.target.value.slice(0,500)});return;
 }
 if(event.target.id==='signal-capture-cap'){signalsState.captureCap=event.target.value;return;}
 // The draft lives in state so a re-render never loses what is being typed.
 if(event.target.id==='manual-text'){signalsState.manual.text=event.target.value;clearManualFeedback();}
 if(event.target.id==='manual-url'){signalsState.manual.url=event.target.value;clearManualFeedback();}
 const scope=event.target.dataset?.nicheSearch;
 if((scope==='run'||scope==='weekly')&&!event.isComposing){
  signalsState.nicheSearch[scope]=event.target.value.slice(0,80);
  renderView();
 }
 if(event.target.id==='mesa-query'&&!event.isComposing){
  pendingOpportunityFocus=null;replaceCaseRoute();
  opportunityQuery=event.target.value.slice(0,200);opportunityPageOffset=0;opportunityQueueOpen=true;
  clearTimeout(opportunitySearchTimer);opportunitySearchTimer=setTimeout(()=>{if(currentView==='opportunities')renderView();},130);
 }
 if(event.target.id==='usage-search'&&!event.isComposing){
  usageFilters.query=event.target.value.slice(0,160);usagePageOffset=0;renderView();
 }
 if(event.target.id==='niche-search'&&!event.isComposing){
  nicheQuery=event.target.value.slice(0,120);nichePageOffset=0;renderView();
 }
 if(event.target.id==='resident-search'){
  residentQuery=event.target.value;
  const start=event.target.selectionStart;
  renderView();
  const input=$('#resident-search');input.focus();input.setSelectionRange(start,start);
 }
});
['life','research','margin'].forEach(id=>$(`#${id}-budget`).addEventListener('input',updateBudgetTotal));

$('#intervention-form').addEventListener('submit',async event=>{
 event.preventDefault();
 const form=event.currentTarget;
 if(busy.has('intervention')||!form.reportValidity())return;
 const data=new FormData(form);
 const body={kind:data.get('kind'),title:String(data.get('title')).trim(),description:String(data.get('description')).trim(),agentIds:data.getAll('agentIds')};
 if(body.title.length<3||!body.description){showFormError('intervention',trUI('Escribe un título de al menos tres caracteres y añade los detalles.'));return;}
 busy.add('intervention');const submit=$('[type="submit"]',form);submit.disabled=true;$('#intervention-error').hidden=true;
 try {await api(viewReads?'/api/interventions?brief=1':'/api/interventions',{method:'POST',body});timeline=null;form.reset();closeDialog('intervention-dialog');toast(trUI('Intervención guardada.'));await refresh({force:true});}
 catch(error){showFormError('intervention',error.message);}
 finally{busy.delete('intervention');submit.disabled=false;}
});
$('#settings-form').addEventListener('submit',async event=>{
 event.preventDefault();const form=event.currentTarget;
 if(busy.has('settings')||!form.reportValidity())return;
 const data=new FormData(form);
 const monthly=data.get('billingMode')==='monthly';
 const billingDay=Number(data.get('billingDay'));
 if(monthly&&(!Number.isInteger(billingDay)||billingDay<1||billingDay>31)){showFormError('settings',trUI('Elige un día de renovación entre el 1 y el 31.'));return;}
 const start=String(data.get('billingCycleStart')||''),end=String(data.get('billingCycleEnd')||'');
 if(Boolean(start)!==Boolean(end)){showFormError('settings',trUI('Indica las dos fechas o deja ambas en blanco.'));return;}
 if(start&&end&&end<=start){showFormError('settings',trUI('El fin debe ser posterior al inicio.'));return;}
 const allocations={life:num(data.get('life')),research:num(data.get('research')),margin:num(data.get('margin'))};
 const assigned=sumAllocations(Object.values(allocations));
 const monthlyLimitUsd=data.get('changeBudgetLimit')==='on'?assigned:num(snapshot.budget.limitUsd,assigned);
 if(assigned>monthlyLimitUsd){
  selectSettingsPane('budget');
  showFormError('settings',`${trUI("Las partidas superan el límite de")} ${usd(monthlyLimitUsd)} ${trUI("USD. Redistribúyelas o marca «Cambiar el límite».")}`);return;
 }
 if(assigned<=0&&!snapshot.connection.localModel){selectSettingsPane('budget');showFormError('settings',trUI('El presupuesto total debe ser mayor que cero.'));return;}
 // The server preserves its own ceiling when omitted, even if another tab changed it.
 const body={settingsRevision:editingSettingsRevision,allocations,...(data.get('changeBudgetLimit')==='on'?{monthlyLimitUsd}:{}),...(monthly?{billingDay}:{billingCycleStart:start||null,billingCycleEnd:end||null}),pilotEnabled:data.get('pilotEnabled')==='on'};
 const apiKey=String(data.get('apiKey')||'').trim();
 if(!snapshot.connection.provider||snapshot.connection.provider==='anthropic')for(const [,name] of MODEL_FIELDS){const selected=data.get(name);if(selected)body[name]=selected;}
 // An empty field keeps what is saved; the server validates the format and answers with a sentence for this form.
 for(const name of ['redditClientId','redditClientSecret']){const value=String(data.get(name)||'').trim();if(value)body[name]=value;}
 if(data.get('redditClear')==='on')body.redditClear=true;
 busy.add('settings');const submit=$('[type="submit"]',form);submit.disabled=true;$('#settings-error').hidden=true;
 try {
  if(apiKey){
   selectSettingsPane('claude');
   const models=modelCatalog.models??await loadModelCatalog();
   if(!$('#settings-dialog').open||$('#api-key').value.trim()!==apiKey)return;
   if(!models){$('#load-models').focus();return;}
   for(const [id,name] of MODEL_FIELDS){
    const field=$('#'+id);
    if(!models.some(model=>model.id===field.value&&model.supported)){
     showFormError('settings',trUI('Selecciona los dos modelos para guardar la clave.'));
     if(!field.disabled)field.focus();
     return;
    }
    body[name]=field.value;
   }
   body.apiKey=apiKey;
  }
  await api(viewReads?'/api/settings?brief=1':'/api/settings',{method:'POST',body});invalidateSignalReads();$('#api-key').value='';$('#reddit-client-id').value='';$('#reddit-client-secret').value='';closeDialog('settings-dialog');toast(trUI('Configuración guardada.'));await refresh({force:true});if(signalsData)void loadSignals();
 }
 catch(error){showFormError('settings',error.message);if(viewReads)void refresh({force:true});}
 finally{busy.delete('settings');submit.disabled=false;}
});
function showFormError(name,message){
 const element=$(`#${name}-error`);element.textContent=message;element.hidden=false;element.scrollIntoView?.({block:'nearest'});
 // The button that sent the form is disabled while its request runs and drops the focus: it gets it back once usable.
 setTimeout(()=>{const dialog=$(`#${name}-dialog`);if(dialog?.open&&focusLost())$('[type="submit"]',dialog)?.focus();},0);
}
// Don't stack previous acknowledgements over the next form or its price.
function dismissAcknowledgements(){
 $$('#toast-region .toast:not(.error)').forEach(item=>item.remove());
}
document.addEventListener('click',dismissAcknowledgements,true);
function toast(message,error=false) {
 dismissAcknowledgements();
 const element=document.createElement('div');element.className=`toast ${error?'error':''}`;
 element.innerHTML=`${icon(error?'info':'check')}<span>${esc(message)}</span>`;
 $('#toast-region').append(element);setTimeout(()=>element.remove(),7000);
}
$$('dialog').forEach(dialog=>dialog.addEventListener('click',event=>{if(event.target===dialog){const r=dialog.getBoundingClientRect();if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)closeDialog(dialog.id);}}));
$('#prototype-dialog').addEventListener('close',()=>$('#prototype-frame').removeAttribute('src'));
document.addEventListener('visibilitychange',()=>{if(!document.hidden){void refresh();pollSignals();}});
async function saveHypothesis(id,body){
 const key='hypotheses:'+id;
 if(busy.has(key))throw new Error(trUI('La ficha se está guardando.'));
 busy.add(key);
 try{
  await api(`/api/opportunities/${encodeURIComponent(id)}/hypotheses`,{method:'POST',body,long:true});
  invalidateSignalReads();
  if(reviewId===id&&currentView==='opportunities'){
   reviewConfirm=null;researchQuote=null;
   opportunityReading.set(id,'idea');replaceCaseRoute(id,'idea');
  }
  await refresh({force:true});
  toast({save:trUI('Hipótesis guardada.'),archive:trUI('Hipótesis archivada.'),restore:trUI('Hipótesis restaurada.'),activate:trUI('Informe seleccionado para generar la idea.')}[body.action]);
 }catch(error){
  if(/cambi|versión/i.test(error.originalMessage||error.message))await refresh({force:true});
  throw error;
 }finally{busy.delete(key);}
}
installBusiness({doc:document,getCard:readOpportunity,notify:toast,save:async(id,body)=>{
 await api(`/api/opportunities/${encodeURIComponent(id)}/business`,{method:'POST',body});
 invalidateSignalReads();
 await refresh({force:true});
 toast(body.remove?trUI('Evaluación eliminada.'):trUI('Evaluación guardada en este equipo.'));
}});
installHypotheses({doc:document,getCard:readOpportunity,getConnection:()=>snapshot.connection,save:saveHypothesis,research:(id,task)=>reviewInvestigate(id,true,task),notify:toast});
bindContrast({api,refresh,toast});
void refresh();
if(currentView==='signals'||currentView==='niches')void loadSignals();
function pollPanel(){
 if(document.hidden)return;
 const idle=snapshot?.world.status==='paused'&&!lastPollError&&!signalsData?.running&&!busy.size
  &&!array(snapshot.system.activeJobs).length;
 // Four ticks at rest. Leave room for timer jitter and the previous request's latency.
 if(!idle||!lastRefresh||Date.now()-lastRefresh>=11500)void refresh();
 pollSignals();
}
setInterval(pollPanel,3000);
