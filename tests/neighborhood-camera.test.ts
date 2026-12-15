import test from 'node:test';
import assert from 'node:assert/strict';
import {OrthographicCamera,Vector3} from '../public/vendor/three-0.187.0/three.module.js';
import {projectResidentAnchor,dragTarget,groundPoint,focusedHouse,stackLabels,placeNames} from '../public/neighborhood-camera.js';
import {NEIGHBORHOOD_PLACES} from '../public/neighborhood-model.js';

function cameraAt(target=new Vector3(),yaw=.12,zoom=2){
 const camera=new OrthographicCamera(-12,12,9,-9,.1,100);
 camera.position.set(Math.sin(yaw)*24,25,Math.cos(yaw)*24).add(target);
 camera.lookAt(target);camera.zoom=zoom;camera.updateProjectionMatrix();camera.updateMatrixWorld();return camera;
}
const rect={left:10,top:30,width:800,height:600};

test('las etiquetas conservan el ancla exacta y no se apilan en un borde',()=>{
 const camera=cameraAt(),position=new Vector3(2,.9,-1);
 const expected=position.clone().project(camera),actual=projectResidentAnchor(position,camera,800,600);
 assert.equal(actual.x,(expected.x+1)*400);assert.equal(actual.y,(1-expected.y)*300);
 const far=projectResidentAnchor(new Vector3(100,0,100),camera,800,600);
 assert.equal(far.visible,false);assert.ok(far.x<0||far.x>800||far.y<0||far.y>600);
});
test('arrastrar conserva bajo el puntero el punto del suelo, incluso con la cámara girada',()=>{
 for(const yaw of [0,.7,-.8]){
  const target=new Vector3(1,0,1),camera=cameraAt(target,yaw);
  const before={x:410,y:330},after={x:470,y:355};
  const ground=groundPoint(camera,before,rect)!;
  const next=dragTarget(camera,target,before,after,rect),moved=cameraAt(next,yaw);
  assert.ok(ground.distanceTo(groundPoint(moved,after,rect)!)<1e-9);
  assert.deepEqual(target.toArray(),[1,0,1]);
 }
});
test('el desplazamiento respeta los límites del barrio y soporta un área vacía',()=>{
 const camera=cameraAt(),origin=new Vector3();
 const target=dragTarget(camera,origin,{x:10,y:30},{x:100000,y:-100000},rect);
 assert.ok(Math.abs(target.x)<=10.5&&Math.abs(target.z)<=6.6);
 assert.deepEqual(dragTarget(camera,origin,{x:0,y:0},{x:2,y:2},{...rect,width:0}).toArray(),[0,0,0]);
});
test('solo se abre el hogar enfocado al alcanzar el zoom de interior',()=>{
 const house=NEIGHBORHOOD_PLACES['hogar-a'],target=new Vector3(house.x,0,house.z);
 assert.equal(focusedHouse(NEIGHBORHOOD_PLACES,target,2.99),null);
 assert.equal(focusedHouse(NEIGHBORHOOD_PLACES,target,3),'hogar-a');
 assert.equal(focusedHouse(NEIGHBORHOOD_PLACES,new Vector3(0,0,0),7),null);
 assert.equal(focusedHouse(NEIGHBORHOOD_PLACES,new Vector3(house.x,0,house.z+2.16),4),null);
});

// ---- Labels of the map --------------------------------------------------------

const rowsOf=(labels:Map<string,any>,ids:string[])=>ids.map(id=>labels.get(id));

test('quienes comparten sitio apilan sus etiquetas en una columna, una fila por persona y en orden estable',()=>{
 // Three people of one house, a few pixels apart, and one alone far from them.
 const anchors=[{id:'lucia',x:104,y:200,group:'hogar-a'},{id:'amina',x:100,y:196,group:'hogar-a'},{id:'marcos',x:96,y:204,group:'hogar-a'},{id:'hugo',x:400,y:120,group:'hogar-e'}];
 const {labels,blocks}=stackLabels(anchors,{row:18,single:50,tick:6});
 const [amina,lucia,marcos,hugo]=rowsOf(labels,['amina','lucia','marcos','hugo']);
 // One column over the middle of the group, starting above its highest head; rows follow the ids.
 assert.deepEqual([amina.x,lucia.x,marcos.x],[100,100,100]);
 assert.deepEqual([amina.y,lucia.y,marcos.y],[196,178,160]);
 assert.deepEqual([amina.row,lucia.row,marcos.row],[0,1,2]);
 assert.ok([amina,lucia,marcos].every(label=>label.stacked&&label.size===3&&!label.lifted));
 // No two rows share a line.
 assert.equal(new Set([amina.y,lucia.y,marcos.y]).size,3);
 // Someone alone keeps the label on the head, as it was.
 assert.deepEqual(hugo,{x:400,y:120,row:0,size:1,stacked:false,lifted:false,nudge:0});
 // The order of the answer never moves a row: the same people in another order give the same column.
 const shuffled=stackLabels([anchors[2],anchors[3],anchors[0],anchors[1]],{row:18,single:50,tick:6}).labels;
 for(const id of ['amina','lucia','marcos','hugo'])assert.deepEqual(shuffled.get(id),labels.get(id),id);
 // The block of a column runs from its first row to the heads, mark included; that of a lone label is its height.
 const column=blocks.find((block:any)=>block.key==='hogar-a'),alone=blocks.find((block:any)=>block.key==='hogar-e');
 assert.deepEqual([column.top,column.bottom,column.size],[196-3*18-6,196,3]);assert.deepEqual([alone.top,alone.bottom,alone.size],[70,120,1]);
 assert.deepEqual(stackLabels([]).labels.size,0);assert.deepEqual(stackLabels([]).blocks,[]);
});

test('dos casas vecinas no mezclan sus columnas: la que cruzaría a la otra sube, con sitio para el nombre de la de abajo',()=>{
 const anchors=[{id:'julia',x:200,y:150,group:'hogar-b',half:30},{id:'diego',x:204,y:154,group:'hogar-b',half:30},{id:'elena',x:222,y:152,group:'hogar-c',half:30,soloHalf:18}];
 const {labels,blocks}=stackLabels(anchors,{row:18,single:50,tick:6,gap:22});
 // The two of house B share a column; Elena, of house C, is 20 px away and would write over it, too far to step aside.
 assert.equal(labels.get('julia').x,labels.get('diego').x);
 const b=blocks.find((block:any)=>block.key==='hogar-b'),c=blocks.find((block:any)=>block.key==='hogar-c');
 assert.ok(c.bottom<=b.top-22,'la columna de C queda por encima de la de B, con una línea libre');
 assert.equal(labels.get('elena').lifted,true);assert.equal(labels.get('elena').stacked,true);assert.equal(labels.get('julia').lifted,false);
 // Far enough apart, nobody moves.
 const apart=stackLabels(anchors.map(anchor=>anchor.id==='elena'?{...anchor,x:262}:anchor),{row:18,single:50,tick:6}).labels;
 assert.deepEqual([apart.get('elena').lifted,apart.get('elena').stacked,apart.get('elena').y],[false,false,152]);
 // People walking carry no place: they only group with whoever walks beside them.
 const walking=stackLabels([{id:'a',x:10,y:10},{id:'b',x:14,y:12},{id:'c',x:12,y:11,group:'plaza'}],{row:18}).labels;
 assert.equal(walking.get('a').size,2);assert.equal(walking.get('b').size,2);assert.equal(walking.get('c').size,1);
});

test('una etiqueta sola que roza la columna vecina se aparta un poco hacia el lado libre y sigue sobre su casa',()=>{
 // Houses B, C and D on a 390 px phone, labels at 11 px: Elena, alone in C, would touch B's column by a few pixels.
 const anchors=[{id:'julia',x:135,y:470,group:'hogar-b',half:28.5},{id:'diego',x:139,y:474,group:'hogar-b',half:28.5},
  {id:'elena',x:179,y:476,group:'hogar-c',half:28.5,soloHalf:19},{id:'rosa',x:249,y:466,group:'hogar-d',half:31.5},{id:'julian',x:253,y:470,group:'hogar-d',half:31.5}];
 const options={reach:46,rise:26,row:18,single:48};
 const {labels,blocks}=stackLabels(anchors,options);
 const elena=labels.get('elena'),b=blocks.find((block:any)=>block.key==='hogar-b'),c=blocks.find((block:any)=>block.key==='hogar-c'),d=blocks.find((block:any)=>block.key==='hogar-d');
 // It stays a bubble on its own head line, moved right by less than half its width, and crosses neither column.
 assert.deepEqual([elena.lifted,elena.stacked,elena.y],[false,false,476]);
 assert.ok(elena.nudge>0&&elena.nudge<=19,`se aparta ${elena.nudge} px`);
 assert.equal(elena.x,179+elena.nudge);
 for(const other of [b,d])assert.ok(Math.abs(other.x-c.x)>=other.half+c.half-1,'no cruza la columna vecina');
 // With no room on either side within half its width, it is lifted as before.
 const squeezed=stackLabels(anchors.map(anchor=>anchor.id==='elena'?{...anchor,x:150}:anchor),options).labels.get('elena');
 assert.deepEqual([squeezed.lifted,squeezed.stacked,squeezed.nudge],[true,true,0]);
});

test('el nombre de un lugar encabeza la columna de su gente y ninguno queda escrito sobre otro',()=>{
 const {blocks}=stackLabels([{id:'lucia',x:104,y:200,group:'hogar-a'},{id:'marcos',x:96,y:204,group:'hogar-a'}],{row:18,single:50,tick:6,half:34});
 const column=blocks[0];
 const names=[
  {id:'hogar-a',x:101,y:182,half:24},   // its own anchor is under the labels of its people
  {id:'mercado',x:110,y:176,half:26},   // another place whose anchor the column covers
  {id:'plaza',x:300,y:182,half:44},     // far from everything
  {id:'cafe',x:310,y:186,half:47},      // would write over «plaza»
 ];
 const spots=placeNames(names,blocks,{line:16,tall:8});
 // The house heads its column, centred on it and just above its first row.
 assert.deepEqual(spots.get('hogar-a'),{x:100,y:column.top-10});
 // Nothing is written over a column, and no two names share a line where they overlap.
 const rect=(id:string)=>({...spots.get(id),half:names.find(name=>name.id===id)!.half});
 for(const id of ['mercado','plaza','cafe']){
  const spot=rect(id);
  assert.ok(!(Math.abs(column.x-spot.x)<column.half+spot.half&&spot.y+8>column.top&&spot.y-8<column.bottom),`${id} sobre la columna`);
 }
 for(const [a,b] of [['hogar-a','mercado'],['plaza','cafe']]){
  const first=rect(a),second=rect(b);
  assert.ok(!(Math.abs(first.x-second.x)<first.half+second.half&&Math.abs(first.y-second.y)<15.5),`${a} y ${b} se pisan`);
 }
 // A place with nobody in it and nothing near keeps its own anchor.
 assert.deepEqual(spots.get('plaza'),{x:300,y:182});
 // With no room within reach a name is left out rather than written over something else.
 const wall=Array.from({length:9},(_,index)=>({key:null,x:500,top:100+index*16-8,bottom:100+index*16+8,half:60,size:1,lift:0}));
 assert.equal(placeNames([{id:'taller',x:500,y:164,half:20}],wall).get('taller'),null);
 assert.deepEqual(placeNames([],blocks).size,0);
});
