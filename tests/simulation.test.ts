import test from 'node:test';
import assert from 'node:assert/strict';
import { CLAUDE_DECISION_COOLDOWN_MS, SettledDecisionFormatError, SimulationEngine } from '../src/simulation/engine.ts';
import { environmentAt, environmentTransitions, minutesUntilCivilTime } from '../src/simulation/environment.ts';
import type { ExternalActionResult, WorldState } from '../src/simulation/types.ts';

class MemoryStorage {
  value: unknown = null;
  loadWorld<T>(): T | null { return this.value === null ? null : structuredClone(this.value) as T; }
  saveWorld(value: unknown): void { this.value = structuredClone(value); }
}
function fixture() {
  let now = 1_000_000;
  const storage = new MemoryStorage();
  const engine = new SimulationEngine(storage, { now: () => now });
  return { engine, storage, advance: (ms: number) => { now += ms; return now; }, now: () => now };
}

/** Counterevidence tests start with an explicitly reviewed narrative case, not a failure counter. */
async function narrativeCase(engine:SimulationEngine,key:string,evidenceIds:string[],agentIds:string[]) {
  const reflections=[];
  for(let index=0;index<2;index++) {
    const event=await engine.act(agentIds[0],{kind:'reflect',minutes:1,content:index?'Quiero comprobar qué alternativas ya me sirven.':'Me está costando organizar este asunto cotidiano.'},`case-reflection-${key}-${index}`);
    reflections.push(event.id);
    await engine.mutate(world=>{const actor=world.agents.find(a=>a.id===agentIds[0])!;actor.busyUntil=world.simTime;actor.activeAction=null;});
  }
  await engine.mutate(world=>world.opportunities.push({id:`narrative-case-${key}`,title:'Hipótesis para contrastar desde experiencias',problem:'Caso sintético revisado, pendiente de comprobar alternativas y demanda humana.',status:'candidate',agentIds,evidenceIds:[...evidenceIds,...reflections],createdAt:world.simTime,updatedAt:world.simTime,confidenceLabel:'Hipótesis sintética',synthetic:true,issueKey:key,semanticKey:`reviewed-case-${key}`,limitations:['No valida demanda humana.'],counterEvidenceIds:[]}));
}

test('seed contains sixteen fictional residents, seven households and no market validation', () => {
  const {engine} = fixture(); const world = engine.getState();
  assert.equal(world.agents.length, 16);
  assert.equal(new Set(world.agents.map(a => a.household)).size, 7);
  assert.equal(world.city, 'Puerto Claro'); assert.equal(world.mode, 'local');
  assert.equal(world.speed, 6); assert.equal(world.status, 'running');
  assert.equal(world.opportunities.length, 0);
  assert(world.events.every(e => e.source === 'initial'));
  assert(world.agents.every(a => a.memories.every(m => world.events.some(e => e.id === m.eventId))));
});

test('clock speed affects future time only and retains history across pause and resume', async () => {
  const {engine, advance} = fixture(); const start = engine.getState().simTime;
  await engine.tick(advance(1000));
  assert.equal(engine.getState().simTime, start + 6000);
  const events = engine.getState().events.map(e => e.id);
  engine.control({action:'speed', speed:12});
  await engine.tick(advance(1000));
  assert.equal(engine.getState().simTime, start + 18000);
  assert(events.every(id => engine.getState().events.some(e => e.id === id)));
  engine.control({action:'pause'}); await engine.tick(advance(3000));
  assert.equal(engine.getState().simTime, start + 18000);
  engine.control({action:'resume'}); await engine.tick(advance(1000));
  assert.equal(engine.getState().simTime, start + 30000);
});

test('sleep gaps do not invent life and restart establishes a new wall clock baseline', async () => {
  const f = fixture(); const initial = f.engine.getState().simTime;
  await f.engine.tick(f.advance(16_000));
  assert.equal(f.engine.getState().simTime, initial);
  assert.equal(f.engine.getState().status, 'paused');
  f.engine.control({action:'resume'});
  await f.engine.tick(f.advance(1000));
  const saved = f.engine.getState();
  const reopened = new SimulationEngine(f.storage, {now: () => f.now() + 999_999});
  assert.deepEqual(reopened.getState(), saved);
  await reopened.tick(f.now() + 1_000_999);
  assert.equal(reopened.getState().simTime, saved.simTime + 6000);
});

test('invalid actions cannot create money, teleport or spend unavailable resources', async () => {
  const {engine} = fixture(); const before = engine.getState().agents.find(a => a.id === 'lucia')!;
  const result = await engine.act('lucia', {kind:'shop',minutes:15,payload:{toolId:'shopping',operation:'buy',name:'Silla',quantity:1,priceCents:before.moneyCents+1}}, 'expensive');
  assert.equal(result.outcome, 'rejected');
  const after = engine.getState().agents.find(a => a.id === 'lucia')!;
  assert.equal(after.moneyCents,before.moneyCents); assert.equal(after.location,before.location);
  const bad = await engine.act('lucia', {kind:'travel',minutes:10,destination:'moon'}, 'teleport');
  assert.equal(bad.outcome, 'rejected');
  assert.equal(engine.getState().agents.find(a=>a.id==='lucia')!.location,before.location);
});

test('work is offered only at the assigned place during the shift and within its remaining minutes', async () => {
  const { engine } = fixture();
  const setInes = (utc: string, location: string, energy = 70) => engine.mutate(world => {
    world.simTime = Date.parse(utc);
    const ines = world.agents.find(resident => resident.id === 'ines')!;
    ines.location = location;
    ines.energy = energy;
    ines.busyUntil = world.simTime;
  });
  const offeredWork = () => (engine.getObservation('ines').actionsAvailable as { kind: string }[])
    .find(action => action.kind === 'work');
  const work = (minutes: number, id: string) => engine.act('ines', { kind: 'work', minutes }, id);
  const scheduleError = 'El trabajo necesita el lugar y el horario propios de esta ocupación.';

  await setInes('2026-11-12T06:45:00Z', 'cowork'); // 07:45 in Madrid, before the 09:00 shift.
  assert.equal(offeredWork(), undefined);
  assert.equal((await work(10, 'before-shift')).description, scheduleError);

  await setInes('2026-11-12T09:00:00Z', 'hogar-f');
  assert.equal(offeredWork(), undefined);
  assert.equal((await work(10, 'wrong-workplace')).description, scheduleError);

  await setInes('2026-11-12T09:00:00Z', 'cowork', 14);
  assert.equal(offeredWork(), undefined);
  assert.equal((await work(10, 'work-without-energy')).issueKey, 'energy');

  await setInes('2026-11-12T09:00:00Z', 'cowork');
  assert.deepEqual(offeredWork(), { kind: 'work', minutes: '1..120', maxMinutes: 120 });

  await setInes('2026-11-14T09:00:00Z', 'cowork'); // Saturday.
  assert.equal(offeredWork(), undefined);

  await setInes('2026-11-16T14:35:00Z', 'cowork'); // 15:35 in Madrid, 25 minutes until closing time for this shift.
  assert.deepEqual(offeredWork(), { kind: 'work', minutes: '1..25', maxMinutes: 25 });
  assert.equal((await work(26, 'past-shift-end')).description, scheduleError);
  assert.equal((await work(25, 'fits-shift')).outcome, 'applied');
  assert.equal(offeredWork(), undefined);
});

test('el ocio de un interés se dice en gerundio, una frase propia con sus palabras, y nunca la clave cruda de un interés', async () => {
  const { engine } = fixture();
  const leisure = async (id: string, content: string | undefined, key: string) => {
    await engine.mutate(world => { const resident = world.agents.find(item => item.id === id)!; resident.busyUntil = world.simTime; resident.activeAction = null; resident.energy = 80; });
    const event = await engine.act(id, { kind: 'leisure', minutes: 30, ...(content === undefined ? {} : { content }) }, key);
    assert.equal(event.outcome, 'applied');
    return { activity: engine.getState().agents.find(item => item.id === id)!.activity, description: event.description };
  };
  // Without content, the first interest: «carrera» is someone going for a run, never the word «carrera».
  const hugo = engine.getState().agents.find(resident => resident.id === 'hugo')!;
  assert.equal(hugo.interests[0], 'carrera');
  assert.deepEqual(await leisure('hugo', undefined, 'run-plain'), { activity: 'Saliendo a correr', description: `${hugo.name} dedica 30 minutos a correr.` });
  // The interest named as content reads the same; a known option keeps its words, in the gerund for the activity.
  assert.equal((await leisure('hugo', 'Carrera', 'run-named')).activity, 'Saliendo a correr');
  const nora = await leisure('nora', 'Cuidar las plantas', 'plants');
  assert.deepEqual(nora, { activity: 'Cuidando las plantas', description: `${engine.getState().agents.find(item => item.id === 'nora')!.name} dedica 30 minutos a cuidar las plantas.` });
  // A resident's own sentence is never a key: it keeps its words in the log, as written, and in the activity, without
  // the closing period, so two different plans never read as the same leisure repeated.
  const sergio = await leisure('sergio', 'Revisar la bicicleta en casa antes del taller.', 'own-words');
  assert.equal(sergio.activity, 'Revisar la bicicleta en casa antes del taller');
  assert.match(sergio.description, /dedica 30 minutos a «Revisar la bicicleta en casa antes del taller\.»/);
  assert.equal((await leisure('diego', 'me quedo un rato mirando el cielo.', 'sky')).activity, 'Me quedo un rato mirando el cielo');
  const long = (await leisure('nora', `Ordenar ${'la caja de semillas '.repeat(6)}`, 'long')).activity;
  assert.ok(long.length <= 80 && long.endsWith('…'), long);
  // Only an interest without its activity is free time, and it never shows its key.
  await engine.mutate(world => { world.agents.find(item => item.id === 'hugo')!.interests = ['origami']; });
  assert.deepEqual(await leisure('hugo', undefined, 'unknown'), { activity: 'Tiempo libre', description: `${hugo.name} dedica 30 minutos a su tiempo libre.` });
  assert.doesNotMatch(JSON.stringify(engine.getState().events.filter(event => event.action?.kind === 'leisure').map(event => [event.title, event.description])), /origami|«carrera»|· carrera/);
});

test('un mundo guardado con la clave de un interés como actividad la dice en gerundio al cargar, sin tocar el historial', () => {
  const { engine, storage } = fixture();
  const saved = structuredClone(engine.getState());
  const hugo = saved.agents.find(item => item.id === 'hugo')!, nora = saved.agents.find(item => item.id === 'nora')!, lucia = saved.agents.find(item => item.id === 'lucia')!;
  hugo.activity = 'carrera'; nora.activity = 'Jardinería'; lucia.activity = 'Conversando';
  storage.value = saved;
  const reloaded = new SimulationEngine(storage, { now: () => 2_000_000 }).getState();
  const activity = (id: string) => reloaded.agents.find(item => item.id === id)!.activity;
  assert.deepEqual([activity('hugo'), activity('nora'), activity('lucia')], ['Saliendo a correr', 'Cuidando el jardín', 'Conversando']);
  // Saved at once, so the next load finds nothing left to word.
  assert.equal((storage.value as WorldState).agents.find(item => item.id === 'hugo')!.activity, 'Saliendo a correr');
});

test('un compromiso programado se dice con su título, no como un ocio genérico', async () => {
  const f = fixture();
  // Eleven in the morning of a working day; the rest of the neighbourhood stays busy so nobody stops Marcos to talk.
  await f.engine.mutate(world => {
    world.simTime += 4.5 * 3_600_000; const start = world.simTime;
    for (const a of world.agents) { const wait = a.id === 'marcos' ? 3 : 90; a.nextDecisionAt = start + wait * 60_000; a.busyUntil = start + wait * 60_000; a.activeAction = { id: `waiting-${a.id}`, kind: 'wait', startAt: start, endAt: a.busyUntil }; }
    const marcos = world.agents.find(a => a.id === 'marcos')!; marcos.energy = 80; marcos.hunger = 20;
    marcos.commitments.push({ id: 'bike-workshop', title: 'Taller del barrio con la bici', startAt: start + 60_000, endAt: start + 40 * 60_000, participantIds: ['marcos'], location: marcos.location, status: 'scheduled' });
  });
  f.engine.control({ action: 'speed', speed: 48 }); await f.engine.tick(f.advance(15_000));
  const world = f.engine.getState(); const marcos = world.agents.find(a => a.id === 'marcos')!;
  const event = world.events.find(item => item.action?.kind === 'leisure' && item.agentIds[0] === 'marcos');
  assert(event, 'se esperaba que Marcos acudiera a su compromiso');
  // The rule of the engine sends the title as the content: the activity and the event say it, never «Tiempo libre».
  assert.equal(marcos.activity, 'En «Taller del barrio con la bici»');
  assert.equal(event.title, `${marcos.name} · En «Taller del barrio con la bici» (reglas locales)`);
  assert.match(event.description, /dedica \d+ minutos a «Taller del barrio con la bici»\./);
});

test('work keeps what the person says they are doing in the event description, bounded', async () => {
  const { engine } = fixture();
  const ready = () => engine.mutate(world => {
    world.simTime = Date.parse('2026-11-12T09:00:00Z');
    const ines = world.agents.find(resident => resident.id === 'ines')!;
    ines.location = 'cowork'; ines.energy = 70; ines.busyUntil = world.simTime; ines.activeAction = null;
  });
  const ines = engine.getState().agents.find(resident => resident.id === 'ines')!;
  const lead = `${ines.name} dedica 10 minutos a ${ines.occupation.toLowerCase()}`;
  const tail = ' El posible ingreso se registra al terminar.';

  await ready();
  const plain = await engine.act('ines', { kind: 'work', minutes: 10 }, 'work-plain');
  assert.equal(plain.description, `${lead}.${tail}`);

  await ready();
  const detail = 'Otra vez cuadro a mano las horas del equipo:\n la hoja   no avisa de los solapes';
  const told = await engine.act('ines', { kind: 'work', minutes: 10, content: detail }, 'work-told');
  assert.equal(told.outcome, 'applied');
  assert.equal(told.description, `${lead}: «Otra vez cuadro a mano las horas del equipo: la hoja no avisa de los solapes».${tail}`);
  assert.equal(told.action?.content, detail);

  await ready();
  const long = await engine.act('ines', { kind: 'work', minutes: 10, content: `${'a'.repeat(238)}😀${'b'.repeat(500)}` }, 'work-long');
  // 240 characters at most, without splitting the emoji at the cut.
  assert.equal(long.description, `${lead}: «${'a'.repeat(238)}…».${tail}`);
  const quoted = long.description.slice(long.description.indexOf('«') + 1, long.description.indexOf('»'));
  assert.ok(quoted.length <= 240);

  await ready();
  const exact = await engine.act('ines', { kind: 'work', minutes: 10, content: 'c'.repeat(240) }, 'work-exact');
  assert.equal(exact.description, `${lead}: «${'c'.repeat(240)}».${tail}`);
});

test('applied actions are idempotent after retries and persisted restarts', async () => {
  const {engine,storage,now} = fixture();
  const action = {kind:'note',minutes:5,content:'Preparar la cena',payload:{toolId:'notes',operation:'add'}} as const;
  const first = await engine.act('lucia', action, 'stable-action');
  const second = await engine.act('lucia', action, 'stable-action');
  assert.equal(first.id,second.id);
  const reopened = new SimulationEngine(storage,{now});
  const again = await reopened.act('lucia',action,'stable-action');
  assert.equal(again.id,first.id);
  assert.equal(reopened.getState().agents.find(a=>a.id==='lucia')!.notes.length,1);
});

test('observation contexts contain only accessible observations and the resident own memories', async () => {
  const f=fixture();
  f.engine.intervene({kind:'event',title:'Aviso privado',description:'SECRETO_DE_HUGO',agentIds:['hugo']});
  const context=f.engine.getObservation('lucia'); const serialized=JSON.stringify(context);
  assert(!serialized.includes('SECRETO_DE_HUGO'));
  assert(!('world' in context)); assert(!('agents' in context));
  assert('resident' in context && 'observations' in context && 'actionsAvailable' in context);
  let received: Record<string,unknown>|undefined;
  f.engine.setDecisionProvider(async c => { received=c; return {kind:'wait',minutes:1}; });
  f.engine.control({action:'mode',mode:'claude'});
  await f.engine.tick(f.advance(1000));
  assert(received); assert(!('world' in received));
});

test('decision context declares simulator limits and requires the resident to reach an actual meal location', async () => {
  const {engine}=fixture();
  await engine.mutate(world=>{const a=world.agents.find(a=>a.id==='lucia')!;a.location='plaza';a.pantryMeals=3;});
  const context=engine.getObservation('lucia');
  const limits=context.simulationLimits as any;
  assert.equal(limits.webSearch,false);assert.equal(limits.realApps,false);
  assert.match(limits.tools,/adaptadores genéricos locales/);
  assert.match(limits.evidenceRule,/No demuestran carencias de aplicaciones/);
  const meal=(context.actionsAvailable as any[]).find(action=>action.kind==='eat');
  assert.match(meal.requires,/hogar propio \(hogar-a\)/);
  assert.match(meal.requires,/físicamente en cafe o mercado/);
  assert.match(meal.requires,/desplazarte primero/);
  assert.equal((context.resident as any).pantryMeals,3);
  const agent=engine.getState().agents.find(a=>a.id==='lucia')!;
  assert.deepEqual((context.knownTools as any[]).map(tool=>tool.id).sort(),[...agent.knownTools].sort());
  assert.equal('solutionCatalog' in context,false);
});

test('decision context offers feasible rest, conversation, inbox and shopping options', async () => {
  const {engine}=fixture();
  const options = (kind: string) => (engine.getObservation('lucia').actionsAvailable as Array<Record<string, unknown>>)
    .find(action => action.kind === kind)!;
  await engine.mutate(world => {
    const lucia = world.agents.find(resident => resident.id === 'lucia')!;
    lucia.moneyCents = 1_000;
    lucia.inbox.push({id:'read-me',fromId:'marcos',toId:'lucia',text:'¿Hablamos al volver?',simTime:world.simTime,read:false});
    lucia.shoppingList.push(
      {id:'item-pending',name:'Cuaderno',productId:'notebook',quantity:1,done:false},
      {id:'item-expensive',name:'Provisiones',productId:'meal-pack',quantity:1,done:false},
      {id:'item-finished',name:'Jabón',productId:'soap',quantity:1,done:true},
    );
  });
  assert.equal(options('rest').maxMinutes, 480);
  assert.ok((options('talk').inPersonTargetIds as string[]).includes('marcos'));
  assert.ok((options('talk').messageRecipientIds as string[]).includes('marcos'));
  assert.deepEqual(options('note').messageReadIds, ['read-me']);
  assert.deepEqual(options('shop').operations, ['add','cancel']);
  assert.deepEqual(options('shop').buyItemIds, []);

  await engine.mutate(world => {
    world.simTime += 3_600_000;
    const lucia = world.agents.find(resident => resident.id === 'lucia')!;
    const marcos = world.agents.find(resident => resident.id === 'marcos')!;
    lucia.location = marcos.location = 'mercado';
    marcos.activeAction = {id:'work-test',kind:'work',startAt:world.simTime,endAt:world.simTime+60_000};
  });
  assert.equal(options('rest').maxMinutes, 30);
  assert.ok(!(options('talk').inPersonTargetIds as string[]).includes('marcos'));
  assert.ok((options('talk').messageRecipientIds as string[]).includes('marcos'));
  assert.deepEqual(options('shop').operations, ['add','cancel','buy']);
  assert.deepEqual(options('shop').buyItemIds, ['item-pending']);
  const read = await engine.act('lucia',{kind:'note',minutes:5,payload:{toolId:'messages',operation:'read',messageId:'read-me'}},'read-test');
  assert.equal(read.outcome,'applied');
  assert.equal(engine.getState().agents.find(resident => resident.id === 'lucia')?.activity, 'Leyendo un mensaje');
  assert.deepEqual(options('note').messageReadIds, []);
});

test('calendar resolves a real coordination request using known simulated tools', async () => {
  const {engine}=fixture(); const world=engine.getState(); const startAt=world.simTime+3_600_000;
  const event=await engine.act('lucia',{kind:'calendar',minutes:5,content:'Paseo al terminar',payload:{operation:'create',title:'Paseo',participantIds:['lucia','marcos'],startAt,endAt:startAt+1_800_000,location:'parque'}},'coordinate');
  assert.equal(event.outcome,'applied');
  const agents=engine.getState().agents;
  assert.equal(agents.find(a=>a.id==='lucia')!.commitments.length,1);
  assert.equal(agents.find(a=>a.id==='marcos')!.commitments.length,1);
  assert.equal(engine.getState().opportunities.length,0);
});

test('interventions retain provenance and reach only selected participants', () => {
  const {engine}=fixture();
  const event=engine.intervene({kind:'question',title:'Transporte',description:'¿Cómo organizáis el trayecto?',agentIds:['amina']});
  assert.equal(event.source,'intervention'); assert.equal(event.interventionKind,'question');
  assert(engine.getState().agents.find(a=>a.id==='amina')!.memories.some(m=>m.eventId===event.id));
  assert(!engine.getState().agents.find(a=>a.id==='hugo')!.memories.some(m=>m.eventId===event.id));
});

test('una intervención solo queda atada a una ficha si lo dice el servidor, nunca por un campo de la propia intervención', () => {
  const {engine}=fixture();
  // What the panel sends is the first argument: a `data` or `link` smuggled there is ignored.
  const manual=engine.intervene({kind:'question',title:'Transporte',description:'¿Cómo organizáis el trayecto?',agentIds:['amina'],
    data:{neighborhoodAsk:true,opportunityId:'signal-1'},link:{opportunityId:'signal-1'}} as any);
  assert.equal(manual.data,undefined);
  const asked=engine.intervene({kind:'question',title:'¿Os pasa? Turnos',description:'Problema que cuentan personas reales.',agentIds:['amina','hugo']},{opportunityId:'signal-1'});
  assert.deepEqual(asked.data,{neighborhoodAsk:true,opportunityId:'signal-1'});
  assert.deepEqual([asked.source,asked.kind,asked.interventionKind,asked.agentIds],['intervention','intervention','question',['amina','hugo']]);
  // The residents asked remember that they were asked, as with any other question, but not the problem itself.
  for(const id of ['amina','hugo'])assert.deepEqual(engine.getState().agents.find(a=>a.id===id)!.memories.filter(m=>m.eventId===asked.id).map(m=>m.text),['Me preguntaron por un problema de una ficha real y ya respondí.']);
  assert(!engine.getState().agents.find(a=>a.id==='lucia')!.memories.some(m=>m.eventId===asked.id));
  // The event keeps its own words for the activity log.
  assert.deepEqual([asked.title,asked.description],['¿Os pasa? Turnos','Problema que cuentan personas reales.']);
  // What a resident is shown when deciding or learning does not restate the problem either: a hypothesis grown
  // from it would be a synthetic copy of the real one.
  for(const id of ['amina','hugo']){
    const context=engine.getObservation(id) as any;
    assert.deepEqual(context.observations.filter((item:any)=>item.id===asked.id).map((item:any)=>[item.title,item.description]),[['Pregunta sobre una ficha real','Me preguntaron por un problema de una ficha real y ya respondí.']]);
    assert.doesNotMatch(JSON.stringify(context),/Os pasa|Problema que cuentan personas reales/);
  }
  // A question the owner writes by hand is remembered and shown word for word, as before.
  assert.deepEqual(engine.getState().agents.find(a=>a.id==='amina')!.memories.filter(m=>m.eventId===manual.id).map(m=>m.text),['¿Cómo organizáis el trayecto?']);
  assert.match(JSON.stringify(engine.getObservation('amina')),/Cómo organizáis el trayecto/);
  // An unusable card id leaves the event untied instead of storing it.
  for(const opportunityId of ['',' ','x'.repeat(200),7 as any])assert.equal(engine.intervene({kind:'question',title:'Otra',description:'Pregunta.',agentIds:['amina']},{opportunityId}).data,undefined);
});

test('budget refusal holds coherent time and serializes concurrent ticks', async () => {
  const f=fixture(); const initial=f.engine.getState().simTime;
  let calls=0;
  f.engine.setDecisionProvider(async () => { calls++; throw Object.assign(new Error('Presupuesto agotado'),{code:'BUDGET_EXCEEDED'}); });
  f.engine.control({action:'mode',mode:'claude'});
  await Promise.all([f.engine.tick(f.advance(1000)),f.engine.tick(f.advance(1000))]);
  assert.equal(calls,1); assert.equal(f.engine.getState().status,'budget_paused');
  assert.equal(f.engine.getState().simTime,initial);
});

test('a settled format failure completes the same turn locally and other residents still use Claude', async () => {
  const f = fixture();
  const start = f.engine.getState().simTime;
  await f.engine.mutate(world => {
    for (const resident of world.agents) resident.nextDecisionAt = ['lucia', 'marcos'].includes(resident.id) ? start : start + 3_600_000;
    world.agents.find(resident => resident.id === 'lucia')!.social = 90;
  });
  const turns: { actor: string; id: string }[] = [];
  let externalCalls = 0;
  f.engine.setExternalActionProvider(async () => { externalCalls++; throw new Error('unexpected external call'); });
  f.engine.setDecisionProvider(async context => {
    const actor = String((context.resident as { id: string }).id);
    turns.push({ actor, id: String(context.decisionId) });
    if (actor === 'lucia') throw new SettledDecisionFormatError('conflicting_payload');
    return { kind: 'wait', minutes: 15 };
  });
  f.engine.control({ action: 'mode', mode: 'claude' });
  await f.engine.tick(f.advance(1000));
  const world = f.engine.getState();
  assert.deepEqual(turns.map(turn => turn.actor), ['lucia', 'marcos']);
  const diagnostic = world.events.find(event => event.kind === 'decision_format')!;
  assert.equal(diagnostic.actionId, turns[0].id);
  assert.equal(diagnostic.source, 'claude');
  assert.equal(diagnostic.outcome, 'rejected');
  assert.equal(diagnostic.directEvidence, false);
  assert.equal(diagnostic.action, undefined);
  assert.deepEqual(diagnostic.data, { actorId: 'lucia', reason: 'conflicting_payload' });
  const fallback = world.events.find(event => event.id === world.appliedActions[turns[0].id])!;
  assert.equal(fallback.actionId, turns[0].id);
  assert.equal(fallback.kind, 'action');
  assert.equal(fallback.outcome, 'applied');
  assert.equal(fallback.source, 'local');
  assert.equal(world.events.filter(event => event.actionId === turns[0].id && event.outcome === 'applied').length, 1);
  assert.equal(world.events.find(event => event.id === world.appliedActions[turns[1].id])?.source, 'claude');
  assert.equal(world.status, 'running');
  assert.equal(world.pendingDecision, null);
  assert.equal(world.stats.actions, 2);
  assert.equal(world.stats.decisions, 2);
  assert.equal(world.stats.rejectedActions, 0);
  const lucia = world.agents.find(resident => resident.id === 'lucia')!;
  assert.equal(lucia.claudeDecisionCooldownUntil, diagnostic.simTime + CLAUDE_DECISION_COOLDOWN_MS);
  assert.equal(lucia.activeAction?.source, 'local');
  assert(lucia.memories.some(memory => memory.eventId === fallback.id));
  assert(!lucia.memories.some(memory => memory.eventId === diagnostic.id));
  assert(!(f.engine.getObservation('lucia').observations as { id: string }[]).some(event => event.id === diagnostic.id));
  assert.equal(externalCalls, 0);
  assert.equal(world.opportunities.length, 0);
});

test('a resident cooldown persists across restart, prevents paid turns and expires at its deadline', async () => {
  const f = fixture();
  const start = f.engine.getState().simTime;
  await f.engine.mutate(world => {
    for (const resident of world.agents) resident.nextDecisionAt = resident.id === 'lucia' ? start : start + 2 * CLAUDE_DECISION_COOLDOWN_MS;
    world.agents.find(resident => resident.id === 'lucia')!.social = 90;
  });
  const calls: { id: string; simTime: number }[] = [];
  const provider = async (context: Record<string, unknown>) => {
    calls.push({ id: String(context.decisionId), simTime: Number(context.simTime) });
    if (calls.length === 1) throw new SettledDecisionFormatError();
    return { kind: 'wait', minutes: 15 };
  };
  f.engine.setDecisionProvider(provider);
  f.engine.control({ action: 'mode', mode: 'claude' });
  f.engine.control({ action: 'speed', speed: 48 });
  await f.engine.tick(f.advance(1000));
  assert.equal(calls.length, 1);
  const reopened = new SimulationEngine(f.storage, { now: f.now, decisionProvider: provider });
  assert.deepEqual(reopened.getState(), f.engine.getState());
  for (let step = 0; step < 4; step++) await reopened.tick(f.advance(15_000));
  assert.equal(calls.length, 1);
  assert(reopened.getState().events.filter(event => event.source === 'local' && event.kind === 'action').length >= 2);
  const deadline = start + CLAUDE_DECISION_COOLDOWN_MS;
  await reopened.mutate(world => {
    const lucia = world.agents.find(resident => resident.id === 'lucia')!;
    lucia.nextDecisionAt = deadline;
    lucia.busyUntil = deadline;
  });
  await reopened.tick(f.advance(15_000));
  const world = reopened.getState();
  assert.equal(calls.length, 2);
  assert.equal(calls[1].simTime, deadline);
  assert.notEqual(calls[0].id, calls[1].id);
  assert.equal(world.events.find(event => event.id === world.appliedActions[calls[1].id])?.source, 'claude');
  assert.equal(world.events.filter(event => event.kind === 'decision_format').length, 1);
  assert.equal(world.status, 'running');
  assert.equal(world.pendingDecision, null);
});

test('a pending local cooldown turn can safely resume after restart without a provider call', async () => {
  const f = fixture();
  const start = f.engine.getState().simTime;
  const pending = { id: 'decision-cooldown-resume', agentId: 'lucia', simTime: start };
  await f.engine.mutate(world => {
    world.mode = 'claude';
    world.pendingDecision = pending;
    for (const resident of world.agents) resident.nextDecisionAt = resident.id === 'lucia' ? start : start + CLAUDE_DECISION_COOLDOWN_MS;
    world.agents.find(resident => resident.id === 'lucia')!.claudeDecisionCooldownUntil = start + CLAUDE_DECISION_COOLDOWN_MS;
  });
  let calls = 0;
  const reopened = new SimulationEngine(f.storage, { now: f.now, decisionProvider: async () => { calls++; return { kind: 'wait', minutes: 1 }; } });
  assert.equal(reopened.getState().status, 'running');
  await reopened.tick(f.advance(1000));
  const world = reopened.getState();
  assert.equal(calls, 0);
  assert.equal(world.pendingDecision, null);
  assert.equal(world.events.find(event => event.id === world.appliedActions[pending.id])?.source, 'local');
});

test('manual closure requires the exact ordinary pending turn and preserves an existing pause', async () => {
  const f = fixture();
  const start = f.engine.getState().simTime;
  let calls = 0;
  f.engine.setDecisionProvider(async () => { calls++; return { kind: 'wait', minutes: 5 }; });
  f.engine.control({ action: 'mode', mode: 'claude' });
  f.engine.control({ action: 'pause' });
  const pending = { id: 'decision-manual-confirmed', agentId: 'dani', simTime: start };
  await f.engine.mutate(world => { world.pendingDecision = { ...pending, externalStatus: 'uncertain' }; });
  const external = f.engine.getState();
  assert.throws(() => f.engine.skipSettledDecision(pending.id), /ordinaria/);
  assert.deepEqual(f.engine.getState(), external);
  await f.engine.mutate(world => { world.pendingDecision = pending; });
  const before = f.engine.getState();
  assert.throws(() => f.engine.skipSettledDecision('decision-other'), /no coincide/);
  assert.deepEqual(f.engine.getState(), before);
  const diagnostic = f.engine.skipSettledDecision(pending.id);
  const after = f.engine.getState();
  assert.equal(diagnostic.actionId, pending.id);
  assert.equal(after.pendingDecision, null);
  assert.equal(after.status, 'paused');
  assert.equal(after.pauseReason, before.pauseReason);
  assert.equal(after.stats.actions, before.stats.actions);
  assert.equal(after.appliedActions[pending.id], diagnostic.id);
  assert.equal(calls, 0);
  assert.throws(() => f.engine.skipSettledDecision(pending.id), /no coincide/);
  assert.deepEqual(new SimulationEngine(f.storage, { now: f.now }).getState(), after);
});

test('deferring an unconfirmed turn preserves the pause and schedules a distinct decision', async () => {
  const f = fixture();
  const start = f.engine.getState().simTime;
  await f.engine.mutate(world => {
    for (const resident of world.agents) resident.nextDecisionAt = resident.id === 'dani' ? start : start + 3_600_000;
  });
  const calls: string[] = [];
  f.engine.setDecisionProvider(async context => {
    calls.push(String(context.decisionId));
    if (calls.length === 1) throw new Error('Claude connection failed.');
    return { kind: 'wait', minutes: 15 };
  });
  f.engine.control({ action: 'mode', mode: 'claude' });
  f.engine.control({ action: 'speed', speed: 48 });
  assert.throws(() => f.engine.deferUnconfirmedDecision('decision-other'), /pausado/);
  await f.engine.tick(f.advance(1000));
  const before = f.engine.getState();
  const pending = before.pendingDecision!;
  assert.equal(pending.id, calls[0]);
  assert.throws(() => f.engine.deferUnconfirmedDecision('decision-other'), /no coincide/);
  const deferred = f.engine.deferUnconfirmedDecision(pending.id);
  const after = f.engine.getState();
  const actor = after.agents.find(resident => resident.id === 'dani')!;
  assert.equal(deferred.kind, 'decision_unconfirmed');
  assert.equal(deferred.actionId, pending.id);
  assert.equal(deferred.directEvidence, false);
  assert.equal(deferred.action, undefined);
  assert.equal(after.status, 'paused');
  assert.equal(after.pauseReason, before.pauseReason);
  assert.equal(after.pendingDecision, null);
  assert.equal(after.appliedActions[pending.id], deferred.id);
  assert.equal(after.stats.actions, before.stats.actions);
  assert.equal(actor.nextDecisionAt, start + 5 * 60_000);
  assert.deepEqual(actor.memories, before.agents.find(resident => resident.id === actor.id)!.memories);
  assert(!(f.engine.getObservation(actor.id).observations as { id: string }[]).some(event => event.id === deferred.id));
  assert.equal(calls.length, 1);
  assert.deepEqual(new SimulationEngine(f.storage, { now: f.now }).getState(), after);

  f.engine.control({ action: 'resume' });
  await f.engine.tick(f.advance(10_000));
  const next = f.engine.getState();
  assert.equal(calls.length, 2);
  assert.notEqual(calls[1], pending.id);
  assert.equal(next.events.find(event => event.actionId === calls[1])?.outcome, 'applied');
  assert.equal(next.status, 'running');
});

test('an output-limit response pauses normally and retains the pending decision without automatic retries', async () => {
  const f=fixture();const initial=f.engine.getState();let calls=0;
  const incomplete=async()=>{
    calls++;
    throw Object.assign(new Error('Claude reached the output limit; its cost was recorded.'),{code:'incomplete_response'});
  };
  f.engine.setDecisionProvider(incomplete);
  f.engine.control({action:'mode',mode:'claude'});
  await f.engine.tick(f.advance(1000));
  const paused=f.engine.getState();
  assert.equal(paused.status,'paused');
  assert.match(paused.pauseReason||'',/output limit/);
  assert(paused.pendingDecision);
  assert.equal(paused.simTime,initial.simTime);
  assert.deepEqual(paused.events,initial.events);
  await Promise.all([f.engine.tick(f.advance(1000)),f.engine.tick(f.advance(1000))]);
  assert.equal(calls,1);
  assert.deepEqual(f.engine.getState().pendingDecision,paused.pendingDecision);
  const reopened=new SimulationEngine(f.storage,{now:f.now,decisionProvider:incomplete});
  await reopened.tick(f.advance(1000));
  assert.equal(calls,1);
  assert.equal(reopened.getState().status,'paused');
  assert.deepEqual(reopened.getState().pendingDecision,paused.pendingDecision);
});

test('a plain ledger budget error remains a budget pause without a provider error code', async () => {
  const f=fixture();let calls=0;
  f.engine.setDecisionProvider(async()=>{calls++;throw new Error('El presupuesto global no permite esta reserva.');});
  f.engine.control({action:'mode',mode:'claude'});
  await f.engine.tick(f.advance(1000));
  const paused=f.engine.getState();
  assert.equal(paused.status,'budget_paused');
  assert(paused.pendingDecision);
  await f.engine.tick(f.advance(1000));
  assert.equal(calls,1);
  assert.deepEqual(f.engine.getState().pendingDecision,paused.pendingDecision);
});

test('serialized public control operations retain their changes', async () => {
  const {engine}=fixture();
  await engine.serialOperation(()=>engine.control({action:'pause'}));
  assert.equal(engine.getState().status,'paused');
  const e=await engine.serialOperation(()=>engine.intervene({kind:'event',title:'Encuentro en la plaza',description:'Hay una actividad vecinal a media tarde.',agentIds:['rosa']}));
  assert(engine.getState().events.some(item=>item.id===e.id));
});

test('a direct conversation reserves both participants time', async () => {
  const {engine}=fixture();
  await engine.act('lucia',{kind:'talk',targetId:'marcos',content:'Podemos pasear esta tarde.',minutes:15},'chat');
  const world=engine.getState();
  assert.equal(world.agents.find(a=>a.id==='lucia')!.busyUntil,world.agents.find(a=>a.id==='marcos')!.busyUntil);
});

test('a full local day has executable routines without self-generated busy-action failures', async () => {
  const f=fixture();f.engine.control({action:'speed',speed:48});
  for(let i=0;i<120;i++)await f.engine.tick(f.advance(15_000));
  const world=f.engine.getState();
  assert.equal(world.stats.elapsedSimMinutes,1440);
  assert.equal(world.status,'running');
  assert.equal(world.stats.rejectedActions,0);
  assert(world.agents.every(a=>a.moneyCents>=0&&a.energy>=0&&a.energy<=100&&a.hunger>=0&&a.hunger<=100));
  assert(world.events.some(e=>e.action?.kind==='work'));
  assert(world.events.some(e=>e.action?.kind==='eat'));
});

test('a refused provider decision retries with its durable identity without duplicated effects', async () => {
  const f=fixture();const identities:string[]=[];let fail=true;
  f.engine.setDecisionProvider(async context=>{
    identities.push(String(context.decisionId));
    if(fail)throw Object.assign(new Error('Presupuesto reservado'),{code:'BUDGET_EXCEEDED'});
    return {kind:'note',minutes:5,content:'Recordar una pausa'};
  });
  f.engine.control({action:'mode',mode:'claude'});await f.engine.tick(f.advance(1000));
  const reopened=new SimulationEngine(f.storage,{now:f.now,decisionProvider:async context=>{identities.push(String(context.decisionId));return {kind:'note',minutes:5,content:'Recordar una pausa'};}});
  fail=false;reopened.control({action:'resume'});await reopened.tick(f.advance(1000));
  assert.equal(identities[0],identities[1]);
  const world=reopened.getState();
  assert.equal(world.events.filter(e=>e.actionId===identities[0]&&e.outcome==='applied').length,1);
  assert(world.agents.every(a=>a.notes.length===1));
});

test('a tool intervention teaches only a selected unknown adapter', () => {
  const {engine}=fixture();assert(!engine.getState().agents.find(a=>a.id==='marcos')!.knownTools.includes('activities'));
  const e=engine.intervene({kind:'tool',title:'activities',description:'Se ofrece el coordinador genérico de actividades locales.',agentIds:['marcos']});
  assert.equal(e.toolId,'activities');
  assert(engine.getState().agents.find(a=>a.id==='marcos')!.knownTools.includes('activities'));
  assert(!engine.getState().agents.find(a=>a.id==='hugo')!.knownTools.includes('activities'));
});

test('large personal history stays durable while decision context remains bounded and actionable', async () => {
  const {engine}=fixture();
  await engine.mutate(world=>{
    const lucia=world.agents.find(a=>a.id==='lucia')!;
    for(let i=0;i<1000;i++) {
      const eventId=`large-history-${i}`;
      const content='Texto cotidiano '.repeat(200);
      world.events.push({id:eventId,simTime:world.simTime,realTime:1,title:'Recuerdo detallado',description:content,source:'local',agentIds:['lucia'],action:{kind:'reflect',minutes:5,content,payload:{large:content}}});
      lucia.memories.push({id:`m-${i}`,eventId,simTime:world.simTime,kind:'observed',text:content});
      lucia.notes.push({id:`n-${i}`,text:content,simTime:world.simTime});
      lucia.inbox.push({id:`message-${i}`,fromId:'marcos',toId:'lucia',text:content,simTime:world.simTime,read:false});
    }
  });
  const context=engine.getObservation('lucia');
  assert(JSON.stringify(context).length<25_000);
  assert(Array.isArray(context.actionsAvailable)&&context.actionsAvailable.length>=10);
  assert.equal(engine.getState().agents.find(a=>a.id==='lucia')!.memories.length,1001);
  assert.equal(engine.getState().events.length,1001);
});

test('tool counterevidence resolves the same request, without claiming another resident issue is solved', async () => {
  const {engine}=fixture();const startAt=engine.getState().simTime+3_600_000;
  await engine.mutate(world=>world.agents.find(a=>a.id==='lucia')!.commitments.push({id:'existing',title:'Otro compromiso',startAt,endAt:startAt+3_600_000,participantIds:['lucia'],location:'parque',status:'scheduled'}));
  const request={kind:'calendar',minutes:5,payload:{operation:'create',title:'Paseo tranquilo',participantIds:['lucia'],startAt,endAt:startAt+1_800_000,location:'parque'}};
  const first=await engine.act('lucia',request,'conflict-1'),second=await engine.act('lucia',request,'conflict-2');
  assert.equal(engine.getState().opportunities.length,0);
  await narrativeCase(engine,'coordination',[first.id,second.id],['lucia']);
  assert.equal(engine.getState().opportunities.length,1);
  await engine.act('amina',{...request,payload:{...request.payload,participantIds:['amina']}},'other-person');
  assert.notEqual(engine.getState().opportunities[0].resolved,true);
  const fixed={...request,payload:{...request.payload,startAt:startAt+7_200_000,endAt:startAt+9_000_000}};
  const result=await engine.act('lucia',fixed,'fixed-request');
  assert.equal(result.outcome,'applied');
  assert.equal(engine.getState().opportunities[0].resolved,true);
  assert(engine.getState().opportunities[0].counterEvidenceIds!.includes(result.id));
  assert.equal(engine.getState().opportunities[0].status,'observing');
});

test('provider latency reduces effective speed without masquerading as a sleeping computer', async () => {
  const f=fixture();const initial=f.engine.getState().simTime;
  f.engine.setDecisionProvider(async()=>{f.advance(20_000);return {kind:'wait',minutes:5};});
  f.engine.control({action:'mode',mode:'claude'});
  await f.engine.tick(f.advance(1000));
  assert.equal(f.engine.getState().simTime,initial+6000);
  await f.engine.tick(f.advance(1000));
  assert.equal(f.engine.getState().status,'running');
  assert.equal(f.engine.getState().simTime,initial+12000);
  await f.engine.tick(f.advance(16_000));
  assert.equal(f.engine.getState().status,'paused');
  assert.equal(f.engine.getState().simTime,initial+12000);
});

test('48× counts short decisions that fit in the regular tick interval', async () => {
  for (const latency of [500, 3_000]) {
    const { engine, advance } = fixture();
    const start = engine.getState().simTime;
    await engine.mutate(world => {
      for (const resident of world.agents) resident.nextDecisionAt = start + (resident.id === 'lucia' ? 60_000 : 600_000);
    });
    let calls = 0;
    engine.setDecisionProvider(async () => {
      calls++;
      advance(latency);
      return { kind: 'wait', minutes: 15 };
    });
    engine.control({ action: 'mode', mode: 'claude' });
    engine.control({ action: 'speed', speed: 48 });
    await engine.tick(advance(3_000));
    await engine.tick(advance(3_000 - latency));
    assert.equal(engine.getState().simTime, start + 6_000 * 48);
    assert.equal(calls, 1);
  }
});

test('commitment completion requires observed attendance and records missed appointments', async () => {
  const f=fixture();const start=f.engine.getState().simTime;
  await f.engine.mutate(world=>{
    for(const a of world.agents){a.nextDecisionAt=start+3*60_000;a.busyUntil=start+3*60_000;a.activeAction={id:`waiting-${a.id}`,kind:'wait',startAt:start,endAt:a.busyUntil};}
    world.agents.find(a=>a.id==='lucia')!.commitments.push({id:'missed-appointment',title:'Paseo',startAt:start+60_000,endAt:start+120_000,participantIds:['lucia'],location:'parque',status:'scheduled'});
    world.agents.find(a=>a.id==='marcos')!.commitments.push({id:'attended-appointment',title:'Organizar la cocina',startAt:start+60_000,endAt:start+120_000,participantIds:['marcos'],location:'hogar-a',status:'scheduled'});
  });
  f.engine.control({action:'speed',speed:48});await f.engine.tick(f.advance(15_000));
  const world=f.engine.getState();const missed=world.agents.find(a=>a.id==='lucia')!.commitments[0];const attended=world.agents.find(a=>a.id==='marcos')!.commitments[0];
  assert.equal(missed.status,'missed');assert.equal(missed.attendance,'missed');assert.equal(missed.attendedMinutes??0,0);
  assert.equal(attended.status,'completed');assert.equal(attended.attendance,'attended');assert(attended.attendedMinutes!>0);
  assert(world.events.some(e=>e.id===attended.attendanceEventId&&e.kind==='attendance'));
  assert(world.events.some(e=>e.id===missed.attendanceEventId&&e.kind==='attendance'));
});

test('catalogue prices and meal effects cannot be invented by an action payload', async () => {
  const {engine}=fixture();let initialMeals=0;
  await engine.mutate(world=>{
    world.simTime+=3_600_000;const a=world.agents.find(a=>a.id==='lucia')!;a.location='mercado';a.moneyCents=5000;initialMeals=a.pantryMeals;
    a.shoppingList.push({id:'free-form',name:'Comida inventada',quantity:99,done:false},{id:'too-many',name:'Provisiones',productId:'meal-pack',quantity:99,done:false},{id:'real-product',name:'Provisiones',productId:'meal-pack',quantity:2,done:false});
  });
  const unknown=await engine.act('lucia',{kind:'shop',minutes:10,payload:{operation:'buy',itemId:'free-form',priceCents:1}},'unknown-goods');
  assert.equal(unknown.outcome,'rejected');
  const costly=await engine.act('lucia',{kind:'shop',minutes:10,payload:{operation:'buy',itemId:'too-many',priceCents:1}},'too-many-goods');
  assert.equal(costly.outcome,'rejected');assert.equal(engine.getState().agents.find(a=>a.id==='lucia')!.moneyCents,5000);
  const buy={kind:'shop',minutes:10,payload:{operation:'buy',itemId:'real-product',priceCents:1}};
  const result=await engine.act('lucia',buy,'honest-purchase');assert.equal(result.outcome,'applied');
  await engine.act('lucia',buy,'honest-purchase');
  const after=engine.getState().agents.find(a=>a.id==='lucia')!;
  assert.equal(after.moneyCents,1400);assert.equal(after.pantryMeals,initialMeals+8);
  assert.equal(result.data!.amountCents,3600);assert.equal(result.data!.mealsAdded,8);
});

test('adding or cancelling a shopping item and cancelling an appointment do not prove a failed request solved', async () => {
  const {engine}=fixture();const startAt=engine.getState().simTime+3_600_000;
  await engine.mutate(world=>{
    world.simTime+=3_600_000;const a=world.agents.find(a=>a.id==='lucia')!;a.location='mercado';a.moneyCents=0;
    a.shoppingList.push({id:'no-funds',name:'Provisiones',productId:'meal-pack',quantity:1,done:false});
    a.commitments.push({id:'other-meeting',title:'Trabajo pendiente',startAt,endAt:startAt+3_600_000,participantIds:['lucia'],location:'parque',status:'scheduled'});
  });
  const buy={kind:'shop',minutes:5,payload:{operation:'buy',itemId:'no-funds',priceCents:1}};
  const noFunds1=await engine.act('lucia',buy,'no-funds-1'),noFunds2=await engine.act('lucia',buy,'no-funds-2');
  assert.equal(engine.getState().opportunities.length,0);
  await narrativeCase(engine,'shopping',[noFunds1.id,noFunds2.id],['lucia']);
  const add=await engine.act('lucia',{kind:'shop',minutes:1,payload:{operation:'add',name:'Otra cosa',quantity:1}},'list-add');assert.equal(add.outcome,'applied');
  await engine.mutate(world=>{const a=world.agents.find(a=>a.id==='lucia')!;a.busyUntil=world.simTime;});
  const cancelled=await engine.act('lucia',{kind:'shop',minutes:1,payload:{operation:'cancel',itemId:'no-funds'}},'list-cancel');assert.equal(cancelled.outcome,'applied');
  assert.notEqual(engine.getState().opportunities.find(o=>o.issueKey==='shopping')!.resolved,true);
  await engine.mutate(world=>{const a=world.agents.find(a=>a.id==='lucia')!;a.busyUntil=world.simTime;});
  const calendar={kind:'calendar',minutes:1,payload:{operation:'create',title:'Plan frustrado',participantIds:['lucia'],startAt,endAt:startAt+1_800_000,location:'parque'}};
  const conflict1=await engine.act('lucia',calendar,'calendar-fail-1'),conflict2=await engine.act('lucia',calendar,'calendar-fail-2');
  await narrativeCase(engine,'coordination',[conflict1.id,conflict2.id],['lucia']);
  await engine.act('lucia',{kind:'calendar',minutes:1,payload:{operation:'cancel',commitmentId:'other-meeting'}},'calendar-cancel');
  assert.notEqual(engine.getState().opportunities.find(o=>o.issueKey==='coordination')!.resolved,true);
});

test('resolving one actor request preserves other pending cases in a grouped opportunity', async () => {
  const {engine}=fixture();const startAt=engine.getState().simTime+3_600_000;
  await engine.mutate(world=>{
    for(const id of ['lucia','marcos'])world.agents.find(a=>a.id===id)!.commitments.push({id:`occupied-${id}`,title:'Otro compromiso',startAt,endAt:startAt+3_600_000,participantIds:[id],location:'parque',status:'scheduled'});
  });
  const request=(title:string,actor:string,start=startAt)=>({kind:'calendar',minutes:1,payload:{operation:'create',title,participantIds:[actor],startAt:start,endAt:start+1_800_000,location:'parque'}});
  const failure1=await engine.act('lucia',request('Paseo','lucia'),'paseo-fail-1');
  const failure2=await engine.act('lucia',request('Paseo','lucia'),'paseo-fail-2');
  const failure3=await engine.act('marcos',request('Clase','marcos'),'clase-fail-1');
  assert.equal(engine.getState().opportunities.length,0);
  await narrativeCase(engine,'coordination',[failure1.id,failure2.id,failure3.id],['lucia','marcos']);
  assert.equal(engine.getState().opportunities[0].status,'candidate');
  const solved=await engine.act('lucia',request('Paseo','lucia',startAt+7_200_000),'paseo-solved');
  const partial=engine.getState().opportunities[0];
  assert.equal(partial.resolved,false);assert.equal(partial.status,'candidate');
  assert(partial.counterEvidenceIds!.includes(solved.id));
  const otherSolved=await engine.act('marcos',request('Clase','marcos',startAt+7_200_000),'clase-solved');
  const complete=engine.getState().opportunities[0];
  assert.equal(complete.resolved,true);assert.equal(complete.status,'observing');
  assert(complete.counterEvidenceIds!.includes(otherSolved.id));
});

test('repeated food and calendar rule refusals remain diagnostics instead of product opportunities', async () => {
  const {engine}=fixture();
  await engine.mutate(world=>{const a=world.agents.find(a=>a.id==='lucia')!;a.location='plaza';a.pantryMeals=0;});
  const failures=[];
  for(let index=0;index<4;index++)failures.push(await engine.act('lucia',{kind:'eat',minutes:15},`no-food-here-${index}`));
  for(let index=0;index<4;index++)failures.push(await engine.act('lucia',{kind:'calendar',minutes:5,payload:{operation:'create'}},`invalid-appointment-${index}`));
  const saved=engine.getState(),actor=saved.agents.find(a=>a.id==='lucia')!;
  assert(failures.every(event=>event.outcome==='rejected'));
  assert.equal(failures.filter(event=>event.issueKey==='food-access').length,4);
  assert.equal(failures.filter(event=>event.issueKey==='coordination').length,4);
  assert.equal(saved.stats.rejectedActions,8);
  assert.equal(saved.opportunities.length,0);
  for(const event of failures) {
    assert(saved.events.some(item=>item.id===event.id));
    assert(actor.memories.some(memory=>memory.eventId===event.id));
    assert.equal(saved.appliedActions[event.actionId!],event.id);
  }
});

test('rule refusals do not append evidence or promote an existing narrative hypothesis by count', async () => {
  const {engine}=fixture();
  await narrativeCase(engine,'coordination',[],['lucia']);
  engine.updateOpportunity('narrative-case-coordination',{status:'observing'});
  const before=engine.getState().opportunities[0];
  for(let index=0;index<4;index++)await engine.act('lucia',{kind:'calendar',minutes:5,payload:{operation:'create'}},`invalid-extra-${index}`);
  const after=engine.getState().opportunities[0];
  assert.deepEqual(after,before);
  assert.equal(after.status,'observing');
});

test('restart retires only rejection-only legacy artifacts and preserves reports, evidence and history', async () => {
  const f=fixture();
  const reflection=await f.engine.act('lucia',{kind:'reflect',minutes:1,content:'Quiero organizar mejor mis horarios y comprobar lo que ya funciona.'},'migration-reflection');
  await f.engine.mutate(world=>{const a=world.agents.find(a=>a.id==='lucia')!;a.busyUntil=world.simTime;a.location='plaza';a.activeAction=null;});
  const first=await f.engine.act('lucia',{kind:'eat',minutes:15},'legacy-food-1');
  const second=await f.engine.act('lucia',{kind:'eat',minutes:15},'legacy-food-2');
  await f.engine.mutate(world=>{
    const legacy={id:'legacy-food',title:'Examinar una fricción cotidiana: food-access',problem:'Se repitió una dificultad dentro de las reglas sintéticas.',status:'researching' as const,agentIds:['lucia'],evidenceIds:[first.id,second.id],counterEvidenceIds:[reflection.id],createdAt:world.simTime-1000,updatedAt:world.simTime-1000,confidenceLabel:'Hipótesis sintética' as const,synthetic:true as const,issueKey:'food-access',limitations:['Hipótesis sintética.'],resolved:true,researchError:'Fallo anterior conservado',research:{summary:'Informe anterior conservado'},prototypeError:'Error de prototipo conservado',autoResearchAttemptedAt:123,reviewHistory:[{kind:'prior_review',note:'Mantener este historial'}]};
    world.opportunities.push(legacy,
      {...structuredClone(legacy),id:'mixed-experience',evidenceIds:[first.id,reflection.id]},
      {...structuredClone(legacy),id:'unknown-evidence',evidenceIds:[first.id,'missing-event']},
      {...structuredClone(legacy),id:'narrative-case',issueKey:'narrative:food-access',semanticKey:'recorded-need'},
      {...structuredClone(legacy),id:'reviewed-title',title:'Una hipótesis revisada por su contenido'});
  });
  const before=f.engine.getState();
  const reopened=new SimulationEngine(f.storage,{now:f.now});
  const after=reopened.getState(),artifact=after.opportunities.find(item=>item.id==='legacy-food')!;
  assert.equal(artifact.status,'dismissed');assert.equal(artifact.resolved,false);assert.equal(artifact.diagnosticOnly,true);
  assert.match(String(artifact.dismissalReason),/Artefacto del simulador/);
  assert.match(String(artifact.dismissalReason),/no demuestran una necesidad de mercado/);
  assert.deepEqual(artifact.evidenceIds,[first.id,second.id]);assert.deepEqual(artifact.counterEvidenceIds,[reflection.id]);
  assert.equal(artifact.researchError,'Fallo anterior conservado');assert.deepEqual(artifact.research,{summary:'Informe anterior conservado'});
  assert.equal(artifact.prototypeError,'Error de prototipo conservado');assert.equal(artifact.autoResearchAttemptedAt,123);
  assert.equal((artifact.reviewHistory as any[]).length,2);
  assert.equal((artifact.reviewHistory as any[])[1].previousStatus,'researching');
  for(const id of ['mixed-experience','unknown-evidence','narrative-case','reviewed-title']) {
    assert.deepEqual(after.opportunities.find(item=>item.id===id),before.opportunities.find(item=>item.id===id));
  }
  assert.deepEqual(after.events,before.events);assert.deepEqual(after.agents,before.agents);
  assert.deepEqual(after.stats,before.stats);assert.deepEqual(after.appliedActions,before.appliedActions);
  assert.deepEqual(after.pendingDecision,before.pendingDecision);assert.equal(after.mode,before.mode);assert.equal(after.status,before.status);
  assert.deepEqual(new SimulationEngine(f.storage,{now:f.now}).getState(),after);
});

const searchAction={kind:'web_search',minutes:10,payload:{query:'Cómo organizar los turnos de casa'}};
const searchResult:ExternalActionResult={kind:'web_search',summary:'Una fuente describe varias maneras de organizar turnos; todavía debo contrastarlas.',sources:[{title:'Referencia consultada',url:'https://example.org/turnos'}],costUsd:.012,confidence:'consulted_sources'};
function enableLearning(engine:SimulationEngine) {
  engine.setDecisionProvider(async()=>({kind:'wait',minutes:5}));
  engine.control({action:'mode',mode:'claude'});
}

test('external learning validates mode, duration, query and known mentor before calling a provider',async()=>{
  const {engine}=fixture();let calls=0;
  engine.setExternalActionProvider(async()=>{calls++;return searchResult;});
  assert.equal((await engine.act('lucia',searchAction,'local-search')).outcome,'rejected');
  enableLearning(engine);
  for(const [index,action] of [
    {...searchAction,minutes:1},
    {...searchAction,minutes:61},
    {...searchAction,payload:{query:'ab'}},
    {...searchAction,payload:{query:'x'.repeat(401)}},
    {kind:'consult',minutes:10,payload:{query:'Una pregunta concreta',mentorId:'invented'}},
  ].entries())assert.equal((await engine.act('lucia',action,`invalid-learning-${index}`)).outcome,'rejected');
  engine.setExternalActionProvider(null);
  assert.equal((await engine.act('lucia',searchAction,'unavailable-search')).outcome,'rejected');
  assert.equal(calls,0);
  assert.equal(engine.getState().agents.find(a=>a.id==='lucia')!.knowledge,undefined);
});

test('search results create private sourced knowledge and ignore sources or claims supplied by the action',async()=>{
  const {engine}=fixture();enableLearning(engine);let calls=0;let received:any;
  engine.setExternalActionProvider(async input=>{calls++;received=input;return structuredClone(searchResult);});
  const action={...searchAction,payload:{...searchAction.payload,summary:'Una app ya fue instalada.',sources:[{title:'Inventada',url:'https://fake.invalid'}]}};
  const event=await engine.act('lucia',action,'learning-sourced');
  assert.equal(event.kind,'learning');assert.equal(event.outcome,'applied');
  assert.equal(event.description,searchResult.summary);assert.deepEqual(event.data!.sources,searchResult.sources);assert.equal(event.data!.costUsd,.012);
  assert.equal(received.context.resident.id,'lucia');assert.equal('world' in received.context,false);
  const world=engine.getState(),lucia=world.agents.find(a=>a.id==='lucia')!,marcos=world.agents.find(a=>a.id==='marcos')!;
  assert.equal(lucia.knowledge!.length,1);assert.equal(lucia.knowledge![0].eventId,event.id);assert.equal(lucia.knowledge![0].confidence,'consulted_sources');
  assert(lucia.memories.some(memory=>memory.eventId===event.id&&memory.kind==='observed'&&memory.text.includes('https://example.org/turnos')));
  assert.equal(marcos.knowledge,undefined);assert(!marcos.memories.some(memory=>memory.eventId===event.id));
  assert(!JSON.stringify(engine.getObservation('marcos')).includes(searchResult.summary));
  assert.equal((engine.getObservation('lucia').recentKnowledge as any[])[0].eventId,event.id);
  assert.equal((await engine.act('lucia',action,'learning-sourced')).id,event.id);assert.equal(calls,1);
  assert.equal(engine.getState().agents.find(a=>a.id==='lucia')!.knowledge!.length,1);
});

test('learning capabilities and simulated cooldowns are explicit and checked at exact boundaries',async()=>{
  const {engine}=fixture();enableLearning(engine);let calls=0;
  engine.setExternalActionProvider(async input=>{calls++;return input.action.kind==='web_search'?structuredClone(searchResult):{kind:'consult',summary:'Consejo ficticio: aclara tu pregunta y sus supuestos.',sources:[],costUsd:.001,mentorId:String(input.action.payload?.mentorId),confidence:'fictional_advice'};});
  const context=engine.getObservation('lucia') as any;
  assert.equal(context.simulationLimits.webSearch,true);assert.equal(context.simulationLimits.realApps,false);
  assert(context.availableCouncil.some((mentor:any)=>mentor.id==='socrates'&&mentor.fictional));
  assert(context.actionsAvailable.some((action:any)=>action.kind==='web_search'));
  const search=await engine.act('lucia',searchAction,'cooldown-search');
  assert.equal((await engine.act('lucia',searchAction,'too-soon-search')).outcome,'rejected');
  await engine.mutate(world=>{world.simTime+=10*60_000;});
  const consult={kind:'consult',minutes:10,payload:{query:'Cómo aclarar una decisión cotidiana',mentorId:'socrates'}};
  const advice=await engine.act('lucia',consult,'first-consult');assert.equal(advice.outcome,'applied');
  assert.equal(engine.getState().agents.find(a=>a.id==='lucia')!.knowledge!.at(-1)!.confidence,'fictional_advice');
  assert.equal((await engine.act('lucia',consult,'too-soon-consult')).outcome,'rejected');
  assert.equal(calls,2);
  assert(!(engine.getObservation('lucia').actionsAvailable as any[]).some(action=>action.kind==='web_search'||action.kind==='consult'));
  await engine.mutate(world=>{world.simTime=advice.simTime+6*3_600_000;});
  assert.equal((await engine.act('lucia',consult,'next-consult')).outcome,'applied');
  await engine.mutate(world=>{world.simTime=search.simTime+24*3_600_000;});
  assert.equal((await engine.act('lucia',searchAction,'next-search')).outcome,'applied');assert.equal(calls,4);
});

test('an uncertain external action survives restart and requires explicit resume before one retry',async()=>{
  const f=fixture();let externalCalls=0,decisionCalls=0;
  await f.engine.mutate(world=>{for(const actor of world.agents)actor.nextDecisionAt=world.simTime+3_600_000;world.agents.find(a=>a.id==='lucia')!.nextDecisionAt=world.simTime;});
  f.engine.setDecisionProvider(async()=>{decisionCalls++;return searchAction;});f.engine.control({action:'mode',mode:'claude'});
  f.engine.setExternalActionProvider(async()=>{externalCalls++;throw new Error('No se confirmó la respuesta del proveedor.');});
  await f.engine.tick(f.advance(1000));
  const paused=f.engine.getState();assert.equal(paused.status,'paused');assert.equal(paused.pendingDecision!.externalStatus,'uncertain');
  assert.equal(paused.pendingDecision!.action!.kind,'web_search');assert.match(paused.pendingDecision!.externalError!,/No se confirmó/);
  assert.equal(paused.agents.find(a=>a.id==='lucia')!.knowledge,undefined);
  const restored=new SimulationEngine(f.storage,{now:f.now,decisionProvider:async()=>{decisionCalls++;return searchAction;}});
  restored.setExternalActionProvider(async()=>{externalCalls++;return structuredClone(searchResult);});
  await restored.tick(f.advance(1000));await restored.tick(f.advance(1000));
  assert.equal(externalCalls,1);assert.equal(decisionCalls,1);assert.equal(restored.getState().status,'paused');
  await assert.rejects(restored.act('lucia',searchAction,paused.pendingDecision!.id),/incierto/);assert.equal(externalCalls,1);
  restored.control({action:'resume'});await restored.tick(f.advance(1000));
  assert.equal(externalCalls,2);assert.equal(decisionCalls,1);assert.equal(restored.getState().pendingDecision,null);
  assert.equal(restored.getState().agents.find(a=>a.id==='lucia')!.knowledge!.length,1);
});

test('a pending ordinary Claude decision pauses on restart until explicit resume',async()=>{
  const f=fixture();enableLearning(f.engine);
  await f.engine.mutate(world=>{
    world.status='running';
    for(const actor of world.agents)actor.nextDecisionAt=world.simTime+3_600_000;
    world.agents.find(a=>a.id==='lucia')!.nextDecisionAt=world.simTime;
    world.pendingDecision={id:'interrupted-ordinary-decision',agentId:'lucia',simTime:world.simTime};
  });
  let calls=0;const identities:string[]=[];
  const restored=new SimulationEngine(f.storage,{now:f.now,decisionProvider:async context=>{calls++;identities.push(String(context.decisionId));return {kind:'wait',minutes:5};}});
  assert.equal(restored.getState().status,'paused');assert.match(restored.getState().pauseReason!,/resultado incierto/);
  assert.match(restored.getState().pauseReason!,/reanuda explícitamente/);
  await restored.tick(f.advance(1000));await restored.tick(f.advance(1000));
  assert.equal(calls,0);assert.equal(restored.getState().pendingDecision!.id,'interrupted-ordinary-decision');
  restored.control({action:'resume'});await restored.tick(f.advance(1000));
  assert.equal(calls,1);assert.deepEqual(identities,['interrupted-ordinary-decision']);
  assert.equal(restored.getState().pendingDecision,null);
  assert.equal(restored.getState().events.filter(event=>event.actionId==='interrupted-ordinary-decision').length,1);
});

test('ordinary pending-decision recovery preserves budget pauses and leaves local mode unchanged',async()=>{
  const f=fixture();
  await f.engine.mutate(world=>{
    world.mode='claude';world.status='budget_paused';
    world.pendingDecision={id:'budget-interrupted',agentId:'lucia',simTime:world.simTime};
  });
  const budgetStopped=new SimulationEngine(f.storage,{now:f.now});assert.equal(budgetStopped.getState().status,'budget_paused');
  await budgetStopped.mutate(world=>{world.mode='local';world.status='running';world.pauseReason=null;});
  const before=budgetStopped.getState(),localRestored=new SimulationEngine(f.storage,{now:f.now});
  assert.deepEqual(localRestored.getState(),before);
});

test('restart keeps the recorded cause of a paused decision whose response was invalid', async () => {
  const f = fixture();
  let calls = 0;
  const provider = async () => {
    calls++;
    throw new Error('Claude no devolvió un resultado estructurado válido. El consumo realizado permanece contabilizado.');
  };
  f.engine.setDecisionProvider(provider);
  f.engine.control({ action: 'mode', mode: 'claude' });
  await f.engine.tick(f.advance(1_000));
  const before = f.engine.getState();
  assert.equal(before.status, 'paused');
  assert.match(before.pauseReason!, /resultado estructurado válido/);
  assert.ok(before.pendingDecision);
  const restored = new SimulationEngine(f.storage, { now: f.now, decisionProvider: provider });
  assert.deepEqual(restored.getState(), before);
  await restored.tick(f.advance(1_000));
  assert.equal(calls, 1);
});

test('a persisted external result is applied after recovery without repeating the paid operation',async()=>{
  class CrashAfterResultStorage extends MemoryStorage {
    fail=true;
    saveWorld(value:any):void {
      super.saveWorld(value);
      if(this.fail&&value.pendingDecision?.externalStatus==='completed'&&!value.appliedActions[value.pendingDecision.id]) {this.fail=false;throw new Error('Interrupción después de guardar el resultado.');}
    }
  }
  const storage=new CrashAfterResultStorage();const engine=new SimulationEngine(storage,{now:()=>1_000_000});enableLearning(engine);let calls=0;
  engine.setExternalActionProvider(async()=>{calls++;return structuredClone(searchResult);});
  await assert.rejects(engine.act('lucia',searchAction,'crashed-learning'),/Interrupción/);
  assert(engine.getState().pendingDecision!.externalResult);assert.equal(engine.getState().agents.find(a=>a.id==='lucia')!.knowledge,undefined);
  const restored=new SimulationEngine(storage,{now:()=>1_000_000});enableLearning(restored);
  restored.setExternalActionProvider(async()=>{calls++;throw new Error('No debería repetir la consulta.');});
  restored.control({action:'resume'});
  const applied=await restored.act('lucia',searchAction,'crashed-learning');
  assert.equal(applied.outcome,'applied');assert.equal(calls,1);
  assert.equal(restored.getState().agents.find(a=>a.id==='lucia')!.knowledge!.length,1);
  assert.equal(restored.getState().pendingDecision,null);
});

test('invalid provider results never become claimed knowledge or executable source references',async()=>{
  const {engine}=fixture();enableLearning(engine);
  engine.setExternalActionProvider(async()=>({...structuredClone(searchResult),sources:[{title:'Referencia peligrosa',url:'javascript:alert(1)'}]}));
  await assert.rejects(engine.act('lucia',searchAction,'invalid-source'),/URL no permitida/);
  const saved=engine.getState();assert.equal(saved.status,'paused');assert.equal(saved.pendingDecision!.externalStatus,'uncertain');
  assert.equal(saved.agents.find(a=>a.id==='lucia')!.knowledge,undefined);
  assert(!saved.events.some(event=>event.kind==='learning'));
});

test('knowledge is bounded in prompts and resident storage while the event history remains intact',async()=>{
  const {engine}=fixture();enableLearning(engine);
  await engine.mutate(world=>{
    const actor=world.agents.find(a=>a.id==='lucia')!;
    actor.knowledge=Array.from({length:100},(_,index)=>({...structuredClone(searchResult),id:`knowledge-${index}`,eventId:`learning-event-${index}`,query:'Pregunta '.repeat(20),summary:'Aprendizaje detallado '.repeat(70),simTime:world.simTime-48*3_600_000+index,sources:Array.from({length:8},(_,source)=>({title:`Fuente ${source} ${'t'.repeat(130)}`,url:`https://example.org/${'a'.repeat(800)}/${source}`}))}));
    for(const entry of actor.knowledge)world.events.push({id:entry.eventId,simTime:entry.simTime,realTime:0,title:'Aprendizaje anterior',description:entry.summary,source:'claude',agentIds:['lucia'],kind:'learning'});
  });
  const before=engine.getState();const context=engine.getObservation('lucia') as any;
  assert(context.recentKnowledge.length<=6);assert(context.recentKnowledge.length>=2);
  assert(context.recentKnowledge.every((entry:any)=>entry.summary.length<=600&&entry.sources.length<=3&&entry.sources.every((source:any)=>source.title.length<=100&&source.url.length<=512)));
  assert(JSON.stringify(context).length<25_000);
  engine.setExternalActionProvider(async()=>structuredClone(searchResult));
  await engine.act('lucia',searchAction,'latest-knowledge');
  const after=engine.getState();const knowledge=after.agents.find(a=>a.id==='lucia')!.knowledge!;
  assert.equal(knowledge.length,100);assert.equal(knowledge[0].id,'knowledge-1');
  assert(before.events.every(event=>after.events.some(saved=>saved.id===event.id)));
  assert(after.events.some(event=>event.id==='learning-event-0'));
});

const SIM_MINUTE = 60_000;
const SIM_DAY = 24 * 60 * SIM_MINUTE;
const NOVEMBER = Date.parse('2026-11-11T00:00:00Z');
const firstEnvironmentalStart = (kind: string, from = NOVEMBER) => {
  const transition = environmentTransitions(from, from + 90 * SIM_DAY).find(item => item.phase === 'started' && item.kind === kind);
  assert(transition, `expected a scheduled ${kind} incident or weather change`);
  return transition;
};

test('civil dates reproducibly generate independent weather and incidents, including quiet days', () => {
  const end = NOVEMBER + 90 * SIM_DAY;
  const transitions = environmentTransitions(NOVEMBER, end);
  const ids = new Set(transitions.map(item => item.id));
  assert.equal(ids.size, transitions.length);
  assert(transitions.every((item, index) => index === 0 || item.at >= transitions[index - 1].at));
  for (const kind of ['rain', 'wind', 'heat', 'power_outage', 'water_outage', 'accident', 'maintenance', 'community']) {
    assert(transitions.some(item => item.kind === kind && item.phase === 'started'));
  }
  const daySignature = (day: number) => environmentTransitions(NOVEMBER + day * SIM_DAY, NOVEMBER + (day + 1) * SIM_DAY)
    .filter(item => item.phase === 'started').map(item => item.kind).join(',');
  assert(new Set([0, 7, 14, 21, 28, 35].map(daySignature)).size > 1);
  assert(Array.from({ length: 90 }, (_, day) => day).some(day => daySignature(day) === ''));
  const winter = transitions.find(item => item.kind === 'heat' && item.phase === 'started')!;
  assert(environmentAt(winter.at).weather.temperatureC < 25);
  assert.deepEqual(environmentTransitions(NOVEMBER, end), transitions);
  // The spring-forward night contains one less real hour before the same civil wake time.
  assert.equal(minutesUntilCivilTime(Date.parse('2026-03-28T22:30:00Z'), 7 * 60 + 15), 405);
});

test('an accident closes entry only while active and records its boundaries once across restart', async () => {
  const f = fixture();
  const accident = firstEnvironmentalStart('accident');
  await f.engine.mutate(world => {
    world.simTime = accident.at - 5 * SIM_MINUTE;
    for (const resident of world.agents) resident.nextDecisionAt = accident.at + SIM_DAY;
  });
  let calls = 0;
  const provider = async () => { calls++; throw new Error('An environmental transition cannot request a decision.'); };
  f.engine.setDecisionProvider(provider);
  f.engine.control({ action: 'mode', mode: 'claude' });
  f.engine.control({ action: 'speed', speed: 48 });
  assert.equal(f.engine.getState().events.filter(event => event.kind === 'environment').length, 0);
  await f.engine.tick(f.advance(15_000));
  const during = f.engine.getState();
  assert(during.environment!.incidents.some(incident => incident.kind === 'accident' && incident.affectedPlaceIds.includes('parque')));
  const notice = during.events.find(event => event.id === accident.id)!;
  assert.equal(notice.simTime, accident.at);
  assert.equal(notice.kind, 'environment');
  assert.equal(notice.outcome, undefined);
  assert.equal(notice.directEvidence, false);
  const access = (f.engine.getObservation('lucia').accessiblePlaces as { id: string; openNow: boolean }[]).find(place => place.id === 'parque');
  assert.equal(access?.openNow, false);
  const refused = await f.engine.act('lucia', { kind: 'travel', minutes: 15, destination: 'parque' }, 'closed-park');
  assert.equal(refused.outcome, 'rejected');
  const restored = new SimulationEngine(f.storage, { now: f.now, decisionProvider: provider });
  await restored.tick(f.advance(15_000));
  await restored.tick(f.advance(15_000));
  const after = restored.getState();
  assert(!after.environment!.incidents.some(incident => incident.kind === 'accident'));
  const notices = after.events.filter(event => event.kind === 'environment' && event.data?.kind === 'accident');
  assert.deepEqual(notices.map(event => event.data?.phase), ['started', 'ended']);
  assert.equal(notices[1].simTime, accident.at + 25 * SIM_MINUTE);
  assert.equal((await restored.act('lucia', { kind: 'travel', minutes: 15, destination: 'parque' }, 'reopened-park')).outcome, 'applied');
  assert.equal(after.opportunities.length, 0);
  assert.equal(calls, 0);
});

test('a world saved before weather support gains current conditions without retroactive history', async () => {
  const f = fixture();
  const outage = firstEnvironmentalStart('power_outage');
  await f.engine.mutate(world => { world.simTime = outage.at + SIM_MINUTE; });
  const oldWorld = f.engine.getState();
  delete oldWorld.environment;
  f.storage.saveWorld(oldWorld);
  const restored = new SimulationEngine(f.storage, { now: f.now });
  const { environment, ...unchanged } = restored.getState();
  assert.equal(environment?.services.electricity, false);
  assert.deepEqual(unchanged, oldWorld);
  assert.equal(restored.getState().events.filter(event => event.kind === 'environment').length, 0);
});

test('rain and wind lengthen trips within the action limit, and summer heat costs outdoor energy', async () => {
  for (const [kind, minutes, expected] of [['rain', 15, 20], ['wind', 118, 120]] as const) {
    const f = fixture();
    const weather = firstEnvironmentalStart(kind);
    await f.engine.mutate(world => { world.simTime = weather.at + SIM_MINUTE; });
    const event = await f.engine.act('lucia', { kind: 'travel', minutes, destination: 'plaza' }, `${kind}-travel`);
    assert.equal(event.outcome, 'applied');
    assert.equal(event.action?.minutes, expected);
    assert.equal(event.data?.weatherDelayMinutes, expected - minutes);
    const resident = f.engine.getState().agents.find(actor => actor.id === 'lucia')!;
    assert.equal(resident.activeAction!.endAt - resident.activeAction!.startAt, expected * SIM_MINUTE);
  }
  const summerHeat = firstEnvironmentalStart('heat', Date.parse('2027-06-01T00:00:00Z'));
  const f = fixture();
  await f.engine.mutate(world => {
    world.simTime = summerHeat.at + SIM_MINUTE;
    for (const resident of world.agents) { resident.energy = 70; resident.nextDecisionAt = world.simTime + SIM_DAY; }
    world.agents.find(resident => resident.id === 'lucia')!.location = 'plaza';
  });
  f.engine.control({ action: 'speed', speed: 48 });
  await f.engine.tick(f.advance(15_000));
  const after = f.engine.getState();
  const outside = after.agents.find(resident => resident.id === 'lucia')!;
  const inside = after.agents.find(resident => resident.id === 'marcos')!;
  assert(Math.abs(inside.energy - outside.energy - .18) < 1e-8);
});

test('service interruptions are scoped to affected places and expose the usable alternatives', async () => {
  const f = fixture();
  const power = firstEnvironmentalStart('power_outage');
  await f.engine.mutate(world => {
    world.simTime = power.at + SIM_MINUTE;
    world.agents.find(resident => resident.id === 'hugo')!.workDays = [0, 1, 2, 3, 4, 5, 6];
  });
  const contextAt = (id: string) => f.engine.getObservation(id) as {
    environment: { availableHere: { electricity: boolean; water: boolean } };
    leisureOptions: { label: string }[]; accessiblePlaces: { id: string; openNow: boolean }[];
    actionsAvailable: { kind: string }[];
  };
  assert.equal(contextAt('hugo').environment.availableHere.electricity, false);
  assert.equal(contextAt('lucia').environment.availableHere.electricity, true);
  assert(!contextAt('hugo').leisureOptions.some(option => option.label === 'Ver una película'));
  assert(!contextAt('hugo').actionsAvailable.some(action => action.kind === 'work'));
  const work = await f.engine.act('hugo', { kind: 'work', minutes: 20 }, 'work-without-electricity');
  assert.equal(work.outcome, 'rejected');
  assert.equal(work.issueKey, 'service-power');
  const water = firstEnvironmentalStart('water_outage');
  await f.engine.mutate(world => { world.simTime = water.at + SIM_MINUTE; });
  const during = contextAt('marcos');
  assert.equal(during.environment.availableHere.water, false);
  assert(!during.leisureOptions.some(option => option.label === 'Practicar una receta'));
  assert(during.leisureOptions.some(option => option.label === 'Apuntar ideas para cocinar'));
  assert.equal(during.accessiblePlaces.find(place => place.id === 'cafe')?.openNow, false);
  await f.engine.mutate(world => { world.simTime = water.at + 40 * SIM_MINUTE; });
  const restored = contextAt('marcos');
  assert.equal(restored.environment.availableHere.water, true);
  assert(restored.leisureOptions.some(option => option.label === 'Practicar una receta'));
  assert.equal(restored.accessiblePlaces.find(place => place.id === 'cafe')?.openNow, true);
});

test('late local routines include different quiet hobbies while other residents sleep', async () => {
  const f = fixture();
  const chosen = new Set(['dani', 'diego', 'tania', 'rosa']);
  const lateEvening = Date.parse('2026-11-11T22:40:00Z');
  await f.engine.mutate(world => {
    world.simTime = lateEvening;
    for (const resident of world.agents) {
      resident.energy = 80;
      resident.hunger = 20;
      resident.social = 70;
      resident.nextDecisionAt = chosen.has(resident.id) ? lateEvening : lateEvening + SIM_DAY;
    }
  });
  await f.engine.tick(f.advance(1000));
  const world = f.engine.getState();
  assert.equal(world.agents.find(resident => resident.id === 'rosa')!.activeAction?.kind, 'rest');
  const lateResidents = world.agents.filter(resident => ['dani', 'diego', 'tania'].includes(resident.id));
  assert(lateResidents.every(resident => resident.activeAction?.kind === 'leisure' && resident.location.startsWith('hogar-')));
  assert.equal(new Set(lateResidents.map(resident => resident.activity)).size, 3);
  // Practising an instrument is not a quiet hobby: nobody does it while the others sleep.
  assert(!lateResidents.some(resident => resident.activity === 'Practicando un instrumento'));
  assert(lateResidents.every(resident => /^[A-ZÁÉÍÓÚ][a-záéíóú]+(ando|iendo|yendo)\b/u.test(resident.activity)), lateResidents.map(resident => resident.activity).join(', '));
  assert.equal(world.stats.rejectedActions, 0);
});

test('tool events attribute a shared cancellation to the resident who performed it', async () => {
  const { engine } = fixture();
  const startAt = engine.getState().simTime + 3_600_000;
  const created = await engine.act('lucia', {
    kind: 'calendar', minutes: 5,
    payload: { operation: 'create', title: 'Paseo compartido', participantIds: ['lucia', 'marcos'], startAt, endAt: startAt + 600_000, location: 'parque' },
  }, 'shared-calendar');
  const cancelled = await engine.act('marcos', {
    kind: 'calendar', minutes: 5,
    payload: { operation: 'cancel', commitmentId: created.data?.commitmentId },
  }, 'cancel-shared-calendar');
  assert.equal(cancelled.outcome, 'applied');
  assert.deepEqual(cancelled.agentIds, ['lucia', 'marcos']);
  assert.equal(cancelled.data?.actorId, 'marcos');
  assert.equal(cancelled.data?.operation, 'cancel');
});
