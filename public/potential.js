import { publicationWindows, distinctOrigins, interviewRound, conflictingTest } from './validation.js';
import { icon } from './icons.js';
import { caseHref } from './navigation.js';

export const dimensions = {
  cost:'Coste actual', payment:'Pago observado', access:'Acceso técnico',
  distribution:'Captación de usuarios', solo:'Desarrollo y soporte',
};
export const findings = { positive:'A favor', negative:'En contra', uncertain:'Por comprobar' };
const esc = value => String(value ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rows = value => Array.isArray(value) ? value.filter(Boolean) : [];
const origins = items => {
  const count = distinctOrigins(items);
  return count + (count === 1 ? ' origen' : ' orígenes');
};
const channels = { app_store:'App Store', github_issues:'GitHub Issues', discourse:'Discourse', hacker_news:'Hacker News',
  manual:'Aporte manual', reddit:'Reddit', web_scout:'Web', stack_exchange:'Stack Exchange' };
const linked = item => {
  const url = typeof item.url === 'string' && URL.parse(item.url);
  return url && ['http:','https:'].includes(url.protocol) && !url.username && !url.password;
};


export function assessEvidence(quotes, now = Date.now()) {
  const items = rows(quotes).filter(item => item.originKey && item.quote && linked(item)
    && ['verbatim','cited'].includes(item.verification));
  const requests = items.filter(item => item.kind === 'request' && item.source !== 'app_store');
  const workarounds = items.filter(item => item.kind === 'workaround');
  return {
    items, ...publicationWindows(items, now),
    channels:[...new Set(items.map(item=>channels[item.source]).filter(Boolean))],
    frequent:items.filter(item=>['daily','weekly','monthly'].includes(item.frequency)),
    frequency:items.filter(item=>['daily','weekly','monthly','occasional'].includes(item.frequency)),
    intense:items.filter(item=>item.intensity>=4 && item.intensity<=5),
    scored:items.filter(item=>item.intensity>=1 && item.intensity<=5),
    requests, workarounds, demand:[...requests,...workarounds],
    possible:items.filter(item=>item.kind!=='workaround' && typeof item.workaround==='string' && item.workaround.trim()),
    expense:items.filter(item=>/(?:\d+(?:[.,]\d+)?\s*(?:minutos?|minutes?|hours?|horas?|€|\$|usd|eur)|[$€]\s*\d+)/iu.test(item.quote)),
  };
}

function relatedCases(card, cards) {
  const linkedIds = new Set(rows(card.relatedIds));
  const words = text => new Set(String(text||'').toLowerCase().normalize('NFD').replace(/\p{M}/gu,'')
    .split(/[^\p{L}]+/u).filter(w=>w.length>=5 && !['puede','poder','hacer','desde','cuando','entre','sobre','herramienta','aplicacion','forma','tienen','tengo'].includes(w)));
  const terms = words(card.title);
  return rows(cards).filter(item=>item.id!==card.id && item.title && item.provenance?.realSignal)
    .map(item=>{
      const state = item.status==='dismissed'?'Descartada':item.waitingCondition||item.lastTest==='waiting'?'En espera'
        :item.conflict?'En revisión':item.round?.completed===5?'Cinco conversaciones':null;
      const match = linkedIds.has(item.id)||card.nicheId && item.nicheId===card.nicheId && [...words(item.title)].filter(w=>terms.has(w)).length>=2;
      if(!state || !match)return '';
      return `<li>${state} · <a data-view="opportunities" data-open-opportunity="${esc(item.id)}" href="${caseHref(item.id,'history')}">${esc(item.title)}</a></li>`;
    }).filter(Boolean).slice(0,3).join('');
}

/** Local, evidence-first reading. Unknowns stay unknown. Never request context for unopened rows. */
export function renderPotential(card, quotes, {now=Date.now(), total=quotes.length, cards=[], canEdit=false} = {}) {
  if(card.summaryOnly || !quotes.length)return '';
  const p = assessEvidence(quotes,now), key = 'potential:'+esc(card.id);
  const report = !card.reviewRequired && card.research?.assessment==='supported' ? card.research : null;
  const round = card.approved && interviewRound(card).summary;
  const observation = dimension => rows(card.findings).findLast(item=>item.dimension===dimension
    && item.researchRevision===card.researchRevision && item.evidenceIds?.length===quotes.length
    && item.evidenceIds.every(id=>quotes.some(q=>q.id===id)));
  const prior = relatedCases(card,cards);
  const partial=total>quotes.length;
  const windows=card.recency?.windows??p.windows;
  const recent=windows.find(([days])=>days===365)?.[1]??0;
  const dated=card.recency ? card.recency.dated>0 : p.dated.length>0;
  const age=dated ? recent + (recent===1?' origen en un año':' orígenes en un año') : 'Sin fechas de publicación';
  const demand=card.demandCount??distinctOrigins(p.demand);
  const needs = card.solver==='owner_only'?'Comprueba si un tercero puede intervenir sin depender del proveedor.'
    : conflictingTest(card)?'Compara el plan, la plataforma y el criterio de tu prueba con los del informe.'
    : observation('access')?.outcome==='negative'?'Reproduce el bloqueo de acceso antes de invertir en la solución.'
    : (card.independentOrigins??distinctOrigins(p.items))<3?'Busca otra persona que se atasque en el mismo paso.'
    : recent<3?'Comprueba si el fallo se repite en la versión actual.'
    : !demand?'Pide que te enseñen cómo resuelven hoy la tarea.'
    : !report?'Ensaya la misma tarea en una herramienta existente.'
    : report.recommendation==='resolved'?'Prueba si la alternativa cubre también las excepciones.'
    : !observation('cost')?'Mide cuánto tiempo o dinero cuesta una repetición.'
    : !observation('payment')?'Ofrece una prueba con precio y registra la respuesta.'
    : 'Compara el resultado de la prueba con el proceso actual.';
  const proof = list => {
    if(!list.length)return '';
    const sample = list[0];
    const n = quotes.indexOf(sample)+1;
    return `<a class="potential-source" href="${esc(sample.url)}" target="_blank" rel="noopener noreferrer" aria-label="Abrir fuente de la cita ${n} en otra pestaña">Cita ${n}${icon('external')}</a>`;
  };
  const line = (name, value, sample=[])=>`<div><dt>${esc(name)}</dt><dd>${esc(value)} ${proof(sample)}</dd></div>`;
  const finding = (dimension, fallback, sample=[])=>{
    const item=observation(dimension);
    if(!item)return line(dimensions[dimension],fallback,sample);
    return line(dimensions[dimension],`${findings[item.outcome]} · ${item.note}`,quotes.filter(q=>q.id===item.quoteId&&linked(q)));
  };
  const missingDates = card.recency?.unknown??(p.items.length-p.dated.length);
  const test = card.contrastTests?.findLast?.(item=>item.researchRevision===card.researchRevision && item.sameTask && item.outcome!=='waiting');
  const criterion = report?.decisiveEvidence?.criterion;
  const coverage = report ? (report.recommendation==='resolved'?'Cobertura documentada':'Carencia documentada') + (criterion?' · '+criterion:'')
    : card.research?'Informe sin veredicto vigente':card.opportunityId?'Ver informe en la oportunidad':'Sin investigar';
  const hints = p.possible.length ? line('Apaño por verificar','El análisis menciona otro método. Revisa la cita antes de contarlo.',p.possible) : '';
  return `<details class="fold potential" data-evidence="${key}">
    <summary data-focus-key="${key}"><span>Potencial de producto<small>${age} · ${demand?demand+(demand===1?' origen':' orígenes')+' con petición o apaño':'Sin petición ni apaño'}</small></span>${icon('chevron')}</summary>
    <div class="potential-body"><p class="potential-next">${esc(needs)}</p>
    ${partial?`<p class="source-note">${card.recency?'Antigüedad y demanda de todo el problema. ':''}Detalle de ${quotes.length} de ${total} citas.</p>`:''}
    <h4>Qué sabemos del problema</h4>
    <dl>${line('Procedencia',p.channels.join(' · ')||'Sin origen enlazado')}
    ${line('Intensidad',!p.scored.length?'Sin estimación':p.intense.length?origins(p.intense)+' con una estimación de 4 o 5 sobre 5':'Ninguna cita con intensidad alta',p.intense)}
    ${line('Frecuencia',p.frequency.length?origins(p.frequent)+' con repetición al menos mensual':'No consta',p.frequent)}
    ${line('Demanda',demand?demand+(demand===1?' origen':' orígenes')+' entre peticiones y apaños':'Sin petición independiente ni apaño registrado',p.demand)}
    ${hints}
    ${finding('cost',p.expense.length?'Hay cifras en la cita. Comprueba qué miden.':'Sin medir',p.expense)}
    ${finding('payment','Sin pago acreditado')}
    ${round?.completed?line('Entrevistas',round.accepted+' compromisos en '+round.completed+' conversaciones. El interés no acredita pago.') : ''}
    </dl><h4>Antigüedad de las publicaciones</h4>
    ${dated?`<dl class="age-window">${windows.map(([days,n])=>line(days+' días',n)).join('')}</dl>
    <p class="source-note">Orígenes distintos en cada intervalo hasta hoy. ${missingDates?missingDates+(missingDates===1?' cita sin fecha queda fuera.':' citas sin fecha quedan fuera.'):''} Las ventanas se solapan.</p>`
    :'<p>Sin fechas conocidas. La fecha de descarga no indica cuándo se produjo el problema.</p>'}
    <h4>Qué hace viable la solución</h4>
    <dl>${line('Alternativas',coverage)}
    ${test?line('Prueba manual',test.tool+' · '+({gap:'Queda una carencia',covered:'Cubre la tarea'}[test.outcome]||'Sin concluir')):''}
    ${finding('access',card.solver==='owner_only'?'Depende del propietario':card.solver==='third_party'?'Un tercero podría resolverlo. Falta probar el acceso.':'Por comprobar')}
    ${finding('distribution','Falta comprobar cómo llegar al usuario')}
    ${finding('solo','Sin estimación para una sola persona')}</dl>
    ${prior?`<h4>Antecedentes que revisar</h4><ul>${prior}</ul>`:''}
    ${canEdit?`<button type="button" class="button small" data-contrast-open="finding" data-focus-key="finding:${esc(card.id)}" data-references="${esc(JSON.stringify(quotes.map((q,i)=>[q.id,(i+1)+' · '+q.quote.slice(0,82)])))}" aria-haspopup="dialog">Registrar evidencia de producto</button>`:''}
    </div></details>`;
}
