import {trUI} from './language.js';
import * as THREE from './vendor/three-0.187.0/three.module.js';
import {NEIGHBORHOOD_PLACES, neighborhoodFrame, neighborhoodLighting} from './neighborhood-model.js';
import {buildHouseCutaway} from './neighborhood-interiors.js';
import {projectResidentAnchor,dragTarget,groundPoint,focusedHouse,stackLabels,placeNames,MIN_ZOOM,MAX_ZOOM} from './neighborhood-camera.js';
import {icon} from './icons.js';

const COLORS = {ground:0xe5e8d6,sidewalk:0xf3efdf,road:0xd0d2bd,stone:0xe4ddca,terracotta:0xb4795a,roof:0x8c765e,leaf:0x759463,darkLeaf:0x4d7358,wood:0x8c7151,water:0x91b8ac,wall:0xe6cfac,glass:0x668b86};
const WINDOW_COLOR=0x72988a,LAMP_COLOR=0xf7e9b1;
const WINDOW_GLOW={emissive:0xffcc78,emissiveIntensity:0};
const LAMP_GLOW={emissive:0xffd782,emissiveIntensity:0};
const smooth = n => 1-Math.pow(1-Math.max(0,Math.min(1,n)),3);

/** Returns null without changing the host if WebGL2 is unavailable. */
export function mountNeighborhood3D(host, {onResidentSelect=()=>{},onUnavailable=()=>{}}={}) {
 if(!host || typeof document==='undefined')return null;
 const canvas=document.createElement('canvas');
 let context,renderer;
 try {
  context=canvas.getContext('webgl2',{alpha:false,antialias:true,powerPreference:'low-power'});
  if(!context)return null;
  renderer=new THREE.WebGLRenderer({canvas,context,antialias:true,powerPreference:'low-power'});
 } catch {return null;}
 renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio||1,1.6));
 renderer.shadowMap.enabled=true;
 renderer.shadowMap.autoUpdate=false;
 renderer.shadowMap.needsUpdate=true;
 renderer.shadowMap.type=THREE.PCFShadowMap;
 renderer.outputColorSpace=THREE.SRGBColorSpace;
 const scene=new THREE.Scene();scene.background=new THREE.Color(0xeff0e4);
 const camera=new THREE.OrthographicCamera(-12,12,9,-9,.1,100);
 let yaw=.12,zoom=1,width=1,height=1,disposed=false,suspended=false,visible=true,frameId=0,lastFrame=0,world=null;
 const target=new THREE.Vector3();
 let interiorHouse=null,drag=null,suppressClick=false,homeTrigger=null,restoreHomeFocus=false,selectedResident=null;
 const homes=new Map();
 const reduced=globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
 const touch=globalThis.matchMedia?.('(pointer: coarse)');
 const stage=document.createElement('div');stage.className='neighborhood3d-stage';
 canvas.tabIndex=0;
 canvas.setAttribute('role','img');canvas.setAttribute('aria-label',trUI('Vista tridimensional de Puerto Claro. Las posiciones representan ubicaciones aproximadas de la simulación.'));
 const labels=document.createElement('div');labels.className='neighborhood3d-labels';
 const caption=document.createElement('p');caption.className='neighborhood3d-caption';caption.setAttribute('role','status');
 const selection=document.createElement('p');selection.className='neighborhood3d-selection';selection.hidden=true;
 stage.append(canvas,labels,caption);
 const controls=document.createElement('div');controls.className='neighborhood3d-controls';controls.setAttribute('role','group');controls.setAttribute('aria-label',trUI('Vista del barrio'));
 const materials=new Map(),geometries=new Set(),residents=new Map(),placeLabels=[];
 const windowPanes=[],streetBulbs=[];
 const clicks=[];
 function mat(color,options={}) {
  const key=`${color}/${JSON.stringify(options)}`;
  if(!materials.has(key))materials.set(key,new THREE.MeshStandardMaterial({color,roughness:.93,metalness:0,...options}));
  return materials.get(key);
 }
 function geometry(value){geometries.add(value);return value;}
 const windowMaterial=mat(WINDOW_COLOR,WINDOW_GLOW),unlitWindowMaterial=mat(WINDOW_COLOR);
 const lampMaterial=mat(LAMP_COLOR,LAMP_GLOW),unlitLampMaterial=mat(LAMP_COLOR);
 const cube=geometry(new THREE.BoxGeometry(1,1,1)),sphere=geometry(new THREE.SphereGeometry(1,10,7));
 const cylinder=geometry(new THREE.CylinderGeometry(1,1,1,10));
 const cone=geometry(new THREE.ConeGeometry(1,1,4));
 function mesh(geo,color,x,y,z,sx=1,sy=1,sz=1,parent=scene,options={}) {
  const item=new THREE.Mesh(geo,mat(color,options));item.position.set(x,y,z);item.scale.set(sx,sy,sz);item.castShadow=true;item.receiveShadow=true;parent.add(item);return item;
 }
 const box=(color,x,y,z,sx,sy,sz,parent=scene,options={})=>mesh(cube,color,x,y,z,sx,sy,sz,parent,options);
 function tree(x,z,size=1) {
  mesh(cylinder,COLORS.wood,x,.42*size,z,.08*size,.85*size,.08*size);
  mesh(sphere,COLORS.leaf,x,1.04*size,z,.48*size,.62*size,.46*size);
  mesh(sphere,COLORS.darkLeaf,x+.2*size,1.1*size,z+.05*size,.29*size,.39*size,.31*size);
 }
 function bench(x,z,rotation=0) {
  const g=new THREE.Group();g.position.set(x,0,z);g.rotation.y=rotation;scene.add(g);
  box(COLORS.wood,0,.3,0,.8,.1,.25,g);box(COLORS.wood,0,.57,-.13,.8,.3,.06,g);
  box(0x647565,-.28,.16,0,.05,.3,.22,g);box(0x647565,.28,.16,0,.05,.3,.22,g);
 }
 function streetLamp(x,z,placeId) {
  mesh(cylinder,0x6c7c6a,x,.8,z,.027,1.6,.027);
  const bulb=mesh(sphere,LAMP_COLOR,x,1.63,z,.09,.12,.09,scene,LAMP_GLOW);
  bulb.castShadow=false;
  streetBulbs.push({placeId,object:bulb});
 }
 function building(id,place) {
  const g=new THREE.Group();g.position.set(place.x,0,place.z);g.userData.homeId=place.kind==='home'?id:null;scene.add(g);
  const isHome=place.kind==='home',h=isHome?1.15:1.0,w=id==='cowork'?2.3:id==='mercado'?2.15:id==='centrocivico'?1.45:1.65;
  const wall=id==='cafe'?0xd5b4a0:id==='centrocivico'?0xdfd7bb:isHome?COLORS.wall:0xdecbb2;
  box(0xd5d5bf,0,.05,0,w+.42,.1,1.75,g);
  box(wall,0,h/2+.1,0,w,h,1.25,g);
  if(isHome){const roof=mesh(cone,COLORS.terracotta,0,h+.38,0,(w+.2)/Math.sqrt(2),.55,1.05,g);roof.rotation.y=Math.PI/4;
   box(0xb5a48b,-w*.26,h+.55,-.2,.16,.48,.2,g);
  }else{
   box(COLORS.roof,0,h+.14,0,w+.14,.15,1.4,g);
   box(0x9bada0,0,h+.3,-.3,w*.6,.2,.4,g);
  }
  box(0x705c46,0,.38,.636,.26,.62,.035,g);
  for(const x of [-w*.3,w*.3]){
   box(0xf3e5cb,x,.7,.644,.4,.43,.035,g);
   const pane=box(WINDOW_COLOR,x,.7,.666,.3,.32,.035,g,WINDOW_GLOW);
   windowPanes.push({placeId:id,object:pane});
   box(0xe9dbbd,x,.7,.69,.035,.34,.035,g);
   if(isHome)box(0x718758,x,.43,.72,.44,.11,.15,g);
  }
  if(id==='cafe'||id==='mercado') {
   const stripeCount=id==='mercado'?7:5;
   for(let i=0;i<stripeCount;i++)box(i%2?0xeee4cb:0x8b9a67,-w/2+(i+.5)*w/stripeCount,.87,.85,w/stripeCount,.07,.48,g);
   for(const x of [-.55,.55]){
    mesh(cylinder,COLORS.wood,x,.34,1.13,.22,.06,.22,g);
    mesh(cylinder,0x7d8b73,x,.17,1.13,.025,.3,.025,g);
   }
  }
  if(id==='taller')box(0x8b9283,.38,.44,.65,.69,.65,.035,g);
  if(id==='centrocivico'){box(0xf2e8cf,0,h+.33,.48,w+.2,.13,.32,g);for(const x of [-.55,.55])box(0xece2cc,x,.6,.75,.09,1.1,.09,g);}
  if(isHome)homes.set(id,{exterior:g,interior:buildHouseCutaway({THREE,place,id,box,mesh,cube,cylinder,sphere,scene})});
 }
 // A compact, grounded neighbourhood: the layout follows the existing map.
 box(0xc7ceb4,0,-.25,0,21,.48,13.3);
 box(COLORS.ground,0,.005,0,20.8,.06,13.1);
 for(const z of [-2.5,1.78]) {
  box(COLORS.sidewalk,0,.045,z,20.9,.06,.88);box(COLORS.road,0,.082,z,20.9,.025,.48);
  for(let x=-9.7;x<10;x+=.7)box(0xebecd8,x,.099,z,.27,.012,.025);
 }
 for(const x of [-5.65,.7,5.05]){
  box(COLORS.sidewalk,x,.048,0,.8,.065,13.2);box(COLORS.road,x,.085,0,.43,.025,13.2);
 }
 // River, promenade and pedestrian bridge.
 const riverShape=new THREE.Shape();
 riverShape.moveTo(8.6,-6.6);riverShape.bezierCurveTo(7.8,-3.7,9.3,-2.3,8.8,.1);riverShape.bezierCurveTo(8.3,2.9,7.9,4,8.7,6.6);
 riverShape.lineTo(9.75,6.6);riverShape.bezierCurveTo(8.95,3.8,9.45,2.8,9.8,.2);riverShape.bezierCurveTo(10.25,-2.2,8.8,-3.7,9.6,-6.6);riverShape.closePath();
 const riverGeo=geometry(new THREE.ShapeGeometry(riverShape,32));const river=new THREE.Mesh(riverGeo,mat(COLORS.water));river.rotation.x=-Math.PI/2;river.position.y=.07;scene.add(river);
 box(COLORS.wood,8.9,.14,1.78,2.6,.14,.8);for(const z of [1.36,2.2])box(0xb8b79a,8.9,.37,z,2.6,.06,.05);
 for(const[id,place]of Object.entries(NEIGHBORHOOD_PLACES)) {
  if(!['park','square'].includes(place.kind))building(id,place);
  const el=document.createElement(place.kind==='home'?'button':'span');el.className='neighborhood3d-place';el.textContent=place.label;
  if(place.kind==='home'){el.type='button';el.dataset.home=id;el.setAttribute('aria-label',`${trUI("Ver interior de")} ${place.label}`);const click=()=>focusHome(id,el);el.addEventListener('click',click);clicks.push([el,click]);}
  labels.append(el);
  placeLabels.push({id,name:String(place.label),el,position:new THREE.Vector3(place.x,.12,place.z-.98)});
 }
 // The park has a winding path, canopy, benches and a little planted garden.
 box(0xccd8b7,-2.4,.08,-.2,4.3,.08,2.6);
 box(0xe9e4cd,-2.4,.13,-.2,4.2,.035,.35);
 for(const[x,z,s]of[[-4,-.9,.85],[-3.2,-1.15,1.05],[-.8,-.9,.82],[-4.1,.6,.7],[-1,.75,.85],[-7.9,-5.5,.8],[-6.35,-5.5,.75],[-4.7,-5.55,.68],[-.1,-5.6,.7],[4.1,-5.4,.85],[7.5,-5.25,.72],[-8.75,4.7,.8],[-6,5,.85],[-4.6,4.8,.75],[.1,4.95,.8],[4.3,4.85,.9],[6.6,4.9,.8],[7.4,-1.2,.7]])tree(x,z,s);
 bench(-3.5,.22);bench(-1.55,.22);bench(2,-2.02);bench(3.75,-2.02);
 // Fountain and paving in Plaza del Olmo.
 mesh(cylinder,0xd7d2bb,2.8,.1,-1.9,1.1,.1,.75);
 mesh(cylinder,0xb6c4aa,2.8,.23,-1.9,.42,.3,.42);
 mesh(cylinder,COLORS.water,2.8,.4,-1.9,.34,.025,.34);
 mesh(sphere,0xc9d7b5,2.8,.58,-1.9,.1,.2,.1);
 // A building outage leaves public lighting powered unless its area is affected.
 for(const[x,z,placeId]of[[-5.1,-2.6,'parque'],[.2,1.9,'parque'],[5.5,-2.6,'plaza'],[-5.2,1.9,'parque'],[5.5,1.9,'plaza']])streetLamp(x,z,placeId);
 const ambient=new THREE.HemisphereLight(0xfff7df,0x9aaa87,2.6);scene.add(ambient);
 const sun=new THREE.DirectionalLight(0xfff0cf,3.1);sun.position.set(-7,14,8);sun.castShadow=true;sun.shadow.mapSize.set(1024,1024);sun.shadow.camera.left=-14;sun.shadow.camera.right=14;sun.shadow.camera.top=12;sun.shadow.camera.bottom=-12;sun.shadow.normalBias=.035;scene.add(sun);
 const palette={
  daySky:new THREE.Color(0xeff0e4),nightSky:new THREE.Color(0x273b53),twilightSky:new THREE.Color(0xe9c6a3),cloudSky:new THREE.Color(0xa9bbc5),
  dayAmbient:new THREE.Color(0xfff7df),nightAmbient:new THREE.Color(0xa7c5f7),cloudAmbient:new THREE.Color(0xc7d8eb),
  dayGround:new THREE.Color(0x9aaa87),nightGround:new THREE.Color(0x465878),
  daySun:new THREE.Color(0xfff0cf),twilightSun:new THREE.Color(0xffab67),nightSun:new THREE.Color(0xa9c4ee),
 };
 // All drops share one draw call. Their visibility and position come from the snapshot.
 const rainPoints=[];
 for(let index=1;index<=48;index++){
  const x=(index*.618034%1)*20-10,z=(index*.414214%1)*12-6,y=1.4+(index*.732051%1)*2.8;
  rainPoints.push(x,y,z,x+.08,y-.29,z+.035);
 }
 const rainGeometry=geometry(new THREE.BufferGeometry());
 rainGeometry.setAttribute('position',new THREE.Float32BufferAttribute(rainPoints,3));
 const rainMaterial=new THREE.LineBasicMaterial({color:0xc8e5fa,transparent:true,opacity:0,depthWrite:false});
 const rain=new THREE.LineSegments(rainGeometry,rainMaterial);
 rain.visible=false;scene.add(rain);
 function applyLighting(){
  const {phase,daylight,twilight,sunAcross,sunHeight,cloudCover,precipitation,lamps,unpoweredPlaceIds}=neighborhoodLighting(world);
  const cloud=Math.max(cloudCover,precipitation*.7);
  stage.dataset.lightPhase=phase;
  scene.background.copy(palette.nightSky).lerp(palette.daySky,daylight)
   .lerp(palette.twilightSky,twilight*.44*(1-cloud*.5)).lerp(palette.cloudSky,cloud*daylight*.52);
  ambient.color.copy(palette.nightAmbient).lerp(palette.dayAmbient,daylight).lerp(palette.cloudAmbient,cloud*daylight*.6);
  ambient.groundColor.copy(palette.nightGround).lerp(palette.dayGround,daylight);
  ambient.intensity=(1.1+1.5*daylight)*(1-.08*precipitation);
  sun.color.copy(palette.nightSun).lerp(palette.daySun,daylight).lerp(palette.twilightSun,twilight*(1-cloud*.6));
  sun.intensity=.14+2.96*daylight*(1-.7*cloud);
  sun.position.set(-10+20*sunAcross,4+14*sunHeight,8);
  windowMaterial.emissiveIntensity=.85*lamps;
  lampMaterial.emissiveIntensity=1.3*lamps;
  const unpowered=new Set(unpoweredPlaceIds);
  for(const {placeId,object} of windowPanes)object.material=unpowered.has(placeId)?unlitWindowMaterial:windowMaterial;
  for(const {placeId,object} of streetBulbs)object.material=unpowered.has(placeId)?unlitLampMaterial:lampMaterial;
  rain.visible=precipitation>.08;
  rainMaterial.opacity=.52*precipitation;
  rain.position.y=!reduced?.matches&&Number.isFinite(world.simTime)?-(world.simTime/3000%1)*.35:0;
 }
 function person(state) {
  const group=new THREE.Group();scene.add(group);group.userData.residentId=state.id;
  const ring=mesh(cylinder,state.color,0,.12,0,.2,.035,.2,group);
  const leftLeg=box(0x4b5d56,-.07,.29,0,.09,.3,.1,group),rightLeg=box(0x4b5d56,.07,.29,0,.09,.3,.1,group);
  const body=box(state.color,0,.55,0,.29,.3,.17,group);
  const head=mesh(sphere,0xd3ab89,0,.84,0,.13,.145,.13,group);
  mesh(sphere,0x554739,0,.92,-.02,.13,.08,.13,group);
  const leftArm=box(state.color,-.19,.56,0,.075,.28,.08,group),rightArm=box(state.color,.19,.56,0,.075,.28,.08,group);
  const el=document.createElement('button');el.type='button';el.className='neighborhood3d-person';el.style.setProperty('--resident-color',state.color);
  const thought=document.createElement('span');thought.className='person-thought';
  const symbol=document.createElement('span');symbol.className='person-symbol';
  const name=document.createElement('strong'),activity=document.createElement('small');
  // The first name is always there; the rest of it shows when the label is pointed at or focused.
  const first=document.createElement('span'),rest=document.createElement('span');rest.className='person-rest';
  name.append(first,rest);thought.append(symbol,activity);el.append(thought,name);labels.append(el);
  const open=()=>selectResident(state.id,el);el.addEventListener('click',open);
  const item={group,ring,body,head,leftArm,rightArm,leftLeg,rightLeg,el,name,first,rest,activity,symbol,state,from:new THREE.Vector3(state.x,0,state.z),target:new THREE.Vector3(state.x,0,state.z),started:0,tweening:false,open};
  group.position.copy(item.target);residents.set(state.id,item);return item;
 }
 const projected=new THREE.Vector3(),raycaster=new THREE.Raycaster(),pointer=new THREE.Vector2();
 // Labels move by transform alone, never by left/top, so following a figure or the camera never lays the page out again.
 // The anchor that sat in the stylesheet (a person over its head, a place on its centre) goes in the same transform.
 const PERSON_ANCHOR='translate(-50%,-100%)',PLACE_ANCHOR='translate(-50%,-50%)';
 const placedAt=(spot,anchor)=>`translate3d(${Math.round(spot.x)}px,${Math.round(spot.y)}px,0) ${anchor}`;
 function placeOverlays(){
  const anchors=[];
  for(const item of residents.values()) {
   item.head.getWorldPosition(projected);projected.y+=item.state.interior ? .12 : .18;
   const anchor=projectResidentAnchor(projected,camera,width,height);
   const hidden=!anchor.visible;
   if(item.el.hidden!==hidden)item.el.hidden=hidden;
   if(anchor.visible)anchors.push({id:item.state.id,x:anchor.x,y:anchor.y,group:item.state.traveling?null:item.state.location,letters:item.first.textContent.length});
  }
  // People who share a place would write their names on top of one another: their labels become one column.
  // Widths are told from the length of each name, at the size the labels are set in: 11 px at every width.
  const compact=width<=720,narrow=Math.min(width,height)<440&&zoom<1.6,letter=3;
  // On small screens leave the first name over each resident and reveal more on zoom.
  stage.classList.toggle('is-narrow',narrow);
  for(const anchor of anchors){anchor.half=(narrow?5:compact?13.5:16)+letter*anchor.letters;anchor.soloHalf=Math.max(16.5,4+letter*anchor.letters);}
  const {labels:spots,blocks}=stackLabels(anchors,compact?{reach:46,rise:26,row:18,single:48}:{reach:58,rise:30,row:18,single:50});
  for(const item of residents.values()) {
   const spot=spots.get(item.state.id);if(!spot)continue;
   item.el.classList.toggle('is-stacked',spot.stacked);item.el.classList.toggle('is-base',spot.stacked&&spot.row===0&&!spot.lifted);
   item.el.style.transform=placedAt(spot,PERSON_ANCHOR);
   // A label that stepped aside keeps its mark over the head.
   item.el.style.setProperty('--nudge',`${spot.nudge}px`);
   item.el.style.zIndex=String(10+Math.round(height-spot.y));
  }
  // The name of a place never sits under the labels of the people in it: it heads their column.
  const names=[];
  for(const label of placeLabels) {
   const anchor=projectResidentAnchor(label.position,camera,width,height);
   if(anchor.visible&&zoom<2.4&&(!narrow||width>=440||label.el.dataset.home))names.push({id:label.id,x:anchor.x,y:anchor.y,half:label.half||5+label.name.length*3.4});
  }
  const places=placeNames(names,blocks,{line:20,tall:10});
  for(const label of placeLabels) {
   const spot=places.get(label.id);
   const hidden=!spot;
   if(label.el.hidden!==hidden)label.el.hidden=hidden;
   if(spot)label.el.style.transform=placedAt(spot,PLACE_ANCHOR);
  }
  if(restoreHomeFocus){
   restoreHomeFocus=false;
   if(homeTrigger&&!homeTrigger.hidden)homeTrigger.focus({preventScroll:true});
   else canvas.focus({preventScroll:true});
   homeTrigger=null;
  }
 }
 function orientCamera(){
  // Fit the outer homes and the resident labels on narrow phones before zooming.
  const aspect=width/height,vertical=Math.max(aspect>1.4?8.6:11.5,10.8/aspect);
  camera.left=-vertical*aspect;camera.right=vertical*aspect;camera.top=vertical;camera.bottom=-vertical;camera.zoom=zoom;
  camera.position.set(Math.sin(yaw)*24,25,Math.cos(yaw)*24).add(target);camera.lookAt(target);camera.updateProjectionMatrix();camera.updateMatrixWorld();
  stage.classList.toggle('is-zoomed',zoom>1.05);stage.classList.toggle('show-activity',zoom>=5.5);
  const nextHome=focusedHouse(NEIGHBORHOOD_PLACES,target,zoom);
  if(nextHome!==interiorHouse){
   interiorHouse=nextHome;
   for(const[id,home]of homes){home.exterior.visible=id!==interiorHouse;home.interior.visible=id===interiorHouse;}
   renderer.shadowMap.needsUpdate=true;
   if(world)update(world,true);
  }
  const hint=interiorHouse?`${trUI("Interior ilustrativo ·")} ${NEIGHBORHOOD_PLACES[interiorHouse].label}`
   :zoom>1.05?touch?.matches?trUI('Arrastra el mapa · usa + y − para el zoom'):trUI('Arrastra para mover · rueda para acercar'):'';
  if(caption.textContent!==hint)caption.textContent=hint;
  caption.hidden=!hint;
 }
 function render(now=performance.now()) {
  frameId=0;if(disposed||suspended||!visible||document.hidden)return;
  let moving=false;
  for(const item of residents.values())if(item.tweening){
   const t=Math.min(1,(now-item.started)/550);item.group.position.lerpVectors(item.from,item.target,smooth(t));
   if(t>=1)item.tweening=false;else moving=true;
  }
  if(moving)renderer.shadowMap.needsUpdate=true;
  scene.updateMatrixWorld();renderer.render(scene,camera);placeOverlays();
  if(moving)schedule();
 }
 function schedule(){if(!frameId&&!disposed&&!suspended&&visible&&!document.hidden)frameId=requestAnimationFrame(time=>{if(time-lastFrame<30){frameId=0;schedule();return;}lastFrame=time;render(time);});}
 function resize(){
  if(disposed)return;const rect=stage.getBoundingClientRect();width=Math.max(1,rect.width);height=Math.max(1,rect.height);
  renderer.setSize(width,height,false);orientCamera();schedule();
 }
 function rememberLabelWidth(label,measured){
  if(!(measured>0))return false;
  const half=Math.round(measured)/2+1;
  if(label.half===half)return false;
  label.half=half;return true;
 }
 function measureLabels(){
  // Measure together after mounting (and on viewport resize when ResizeObserver is unavailable).
  for(const label of placeLabels)rememberLabelWidth(label,label.el.offsetWidth);
 }
 function resizeWithoutObserver(){measureLabels();resize();}
 function control(title,key,handler){
  const button=document.createElement('button');button.type='button';button.className='neighborhood3d-control';button.setAttribute('aria-label',title);button.title=title;
  button.innerHTML=icon(key);
  const click=()=>{handler();orientCamera();schedule();};button.addEventListener('click',click);clicks.push([button,click]);controls.append(button);
 }
 control(trUI('Acercar'),'plus',()=>{zoom=Math.min(MAX_ZOOM,zoom*1.3);});control(trUI('Alejar'),'minus',()=>{zoom=Math.max(MIN_ZOOM,zoom/1.3);});
 control(trUI('Girar a la izquierda'),'arrow-left',()=>{yaw-=Math.PI/12;});control(trUI('Girar a la derecha'),'arrow-right',()=>{yaw+=Math.PI/12;});control(trUI('Restablecer vista'),'reset',resetCamera);
 stage.append(controls);host.classList.add('neighborhood3d-host');host.append(stage,selection);
 function hit(event){
  const rect=canvas.getBoundingClientRect();pointer.set((event.clientX-rect.left)/rect.width*2-1,-(event.clientY-rect.top)/rect.height*2+1);raycaster.setFromCamera(pointer,camera);
  const objects=[...residents.values()].map(item=>item.group);
  for(const home of homes.values())objects.push(home.exterior.visible?home.exterior:home.interior);
  const found=raycaster.intersectObjects(objects,true).find(hit=>hit.object.visible);
  if(!found)return null;
  let object=found.object;while(object&&!object.userData.residentId&&!object.userData.homeId)object=object.parent;
  return object?.userData||null;
 }
 function focusHome(id,trigger=null){
  const place=NEIGHBORHOOD_PLACES[id];if(place?.kind!=='home')return;
  homeTrigger=trigger;
  target.set(place.x,0,place.z);zoom=Math.max(4.2,zoom);orientCamera();schedule();
  if(trigger)canvas.focus({preventScroll:true});
 }
 function resetCamera(){
  restoreHomeFocus=Boolean(homeTrigger);
  yaw=.12;zoom=1;target.set(0,0,0);
 }
 function updateSelection(){
  const state=residents.get(selectedResident)?.state;
  selection.hidden=!state;
  const text=state?`${state.name} · ${state.activity} · ${state.locationLabel}`:'';
  if(selection.textContent!==text)selection.textContent=text;
 }
 function selectResident(id,trigger=canvas){
  selectedResident=id;updateSelection();onResidentSelect(id,trigger);
 }
 const select=event=>{
  if(suppressClick){suppressClick=false;return;}
  const hitState=hit(event);if(hitState?.residentId){selectResident(hitState.residentId);return;}
  if(hitState?.homeId)focusHome(hitState.homeId);
 };
 const hover=event=>{if(!drag)canvas.style.cursor=hit(event)?'pointer':zoom>1.05?'grab':'default';};
 const pointerDown=event=>{
  if(zoom<=1.05||event.button!==0)return;
  drag={id:event.pointerId,start:{x:event.clientX,y:event.clientY},previous:{x:event.clientX,y:event.clientY},moved:false};
  suppressClick=false;canvas.setPointerCapture(event.pointerId);stage.classList.add('is-dragging');event.preventDefault();
 };
 const pointerMove=event=>{
  if(!drag||drag.id!==event.pointerId){hover(event);return;}
  const current={x:event.clientX,y:event.clientY};
  if(Math.hypot(current.x-drag.start.x,current.y-drag.start.y)>4)drag.moved=true;
  if(drag.moved){target.copy(dragTarget(camera,target,drag.previous,current,canvas.getBoundingClientRect()));orientCamera();schedule();}
  drag.previous=current;
 };
 const pointerUp=event=>{
  if(!drag||drag.id!==event.pointerId)return;
  suppressClick=drag.moved;drag=null;stage.classList.remove('is-dragging');
  if(canvas.hasPointerCapture(event.pointerId))canvas.releasePointerCapture(event.pointerId);
 };
 const wheel=event=>{
  if(!event.ctrlKey&&!event.metaKey&&zoom<=1.05)return;
  event.preventDefault();
  const client={x:event.clientX,y:event.clientY},rect=canvas.getBoundingClientRect(),before=groundPoint(camera,client,rect);
  zoom=Math.max(MIN_ZOOM,Math.min(MAX_ZOOM,zoom*Math.exp(-Math.max(-200,Math.min(200,event.deltaY))*.003)));
  orientCamera();
  const after=groundPoint(camera,client,rect);
  if(before&&after){target.add(before.sub(after));target.x=Math.max(-10.5,Math.min(10.5,target.x));target.z=Math.max(-6.6,Math.min(6.6,target.z));orientCamera();}
  schedule();
 };
 const keydown=event=>{
  if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','+','-','Escape','Home'].includes(event.key))return;
  event.preventDefault();
  if(event.key==='Home'||event.key==='Escape')resetCamera();
  else if(event.key==='+')zoom=Math.min(MAX_ZOOM,zoom*1.3);
  else if(event.key==='-')zoom=Math.max(MIN_ZOOM,zoom/1.3);
  else {const step=height/10;const delta={ArrowLeft:[step,0],ArrowRight:[-step,0],ArrowUp:[0,step],ArrowDown:[0,-step]}[event.key];target.copy(dragTarget(camera,target,{x:0,y:0},{x:delta[0],y:delta[1]},canvas.getBoundingClientRect()));}
  orientCamera();schedule();
 };
 canvas.addEventListener('click',select);canvas.addEventListener('pointerdown',pointerDown);canvas.addEventListener('pointermove',pointerMove);canvas.addEventListener('pointerup',pointerUp);canvas.addEventListener('pointercancel',pointerUp);canvas.addEventListener('lostpointercapture',pointerUp);canvas.addEventListener('wheel',wheel,{passive:false});canvas.addEventListener('keydown',keydown);
 const contextLost=event=>{event.preventDefault();dispose();onUnavailable();};canvas.addEventListener('webglcontextlost',contextLost);
 const observedLabels=new Map(placeLabels.map(label=>[label.el,label]));
 const resizeObserver=typeof ResizeObserver!=='undefined'?new ResizeObserver(entries=>{
  if(disposed||suspended)return;
  let labelsChanged=false;
  for(const entry of entries){
   const label=observedLabels.get(entry.target);
   if(label&&rememberLabelWidth(label,entry.borderBoxSize?.[0]?.inlineSize??label.el.offsetWidth))labelsChanged=true;
  }
  if(entries.some(entry=>entry.target===stage))resize();
  if(labelsChanged)schedule();
 }):null;
 resizeObserver?.observe(stage);
 for(const label of placeLabels)resizeObserver?.observe(label.el,{box:'border-box'});
 const intersection=typeof IntersectionObserver!=='undefined'?new IntersectionObserver(entries=>{visible=entries[0]?.isIntersecting!==false;if(visible)schedule();}):null;intersection?.observe(host);
 const visibility=()=>{if(!document.hidden)schedule();else if(frameId){cancelAnimationFrame(frameId);frameId=0;}};document.addEventListener('visibilitychange',visibility);
 const reduceChange=()=>{if(world)update(world,true);};reduced?.addEventListener('change',reduceChange);
 if(!resizeObserver)globalThis.addEventListener('resize',resizeWithoutObserver);
 function update(nextWorld,snap=false){
  if(disposed||!nextWorld)return;world=nextWorld;const frame=neighborhoodFrame(world,{interiorHouseId:interiorHouse}),ids=new Set(frame.map(item=>item.id));
  for(const[id,item]of residents)if(!ids.has(id)){scene.remove(item.group);item.el.removeEventListener('click',item.open);item.el.remove();residents.delete(id);}
  for(const state of frame){
   const item=residents.get(state.id)||person(state);item.state=state;
   item.from.copy(item.group.position);item.target.set(state.x,state.interior&&state.kind==='rest'?.43:state.y||0,state.z);item.group.scale.setScalar(state.interior ? .5 : 1);item.started=performance.now();item.tweening=!snap&&state.running&&!reduced?.matches&&item.from.distanceTo(item.target)>.005;
   if(!item.tweening)item.group.position.copy(item.target);
   item.group.rotation.y=state.heading;item.group.rotation.x=state.interior&&state.kind==='rest' ? Math.PI/2 : 0;
   const walk=state.traveling&&!reduced?.matches?Math.sin(state.progress*Math.PI*48)*.45:0;item.leftLeg.rotation.x=walk;item.rightLeg.rotation.x=-walk;
   item.leftArm.rotation.x=state.kind==='talk'?-.85:state.kind==='work'?-.45:-walk;
   item.rightArm.rotation.x=state.kind==='eat'?-.95:state.kind==='reflect'?-.65:walk;
   item.body.rotation.x=state.kind==='rest'?.14:0;
   const [firstName,...surnames]=String(state.name).split(' ');
   item.first.textContent=firstName;item.rest.textContent=surnames.length?` ${surnames.join(' ')}`:'';item.activity.textContent=state.bubble?.label||state.activity;
   item.symbol.innerHTML=icon(state.bubble?.icon||'clock');
   item.el.classList.toggle('is-thinking',state.kind==='reflect');
   item.el.dataset.residentId=state.id;
   item.el.title=`${state.name} · ${state.activity} · ${state.locationLabel}${state.bubble?.detail?` · ${state.bubble.detail}`:''}`;item.el.setAttribute('aria-label',`${trUI("Ver perfil de")} ${state.name}. ${state.activity}. ${state.locationLabel}.`);
  }
  updateSelection();applyLighting();renderer.shadowMap.needsUpdate=true;orientCamera();schedule();
 }
 function dispose(){
  if(disposed)return;disposed=true;if(frameId)cancelAnimationFrame(frameId);resizeObserver?.disconnect();intersection?.disconnect();
  document.removeEventListener('visibilitychange',visibility);reduced?.removeEventListener('change',reduceChange);globalThis.removeEventListener('resize',resizeWithoutObserver);
  canvas.removeEventListener('click',select);canvas.removeEventListener('pointerdown',pointerDown);canvas.removeEventListener('pointermove',pointerMove);canvas.removeEventListener('pointerup',pointerUp);canvas.removeEventListener('pointercancel',pointerUp);canvas.removeEventListener('lostpointercapture',pointerUp);canvas.removeEventListener('wheel',wheel);canvas.removeEventListener('keydown',keydown);canvas.removeEventListener('webglcontextlost',contextLost);
  for(const item of residents.values())item.el.removeEventListener('click',item.open);for(const[button,click]of clicks)button.removeEventListener('click',click);
  sun.shadow.dispose();rainMaterial.dispose();for(const value of geometries)value.dispose();for(const value of materials.values())value.dispose();renderer.dispose();renderer.forceContextLoss();stage.remove();selection.remove();host.classList.remove('neighborhood3d-host');
 }
 function suspend(){
  suspended=true;
  if(frameId)cancelAnimationFrame(frameId);
  frameId=0;
 }
 function resume(){
  if(disposed||!suspended)return;
  suspended=false;measureLabels();resize();schedule();
 }
 measureLabels();resize();return {update,suspend,resume,dispose};
}
