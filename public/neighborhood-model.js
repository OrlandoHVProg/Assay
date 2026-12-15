import {trUI} from './language.js';
/** The scene is a view of the persisted world, never another simulation clock. */
export const NEIGHBORHOOD_PLACES = Object.freeze({
 'hogar-a': {x:-7.4,z:-4.2,label:trUI('Hogar A'),kind:'home'},
 'hogar-b': {x:-3.6,z:-4.3,label:trUI('Hogar B'),kind:'home'},
 'hogar-c': {x:-1.25,z:-4.25,label:trUI('Hogar C'),kind:'home'},
 'hogar-d': {x:2.7,z:-4.4,label:trUI('Hogar D'),kind:'home'},
 'hogar-e': {x:6.35,z:-4.0,label:trUI('Hogar E'),kind:'home'},
 'hogar-f': {x:-7.3,z:3.4,label:trUI('Hogar F'),kind:'home'},
 'hogar-g': {x:-3.6,z:3.45,label:trUI('Hogar G'),kind:'home'},
 plaza: {x:2.8,z:-1.95,label:'Plaza del Olmo',kind:'square'},
 mercado: {x:-7.35,z:-.05,label:trUI('Mercado'),kind:'market'},
 cafe: {x:2.7,z:3.5,label:'Café La Esquina',kind:'cafe'},
 cowork: {x:2.8,z:.05,label:trUI('Espacio Compartido'),kind:'work'},
 parque: {x:-2.4,z:-.1,label:'Parque del Río',kind:'park'},
 taller: {x:-1.15,z:3.5,label:trUI('Taller'),kind:'workshop'},
 centrocivico: {x:6.3,z:0,label:trUI('Centro cívico'),kind:'civic'},
});

export const RESIDENT_COLORS = ['#446e59','#bd785a','#6b7895','#a27d9d','#af934e','#548e8d','#9a684e','#75854a'];
export function residentColor(id) {
 let hash=0; for(const char of String(id)) hash=(hash*31+char.charCodeAt(0))>>>0;
 return RESIDENT_COLORS[hash%RESIDENT_COLORS.length];
}
const clamp = n=>Math.max(0,Math.min(1,n));
const coordinate = id => NEIGHBORHOOD_PLACES[id] || {x:0,z:1.65,label:'Puerto Claro',kind:'unknown'};
const symbolOffset = place => ['home','market','work','workshop','cafe','civic'].includes(place.kind)?1.02:.2;

const smoothstep = (start,end,value) => {
 const t=clamp((value-start)/(end-start));
 return t*t*(3-2*t);
};

// Seasonal approximation for Madrid using NOAA's solar equations in UTC.
// The display clock applies Europe/Madrid to the same instant, including DST.
// https://gml.noaa.gov/grad/solcalc/solareqns.PDF
function approximateSolarHours(simTime) {
 const fallback={hour:12,sunrise:7,sunset:17};
 if(!Number.isFinite(simTime))return fallback;
 const date=new Date(simTime),year=date.getUTCFullYear();
 const yearStart=Date.UTC(year,0,1),yearEnd=Date.UTC(year+1,0,1);
 if(!Number.isFinite(yearStart)||!Number.isFinite(yearEnd))return fallback;
 const dayMs=86_400_000;
 const gamma=2*Math.PI*(simTime-yearStart-dayMs/2)/(yearEnd-yearStart);
 const equation=229.18*(.000075+.001868*Math.cos(gamma)-.032077*Math.sin(gamma)
  -.014615*Math.cos(2*gamma)-.040849*Math.sin(2*gamma));
 const declination=.006918-.399912*Math.cos(gamma)+.070257*Math.sin(gamma)
  -.006758*Math.cos(2*gamma)+.000907*Math.sin(2*gamma)-.002697*Math.cos(3*gamma)+.00148*Math.sin(3*gamma);
 const radians=Math.PI/180,latitude=40.42*radians,longitude=-3.70;
 const hourAngle=Math.acos(Math.cos(90.833*radians)/(Math.cos(latitude)*Math.cos(declination))
  -Math.tan(latitude)*Math.tan(declination))/radians;
 const solarNoon=720-4*longitude-equation;
 return {hour:((simTime%dayMs)+dayMs)%dayMs/3_600_000,sunrise:(solarNoon-4*hourAngle)/60,sunset:(solarNoon+4*hourAngle)/60};
}

/** Approximate seasonal daylight at the confirmed simulation time. */
export function neighborhoodLighting(world) {
 const simTime=world?.simTime;
 const {hour,sunrise,sunset}=approximateSolarHours(simTime);
 const dawnStart=sunrise-.65,dayStart=sunrise+.35,duskStart=sunset-.33,nightStart=sunset+.65;
 const phase=hour<dawnStart||hour>=nightStart?'night':hour<dayStart?'dawn':hour<duskStart?'day':'dusk';
 const daylight=smoothstep(dawnStart,dayStart,hour)*(1-smoothstep(duskStart,nightStart,hour));
 const twilight=4*daylight*(1-daylight);
 const dayProgress=clamp((hour-dawnStart)/(nightStart-dawnStart));
 const hoursAfterDusk=hour<dawnStart?hour+24-nightStart:hour-nightStart;
 const sunAcross=phase==='night'?1-clamp(hoursAfterDusk/(24-nightStart+dawnStart)):dayProgress;
 const sunHeight=phase==='night'?0:Math.sin(Math.PI*dayProgress);
 const weather=world?.environment?.weather;
 const cloudCover=Number.isFinite(weather?.cloudCover)?clamp(weather.cloudCover):0;
 const precipitation=Number.isFinite(weather?.precipitation)?clamp(weather.precipitation):0;
 const incidents=Array.isArray(world?.environment?.incidents)?world.environment.incidents:[];
 const unpoweredPlaceIds=[...new Set(incidents
  .filter(incident=>incident?.kind==='power_outage'&&Number.isFinite(incident.startsAt)&&Number.isFinite(incident.endsAt)
   &&incident.startsAt<=simTime&&simTime<incident.endsAt&&Array.isArray(incident.affectedPlaceIds))
  .flatMap(incident=>incident.affectedPlaceIds.filter(id=>typeof id==='string'&&id)))].sort();
 return {phase,daylight,twilight,sunAcross,sunHeight,cloudCover,precipitation,lamps:1-smoothstep(.18,.6,daylight),unpoweredPlaceIds};
}

const ACTION_BUBBLES = Object.freeze({
 eat:{icon:'food',label:trUI('Comiendo')},rest:{icon:'moon',label:trUI('Descansando')},
 web_search:{icon:'search',label:trUI('Aprendiendo en la web')},consult:{icon:'conversation',label:trUI('Consultando al Council')},
 work:{icon:'tool',label:trUI('Trabajando')},talk:{icon:'conversation',label:trUI('Conversando')},
 travel:{icon:'pin',label:trUI('De camino')},reflect:{icon:'thinking',label:trUI('Reflexionando')},
 note:{icon:'book',label:trUI('Registrando una nota')},calendar:{icon:'calendar',label:trUI('Organizando un compromiso')},
 shop:{icon:'wallet',label:trUI('Gestionando la compra')},leisure:{icon:'sun',label:trUI('Tiempo de ocio')},
 wait:{icon:'clock',label:trUI('Esperando')},
});

/** Badges describe saved actions or measured needs; they never invent private thoughts. */
export function residentVisualState(agent,simTime) {
 const action=agent?.activeAction;
 let bubble;
 if(action) {
  const known=ACTION_BUBBLES[action.kind];
  bubble=known?{...known,kind:action.kind}:{icon:'activity',label:trUI('Actividad registrada'),kind:'activity'};
 } else if(typeof agent?.energy==='number'&&agent.energy<22) {
  bubble={icon:'energy',label:trUI('Energía baja'),kind:'need'};
 } else if(typeof agent?.hunger==='number'&&agent.hunger>62) {
  bubble={icon:'food',label:trUI('Hambre alta'),kind:'need'};
 } else if(typeof agent?.social==='number'&&agent.social<35) {
  bubble={icon:'people',label:trUI('Contacto social bajo'),kind:'need'};
 } else bubble={icon:'clock',label:trUI('Disponible'),kind:'wait'};
 const reflections=(Array.isArray(agent?.memories)?agent.memories:[])
  .filter(memory=>memory?.kind==='reflection'&&typeof memory.text==='string'&&memory.text.trim()
   &&Number.isFinite(memory.simTime)&&Number.isFinite(simTime)&&memory.simTime<=simTime)
  .sort((a,b)=>b.simTime-a.simTime||String(b.id).localeCompare(String(a.id)));
 if(reflections.length)bubble.detail=`${trUI("Reflexión registrada:")} ${reflections[0].text.trim()}`;
 return bubble;
}

const INTERIOR_SLOTS = Object.freeze({
 bedroom:[[-.64,.12],[-.32,.12],[-.48,-.09]],
 kitchen:[[.27,-.14],[.59,-.14],[.43,.07]],
 living:[[-.26,.43],[.06,.43],[.38,.43]],
});

/** Room placements are schematic, while presence comes strictly from persisted location. */
export function interiorResidentPosition(agent,slot,houseId) {
 const house=NEIGHBORHOOD_PLACES[houseId];
 const kind=agent?.activeAction?.kind||agent?.kind;
 if(house?.kind!=='home'||agent?.location!==houseId||kind==='travel')return null;
 const room=kind==='rest'?'bedroom':kind==='eat'?'kitchen':'living';
 const index=Number.isInteger(slot)&&slot>=0?slot%3:0;
 const [x,z]=INTERIOR_SLOTS[room][index];
 return {x:house.x+x,z:house.z+z,y:.18,room};
}

export function neighborhoodFrame(world,{interiorHouseId=null}={}) {
 const agents=Array.isArray(world?.agents)?world.agents:[];
 const groups=new Map();
 for(const agent of [...agents].sort((a,b)=>String(a.id).localeCompare(String(b.id)))) {
  const ids=groups.get(agent.location)||[];ids.push(agent.id);groups.set(agent.location,ids);
 }
 return agents.map(agent=>{
  const start=coordinate(agent.location), action=agent.activeAction;
  const traveling=action?.kind==='travel' && Object.hasOwn(NEIGHBORHOOD_PLACES,action.destination);
  const duration=Number(action?.endAt)-Number(action?.startAt);
  const progress=traveling&&duration>0?clamp((Number(world.simTime)-Number(action.startAt))/duration):0;
  const destination=traveling?coordinate(action.destination):start;
  const group=groups.get(agent.location)||[],slot=Math.max(0,group.indexOf(agent.id));
  // Occupants are symbols outside the building so roofs never conceal a person.
  const offsetX=(slot-(group.length-1)/2)*.47;
  const offsetZ=symbolOffset(start),destinationOffset=symbolOffset(destination);
  const x=traveling?start.x+(destination.x-start.x)*progress:start.x+offsetX;
  const z=traveling?start.z+offsetZ+(destination.z+destinationOffset-start.z-offsetZ)*progress:start.z+offsetZ;
  const placeName=world.places?.find(place=>place.id===agent.location)?.name||start.label;
  const destinationName=traveling?(world.places?.find(place=>place.id===action.destination)?.name||destination.label):null;
  const interior=interiorResidentPosition(agent,slot,interiorHouseId);
  return {id:String(agent.id),name:String(agent.name||trUI('Habitante')),activity:String(agent.activity||trUI('Disponible')),
   location:agent.location,locationLabel:traveling?`${trUI("En camino a")} ${destinationName}`:placeName,
   kind:action?.kind||'wait',actionId:action?.id||null,traveling,progress,x,z,
   bubble:residentVisualState(agent,world.simTime),interior:Boolean(interior),y:0,...(interior||{}),
   heading:traveling?Math.atan2(destination.x-start.x,destination.z-start.z):0,
   color:residentColor(agent.id),running:world.status==='running'};
 });
}
