import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { assessEvidence, renderPotential } from '../public/potential.js';
import { capturePlan, independentOrigins, nicheInput, normalizeSignals, runPlan } from '../public/signals-view.js';
import { linkedEvidenceOrigins, rankAutoResearchSignals, taskEvidenceSelection } from '../src/opportunities.ts';
import { SignalStore } from '../src/signals/store.ts';
import { contrastVersion, observationPatch } from '../src/contrast.ts';
import { projectWorld } from '../src/panel-state.ts';
import { buildResearchRequest } from '../src/research.ts';
import { manualItem } from '../src/signals/sources.ts';

const now = Date.UTC(2026,11,12), day = 86_400_000;
const quote = 'Cada viernes tengo que trasladar las horas del turno de tarde a la hoja de cálculo y volver a copiarlas para enviar el parte.';
const item = (id: string, days = 1, props = {}) => ({ id, source:'manual', quote:quote+id, originKey:id,
  publishedAt:now-days*day, verification:'verbatim', kind:'request', url:'https://example.test/a/'+id, ...props });
const card = {id:'turnos', title:'Preparar los turnos', status:'candidate', provenance:{realSignal:true},
  signalEvidence:[item('a'),item('b'),item('c')], reviewHistory:[], evidenceIds:[]};

test('recuento comercial y ventanas por origen enlazado, sin generar frecuencia, pago ni fechas', () => {
  const quotes = [
    item('a',90),item('b',91,{kind:'workaround',originKey:'a'}),item('c',365,{source:'app_store'}),
    item('d',731,{kind:'complaint',workaround:'Una libreta'}),item('e',-1),item('f',1,{url:'javascript:bad()'}),
    item('g',1,{publishedAt:undefined}),item('h',1,{verification:'rejected'}),
  ];
  const stats = assessEvidence(quotes,now);
  assert.deepEqual(stats.windows,[[90,1],[180,1],[365,2],[730,2]]);
  assert.equal(independentOrigins(stats.demand),3);
  assert.equal(stats.frequency.length,0);
  assert.equal(stats.possible.length,1);
  const html = renderPotential(card, quotes, {now});
  assert.match(html,/Sin pago acreditado/);
  assert.match(html,/Apaño por verificar/);
  assert.doesNotMatch(html,/javascript:bad/);
});

test('la republicación web enlazada no sirve como tercer testimonio en ficha, selector o aprobación', () => {
  const quotes = ['a','b','c'].map(id=>item(id,1,{source:'web_scout',quote:'   '+quote+'  '}));
  assert.equal(linkedEvidenceOrigins({signalEvidence:quotes}),1);
  assert.equal(independentOrigins(quotes),1);
  assert.equal(taskEvidenceSelection({signalEvidence:quotes},['a','b','c']),null);
  const native = quotes.map(q=>({...q,source:'app_store'}));
  assert.equal(independentOrigins(native),3);
});

test('la corroboración reciente desempata dentro de la prioridad sin rejuvenecer testimonios por su captura', () => {
  const old = {...card,id:'old',signalEvidence:[item('a',820),item('b',900),item('c',940),item('d',10)]};
  const undated = {...card,id:'web',signalEvidence:card.signalEvidence.map(q=>({...q,publishedAt:undefined}))};
  const historical = structuredClone(old);
  const ranked = rankAutoResearchSignals([old,undated,card],undefined,c=>c===old?4:1,now);
  assert.deepEqual(ranked.map(c=>c.id),['turnos','old','web']);
  // The latest group can be outside the 30 quotes on a card. Prefer the full windows when supplied.
  const complete = rankAutoResearchSignals([old,card],undefined,c=>c===old?4:1,now,
    c=>c===old?[[90,3],[180,3],[365,3],[730,3]]:undefined);
  assert.deepEqual(complete.map(c=>c.id),['old','turnos']);
  assert.deepEqual(old,historical);
});

test('el uso de canales públicos requiere selección y configuración en los nichos elegidos', () => {
  const sources={github_issues:{available:true},discourse:{available:true}};
  const data=normalizeSignals({sources,niches:[{id:'uno',enabled:true,githubRepos:['org/calendar']},
    {id:'dos',enabled:true,discourseFeeds:['https://meta.discourse.org/tag/support.rss']}],claude:{available:true}});
  assert.deepEqual(runPlan(data).body.sources,[]);
  const daily=normalizeSignals({sources:{...sources,hacker_news:{available:true}},niches:[{id:'uno',enabled:true}],
    claude:{available:true},scheduleSources:['hacker_news','github_issues']});
  const repeat=capturePlan(daily,{},true);
  assert.equal(repeat.blockedReason,null);
  assert.deepEqual(repeat.body.sources,daily.scheduleSources);
  assert.deepEqual(runPlan(data,{sources:Object.keys(sources),nicheIds:['uno']}).body.sources,['github_issues']);
  assert.match(runPlan(data,{sources:['github_issues'],nicheIds:['dos']}).blockedReason,/Añade repositorios/);
  const values = {name:'Turnos',language:'es',country:'es'};
  assert.match(nicheInput({...values,githubRepos:'https://example.test/private'},null).error,/propietario/);
  assert.match(nicheInput({...values,discourseFeeds:'file:///pagina.rss'},null).error,/RSS/);
});

test('el pago exige confirmación y sus notas privadas salen solo en el detalle y el historial local', () => {
  const body = {version:contrastVersion(card as any),dimension:'payment',outcome:'positive',quoteId:'a',note:'Nota de pago privada <script>'};
  const save = (extra: object) => observationPatch(card as any,'finding',{...body,...extra},now);
  assert.throws(()=>save({}),/transacción/);
  assert.throws(()=>save({paid:'yes',quoteId:'nunca'}),/cita/);
  const changed = {...card,...save({paid:'yes'})};
  assert.throws(()=>observationPatch(changed as any,'finding',{...body,paid:'yes'},now),/cambió/);
  const html=renderPotential(changed,card.signalEvidence,{now});
  assert.match(html,/Nota de pago privada &lt;script&gt;/);
  assert.doesNotMatch(renderPotential({...changed,researchRevision:'nueva'},card.signalEvidence,{now}),/Nota de pago/);
  const summary=projectWorld({opportunities:[changed],agents:[]} as any,'opportunities');
  assert.doesNotMatch(JSON.stringify(summary)+JSON.stringify(buildResearchRequest(changed,[],[])),/Nota de pago/);
});

test('el almacén conserva la intersección de petición y apaño sin sumar dos veces y calcula antigüedad de todo el grupo', t => {
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const store=new SignalStore(db,{now:()=>now});
  const nicheId=store.saveNiche({id:'turnos',name:'Turnos',language:'es',country:'es'}).id;
  const group=store.upsertCluster({nicheId,semanticKey:'parte',title:'El parte semanal',problem:'Hay que rehacer los partes.'}).cluster;
  const input = [1,2,3].map(i=>({...manualItem({nicheId,text:quote+i,url:'https://example.test/parte/'+i},now),publishedAt:now-i*day,originKey:i<3?'manual:same':'manual:other'}));
  const signals=store.insertSignals(store.insertRawItems(input).inserted.map((entry,i)=>({
    itemId:entry.id,quote:entry.text,kind:i===0?'request' as const:'workaround' as const,problem:'Rehacer los partes',currentTool:'',
    who:'',workaround:'Papel',intensity:3 as const,frequency:'weekly' as const,failureMode:'',verification:'verbatim' as const,
  })));
  store.assignSignals(group.id,signals.map(s=>s.id));
  const detail=store.clusterDetail(group.id,1)!;
  assert.equal(detail.signals.length,1);
  assert.deepEqual([detail.requestCount,detail.workaroundCount,detail.demandCount],[1,2,2]);
  assert.equal(detail.recency?.dated,3); // Three dated quotes, two independent origins.
  assert.deepEqual(detail.recency?.windows,[[90,2],[180,2],[365,2],[730,2]]);
  assert.deepEqual(store.sourceSample()[0],{source:'manual',analysed:3,dated:3,origins:2,recent:2,cross:0,cards:[]});
});
