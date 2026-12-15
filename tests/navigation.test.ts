import test from 'node:test';
import assert from 'node:assert/strict';
import {METRIC_DESTINATIONS,HOME_VIEW,NEIGHBORHOOD_VIEWS,metricHref,navigationHref,parseNavigation,householdGroups,dayGroups} from '../public/navigation.js';
import {createWorld} from '../src/simulation/seed.ts';

test('each metric links to its concrete allowlisted destination',()=>{
 assert.deepEqual(METRIC_DESTINATIONS,{residents:{view:'residents',section:'people'},households:{view:'residents',section:'households'},days:{view:'conversations',section:'days'},opportunities:{view:'opportunities',section:'list'}});
 assert.equal(metricHref('residents'),'#residents');assert.equal(metricHref('households'),'#residents/households');
 assert.equal(metricHref('days'),'#conversations/days');assert.equal(metricHref('opportunities'),'#opportunities');
 for(const [metric,route]of Object.entries(METRIC_DESTINATIONS))assert.deepEqual(parseNavigation(metricHref(metric)),route);
});

test('canonical routes decode direct links and restore different sections through browser history',()=>{
 const history=['#overview','#residents','#residents/households','#conversations/days','#budget','#residents/council'];
 const expected=[{view:'overview'},{view:'residents',section:'people'},{view:'residents',section:'households'},{view:'conversations',section:'days'},{view:'budget'},{view:'residents',section:'council'}];
 assert.deepEqual(history.map(parseNavigation),expected);
 assert.deepEqual([...history].reverse().map(parseNavigation),[...expected].reverse());
 assert.deepEqual(parseNavigation('#%72esidents%2Fhouseholds'),{view:'residents',section:'households'});
 assert.equal(navigationHref('residents','people'),'#residents');assert.equal(navigationHref('conversations','all'),'#conversations');
 assert.equal(navigationHref('residents','council'),'#residents/council');
 assert.equal(navigationHref('conversations','talks'),'#conversations/talks');
 assert.deepEqual(parseNavigation('#conversations/talks'),{view:'conversations',section:'talks'});
});

test('Oportunidades tiene su lista y, como ruta propia, la revisión de una ficha por pantalla',()=>{
 assert.deepEqual(parseNavigation('#opportunities'),{view:'opportunities',section:'list'});
 assert.deepEqual(parseNavigation('#opportunities/review'),{view:'opportunities',section:'review'});
 assert.deepEqual(parseNavigation('#%6Fpportunities%2Freview'),{view:'opportunities',section:'review'});
 assert.equal(navigationHref('opportunities'),'#opportunities');assert.equal(navigationHref('opportunities','list'),'#opportunities');
 assert.equal(navigationHref('opportunities','review'),'#opportunities/review');
 // A section nobody defined is not a way into the review: it lands in Señales like any other unknown route.
 for(const hash of ['#opportunities/revision','#opportunities/review/3','#opportunities/','#opportunities/people'])assert.deepEqual(parseNavigation(hash),{view:'signals'},hash);
 assert.equal(navigationHref('opportunities','people'),'#signals');
});

test('Señales es una ruta permitida sin secciones y no altera los destinos de las métricas',()=>{
 assert.deepEqual(parseNavigation('#signals'),{view:'signals'});
 assert.deepEqual(parseNavigation('#%73ignals'),{view:'signals'});
 assert.equal(navigationHref('signals'),'#signals');
 for(const hash of ['#signals/','#signals/clusters','#signals/all','#Signals','#signals?run=1','#signals/../budget','#señales'])assert.deepEqual(parseNavigation(hash),{view:'signals'});
 assert.equal(navigationHref('signals','clusters'),'#signals');assert.equal(navigationHref('signals','people'),'#signals');
 assert.equal(metricHref('signals'),'#signals');
 assert.deepEqual(Object.keys(METRIC_DESTINATIONS),['residents','households','days','opportunities']);
 // Every destination of the sidebar round-trips through its own link.
 for(const view of ['overview','residents','conversations','signals','opportunities','budget'])assert.equal(parseNavigation(navigationHref(view)).view,view);
});

test('unknown or malicious routes never become view names or selectors',()=>{
 for(const hash of ['#unknown','#residents/unknown','#budget/days','#residents/households/extra','#residents/','#residents?x=1','#%E0%A4%A','#residents/%23view-content','#javascript:alert(1)','#constructor','#__proto__',`#${'x'.repeat(300)}`,null])assert.deepEqual(parseNavigation(hash),{view:'signals'});
 for(const metric of ['__proto__','constructor','unknown',null])assert.equal(metricHref(metric),'#signals');
 assert.equal(navigationHref('residents','[data-secret]'),'#signals');assert.equal(navigationHref('unknown'),'#signals');
 assert.equal(navigationHref('budget','days'),'#signals');assert.deepEqual(parseNavigation(''),{view:'signals'});
});

test('el panel abre en Señales: la ruta vacía y cualquier ruta inválida van ahí, y el barrio queda como grupo aparte',()=>{
 assert.equal(HOME_VIEW,'signals');
 for(const hash of ['','#','#/',undefined,42,{},'#overview/extra','#barrio'])assert.deepEqual(parseNavigation(hash as any),{view:HOME_VIEW});
 // The neighbourhood is still reachable by its own routes; only the default changed.
 assert.deepEqual(parseNavigation('#overview'),{view:'overview'});
 assert.deepEqual([...NEIGHBORHOOD_VIEWS],['overview','residents','conversations']);
 assert.ok(Object.isFrozen(NEIGHBORHOOD_VIEWS));
 for(const view of NEIGHBORHOOD_VIEWS)assert.equal(parseNavigation(navigationHref(view)).view,view);
 for(const view of ['signals','opportunities','budget'])assert.ok(!NEIGHBORHOOD_VIEWS.includes(view));
});

test('the real seed produces seven household groups and preserves all sixteen residents',()=>{
 const world=createWorld(0),before=JSON.stringify(world.agents);
 const groups=householdGroups(world.agents);
 assert.deepEqual(groups.map(group=>group.id),['A','B','C','D','E','F','G']);
 assert.equal(groups.reduce((sum,group)=>sum+group.members.length,0),16);
 assert.equal(new Set(groups.flatMap(group=>group.members.map(member=>member.id))).size,16);
 assert.equal(JSON.stringify(world.agents),before);
});

test('households use recorded IDs and Spanish natural order without inventing assignments',()=>{
 const agents=[{id:'c',name:'Zoe',household:{id:'Hogar 10',name:'Do not substitute this label'}},{id:'b',name:'Álvaro',household:'Hogar 2'},{id:'a',name:'Ana',household:{id:'Hogar 2'}},{id:'none',name:'Sin dato'},{id:'blank',name:'Vacío',household:' '},{id:'named',name:'Nombre',household:{name:'Casa aportada'}}];
 const before=JSON.stringify(agents),groups=householdGroups(agents);
 assert.deepEqual(groups.map(group=>group.id),['Casa aportada','Hogar 2','Hogar 10',null]);
 assert.deepEqual(groups.find(group=>group.id==='Hogar 2')!.members.map(member=>member.id),['b','a']);
 assert.deepEqual(householdGroups([...agents].reverse()),groups);assert.equal(JSON.stringify(agents),before);
 assert.equal(groups.find(group=>group.id===null)!.members.length,2);
 assert.deepEqual(householdGroups(null),[]);
});

test('recorded timestamps group by Madrid civil date and sort newest events first',()=>{
 const events=[{id:'early',simTime:Date.parse('2026-11-10T22:30:00Z')},{id:'late',simTime:Date.parse('2026-11-10T23:30:00Z')},{id:'latest',simTime:'2026-11-11T10:00:00+01:00'}];
 const before=JSON.stringify(events),groups=dayGroups(events);
 assert.deepEqual(groups.map(group=>group.date),['2026-11-11','2026-11-10']);
 assert.deepEqual(groups[0].events.map(event=>event.id),['latest','late']);assert.equal(JSON.stringify(events),before);
 assert.deepEqual(dayGroups(events,'UTC').map(group=>group.date),['2026-11-11','2026-11-10']);
 assert.equal(dayGroups([events[1]],'UTC')[0].date,'2026-11-10');
});

test('spring and autumn clock changes retain the correct civil day and actual event order',()=>{
 const events=[
  {id:'spring-midnight',simTime:'2026-03-28T23:30:00Z'},
  {id:'spring-before',simTime:'2026-03-29T00:30:00Z'},
  {id:'spring-after',simTime:'2026-03-29T01:30:00Z'},
  {id:'autumn-first',simTime:'2026-10-25T00:30:00Z'},
  {id:'autumn-second',simTime:'2026-10-25T01:30:00Z'},
 ];
 const groups=dayGroups(events);
 assert.deepEqual(groups.map(group=>group.date),['2026-10-25','2026-03-29']);
 assert.deepEqual(groups[0].events.map(event=>event.id),['autumn-second','autumn-first']);
 assert.deepEqual(groups[1].events.map(event=>event.id),['spring-after','spring-before','spring-midnight']);
});

test('invalid timestamps do not fabricate days or borrow the current date',()=>{
 const events=[{id:'missing'},{id:'null',simTime:null},{id:'bad',simTime:'not-a-date'},{id:'impossible-day',simTime:'2026-02-30T10:00:00Z'},{id:'no-zone',simTime:'2026-11-11T10:00:00'},{id:'infinite',simTime:Infinity},{id:'outside',simTime:1e20}];
 assert.deepEqual(dayGroups(events),[]);assert.deepEqual(dayGroups(null),[]);assert.deepEqual(dayGroups([{simTime:0}],'invalid/timezone'),[]);
 assert.equal(dayGroups([{id:'epoch',simTime:0}],'UTC')[0].date,'1970-01-01');
});
