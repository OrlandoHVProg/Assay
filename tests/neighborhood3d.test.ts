import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import * as THREE from '../public/vendor/three-0.187.0/three.module.js';
import * as cameraHelpers from '../public/neighborhood-camera.js';
import {buildHouseCutaway} from '../public/neighborhood-interiors.js';
import {neighborhoodFrame, neighborhoodLighting, NEIGHBORHOOD_PLACES, residentColor, residentVisualState, interiorResidentPosition} from '../public/neighborhood-model.js';
import {trUI} from '../public/language.js';
import {mountNeighborhood3D} from '../public/neighborhood3d.js';

const resident = (id='a')=>({id,name:`Persona ${id}`,location:'hogar-a',activity:'Comiendo',activeAction:{id:`action-${id}`,kind:'eat',startAt:0,endAt:100}});
const world = (agents:any[],simTime=50,status='running')=>({agents,simTime,status,places:[]});

test('el barrio representa cada residente con su actividad guardada sin modificar el mundo',()=>{
 const input=world(Array.from({length:16},(_,i)=>resident(String(i))));const before=JSON.stringify(input);
 const frame=neighborhoodFrame(input);assert.equal(frame.length,16);assert.equal(new Set(frame.map(p=>p.id)).size,16);
 assert.ok(frame.every(p=>p.activity==='Comiendo'&&p.locationLabel==='Hogar A'));
 assert.equal(JSON.stringify(input),before);
 assert.equal(new Set(frame.map(p=>p.x)).size,16);
});

test('un viaje sigue únicamente el reloj simulado y no anticipa la llegada',()=>{
 const person={...resident(),location:'parque',activity:'En camino',activeAction:{id:'travel',kind:'travel',startAt:100,endAt:200,destination:'hogar-b'}};
 const start=neighborhoodFrame(world([person],100))[0],middle=neighborhoodFrame(world([person],150))[0],end=neighborhoodFrame(world([person],200))[0];
 assert.equal(start.x,NEIGHBORHOOD_PLACES.parque.x);
 assert.equal(end.x,NEIGHBORHOOD_PLACES['hogar-b'].x);
 assert.equal(middle.x,(start.x+end.x)/2);assert.equal(middle.z,(start.z+end.z)/2);
 assert.equal(middle.progress,.5);assert.equal(middle.locationLabel,'En camino a Hogar B');
 assert.equal(neighborhoodFrame(world([person],90))[0].progress,0);assert.equal(neighborhoodFrame(world([person],250))[0].progress,1);
});

test('pausar conserva exactamente la posición del instante recibido',()=>{
 const person={...resident(),activeAction:{id:'travel',kind:'travel',startAt:0,endAt:100,destination:'plaza'}};
 const running=neighborhoodFrame(world([person],55))[0],paused=neighborhoodFrame(world([person],55,'paused'))[0];
 assert.equal(running.x,paused.x);assert.equal(running.z,paused.z);assert.equal(paused.running,false);
});

test('el orden de la respuesta no mueve a personas que comparten ubicación',()=>{
 const a=resident('a'),b=resident('b'),c=resident('c');
 const before=Object.fromEntries(neighborhoodFrame(world([a,b,c])).map(p=>[p.id,[p.x,p.z]]));
 const after=Object.fromEntries(neighborhoodFrame(world([c,a,b])).map(p=>[p.id,[p.x,p.z]]));
 assert.deepEqual(before,after);assert.equal(residentColor('a'),residentColor('a'));
});

test('un destino desconocido no fabrica un recorrido y un mundo vacío sigue vacío',()=>{
 const person={...resident(),activeAction:{id:'travel',kind:'travel',startAt:0,endAt:100,destination:'inventado'}};
 const frame=neighborhoodFrame(world([person]))[0];assert.equal(frame.traveling,false);assert.equal(frame.progress,0);
 assert.deepEqual(neighborhoodFrame(null),[]);assert.deepEqual(neighborhoodFrame({}),[]);
});

test('el módulo se importa sin navegador ni GPU y mount devuelve fallback sin DOM',()=>{
 assert.equal(mountNeighborhood3D(null),null);assert.equal(mountNeighborhood3D({}),null);
});

test('la iluminación respeta Madrid en verano e invierno y enlaza amanecer y ocaso suavemente',()=>{
 const at=(value:string)=>neighborhoodLighting({simTime:Date.parse(value)});
 const dawn=at('2026-11-11T06:30:00Z');
 const summerDawn=at('2026-06-21T04:30:00Z');
 const day=at('2026-11-11T11:00:00Z');
 const dusk=at('2026-11-11T17:00:00Z');
 const summerDusk=at('2026-06-21T19:45:00Z');
 const night=at('2026-11-11T22:00:00Z');
 assert.equal(dawn.phase,'dawn');assert.equal(summerDawn.phase,'dawn');
 assert.equal(day.phase,'day');assert.equal(dusk.phase,'dusk');assert.equal(night.phase,'night');
 assert.equal(night.daylight,0);assert.equal(day.daylight,1);
 assert.ok(dawn.daylight>0&&dawn.daylight<day.daylight);assert.ok(dusk.daylight>0&&dusk.daylight<day.daylight);
 assert.ok(at('2026-11-11T06:00:00Z').daylight<dawn.daylight);
 assert.ok(at('2026-11-11T17:20:00Z').daylight<dusk.daylight);
 assert.equal(at('2026-11-11T18:00:00Z').phase,'night');
 assert.equal(at('2026-06-21T18:00:00Z').phase,'day');
 assert.equal(summerDusk.phase,'dusk');assert.equal(at('2026-06-21T20:30:00Z').phase,'night');
 const beforeMidnight=at('2026-11-11T22:59:59Z'),afterMidnight=at('2026-11-11T23:00:01Z');
 assert.ok(Math.abs(beforeMidnight.sunAcross-afterMidnight.sunAcross)<.001);
 assert.ok(night.lamps>summerDawn.lamps&&summerDawn.lamps>day.lamps);
});

test('el clima usa los datos de la instantánea sin adelantar el tiempo ni cambiar la fase',()=>{
 const simTime=Date.parse('2026-11-11T11:00:00Z');
 const input={simTime,environment:{weather:{kind:'rain',cloudCover:.9,precipitation:.75}}};
 const before=structuredClone(input),first=neighborhoodLighting(input),paused=neighborhoodLighting({...input,status:'paused'});
 assert.equal(first.phase,'day');assert.equal(first.daylight,1);
 assert.equal(first.cloudCover,.9);assert.equal(first.precipitation,.75);
 assert.deepEqual(paused,first);assert.deepEqual(input,before);
 assert.equal(neighborhoodLighting({simTime}).cloudCover,0);
 assert.equal(neighborhoodLighting({simTime}).precipitation,0);
});

test('solo un corte eléctrico activo deja sin luz los lugares que indica el incidente',()=>{
 const simTime=Date.parse('2026-11-11T21:00:00Z');
 const incidents=[
  {kind:'power_outage',startsAt:simTime,endsAt:simTime+1000,affectedPlaceIds:['hogar-e','cowork','hogar-e']},
  {kind:'power_outage',startsAt:simTime-1000,endsAt:simTime,affectedPlaceIds:['parque']},
  {kind:'power_outage',startsAt:simTime+2000,endsAt:simTime+3000,affectedPlaceIds:['plaza']},
  {kind:'water_outage',startsAt:simTime,endsAt:simTime+3000,affectedPlaceIds:['cafe']},
 ];
 const input={simTime,environment:{services:{electricity:false},incidents}};
 assert.deepEqual(neighborhoodLighting(input).unpoweredPlaceIds,['cowork','hogar-e']);
 assert.deepEqual(neighborhoodLighting({...input,simTime:simTime+1000}).unpoweredPlaceIds,[]);
 assert.deepEqual(neighborhoodLighting({...input,simTime:simTime+2000}).unpoweredPlaceIds,['plaza']);
});

function mountRenderProbe(){
 const frames:((time:number)=>void)[]=[],renders:any[]=[];
 const metrics={width:960,measurements:0,visibilityChanges:0};
 const motion={matches:false,change:()=>{},addEventListener(_:string,callback:()=>void){this.change=callback;},removeEventListener(){}};
 type BoxEntry={target:unknown,borderBoxSize:{inlineSize:number}[]};
 let resizeObserver!:ProbeResizeObserver;
 class ProbeResizeObserver {
  targets=new Set<unknown>();
  callback:(entries:BoxEntry[])=>void;
  constructor(callback:(entries:BoxEntry[])=>void){this.callback=callback;resizeObserver=this;}
  observe(target:unknown){this.targets.add(target);}
  disconnect(){this.targets.clear();}
  notify(targets:unknown[],width:number){this.callback(targets.map(target=>({target,borderBoxSize:[{inlineSize:width}]})));}
 }
 class RenderProbe {
  shadowMap={};
  setPixelRatio(){} setSize(){} dispose(){} forceContextLoss(){}
  render(scene:THREE.Scene){
   const emitters=new Map<THREE.Material,number>();
   const litWindows=new Set<string>();
   let pointLights=0,streetLamps=0;
   scene.traverse((object:any)=>{
    if(object.isPointLight)pointLights++;
    if(object.isMesh&&object.material?.emissive?.getHex()&&object.material.emissiveIntensity>0){
     emitters.set(object.material,(emitters.get(object.material)||0)+1);
     if(object.geometry.type==='SphereGeometry')streetLamps++;
     if(object.geometry.type==='BoxGeometry'){
      const location=object.parent.position;
      const place=Object.entries(NEIGHBORHOOD_PLACES).find(([,value])=>value.x===location.x&&value.z===location.z);
      if(place)litWindows.add(place[0]);
     }
    }
   });
   const rain=scene.children.find((object:any)=>object.isLineSegments);
   const traveler=scene.children.find(object=>object.userData.residentId==='viajero');
   renders.push({sky:(scene.background as THREE.Color).getHex(),sun:(scene.children.find((object:any)=>object.isDirectionalLight) as THREE.DirectionalLight).intensity,
    emitterGroups:[...emitters.values()].sort((a,b)=>a-b),pointLights,litWindows,streetLamps,
    rain:Boolean(rain?.visible),rainY:rain?.position.y,travelerX:traveler?.position.x,legAngle:traveler?.children[1].rotation.x});
  }
 }
 function element(){
  let hidden=false;
  return {children:[] as any[],className:'',dataset:{},style:{setProperty(){}},classList:{add(){},remove(){},toggle(){}},
   get hidden(){return hidden;},
   set hidden(next:boolean){if(this.className==='neighborhood3d-place')metrics.visibilityChanges++;hidden=next;},
   get offsetWidth(){if(this.className==='neighborhood3d-place')metrics.measurements++;return hidden?0:60;},
   append(...children:any[]){this.children.push(...children);},remove(){},getContext:()=>({}),getBoundingClientRect:()=>({width:metrics.width,height:560}),
   setAttribute(){},addEventListener(){},removeEventListener(){}};
 }
 // Keep actual Three geometries, materials, projection and the scene update path.
 // Substitute only the WebGL renderer and the DOM so the test can run without a browser.
 const context=vm.createContext({trUI,...cameraHelpers,THREE:{...THREE,WebGLRenderer:RenderProbe},NEIGHBORHOOD_PLACES,neighborhoodFrame,neighborhoodLighting,buildHouseCutaway,
  icon:()=>'',performance:{now:()=>0},requestAnimationFrame:(callback:(time:number)=>void)=>frames.push(callback),cancelAnimationFrame(){},
  document:{createElement:element,hidden:false,addEventListener(){},removeEventListener(){}},addEventListener(){},removeEventListener(){},
  matchMedia:(query:string)=>query.includes('reduced-motion')?motion:null,ResizeObserver:ProbeResizeObserver});
 const source=readFileSync(new URL('../public/neighborhood3d.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'').replace(/^export function /m,'function ');
 vm.runInContext(source,context);
 const host=element(),view=vm.runInContext('mountNeighborhood3D',context)(host);
 const paint=()=>{const frame=frames.shift();assert.ok(frame);frame((renders.length+1)*100);return renders.at(-1);};
 const draw=(input:any)=>{view.update(input);return paint();};
 return {host,view,paint,draw,metrics,motion,resizeObserver};
}

test('el render Three cambia luz, comparte materiales nocturnos y oculta la lluvia en tiempo seco',()=>{
 const {host,view,draw}=mountRenderProbe();
 const snapshot=(iso:string,weather?:{cloudCover:number;precipitation:number})=>({simTime:Date.parse(iso),agents:[],status:'running',environment:weather?{weather}:undefined});
 const clear=draw(snapshot('2026-11-11T11:00:00Z'));
 const rain=draw(snapshot('2026-11-11T11:00:00Z',{cloudCover:.85,precipitation:.75}));
 const dawn=draw(snapshot('2026-11-11T06:30:00Z'));
 const night=draw(snapshot('2026-11-11T22:00:00Z'));
 assert.equal(clear.rain,false);assert.equal(rain.rain,true);assert.ok(rain.sun<clear.sun);
 assert.notEqual(clear.sky,rain.sky);assert.notEqual(dawn.sky,night.sky);assert.ok(night.sun<dawn.sun&&dawn.sun<clear.sun);
 assert.deepEqual(clear.emitterGroups,[]);assert.equal(night.emitterGroups.length,2);
 assert.ok(night.emitterGroups.every((count:number)=>count>1));assert.equal(night.pointLights,0);
 assert.equal(night.rain,false);assert.equal(host.children[0].dataset.lightPhase,'night');
 const nightSnapshot=snapshot('2026-11-11T22:00:00Z');
 const outage={kind:'power_outage',startsAt:nightSnapshot.simTime,endsAt:nightSnapshot.simTime+1000,affectedPlaceIds:['cowork','hogar-e']};
 const during=draw({...nightSnapshot,environment:{incidents:[outage]}});
 assert.equal(during.streetLamps,night.streetLamps);
 assert.deepEqual(during.litWindows,new Set([...night.litWindows].filter(id=>!outage.affectedPlaceIds.includes(String(id)))));
 assert.ok(night.litWindows.has('cowork')&&night.litWindows.has('hogar-e'));
 const publicOutage=draw({...nightSnapshot,environment:{incidents:[{...outage,affectedPlaceIds:['plaza']}]}});
 assert.equal(publicOutage.streetLamps,3);
 assert.deepEqual(publicOutage.litWindows,night.litWindows);
 const restored=draw({...nightSnapshot,simTime:outage.endsAt,environment:{incidents:[outage]}});
 assert.deepEqual(restored.litWindows,night.litWindows);
 assert.equal(restored.streetLamps,night.streetLamps);
 view.dispose();
});

test('los rótulos del mapa se miden al montar y conservan sus tamaños y visibilidad entre fotogramas',()=>{
 const {host,view,paint,draw,metrics,resizeObserver}=mountRenderProbe();
 const stage=host.children[0],places=stage.children[1].children;
 const reads=places.length;
 assert.equal(metrics.measurements,reads);
 draw(world([]));
 const initialVisibility=places.filter((label:any)=>!label.hidden).length;
 assert.ok(initialVisibility>0);

 metrics.width=390;
 resizeObserver.notify([stage],390);
 paint();
 assert.equal(metrics.measurements,reads);
 // Larger label boxes cause actual collisions. The new size comes from the observer, with no layout reads.
 resizeObserver.notify(places,900);
 paint();
 assert.ok(places.filter((label:any)=>!label.hidden).length<initialVisibility);
 assert.ok(places.some((label:any)=>label.hidden));
 const writes=metrics.visibilityChanges;
 draw(world([],100));
 draw(world([],150));
 assert.equal(metrics.measurements,reads);
 assert.equal(metrics.visibilityChanges,writes);
 view.dispose();
 assert.equal(resizeObserver.targets.size,0);
});

test('el movimiento reducido conserva la lluvia y el destino del residente sin zancada ni desplazamiento animado',()=>{
 const {view,draw,paint,motion}=mountRenderProbe();
 const simTime=Date.parse('2026-11-11T11:00:01Z');
 const traveler={...resident('viajero'),location:'parque',activeAction:{kind:'travel',startAt:simTime-23,endAt:simTime+77,destination:'hogar-b'}};
 const input={...world([traveler],simTime),environment:{weather:{cloudCover:.85,precipitation:.75}}};
 const ordinary=draw(input);
 assert.equal(ordinary.rain,true);
 assert.notEqual(ordinary.rainY,0);
 assert.ok(Math.abs(ordinary.legAngle)>.05);
 const next={...input,simTime:simTime+10};
 const moving=draw(next);
 const target=neighborhoodFrame(next)[0].x;
 assert.notEqual(moving.travelerX,target);

 motion.matches=true;motion.change();
 const reduced=paint();
 assert.equal(reduced.rain,true);
 assert.equal(reduced.rainY,0);
 assert.equal(reduced.legAngle,0);
 assert.equal(reduced.travelerX,target);
 view.dispose();
});

test('los iconos muestran la acción guardada aunque el texto de actividad o las necesidades difieran',()=>{
 const expected={eat:['food','Comiendo'],rest:['moon','Descansando'],work:['tool','Trabajando'],talk:['conversation','Conversando'],travel:['pin','De camino'],reflect:['thinking','Reflexionando'],note:['book','Registrando una nota'],calendar:['calendar','Organizando un compromiso'],shop:['wallet','Gestionando la compra'],leisure:['sun','Tiempo de ocio'],wait:['clock','Esperando']};
 for(const [kind,[icon,label]] of Object.entries(expected)) {
  const person={...resident(),activity:'Otro texto anterior',hunger:100,energy:0,social:0,activeAction:{...resident().activeAction,kind}};
  assert.deepEqual(residentVisualState(person,50),{kind,icon,label});
 }
 assert.deepEqual(residentVisualState({activeAction:{kind:'inventado'},hunger:100},50),{icon:'activity',label:'Actividad registrada',kind:'activity'});
});

test('las necesidades solo aparecen sin acción y nunca se convierten en pensamientos supuestos',()=>{
 assert.deepEqual(residentVisualState({energy:10,hunger:100,social:0},50),{icon:'energy',label:'Energía baja',kind:'need'});
 assert.deepEqual(residentVisualState({energy:80,hunger:70,social:0},50),{icon:'food',label:'Hambre alta',kind:'need'});
 assert.deepEqual(residentVisualState({energy:80,hunger:20,social:20},50),{icon:'people',label:'Contacto social bajo',kind:'need'});
 assert.deepEqual(residentVisualState({},50),{icon:'clock',label:'Disponible',kind:'wait'});
 assert.equal(neighborhoodFrame(world([{...resident(),activeAction:null,energy:10}]))[0].bubble.detail,undefined);
});

test('el detalle del bocadillo usa solo la última reflexión ya registrada y no altera las memorias',()=>{
 const memories=[
  {id:'newer',kind:'reflection',text:'Prefiero caminar hoy.',simTime:40},
  {id:'initial',kind:'initial',text:'No es una reflexión ejecutada.',simTime:45},
  {id:'observed',kind:'observed',text:'Un mensaje no es su pensamiento.',simTime:49},
  {id:'future',kind:'reflection',text:'Todavía no ocurrió.',simTime:90},
  {id:'older',kind:'reflection',text:'Antes prefería el autobús.',simTime:20},
 ];
 const person={...resident(),memories};const input=world([person]);const before=JSON.stringify(input);
 assert.equal(neighborhoodFrame(input)[0].bubble.detail,'Reflexión registrada: Prefiero caminar hoy.');
 assert.equal(neighborhoodFrame(world([{...person,memories:[...memories].reverse()}]))[0].bubble.detail,'Reflexión registrada: Prefiero caminar hoy.');
 assert.equal(JSON.stringify(input),before);
 assert.equal(residentVisualState({...person,memories:memories.filter(m=>m.kind!=='reflection')},50).detail,undefined);
});

test('acercar un hogar sitúa únicamente sus ocupantes reales dentro y conserva el mundo',()=>{
 const people=[resident('c'),resident('a'),resident('b')];const input=world(people);const before=JSON.stringify(input);
 const house=NEIGHBORHOOD_PLACES['hogar-a'];
 const inside=neighborhoodFrame(input,{interiorHouseId:'hogar-a'});
 assert.equal(inside.length,3);assert.ok(inside.every(p=>p.interior&&p.room==='kitchen'&&p.y===.18));
 assert.equal(new Set(inside.map(p=>`${p.x},${p.z}`)).size,3);
 assert.ok(inside.every(p=>Math.abs(p.x-house.x)<1.65/2&&Math.abs(p.z-house.z)<1.25/2));
 const reordered=neighborhoodFrame(world([...people].reverse()),{interiorHouseId:'hogar-a'});
 assert.deepEqual(Object.fromEntries(inside.map(p=>[p.id,[p.x,p.z,p.y]])),Object.fromEntries(reordered.map(p=>[p.id,[p.x,p.z,p.y]])));
 assert.equal(JSON.stringify(input),before);
 const otherHome=neighborhoodFrame(input,{interiorHouseId:'hogar-b'});
 assert.ok(otherHome.every(p=>!p.interior&&p.y===0));
 assert.deepEqual(otherHome.map(p=>[p.x,p.z]),neighborhoodFrame(input).map(p=>[p.x,p.z]));
});

test('los interiores no adelantan llegadas ni retienen a personas que están viajando',()=>{
 const leaving={...resident('leaving'),activeAction:{id:'leave',kind:'travel',startAt:0,endAt:100,destination:'plaza'}};
 const arriving={...resident('arriving'),location:'parque',activeAction:{id:'arrive',kind:'travel',startAt:0,endAt:100,destination:'hogar-a'}};
 for(const simTime of [0,50,100]) {
  const input=world([leaving,arriving],simTime);
  const ordinary=neighborhoodFrame(input),focused=neighborhoodFrame(input,{interiorHouseId:'hogar-a'});
  assert.ok(focused.every(p=>!p.interior));
  assert.deepEqual(focused.map(p=>[p.x,p.z]),ordinary.map(p=>[p.x,p.z]));
 }
 assert.equal(interiorResidentPosition({...resident(),activeAction:{kind:'travel',destination:'inventado'}},0,'hogar-a'),null);
 assert.equal(interiorResidentPosition(resident(),0,'plaza'),null);
 assert.equal(interiorResidentPosition(resident(),0,'hogar-b'),null);
 const rest=interiorResidentPosition({...resident(),activeAction:{kind:'rest'}},0,'hogar-a');
 const work=interiorResidentPosition({...resident(),activeAction:{kind:'work'}},0,'hogar-a');
 assert.equal(rest?.room,'bedroom');assert.equal(work?.room,'living');
});
