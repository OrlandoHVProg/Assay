/** Canonical, allowlisted routes shared by metric links and browser navigation. */
export const METRIC_DESTINATIONS=Object.freeze({
 residents:Object.freeze({view:'residents',section:'people'}),
 households:Object.freeze({view:'residents',section:'households'}),
 days:Object.freeze({view:'conversations',section:'days'}),
 opportunities:Object.freeze({view:'opportunities',section:'list'}),
});

// Oportunidades has its list and, over the same filtered list, the review of one card per screen.
const SECTIONS={overview:null,residents:['people','households','council'],conversations:['all','days','talks'],signals:null,niches:null,opportunities:['list','review'],budget:null};
/** The panel opens in Señales: an empty, unknown or malformed route lands there, never in the simulated neighbourhood. */
export const HOME_VIEW='signals';
/** The views of the simulated neighbourhood. Its clock, speed and controls only show in these. */
export const NEIGHBORHOOD_VIEWS=Object.freeze(['overview','residents','conversations']);
const HOME_HREF=`#${HOME_VIEW}`;
const fallback=()=>({view:HOME_VIEW});

const CASE_ID=/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,159}$/;
const CASE_PANES=['signal','research','idea','history'];
export function caseHref(id,pane='signal'){
 return typeof id==='string'&&CASE_ID.test(id)&&CASE_PANES.includes(pane)
  ? '#opportunities/case/'+id+'/'+pane : '#opportunities';
}
export function parseNavigation(hash) {
 if(typeof hash!=='string'||hash.length>256)return fallback();
 let route;
 try{route=decodeURIComponent(hash.startsWith('#')?hash.slice(1):hash);}catch{return fallback();}
 if(!route)return fallback();
 const parts=route.split('/');
 if(parts.length===4&&parts[0]==='opportunities'&&parts[1]==='case'&&CASE_ID.test(parts[2])&&CASE_PANES.includes(parts[3]))
  return {view:'opportunities',section:'list',caseId:parts[2],pane:parts[3]};
 if(parts.length>2||!Object.hasOwn(SECTIONS,parts[0]))return fallback();
 const [view,requested]=parts,allowed=SECTIONS[view];
 if(!allowed)return parts.length===1?{view}:fallback();
 if(requested!==undefined&&!allowed.includes(requested))return fallback();
 return {view,section:requested??allowed[0]};
}

export function navigationHref(view,section) {
 if(typeof view!=='string'||!Object.hasOwn(SECTIONS,view))return HOME_HREF;
 const allowed=SECTIONS[view];
 if(!allowed)return section===undefined?`#${view}`:HOME_HREF;
 if(section!==undefined&&!allowed.includes(section))return HOME_HREF;
 return section===undefined||section===allowed[0]?`#${view}`:`#${view}/${section}`;
}

export function metricHref(metric) {
 if(typeof metric!=='string'||!Object.hasOwn(METRIC_DESTINATIONS,metric))return HOME_HREF;
 const route=METRIC_DESTINATIONS[metric];
 return navigationHref(route.view,route.section);
}

const spanish=new Intl.Collator('es',{numeric:true,sensitivity:'base'});
const compare=(a,b)=>spanish.compare(String(a),String(b))||String(a).localeCompare(String(b),'es');
const scalar=value=>typeof value==='string'?value.trim():typeof value==='number'&&Number.isFinite(value)?String(value):null;
function householdId(value) {
 if(value&&typeof value==='object')return scalar(value.id)||scalar(value.name)||null;
 return scalar(value)||null;
}

/** Missing assignments retain a null ID for the caller to label explicitly. */
export function householdGroups(agents) {
 const groups=new Map();
 for(const member of Array.isArray(agents)?agents:[]) {
  if(!member||typeof member!=='object')continue;
  const id=householdId(member.household);
  if(!groups.has(id))groups.set(id,[]);
  groups.get(id).push(member);
 }
 return [...groups].sort(([a],[b])=>a===null?b===null?0:1:b===null?-1:compare(a,b))
  .map(([id,members])=>({id,members:[...members].sort((a,b)=>compare(a.name??'',b.name??'')||compare(a.id??'',b.id??''))}));
}

function eventTime(event) {
 const value=event?.simTime;
 if(typeof value==='string') {
  const iso=/^(\d{4})-(\d{2})-(\d{2})T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.exec(value);
  if(!iso)return null;
  const [year,month,day]=iso.slice(1,4).map(Number),calendar=new Date(Date.UTC(year,month-1,day));
  if(calendar.getUTCFullYear()!==year||calendar.getUTCMonth()!==month-1||calendar.getUTCDate()!==day)return null;
 }
 const time=typeof value==='number'?value:typeof value==='string'?Date.parse(value):NaN;
 return Number.isFinite(time)&&Number.isFinite(new Date(time).getTime())?time:null;
}

/** Civil dates come exclusively from recorded simulation timestamps, including DST. */
export function dayGroups(events,timeZone='Europe/Madrid') {
 let formatter;
 try{formatter=new Intl.DateTimeFormat('en-CA',{timeZone,year:'numeric',month:'2-digit',day:'2-digit'});}catch{return [];}
 const groups=new Map();
 for(const event of Array.isArray(events)?events:[]) {
  const time=eventTime(event);if(time===null)continue;
  const parts=Object.fromEntries(formatter.formatToParts(time).map(part=>[part.type,part.value]));
  const date=`${parts.year}-${parts.month}-${parts.day}`;
  if(!groups.has(date))groups.set(date,[]);
  groups.get(date).push({event,time});
 }
 return [...groups].sort(([a],[b])=>b.localeCompare(a)).map(([date,entries])=>({date,
  events:entries.sort((a,b)=>b.time-a.time||compare(a.event.id??'',b.event.id??'')).map(entry=>entry.event),
 }));
}
