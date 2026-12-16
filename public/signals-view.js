import {trUI,appLocale,language} from './language.js';
/** Pure presentation for real signals, the rows of Oportunidades and the idea, lab and neighbourhood stages. Every external value is escaped here. */
import {icon} from './icons.js';
import {caseHref} from './navigation.js';
import {renderPotential} from './potential.js';
import {distinctOrigins} from './validation.js';
import {nextStep,renderChanges} from './decisions.js';

const ESCAPES={'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'};
const esc=value=>String(value??'').replace(/[&<>"']/g,char=>ESCAPES[char]);
const array=value=>Array.isArray(value)?value:[];
const record=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const records=value=>array(value).filter(record);
const count=value=>{const n=typeof value==='number'?value:NaN;return Number.isFinite(n)&&n>0?Math.floor(n):0;};
// Stored fields may hold anything: only bounded plain text reaches the page.
const INVISIBLE=/(?![\t\n])[\p{Cc}\p{Cf}]/gu;
const text=(value,max=4000)=>typeof value==='string'?value.replace(INVISIBLE,'').trim().slice(0,max).replace(/[\uD800-\uDBFF]$/,'').trimEnd():typeof value==='number'&&Number.isFinite(value)?String(value):'';
const texts=(value,maxItems=30,max=1000)=>array(value).map(item=>text(item,max)).filter(Boolean).slice(0,maxItems);
// Thousands always carry their point: es-ES alone leaves four-digit figures without it.
const INTEGER=new Intl.NumberFormat(appLocale,{useGrouping:'always'});
const integer=value=>INTEGER.format(count(value));
const plural=(value,one,many)=>`${integer(value)} ${count(value)===1?one:many}`;
// Amounts carry two decimals outside Consumo, always in mono and with «USD» behind them.
const USD=new Intl.NumberFormat(appLocale,{minimumFractionDigits:2,maximumFractionDigits:2});
const usd=value=>USD.format(typeof value==='number'&&Number.isFinite(value)&&value>0?value:0);
const amount=value=>`<span class="num">${usd(value)}</span> USD`;
const YEAR=new Intl.DateTimeFormat(appLocale,{year:'numeric',timeZone:'Europe/Madrid'});
const DATE_FORMATS=new Map();
/**
 * The one date format of the panel: day and short month («22 nov»), the year only when it is not the current one
 * («11 nov 2025»), and «, hh:mm» when the time matters («22 nov, 13:56»). `year` keeps it always: the stamp of a
 * quote is a record. `now` fixes the clock the year is read against. '' for anything that is not a date.
 */
export function formatDate(value,{time=false,year=false,now=Date.now()}={}) {
 const date=value instanceof Date?value:typeof value==='number'||(typeof value==='string'&&value)?new Date(value):null;
 if(!date||!Number.isFinite(date.getTime()))return '';
 const withYear=year||!Number.isFinite(now)||YEAR.format(date)!==YEAR.format(now),key=`${time}:${withYear}`;
 if(!DATE_FORMATS.has(key))DATE_FORMATS.set(key,new Intl.DateTimeFormat(appLocale,{day:'numeric',month:'short',...(withYear?{year:'numeric'}:{}),...(time?{hour:'2-digit',minute:'2-digit'}:{}),timeZone:'Europe/Madrid'}));
 return DATE_FORMATS.get(key).format(date).replace(/\./g,'');
}
/** A stored time: a positive number of milliseconds, or nothing. */
const when=(value,options)=>typeof value==='number'&&Number.isFinite(value)&&value>0?formatDate(value,options):'';
const label=(labels,key,fallback)=>typeof key==='string'&&Object.hasOwn(labels,key)?labels[key]:fallback;
const list=(items,tag='ul')=>items.length?`<${tag}>${items.map(item=>`<li>${esc(item)}</li>`).join('')}</${tag}>`:'';
const facts=rows=>{const shown=rows.filter(([,value])=>value);return shown.length?`<dl class="stage-facts">${shown.map(([name,value])=>`<div><dt>${esc(name)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>`:'';};
const disabled=flag=>flag?'disabled':'';
// A label that is followed by a colon loses the punctuation it brought: «Tarde, primer uso.» never reads «.:».
const bare=value=>value.replace(/[\s.:;,]+$/u,'');
// Sentences said together, each with its period. A text of one sentence is a caption and ends without it; several keep theirs.
const sentences=(...parts)=>{const kept=parts.filter(Boolean);return kept.length===1?kept[0].replace(/\.$/u,''):kept.join(' ');};

/** Absolute http(s) address without credentials, or null. Relative and script URLs never become links. */
export function externalURL(value) {
 if(typeof value!=='string'||!value||value.length>4096)return null;
 try{const url=new URL(value);return ['http:','https:'].includes(url.protocol)&&!url.username&&!url.password?url.href:null;}catch{return null;}
}
const externalLink=(url,content)=>`<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${content}${icon('external')}<span class="sr-only"> ${trUI("(se abre en otra pestaña)")}</span></a>`;

// ---- Quotes and origin ------------------------------------------------------

const SOURCES={github_issues:'GitHub Issues',discourse:'Discourse',app_store:'App Store',hacker_news:'Hacker News',web_scout:trUI('Explorador web'),reddit:'Reddit',stack_exchange:'Stack Exchange',manual:trUI('Pegada a mano')};
const VERIFICATIONS={verbatim:trUI('Cita literal'),cited:trUI('Citada por la búsqueda web')};
export const sourceLabel=source=>label(SOURCES,source,trUI('Fuente sin identificar'));

export const isRealSignal=opportunity=>record(opportunity)&&record(opportunity.provenance)&&opportunity.provenance.realSignal===true;

/** Only quotes the server verified against their source count as real quotes. */
export function verifiedQuotes(opportunity) {
 return records(opportunity?.signalEvidence).filter(item=>Object.hasOwn(VERIFICATIONS,item.verification)&&text(item.quote));
}
export const independentOrigins=quotes=>distinctOrigins(quotes.filter(item=>externalURL(item.url)));

export function renderTaskChoices(quotes,selected) {
 return quotes.map((item,index)=>`<div class="task-quote"><label><input type="checkbox" name="taskEvidenceIds" value="${esc(item.id)}"${selected.has(item.id)?' checked':''}><span${item.language==='en'?' lang="en"':''}>«${esc(quoted(item.quote,4000))}»</span></label>${externalLink(externalURL(item.url),esc(sourceLabel(item.source))+' · '+(index+1))}</div>`).join('');
}

export function originLabel(opportunity) {
 return isRealSignal(opportunity)?`${trUI("Señal real ·")} ${plural(opportunity.quoteCount??verifiedQuotes(opportunity).length,trUI('cita'),trUI('citas'))}`:trUI('Simulación');
}
export function renderOriginChip(opportunity,{showCount=true}={}) {
 const real=isRealSignal(opportunity),label=real&&!showCount?trUI('Señal real'):originLabel(opportunity);
 return `<span class="origin-chip ${real?'real':'synthetic'}">${esc(label)}</span>`;
}
export function matchesOrigin(opportunity,filter) {
 return filter==='real'?isRealSignal(opportunity):filter==='synthetic'?!isRealSignal(opportunity):true;
}

/** Quotes keep arriving at a dismissed card; it is never reopened for the owner. */
export function renderNewSignalsNote(opportunity) {
 const total=record(opportunity)&&opportunity.status==='dismissed'?count(opportunity.newSignalsSinceDismissal):0;
 return total?`<p class="panel-note">${plural(total,trUI('señal nueva'),trUI('señales nuevas'))} ${trUI("desde el descarte")}</p>`:'';
}

/**
 * A ficha born as the same problem as one already researched: said once, so the same research is not paid for twice.
 * One born the same as a dismissed one needs nothing here: its reason for dismissal already says it.
 */
export function renderSimilarNote(opportunity) {
 const twin=record(opportunity)&&record(opportunity.similarTo)?opportunity.similarTo:null;
 if(!twin||twin.decision!=='researched'||opportunity.status==='dismissed')return '';
 const reason=text(twin.reason,300);
 return `<p class="panel-note similar">${trUI("Ya investigada en «")}${esc(text(twin.title,160))}».${reason?` <small>${esc(reason)}</small>`:''}</p>`;
}

/**
 * What the screening found about the tools that exist (src/signals/coverage.ts), on an open ficha: the gap they leave,
 * or that they may already solve it. A ficha the screening dismissed needs nothing here: its reason already says it.
 */
export function renderCoverageNote(opportunity) {
 const coverage=record(opportunity)&&opportunity.status!=='dismissed'&&record(opportunity.coverage)?opportunity.coverage:null;
 if(!coverage||!['covered','underserved','uncovered'].includes(coverage.verdict))return '';
 const tools=(Array.isArray(coverage.tools)?coverage.tools:[]).map(tool=>text(tool,60)).filter(Boolean).slice(0,5);
 const named=tools.length<2?tools.join(''):`${tools.slice(0,-1).join(', ')} ${trUI("y")} ${tools.at(-1)}`;
 const gap=text(coverage.gap,200),reason=text(coverage.reason,300);
 const rationale=reason&&reason!==gap?` <small>${esc(reason)}</small>`:'';
 if(coverage.verdict==='covered')return named?`<p class="panel-note coverage"><strong>${coverage.sure===true?trUI('Alternativas que lo cubren'):trUI('Posibles alternativas')}</strong> · ${esc(named)}${rationale}</p>`:'';
 const alternatives=coverage.verdict==='uncovered'?trUI('Sin herramientas conocidas.'):named?`${trUI("Alternativas ·")} ${named}.`:'';
 const finding=gap?`<strong>${trUI("Qué falta")}</strong> · ${esc(gap)}`:'';
 return finding||alternatives||rationale?`<p class="panel-note coverage">${finding}${alternatives?`${finding?' ':''}<small>${esc(alternatives)}</small>`:''}${rationale}</p>`:'';
}

/** Why the next stage after research cannot run yet, or '' when nothing blocks it. */
export function stageBlock(opportunity) {
 if(!record(opportunity)||opportunity.status==='dismissed'||!record(opportunity.research))return '';
 const eligibility=record(opportunity.eligibility)?opportunity.eligibility:{};
 const reason=(can,why)=>eligibility[can]===true?'':trUI(text(eligibility[why],600));
 if(!record(opportunity.idea))return reason('canIdea','ideaBlockedReason');
 return reason('canLab','labBlockedReason')||reason('canPrototype','prototypeBlockedReason');
}

/** A short, stable mark of a stored signal, shown as its registry number. Empty without an id. */
export const registryNumber=id=>typeof id==='string'?text(id,200).replace(/[^a-z0-9]/gi,'').slice(0,6).toUpperCase():'';
/** Where a quote comes from and when it was published, as a stamp. */
// A web citation can carry the page's markdown emphasis; the quote is shown without the asterisks, the stored text stays verbatim.
const quoted=(value,max)=>text(value,max).replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g,'$1');
const stamp=item=>{const date=when(item.publishedAt,{year:true});return `<span class="stamp">${esc(sourceLabel(item.source))}${date?`<time>${esc(date)}</time>`:''}</span>`;};
const registry=item=>{const number=registryNumber(item.id);return number?`<span class="registry"><span class="sr-only">${trUI("Registro")} </span><span aria-hidden="true">${trUI("n.º")} </span>${esc(number)}</span>`:'';};
/** Stamp and registry number as one group of a row's source line: closer to each other than to the counts beside them. */
const provenance=item=>`<span class="provenance">${stamp(item)}${registry(item)}</span>`;
const SOURCE_GRADES={
 app_listing:trUI('Reseña del catálogo'),direct_post:trUI('Publicación directa'),search_excerpt:trUI('Fragmento de búsqueda'),
 manual_link:trUI('Aportación con enlace'),manual_text:trUI('Aportación sin enlace'),
};

export function renderQuote(item,{nicheName='',focusKey='',language=''}={}) {
 if(!record(item))return '';
 const quote=quoted(item.quote,1000);
 if(!quote)return '';
 const url=externalURL(item.url);
 const frequency=label({daily:trUI('Diaria'),weekly:trUI('Semanal'),monthly:trUI('Mensual'),occasional:trUI('Ocasional'),unknown:trUI('¿Con qué frecuencia ocurre?')},item.frequency,'');
 const context=[[trUI('Quién'),text(item.who,200)],[trUI('Herramienta actual'),text(item.currentTool,200)],[trUI('Qué falla'),text(item.failureMode,400)],
  [trUI('Apaño'),text(item.workaround,400)],[item.frequency==='unknown'?trUI('Por preguntar'):trUI('Frecuencia'),frequency]].filter(([,value])=>value);
 const itemId=item.itemId||item.rawItemId;
 const link=!url&&item.source==='manual'&&itemId?`<details class="fold"><summary>${trUI("Vincular fuente")}${icon('chevron')}</summary><form class="run-actions" data-link-source="${esc(itemId)}"><label>${trUI("URL de la declaración")} <input name="url" type="url" maxlength="2000" required placeholder="https://…" data-focus-key="link-source:${esc(itemId)}"></label><button class="button small" type="submit">${trUI("Guardar enlace")}</button></form></details>`:'';
 const lang=item.language||language;
 const grade=label(SOURCE_GRADES,item.sourceGrade,'');
 const meta=[grade||label(VERIFICATIONS,item.verification,trUI('Sin verificar')),text(nicheName,80)].filter(Boolean);
 return `<figure class="signal-quote"${focusKey?` tabindex="-1" data-focus-key="${esc(focusKey)}"`:''}><blockquote${lang==='en'?' lang="en"':''}>«${esc(quote)}»</blockquote>${context.length?`<p class="quote-context">${context.map(([name,value])=>`<span><strong>${name}:</strong> ${esc(value)}</span>`).join(' ')}</p>`:''}<figcaption>${provenance(item)}<span class="quote-origin">${meta.map(value=>`<span>${esc(value)}</span>`).join('')}${url?externalLink(url,item.sourceGrade==='app_listing'||item.source==='app_store'?trUI('Ver ficha de la app'):trUI('Ver fuente')):item.sourceGrade==='manual_text'?'':`<span>${trUI("Sin enlace")}</span>`}</span></figcaption>${link}</figure>`;
}

/** The strongest quote stays visible; the rest open on demand. Without `lead`, the caller already shows the first one. */
export function renderSignalEvidence(opportunity,{lead=true,problem=null}={}) {
 const quotes=verifiedQuotes(opportunity);
 if(!quotes.length)return `<p class="panel-note">${trUI("Esta oportunidad no conserva citas verificadas")}</p>`;
 const key=`quotes:${text(opportunity.id,200)}`,limits=texts(opportunity.limitations,8,400),rest=quotes.slice(1);
 // An old generated caption may predate origin reconciliation. Update the display
 // only when the quoted sample still matches, preserving the original in history.
 const caption=/^Se apoya en (\d+) citas? de \d+ (?:origen independiente|orígenes independientes)(?= \(|\.$)/u.exec(limits[0]||'');
 if(caption){
  const total=Number(caption[1]);
  const origins=problem?.signalCount===total?problem.independentOrigins:quotes.length===total?independentOrigins(quotes):null;
  if(whole(origins)&&origins<=total)limits[0]=limits[0].replace(caption[0],`${trUI("Se apoya en")} ${plural(total,trUI('cita'),trUI('citas'))} ${trUI("de")} ${plural(origins,trUI('origen independiente'),trUI('orígenes independientes'))}`);
 }
 return `<div class="signal-evidence">${lead?renderQuote(quotes[0]):''}${rest.length||limits.length?`<details class="fold quote-details" data-evidence="${esc(key)}"><summary data-focus-key="${esc(key)}:summary">${rest.length?`${trUI("Ver")} ${rest.length===1?trUI('la otra cita'):`${trUI("las otras")} ${rest.length} ${trUI("citas")}`}`:trUI('Límites de esta evidencia')}${icon('chevron')}</summary>${rest.length?`<ol class="quote-list">${rest.map(item=>`<li>${renderQuote(item)}</li>`).join('')}</ol>`:''}${limits.length?`<h4>${trUI("Límites de esta evidencia")}</h4>${list(limits)}`:''}</details>`:''}</div>`;
}
/** How much real evidence a card carries, as text: quotes and the independent origins behind them. */
export function renderEvidenceCounts(opportunity) {
 const quotes=verifiedQuotes(opportunity);
 return `${plural(quotes.length,trUI('cita real'),trUI('citas reales'))} · ${plural(independentOrigins(quotes),trUI('origen independiente'),trUI('orígenes independientes'))}`;
}

/**
 * Distinct linked origins for each sign of demand, with the original number of quotes when available.
 * `source` is the problem, which carries both counts. Nothing when there is neither.
 */
export function renderDemand(source) {
 const requests=count(source?.requestCount),workarounds=count(source?.workaroundCount);
 if(whole(source?.demandCount)&&source.demandCount&&requests&&workarounds)
  return `<span class="demand">${plural(source.demandCount,trUI('origen'),trUI('orígenes'))} ${trUI("con petición o apaño ·")} ${plural(requests,trUI('petición'),trUI('peticiones'))} · ${plural(workarounds,trUI('apaño'),trUI('apaños'))}</span>`;
 if(source?.requestQuotes!==undefined||source?.workaroundQuotes!==undefined){
  const demand=(origins,quotes,action)=>origins?`${plural(origins,trUI('origen'),trUI('orígenes'))} ${action} · ${plural(quotes,trUI('cita'),trUI('citas'))}`:'';
  const lines=[demand(requests,source.requestQuotes,requests===1?trUI('pide una herramienta'):trUI('piden una herramienta')),demand(workarounds,source.workaroundQuotes,workarounds===1?trUI('describe un apaño'):trUI('describen un apaño'))];
  return lines.filter(Boolean).map(line=>`<span class="demand">${line}</span>`).join('');
 }
 const parts=[requests?`${integer(requests)} ${requests===1?trUI('pide'):trUI('piden')} ${trUI("una herramienta")}`:'',workarounds?`${integer(workarounds)} ${trUI("con apaño propio")}`:''].filter(Boolean);
 return parts.length?`<span class="demand">${parts.join(' · ')}</span>`:'';
}

// ---- Unions of related problems ---------------------------------------------

/**
 * The unions still in force that a problem absorbed others through: who was united, the solution they share and
 * why they go together. `total` counts the original problems, the one that stayed included; `solution` is that of
 * the last union, which covers them all. Null for a problem nobody united.
 */
export function problemMerges(problem) {
 const merges=records(problem?.merges).filter(merge=>text(merge.id,64)&&!merge.undoneAt).map(merge=>{
  const members=records(merge.members).map(member=>({title:text(member.title,200)||trUI('Problema sin título'),signals:count(member.signalCount),
   origins:whole(member.independentOrigins)?member.independentOrigins:null,survivor:member.survivor===true}));
  return {id:text(merge.id,64),solution:text(merge.solution,300),reason:text(merge.reason,300),own:members.find(member=>member.survivor)||null,absorbed:members.filter(member=>!member.survivor)};
 }).filter(merge=>merge.absorbed.length);
 return merges.length?{merges,total:1+merges.reduce((sum,merge)=>sum+merge.absorbed.length,0),solution:merges.at(-1).solution}:null;
}
/** One line for a row or a card: how many problems it unites and the solution they share. '' for a problem nobody united. */
export function renderMergeLine(problem) {
 const united=problemMerges(problem);
 return united?`<span class="row-merge"><strong>${trUI("Une")} ${integer(united.total)} ${trUI("problemas")}</strong>${united.solution?` · ${esc(united.solution)}`:''}</span>`:'';
}
/**
 * What an open row adds: per union, the solution, why they go together, the original problems and «Separar».
 * The problem that stayed heads the first list under the title it had. '' for a problem nobody united.
 */
export function renderMergeDetail(problem,data,state={}) {
 const united=problemMerges(problem);
 if(!united)return '';
 const busy=state.busy||new Set(),key=esc(text(problem.id,200)),waiting=data?.running===true;
 const item=member=>`<li><span>${esc(member.title)}</span><small>${plural(member.signals,trUI('cita'),trUI('citas'))}${member.origins===null?'':`<br>${plural(member.origins,trUI('origen'),trUI('orígenes'))}`}</small></li>`;
 const group=(merge,index)=>{
  const id=esc(merge.id),undoing=busy.has(`signals:merge-undo:${merge.id}`);
  const before=index===0&&merge.own?.origins!=null&&whole(problem.independentOrigins)
   ?`<p class="field-help">${trUI("Antes de unir, por problema. Ahora hay")} ${plural(problem.independentOrigins,trUI('origen distinto'),trUI('orígenes distintos'))}.</p>`:'';
  return `<div class="merge-group">${merge.solution?`<p class="merge-solution">${esc(merge.solution)}</p>`:''}${merge.reason?`<p class="nature-reason"><span class="sr-only">${trUI("Por qué van juntos:")} </span>${esc(merge.reason)}</p>`:''}${before}<ul class="merge-list">${index===0&&merge.own?item(merge.own):''}${merge.absorbed.map(item).join('')}</ul><div class="run-actions"><button class="button small ${undoing?'loading':''}" data-merge-undo="${id}" data-focus-key="merge-undo:${id}" aria-describedby="merge-help:${key}" ${disabled(undoing||waiting)}>${undoing?`${icon('refresh')}${trUI("Separando…")}`:trUI('Separar')}</button></div></div>`;
 };
 return `<section aria-label="${trUI("Problemas unidos")}"><h3 class="detail-label">${trUI("Une")} ${integer(united.total)} ${trUI("problemas")}</h3>${united.merges.map(group).join('')}<p class="field-help" id="merge-help:${key}">${waiting?`${trUI("Espera a que termine la")} ${jobOf(data).noun} ${trUI("para separar")}`:trUI('Separar devuelve cada problema con sus citas, sin coste')}</p></section>`;
}

// ---- Nature of a problem ----------------------------------------------------

const NATURES={app_defect:trUI('Fallo de una app'),pricing:trUI('Precio o cobro'),missing_feature:trUI('Función que falta'),unmet_need:trUI('Necesidad sin cubrir'),covered:trUI('Ya hay herramientas')};
// Each tag carries its own drawing: colour alone never tells two natures apart.
const NATURE_ICONS={app_defect:'alert',pricing:'tag',missing_feature:'plus',unmet_need:'need',covered:'search'};
const PRIORITY_RANK={high:0,medium:1,low:2};
export const NATURE_OPTIONS=Object.freeze(Object.entries(NATURES));
const natureOf=value=>typeof value==='string'&&Object.hasOwn(NATURES,value)?value:null;
export const natureLabel=nature=>label(NATURES,nature,trUI('Sin clasificar'));
// Who can solve it: an independent product, or only whoever owns the app, the service or the administration.
const SOLVERS={third_party:trUI('Abordable'),owner_only:trUI('Solo lo arregla su dueño')};
const SOLVER_ICONS={third_party:'tool',owner_only:'ban'};
export const SOLVER_OPTIONS=Object.freeze(Object.entries(SOLVERS));
const solverOf=value=>typeof value==='string'&&Object.hasOwn(SOLVERS,value)?value:null;
/** '' while nobody has decided: an undecided problem carries no mark and counts as one a third party can solve. */
export const solverLabel=solver=>label(SOLVERS,solver,'');

/**
 * Same rule as the server (src/signals/types.ts): what only its owner can fix is low, always; what is not
 * known counts as medium, never as hidden, and an undecided solver counts as a third party.
 */
export function researchPriority(nature,captive,solver) {
 if(solver==='owner_only')return 'low';
 if(nature==='covered')return 'low';
 const held=captive===true;
 if(nature==='unmet_need')return 'high';
 if(nature==='missing_feature')return held?'high':'medium';
 if(nature==='app_defect'||nature==='pricing')return held?'medium':'low';
 return 'medium';
}
const storedPriority=value=>typeof value==='string'&&Object.hasOwn(PRIORITY_RANK,value)?value:null;
/** The priority the server derived; a cluster from before the filter has none and gets it from nature, captive and solver. */
export function clusterPriority(cluster) {
 return record(cluster)?storedPriority(cluster.researchPriority)||researchPriority(cluster.nature,cluster.captive,cluster.solver):'medium';
}
/** A card stored before the filter has none of the fields and counts as medium; so does a synthetic one. */
export function opportunityPriority(opportunity) {
 return isRealSignal(opportunity)?storedPriority(opportunity.researchPriority)||researchPriority(opportunity.signalNature,opportunity.captive,opportunity.solver):'medium';
}

/** The nature, who can solve it when that is decided, and the captive mark, which is a fact and not a merit. */
function natureChips(nature,captive,solver) {
 const known=natureOf(nature),who=solverOf(solver);
 return `<span class="nature-tag ${known||'unclassified'}">${icon(known?NATURE_ICONS[known]:'help')}${known?NATURES[known]:trUI('Sin clasificar')}</span>${who?`<span class="nature-tag solver ${who}">${icon(SOLVER_ICONS[who])}${SOLVERS[who]}</span>`:''}${known&&captive===true?`<span class="nature-tag captive">${icon('lock')}${trUI("Sin alternativa posible")}</span>`:''}`;
}
const natureTags=content=>`<p class="nature-tags"><span class="sr-only">${trUI("Clasificación:")} </span>${content}</p>`;

/** Tag, who set it and the sentence the model gave as its reason. That sentence is model text: bounded and escaped. */
export function renderClusterNature(cluster) {
 const source=record(cluster)?cluster:{},nature=natureOf(source.nature),reason=nature?text(source.natureReason,200):'';
 const owner=nature&&source.natureSource==='owner'?`<span class="nature-owner">${icon('check')}${trUI("Corregido por ti")}</span>`:'';
 const note=!nature?`<p class="nature-reason">${source.natureStalled===true?trUI('No se pudo clasificar y ya no se reintenta solo. Cuenta como prioridad media hasta que lo clasifiques tú o pidas reintentarlo.'):trUI('Cuenta como prioridad media hasta que una búsqueda lo clasifique o lo hagas tú.')}</p>`:reason?`<p class="nature-reason"><span class="sr-only">Motivo: </span>${esc(reason)}</p>`:'';
 return `<div class="nature-block">${natureTags(natureChips(source.nature,source.captive,source.solver)+owner)}${note}${classificationTrace(source)}</div>`;
}

function classificationTrace({classification:entry,id}){
 if(!record(entry))return '';
 const concern=entry.phase==='classify'&&['uncertain','conflict'].includes(entry.concern)?CLASSIFICATION_REASONS[entry.concern]:'';
 const current=concern?`${trUI("Revisada ·")} `+concern:trUI('Al día');
 const title=label({...CLASSIFICATION_REASONS,current,manual:trUI('Corrección manual protegida'),pending:trUI('Pendiente de clasificar')},entry.reason,'');
 if(!title)return '';
 const key='classification-trace:'+esc(text(id,200));
 const baseline=entry.baseline===true;
 const date=baseline?trUI('Referencia de migración'):when(entry.recordedAt,{time:true,year:true});
 const phase=baseline?'':label({group:trUI('Agrupación'),classify:trUI('Revisión'),manual:'Manual'},entry.phase,'');
 const info=[phase,date,text(entry.version,80),text(entry.model,100)].filter(Boolean).map(esc).join(' · ');
 const ids=Array.isArray(entry.evidenceIds)?[...new Set(entry.evidenceIds.map(registryNumber).filter(Boolean))]:[];
 const references=ids.length?`<p>${baseline?trUI('Citas de referencia'):trUI('Citas registradas')} · ${ids.join(' · ')}</p>`:'';
 if(!info&&!references)return '';
 return `<details class="fold classification-trace" data-evidence="${key}">
  <summary data-focus-key="${key}">${title}${icon('chevron')}</summary>
  ${info?`<p>${info}</p>`:''}${references}
  ${baseline?`<p>${trUI("Se desconoce qué citas se usaron en la clasificación original.")}</p>`:''}
 </details>`;
}

/** The tag of the problem behind a real-signal card. A card from before the filter carries no nature and shows none. */
export function renderOpportunityNature(opportunity) {
 return isRealSignal(opportunity)&&opportunity.signalNature!==undefined?natureTags(natureChips(opportunity.signalNature,opportunity.captive,opportunity.solver)):'';
}

// The tabs say where a problem stands: «Para revisar», what has an active opportunity or the origins for one; «Falta evidencia», what needs more
// complaints; «Decididos», what has its ficha dismissed; «Prioridad baja», what only its owner can fix, already has
// tools or is the fault or price of an app a person can leave. The names never borrow the words of the solver mark
// («Abordable»): a fault of a replaceable app a third party could fix carries that mark and still sits in low priority.
const NEEDS_LABEL=trUI('Prioridad alta y media');
const CLUSTER_FILTER_LABELS={play:trUI('Para revisar'),waiting:trUI('Falta evidencia'),defects:trUI('Prioridad baja'),decided:trUI('Decididos'),all:trUI('Todos')};
const GROUP_LABELS={needs:NEEDS_LABEL,defects:CLUSTER_FILTER_LABELS.defects};
export const CLUSTER_FILTERS=Object.freeze(Object.keys(CLUSTER_FILTER_LABELS));
const clusterFilterOf=value=>typeof value==='string'&&Object.hasOwn(CLUSTER_FILTER_LABELS,value)?value:'play';
const clusterGroup=cluster=>clusterPriority(cluster)==='low'?'defects':'needs';
/** The real-signal fichas by id, from the state of the panel; empty while it has not arrived. */
export const cardsById=opportunities=>new Map(records(opportunities).filter(isRealSignal).map(card=>[card.id,card]));
/**
 * Where a problem stands: `play` with an open ficha, whatever its priority, or high or medium with `minimum`
 * origins and no ficha yet; `defects` low priority; `decided` high or medium with its ficha dismissed; `waiting`
 * high or medium with fewer origins and no ficha, which includes what nobody has classified yet.
 */
export function clusterStage(cluster,cards=new Map(),minimum=3) {
 const card=record(cluster)&&typeof cluster.opportunityId==='string'?cards.get(cluster.opportunityId):null;
 if(record(card)&&card.status!=='dismissed')return 'play';
 if(clusterGroup(cluster)==='defects')return 'defects';
 if(record(card))return 'decided';
 return count(cluster?.independentOrigins)>=minimum?'play':'waiting';
}
/** «Prioridad baja» holds every low problem, also one with an active opportunity, which is «Para revisar» as well. */
export function matchesClusterFilter(cluster,filter,cards=new Map(),minimum=3) {
 const chosen=clusterFilterOf(filter);
 return chosen==='all'||(chosen==='defects'?clusterGroup(cluster)==='defects':clusterStage(cluster,cards,minimum)===chosen);
}
/** One count per tab; `needs` is high and medium priority, and `ownerOnly` the part of `defects` only its owner can fix. */
export function clusterFilterCounts(clusters,cards=new Map(),minimum=3) {
 const items=records(clusters),low=items.filter(cluster=>clusterGroup(cluster)==='defects'),stages={play:0,waiting:0,decided:0};
 for(const cluster of items){const stage=clusterStage(cluster,cards,minimum);if(stage!=='defects')stages[stage]++;}
 return {...stages,needs:items.length-low.length,defects:low.length,all:items.length,ownerOnly:low.filter(cluster=>cluster.solver==='owner_only').length};
}
/**
 * What «Prioridad baja» holds: what only its owner can fix, and the defects or prices of apps that can be
 * replaced. With both parts, each carries its real figure; one part alone is named without it, because the total
 * beside it already is that figure. '' when the split is not known.
 */
export function lowPriorityBreakdown(total,ownerOnly,covered=0) {
 if(!whole(total)||!whole(ownerOnly)||ownerOnly>total||!total)return '';
 const tools=whole(covered)&&covered<=total-ownerOnly?covered:0,rest=total-ownerOnly-tools;
 const replaceable=rest===1?trUI('fallo o precio de una app sustituible'):trUI('fallos o precio de apps sustituibles');
 if(!rest&&!tools)return ownerOnly===1?trUI('solo lo arregla su dueño'):trUI('solo los arregla su dueño');
 if(!ownerOnly&&!tools)return replaceable;
 return [ownerOnly?`${integer(ownerOnly)} ${trUI("que solo arregla su dueño")}`:'',tools?`${integer(tools)} ${trUI("que ya")} ${tools===1?trUI('tiene'):'tienen'} ${trUI("herramientas")}`:'',rest?`${integer(rest)} ${replaceable}`:''].filter(Boolean).join(', ');
}
/** Use the server's stage counts when available, or count the supplied problems. */
export function renderClusterFilter(counts,filter) {
 if(Array.isArray(counts))counts=clusterFilterCounts(counts);
 const current=clusterFilterOf(filter);
 const name=CLUSTER_FILTER_LABELS[current],total=integer(counts[current]);
 const options=CLUSTER_FILTERS.map(value=>{
  const active=value===current;
  return `<li><button type="button" data-cluster-filter="${value}" data-focus-key="cluster-filter:${value}"${active?' aria-current="true"':''}><span class="cluster-stage-mark" aria-hidden="true">${active?icon('check'):''}</span><span>${CLUSTER_FILTER_LABELS[value]}</span><span class="num">${integer(counts[value])}</span></button></li>`;
 }).join('');
 return `<details class="menu cluster-stage" data-evidence="menu:cluster-stage"><summary id="signal-stage" data-focus-key="cluster-filter" aria-label="${trUI("Etapa del problema,")} ${name}, ${total}"><span class="cluster-stage-current">${name} <span class="num">${total}</span></span>${icon('chevron')}</summary><ul class="menu-panel cluster-stage-options" aria-label="${trUI("Etapas del problema")}">${options}</ul></details>`;
}

/** What the correction control shows: the unsaved choice if there is one, otherwise what is stored. */
function natureChoice(cluster,draft) {
 const source=record(cluster)?cluster:{},chosen=record(draft)?draft:{};
 // An unsaved «sin decidir» is a choice too: only a draft that never touched the solver falls back to what is stored.
 return {nature:natureOf(chosen.nature)||natureOf(source.nature),captive:typeof chosen.captive==='boolean'?chosen.captive:source.captive===true,
  solver:solverOf(Object.hasOwn(chosen,'solver')?chosen.solver:source.solver)};
}
/** Body of POST /api/signals/clusters/:id/nature, or a message the owner can act on. The server validates again. */
export function natureInput(cluster,draft) {
 const choice=natureChoice(cluster,draft);
 return choice.nature?{body:choice}:{error:trUI('Elige la naturaleza del problema.')};
}

/** What to tell the owner after a correction: the group the problem is in now, and whether the correction moved it there. */
export function natureSavedMessage(cluster,previous) {
 if(!record(cluster))return trUI('Clasificación guardada.');
 const group=clusterGroup(cluster),moved=record(previous)&&clusterGroup(previous)!==group;
 // Low priority says why: a problem marked «Abordable» that stays there would otherwise look like a mistake.
 const why=group!=='defects'?'':cluster.solver==='owner_only'?trUI(': solo lo arregla su dueño'):cluster.nature==='covered'?trUI(': ya hay herramientas que lo resuelven'):trUI(': es un fallo o precio de una app sustituible');
 return `${trUI("Clasificación guardada. El problema")} ${moved?trUI('pasa a'):trUI('queda en')} «${GROUP_LABELS[group]}»${why}.`;
}

/** The owner's correction: a nature, who can solve it and whether the person is tied to the tool. Unsaved choices come from `state.natureDrafts`. */
export function renderNatureEditor(cluster,data,state={}) {
 const busy=state.busy||new Set(),id=esc(cluster.id),saving=busy.has(`signals:nature:${cluster.id}`);
 const draft=typeof state.natureDrafts?.get==='function'?state.natureDrafts.get(cluster.id):null,choice=natureChoice(cluster,draft),stored=natureChoice(cluster);
 // The tag above keeps showing what is stored: an unsaved choice must not pass for a saved one.
 const unsaved=!saving&&choice.nature!==null&&(choice.nature!==stored.nature||choice.captive!==stored.captive||choice.solver!==stored.solver);
 const waiting=data.running?`${trUI("Espera a que termine la")} ${jobOf(data).noun} ${trUI("para corregir la clasificación")}`:'';
 return `<div class="nature-form" role="group" aria-label="${natureOf(cluster.nature)?trUI('Corregir la clasificación'):trUI('Clasificar a mano')}: ${esc(text(cluster.title,200)||trUI('este problema'))}"><label class="form-label" for="nature-select-${id}">${natureOf(cluster.nature)?trUI('Corregir naturaleza'):trUI('Clasificar a mano')}</label><select id="nature-select-${id}" data-nature-select="${id}" data-focus-key="nature-select:${id}" ${disabled(saving)}>${choice.nature?'':`<option value="" selected>${trUI("Elige una naturaleza")}</option>`}${NATURE_OPTIONS.map(([value,name])=>`<option value="${value}"${value===choice.nature?' selected':''}>${name}</option>`).join('')}</select><label class="form-label" for="solver-select-${id}">${trUI("Quién puede resolverlo")}</label><select id="solver-select-${id}" data-nature-solver="${id}" data-focus-key="nature-solver:${id}" aria-describedby="solver-help-${id}" ${disabled(saving)}><option value=""${choice.solver?'':' selected'}>${trUI("Sin decidir")}</option>${SOLVER_OPTIONS.map(([value,name])=>`<option value="${value}"${value===choice.solver?' selected':''}>${name}</option>`).join('')}</select><p class="field-help" id="solver-help-${id}">${trUI("Su dueño, si la solución tiene que vivir dentro de su app o su servicio. Sin decidir cuenta como abordable.")}</p><label class="check-option"><input type="checkbox" data-nature-captive="${id}" data-focus-key="nature-captive:${id}" ${choice.captive?'checked':''} ${disabled(saving)}><span>${trUI("Sin alternativa posible")}<small>${trUI("No puede elegir otra herramienta: es la app oficial de una administración o la obligatoria en su trabajo.")}</small></span></label><div class="run-actions"><button class="button small ${saving?'loading':''}" data-nature-save="${id}" data-focus-key="nature-save:${id}" ${disabled(saving||data.running||!unsaved)}>${icon(saving?'refresh':'check')}${saving?trUI('Guardando…'):trUI('Guardar clasificación')}</button>${cluster.natureSource==='owner'?`<button class="button small" type="button" data-nature-auto="${id}" data-focus-key="nature-auto:${id}" ${disabled(saving||data.running)}>${trUI("Volver a clasificación automática")}</button>`:''}</div>${waiting?`<p class="panel-note">${waiting}</p>`:unsaved?`<p class="panel-note">${trUI("Cambio sin guardar")}</p>`:''}</div>`;
}

const SOLVER_RANK={third_party:0,owner_only:2};
/**
 * Priority first. Within it, a problem someone decided a third party can solve goes before an
 * undecided one, then the one with more proof of demand (quotes that ask for a tool plus quotes that tell of a
 * workaround), then the one with more verified quotes. `problemOf` gives the problem behind a card, which carries
 * that proof; without it the order falls back to the quotes. Ties keep the order they came in.
 */
export function sortOpportunities(opportunities,problemOf=()=>null) {
 return array(opportunities).map((item,index)=>{
  const problem=typeof problemOf==='function'?problemOf(item):null,solver=solverOf(item?.solver)||solverOf(problem?.solver);
  return {item,index,rank:PRIORITY_RANK[opportunityPriority(item)],decided:solver?SOLVER_RANK[solver]:1,demand:whole(problem?.demandCount)?problem.demandCount:count(problem?.requestCount)+count(problem?.workaroundCount),quotes:item?.quoteCount??verifiedQuotes(item).length};
 }).sort((a,b)=>a.rank-b.rank||a.decided-b.decided||b.demand-a.demand||b.quotes-a.quotes||a.index-b.index).map(entry=>entry.item);
}

/**
 * Active real-signal cards whose problem the model classified before it was asked who can solve it: they still
 * count as addressable although nobody decided so. A card the owner classified is never one of them.
 */
export function unreviewedCards(opportunities,problemOf=()=>null) {
 return records(opportunities).filter(card=>{
  if(!isRealSignal(card)||card.status==='dismissed'||!natureOf(card.signalNature)||solverOf(card.solver))return false;
  const problem=typeof problemOf==='function'?problemOf(card):null;
  return !record(problem)||(problem.natureSource!=='owner'&&!solverOf(problem.solver));
 }).length;
}

// ---- Rows of Oportunidades --------------------------------------------------

const STAGES=[['signal',trUI('Señal'),trUI('Señal')],['research',trUI('Investigada'),trUI('Investigando…')],['idea','Idea',trUI('Generando idea…')],['lab',trUI('Laboratorio'),trUI('Ensayando…')],['prototype',trUI('Prototipo'),trUI('Creando prototipo…')]];
export const STAGE_NAMES=Object.freeze(STAGES.map(([,name])=>name));
/** The five stages of a card: always the same five, in the same order. `doing` is the key of the one a job is running. */
export function opportunityStages(opportunity,doing=null) {
 const source=record(opportunity)?opportunity:{};
 const reached={signal:true,research:record(source.research)&&source.reviewRequired!==true,
  idea:record(source.idea)&&source.ideaStale!==true,lab:record(source.lab)&&source.labStale!==true,
  prototype:record(source.prototype)&&source.prototypeStale!==true&&(source.prototype.ready===true||typeof source.prototype.url==='string'&&source.prototype.url.length>0)};
 return STAGES.map(([key,name,running])=>({key,name,running,state:key===doing?'doing':reached[key]?'done':trUI('todo')}));
}
/**
 * The strip of stages: five steps at one scale, the reached ones in the pigment and pattern of the priority
 * (cinnabar once dismissed). The word beside it names the furthest stage reached, so the strip never speaks by colour
 * alone; the stage a job is running is half filled and named where the row says what it is doing.
 */
export function renderStages(opportunity,{doing=null,labels=false}={}) {
 const stages=opportunityStages(opportunity,doing),priority=opportunityPriority(opportunity);
 const pigment=record(opportunity)&&opportunity.status==='dismissed'?'cinabrio':PRIORITY_PIGMENTS[priority];
 const done=stages.filter(stage=>stage.state==='done');
 const step=stage=>`<span class="stage" data-state="${stage.state}"><i${stage.state==='done'?` data-pigment="${pigment}"`:''}></i>${labels?`<span>${stage.name}</span>`:''}</span>`;
 return `<span class="stages${labels?' labelled':''}"><span class="stages-track" aria-hidden="true">${stages.map(step).join('')}</span><span class="stages-figure"><span class="sr-only">Etapa: </span>${done.at(-1).name}<span class="sr-only">, ${done.length} ${trUI("de")} ${stages.length}${trUI(". Prioridad")} ${PRIORITY_NAMES[priority]}.</span></span></span>`;
}
/**
 * Title, lead quote with its stamp and the size of the evidence. A synthetic card has no quote: its problem takes
 * that place and says where it comes from. `demand` is the problem behind a real card, for its proof of demand.
 */
export function renderRowLead(opportunity,{demand=null}={}) {
 const source=record(opportunity)?opportunity:{},title=`<span class="row-title">${esc(text(source.title,200)||trUI('Oportunidad sin título'))}</span>`;
 if(!isRealSignal(source))return `${title}<span class="row-quote none">${esc(text(source.problem,600))}</span><span class="row-source"><span>${plural(array(source.agentIds).length,trUI('persona'),trUI('personas'))} · ${plural(array(source.evidenceIds).length,trUI('evidencia'),trUI('evidencias'))} ${trUI("del barrio simulado")}</span></span>`;
 const quotes=verifiedQuotes(source),lead=quotes[0],united=renderMergeLine(demand);
 if(!lead)return `${title}${united}<span class="row-quote none">${trUI("Sin citas verificadas")}</span>`;
 return `${title}${united}<q class="row-quote">«${esc(quoted(lead.quote,1000))}»</q><span class="row-source">${provenance(lead)}<span>${plural(source.quoteCount??quotes.length,trUI('cita'),trUI('citas'))} · ${plural(source.originCount??independentOrigins(quotes),trUI('origen'),trUI('orígenes'))}</span>${renderDemand(demand)}</span>`;
}
/** What the nature column of a row says: the tags of a real problem, or that the card is a synthetic hypothesis. */
export function renderRowNature(opportunity) {
 if(!isRealSignal(opportunity))return `<span class="origin-chip synthetic">${trUI("Simulación")}</span>`;
 return opportunity.signalNature!==undefined?`<span class="sr-only">${trUI("Clasificación:")} </span>${natureChips(opportunity.signalNature,opportunity.captive,opportunity.solver)}`:`<span class="origin-chip real">${trUI("Señal real")}</span>`;
}
const VERDICTS={explore:[trUI('Para explorar'),'azurita'],resolved:[trUI('Solución existente'),'ocre'],provisional:[trUI('Por comprobar'),'hierro'],insufficient_evidence:[trUI('Evidencia insuficiente'),'hierro'],other:[trUI('Con informe'),'hierro']};
const SATURATION_SHORT={open:trUI('Hueco abierto'),contested:trUI('Disputado'),crowded:trUI('Saturado')};
/** What research concluded, short enough for a row: the recommendation, its pigment and the saturation when known. Null without a report. */
export function researchVerdict(report) {
 if(!record(report))return null;
 const sourced=count(report.citedSourceCount)>0||reportSources(report).length>0;
 const key=report.assessment==='provisional'&&['resolved','explore'].includes(report.recommendation)?'provisional'
  :report.recommendation==='insufficient_evidence'||!sourced?'insufficient_evidence':report.recommendation==='resolved'?'resolved':report.recommendation==='explore'?'explore':'other';
 return {key,label:VERDICTS[key][0],pigment:VERDICTS[key][1],saturation:label(SATURATION_SHORT,report.saturation,'')};
}

// ---- Research report --------------------------------------------------------

const PAIN={low:trUI('Bajo'),medium:trUI('Medio'),high:trUI('Alto'),unknown:trUI('Sin determinar')};
const SATURATION={open:trUI('Hueco abierto'),contested:trUI('Disputado: ya hay quien lo persigue'),crowded:trUI('Saturado'),unknown:trUI('Sin determinar')};

export function reportSources(report) {
 return records(report?.sources).map(source=>({title:text(source.title,200),url:externalURL(source.url)})).filter(source=>source.url).slice(0,30);
}

export function researchHeading(report) {
 if(!record(report))return trUI('Investigación');
 if(report.recommendation==='insufficient_evidence'||!reportSources(report).length)return trUI('Evidencia insuficiente');
 return report.recommendation==='resolved'?trUI('Solución existente'):trUI('Investigación');
}

export function renderResearchReport(report,heading=trUI('Investigación'),{real=false,hideHeading=false,leadingProof=false,comparisonShown=false,showMissingCitation=true}={}) {
 if(!record(report))return '';
 const sources=reportSources(report),pain=record(report.pain)?report.pain:null;
 const alternatives=records(report.alternatives).filter(item=>!comparisonShown||!text(item.name,150)).slice(0,12),counter=texts(report.counterEvidence,12,500),doubts=texts(report.uncertainties,12,500);
 const decisive=record(report.decisiveEvidence)?report.decisiveEvidence:null;
 const decisiveUrl=externalURL(decisive?.url),decisiveQuote=text(decisive?.quote,700),criterion=text(decisive?.criterion,600);
 const verified=real&&report.assessment==='supported'&&decisiveUrl&&decisiveQuote&&criterion;
 const finding=verified?`<section class="decisive-evidence" aria-label="${trUI("Cita decisiva")}"><h4>${decisive.kind==='covered'?trUI('Qué cubre la alternativa'):trUI('Qué sigue sin cubrirse')}</h4><p>${esc(criterion)}</p><blockquote>«${esc(decisiveQuote)}»</blockquote><p>${externalLink(decisiveUrl,esc(text(decisive.alternative,200)||trUI('Ver fuente de la cita')))}</p></section>`
  :real&&showMissingCitation?`<p class="source-note">${report.assessment==='provisional'?trUI('Conclusión provisional, sin cita decisiva.'):trUI('Informe anterior sin cita decisiva.')}</p>`:'';
 const sourceLabel=report.assessment?trUI('Fuentes con cita'):trUI('Fuentes consultadas');
 const painFacts=facts([
  [trUI('Dolor'),pain?label(PAIN,pain.intensity,PAIN.unknown):''],[trUI('Frecuencia'),text(pain?.frequency,300)],
  [trUI('Apaño actual'),text(pain?.currentWorkaround,500)],[trUI('Quién paga'),text(pain?.whoPays,300)],
  [real&&report.assessment?trUI('Saturación estimada'):trUI('Saturación'),report.saturation===undefined?'':label(SATURATION,report.saturation,SATURATION.unknown)],
 ]);
 const validation=sources.length?trUI('Demanda sin validar'):trUI('Sin citas externas · Demanda sin validar');
 const alternative=item=>{
  const url=externalURL(item.url),name=esc(text(item.name,150)||trUI('Alternativa')),complaints=text(item.complaints,600);
  return `<div class="research-alternative"><strong>${url?externalLink(url,name):name}</strong>${text(item.fit,600)?`<p>${esc(text(item.fit,600))}</p>`:''}${item.sourceType==='catalog_reference'?`<p class="source-note">${trUI("Referencia del catálogo; no consultada en esta búsqueda")}</p>`:item.sourceType==='search_result'?`<p class="source-note">${trUI("Resultado de búsqueda sin cita")}</p>`:item.sourceVerified!==true?`<p class="source-note">${trUI("Fuente pendiente de comprobar")}</p>`:''}${text(item.limitations,600)?`<p>${esc(text(item.limitations,600))}</p>`:''}${complaints?`<p><strong>${trUI("Quejas de sus usuarios:")}</strong> ${esc(complaints)}</p>`:''}</div>`;
 };
 return `<div class="research-content reading"><h3${hideHeading?' class="sr-only"':''}>${esc(heading)}</h3>${leadingProof?'':`<p class="overflow-text">${esc(text(report.summary,2000))}</p>`}<p class="source-note">${validation}</p>${finding}${painFacts}${alternatives.length?`<h3>${trUI("Alternativas")}</h3>${alternatives.map(alternative).join('')}`:''}${!leadingProof&&text(report.nextTest,1000)?`<h3>${trUI("Siguiente contraste")}</h3><p>${esc(text(report.nextTest,1000))}</p>`:''}${counter.length>(leadingProof?1:0)?`<h3>${trUI("Contraevidencia")}</h3>${list(leadingProof?counter.slice(1):counter)}`:''}${doubts.length?`<h3>${trUI("Incertidumbres")}</h3>${list(doubts)}`:''}${sources.length?`<h3>${sourceLabel} <span class="num">${sources.length}</span></h3><ul class="source-list">${sources.map(source=>`<li>${externalLink(source.url,esc(source.title||trUI('Fuente')))}</li>`).join('')}</ul>`:''}</div>`;
}

export function renderResolutionNotice(opportunity,{locked=false,showDismiss=true,draft={}}={}) {
 if(!record(opportunity)||opportunity.resolutionSuggested!==true||opportunity.status==='dismissed')return '';
 const id=esc(text(opportunity.id,200));
 const dismiss=showDismiss?`<button class="button small" data-review-dismiss="${id}" data-focus-key="notice-dismiss:${id}" ${disabled(locked)}>${trUI("Descartar")}</button>`:'';
 return `<div class="notice resolution-notice" role="group" aria-label="${trUI("Sugerencia de la investigación")}"><p><strong>${trUI("La investigación apunta a una solución existente.")}</strong> ${trUI("Mantener abierta la ficha retira este aviso y deja pendiente contrastar la alternativa.")}</p>
 <details class="fold keep-reason" data-evidence="keep:${id}"><summary data-focus-key="keep:${id}">${trUI("Añadir un motivo o condición de revisión")}</summary>
 <label>${trUI("Motivo")}<input maxlength="500" data-keep-field="reason" data-focus-key="keep-reason:${id}" value="${esc(draft.reason)}"></label>
 <label>${trUI("Revisar cuando")}<input maxlength="500" data-keep-field="condition" data-focus-key="keep-condition:${id}" value="${esc(draft.condition)}"></label></details><div class="notice-actions">${dismiss}<button class="button small" data-keep="${id}" data-focus-key="notice-keep:${id}" ${disabled(locked)}>${trUI("Mantener")}</button></div></div>`;
}

/** The sentence the server gives as the reason of a stage when the report says only the owner can solve the problem. */
export const OWNER_ONLY_REASON=trUI('La investigación concluye que solo lo arregla su dueño');
/** True when the report of a real card answered that no independent product can solve its problem. */
export const unaddressable=opportunity=>isRealSignal(opportunity)&&record(opportunity.research)&&opportunity.research.addressable===false;
/** Said once per card, above what there is to read: the conclusion and the reason the report gives for it. */
export function renderAddressableNotice(opportunity) {
 if(!unaddressable(opportunity))return '';
 const report=opportunity.research,reason=text(report.addressableReason,400);
 return `<p class="panel-note owner-only-note" id="addressable-note:${esc(text(opportunity.id,200))}">${icon('ban')}<span><strong>${trUI("El informe indica que solo lo arregla su dueño")}</strong>${reason?` · ${esc(reason)}`:''}${report.exploreWithheld===true?` ${trUI("· Exploración desaconsejada")}`:''}</span></p>`;
}

// ---- Idea -------------------------------------------------------------------

// Saved reports keep their original content. Only this label is generated by Assay.
function ideaOrigin(idea) {
 const label=text(idea.evidenceType,200)||trUI('Concepto sin validar');
 if(language!=='en')return label;
 const match=label.match(/^Idea sobre (señal real(?: \((\d+) citas?\))?|hipótesis sintética) e informe con (\d+) fuentes?(?: consultadas?)?; demanda sin validar$/);
 if(!match)return label;
 const origin=match[1]==='hipótesis sintética'?'Simulated hypothesis':match[2]?plural(+match[2],'quote','quotes'):'Real signal';
 return origin+' · '+plural(+match[3],'source reviewed','sources reviewed')+' · Demand not yet validated';
}

const stageFooter=(note,stage)=>{const cost=typeof stage.costUsd==='number'&&Number.isFinite(stage.costUsd)?spentText(stage.costUsd):'';return `<p class="stage-note">${[esc(note),cost,esc(when(stage.createdAt,{time:true}))].filter(Boolean).join(' · ')}</p>`;};

/** With `lead`, the one-liner and the value proposition come first; a card shows them outside the body. */
export function renderIdeaBody(idea,{lead=false}={}) {
 if(!record(idea))return '';
 const oneLiner=lead?text(idea.oneLiner,400):'',value=lead?text(idea.valueProposition,800):'';
 const differentiation=records(idea.differentiation).slice(0,10).map(item=>({alternative:text(item.alternative,200),weakness:text(item.weakness,500),angle:text(item.angle,500)})).filter(item=>item.alternative||item.weakness||item.angle);
 const section=(title,items,tag)=>items.length?`<h4>${title}</h4>${list(items,tag)}`:'';
 return `${lead?routeComparison(idea,null,true):''}${oneLiner?`<p class="stage-lead">${esc(oneLiner)}</p>`:''}${value?`<p>${esc(value)}</p>`:''}${facts([[trUI('Para quién'),text(idea.targetUser,500)],[trUI('Situación'),text(idea.situation,800)],[trUI('Apaño actual'),text(idea.currentWorkaround,800)],[trUI('Quién paga'),text(idea.whoPays,500)],[trUI('Hipótesis de precio'),text(idea.pricingHypothesis,500)],[trUI('Prueba más barata'),text(idea.cheapestTest,800)]])}${differentiation.length?`<h4>${trUI("Diferenciación")}</h4><ul>${differentiation.map(item=>`<li><strong>${esc(bare(item.alternative)||trUI('Alternativa'))}</strong>${item.weakness?`: ${esc(item.weakness)}`:''}${item.angle?` <span class="stage-angle">${trUI("Ángulo:")} ${esc(item.angle)}</span>`:''}</li>`).join('')}</ul>`:''}${section(trUI('Alcance del MVP'),texts(idea.mvpScope,12,500))}${section(trUI('Fuera de alcance'),texts(idea.outOfScope,12,500))}${section(trUI('Preguntas para entrevistas'),texts(idea.interviewQuestions,12,500),'ol')}${section(trUI('Supuestos más arriesgados'),texts(idea.riskiestAssumptions,12,500))}`;
}

const ROUTES={process:trUI('Cambio de proceso sin app'),tool:trUI('Herramienta pequeña'),product:trUI('Producto independiente'),none:trUI('Ninguna')};
function routeComparison(idea,card,locked){
 if(!record(idea.routes))return '';
 const label=key=>Object.hasOwn(ROUTES,key)?ROUTES[key]:trUI('Por decidir');
 const id=esc(card?.id??('prior-'+idea.createdAt)),editable=card&&card.status!=='dismissed'&&!card.ideaStale&&!card.reviewRequired&&!card.resolved;
 const choose=key=>!editable?'':`<button type="button" class="button small" data-idea-route="${id}" data-choice="${key}" data-focus-key="route:${id}:${key}" aria-label="${trUI("Elegir")} ${label(key)}" aria-pressed="${idea.selection===key}" ${locked||idea.selection===key?'disabled':''}>${idea.selection===key?trUI('Elegida'):key==='none'?trUI('No elegir ninguna'):trUI('Elegir esta vía')}</button>`;
 const options=['process','tool','product'].map(key=>{
  const route=idea.routes[key];
  if(!record(route))return '';
  return '<li><div class="route-heading"><h4>'+label(key)+'</h4>'+choose(key)+'</div><p>'+esc(text(route.proposal,500))+'</p>'+
   `<p><strong>${trUI("Señal para abandonar")}</strong> · `+esc(text(route.stopIf,360))+'</p>'+
   '<details class="fold" data-evidence="route:'+id+':'+key+'"><summary data-focus-key="route-details:'+id+':'+key+'">'+trUI('Cómo probarla')+icon('chevron')+'</summary>'+
   facts([[trUI('Quién cambia y cómo'),text(route.behavior,360)],[trUI('Cómo llegar'),text(route.reach,360)],[trUI('Principal barrera'),text(route.constraint,360)],[trUI('Trabajo y coste estimados por la IA'),text(route.effort,360)],[trUI('Hipótesis de ingresos'),text(route.revenue,360)],[trUI('Prueba'),text(route.test,500)]])+'</details></li>';
 }).join('');
 const counts=idea.testCounts;
 const history=records(idea.selectionHistory);
 return `<div class="route-comparison"><h3>${trUI("¿Qué merece una prueba?")}</h3>`+
  `<p><strong>${trUI("Recomendación ·")} `+label(idea.recommendation)+'</strong><br>'+esc(text(idea.recommendationReason,600))+'</p>'+
  (record(counts)?`<p class="source-note">${trUI("Pruebas compartidas · Tarea cubierta")} `+count(counts.covered)+` ${trUI("· Hueco")} `+count(counts.gap)+` ${trUI("· Sin conclusión")} `+count(counts.inconclusive)+'</p>':'')+
  `<p class="route-choice"><strong>${trUI("Tu elección ·")} `+label(idea.selection)+'</strong>'+choose('none')+'</p>'+
  (editable?'<p class="source-note">'+(card.lab||card.prototype?trUI('Cambiar de vía es gratis. El trabajo anterior se conserva para consulta.'):trUI('Elegir es gratis y no inicia ningún encargo.'))+'</p>':'')+
  '<ol class="route-options">'+options+'</ol>'+
  (history.length>1?`<details class="fold"><summary>${trUI("Elecciones anteriores")}`+icon('chevron')+'</summary><ol>'+history.slice(0,-1).reverse().map(item=>'<li>'+esc(when(item.at,{time:true}))+' · '+label(item.choice)+'</li>').join('')+'</ol></details>':'')+'</div>';
}

export function renderIdea(opportunity,{hideHeading=false,locked=false}={}) {
 const idea=opportunity?.idea;
 if(!record(idea))return '';
 const key=`idea:${text(opportunity.id,200)}`,lead=text(idea.oneLiner,400),value=text(idea.valueProposition,800),body=renderIdeaBody(idea);
 if(record(idea.routes)){
  const refs=new Set(array(idea.taskEvidenceIds));
  const evidence=records(opportunity.signalEvidence).filter(item=>refs.has(item.id));
  const criterion=opportunity.ideaStale?'':text(opportunity.research?.decisiveEvidence?.criterion,500);
  return '<section class="stage-section reading" aria-label="Idea">'+
    (criterion?`<p><strong>${trUI("Tarea")}</strong> · `+esc(criterion)+'</p>':'')+
    (evidence.length?'<details class="fold"><summary>'+plural(evidence.length,trUI('cita seleccionada'),trUI('citas seleccionadas'))+icon('chevron')+'</summary>'+evidence.map(item=>renderQuote(item)).join('')+'</details>':'')+
    routeComparison(idea,opportunity,locked)+
    '<details class="fold" data-evidence="'+esc(key)+'"><summary data-focus-key="'+esc(key)+':summary">'+trUI('Concepto inicial y supuestos')+icon('chevron')+'</summary>'+
    (lead?'<p class="stage-lead">'+esc(lead)+'</p>':'')+(value?'<p>'+esc(value)+'</p>':'')+body+'</details>'+
    stageFooter(ideaOrigin(idea),idea)+'</section>';
 }
 return `<section class="stage-section reading" aria-label="Idea"><h3${hideHeading?' class="sr-only"':''}>Idea</h3>${opportunity.ideaRevision?`<p class="source-note">${trUI("Idea anterior a la comparación de las tres vías.")}</p>`:''}${lead?`<p class="stage-lead">${esc(lead)}</p>`:''}${value?`<p>${esc(value)}</p>`:''}${body?`<details class="fold" data-evidence="${esc(key)}"><summary data-focus-key="${esc(key)}:summary">${trUI("Ver la idea completa")}${icon('chevron')}</summary>${body}</details>`:!lead&&!value?`<p>${trUI("La idea guardada no tiene contenido legible. Genera otra.")}</p>`:''}${stageFooter(ideaOrigin(idea),idea)}</section>`;
}

// ---- Lab --------------------------------------------------------------------

const SEVERITY={high:trUI('Grave'),medium:trUI('Media'),low:trUI('Leve')};
const SEVERITY_ORDER=['high','medium','low'];
const severityOf=item=>SEVERITY_ORDER.includes(item.severity)?item.severity:'medium';

/**
 * Queries a stage proposes for the next search; the index is what «Añadir al nicho» refers to.
 * `source` says which stage: the lab, or the answer of the neighbourhood.
 */
export function suggestedQueries(opportunity,source='lab') {
 return source==='neighborhood'?texts(opportunity?.neighborhood?.suggestedQueries,5,120):texts(opportunity?.lab?.suggestedQueries,8,120);
}

function renderAnchors(member,given) {
 const quotes=records(given),ids=texts(member.anchoredOn,8,200).filter(id=>id!=='synthetic');
 if(!ids.length)return trUI('Rol sintético, sin cita real detrás.');
 const found=ids.map(id=>quotes.find(quote=>quote.id===id)).filter(Boolean);
 if(!found.length)return trUI('Sus citas ya no están entre las guardadas en la oportunidad.');
 return `${trUI("Apoyado en")} ${found.map(quote=>{const url=externalURL(quote.url),name=`${trUI("cita")} ${quotes.indexOf(quote)+1}`;return url?externalLink(url,name):name;}).join(', ')}${found.length<ids.length?` ${trUI("y otras que ya no se conservan")}`:''}.`;
}

export function renderLabBody(lab,quotes=[]) {
 if(!record(lab))return '';
 const cast=records(lab.cast).slice(0,8).filter(member=>text(member.role,120));
 const week=records(lab.week).slice(0,14).filter(moment=>text(moment.whatHappens,600));
 const objections=records(lab.objections).slice(0,15).filter(item=>text(item.objection,500))
  .sort((a,b)=>SEVERITY_ORDER.indexOf(severityOf(a))-SEVERITY_ORDER.indexOf(severityOf(b)));
 const guide=records(lab.interviewGuide).slice(0,8).map(item=>({role:text(item.role,120),questions:texts(item.questions,8,300)})).filter(item=>item.questions.length);
 const section=(title,items)=>items.length?`<h4>${title}</h4>${list(items)}`:'';
 return `${cast.length?`<h4>${trUI("Reparto")}</h4><ul>${cast.map(member=>`<li><strong>${esc(bare(text(member.role,120)))}</strong>${text(member.description,600)?`: ${esc(text(member.description,600))}`:''}${text(member.stance,500)?` <span class="stage-angle">${trUI('Postura:')} ${esc(text(member.stance,500))}</span>`:''} <span class="stage-angle">${renderAnchors(member,quotes)}</span></li>`).join('')}</ul>`:''}${week.length?`<h4>${trUI("Una semana con la idea")}</h4><ul>${week.map(moment=>`<li><strong>${esc(bare([trUI(text(moment.day,20)),text(moment.moment,200)].filter(Boolean).join(' · '))||trUI('Momento'))}</strong>: ${esc(text(moment.whatHappens,600))}${text(moment.friction,500)?` <span class="stage-angle">${trUI("Fricción:")} ${esc(text(moment.friction,500))}</span>`:''}</li>`).join('')}</ul>`:''}${objections.length?`<h4>${trUI("Objeciones")}</h4><ul class="objection-list">${objections.map(item=>{const severity=severityOf(item);return `<li><span class="severity ${severity}">${SEVERITY[severity]}</span> ${bare(text(item.role,120))?`<strong>${esc(bare(text(item.role,120)))}</strong>: `:''}${esc(text(item.objection,500))}</li>`;}).join('')}</ul>`:''}${section(trUI('Frenos a la adopción'),texts(lab.adoptionBlockers,8,400))}${section(trUI('Casos límite'),texts(lab.edgeCases,8,400))}${guide.length?`<h4>${trUI("Guion de entrevistas")}</h4>${guide.map(item=>`<p class="guide-role"><strong>${esc(item.role||trUI('Entrevista'))}</strong></p>${list(item.questions,'ol')}`).join('')}`:''}${section(trUI('Criterios para abandonar'),texts(lab.killCriteria,8,400))}`;
}

export function renderLab(opportunity) {
 const lab=opportunity?.lab;
 if(!record(lab))return '';
 const id=text(opportunity.id,200),key=`lab:${id}`,queries=suggestedQueries(opportunity);
 const objections=records(lab.objections).filter(item=>text(item.objection,500)),serious=objections.filter(item=>item.severity==='high').length;
 const summary=[plural(records(lab.cast).length,trUI('rol'),'roles'),`${plural(objections.length,trUI('objeción'),trUI('objeciones'))}${serious?` (${serious} ${serious===1?trUI('grave'):trUI('graves')})`:''}`,plural(texts(lab.killCriteria,8,400).length,trUI('criterio para abandonar'),trUI('criterios para abandonar'))].join(' · ');
 const body=renderLabBody(lab,verifiedQuotes(opportunity));
 return `<section class="stage-section reading" aria-label="${trUI("Laboratorio")}"><h3>${trUI("Laboratorio")}</h3>${opportunity.labStale===true?`<p class="notice stage-stale">${trUI("Ensayo hecho con la idea anterior. Repítelo para ensayar la actual.")}</p>`:''}<p>${esc(summary)}</p>${body?`<details class="fold" data-evidence="${esc(key)}"><summary data-focus-key="${esc(key)}:summary">${trUI("Ver el ensayo")}${icon('chevron')}</summary>${body}</details>`:''}${queries.length?`<h4>${trUI("Búsquedas sugeridas")}</h4><ul class="query-list">${queries.map((query,index)=>`<li><span>${esc(query)}</span><button class="button small" data-add-query="${esc(id)}" data-query-index="${index}" data-focus-key="add-query:${esc(id)}:${index}">${trUI("Añadir al nicho")}<span class="sr-only">: ${esc(query)}</span></button></li>`).join('')}</ul>`:''}${stageFooter(trUI('Ensayo sintético; no valida demanda'),lab)}</section>`;
}

// ---- Neighbourhood ----------------------------------------------------------

const FITS={close:trUI('Hay vecinos parecidos a quien se queja.'),partial:trUI('Los vecinos se parecen solo en parte a quien se queja.'),none:trUI('Ningún vecino se parece a quien se queja.')};
// The way a resident would say it comes back with or without quotes of its own: the page puts one pair.
const unquoted=value=>value.replace(/^["'«“‘]+|["'»”’]+$/gu,'').trim();
const voices=answer=>records(answer?.respondents).slice(0,5).map(item=>({
 name:text(item.name,120)||trUI('Vecino sin nombre'),who:[count(item.age)?`${count(item.age)} ${trUI("años")}`:'',text(item.occupation,200)].filter(Boolean).join(' · '),
 resemblance:text(item.resemblance,400),answer:text(item.answer,900),saysItAs:unquoted(text(item.saysItAs,400)),
})).filter(item=>item.answer);

/**
 * The street: how many real signals and independent origins reached the card since the neighbourhood was asked.
 * The server counts them by the date each signal was stored (`signalCounts.sinceAsk`): a union made later brings
 * signals that already existed, and they are not new. Without that count, for a card whose problem is gone, the
 * totals of now are compared with the ones stored with the answer. What the residents said is never part of
 * either. Null without an answer or without its counts.
 */
export function streetSince(opportunity) {
 const answer=opportunity?.neighborhood;
 if(!isRealSignal(opportunity)||!record(answer)||typeof answer.signalsAtAsk!=='number'||typeof answer.originsAtAsk!=='number')return null;
 const quotes=verifiedQuotes(opportunity),now=record(opportunity.signalCounts)?opportunity.signalCounts:null;
 const since=record(now?.sinceAsk)?now.sinceAsk:null;
 if(since&&typeof since.signals==='number'&&typeof since.origins==='number')return {signals:count(since.signals),origins:Math.min(count(since.origins),count(since.signals))};
 // Without the counts of the server, the card answers with what it keeps.
 const signals=now?count(now.signals):new Set([...texts(opportunity.signalIds,500,200),...quotes.map(item=>text(item.id,200)).filter(Boolean)]).size;
 const origins=now?count(now.origins):independentOrigins(quotes);
 return {signals:Math.max(0,signals-count(answer.signalsAtAsk)),origins:Math.max(0,origins-count(answer.originsAtAsk))};
}
/** One line: what the street brought since the question. The only place where neighbourhood and street meet. */
export function renderStreetLine(opportunity) {
 const since=streetSince(opportunity);
 if(!since)return '';
 if(!since.signals&&!since.origins)return `<p class="stage-angle">${trUI("Aún sin señales reales nuevas desde que preguntaste")}</p>`;
 const origins=since.origins?`${integer(since.origins)} ${since.origins===1?trUI('origen nuevo'):trUI('orígenes nuevos')}`:trUI('ningún origen nuevo');
 return `<p><strong>${trUI("Desde que preguntaste al barrio:")}</strong> ${integer(since.signals)} ${since.signals===1?trUI('señal real nueva'):trUI('señales reales nuevas')} (${origins})</p>`;
}

/** Who answered and what they said. With `lead`, the fit comes first; a card shows it outside the fold. */
export function renderNeighborhoodBody(answer,{lead=false}={}) {
 if(!record(answer))return '';
 const fit=lead?label(FITS,answer.fit,''):'',reason=lead?text(answer.fitReason,400):'',list=voices(answer);
 return `${fit||reason?`<p>${fit?`<strong>${fit}</strong>`:''}${fit&&reason?' ':''}${esc(reason)}</p>`:''}${list.length?`<ul>${list.map(item=>`<li><strong>${esc(item.name)}</strong>${item.who?` · ${esc(item.who)}`:''}${item.resemblance?`<span class="stage-angle">Parecido: ${esc(item.resemblance)}</span>`:''}${esc(item.answer)}${item.saysItAs?`<span class="stage-angle">${trUI("Lo diría así: «")}${esc(item.saysItAs)}»</span>`:''}</li>`).join('')}</ul>`:''}`;
}

/**
 * «El barrio responde»: how close the residents are to who complains, their answers folded, the searches they
 * suggest and what the street brought since. Synthetic from top to bottom, and marked as the lab is.
 */
export function renderNeighborhood(opportunity) {
 const answer=opportunity?.neighborhood;
 if(!record(answer))return '';
 const id=text(opportunity.id,200),key=`neighborhood:${id}`,queries=suggestedQueries(opportunity,'neighborhood');
 const total=voices(answer).length,body=renderNeighborhoodBody(answer);
 return `<section class="stage-section reading" aria-label="${trUI("El barrio responde")}"><h3>${trUI("El barrio responde")}</h3>${renderNeighborhoodBody({fit:answer.fit,fitReason:answer.fitReason},{lead:true})||`<p>${trUI("La respuesta guardada no dice si el barrio se parece a quien se queja")}</p>`}${renderStreetLine(opportunity)}${body?`<details class="fold" data-evidence="${esc(key)}"><summary data-focus-key="${esc(key)}:summary">${total===1?trUI('Ver la respuesta'):`${trUI("Ver las")} ${total} ${trUI("respuestas")}`}${icon('chevron')}</summary>${body}</details>`:''}${queries.length?`<h4>${trUI("Búsquedas que propone")}</h4><ul class="query-list">${queries.map((query,index)=>`<li><span>${esc(query)}</span><button class="button small" data-add-query="${esc(id)}" data-query-index="${index}" data-query-source="neighborhood" data-focus-key="add-query:${esc(id)}:barrio:${index}">${trUI("Añadir al nicho")}<span class="sr-only">: ${esc(query)}</span></button></li>`).join('')}</ul>`:''}${stageFooter(trUI('Respuestas sintéticas del barrio; no cuentan como origen ni validan demanda'),answer)}</section>`;
}

// ---- Signals view -----------------------------------------------------------

// The order of the menus: what is free and needs nothing first, then the paid one, then the one that needs a way in.
const DEFAULT_SOURCES=Object.freeze(['app_store','hacker_news','stack_exchange','web_scout','reddit']);
export const RUN_SOURCES=Object.freeze([...DEFAULT_SOURCES,'github_issues','discourse']);
const SOURCE_HELP={github_issues:trUI('Incidencias abiertas en los repositorios del nicho'),discourse:trUI('Conversaciones públicas de las categorías y etiquetas del nicho'),app_store:trUI('Reseñas que dicen qué les falta a las apps'),hacker_news:trUI('Historias y comentarios recientes'),stack_exchange:trUI('Preguntas de quien busca una herramienta'),web_scout:trUI('Búsqueda web con citas'),reddit:trUI('Publicaciones del último año')};
const SOURCE_SHORT={github_issues:'GitHub',discourse:'Discourse',app_store:'App Store',hacker_news:'Hacker News',stack_exchange:'Stack Exchange',web_scout:'Web',reddit:'Reddit'};
// The Stack Exchange site a query searches when it names none, and what a site name may hold. The server checks again.
const STACK_DEFAULT_SITE='softwarerecs',STACK_SITE=/^[a-z0-9](?:[a-z0-9.-]{0,38}[a-z0-9])?$/;
/** The one line under Reddit when it is searched inside the owner's Chrome; the page carries the same text in Configuración. */
export const REDDIT_CHROME_HELP=trUI('Busca con tu sesión de Reddit en Chrome. Necesita Chrome abierto.');
// The daily search runs with nobody in front: under Reddit it only adds what that asks for.
const REDDIT_CHROME_DAILY=trUI('Necesita Chrome abierto a esa hora');
/** The one line under the Stack Exchange field of a niche; the page carries the same text. */
export const STACK_QUERY_HELP=trUI('En inglés. Por defecto, Software Recommendations. Para otro sitio, usa su prefijo, como «webapps: split expenses».');
/**
 * The site and the words of a Stack Exchange query, as the server reads them; null when the site is not a valid name or nothing is left to search.
 * A colon is only ever the mark of the site: a first colon after anything but one word is a misspelt site, and an address is not a query.
 */
export function stackQueryParts(value) {
 if(typeof value!=='string')return null;
 const query=value.replace(/\s+/g,' ').trim(),prefix=/^([^\s:]+)\s?:\s?(.*)$/.exec(query);
 if(prefix?prefix[2].startsWith('//'):query.includes(':'))return null;
 const site=prefix?prefix[1].toLowerCase():STACK_DEFAULT_SITE,words=(prefix?prefix[2]:query).trim();
 return STACK_SITE.test(site)&&words.length>=2?{site,query:words}:null;
}
const RUN_STATUS={completed:trUI('Completada'),stopped:trUI('Detenida'),failed:trUI('Fallida'),interrupted:trUI('Interrumpida'),partial:trUI('Parcial')};
const ANALYSIS_STATUS={stopped:trUI('Detenido'),failed:trUI('Fallido'),interrupted:trUI('Interrumpido'),partial:trUI('Parcial')};
const LANGUAGES={es:trUI('Español'),en:trUI('Inglés')};
const QUERY_FIELDS={webQueries:trUI('Consultas web'),hnQueries:trUI('Consultas de Hacker News'),stackQueries:trUI('Consultas de Stack Exchange'),redditQueries:trUI('Consultas de Reddit'),appStoreTerms:trUI('Términos de App Store')};
export const QUERY_FIELD_OPTIONS=Object.freeze(Object.entries(QUERY_FIELDS));
export const LIST_PAGE_SIZE=10;
export const QUEUE_PAGE_SIZE=4;

export function listPage(total,offset,limit=LIST_PAGE_SIZE) {
 const last=Math.max(0,Math.ceil(total/limit)-1)*limit;
 return {total,limit,offset:Math.min(Math.floor(count(offset)/limit)*limit,last)};
}

export function renderListPagination({total,offset,limit},{list,label}) {
 if(total<=limit)return '';
 const start=offset+1,end=Math.min(offset+limit,total),key=esc(list);
 const range=start===end?integer(start):`${integer(start)}–${integer(end)}`;
 const button=(target,direction,caption,off)=>`<button type="button" class="button small" aria-label="${trUI("Página")} ${direction==='previous'?trUI('anterior'):trUI('siguiente')}" data-list-page="${key}" data-page-offset="${target}" data-focus-key="page:${key}:${direction}" ${disabled(off)}>${caption}</button>`;
 return `<nav class="list-page" aria-label="${esc(label)}">${button(Math.max(0,offset-limit),'previous',trUI('Anterior'),offset===0)}<span id="page-${key}-range" role="status">${range} ${trUI("de")} ${integer(total)}</span>${button(end,'next',trUI('Siguiente'),end===total)}</nav>`;
}
// The grade bar grows one step per independent origin and stops at this many; the figure beside it is never capped.
const LEY_CAP=20;
const PRIORITY_NAMES={high:trUI('alta'),medium:'media',low:trUI('baja')};
// Each priority has its pigment and its pattern, so no state hangs on colour alone.
const PRIORITY_PIGMENTS={high:'azurita',medium:'ocre',low:'hierro'};
export const SIGNAL_PANELS=Object.freeze(['manual']);
const whole=number=>typeof number==='number'&&Number.isSafeInteger(number)&&number>=0;

function clusterTotalsOf(value,listed) {
 if(!record(value))return null;
 const {all,needs,defects,ownerOnly,solverPending,ready,covered,inactive}=value;
 if(!(whole(all)&&whole(needs)&&whole(defects)&&needs+defects===all&&all>=listed))return null;
 // The two counts of the third version of the rules. A server from before it sends neither: they stay unknown.
 // `ready`, `covered` and `inactive` came on 2026-11-16; a server from before them sends none.
 return {all,needs,defects,ownerOnly:whole(ownerOnly)&&ownerOnly<=defects?ownerOnly:null,solverPending:whole(solverPending)&&solverPending<=all?solverPending:null,
  ready:whole(ready)&&ready<=needs?ready:null,covered:whole(covered)&&covered<=defects?covered:null,inactive:whole(inactive)?inactive:null};
}
/** The server's counts of «Para revisar», «Falta evidencia» and «Decididos» over every stored problem; null when not whole numbers. */
function clusterStagesOf(value) {
 if(!record(value))return null;
 const {play,waiting,decided}=value;
 return whole(play)&&whole(waiting)&&whole(decided)?{play,waiting,decided}:null;
}
function reclassificationProgressOf(value) {
 if(!record(value))return null;
 const {total,reviewed,pending}=value;
 return whole(total)&&total>0&&whole(reviewed)&&whole(pending)&&pending===total-reviewed?{total,reviewed,pending}:null;
}
const PROGRESS_PHASES={
 download:trUI('Consultando fuentes'),analyze:trUI('Analizando'),group:trUI('Agrupando señales'),classify:trUI('Clasificando problemas'),
 sync:trUI('Actualizando fichas'),research:trUI('Investigando'),compare:trUI('Comparando problemas'),
};
const PROGRESS_UNITS={niches:[trUI('nicho'),trUI('nichos')],items:[trUI('entrada'),trUI('entradas')],opportunities:[trUI('oportunidad'),trUI('oportunidades')]};
const PROGRESS_NAMES={search:trUI('de la búsqueda'),analysis:trUI('del análisis'),merge:trUI('de la unión de problemas')};
function jobProgressOf(value,runningKind) {
 if(!record(value))return null;
 const {kind,phase,unit,total,completed,pending,deferred}=value;
 if(typeof kind!=='string'||!Object.hasOwn(PROGRESS_NAMES,kind)||(kind==='analysis'?'search':kind)!==runningKind)return null;
 if(typeof phase!=='string'||!Object.hasOwn(PROGRESS_PHASES,phase)||typeof unit!=='string'||!Object.hasOwn(PROGRESS_UNITS,unit))return null;
 if(!whole(total)||!whole(completed)||!whole(pending)||pending!==total-completed)return null;
 return {kind,phase,unit,total,completed,pending,deferred:kind==='analysis'&&unit==='items'&&whole(deferred)?deferred:0};
}
/** Uncapped counts of everything stored. Null unless they are whole numbers that fit inside one another. */
function funnelOf(value) {
 if(!record(value))return null;
 const {items,itemsPending,itemsIrrelevant,itemsError,signals,signalsUnclustered,problems,problemsOwnerOnly}=value;
 const counted=whole(problems)&&whole(problemsOwnerOnly)&&problemsOwnerOnly<=problems;
 return [items,itemsPending,itemsIrrelevant,itemsError,signals,signalsUnclustered].every(whole)&&signals<=items&&itemsPending+itemsIrrelevant+itemsError<=items-signals&&signalsUnclustered<=signals
  ?{items,itemsPending,itemsIrrelevant,itemsError,signals,signalsUnclustered,problems:counted?problems:null,problemsOwnerOnly:counted?problemsOwnerOnly:null}:null;
}
/**
 * The counts of the filter over every stored problem: the server's totals, or the list itself when it sends none.
 * What the totals leave unknown is counted on the list only when the list is everything there is.
 */
function storedCounts(data) {
 const listed=clusterFilterCounts(data.clusters),totals=data.clusterTotals,complete=!totals||totals.all===listed.all;
 // Problems the model classified before it was asked who can solve them: the next reclassification takes them first.
 if(!totals)return {...listed,solverPending:data.clusters.filter(cluster=>natureOf(cluster.nature)&&cluster.natureSource==='model'&&!solverOf(cluster.solver)).length};
 // Totals that come without `solverPending` are those of a process started before the third version of the rules:
 // counting the list here would promise a review that process cannot do. It stays unknown.
 return {...totals,ownerOnly:totals.ownerOnly??data.funnel?.problemsOwnerOnly??(complete?listed.ownerOnly:null),solverPending:totals.solverPending};
}

/** Shapes whatever GET /api/signals returned into what the view reads, with safe defaults. */
export function normalizeSignals(data) {
 const source=record(data)?data:{},given=record(source.sources)?source.sources:{};
 const refs=value=>records(value).map(item=>({id:text(item.id,64),name:text(item.name,80)})).filter(item=>item.id).slice(0,40);
 const defaults=record(source.nicheDefaults)?source.nicheDefaults:{};
 const availability=value=>({available:record(value)&&value.available===true,reason:record(value)?text(value.reason,600):''});
 const named=value=>records(value).filter(item=>typeof item.id==='string'&&item.id.length>0&&item.id.length<=200);
 const limits=record(source.scheduleLimits)?source.scheduleLimits:{},amount=value=>typeof value==='number'&&Number.isFinite(value)&&value>0;
 const running=source.running===true,kind=source.runningKind;
 const runningKind=running?(kind==='reclassify'||kind==='merge'?kind:'search'):null;
 const nextSearch=(schedule,fallback)=>{
  const clock=source.searchClock?.[schedule];
  return [clock?.coverage?.resumeAt,clock?.nextAt,fallback].find(whole)??null;
 };
 return {
  niches:named(source.niches),clusters:named(source.clusters),unclustered:records(source.unclustered),unclusteredPage:record(source.unclusteredPage)?source.unclusteredPage:null,runs:records(source.runs),
  page:record(source.page)&&CLUSTER_FILTERS.includes(source.page.filter)&&whole(source.page.total)&&whole(source.page.offset)&&whole(source.page.limit)&&source.page.limit>0?source.page:null,
  channelSample:records(source.channelSample),
  discourseHosts:texts(source.discourseHosts,30,120),
  nicheReport:record(source.nicheReport)?source.nicheReport:{},
  sourceChecks:record(source.sourceChecks)?source.sourceChecks:{},
  searchClock:record(source.searchClock)?source.searchClock:{},
  heldNiches:texts(source.heldNiches,40,64),
  nextDailyAt:nextSearch('daily'),
  activity:records(source.activity),
  manualOverlapCheck:source.manualOverlapCheck===true,
  captureBudget:record(source.captureBudget)?source.captureBudget:null,
  dailyResearch:record(source.dailyResearch)?{limit:Math.min(count(source.dailyResearch.limit),3),configured:source.dailyResearch.configured===true,
   paused:source.dailyResearch.paused===true,consecutive:count(source.dailyResearch.consecutive)}:null,
  pendingItems:count(source.pendingItems),running,
  // What the single signals job is doing; anything but a reclassification or a merge reads as a search.
  runningKind,
  classificationPlan:classificationPlanOf(source.classificationPlan),
  reclassificationProgress:runningKind==='reclassify'?reclassificationProgressOf(source.reclassificationProgress):null,
  jobProgress:jobProgressOf(source.jobProgress,runningKind),
  // How many problems «Unir problemas relacionados» would compare. A process from before that step sends no count:
  // until Assay restarts there is nothing it can unite.
  mergeCandidates:count(source.mergeCandidates),
  mergeOutdated:source.mergeOutdated===true||(record(source.clusterTotals)&&!whole(source.mergeCandidates)),
  // Pending items per niche: only those of the niches a search processes get analysed.
  pendingByNiche:Object.fromEntries(Object.entries(record(source.pendingByNiche)?source.pendingByNiche:{}).map(([id,value])=>[id,count(value)]).filter(([,value])=>value)),
  errorItems:count(source.errorItems),
  // Real counts over every stored problem; `clusters` may be a capped list. Null when the server sends none that add up.
  clusterTotals:clusterTotalsOf(source.clusterTotals,named(source.clusters).length),clusterStages:clusterStagesOf(source.clusterStages),
  funnel:funnelOf(source.funnel),
  // The page is read from disk on every load; the process that answers is not. One started before the third version
  // of the rules sends its totals without `solverPending` and its sources without Reddit: until Assay restarts, the
  // panel must not offer what that process cannot do.
  rulesOutdated:source.rulesOutdated===true||(record(source.clusterTotals)&&!whole(source.clusterTotals.solverPending)),
  redditOutdated:source.redditOutdated===true||(record(source.sources)&&!record(given.reddit)),
  // The same for a process from before Stack Exchange was a source: it would drop the queries of a niche and refuse the source.
  stackOutdated:source.stackOutdated===true||(record(source.sources)&&!record(given.stack_exchange)),
  // How Reddit is searched when it is available: with the owner's application ('oauth') or inside the owner's Chrome ('opencli').
  redditVia:record(given.reddit)&&given.reddit.available===true&&(given.reddit.via==='opencli'||given.reddit.via==='oauth')?given.reddit.via:null,
  // Sources of the daily search, in the order of the menu. Null when the server does not say: that process still uses every source.
  scheduleSources:Array.isArray(source.scheduleSources)?RUN_SOURCES.filter(name=>source.scheduleSources.includes(name)):null,
  // What adopting the current default niches would change; empty lists when the server says nothing.
  nicheDefaults:{add:refs(defaults.add),update:refs(defaults.update),edited:refs(defaults.edited),retire:refs(defaults.retire)},
  classificationStalled:count(source.classificationStalled),
  nicheStats:nicheStatsOf(source.nicheStats),
  scheduleLimits:amount(limits.runCapUsd)&&amount(limits.reserveUsd)?{runCapUsd:limits.runCapUsd,reserveUsd:limits.reserveUsd,hardCap:limits.hardCap===true,blockedReason:text(limits.blockedReason,600)}:null,
  sources:Object.fromEntries([...RUN_SOURCES,'manual'].filter(name=>!optionalField[name]||record(given[name])).map(name=>[name,availability(given[name])])),
  minIndependentSignals:count(source.thresholds?.minIndependentSignals)||3,
  schedule:source.schedule==='daily'?'daily':'off',claude:availability(source.claude),
  // The weekly pass of the web scout. Null when the server does not say: that process cannot run it until Assay restarts.
  weekly:record(source.weekly)?{on:source.weekly.schedule==='weekly',
   niches:(Array.isArray(source.weekly.niches)?source.weekly.niches:[]).filter(id=>typeof id==='string'&&id.length>0&&id.length<=64).slice(0,40),
   nextAt:nextSearch('weekly',source.weekly.nextAt)}:null,
  maxAutoResearch:Math.min(3,count(source.maxAutoResearch)),
  lastAutoResearch:record(source.lastAutoResearch)?source.lastAutoResearch:null,
 };
}

// What the single signals job is doing, as each sentence needs it. Anything unknown reads as a search.
const JOBS={
 search:{noun:trUI('búsqueda'),running:trUI('Hay una búsqueda en curso.'),status:trUI('Búsqueda en curso; puede tardar varios minutos.'),note:trUI('Tarda varios minutos.')},
 reclassify:{noun:trUI('reclasificación'),running:trUI('Hay una reclasificación en curso.'),status:trUI('Reclasificación en curso.'),note:trUI('Reclasificación en curso.')},
 merge:{noun:trUI('unión de problemas'),running:trUI('Hay una unión de problemas en curso.'),status:trUI('Unión de problemas en curso.'),note:trUI('Unión de problemas en curso.')},
};
function jobOf(data) {
 const kind=record(data)?data.runningKind:null;
 return JOBS[typeof kind==='string'&&Object.hasOwn(JOBS,kind)?kind:'search'];
}
const jobRunningReason=data=>data?.jobProgress?.kind==='analysis'?trUI('Hay un análisis en curso.'):jobOf(data).running;
/** The name of what is running, for a sentence: «la búsqueda», «la reclasificación» or «la unión de problemas». */
export const signalsJobNoun=data=>jobOf(data).noun;
function reclassificationCounts({total,reviewed,pending}) {
 return [`${integer(reviewed)} ${trUI("de")} ${integer(total)} ${reviewed===1?trUI('revisado'):trUI('revisados')}`,plural(pending,trUI('pendiente'),trUI('pendientes'))];
}
function progressPresentation(data) {
 const reclass=data.runningKind==='reclassify'?data.reclassificationProgress:null;
 if(reclass)return {...reclass,completed:reclass.reviewed,title:trUI('Reclasificando'),status:trUI('Reclasificación en curso'),name:trUI('de la reclasificación'),counts:reclassificationCounts(reclass)};
 const progress=data.jobProgress;
 if(!progress)return null;
 const {kind,phase,unit,total,completed,pending,deferred}=progress;
 const title=PROGRESS_PHASES[phase];
 const counts=total?[`${integer(completed)} ${trUI("de")} ${plural(total,...PROGRESS_UNITS[unit])}`,plural(pending,trUI('pendiente'),trUI('pendientes'))]:[];
 if(deferred)counts.push(`${integer(deferred)} ${trUI("para otra pasada")}`);
 return {...progress,title,status:title,name:PROGRESS_NAMES[kind],counts};
}
/** What the single signals job is doing, in words; '' when nothing runs. The panel announces it from a region that outlives repaints. */
export function signalsStatus(data) {
 if(!record(data)||data.running!==true)return '';
 const progress=progressPresentation(data);
 return progress?`${[progress.status,...progress.counts].join('. ')}.`:jobOf(data).status;
}

/** What «Buscar» would send, and why it cannot run if it cannot. */
export function runPlan(data,{sources=DEFAULT_SOURCES,nicheIds=null,autoResearch=0,repeatDaily=false}={}) {
 const enabled=data.niches.filter(niche=>niche.enabled===true);
 const selected=enabled.filter(niche=>(nicheIds===null||array(nicheIds).includes(niche.id))&&!data.heldNiches?.includes(niche.id));
 const requested=RUN_SOURCES.filter(name=>array(sources).includes(name)&&data.sources[name]?.available);
 // A replay must send exactly the stored list, including feeds with no active niche.
 const chosen=repeatDaily?requested:requested.filter(name=>!optionalField[name]||selected.some(niche=>array(niche[optionalField[name]]).length));
 let blockedReason=null;
 if(data.running)blockedReason=jobRunningReason(data);
 else if(!data.claude.available)blockedReason=trUI(data.claude.reason)||trUI('El modelo no está disponible. Revisa la configuración.');
 else if(!data.niches.length)blockedReason=trUI('Crea un nicho antes de buscar señales.');
 else if(!enabled.length)blockedReason=trUI('Activa al menos un nicho.');
 else if(!selected.length)blockedReason=data.heldNiches?.length?trUI('Elige un nicho sin consumo pendiente o revisa Consumo.'):trUI('Elige al menos un nicho.');
 // A search only analyses the pending items of the niches it processes; the rest keep waiting.
 const known=record(data.pendingByNiche)?data.pendingByNiche:{};
 const pendingSelected=Math.min(data.pendingItems,selected.reduce((sum,niche)=>sum+(Object.hasOwn(known,niche.id)?count(known[niche.id]):0),0));
 if(!blockedReason&&requested.length&&!chosen.length)blockedReason=trUI('Añade repositorios de GitHub o canales de Discourse en los nichos elegidos.');
 if(!blockedReason&&!chosen.length&&!pendingSelected)blockedReason=trUI('Elige al menos una fuente, o pega una queja para analizarla.');
 const body={sources:chosen,autoResearch:data.dailyResearch?.paused?0:Math.min(data.maxAutoResearch,count(autoResearch))};
 if(selected.length<enabled.length)body.nicheIds=selected.map(niche=>niche.id);
 return {body,blockedReason,pendingOnly:!chosen.length,selectedNicheIds:selected.map(niche=>niche.id),pendingSelected,pendingElsewhere:data.pendingItems-pendingSelected};
}

const webQueryCount=(data,ids)=>data.niches.filter(niche=>niche.enabled===true&&ids.includes(niche.id)).reduce((total,niche)=>total+Math.min(array(niche.webQueries).length,count(data.captureBudget?.webQueriesPerNiche)||8),0);
const webScope=(data,ids)=>plural(webQueryCount(data,ids),trUI('consulta web posible'),trUI('consultas web posibles'));
const researchScope=(limit,daily)=>limit
 ?`${trUI("Hasta")} ${plural(limit,trUI('investigación'),trUI('investigaciones'))} ${daily?trUI('de fichas pendientes, incluidas las anteriores'):trUI('de fichas nuevas')}${trUI(". Se cobran aparte del tope de captación.")}`
 :trUI('Sin investigación posterior.');

/** Freeze the exact scope shown before confirming. Later changes invalidate the preview. */
export function capturePlan(data,state={},daily=false,analysis=false){
 const policy=data.dailyResearch;
 const plan=analysis?pendingAnalysisPlan(data,state.nicheIds):runPlan(data,daily?{repeatDaily:true,sources:data.scheduleSources,autoResearch:policy?.paused?0:policy?.limit}:state);
 // Even with no downloads the pipeline can classify old clusters in each
 // selected niche. «Analizar pendientes» should pay only for niches with a queue.
 const ids=analysis?plan.selectedNicheIds.filter(id=>count(data.pendingByNiche?.[id])>0):plan.selectedNicheIds;
 const body={...plan.body,nicheIds:ids};
 const selected=data.niches.filter(niche=>ids.includes(niche.id));
 if(selected.length&&selected.every(niche=>whole(niche.updatedAt)))body.nicheRevisions=selected.map(niche=>niche.updatedAt);
 if(daily){
  body.repeatDaily=true;
  if(data.scheduleLimits?.blockedReason)plan.blockedReason=data.scheduleLimits.blockedReason;
  if(body.sources.length!==data.scheduleSources?.length)plan.blockedReason=trUI('Una fuente de la diaria no está disponible. Revisa las fuentes guardadas.');
  // A daily search can also investigate previously collected cards without downloading anything.
  if(!body.sources.length&&body.autoResearch&&ids.length&&!data.running&&data.claude.available&&!data.scheduleLimits?.blockedReason&&!data.scheduleSources?.length)plan.blockedReason=null;
 }
 const queries=body.sources.includes('web_scout')?webQueryCount(data,ids):0;
 return {daily,body,queries,blockedReason:plan.blockedReason,...(analysis?{analysis,pendingInBatch:plan.pendingInBatch}: {})};
}

function renderRunConfirmation(data,state,locked){
 const preview=state.confirmRun;
 if(!preview||!data.dailyResearch)return '';
 const {daily,body,queries,analysis}=preview,limits=data.scheduleLimits;
 const labels=analysis?`${plural(preview.pendingInBatch,trUI('entrada pendiente'),trUI('entradas pendientes'))} ${trUI("· hasta")} ${body.maxItemsPerNiche} ${trUI("por nicho")}`:body.sources.map(name=>SOURCES[name]).join(', ')||trUI('Solo pendientes');
 const budget=data.captureBudget?.research;
 const balance=Number.isFinite(budget?.remainingUsd)?` ${trUI("Quedan")} ${amount(budget.remainingUsd)} ${trUI("en investigación")}${Number.isFinite(data.captureBudget?.remainingUsd)?` ${trUI("y")} ${amount(data.captureBudget.remainingUsd)} ${trUI("en el ciclo")}`:''}.`:'';
 const niches=data.niches.filter(item=>body.nicheIds.includes(item.id)).map(item=>esc(text(item.name,80)||item.id));
 const scope=`<details data-evidence="confirmed-niches"><summary data-focus-key="confirmed-niches">${trUI("Ver nichos incluidos")}</summary><p>${niches.join(', ')}</p></details>`;
 const terms=data.captureBudget?.localModel?trUI('El modelo se ejecuta en Ollama. Las fuentes seleccionadas pueden conectarse a internet.'):daily?`${trUI("Captación hasta")} ${amount(limits.runCapUsd)}${trUI(". Se mantienen")} ${amount(limits.reserveUsd)} ${trUI("para trabajo manual.")}`:analysis?trUI('El análisis se cobra por uso y puede usar la reserva de la diaria.'):trUI('Captación y análisis de pago. Esta búsqueda puede usar la reserva de la diaria.');
 const cap=daily||data.captureBudget?.localModel?'':`<label>${trUI("Tope de captación en USD")}<input id="signal-capture-cap" name="captureCapUsd" data-focus-key="capture-cap" type="number" step="0.01" min="0.01" ${budget?.limitUsd>0?`max="${esc(budget.limitUsd)}"`:''} value="${esc(state.captureCap??'1.00')}" required></label>`;
 const chrome=body.sources.includes('reddit')&&data.redditVia==='opencli'?`<p>${esc(REDDIT_CHROME_HELP)}</p>`:'';
 return `<form class="run-confirm" id="signals-run-confirm"><strong>${analysis?trUI('Analizar pendientes'):daily?trUI('Repetir diaria'):trUI('Búsqueda personalizada')} · ${plural(body.nicheIds.length,trUI('nicho'),trUI('nichos'))}</strong><p>${esc(labels)}${body.sources.includes('web_scout')?` · ${plural(queries,trUI('consulta web posible'),trUI('consultas web posibles'))}`:''}</p>${scope}${chrome}<p>${terms} ${data.captureBudget?.localModel?'':researchScope(body.autoResearch,daily)+balance}</p>${cap}<div class="run-confirm-actions"><button class="button primary" type="submit" data-focus-key="confirm-run" ${disabled(locked)}>${analysis?trUI('Confirmar análisis'):trUI('Confirmar búsqueda')}</button><button type="button" class="button" data-action="signals-cancel-run">${trUI("Cancelar")}</button></div></form>`;
}

// Keep the advertised batch and the request aligned even if the server's default changes.
const ANALYSIS_ITEMS_PER_NICHE=40;
export function pendingAnalysisPlan(data,nicheIds){
 const plan=runPlan(data,{sources:[],nicheIds,autoResearch:0});
 const batch=plan.selectedNicheIds.reduce((sum,id)=>sum+Math.min(ANALYSIS_ITEMS_PER_NICHE,count(data.pendingByNiche?.[id])),0);
 return {...plan,pendingInBatch:Math.min(plan.pendingSelected,batch),body:{...plan.body,maxItemsPerNiche:ANALYSIS_ITEMS_PER_NICHE}};
}

// A run without a kind is from before reclassifications existed: it was a search. Either the run or its summary may say otherwise.
const OTHER_RUNS=['reclassify','merge'];
const runKind=run=>OTHER_RUNS.includes(run.kind)?run.kind:record(run.summary)&&OTHER_RUNS.includes(run.summary.kind)?run.summary.kind:'search';
const isSearch=run=>runKind(run)==='search';
const isAnalysisOnly=run=>Array.isArray(run?.summary?.sources)&&run.summary.sources.length===0;
export const lastSearch=data=>data.runs.find(isSearch)||null;
export const lastReclassification=data=>data.runs.find(run=>runKind(run)==='reclassify')||null;
export const lastMerge=data=>data.runs.find(run=>runKind(run)==='merge')||null;

/**
 * What «Unir problemas relacionados» would do, and why it cannot if it cannot. `count` is how many problems the
 * model would compare: the addressable ones of every niche with at least two. Null against a process from before
 * this step, which cannot unite anything until it restarts. `body` is what POST /api/signals/merge-related takes.
 */
export function mergePlan(data) {
 const outdated=data.mergeOutdated===true;
 let blockedReason=null;
 if(data.running)blockedReason=jobRunningReason(data);
 else if(outdated)blockedReason=trUI('Reinicia Assay para unir problemas: el proceso en marcha es anterior a este paso.');
 else if(!data.claude.available)blockedReason=trUI(data.claude.reason)||trUI('El modelo no está disponible. Revisa la configuración.');
 else if(!data.mergeCandidates)blockedReason=trUI('Nada que unir: hace falta un nicho con al menos dos problemas abordables.');
 return {count:outdated?null:data.mergeCandidates,blockedReason,outdated,body:{}};
}

/** Scope comes from the full server snapshot, never the visible page or the last run. */
function classificationPlanOf(value){
 if(!record(value)||!record(value.estimates)||!record(value.reasons))return null;
 const {token,version,pending,stale,all,inactive,manual,estimates,reasons}=value;
 if(![token,version].every(field=>typeof field==='string'&&field.length<=512&&field.trim()===field&&field.length>0&&text(field,512)===field))return null;
 if(![pending,stale,all,inactive,manual,all+inactive,pending+stale].every(whole)||pending+stale>all)return null;
 if(!['pending','stale','all','includingInactive'].every(key=>estimates[key]===null||Number.isFinite(estimates[key])&&estimates[key]>=0))return null;
 const breakdown=['evidence','rules','uncertain','conflict'].map(key=>reasons[key]);
 if(!breakdown.every(whole)||breakdown.reduce((sum,n)=>sum+n,0)!==stale)return null;
 return {token,version,pending,stale,all,inactive,manual,estimates,reasons};
}

export function reclassifyPlan(data,{scope='pending',includeInactive=false,confirmAll=false}={}) {
 const plan=classificationPlanOf(data.classificationPlan);
 const outdated=!plan||data.rulesOutdated===true;
 const all=scope==='all',valid=['pending','stale','all'].includes(scope);
 const inactive=all&&includeInactive===true;
 const count=valid&&plan?plan[scope]+(inactive?plan.inactive:0):null;
 const estimate=valid&&plan?plan.estimates[inactive?'includingInactive':scope]:null;
 let blockedReason=null;
 if(data.running)blockedReason=jobRunningReason(data);
 else if(data.rulesOutdated)blockedReason=trUI('Reinicia Assay para aplicar las reglas nuevas: el proceso en marcha es anterior a ellas.');
 else if(!plan)blockedReason=trUI('No se ha recibido un plan de clasificación válido. Actualiza Assay antes de continuar.');
 else if(!data.claude.available)blockedReason=trUI(data.claude.reason)||trUI('El modelo no está disponible. Revisa la configuración.');
 else if(!valid||typeof includeInactive!=='boolean'||(!all&&(includeInactive||confirmAll)))blockedReason=trUI('Revisa el alcance elegido.');
 else if(!plan.all&&!plan.inactive)blockedReason=plan.manual?trUI('Nada que reclasificar: todos los problemas los clasificaste tú.'):trUI('Aún no hay problemas que reclasificar.');
 else if(!count)blockedReason=all?trUI('No hay problemas elegibles en los nichos activos.'):scope==='pending'?trUI('No hay clasificaciones pendientes.'):trUI('No hay clasificaciones desactualizadas.');
 else if(all&&confirmAll!==true)blockedReason=trUI('Confirma el alcance y el coste antes de reclasificar todo.');
 const body=blockedReason?null:{scope,planToken:plan.token,...(all&&{confirmAll:true,includeInactive})};
 return {scope,count,estimate,blockedReason,outdated,body};
}

function runNumbers(run) {
 const summary=record(run?.summary)?run.summary:{},bySource=record(summary.itemsBySource)?summary.itemsBySource:{};
 const items=[...RUN_SOURCES,'manual'].map(name=>[name,count(bySource[name])]).filter(([,value])=>value);
 return {summary,items,total:items.reduce((sum,[,value])=>sum+value,0),analyzed:count(summary.itemsAnalyzed),signals:count(summary.signals),
  created:count(summary.opportunitiesCreated),updated:count(summary.opportunitiesUpdated),duplicates:count(summary.duplicates)};
}
/** Unions made, problems that went into them and fichas they brought to the threshold. Runs from before this step carry none of it. */
function mergeNumbers(run) {
 const summary=record(run?.summary)?run.summary:{};
 return {summary,counted:whole(summary.merges),merges:count(summary.merges),problems:count(summary.problemsMerged),cards:count(summary.mergeCards)};
}
/** «3 uniones · 1 ficha nueva»: what the unions of a run left, in the words of its log. */
const mergeLine=numbers=>`${plural(numbers.merges,trUI('unión'),trUI('uniones'))} · ${plural(numbers.cards,trUI('oportunidad nueva'),trUI('oportunidades nuevas'))}`;
function reclassifyNumbers(run) {
 const summary=record(run?.summary)?run.summary:{};
 // A failure outside the pipeline leaves a summary with no counts at all: nothing was reviewed and nothing is invented.
 return {summary,counted:whole(summary.clustersReviewed),due:count(summary.clustersDue),reviewed:count(summary.clustersReviewed),kept:count(summary.clustersKept),
  nature:count(summary.natureChanged),captive:count(summary.captiveChanged),classified:count(summary.clustersClassified),raised:count(summary.priorityRaised),lowered:count(summary.priorityLowered),
  // A reclassification from before the third version of the rules has no such count: null, and nothing is said.
  ownerOnly:whole(summary.ownerOnly)?summary.ownerOnly:null};
}

const runFailure=(run,summary,name=trUI('La búsqueda de señales'))=>text(summary.stopReason,400)||texts(summary.errors,1,400)[0]||(run.status==='failed'?`${name} ${trUI("falló.")}`:`${name} ${trUI("se detuvo antes de terminar.")}`);

/** A recovered interruption can be newer than the last pipeline run and never have produced its own result. */
function latestSearch(data) {
 const last=lastSearch(data),recent=data.activity?.find(item=>typeof item.status==='string'&&Object.hasOwn(RUN_STATUS,item.status)&&item.status!=='stopped');
 const failedDuringAttempt=recent?.status==='failed'&&last?.status==='failed'&&!recent.runId
  &&whole(recent.startedAt)&&whole(last.startedAt)&&whole(recent.finishedAt)
  &&recent.startedAt<=last.startedAt&&last.startedAt<=recent.finishedAt;
 const same=last&&recent&&((typeof recent.runId==='string'&&recent.runId===last.id)||failedDuringAttempt);
 const later=recent&&recent.status!=='completed'&&(!last||recent.startedAt>=last.finishedAt);
 const attempt=same||later?recent:null,run=later&&!same?null:last;
 const status=attempt?.status==='interrupted'||(!run||run.status==='completed')?attempt?.status??run?.status:run.status;
 return {run,attempt,status};
}

/** What to tell the owner when the job that was running ends: `kind` is what it was doing. */
export function runOutcome(data,kind='search') {
 if(kind==='reclassify') {
  const run=lastReclassification(data);
  if(!run)return {message:trUI('Reclasificación terminada.'),error:false};
  const numbers=reclassifyNumbers(run);
  if(run.status!=='completed')return {message:runFailure(run,numbers.summary,trUI('La reclasificación')),error:true};
  return {message:`${trUI("Reclasificación terminada:")} ${plural(numbers.reviewed,trUI('problema revisado'),trUI('problemas revisados'))}, ${numbers.nature===1?trUI('1 cambia'):`${integer(numbers.nature)} ${trUI("cambian")}`} ${trUI("de naturaleza")}${numbers.ownerOnly?` ${trUI("y")} ${numbers.ownerOnly===1?trUI('1 pasa'):`${integer(numbers.ownerOnly)} ${trUI("pasan")}`} ${trUI("a «solo lo arregla su dueño»")}`:''}.`,error:false};
 }
 if(kind==='merge') {
  const run=lastMerge(data);
  if(!run)return {message:trUI('Unión de problemas terminada.'),error:false};
  const numbers=mergeNumbers(run);
  if(run.status!=='completed')return {message:runFailure(run,numbers.summary,trUI('La unión de problemas')),error:true};
  return {message:numbers.merges?`${trUI("Unión terminada:")} ${mergeLine(numbers)}.`:trUI('Unión terminada: no hay problemas que resolvería un mismo producto.'),error:false};
 }
 const {run,status}=latestSearch(data);
 if(isAnalysisOnly(run)){
  if(status&&status!=='completed'&&Object.hasOwn(RUN_STATUS,status))return {message:trUI('Análisis incompleto. Consulta el detalle en Señales.'),error:true};
  const {summary,analyzed}=runNumbers(run);
  const rejected=count(summary.rejectedQuotes),failed=Math.max(0,count(summary.itemErrors)-rejected);
  const pending=[...new Set(array(summary.niches))].reduce((sum,id)=>sum+(typeof id==='string'?count(data.pendingByNiche?.[id]):0),0);
  const parts=[plural(analyzed,trUI('entrada revisada'),trUI('entradas revisadas')),rejected?plural(rejected,trUI('cita rechazada'),trUI('citas rechazadas')):'',failed?plural(failed,trUI('entrada con error'),trUI('entradas con error')):'',pending?`${trUI("quedan")} ${plural(pending,trUI('pendiente'),trUI('pendientes'))}`:''];
  return {message:`${trUI("Análisis terminado.")} ${parts.filter(Boolean).join(' · ')}.`,error:false};
 }
 if(status&&status!=='completed'&&Object.hasOwn(RUN_STATUS,status))return {message:`${trUI("Búsqueda")} ${RUN_STATUS[status].toLowerCase()}${trUI(". Consulta el detalle en Señales.")}`,error:true};
 if(!run)return {message:trUI('Búsqueda de señales terminada.'),error:false};
 const numbers=runNumbers(run),united=mergeNumbers(run).merges;
 return {message:`${trUI("Búsqueda terminada:")} ${plural(numbers.signals,trUI('señal'),trUI('señales'))}${united?`, ${plural(united,trUI('unión'),trUI('uniones'))}`:''} ${trUI("y")} ${plural(numbers.created,trUI('oportunidad nueva'),trUI('oportunidades nuevas'))}.`,error:false};
}

/** An earlier or unsupported report remains readable without being a current recommendation. */
export function hasExplorableReport(card) {
 return card?.research?.recommendation==='explore'&&card.reviewRequired!==true&&opportunityPriority(card)!=='low'
  &&(!isRealSignal(card)||card.research.assessment==='supported');
}

// ---- Search, reclassification and their log ---------------------------------
// The strip reads top to bottom in three levels: what «Buscar» is about to do, what the last search left, and what waits.

const figure=(value,one,many)=>`<span><span class="num">${integer(value)}</span> ${count(value)===1?one:many}</span>`;
// Amounts carry two decimals; the four of the ledger stay in Consumo. A spend too small to show is never shown as zero.
const tiny=value=>typeof value==='number'&&Number.isFinite(value)&&value>0&&value<0.005;
const spentText=value=>tiny(value)?`${trUI("menos de")} <span class="num">0,01</span> USD`:amount(value);
const cost=value=>`<span>${spentText(value)}</span>`;
const brief=(value,now)=>when(value,{time:true,now})||trUI('Sin fecha');
const runState=(status,labels=RUN_STATUS)=>status==='completed'?'':`<span class="run-state" data-status="${status==='failed'?'failed':'stopped'}">${label(labels,status,trUI('Sin estado'))}</span>`;
const detailBlock=(title,content)=>`<div><h3 class="detail-label">${title}</h3>${content}</div>`;

const missingCount=`<span aria-hidden="true">—</span><span class="sr-only">${trUI("Sin datos")}</span>`;
const runField=(name,value)=>`<div><dt>${name}</dt><dd>${value}</dd></div>`;
const runCount=(name,value)=>runField(name,`<span class="num">${integer(value)}</span>`);
const runFold=(name,key,title,body)=>`<details class="run-${name}" data-evidence="${esc(key)}"><summary data-focus-key="${esc(key)}">${title}${icon('chevron')}</summary>${body}</details>`;

/** Only an operation linked to this search can supply the full breakdown. */
function searchCost(run,attempt,current=false) {
 const ledger=attempt?.cost,settled=ledger?.knownUsd??run?.summary?.costUsd;
 if(!Number.isFinite(settled)||settled<0)return current?'':missingCount;
 const phases=ledger?.byPhase;
 const label=phases?trUI('Coste total'):trUI('Consumo registrado');
 if(!phases)return current?`<dl class="run-fields">${runField(label,cost(settled))}</dl>`:`<span class="run-recorded"><span class="sr-only">${label} </span>${spentText(settled)}</span>`;
 const title=`<span${current?'':' class="sr-only"'}>${label} </span>${cost(settled)}`;
 const pending=ledger.reservedUsd>0?runField(trUI('Pendiente de conciliación'),cost(ledger.reservedUsd)):'';
 const detail=runField(trUI('Captación'),cost(phases.capture?.knownUsd??0))+runField(trUI('Investigación automática'),cost(phases.auto_research?.knownUsd??0))+pending;
 return runFold('cost-detail',`run-cost:${run?.id??attempt.id}`,title,`<dl class="run-fields run-cost-lines">${detail}</dl>`);
}

function searchActivity(run,auto) {
 const {summary,items,total,analyzed,duplicates}=runNumbers(run);
 const united=mergeNumbers(run),held=count(summary.lowPriorityHeld);
 const sources=items.length?`<dl class="run-fields run-sources">${runCount(trUI('Descargas'),total)}${items.map(([name,value])=>runCount(sourceLabel(name),value)).join('')}</dl>`:'';
 const counts=[
  duplicates?runCount(trUI('Entradas repetidas'),duplicates):'',
  whole(summary.itemsAnalyzed)?runCount(trUI('Entradas revisadas'),analyzed):'',
  count(summary.rejectedQuotes)?runCount(trUI('Citas rechazadas'),summary.rejectedQuotes):'',
  count(summary.clustersClassified)?runCount(trUI('Problemas clasificados por naturaleza'),summary.clustersClassified):'',
  united.merges?runCount(trUI('Uniones de problemas'),united.merges):'',
  united.merges&&whole(summary.mergeCards)?runCount(trUI('Oportunidades creadas por unión'),united.cards):'',
 ].join('');
 const exactHeld=run?.id&&array(summary.lowPriorityHeldIds).length>0;
 const heldNote=held?`<p id="signals-run-nature">${plural(held,trUI('problema retenido'),trUI('problemas retenidos'))} ${trUI("por prioridad baja")} <button class="text-button" data-cluster-filter="defects" data-focus-key="run-held"${exactHeld?` data-held-run="${esc(run.id)}"`:''}>${exactHeld?(held===1?trUI('Verlo'):trUI('Verlos')):trUI('Ver toda la prioridad baja')}</button></p>`:'';
 const reports=records(auto?.results).filter(report=>whole(report.results)&&whole(report.admitted));
 const research=reports.length?`<dl class="run-fields">${runField(trUI('Informes con citas admitidas'),`${integer(reports.filter(report=>report.admitted>0).length)} ${trUI("de")} ${integer(reports.length)}`)}${reports.map((report,i)=>runField(`${trUI("Informe")} ${i+1}`,`${plural(report.results,trUI('resultado web'),trUI('resultados web'))} · ${plural(report.admitted,trUI('cita admitida'),trUI('citas admitidas'))}`)).join('')}</dl>`:'';
 const body=sources+(counts?`<dl class="run-fields">${counts}</dl>`:'')+heldNote+research;
 return body?runFold('activity',`run-activity:${run.id}`,items.length?trUI('Actividad y fuentes'):trUI('Actividad'),body):'';
}

function runNotices(run,notes,subject) {
 return notes.length?runFold('diagnostics',`diagnostics:${run?.id}`,plural(notes.length,`${trUI("aviso de la")} ${subject}`,`${trUI("avisos de la")} ${subject}`),
  `<ul tabindex="0" aria-label="${trUI("Avisos de la")} ${subject}">${notes.map(note=>{
   const match=/^\[([^\]]+)\]\s+(.+)$/.exec(note);
   return `<li>${match?`<strong>${esc(match[1])}</strong> ${esc(match[2])}`:esc(note)}</li>`;
  }).join('')}</ul>`):'';
}

function searchDetail(data,run,attempt,status) {
 const summary=record(run?.summary)?run.summary:{};
 const auto=run&&data.lastAutoResearch?.runId===run.id&&count(data.lastAutoResearch?.requested)?data.lastAutoResearch:null;
 const autoStopped=text(auto?.stoppedBy,300);
 const reason=run&&run.status!=='completed'?runFailure(run,summary):text(attempt?.detail,300);
 // The operation may carry a truncated copy of an error or of the auto-research stop.
 const entries=[autoStopped,...texts(summary.errors,30,400),...texts(summary.notes,60,400)].filter(Boolean);
 const incident=reason&&!entries.some(note=>note.startsWith(reason)&&note!==reason)?reason:'';
 const notes=[...new Set(entries.filter(note=>note!==incident&&note!==autoStopped))];
 const problem=incident?`<p class="run-failure" data-status="${status==='failed'?'failed':'stopped'}">${esc(incident)}</p>`:'';
 const metrics=[[summary.signals,trUI('Señal'),trUI('Señales')],[summary.newClusters,trUI('Problema nuevo'),trUI('Problemas nuevos')],[summary.opportunitiesCreated,trUI('Oportunidad nueva'),trUI('Oportunidades nuevas')]]
  .filter(([value])=>whole(value)).map(([value,one,many])=>`<li><strong>${integer(value)}</strong> ${value===1?one:many}</li>`).join('');
 const updated=whole(summary.opportunitiesUpdated)?runCount(trUI('Oportunidades actualizadas'),summary.opportunitiesUpdated):'';
 const started=auto?runField(trUI('Investigaciones iniciadas'),`<span class="num">${integer(array(auto.started).length)} ${trUI("de")} ${integer(auto.requested)}</span>`):'';
 const results=metrics?`<ul class="run-results">${metrics}</ul>`:'';
 const followup=updated||started?`<dl class="run-fields">${updated}${started}</dl>`:'';
 const stopped=autoStopped&&autoStopped!==incident?`<p class="run-failure" data-status="stopped">${trUI("Investigación detenida.")} ${esc(autoStopped)}</p>`:'';
 const body=problem+results+followup+stopped+searchCost(run,attempt,true)+searchActivity(run,auto)+runNotices(run,notes,trUI('búsqueda'));
 return body?detailBlock(isAnalysisOnly(run)?trUI('Este análisis'):trUI('Esta búsqueda'),body):'';
}

/** The last union the owner asked for, kept behind «Detalle»: when, how many it made, the fichas they brought and what it cost. */
function mergeDetail(data,now) {
 const run=lastMerge(data);
 if(!run)return '';
 const numbers=mergeNumbers(run),{summary}=numbers;
 const failure=run.status!=='completed'?runFailure(run,summary,trUI('La unión de problemas')):'';
 const notes=[...texts(summary.errors,30,400),...texts(summary.notes,60,400)].filter(note=>note!==failure);
 // A failure outside the pipeline leaves no counts at all: nothing was united and nothing is invented.
 const figures=numbers.counted?`${figure(numbers.merges,trUI('unión'),trUI('uniones'))}${numbers.merges?figure(numbers.problems,trUI('problema unido'),trUI('problemas unidos')):''}${figure(numbers.cards,trUI('oportunidad nueva'),trUI('oportunidades nuevas'))}`:'';
 return detailBlock(trUI('Última unión'),`<p class="dots"><span>${esc(brief(run.finishedAt,now))}</span>${runState(run.status)}${figures}${cost(summary.costUsd)}</p>${failure?`<p class="run-failure" data-status="${run.status==='failed'?'failed':'stopped'}">${esc(failure)}</p>`:''}${runNotices(run,notes,trUI('unión'))}`);
}

/** The last reclassification, kept behind «Detalle»: when, how many it reviewed, what changed and what it cost. */
function reclassificationDetail(data,now) {
 const run=lastReclassification(data);
 if(!run)return '';
 const {summary,counted,due,reviewed,kept,nature,captive,classified,raised,lowered,ownerOnly}=reclassifyNumbers(run);
 const failure=run.status!=='completed'?runFailure(run,summary,trUI('La reclasificación')):'';
 const notes=[...texts(summary.errors,30,400),...texts(summary.notes,60,400)].filter(note=>note!==failure);
 const partial=due&&due!==reviewed;
 // None is a result too: the changes are said even when they are zero. A reclassification from before the third
 // version of the rules has no count of what only its owner can fix, and says nothing of it.
 const changes=[
  figure(nature,trUI('cambia de naturaleza'),trUI('cambian de naturaleza')),
  figure(captive,trUI('cambia de «sin alternativa posible»'),trUI('cambian de «sin alternativa posible»')),
  ownerOnly===null?'':figure(ownerOnly,trUI('pasa a «solo lo arregla su dueño»'),trUI('pasan a «solo lo arregla su dueño»')),
  classified?figure(classified,trUI('clasificado por primera vez'),trUI('clasificados por primera vez')):'',
  `<span>prioridad: <span class="num">${integer(raised)}</span> ${raised===1?trUI('sube'):trUI('suben')}, <span class="num">${integer(lowered)}</span> ${lowered===1?trUI('baja'):trUI('bajan')}</span>`,
  kept?figure(kept,trUI('conserva su clasificación anterior'),trUI('conservan su clasificación anterior')):'',
 ].join('');
 // A failure outside the pipeline leaves no counts at all: nothing was reviewed and nothing is invented.
 const figures=counted?`<span><span class="num">${integer(reviewed)}</span>${partial?` ${trUI("de")} <span class="num">${integer(due)}</span>`:''} ${reviewed===1&&!partial?trUI('revisado'):trUI('revisados')}</span>${changes}`:'';
 const scope=label({pending:trUI('Solo pendientes'),stale:trUI('Desactualizadas'),all:summary.includeInactive===true?trUI('Todo, incluidos nichos inactivos'):trUI('Todo en nichos activos')},summary.scope,'');
 const paid=Number.isFinite(summary.costUsd)&&summary.costUsd>=0?cost(summary.costUsd):'';
 return detailBlock(trUI('Última reclasificación'),`<p class="dots"><span>${esc(brief(run.finishedAt,now))}</span>${scope?`<span>${scope}</span>`:''}${runState(run.status)}${figures}${paid}</p>${failure?`<p class="run-failure" data-status="${run.status==='failed'?'failed':'stopped'}">${esc(failure)}</p>`:''}${runNotices(run,notes,trUI('reclasificación'))}`);
}

function searchHistory(older,activity,now) {
 if(!older.length)return '';
 const cell=value=>`<td class="num">${whole(value)?integer(value):missingCount}</td>`;
 const rows=older.map(item=>{
  const op=activity.find(entry=>entry.runId&&entry.runId===item.id);
  const title=isAnalysisOnly(item)?trUI('Análisis'):op?.trigger==='daily'?trUI('Diaria'):op?.trigger==='weekly'?trUI('Semanal'):op?.trigger==='manual'?'Manual':trUI('Búsqueda');
  const state=runState(op?.status??item.status,isAnalysisOnly(item)?ANALYSIS_STATUS:RUN_STATUS);
  const date=`<th scope="row"><span>${esc(brief(item.finishedAt,now))}</span><span class="run-kind">${title}</span>${state}</th>`;
  return `<tr>${date}${cell(item.summary?.signals)}${cell(item.summary?.opportunitiesCreated)}<td>${searchCost(item,op)}</td></tr>`;
 }).join('');
 return `<div class="run-history-wrap"><h3 class="detail-label" id="run-history-label">${trUI("Búsquedas anteriores")}</h3><table class="run-history" aria-labelledby="run-history-label"><thead><tr><th scope="col">${trUI("Fecha")}</th><th scope="col">${trUI("Señales")}</th><th scope="col">${trUI("Oportunidades nuevas")}</th><th scope="col">${trUI("Coste")}</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

/** Keep the schedule visible even after a manual search replaces the last result. */
function renderScheduleStatus(data,now) {
 const active=data.niches.filter(n=>n.enabled);
 const held=active.filter(n=>data.heldNiches?.includes(n.id));
 const row=(key,label,selected)=>{
  if(!selected.length)return '';
  const clock=data.searchClock?.[key];
  if(!clock?.enabled)return '';
  const pass=clock.coverage;
  const waiting=pass?.state==='waiting',running=pass?.state==='running';
  const date=waiting?pass.resumeAt:clock.nextAt;
  const interrupted=pass?.state==='partial'||(!pass&&['interrupted','partial','failed'].includes(clock.lastStatus));
  const parts=[`<strong>${label}</strong>`];
  if(pass?.total)parts.push(`${integer(pass.completed)} ${trUI('de')} ${plural(pass.total,trUI('nicho completado'),trUI('nichos completados'))}`);
  else if(interrupted){
   const last=data.activity.find(op=>op.trigger===key);
   const started=data.runs.find(run=>run.id===last?.runId)?.summary?.niches;
   if(array(started).length)parts.push(plural(started.length,trUI('nicho iniciado'),trUI('nichos iniciados')));
  }
  if(waiting)parts.push(`${trUI('Interrumpida')} · ${integer(pass.pending)} ${trUI('por retomar')}`);
  else if(interrupted)parts.push(trUI('Incompleta'));
  const allHeld=selected.every(n=>held.includes(n));
  const blocked=data.scheduleLimits?.blockedReason||!data.claude.available||allHeld;
  if(running)parts.push(trUI('En curso'));
  else if(blocked)parts.push(trUI('En espera'));
  else if(date>now)parts.push(`${waiting?trUI('Se reanuda a partir del'):trUI('Próxima a partir del')} ${esc(brief(date,now))}`);
  else parts.push(waiting?trUI('Se reanuda cuando Assay esté libre'):trUI('En cuanto Assay esté libre'));
  return `<p class="dots${interrupted||waiting?' is-partial':''}">${parts.map(part=>`<span>${part}</span>`).join('')}</p>`;
 };
 const daily=row('daily',trUI('Diaria'),active);
 const weekly=row('weekly',trUI('Semanal'),active.filter(n=>data.weekly?.niches.includes(n.id)));
 const alert=held.length?`<p class="run-holds"><strong>${trUI('En pausa por consumo sin confirmar')}</strong> · ${held.map(n=>esc(text(n.name,80)||n.id)).join(', ')}. <a class="text-button" href="#budget" data-view="budget" data-focus-key="held-niches">${trUI('Ver en Consumo')}</a></p>`:'';
 return daily||weekly||alert?`<div class="run-coverage" aria-label="${trUI('Cobertura de las búsquedas')}" role="group">${daily}${weekly}${alert}</div>`:'';
}

/** Never mix maintenance runs into search results. The live progress stays independent of the history. */
function renderRunLog(data,now,live) {
 const {run,attempt,status}=latestSearch(data),searched=run||attempt;
 const analysis=isAnalysisOnly(run);
 const older=data.runs.filter(item=>item!==run&&isSearch(item)).slice(0,9);
 const maintenance=reclassificationDetail(data,now)+mergeDetail(data,now);
 const history=searchHistory(older,data.activity,now);
 const latest=searched?searchDetail(data,run,attempt,status):'';
 const detail=latest+history+(maintenance&&(latest||history)?runFold('maintenance','run-maintenance',trUI('Clasificación y uniones'),maintenance):maintenance);
 const label=attempt?.trigger==='daily'?trUI('Última diaria'):attempt?.trigger==='weekly'?trUI('Última semanal'):analysis?trUI('Último análisis'):attempt?.trigger==='manual'?trUI('Última búsqueda manual'):trUI('Última búsqueda');
 const head=searched?`<span class="dots"><span class="run-label">${label}</span><span>${esc(brief(attempt?.finishedAt??run?.finishedAt??attempt?.startedAt,now))}</span>${runState(status,analysis?ANALYSIS_STATUS:RUN_STATUS)}${Number.isFinite(attempt?.cost?.knownUsd)?cost(attempt.cost.knownUsd):''}</span>`:'';
 const summary=live?`<summary data-focus-key="run-detail" aria-label="${trUI("Ver historial de operaciones")}"><span class="fold-mark">${icon('chevron')}</span></summary>`
  :`<summary data-focus-key="run-detail">${head}<span class="fold-mark">${searched?`<span class="sr-only">${trUI("Ver detalle")}</span>`:trUI('Historial de operaciones')}${icon('chevron')}</span></summary>`;
 const line=detail?`<details class="run-last" data-evidence="run-detail">${summary}<div class="run-detail">${detail}</div></details>`:head&&!live?`<p class="run-last">${head}</p>`:'';
 const reserved=attempt?.cost?.reservedUsd;
 const held=Number.isFinite(reserved)&&reserved>0&&!data.niches.some(n=>n.enabled&&data.heldNiches?.includes(n.id))?`<p class="run-billing">${trUI("Reserva pendiente")} <a class="text-button" href="#budget" data-view="budget" data-focus-key="signals-billing">${trUI("Ver en Consumo")}</a></p>`:'';
 return `<div class="run-instrument"${live?' data-running':''}${line||live?'':' aria-hidden="true"'}>${line}${live}</div>${held}`;
}

// Without Claude no paid entry of «Más» can run, and for the same reason. Inside the menu that reason is said once,
// above them, with the way out; each entry then points its button at it instead of repeating it.
const MORE_NOTE='signals-more-note';
const claudeOff=(data,plan)=>Boolean(plan.blockedReason)&&!data.running&&!plan.outdated&&!data.claude.available;

const CLASSIFICATION_REASONS={evidence:trUI('Cambios en la evidencia'),rules:trUI('Cambio de reglas'),uncertain:trUI('Clasificación incierta'),conflict:trUI('Datos contradictorios')};
const classificationEstimate=value=>value===null?trUI('Sin estimación'):`${trUI("Estimación")} `+spentText(value);
const classificationScope=(n,estimate)=>plural(n,trUI('problema'),trUI('problemas'))+(n?' · '+classificationEstimate(estimate):'');

/** The menu is a local preview. Only an explicit choice sends the server's own plan token. */
export function renderReclassify(data,state={},{shared=false}={}) {
 const busy=state.busy||new Set(),pending=reclassifyPlan(data),stale=reclassifyPlan(data,{scope:'stale'});
 const plan=data.classificationPlan,active=data.running&&data.runningKind==='reclassify';
 const starting=busy.has('signals:reclassify'),blocked=starting||busy.has('signals:run')||busy.has('signals:merge');
 const sharedReason=pending.outdated||data.running||!data.claude.available||!plan.all&&!plan.inactive;
 const above=shared&&claudeOff(data,pending);
 const note=sharedReason&&!above?`<p class="run-note${data.running?'':' blocked'}" id="signals-reclassify-note">${esc(pending.blockedReason)}${claudeOff(data,pending)?` <button class="text-button" data-action="settings" data-focus-key="reclassify-settings">${trUI("Abrir configuración")}</button>`:''}</p>`:'';
 const why=above?MORE_NOTE:note?'signals-reclassify-note':'';
 const shell=body=>`<div class="more-item" role="group" aria-labelledby="signals-reclassify-title"><h3 id="signals-reclassify-title">${trUI("Reclasificar")}</h3>${body}</div>`;
 if(pending.outdated)return shell(note+`<div class="run-actions"><button class="button" data-action="signals-reclassify" data-focus-key="signals-reclassify" aria-describedby="${why}" disabled>${trUI("Clasificar pendientes")}</button></div>`);
 const lastCost=lastReclassification(data)?.summary?.costUsd;
 const budget=`<p class="cost-note" id="signals-reclassify-cost">${Number.isFinite(lastCost)&&lastCost>=0?`${trUI("Último coste")} `+spentText(lastCost)+' · ':''}${trUI("Presupuesto de investigación. La estimación no incluye la comprobación de oportunidades.")}</p>`;
 const protectedCount=plan.manual?plural(plan.manual,trUI('corrección manual protegida'),trUI('correcciones manuales protegidas')):trUI('Se conservan tus correcciones');
 const rules=`<p id="signals-reclassify-rules">${trUI("Nichos activos ·")} ${protectedCount}</p>`;
 const reasonLabels={evidence:[trUI('con evidencia nueva'),trUI('con evidencia nueva')],rules:[trUI('por cambio de reglas'),trUI('por cambio de reglas')],
  uncertain:[trUI('duda'),trUI('dudas')],conflict:[trUI('contradicción'),trUI('contradicciones')]};
 const reasons=Object.entries(reasonLabels).filter(([key])=>plan.reasons[key])
  .map(([key,words])=>`<span>${plural(plan.reasons[key],...words)}</span>`).join('');
 const option=(preview,key,title,primary,detail)=>{
  const progress=key==='signals-reclassify'&&(starting||active);
  const described=[key+'-scope','signals-reclassify-cost',why].filter(Boolean).join(' ');
  return `<div class="classification-option"><div id="${key}-scope"><p>${classificationScope(preview.count,preview.estimate)}</p>${detail}</div>
   <button type="button" class="button${primary?' primary':''}${progress?' loading':''}" data-action="${key}" data-focus-key="${key}" data-plan-token="${esc(plan.token)}" aria-describedby="${described}" ${disabled(blocked||preview.blockedReason)}>${progress?trUI('Reclasificando…'):title}</button></div>`;
 };
 const off=disabled(blocked||sharedReason);
 const advanced=`<details class="classification-advanced" data-evidence="reclassify-advanced">
  <summary data-focus-key="reclassify-advanced">${trUI("Reclasificar todo")}${icon('chevron')}</summary>
  <div class="classification-all">
   <p>${trUI("Vuelve a revisar también las clasificaciones al día. Las correcciones manuales quedan fuera.")}</p>
   ${plan.inactive?`<label><input id="signals-reclassify-inactive" type="checkbox" autocomplete="off" data-focus-key="reclassify-inactive" ${off}><span>${trUI("Incluir")} ${plural(plan.inactive,trUI('problema'),trUI('problemas'))} ${trUI("de nichos inactivos")}</span></label>`:''}
   <p id="signals-reclassify-total" role="status"><span id="signals-reclassify-active-count">${classificationScope(plan.all,plan.estimates.all)}</span>${plan.inactive?`<span id="signals-reclassify-all-count" hidden>${classificationScope(plan.all+plan.inactive,plan.estimates.includingInactive)}</span>`:''}</p>
   <label><input id="signals-reclassify-confirm" type="checkbox" autocomplete="off" data-focus-key="reclassify-confirm" aria-describedby="signals-reclassify-total signals-reclassify-cost" ${disabled(blocked||sharedReason||!plan.all)}><span>${trUI("Confirmo el alcance y el gasto de investigación")}</span></label>
   <button type="button" class="button" data-action="signals-reclassify-all" data-focus-key="signals-reclassify-all" data-plan-token="${esc(plan.token)}" aria-describedby="signals-reclassify-total signals-reclassify-cost" disabled>${trUI("Confirmar y reclasificar")}</button>
  </div></details>`;
 return shell(rules+budget+note+
  option(pending,'signals-reclassify',trUI('Clasificar pendientes'),Boolean(plan.pending)||!plan.stale,plan.pending?`<small>${trUI("Sin categoría o responsable")}</small>`:'')+
  option(stale,'signals-reclassify-stale',trUI('Revisar desactualizadas'),!plan.pending&&Boolean(plan.stale),plan.stale&&reasons?'<small class="classification-reasons">'+reasons+'</small>':'')+advanced);
}

/**
 * «Unir problemas relacionados», one entry of «Más»: what it does, what it costs and why it cannot run, said before
 * the button that spends. Against a process from before this step there is nothing to promise: only the way out.
 * `shared`: the menu already says above why Claude is not available, so the entry does not say it again.
 */
export function renderMerge(data,state={},{shared=false}={}) {
 const busy=state.busy||new Set(),plan=mergePlan(data),starting=busy.has('signals:merge'),active=data.running&&data.runningKind==='merge';
 const last=lastMerge(data),lastCost=last&&record(last.summary)&&typeof last.summary.costUsd==='number'&&last.summary.costUsd>0?last.summary.costUsd:0;
 const above=shared&&claudeOff(data,plan);
 const note=plan.blockedReason&&!above?`<p class="run-note${data.running?'':' blocked'}" id="signals-merge-note">${esc(plan.blockedReason)}${claudeOff(data,plan)?` <button class="text-button" data-action="settings" data-focus-key="merge-settings">${trUI("Abrir configuración")}</button>`:''}</p>`:'';
 const stale=plan.outdated&&!data.running;
 const described=[stale?'':'signals-merge-cost',above?MORE_NOTE:plan.blockedReason?'signals-merge-note':''].filter(Boolean).join(' ');
 // Classification carries the main action. Merging spends too, and says so above its button.
 const button=`<button class="button ${starting||active?'loading':''}" data-action="signals-merge" data-focus-key="signals-merge" aria-describedby="${described}" ${disabled(starting||Boolean(plan.blockedReason))}>${starting||active?`${icon('refresh')}${trUI("Uniendo…")}`:trUI('Unir ahora')}</button>`;
 const what=`<p>${trUI("Agrupa problemas con la misma solución")}${plan.count?` entre <strong>${plural(plan.count,trUI('problema abordable'),trUI('problemas abordables'))}</strong>`:''}${trUI(". Puedes separarlos después.")}</p>`;
 const body=stale?`${note}<div class="run-actions">${button}</div>`
  :`${what}<p class="cost-note" id="signals-merge-cost">${lastCost?`${trUI("Último coste")} ${spentText(lastCost)} ${trUI("· Presupuesto de investigación")}`:trUI('Usa el presupuesto de investigación')}</p>${note}<div class="run-actions">${button}</div>`;
 return `<div class="more-item" role="group" aria-labelledby="signals-merge-title"><h3 id="signals-merge-title">${trUI("Unir problemas relacionados")}</h3>${body}</div>`;
}

/** True when the process that answers was started before this source existed: only restarting Assay brings it. */
const staleSource=(data,name)=>(name==='reddit'&&data.redditOutdated===true)||(name==='stack_exchange'&&data.stackOutdated===true);
/** The line under a source: what it reads, or why it cannot be used. */
const sourceHelp=(data,name)=>data.sources[name].available?(name==='reddit'&&data.redditVia==='opencli'?REDDIT_CHROME_HELP:SOURCE_HELP[name]):staleSource(data,name)?`${trUI("Reinicia Assay para usar")} ${SOURCES[name]}.`:data.sources[name].reason||trUI('No disponible');

/**
 * «Búsqueda semanal», below the daily one: the web scout alone, every seven days, over the niches ticked for it.
 * It is paid, so it says so and its cap before it runs. The list of niches is folded: the row shows how many are ticked.
 * An inactive niche that is ticked stays visible so it can be unticked, and says that it is not searched.
 */
const previousPass=(data,trigger)=>{
 const recent=data.activity.find(item=>item.trigger===trigger&&item.status==='completed'&&Number.isFinite(item.cost?.knownUsd));
 return recent?`${trUI("Última")} ${trigger==='daily'?trUI('diaria'):trUI('semanal')} ${trUI("completada,")} ${spentText(recent.cost.knownUsd)} ${trUI("en total.")}`:'';
};
const scheduleThresholdNote=limits=>limits?limits.hardCap
 ?`${trUI("Límite de")} ${amount(limits.runCapUsd)} ${trUI("por búsqueda para captación y análisis.")}`
 :`${trUI("La última llamada puede superar el umbral de")} ${amount(limits.runCapUsd)}.`:'';

function renderNicheChoices(niches,option,{scope,query,empty}) {
 const searchable=niches.length>8;
 const value=searchable&&typeof query==='string'?query.slice(0,80):'';
 const normalize=value=>value.normalize('NFD').replace(/\p{Mark}/gu,'').toLocaleLowerCase('es');
 const term=normalize(value.trim());
 const shown=term?niches.filter(niche=>normalize(text(niche.name,80)||niche.id).includes(term)):niches;
 const label=scope==='weekly'?trUI('Buscar nichos de la búsqueda semanal'):trUI('Buscar nichos');
 const search=searchable?`<input class="signals-niche-search" type="search" data-niche-search="${scope}" data-focus-key="niche-search:${scope}" aria-label="${label}" placeholder="${trUI("Buscar nichos")}" maxlength="80" value="${esc(value)}">`:'';
 const list=shown.length?`<div class="check-list across">${shown.map(option).join('')}</div>`:`<p class="panel-note"${term?' role="status"':''}>${term?trUI('No hay nichos que coincidan'):empty}</p>`;
 return search+list;
}

export function renderWeekly(data,state={}) {
 const weekly=data.weekly;
 if(!weekly)return `<p class="panel-note">${trUI("Reinicia Assay para programar la pasada semanal")}</p>`;
 const busy=state.busy||new Set(),saving=busy.has('signals:weekly'),limits=data.scheduleLimits;
 const now=typeof state.now==='number'&&Number.isFinite(state.now)?state.now:Date.now();
 const reserve=limits?` ${trUI("No arranca si a investigación le quedan menos de")} ${amount(limits.reserveUsd)}.`:'';
 const toggle=`<label class="switch-option"><input type="checkbox" role="switch" id="signal-weekly" data-focus-key="signal-weekly" ${weekly.on?'checked':''} ${disabled(saving)}><span><strong>${trUI("Explorador web cada 7 días")}</strong><small>${trUI("Solo en los nichos marcados y con búsqueda web disponible.")}${reserve}</small></span></label>`;
 const ticked=id=>weekly.niches.includes(id);
 const shown=data.niches.filter(niche=>niche.enabled===true||ticked(niche.id));
 const count=data.niches.filter(niche=>niche.enabled===true&&ticked(niche.id)).length;
 const option=niche=>`<label class="check-option"><input type="checkbox" data-weekly-niche="${esc(niche.id)}" data-focus-key="weekly-niche:${esc(niche.id)}" ${ticked(niche.id)?'checked':''} ${disabled(saving||(niche.enabled!==true&&!ticked(niche.id)))}><span>${esc(niche.name||niche.id)}${niche.enabled===true?'':`<small>${trUI("Inactivo: no se busca")}</small>`}</span></label>`;
 const choices=renderNicheChoices(shown,option,{scope:'weekly',query:state.nicheSearch?.weekly,empty:data.niches.length?trUI('No hay nichos activos'):trUI('Aún no hay nichos')});
 const fold=`<details class="fold weekly-niches" data-evidence="weekly-niches"><summary data-focus-key="weekly-niches">${trUI("Nichos ·")} ${count?`${count} ${count===1?trUI('marcado'):trUI('marcados')}`:trUI('ninguno marcado')}${icon('chevron')}</summary>${choices}</details>`;
 const next=!weekly.on?'':!count?trUI('Marca al menos un nicho activo.'):weekly.nextAt?`${trUI("Próxima a partir del")} ${esc(when(weekly.nextAt,{time:true,now}))}.`:trUI('La primera arranca en cuanto Assay esté libre.');
 const unavailable=data.sources.web_scout.available?'':trUI('La búsqueda web no está disponible.');
 const scope=data.dailyResearch?`${webScope(data,weekly.niches)}${trUI(". Sin investigación posterior.")}`:'';
 return `${toggle}${fold}<p class="cost-note" id="signals-weekly-cost">${sentences(trUI('La búsqueda y el análisis son de pago.'),scope,scheduleThresholdNote(limits),previousPass(data,'weekly'),unavailable,next)}</p>`;
}

/**
 * «Búsqueda diaria», the last row of «Ajustes de búsqueda»: the switch, the sources it downloads from and what it
 * spends, said before it runs alone. Downloading is free except for the web scout, which is marked as the paid one;
 * analysing what arrives also costs money. The spending threshold is checked between calls. A source says only what the row
 * «Fuentes» above does not: that it is paid, what it needs to run unattended, or why it cannot be used.
 */
export function renderSchedule(data,state={}) {
 const busy=state.busy||new Set(),saving=busy.has('signals:schedule'),limits=data.scheduleLimits,daily=data.schedule==='daily',chosen=data.scheduleSources;
 const now=typeof state.now==='number'&&Number.isFinite(state.now)?state.now:Date.now();
 const next=daily&&data.claude.available&&!limits?.blockedReason&&data.nextDailyAt>now?`${trUI("Próxima diaria")} ${esc(when(data.nextDailyAt,{time:true,now}))}.`:'';
 const reserve=limits?` ${trUI("No arranca si a investigación le quedan menos de")} ${amount(limits.reserveUsd)}.`:'';
 const toggle=`<label class="switch-option"><input type="checkbox" role="switch" id="signal-schedule" data-focus-key="signal-schedule" ${daily?'checked':''} ${disabled(saving)}><span><strong>${trUI("Buscar cada 24 horas")}</strong><small>${trUI("Todos los nichos activos, con el modelo disponible.")}${reserve}</small></span></label>`;
 // A process from before the choice existed downloads from every source: there is nothing to tick until Assay restarts.
 if(!chosen)return `${toggle}<p class="cost-note" id="signals-schedule-cost">${sentences(trUI('Usa todas las fuentes y gasta presupuesto de investigación.'),scheduleThresholdNote(limits),trUI('Reinicia Assay para elegir sus fuentes.'),next)}</p>`;
 const option=name=>{
  const available=data.sources[name].available,paid=name==='web_scout';
  // The paid source says so, also when it cannot be used. Why a source cannot be used is in the row «Fuentes»,
  // right above: here it is only said that it cannot. Reddit through Chrome adds what running unattended asks for.
  const help=!available?`${paid?`${trUI("De pago.")} `:''}${trUI("No disponible")}`:paid?trUI('De pago'):name==='reddit'&&data.redditVia==='opencli'?REDDIT_CHROME_DAILY:'';
  // A ticked source that can no longer be used stays editable: the owner can always take it out of the list.
  return `<label class="check-option"><input type="checkbox" data-schedule-source="${name}" data-focus-key="schedule-source:${name}" ${chosen.includes(name)?'checked':''} ${disabled(saving||(!available&&!chosen.includes(name)))}><span>${SOURCES[name]}${help?`<small>${esc(help)}</small>`:''}</span></label>`;
 };
 // What it spends is said for the sources it can really use: a ticked one that is not available downloads nothing.
 const usable=chosen.filter(name=>data.sources[name]?.available);
 const spends=!chosen.length?trUI('Solo analiza lo que ya espera.')
  :!usable.length?trUI('Las fuentes marcadas no están disponibles. Solo analiza lo que ya espera.')
  :usable.includes('web_scout')?trUI('El explorador web y el análisis son de pago.')
  :trUI('La descarga es gratuita. El análisis se cobra.');
 const policy=data.dailyResearch,ids=data.niches.filter(niche=>niche.enabled===true).map(niche=>niche.id);
 const options=Array.from({length:data.maxAutoResearch+1},(_,n)=>`<option value="${n}" ${policy?.limit===n?'selected':''}>${n===0?trUI('No investigar'):`${trUI("Hasta")} ${plural(n,trUI('ficha'),trUI('fichas'))}`}</option>`).join('');
 const research=policy?`<label class="daily-research">${trUI("Investigación al terminar la diaria")}<select id="signal-daily-research" data-focus-key="daily-research" ${disabled(saving)}>${options}</select></label><p class="field-help">${policy.paused?trUI('En pausa. Reactiva la investigación para aplicar este límite.'):!policy.configured?trUI('Ahora empieza en 0. Antes se investigaban hasta tres fichas sin un ajuste propio. La captación se conserva.'):researchScope(policy.limit,true)}</p>`:'';
 const scope=policy?`${plural(ids.length,trUI('nicho activo'),trUI('nichos activos'))}${usable.includes('web_scout')?` · ${webScope(data,ids)}`:''}.`:'';
 const repeat=policy&&limits?`<button class="button" data-action="signals-repeat-daily" data-focus-key="repeat-daily" ${disabled(saving||busy.has('signals:run')||data.running||!data.claude.available||!!limits.blockedReason)}>${trUI("Repetir diaria")}</button>`:'';
 return `${toggle}<fieldset class="signals-fieldset" aria-describedby="signals-schedule-cost"><legend>${trUI("Fuentes")}<span class="sr-only"> ${trUI("de la búsqueda diaria")}</span></legend><div class="check-list across">${RUN_SOURCES.filter(name=>data.sources[name]).map(option).join('')}</div></fieldset>${research}<p class="cost-note" id="signals-schedule-cost">${sentences(spends,scope,scheduleThresholdNote(limits),previousPass(data,'daily'),next)}</p>${repeat}`;
}

/**
 * The strip of Señales, in three levels and nothing else.
 * 1. Captation: search and pasting, the search plan, and the settings and maintenance disclosures.
 * 2. State: the last search in one line, with one «Detalle».
 * 3. Pending: only when something waits, one line with its actions as links.
 * `state.now` fixes the clock the dates are read against.
 */
export function renderRunPanel(data,state={}) {
 const busy=state.busy||new Set(),plan=runPlan(data,state),locked=data.running||busy.has('signals:run');
 const now=typeof state.now==='number'&&Number.isFinite(state.now)?state.now:Date.now();
 const chosen=array(state.sources??DEFAULT_SOURCES),enabled=data.niches.filter(niche=>niche.enabled===true);
 const auto=plan.body.autoResearch;
 const searching=locked&&(!data.running||(data.runningKind==='search'&&data.jobProgress?.kind!=='analysis'));
 // Reddit is off while there is no way to search it: its reason says what is missing and the link opens Configuración.
 // Searched inside the owner's Chrome, its line says so, here and in the daily search.
 // A process from before Reddit was a source cannot use what Configuración would save: the way out is to restart it.
 // The same goes for Stack Exchange, which needs nothing else.
 const stale=name=>staleSource(data,name);
 const sourceOption=name=>{
  const available=data.sources[name].available,check=data.sourceChecks?.[name];
  const absent=optionalField[name]&&!enabled.some(niche=>plan.selectedNicheIds.includes(niche.id)&&array(niche[optionalField[name]]).length);
  const useful=check?.received===0&&whole(check.lastSuccessAt)?` ${trUI("· Última respuesta con datos")} ${esc(when(check.lastSuccessAt,{time:true,now}))}`:'';
  const observed=whole(check?.checkedAt)&&whole(check.received)?`<small>${esc(when(check.checkedAt,{time:true,now}))} · ${plural(check.received,trUI('ítem recibido'),trUI('ítems recibidos'))}${check.notes?` ${trUI("· con avisos")}`:''}${useful}</small>`:'';
  return `<div><label class="check-option"><input type="checkbox" data-run-source="${name}" data-focus-key="run-source:${name}" ${available&&chosen.includes(name)?'checked':''} ${disabled(locked||!available)}><span>${SOURCES[name]}<small>${absent?trUI('Sin configurar en los nichos elegidos. Añade un canal al editar el nicho.'):esc(sourceHelp(data,name))}</small>${observed}</span></label>${name==='reddit'&&!available&&!stale(name)?`<p class="check-follow"><button class="text-button" data-action="settings" data-settings-focus="reddit" data-focus-key="run-source:reddit:settings">${trUI("Abrir configuración")}</button></p>`:''}</div>`;
 };
 const nicheOption=niche=>`<label class="check-option"><input type="checkbox" data-run-niche="${esc(niche.id)}" data-focus-key="run-niche:${esc(niche.id)}" ${plan.selectedNicheIds.includes(niche.id)?'checked':''} ${disabled(locked)}><span>${esc(text(niche.name,80)||niche.id)}</span></label>`;

 // 1. Action. The words beside the button are what it would send: the sources it can use, the niches and what follows.
 const picked=plan.body.sources,selected=plan.selectedNicheIds.length;
 const sourcesNow=!picked.length?(plan.pendingSelected?trUI('solo lo pendiente'):trUI('ninguna fuente')):picked.length===1?SOURCES[picked[0]]:`${picked.length} ${trUI("fuentes")}`;
 const nichesNow=selected===enabled.length?plural(selected,trUI('nicho'),trUI('nichos')):`${integer(selected)} ${trUI("de")} ${plural(enabled.length,trUI('nicho'),trUI('nichos'))}`;
 const after=auto===0?'':auto===1?trUI('1 investigación al terminar'):`${trUI("Hasta")} ${auto} ${trUI("investigaciones")}`;
 // What the last searches cost, so the row says a figure before the button spends. A search with nothing new costs nothing.
 const spent=data.runs.filter(run=>isSearch(run)&&record(run.summary)).map(run=>run.summary.costUsd).filter(value=>typeof value==='number'&&Number.isFinite(value)&&value>=0);
 const ceiling=spent.length?Math.max(...spent):0;
 const price=data.dailyResearch?`${picked.includes('web_scout')?webScope(data,plan.selectedNicheIds)+' · ':''}${state.compact?trUI('Elige el tope'):trUI('Elige el tope antes de confirmar')}`:`${!ceiling?trUI('Presupuesto de investigación'):spent.length===1?`${trUI("Última búsqueda")} ${spentText(ceiling)}`:`${trUI("Búsquedas recientes hasta")} ${spentText(ceiling)}`}${auto?` ${trUI("+ investigaciones")}`:''}`;
 const blocked=plan.blockedReason&&!data.running;
 // Replace the plan with the current phase and its known counts while the job runs.
 const progress=progressPresentation(data);
 const bar=progress?.total?`<span class="signals-meter" data-phase="${esc(progress.phase||progress.name)}" style="--signal-fraction:${progress.completed/progress.total}" aria-hidden="true"><span class="signals-meter-fill"></span></span><progress class="sr-only" aria-label="${trUI("Progreso")} ${esc(progress.name)}" aria-valuetext="${esc(progress.counts.join('. '))}" value="${progress.completed}" max="${progress.total}"></progress>`:'';
 const live=progress?`<p class="run-plan running job-progress" id="signals-run-note"><span class="dots"><span>${esc(progress.title)}</span>${progress.counts.map(label=>`<span>${esc(label)}</span>`).join('')}</span>${bar}</p>`
  :data.running?`<p class="run-plan running" id="signals-run-note"><span class="progress" aria-hidden="true"></span><span>${jobOf(data).note}</span></p>`:'';
 const note=blocked?`<p class="run-plan blocked" id="signals-run-note">${esc(plan.blockedReason)}${!data.claude.available?` <button class="text-button" data-action="settings" data-focus-key="signals-settings">${trUI("Abrir configuración")} ${icon('arrow-right')}</button>`:''}</p>`
  :`<p class="run-plan dots" id="${live?'signals-run-plan':'signals-run-note'}">${[sourcesNow,nichesNow,after].filter(Boolean).map(part=>`<span>${esc(part)}</span>`).join('')}<span class="run-cost">${price}</span></p>`;

 const panel=SIGNAL_PANELS.includes(state.panel)?state.panel:null;
 const manualButton=`<button class="button" data-signals-panel="manual" data-focus-key="panel:manual" aria-expanded="${panel==='manual'}"${panel==='manual'?' aria-controls="signals-side-panel"':''}>${icon('plus')}${trUI("Pegar una queja")}</button>`;
 // Show one group at a time; the browser handles opening and closing groups with the same name.
 const setting=(id,name,body,status='')=>`<details class="signal-setting" name="signal-search-options" data-evidence="setting:${id}"><summary data-focus-key="setting:${id}"><span>${name}</span>${status?`<span class="setting-status">${status}</span>`:''}${icon('chevron')}</summary><div class="setting-body">${body}</div></details>`;
 const autoOptions=`<label class="sr-only" for="signal-auto-research">${trUI("Investigación al terminar")}</label><select id="signal-auto-research" data-focus-key="auto-research" ${disabled(locked||data.dailyResearch?.paused)}>${Array.from({length:data.maxAutoResearch+1},(_,value)=>`<option value="${value}" ${value===auto?'selected':''}>${value===0?trUI('No investigar'):value===1?trUI('Investigar 1 oportunidad'):`${trUI("Investigar hasta")} ${value}`}</option>`).join('')}</select>${auto?`<p class="field-help">${trUI("Cada investigación se cobra aparte.")}</p>`:''}`;
 const paused=data.dailyResearch?.paused?`<div class="run-warning" role="status"><p>${trUI("Investigación automática en pausa. Dos informes seguidos devolvieron resultados web sin citas admitidas. Puedes seguir captando señales e investigar fichas a mano.")}</p><button class="text-button" data-action="signals-resume-research" data-focus-key="resume-research" ${disabled(busy.has('signals:schedule'))}>${trUI("Reactivar investigación automática")}${data.dailyResearch.limit?` ${trUI("· hasta")} ${data.dailyResearch.limit} ${trUI("en la diaria")}`:''}</button></div>`:'';
 const idle=plan.pendingElsewhere;
 const otherNiches=idle?`<p class="cost-note" id="signals-idle-note">${figure(idle,trUI('ítem pendiente'),trUI('ítems pendientes'))} ${trUI("en nichos inactivos o sin marcar")}</p>`:'';
 const scheduleBlock=data.scheduleLimits?.blockedReason;
 const scheduleNotice=scheduleBlock&&(data.schedule==='daily'||data.weekly?.on===true)?`<p class="cost-note" id="signals-schedule-note">${esc(scheduleBlock)} <a class="text-button" href="#budget" data-view="budget" data-focus-key="signals-schedule-budget">${trUI("Ver en Consumo")}</a></p>`:'';
 const niches=renderNicheChoices(enabled,nicheOption,{scope:'run',query:state.nicheSearch?.run,empty:data.niches.length?trUI('No hay nichos activos'):trUI('Aún no hay nichos')});
 const scheduleStatus=on=>on?(scheduleBlock?trUI('En espera'):trUI('Activa')):'';
 const settings=[
  setting('sources',trUI('Fuentes'),`<div class="check-list across">${RUN_SOURCES.filter(name=>data.sources[name]).map(sourceOption).join('')}</div>`),
  setting('niches',trUI('Nichos'),`${niches}${otherNiches}<a class="text-button" href="#niches" data-view="niches" data-focus-key="panel:niches">${trUI("Gestionar nichos")} ${icon('arrow-right')}</a>`),
  data.maxAutoResearch?setting('after',trUI('Investigar al terminar'),autoOptions):'',
  setting('daily',trUI('Búsqueda diaria'),renderSchedule(data,{...state,now}),scheduleStatus(data.schedule==='daily')),
  setting('weekly',trUI('Búsqueda semanal'),renderWeekly(data,{...state,now}),scheduleStatus(data.weekly?.on===true)),
 ].join('');
 const settingsMenu=`<details class="menu sheet" data-evidence="menu:settings"><summary data-focus-key="menu:settings"><span>${trUI("Ajustes")}<span class="sr-only"> ${trUI("de búsqueda")}</span></span>${icon('chevron')}</summary><div class="menu-panel">${settings}${scheduleNotice}</div></details>`;
 // The operations menu shares one reason when the budget or Claude blocks both actions.
 const offPlan=[reclassifyPlan(data),mergePlan(data)].find(item=>claudeOff(data,item));
 const moreNote=offPlan?`<p class="run-note blocked" id="${MORE_NOTE}">${esc(offPlan.blockedReason)} <button class="text-button" data-action="settings" data-focus-key="more-settings">${trUI("Abrir configuración")}</button></p>`:'';
 const moreMenu=`<details class="menu end" data-evidence="menu:more"><summary data-focus-key="menu:more">${trUI("Clasificar y unir")}${icon('chevron')}</summary><div class="menu-panel more-panel">${moreNote}${renderReclassify(data,state,{shared:true})}${renderMerge(data,state,{shared:true})}</div></details>`;

 // 3. Pending. Items stay visible even when the search is blocked: pasting works without Claude.
 const waiting=plan.pendingSelected,retrying=busy.has('signals:retry');
 // Problems that used up their classification attempts: no search sends them again until the owner asks.
 const stalled=count(data.classificationStalled),reclassifying=busy.has('signals:retry-classification');
 const failed=data.errorItems;
 // «Analizar ahora» is a search with no sources: only what already waits in the chosen niches, and no research after it.
 const analysis=pendingAnalysisPlan(data,state.nicheIds);
 const analyzeLabel=analysis.pendingInBatch<waiting?`${trUI("Analizar")} ${integer(analysis.pendingInBatch)}`:trUI('Analizar ahora');
 const link=(action,name,off)=>` <button class="text-button" data-action="${action}" data-focus-key="${action}" ${disabled(off)}>${name}</button>`;
 const items=value=>`<span class="num">${integer(value)}</span> ${value===1?trUI('ítem'):trUI('ítems')}`;
 const showQueue=waiting&&!(data.jobProgress?.kind==='analysis'&&data.jobProgress.unit==='items');
 const deferred=waiting-analysis.pendingInBatch;
 const hint=state.compact&&data.dailyResearch&&!state.confirmRun
  ?`${deferred===1?trUI('Quedará'):trUI('Quedarán')} ${integer(deferred)}`
  :`${deferred===1?trUI('Queda'):trUI('Quedan')} ${plural(deferred,trUI('entrada'),trUI('entradas'))} ${trUI("para otra pasada. Hasta")} ${ANALYSIS_ITEMS_PER_NICHE} ${trUI("por nicho.")}`;
 const remaining=showQueue&&deferred>0?`<li class="field-help">${hint}</li>`:'';
 const pending=[
  showQueue?`<li id="signals-pending-note"><span class="num">${integer(waiting)}</span> ${waiting===1?trUI('pendiente'):trUI('pendientes')}${link('signals-analyze',analyzeLabel,locked||retrying||Boolean(analysis.blockedReason))}</li>`:'',
  failed?`<li id="signals-error-note"><span class="failed">${showQueue?`<span class="num">${integer(failed)}</span>`:items(failed)} ${trUI("con error")}</span>${link('signals-retry-errors',retrying?trUI('Poniendo en cola…'):`${trUI("Poner en cola")}<span class="sr-only"> ${trUI("las entradas con error")}</span>`,locked||retrying)}</li>`:'',
  remaining,
  stalled?`<li id="signals-stalled-note"><span class="num">${integer(stalled)}</span> ${stalled===1?trUI('problema'):trUI('problemas')} ${trUI("sin clasificar")}${link('signals-retry-classification',reclassifying?trUI('Reintentando…'):`${trUI("Reintentar")}<span class="sr-only"> ${trUI("la clasificación")}</span>`,locked||reclassifying)}</li>`:'',
 ].filter(Boolean).join('');
 return `<section class="runbar" aria-labelledby="signals-run-title"><h2 id="signals-run-title" class="sr-only">${trUI("Buscar señales")}</h2><div class="run-action"><div class="run-entry"><button class="button primary ${searching?'loading':''}" data-action="signals-run" data-focus-key="signals-run" aria-describedby="signals-run-note" ${disabled(locked||retrying||Boolean(plan.blockedReason))}>${icon(searching?'refresh':'search')}${searching?trUI('Buscando…'):trUI('Buscar señales')}</button>${manualButton}</div>${note}<div class="run-tools">${settingsMenu}${moreMenu}</div></div>${paused}${renderRunConfirmation(data,state,locked)}${renderRunLog(data,now,live)}${pending?`<ul class="run-pending dots">${pending}</ul>`:''}${renderScheduleStatus(data,now)}</section>`;
}

// ---- Problems ---------------------------------------------------------------

export const SIGNAL_QUOTE_PAGE_SIZE=8;

/**
 * The evidence bar measures independent origins against the threshold.
 * The figure reads «6 · mín. 3» (not a fraction) and hovering says it in full.
 */
function renderLey(cluster,minimum) {
 const origins=count(cluster.independentOrigins);
 const unit=origins===1?trUI('origen independiente'):trUI('orígenes independientes');
 const tip=`${integer(origins)} ${unit} ${trUI("· mínimo")} ${integer(minimum)}`;
 return `<span class="ley" title="${esc(tip)}"><span class="ley-track" aria-hidden="true"><span class="ley-fill" style="--n:${Math.min(origins,LEY_CAP)}"${origins?'':' hidden'}></span><span class="ley-mark" style="--at:${Math.min(minimum,LEY_CAP)}"></span></span><span class="ley-figure"><span class="num">${integer(origins)}</span><span class="ley-min" aria-hidden="true"> ${trUI("· mín.")} <span class="num">${integer(minimum)}</span></span><span class="sr-only"> ${unit}${trUI("; el umbral es")} ${integer(minimum)}.</span></span></span>`;
}

/** Compare only the loaded, linked evidence. A repeated quote or origin is never corroboration. */
function problemComparison(cluster,quotes,total){
 if(cluster.summaryOnly||!quotes.length)return '';
 const seen=new Set(),examples=[];
 for(const item of quotes){
  const origin=typeof item.originKey==='string'?item.originKey.trim():'';
  const literal=quoted(item.quote,1000).toLowerCase().replace(/\s+/gu,' ');
  if(!origin||!externalURL(item.url)||!Object.hasOwn(VERIFICATIONS,item.verification)||!item.id||seen.has(literal))continue;
  const workaround=item.kind==='workaround'&&text(item.workaround,400);
  const finding=workaround||text(item.failureMode,400)||text(item.problem,400);
  if(!finding)continue;
  const kind=workaround?'Apaño':item.kind==='request'?'Petición':'Problema';
  seen.add(literal);
  examples.push({item,origin,kind,finding});
 }
 const first=examples.find(example=>example.kind==='Petición'&&example.item!==quotes[0])
   ??examples.find(example=>example.kind==='Petición')??examples[0];
 const other=examples.filter(example=>example.origin!==first.origin);
 const second=other.find(example=>example.kind==='Apaño'&&first.kind!=='Apaño')
   ??other.find(example=>example.kind!==first.kind)??other[0];
 const partial=total>quotes.length;
 const scope=partial?`${integer(quotes.length)} ${trUI("de")} ${plural(total,trUI('cita'),trUI('citas'))} ${trUI("cargadas")}`:plural(quotes.length,trUI('cita cargada'),trUI('citas cargadas'));
 const line=({item,kind,finding})=>{
  const label=item.source==='app_store'&&kind==='Petición'?trUI('Reseña'):trUI(kind);
  const source=item.sourceGrade==='search_excerpt'?trUI('Fragmento web'):sourceLabel(item.source);
  return `<li><strong>${label} · ${esc(source)}</strong><p>${esc(finding)}</p>
  <button type="button" class="text-button" data-compare-quote="${esc(item.id)}" data-focus-key="compare:${esc(cluster.id)}:${esc(item.id)}">${trUI("Ver cita")} ${esc(registryNumber(item.id))}${icon('arrow-right')}</button></li>`;
 };
 const question=!second
  ?partial?trUI('Carga más citas para buscar otro origen que describa el mismo paso.'):trUI('Busca otra fuente que describa el mismo paso y qué hace para resolverlo.')
  :first.item.source==='app_store'&&first.kind==='Petición'&&second.kind==='Apaño'?trUI('¿El apaño cubre la misma tarea que menciona la reseña?')
  :first.kind==='Petición'&&second.kind==='Apaño'?trUI('¿El apaño cubre lo que se pide o resuelve otra tarea?')
  :first.kind==='Apaño'&&second.kind==='Apaño'?trUI('¿Qué paso tienen que repetir a mano en ambos casos?')
  :first.kind==='Petición'&&second.kind==='Petición'?trUI('¿Se resolverían ambas peticiones con la misma función?')
  :first.kind==='Apaño'||second.kind==='Apaño'?trUI('¿El apaño evita el fallo o solo permite continuar?')
  :trUI('¿En qué paso concreto se atascan ambos?');
 return `<section class="problem-comparison" aria-labelledby="comparison-title">
  <h3 id="comparison-title">${second?trUI('Comparar dos orígenes'):trUI('Qué falta contrastar')}</h3>
  <p class="comparison-scope">${scope}</p>
  ${second?`<ul>${line(first)}${line(second)}</ul>`:''}
  <p class="comparison-question">${question}</p>
 </section>`;
}

export function renderCluster(cluster,data,state={},mode='row') {
 const busy=state.busy||new Set(),id=esc(cluster.id),quotes=records(cluster.signals).filter(item=>text(item.quote));
 const niche=data.niches.find(item=>item.id===cluster.nicheId),total=Math.max(count(cluster.signalCount),quotes.length),origins=count(cluster.independentOrigins),minimum=data.minIndependentSignals;
 const card=typeof cluster.opportunityId==='string'?records(state.opportunities).find(item=>item.id===cluster.opportunityId):null;
 const priority=clusterPriority(cluster),low=priority==='low';
 const promoting=busy.has(`signals:promote:${cluster.id}`),missing=Math.max(0,minimum-origins);
 const title=text(cluster.title,200)||trUI('Problema sin título'),lead=quotes[0],nicheName=text(niche?.name,80)||trUI('Nicho eliminado');
 // The pipeline never promotes a low-priority problem on its own, whatever its origins.
 const standing=card?(card.status==='dismissed'?trUI('Oportunidad descartada'):trUI('Oportunidad activa')):low?trUI('No pasa solo'):missing?(missing===1?trUI('Falta 1 origen'):`${trUI("Faltan")} ${missing} ${trUI("orígenes")}`):trUI('Pasa en la próxima búsqueda');
 // Beside «Promover»: one sentence goes without its period; the two of a low-priority problem keep theirs.
 const threshold=card?'':low?`${cluster.solver==='owner_only'?trUI('Solo lo arregla su dueño'):cluster.nature==='covered'?trUI('Ya hay herramientas'):trUI('Es un fallo de app o de precio')}${trUI(": no pasa solo a Oportunidades. Puedes promoverlo tú.")}`:missing?`${missing===1?trUI('Falta 1 origen'):`${trUI("Faltan")} ${missing} ${trUI("orígenes")}`} ${trUI("para que pase solo a Oportunidades")}`:trUI('Alcanza el umbral: pasa a Oportunidades en la próxima búsqueda');
 const cardMark=card?(card.status==='dismissed'?'<span class="swatch" data-pigment="cinabrio"></span>':icon('check')):'';
 if(mode==='choice'){
  const picked=state.clusterId===cluster.id;
  const standing=state.clusterFilter==='play'?trUI(nextStep(card)):card?.status==='dismissed'?trUI('Descartado'):card?trUI('Con oportunidad'):'';
  const countLabel=plural(origins,trUI('origen'),trUI('orígenes'));
  const label=standing?`<span class="signal-step">${standing}</span><span class="sr-only">${esc(nicheName)}</span>`:`<span>${esc(nicheName)}</span>`;
  return `<li><button type="button" class="mesa-choice signal-choice" data-cluster-choice="${id}" data-focus-key="cluster-row:${id}"${picked?' aria-current="true"':''}><strong>${esc(title)}</strong><span class="mesa-choice-meta">${label}</span><span class="signal-origins">${countLabel}<span class="sr-only"> ${trUI("· mínimo")} ${integer(minimum)}</span></span>${icon('chevron')}</button></li>`;
 }
 const action=card?`<a class="button small" href="${caseHref(card.id,card.research&&card.status!=='dismissed'?'research':'signal')}" data-view="opportunities" data-open-opportunity="${esc(card.id)}" data-focus-key="cluster-open:${id}">${mode==='case'?trUI('Abrir oportunidad'):trUI('Ver oportunidad')} ${icon('arrow-right')}</a>`
  :`<button class="button ${missing||low?'':'primary'} small ${promoting?'loading':''}" data-cluster-promote="${id}" data-focus-key="cluster-promote:${id}" ${disabled(promoting||data.running||!quotes.length)}>${icon(promoting?'refresh':'arrowup')}${promoting?trUI('Creando…'):trUI('Crear oportunidad')}</button>`;
 const problemError=state.problemErrors?.get(cluster.id);
 if(mode==='case'){
  const remaining=quotes.slice(1),problem=text(cluster.problem,1200);
  const related=renderMergeDetail(cluster,data,state);
  const stageHint=card?'':low||missing?trUI('Crear por excepción omite la criba automática y protege la ficha de sus descartes.'):trUI('Se crea en la próxima búsqueda');
  const context=problem&&problem!==title&&quoted(problem,1000)!==quoted(lead?.quote,1000)?`<p class="detail-problem cluster-problem">${esc(problem)}</p>`:'';
  const extraCount=Math.max(0,total-(lead?1:0));
  const detailStatus=cluster.summaryOnly?`<p class="${problemError?'form-error':'panel-note'}" role="status">${problemError?`${trUI("No se pudo cargar el detalle.")} <button type="button" class="text-button" data-cluster-reload="${id}" data-focus-key="cluster-retry:${id}">${trUI("Reintentar")}</button>`:trUI('Cargando citas…')}</p>`:'';
  const pending=Math.max(0,total-records(cluster.signals).length);
  const pageSize=Math.min(pending,SIGNAL_QUOTE_PAGE_SIZE);
  const quoteBusy=busy.has(`cluster-quotes-more:${cluster.id}`);
  const quoteError=text(cluster.quoteError,200);
  const loadMore=!cluster.summaryOnly&&pending?(cluster.quoteRevision?`
   ${quoteError?`<p class="form-error" role="status">${esc(quoteError)}</p>`:''}
   <button type="button" class="button small" data-cluster-quotes-more="${id}" data-focus-key="cluster-quotes-more:${id}" ${disabled(quoteBusy)}>${quoteBusy?trUI('Cargando citas…'):quoteError?trUI('Reintentar'):`${trUI("Cargar")} ${integer(pageSize)} ${trUI("más")}`}</button>`
   :`<p class="panel-note">${trUI("Actualiza el servidor para consultar")} ${pending===1?trUI('la cita restante'):`${trUI("las")} ${integer(pending)} ${trUI("citas restantes")}`}.</p>`):'';
  const disclosure=loadMore&&!cluster.quoteRevision?`${trUI("Citas disponibles")}`:
   extraCount===1?trUI('Ver la otra cita'):`${trUI("Ver las")} ${integer(extraCount)} ${trUI("citas restantes")}`;
  const extraQuotes=extraCount?`<details class="fold quote-details" data-evidence="signal-quotes:${id}">
   <summary data-focus-key="signal-quotes:${id}">${disclosure}${icon('chevron')}</summary>
   ${detailStatus||`${remaining.length?`<ol class="quote-list">${remaining.map(item=>`<li>${renderQuote(item,{language:niche?.language,focusKey:`cluster-quote:${cluster.id}:${item.id}`})}</li>`).join('')}</ol>`:''}${loadMore?`<div class="quote-load-more">${loadMore}</div>`:''}`}
  </details>`:problemError?detailStatus:'';
  const evidence=`<section class="signal-case-evidence" aria-label="${trUI("Citas")}">
   <header class="signal-cites-head"><h3>${plural(total,trUI('cita'),trUI('citas'))}</h3>${renderDemand(cluster)}</header>
   ${lead?`<div class="mesa-quote">${renderQuote(lead,{language:niche?.language,focusKey:`cluster-quote:${cluster.id}:${lead.id}`})}</div>`:`<p class="panel-note">${trUI("Sin citas guardadas")}</p>`}
   ${context}${extraQuotes}
   ${renderPotential(cluster,quotes,{total,now:state.now})}
  </section>`;
  const classification=`<section class="signal-case-classification" aria-labelledby="signal-classification-title">
   <h3 id="signal-classification-title">${trUI("Clasificación")} <small>${trUI("Prioridad")} ${PRIORITY_NAMES[priority]}</small></h3>
   ${renderClusterNature(cluster)}
   <details class="fold" data-evidence="signal-classification:${id}">
    <summary data-focus-key="signal-classification:${id}">${trUI("Editar clasificación")}${icon('chevron')}</summary>
    ${renderNatureEditor(cluster,data,state)}
   </details>
   ${related?`<details class="fold" data-evidence="signal-merge:${id}">
    <summary data-focus-key="signal-merge:${id}">${trUI("Problemas unidos")}${icon('chevron')}</summary>${related}
   </details>`:''}
  </section>`;
  return `<article class="mesa-case signal-case" data-signal-case="${id}" aria-labelledby="signal-case-title">
   <div class="signal-case-actions">
    <button type="button" class="text-button signal-back" data-action="signal-back" data-focus-key="signal-back"><span>${icon('arrow-left')}${trUI("Volver")}<span class="signal-back-scope"> ${trUI("a problemas")}</span></span></button>
    ${action}
   </div>
   <h2 id="signal-case-title" tabindex="-1" data-focus-key="signals:detail">${esc(title)}</h2>
   <p class="signal-case-meta"><span>${esc(nicheName)}</span><span>${plural(origins,trUI('origen independiente'),trUI('orígenes independientes'))}</span>${stageHint?`<span>${stageHint}</span>`:''}</p>
   <div class="signal-case-body">${evidence}${problemComparison(cluster,quotes,total)}${classification}</div>
  </article>`;
 }
 const summary=`<summary data-focus-key="cluster-row:${id}">${renderLey(cluster,minimum)}<span class="row-main"><span class="row-title">${esc(title)}</span>${renderMergeLine(cluster)}${lead?`<q class="row-quote">«${esc(quoted(lead.quote,1000))}»</q><span class="row-source">${provenance(lead)}<span>${esc(nicheName)}</span>${renderDemand(cluster)}</span>`:`<span class="row-quote none">${trUI("Sin citas guardadas")}</span><span class="row-source"><span>${esc(nicheName)}</span></span>`}</span><span class="row-nature"><span class="sr-only">${trUI("Clasificación:")} </span>${natureChips(cluster.nature,cluster.captive,cluster.solver)}</span><span class="row-card" data-card="${card?(card.status==='dismissed'?'dismissed':'active'):'none'}">${cardMark}${standing}</span><span class="row-chevron" aria-hidden="true">${icon('chevron')}</span></summary>`;
 const detail=cluster.summaryOnly?`<div class="row-detail"><p class="${problemError?'form-error':'panel-note'}" role="status">${problemError?`${esc(problemError)} <button class="text-button" data-cluster-reload="${id}">${trUI("Reintentar")}</button>`:trUI('Cargando problema…')}</p></div>`
  :`<div class="row-detail"><div>${text(cluster.problem,1200)?`<p class="detail-problem cluster-problem">${esc(text(cluster.problem,1200))}</p>`:''}<h3 class="detail-label">${trUI("Citas")} <span class="num">${quotes.length}</span>${total>quotes.length?` ${trUI("de")} <span class="num">${integer(total)}</span>`:''} · <span class="num">${integer(origins)}</span> ${origins===1?trUI('origen independiente'):trUI('orígenes independientes')}</h3>${quotes.length?`<ol class="quote-list">${quotes.map(item=>`<li>${renderQuote(item)}</li>`).join('')}</ol>`:`<p class="panel-note">${trUI("Sin citas guardadas")}</p>`}</div><div class="detail-side"><section aria-label="${trUI("Clasificación")}"><h3 class="detail-label">${trUI("Clasificación · prioridad")} ${PRIORITY_NAMES[priority]}</h3>${renderClusterNature(cluster)}${renderNatureEditor(cluster,data,state)}</section>${renderMergeDetail(cluster,data,state)}<section aria-label="${trUI("Oportunidad")}"><h3 class="detail-label">${trUI("Oportunidad")}</h3>${threshold?`<p class="panel-note">${threshold}</p>`:''}<div class="run-actions">${action}</div></section></div></div>`;
 return `<li class="assay-row" data-priority="${priority}"><details data-evidence="cluster:${id}">${summary}${detail}</details></li>`;
}

function renderFirstSteps(data) {
 const heading=data.runs.length?trUI('La búsqueda no encontró problemas'):trUI('Todavía no hay señales');
 const action=data.niches.length?data.runs.length?`<a class="text-button" href="#niches" data-view="niches">${trUI("Editar consultas")}</a>`:''
  :`<button class="button" data-action="niche-new" data-focus-key="first-niche">${icon('plus')}${trUI("Nuevo nicho")}</button>`;
 return `<div class="empty-state first-steps"><h3>${heading}</h3>${action}</div>`;
}

function renderLooseSignals(data) {
 const page=data.unclusteredPage,rows=data.unclustered;
 if(!rows.length)return '';
 const skipped=new Set(array(page?.skippedIds));
 const counts=page?`<p class="panel-note">${plural(page.skipped,trUI('omitida al agrupar'),trUI('omitidas al agrupar'))} · ${plural(page.total-page.skipped,trUI('pendiente de agrupar'),trUI('pendientes de agrupar'))}</p>`:'';
 const quotes=rows.map(item=>{
  const targets=data.clusters.filter(cluster=>cluster.nicheId===item.nicheId);
  const title=data.niches.find(niche=>niche.id===item.nicheId)?.name||'';
  const match=records(page?.recovery).find(candidate=>candidate.signalId===item.id);
  const retry=match&&skipped.has(item.id)?`<p class="panel-note">${trUI("Otra fuente podría describir el mismo paso en «")}${esc(match.title)}${trUI("». Se volverá a comparar en el siguiente análisis.")}</p>
    <button class="button small" data-release-signal="${esc(item.id)}" data-focus-key="release:${esc(item.id)}" ${disabled(data.running)}>${trUI("Volver a la cola")}</button>`:'';
  const assign=targets.length?`<form class="run-actions" data-assign-signal="${esc(item.id)}"><label>${trUI("Problema de esta página")} <select name="cluster" required data-focus-key="assign:${esc(item.id)}"><option value="">${trUI("Elegir problema")}</option>${targets.map(cluster=>`<option value="${esc(cluster.id)}">${esc(cluster.title)}</option>`).join('')}</select></label><button class="button small" type="submit" ${disabled(data.running)}>${trUI("Asignar señal")}</button></form>`:'';
  return `<li>${page?`<small>${skipped.has(item.id)?trUI('Omitida al agrupar'):trUI('Pendiente de agrupar')}</small>`:''}${renderQuote(item,{nicheName:title})}${retry}${assign}</li>`;
 }).join('');
 const pager=page?renderListPagination(page,{list:'loose',label:trUI('Páginas de señales sin agrupar')}):'';
 return `<details class="fold quote-details loose-signals" data-evidence="loose-signals"><summary data-focus-key="loose-signals">${plural(page?.total??rows.length,trUI('Señal sin agrupar'),trUI('Señales sin agrupar'))}${icon('chevron')}</summary>${counts}<ol class="quote-list">${quotes}</ol>${pager}</details>`;
}

function renderProblemPage(data,state) {
 const {page,clusterTotals,clusterStages}=data,filter=clusterFilterOf(state.clusterFilter);
 const tabs={...clusterTotals,...clusterStages,...page.counts};
 const options=data.niches.filter(niche=>niche.enabled===true).map(niche=>
  `<option value="${esc(niche.id)}"${niche.id===page.niche?' selected':''}>${esc(niche.name||niche.id)}</option>`).join('');
 const appliedFilters=Number(Boolean(page.query))+Number(Boolean(page.niche));
 const filterCount=appliedFilters?`<span class="pill-count" aria-label="${appliedFilters} ${appliedFilters===1?trUI('filtro activo'):trUI('filtros activos')}">${appliedFilters}</span>`:'';
 const search=`<details class="menu cluster-search-panel" data-evidence="cluster-search"><summary class="button" data-focus-key="cluster-search-panel">${icon('search')}${trUI("Filtrar")}${filterCount}</summary><form id="cluster-search" class="cluster-search run-actions" role="search" aria-label="${trUI("Filtrar problemas")}"><label>${trUI("Problema")} <input type="search" name="q" value="${esc(page.query)}" maxlength="120" data-focus-key="cluster-search-input"></label><label>${trUI("Nicho")} <select name="niche" data-focus-key="cluster-search-niche"><option value="">${trUI("Todos los nichos")}</option>${options}</select></label><button class="button primary" type="submit" data-focus-key="cluster-search-submit">${trUI("Aplicar")}</button></form></details>`;
 const heading=`<div class="table-bar"><h2 id="signals-clusters-title" data-focus-key="signals:list" tabindex="-1"${page.total>page.limit?' aria-describedby="page-signals-range"':''}>${trUI("Problemas detectados")}</h2>${renderClusterFilter(tabs,filter)}${search}</div>`;
 const waiting=(page.threshold||'')!==(state.threshold||'')||(page.heldRun||'')!==(state.heldRun||'')||(data.unclusteredPage?.offset||0)!==(state.looseOffset||0)||page.filter!==filter||page.query!==(state.query??'')||page.niche!==(state.niche??'')||page.offset!==(state.pageOffset??0)||page.limit!==(state.pageLimit??page.limit);
 const selected=data.clusters.find(cluster=>cluster.id===state.clusterId)??data.clusters[0];
 // A resize refits the same results. Keep their geometry and lock both surfaces until the new page arrives.
 const resizing=waiting&&!state.error&&page.limit!==state.pageLimit&&page.filter===filter&&page.query===(state.query??'')&&page.niche===(state.niche??'')
  &&(page.threshold||'')===(state.threshold||'')&&(page.heldRun||'')===(state.heldRun||'')&&selected?.id===state.clusterId;
 const showDetail=Boolean((!waiting||resizing)&&selected&&(!state.compact||state.clusterDetailOpen));
 const pager=renderListPagination(page,{list:'signals',label:trUI('Páginas de problemas')});
 const body=data.clusters.length?`<ol class="mesa-rows">${data.clusters.map(cluster=>renderCluster(cluster,data,{...state,clusterId:selected?.id},'choice')).join('')}</ol>${pager}`
  :!clusterTotals?.all&&!page.query&&!page.niche&&!data.unclustered.length?renderFirstSteps(data):`<p class="panel-note">${trUI("No hay problemas para estos filtros")}</p>`;
 const loose=page.filter==='waiting'||page.filter==='all'?renderLooseSignals(data):'';
 const loading=waiting&&!state.error;
 const scope=page.heldRun?trUI('Retenidos en esta ejecución'):page.threshold==='ready'?trUI('Alta y media en umbral'):page.threshold==='needs'?trUI('Prioridad alta y media'):'';
 const context=[scope,page.niche?data.niches.find(niche=>niche.id===page.niche)?.name||page.niche:'',page.query?`«${page.query}»`:''].filter(Boolean).join(' · ');
 const filters=context?`<p class="panel-note">${esc(context)} <button class="text-button" type="button" data-clear-signal-filters="true">${trUI("Quitar filtros")}</button></p>`:'';
 const results=`<div class="cluster-results">${loading?`<p class="cluster-loading" role="status">${trUI("Consultando problemas…")}</p>`:''}<div${waiting?' inert':''}${loading?' aria-busy="true"':''}>${filters}${body}${loose}</div></div>`;
 return `<div class="mesa-workspace signal-workspace"${showDetail||(!state.compact&&waiting)?'':' data-list-only'}><section class="problems signals-clusters mesa-queue signal-queue" aria-labelledby="signals-clusters-title" data-queue-limit="${page.limit}" data-queue-total="${page.total}"${state.compact&&showDetail?' hidden':''}>${heading}${results}</section>${showDetail?(resizing?`<div inert>${renderCluster(selected,data,state,'case')}</div>`:renderCluster(selected,data,state,'case')):''}</div>`;
}

export function renderClusters(data,state={}) {
 if(data.page)return renderProblemPage(data,state);
 const all=data.clusters,filter=clusterFilterOf(state.clusterFilter),cards=cardsById(state.opportunities),minimum=count(data.minIndependentSignals)||3;
 const matching=all.filter(cluster=>matchesClusterFilter(cluster,filter,cards,minimum));
 const page=listPage(matching.length,state.pageOffset);
 const shown=matching.slice(page.offset,page.offset+page.limit);
 // Quotes that grouped with nothing wait for more, like the problems that do: they are shown only there and in «Todos».
 const loose=filter==='waiting'||filter==='all'?data.unclustered.filter(item=>text(item.quote)):[];
 // The list may be the capped head of what is stored: the tabs count from the server's totals, and a cut is said.
 const totals=data.clusterTotals||null,listed=clusterFilterCounts(all,cards,minimum);
 const tabs={...listed,...(totals?{defects:totals.defects,all:totals.all,needs:totals.needs}:{}),...(data.clusterStages||{})};
 const stored=totals?totals.all:all.length,beyond=filter!=='all'?tabs[filter]:0;
 // An empty tab over a list that is not empty says so and offers the first other tab that has something.
 const other=CLUSTER_FILTERS.find(value=>value!==filter&&tabs[value]>0)||'all',elsewhere=tabs[other];
 const empty={play:`${trUI("Nada en juego: ningún problema tiene una oportunidad activa ni reúne")} ${integer(minimum)} ${trUI("orígenes.")}`,waiting:trUI('Ningún problema espera más quejas.'),
  decided:trUI('Ningún problema tiene una oportunidad descartada.'),defects:trUI('Ningún problema de prioridad baja.'),all:''}[filter];
 const emptyFilter=beyond?`<p class="panel-note filter-empty">${beyond===1?trUI('El único problema'):`${trUI("Los")} ${integer(beyond)} ${trUI("problemas")}`} ${trUI("de «")}${CLUSTER_FILTER_LABELS[filter]}» no ${beyond===1?trUI('está'):trUI('están')} ${trUI("entre los")} ${integer(all.length)} ${trUI("que se muestran")}</p>`
  :`<p class="panel-note filter-empty">${empty} ${trUI("Hay")} ${integer(elsewhere)} ${trUI("en «")}${CLUSTER_FILTER_LABELS[other]}». <button class="text-button" data-cluster-filter="${other}" data-focus-key="cluster-filter-other">${elsewhere===1?trUI('Verlo'):trUI('Verlos')}</button></p>`;
 // Under each tab, what it is made of: the tab above already carries the total.
 const counts=storedCounts(data);
 const breakdown=filter==='defects'?lowPriorityBreakdown(counts.defects,counts.ownerOnly,counts.covered??0)
  :{play:`${trUI("Tienen una oportunidad activa o reúnen")} ${integer(minimum)} ${trUI("orígenes independientes")}`,waiting:`${trUI("Esperan más quejas: con")} ${integer(minimum)} ${trUI("orígenes independientes generan una oportunidad automáticamente")}`,
   decided:trUI('Su oportunidad está descartada y sigue recibiendo las quejas nuevas')}[filter]||'';
 // A caption under the tabs: one sentence, without its period.
 const split=breakdown?`<p class="panel-note filter-breakdown" id="${filter==='defects'?'signals-low-priority':'signals-stage-note'}">${breakdown[0].toUpperCase()}${breakdown.slice(1)}</p>`:'';
 // Problems of inactive niches are neither listed nor counted; how many there are is said in «Todos», not hidden.
 const hidden=filter==='all'?count(totals?.inactive):0;
 const inactive=hidden?`<p class="panel-note filter-inactive" id="signals-clusters-inactive">${hidden===1?trUI('1 problema de un nicho inactivo no se muestra ni se cuenta'):`${integer(hidden)} ${trUI("problemas de nichos inactivos no se muestran ni se cuentan")}`}</p>`:'';
 // Until a reclassification says who can solve them, the model's problems count as addressable although nobody
 // decided so: said where the figures are read, with the way to settle it. The button opens «Más», where the cost is told.
 const unreviewed=data.rulesOutdated?0:count(counts.solverPending);
 const undecided=unreviewed?`<p class="panel-note filter-pending" id="signals-solver-pending">${unreviewed===1?trUI('1 problema sin revisar con las reglas nuevas: cuenta como abordable'):`${integer(unreviewed)} ${trUI("problemas sin revisar con las reglas nuevas: cuentan como abordables")}`} ${trUI("hasta que reclasifiques.")} <button class="text-button" data-action="signals-open-reclassify" data-opens-menu="menu:more" data-focus-key="solver-pending-reclassify">${trUI("Reclasificar")}</button></p>`:'';
 const cut=stored>all.length&&tabs[filter]>listed[filter]?`<p class="notice" id="signals-clusters-cut">${trUI("Se muestran los")} ${integer(all.length)} ${trUI("problemas con más orígenes de")} ${integer(stored)}${trUI(". Los recuentos del filtro cuentan todos.")}</p>`:'';
 const names=new Map(data.niches.map(niche=>[niche.id,text(niche.name,80)]));
 const head=`<div class="assay-head" aria-hidden="true"><span>${trUI("Orígenes")}</span><span>${trUI("Problema y cita principal")}</span><span>${trUI("Naturaleza")}</span><span>${trUI("Oportunidad")}</span><span></span></div>`;
 const pager=renderListPagination(page,{list:'signals',label:trUI('Páginas de problemas')});
 return `<section class="problems signals-clusters" aria-labelledby="signals-clusters-title"><div class="table-bar"><h2 id="signals-clusters-title" data-focus-key="signals:list" tabindex="-1"${pager?' aria-describedby="page-signals-range"':''}>${trUI("Problemas detectados")}</h2>${all.length?renderClusterFilter(tabs,filter):''}</div>${all.length?`${cut}${undecided}${split}${inactive}${matching.length?`${head}<ol class="assay-rows">${shown.map(cluster=>renderCluster(cluster,data,state)).join('')}</ol>${pager}`:emptyFilter}`:renderFirstSteps(data)}${loose.length?`<details class="fold quote-details loose-signals" data-evidence="loose-signals"><summary data-focus-key="loose-signals">${trUI("Señales sin agrupar (")}${loose.length})${icon('chevron')}</summary><ol class="quote-list">${loose.slice(0,40).map(item=>`<li>${renderQuote(item,{nicheName:names.get(item.nicheId)||''})}</li>`).join('')}</ol></details>`:''}</section>`;
}

// ---- Secondary panels: niches and pasting a complaint -----------------------

const panelShell=(titleId,title,actions,content)=>`<section class="side-panel signals-panel" id="signals-side-panel" aria-labelledby="${titleId}"><div class="panel-header"><h2 id="${titleId}">${title}</h2><div>${actions}<button class="icon-button" data-signals-panel="close" data-focus-key="panel:close" aria-label="${trUI("Cerrar formulario")}">${icon('close')}</button></div></div>${content}</section>`;

const quotedNames=list=>list.map(item=>`«${esc(item.name||item.id)}»`).join(', ');
/**
 * The current list of default niches, offered to a database seeded with an earlier one. Everything it would change
 * is said before the button: what it adds, what it rewrites, what it leaves alone. Switching off the niche the list
 * dropped is the owner's own tick. '' when there is nothing to adopt.
 */
export function renderNicheDefaults(data,state={}) {
 const plan=data.nicheDefaults||{},add=array(plan.add),update=array(plan.update),edited=array(plan.edited),retire=array(plan.retire);
 if(!add.length&&!update.length&&!retire.length)return '';
 const busy=state.busy||new Set(),applying=busy.has('signals:niche-defaults'),changes=add.length+update.length>0,retiring=changes?state.retireDefaults===true:true;
 const lines=[
  add.length?`<li>${trUI("Añade")} ${add.length}: ${quotedNames(add)}.</li>`:'',
  update.length?`<li>${trUI("Actualiza")} ${update.length===1?trUI('1 que no has editado'):`${update.length} ${trUI("que no has editado")}`}: ${quotedNames(update)}.</li>`:'',
  changes&&edited.length?`<li>${trUI("No toca")} ${edited.length===1?trUI('el que editaste'):`${trUI("los")} ${edited.length} ${trUI("que editaste")}`}: ${quotedNames(edited)}.</li>`:'',
 ].join('');
 // With nothing else left to adopt, the tick would be the whole action: the button says it instead.
 const option=retire.length&&changes?`<label class="check-option"><input type="checkbox" data-niche-retire data-focus-key="niche-retire" ${retiring?'checked':''} ${disabled(applying)}><span>${trUI("Desactivar")} ${quotedNames(retire)}<small>${trUI("Ya no está en la lista: busca quejas que solo arregla la administración. Sus problemas se conservan.")}</small></span></label>`:'';
 // With nothing to add, the list only brings new queries to the niches already there: today, those of Stack Exchange.
 const lead=changes?`<p><strong>${trUI("Hay una lista nueva de nichos de ejemplo.")}</strong> ${add.length?trUI('Busca peticiones de herramienta y apaños propios en vez de reseñas de apps oficiales.'):trUI('Añade a cada nicho consultas de Stack Exchange, donde la gente pregunta por una herramienta que no encuentra.')}</p>`
  :`<p><strong>${quotedNames(retire)} ${trUI("ya no está en la lista de ejemplo.")}</strong> ${trUI("Busca quejas que solo arregla la administración. Desactivarlo conserva sus problemas.")}</p>`;
 return `<div class="niche-defaults" role="group" aria-labelledby="niche-defaults-title"><h3 id="niche-defaults-title" class="sr-only">${trUI("Lista nueva de nichos de ejemplo")}</h3>${lead}${lines?`<ul>${lines}</ul>`:''}${option}<p class="field-help" id="niche-defaults-help">${sentences(trUI('No borra ningún nicho ni ningún problema.'),data.running?`${trUI("Espera a que termine la")} ${jobOf(data).noun}.`:'')}</p><div class="run-actions"><button class="button small primary ${applying?'loading':''}" data-action="niche-defaults" data-focus-key="niche-defaults" aria-describedby="niche-defaults-help" ${disabled(applying||data.running)}>${applying?trUI('Aplicando…'):changes?trUI('Aplicar la lista nueva'):trUI('Desactivarlo')}</button></div></div>`;
}

/** Body of POST /api/signals/niches/defaults: the niche the list dropped is switched off only on the owner's own tick, or when that is all there is left to do. */
export function nicheDefaultsInput(data,state={}) {
 const plan=data?.nicheDefaults||{},changes=array(plan.add).length+array(plan.update).length>0;
 return {retire:array(plan.retire).length>0&&(changes?state.retireDefaults===true:true)};
}

const NICHE_STAT_KEYS=['problems','needs','ready','ownerOnly','signals','items'];
/** What each niche yields, as the server counts it. A malformed entry is left out: its row shows dashes. */
function nicheStatsOf(value) {
 if(!record(value))return {};
 const out={};
 for(const [id,entry] of Object.entries(value)) {
  if(!record(entry)||!NICHE_STAT_KEYS.every(key=>whole(entry[key])))continue;
  const bySource={};
  if(record(entry.bySource))for(const [source,total] of Object.entries(entry.bySource))if(Object.hasOwn(SOURCES,source)&&whole(total))bySource[source]=total;
  out[id]={...Object.fromEntries(NICHE_STAT_KEYS.map(key=>[key,entry[key]])),bySource};
 }
 return out;
}

const optionalField={github_issues:'githubRepos',discourse:'discourseFeeds'};
function sourceQuality(data) {
 const metrics=new Map(records(data.channelSample).map(row=>[row.source,row]));
 const keys=[...RUN_SOURCES,'manual'].filter(name=>metrics.has(name)||data.sourceChecks?.[name]?.checkedAt);
 if(!keys.length)return '';
 const columns=[trUI('Revisadas'),trUI('Orígenes'),trUI('Último año'),trUI('Coincidencias'),trUI('Fichas'),trUI('Contradicciones'),trUI('Aprobadas')];
 const body=keys.map(name=>{
  const sample=metrics.get(name);
  if(!sample)return '';
  return `<tr><th scope="row">${sourceLabel(name)}</th>${['analysed','origins','recent','cross','dossiers','contradictions','approved'].map((key,i)=>`<td data-label="${columns[i]}">${key==='recent'&&sample.dated===0?trUI('Sin fecha'):integer(sample[key])}</td>`).join('')}</tr>`;
 }).join('');
 const intake=keys.map(name=>{
  const check=data.sourceChecks?.[name];
  if(!check||!whole(check.received))return '';
  const count=whole(check.inserted)&&whole(check.duplicates)?plural(check.inserted,trUI('nueva'),trUI('nuevas'))+' · '+plural(check.duplicates,trUI('repetida'),trUI('repetidas')):plural(check.received,trUI('recibida'),trUI('recibidas'))+` ${trUI("· Sin desglose")}`;
  const cost=Number.isFinite(check.costUsd)?' · '+spentText(check.costUsd):'';
  return `<li><strong>${sourceLabel(name)}</strong><span>${esc(when(check.checkedAt,{time:true}))}</span><span>${count}${cost}</span></li>`;
 }).join('');
 return `<details class="fold channel-quality" data-evidence="channel-quality"><summary data-focus-key="channel-quality">${trUI("Rendimiento por fuente")}${icon('chevron')}</summary>
  ${body?`<p>${trUI("Hasta 30 entradas analizadas por fuente, de las más recientes. Se incluyen las descartadas.")}</p>
  <table><caption class="sr-only">${trUI("Evidencia aportada por las últimas entradas revisadas")}</caption><thead><tr><th scope="col">${trUI("Fuente")}</th>${columns.map(label=>`<th scope="col">${label}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table>
  <p class="source-note">${trUI("El último año se mide por publicación. Las coincidencias son problemas con otro origen en un canal diferente. Cada ficha puede aparecer en varias fuentes. Las contradicciones pendientes y aprobaciones de entrevistas corresponden a la ficha completa.")}</p>`:''}
  ${intake?`<h3>${trUI("Última lectura de cada fuente")}</h3><ul>${intake}</ul><p class="source-note">${trUI("Solo se muestra el coste de captación registrado. El análisis compartido se contabiliza en Consumo.")}</p>`:''}</details>`;
}
const NICHE_SOURCES={githubRepos:'github_issues',discourseFeeds:'discourse',appStoreTerms:'app_store',appStoreIds:'app_store',hnQueries:'hacker_news',stackQueries:'stack_exchange',redditQueries:'reddit',webQueries:'web_scout'};

/** The next eligible pass, never a promise that a query will fit the rotation or the budget. */
export function nicheSchedule(data,niche,field,now=Date.now()){
 const source=NICHE_SOURCES[field];
 if(!niche||!source)return '';
 if(!niche.enabled)return trUI('Sin programar. El nicho está inactivo.');
 const passes=[];
 if(data.schedule==='daily'&&(!data.scheduleSources||data.scheduleSources.includes(source)))passes.push({name:trUI('diaria'),at:data.nextDailyAt});
 if(source==='web_scout'&&data.weekly?.on&&data.weekly.niches.includes(niche.id))passes.push({name:trUI('semanal'),at:data.weekly.nextAt});
 if(!data.sources?.[source]?.available)return data.sources?.[source]?.reason||trUI('Fuente no disponible. Revisa la conexión.');
 if(!passes.length)return trUI('Sin programar. Disponible para búsquedas manuales.');
 if(!data.claude?.available||data.scheduleLimits?.blockedReason)return `${trUI("Programación detenida.")} `+(data.scheduleLimits?.blockedReason||trUI(data.claude?.reason)||trUI('El modelo no está disponible.'));
 const next=passes.sort((a,b)=>(a.at||0)-(b.at||0))[0];
 return `${trUI("Selección")} ${next.name}${next.at>now?` ${trUI("a partir del")} ${when(next.at,{time:true,now})}`:` ${trUI("en cuanto Assay esté libre")}`}${trUI(". Sujeta a rotación y presupuesto.")}`;
}

/** Decisions first. The period applies to fresh signals, not lifetime problem totals. */
export function renderNiches(data,state={}) {
 const busy=state.busy||new Set(),stats=data.nicheStats||{},minimum=integer(data.minIndependentSignals);
 const cards=records(state.opportunities).filter(card=>isRealSignal(card)&&card.status!=='dismissed');
 const figures=niche=>{
  const own=cards.filter(card=>card.nicheId===niche.id),known=Object.hasOwn(stats,niche.id);
  return {...(known?stats[niche.id]:{}),known,cards:own.length,
   explore:own.filter(hasExplorableReport).length,
   interviews:own.filter(card=>card.interviewReview?.ready===true&&!card.reviewRequired&&!card.interviewReview.stale&&card.approved!==false).length};
 };
 const query=typeof state.nicheQuery==='string'?state.nicheQuery.slice(0,120):'',days=[7,30,90].includes(state.nicheDays)?state.nicheDays:30;
 const fold=value=>value.normalize('NFD').replace(/\p{Mark}/gu,'').toLocaleLowerCase('es');
 const term=fold(query.trim());
 const byName=(a,b)=>String(a.niche.name||a.niche.id).localeCompare(String(b.niche.name||b.niche.id),'es');
 const recent=niche=>data.nicheReport?.[niche.id]?.extracted?.[days];
 const byReady=(a,b)=>(b.f.ready??0)-(a.f.ready??0)||(b.f.needs??0)-(a.f.needs??0)||(b.f.problems??0)-(a.f.problems??0);
 const compare=state.nicheSort==='name'?byName:state.nicheSort==='ready'?byReady:
  state.nicheSort==='recent'?(a,b)=>count(recent(b.niche)?.current)-count(recent(a.niche)?.current):
  (a,b)=>b.f.interviews-a.f.interviews||b.f.explore-a.f.explore||b.f.cards-a.f.cards||byReady(a,b);
 const rows=data.niches.filter(niche=>!term||fold([niche.name,niche.id,niche.description,...Object.keys(NICHE_SOURCES).flatMap(key=>texts(niche[key],50))].join(' ')).includes(term))
  .map(niche=>({niche,f:figures(niche)})).sort((a,b)=>(b.niche.enabled===true)-(a.niche.enabled===true)||compare(a,b)||byName(a,b));
 const sorts=[['decision',trUI('Entrevistas y exploración')],['ready',trUI('Problemas con suficientes orígenes')],['recent',trUI('Señales nuevas')],['name',trUI('Nombre')]];
 const controls=data.niches.length?`<div class="secondary-tools">
  <label>${trUI("Buscar nichos")}<input type="search" id="niche-search" value="${esc(query)}" placeholder="${trUI("Nombre o consulta")}" maxlength="120" data-focus-key="niche-search"></label>
  <label>${trUI("Ordenar por")}<select id="niche-sort" data-focus-key="niche-sort">${sorts.map(([value,name])=>`<option value="${value}" ${value===state.nicheSort?'selected':''}>${name}</option>`).join('')}</select></label>
  <label>${trUI("Señales nuevas")}<select id="niche-days" data-focus-key="niche-days">${[7,30,90].map(n=>`<option value="${n}" ${n===days?'selected':''}>${trUI("Últimos")} ${n} ${trUI("días")}</option>`).join('')}</select></label>
 </div><p class="field-help">${trUI("Señales extraídas frente a los")} ${days} ${trUI("días anteriores. Los totales por fuente y problema incluyen todo el historial.")}</p>`:'';
 const page=listPage(rows.length,state.pageOffset);
 const pageRows=rows.slice(page.offset,page.offset+page.limit);
 const pager=renderListPagination(page,{list:'niches',label:trUI('Páginas de nichos')});
 const active=data.niches.filter(niche=>niche.enabled===true).length;
 const figureMarkup=(name,value,extra='')=>`<span class="niche-fig"><span class="niche-fig-label">${name}</span><span class="num">${value}</span>${extra}</span>`;
 const row=({niche,f})=>{
  const id=esc(niche.id),name=text(niche.name,80)||niche.id,on=niche.enabled===true,toggling=busy.has(`signals:niche:${niche.id}`);
  const queries=[['App Store',texts(niche.appStoreTerms,50).length+texts(niche.appStoreIds,50).length],['Hacker News',texts(niche.hnQueries,50).length],['Stack Exchange',texts(niche.stackQueries,50).length],['GitHub Issues',texts(niche.githubRepos,4).length],['Discourse',texts(niche.discourseFeeds,4).length],['Reddit',texts(niche.redditQueries,50).length],['Web',texts(niche.webQueries,50).length]].filter(([,total])=>total);
  // The figures of the queries go in mono, like those of «Rinde».
  const meta=[esc(label(LANGUAGES,niche.language,'')),esc(text(niche.country,2).toUpperCase()),queries.length?queries.map(([source,total])=>`${source} <span class="num">${integer(total)}</span>`).join(', '):trUI('Sin consultas')].filter(Boolean).join(' · ');
  const top=Object.entries(f.bySource||{}).sort((a,b)=>b[1]-a[1]).slice(0,2);
  const recent=data.nicheReport?.[niche.id];
  const yields=!f.known?'<span class="muted">—</span>':top.length?top.map(([source,total])=>`<span>${SOURCE_SHORT[source]||SOURCES[source]} <span class="num">${integer(total)}</span></span>`).join(''):`<span class="muted">${trUI("Sin señales")}</span>`;
  const insight=recent&&whole(recent.signals30d)?`<small>${plural(recent.signals30d,trUI('señal'),trUI('señales'))} ${trUI("en 30 días")}${recent.shared30d?` · ${plural(recent.shared30d,trUI('entrada compartida'),trUI('entradas compartidas'))}`:''}</small>`:'';
  const cohort=recent?.extracted?.[days];
  const change=whole(cohort?.current)&&whole(cohort?.previous)?`<small>${plural(cohort.current,trUI('nueva'),trUI('nuevas'))} ${trUI("· antes")} ${integer(cohort.previous)}</small>`:'';
  const shared=change&&whole(recent?.shared30d)&&recent.shared30d>0?`<small>${plural(recent.shared30d,trUI('entrada compartida'),trUI('entradas compartidas'))} ${trUI("en 30 días")}</small>`:'';
  const web=data.weekly?.on&&on?(data.weekly.niches.includes(niche.id)?trUI('Web semanal'):trUI('Fuera de la web semanal')):'';
  const coverage=[top.length===1?`${trUI("Solo")} ${SOURCE_SHORT[top[0][0]]||SOURCES[top[0][0]]}`:'',web].filter(Boolean).join(' · ');
  const figure=(label,value,scope,extra='')=>{
   const content=figureMarkup(label,value,extra);
   if(value==='—'||value==='0'||(!on&&scope!=='active'))return content;
   return `<button type="button" class="niche-drill" data-niche-cases="${id}" data-scope="${scope}" data-focus-key="cases:${scope}:${id}" aria-label="${trUI("Ver")} ${label.toLowerCase()} ${trUI("de")} ${esc(name)} (${value})">${content}</button>`;
  };
  const dash=value=>f.known?integer(value):'—';
  return `<li class="niche-item ${on?'':'inactive'}" data-niche-row="${id}"><div class="niche-name"><button class="niche-open" data-niche-edit="${id}" data-focus-key="niche-edit:${id}" aria-label="${trUI("Editar")} ${esc(name)}">${esc(name)} <span class="niche-edit-cue" aria-hidden="true">${trUI("Editar")}</span></button>${text(niche.description,600)?`<p class="niche-desc">${esc(text(niche.description,600))}</p>`:''}<p class="niche-meta">${meta}</p>${coverage?`<p class="niche-meta">${esc(coverage)}</p>`:''}</div>`
   +`<label class="niche-switch switch-option"><input type="checkbox" role="switch" data-niche-switch="${id}" data-focus-key="niche-switch:${id}" aria-label="Activo: ${esc(name)}" ${on?'checked':''} ${disabled(toggling)}><span aria-hidden="true">${on?trUI('Activo'):trUI('Inactivo')}</span></label>`
   +figure(trUI('Problemas'),dash(f.problems),'all')+figure(trUI('Alta y media'),dash(f.needs),'needs')+figure(`${trUI("Con")} ${minimum}${trUI("+ orígenes")}`,dash(f.ready),'ready')
   +figure(trUI('Oportunidades activas'),integer(f.cards),'active',`${f.explore?`<small>${integer(f.explore)} ${trUI("para explorar")}</small>`:''}${f.interviews?`<small>${integer(f.interviews)} ${trUI("para entrevistas")}</small>`:''}`)
   +`<span class="niche-yield"><span class="niche-fig-label">${trUI("Señales por fuente")}</span><span class="niche-yield-list">${yields}</span>${change||insight}${shared}</span></li>`;
 };
 const head=`<div class="niche-head" aria-hidden="true"><span>${trUI("Nicho")}</span><span>${trUI("Activo")}</span><span>${trUI("Problemas")}</span><span>${trUI("Alta y media")}</span><span>${trUI("Con")} ${minimum}${trUI("+ orígenes")}</span><span>${trUI("Oportunidades activas")}</span><span>${trUI("Señales por fuente")}</span></div>`;
 const summary=data.niches.length?`<p class="niches-summary">${integer(active)} ${active===1?trUI('activo'):trUI('activos')} ${trUI("de")} ${integer(data.niches.length)}</p>`:'';
 const examples=renderNicheDefaults(data,state);
 const defaults=examples?`<details class="fold niche-example-list" data-evidence="niche-examples"><summary data-focus-key="niche-examples">${trUI("Cambios en los nichos de ejemplo")}${icon('chevron')}</summary>${examples}</details>`:'';
 return `<section class="niches-page" aria-label="${trUI("Nichos")}" tabindex="-1" data-focus-key="niches:list"><div class="table-bar">${summary}<button class="button primary small" data-action="niche-new" data-focus-key="niche-new">${icon('plus')}${trUI("Nuevo nicho")}</button></div>${controls}${sourceQuality(data)}${defaults}${rows.length?`${head}<ul class="niche-table">${pageRows.map(row).join('')}</ul>${pager}`:term?`<p class="section-empty" role="status">${trUI("Sin coincidencias. Prueba otra consulta.")}</p>`:`<div class="empty-state first-steps"><h3>${trUI("Aún no hay nichos")}</h3></div>`}</section>`;
}

export function renderManualForm(data,state={}) {
 const busy=state.busy||new Set(),draft=record(state.manual)?state.manual:{},saving=busy.has('signals:manual');
 const selected=data.niches.some(niche=>niche.id===draft.nicheId)?draft.nicheId:(data.niches.find(niche=>niche.enabled===true)||data.niches[0])?.id;
 const error=text(state.manualError,600);
 return panelShell('signals-manual-title',trUI('Pegar una queja'),'',
  `<p class="cost-note">${trUI("Guardarla es gratis. Se analiza en la siguiente búsqueda si su nicho está activo.")}</p>${data.niches.length?`<form id="manual-signal-form" novalidate${error?' aria-describedby="manual-form-error"':''}><div class="manual-fields"><label class="form-label" for="manual-niche">${trUI("Nicho")}</label><select id="manual-niche" data-focus-key="manual-niche" ${disabled(saving)}>${data.niches.map(niche=>`<option value="${esc(niche.id)}" ${niche.id===selected?'selected':''}>${esc(text(niche.name,80)||niche.id)}${niche.enabled===true?'':` ${trUI("(inactivo)")}`}</option>`).join('')}</select><label class="form-label" for="manual-text">${trUI("Texto literal de la queja")}</label><textarea id="manual-text" data-focus-key="manual-text" rows="5" minlength="20" maxlength="4000" required aria-describedby="manual-text-help" ${disabled(saving)}>${esc(typeof draft.text==='string'?draft.text:'')}</textarea><p class="field-help" id="manual-text-help">${trUI("Entre 20 y 4.000 caracteres.")}</p><label class="form-label" for="manual-url">${trUI("Dirección de la fuente")} <span>${trUI("opcional")}</span></label><input id="manual-url" data-focus-key="manual-url" type="url" maxlength="2048" placeholder="https://" value="${esc(typeof draft.url==='string'?draft.url:'')}" ${disabled(saving)}></div><div class="manual-feedback">${error?`<p class="form-error" id="manual-form-error" role="alert">${esc(error)}</p>`:''}</div><div class="run-actions"><button class="button primary" type="submit" data-focus-key="manual-submit" ${disabled(saving)}>${icon('plus')}${saving?trUI('Guardando…'):state.manualOverlap?trUI('Guardar igualmente'):trUI('Guardar queja')}</button></div></form>`:`<p class="panel-note">${trUI("Crea un nicho antes de pegar una queja")}</p>`}`);

}

/** Checks a pasted complaint before it is sent; the server validates again. */
export function manualInput(data,draft) {
 const source=record(draft)?draft:{};
 const niche=data.niches.find(item=>item.id===source.nicheId)||data.niches.find(item=>item.enabled===true)||data.niches[0];
 if(!niche)return {error:trUI('Crea un nicho antes de pegar una queja.')};
 const body=typeof source.text==='string'?source.text.trim():'',url=typeof source.url==='string'?source.url.trim():'';
 if(body.length<20||body.length>4000)return {error:trUI('El texto necesita entre 20 y 4.000 caracteres.')};
 if(url&&(url.length>2048||!externalURL(url)))return {error:trUI('La dirección debe empezar por http:// o https:// y no llevar usuario ni contraseña.')};
 return {body:{nicheId:niche.id,text:body,...(url?{url}:{})}};
}

/** Place acquisition and maintenance beside the problems on wide screens, and immediately above them on phones. */
export function renderSignalsView(data,state={}) {
 if(!data)return state.error?`<div class="empty-state"><h2>${trUI("No se pudieron cargar las señales")}</h2><p>${esc(text(state.error,600))}</p><button class="button primary error-retry" data-action="signals-reload">${icon('refresh')}${trUI("Reintentar")}</button></div>`
  :`<div class="loading-state"><span class="loading-ring"></span><h2>${trUI("Cargando señales")}</h2></div>`;
 const panel=state.panel==='manual'?renderManualForm(data,state):'';
 const error=state.error?`<p class="form-error signals-error" role="status">${trUI("No se pudo actualizar:")} ${esc(text(state.error,600))} <button class="text-button" data-action="signals-reload" data-focus-key="signals-reload">${trUI("Reintentar")}</button></p>`:'';
 return `${error}<div class="mesa-signals">${state.compact&&state.clusterDetailOpen?'':renderChanges(state.opportunities)}<aside class="signals-intake" aria-label="${trUI("Captación y gestión de señales")}">${renderRunPanel(data,state)}${panel}</aside>${renderClusters(data,state)}</div>`;
}

// ---- Niche forms ------------------------------------------------------------

const lines=value=>typeof value==='string'?value.split(/\r?\n/).map(line=>line.replace(/\s+/g,' ').trim()).filter(Boolean):[];

/** Values for the niche dialog; a missing niche gives the defaults of a new one. */
export function nicheFormValues(niche) {
 const source=record(niche)?niche:{},joined=key=>texts(source[key],50,200).join('\n');
 return {name:text(source.name,80),description:text(source.description,600),language:source.language==='en'?'en':'es',country:text(source.country,2)||'es',
  githubRepos:joined('githubRepos'),discourseFeeds:joined('discourseFeeds'),appStoreTerms:joined('appStoreTerms'),hnQueries:joined('hnQueries'),stackQueries:joined('stackQueries'),redditQueries:joined('redditQueries'),webQueries:joined('webQueries'),appStoreIds:joined('appStoreIds'),enabled:record(niche)?source.enabled===true:true};
}

/** Turns the dialog fields into the body of POST /api/signals/niches, or a message the owner can act on. */
export function nicheInput(values,id) {
 const source=record(values)?values:{},name=typeof source.name==='string'?source.name.replace(/\s+/g,' ').trim():'';
 if(name.length<2||name.length>80)return {error:trUI('El nombre necesita entre 2 y 80 caracteres.')};
 const description=typeof source.description==='string'?source.description.trim():'';
 if(description.length>600)return {error:trUI('La descripción admite hasta 600 caracteres.')};
 if(source.language!=='es'&&source.language!=='en')return {error:trUI('Elige el idioma del nicho.')};
 const country=typeof source.country==='string'?source.country.trim().toLowerCase():'';
 if(!/^[a-z]{2}$/.test(country))return {error:trUI('El país es un código de dos letras, por ejemplo «es».')};
 const body={...(typeof id==='string'&&id?{id}:{}),name,description,language:source.language,country,enabled:source.enabled===true};
 for(const [key,fieldName,maximum] of [['githubRepos',trUI('Repositorios de GitHub'),4],['discourseFeeds',trUI('Canales de Discourse'),4],['appStoreTerms',trUI('Términos de App Store'),8],['hnQueries',trUI('Consultas de Hacker News'),8],['stackQueries',trUI('Consultas de Stack Exchange'),8],['redditQueries',trUI('Consultas de Reddit'),8],['webQueries',trUI('Consultas web'),8],['appStoreIds',trUI('Identificadores de App Store'),10]]) {
  // A form that does not carry the Reddit or the Stack Exchange field leaves the stored queries alone: the server keeps what is omitted.
  if((key==='redditQueries'||key==='stackQueries'||key==='githubRepos'||key==='discourseFeeds')&&source[key]===undefined)continue;
  const seen=new Map();
  for(const entry of lines(source[key])) {
   if(entry.length<2||entry.length>120)return {error:`${fieldName}${trUI(": cada línea necesita entre 2 y 120 caracteres.")}`};
   if(key==='githubRepos'&&(!/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?\/[a-z0-9_.-]{1,100}$/i.test(entry)||/\/\.+$/.test(entry)))return {error:trUI('Escribe cada repositorio como propietario/proyecto.')};
   if(key==='discourseFeeds'&&!/^https:\/\/[a-z0-9.-]+\/(?:c\/(?:[a-z0-9_-]+\/){1,2}[1-9]\d{0,9}|tag\/[a-z0-9_-]+)\.rss$/i.test(entry))return {error:trUI('Usa el enlace RSS de una categoría o etiqueta de Discourse.')};
   if(key==='appStoreIds'&&!/^\d{5,12}$/.test(entry))return {error:`${fieldName}: «${entry.slice(0,40)}${trUI("» no es un número de app válido.")}`};
   if(key==='stackQueries'&&!stackQueryParts(entry))return {error:`${fieldName}: «${entry.slice(0,40)}${trUI("» no nombra un sitio válido o no tiene qué buscar. El sitio es una sola palabra, sin espacios, y va delante con dos puntos: «webapps: split expenses».")}`};
   if(!seen.has(entry.toLowerCase()))seen.set(entry.toLowerCase(),entry);
  }
  if(seen.size>maximum)return {error:`${fieldName}${trUI(": como máximo")} ${maximum} ${trUI("líneas.")}`};
  body[key]=[...seen.values()];
 }
 return {body};
}

/** Adds one query to a list of a niche; the rest of the niche is left as stored. */
export function queryAddition(niche,field,query) {
 if(!record(niche)||typeof niche.id!=='string'||!niche.id)return {error:trUI('Elige un nicho.')};
 if(typeof field!=='string'||!Object.hasOwn(QUERY_FIELDS,field))return {error:trUI('Elige dónde se usará la consulta.')};
 const value=typeof query==='string'?query.replace(/\s+/g,' ').trim():'';
 if(value.length<2||value.length>120)return {error:trUI('La consulta necesita entre 2 y 120 caracteres.')};
 if(field==='stackQueries'&&!stackQueryParts(value))return {error:trUI('En Stack Exchange, el sitio es una sola palabra, sin espacios, y va delante con dos puntos: «webapps: split expenses». Sin sitio busca en Software Recommendations.')};
 const current=texts(niche[field],50,200);
 if(current.some(item=>item.toLowerCase()===value.toLowerCase()))return {error:trUI('Esa consulta ya está en el nicho.')};
 if(current.length>=8)return {error:`${trUI("El nicho ya tiene 8 entradas en «")}${QUERY_FIELDS[field]}${trUI("». Quita alguna antes de añadir otra.")}`};
 return {body:{id:niche.id,[field]:[...current,value]}};
}
