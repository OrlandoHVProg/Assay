import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../public/vendor/three-0.187.0/three.module.js';
import {buildHouseCutaway} from '../public/neighborhood-interiors.js';
import {NEIGHBORHOOD_PLACES} from '../public/neighborhood-model.js';

test('los siete interiores se construyen ocultos y finitos con los recursos compartidos de la escena',()=>{
 const scene=new THREE.Scene(),cube=new THREE.BoxGeometry(),cylinder=new THREE.CylinderGeometry(),sphere=new THREE.SphereGeometry();
 const material=new THREE.MeshBasicMaterial();
 const mesh=(geo:any,_color:any,x:number,y:number,z:number,sx=1,sy=1,sz=1,parent=scene)=>{
  const item=new THREE.Mesh(geo,material);item.position.set(x,y,z);item.scale.set(sx,sy,sz);parent.add(item);return item;
 };
 const box=(color:any,x:number,y:number,z:number,sx:number,sy:number,sz:number,parent:any)=>mesh(cube,color,x,y,z,sx,sy,sz,parent);
 for(const[id,place]of Object.entries(NEIGHBORHOOD_PLACES).filter(([,p])=>p.kind==='home')){
  const group=buildHouseCutaway({THREE,place,id,box,mesh,cube,cylinder,sphere,scene});
  assert.equal(group.visible,false);assert.equal(group.userData.homeId,id);assert.equal(group.userData.illustrative,true);
  assert.deepEqual(group.position.toArray(),[place.x,0,place.z]);
  for(const name of ['bed','kitchen','sofa','desk'])assert.ok(group.getObjectByName(name),name);
  group.traverse((item:any)=>{
   assert.ok([...item.position.toArray(),...item.scale.toArray(),...item.quaternion.toArray()].every(Number.isFinite));
   if(item.isMesh){assert.ok([cube,cylinder,sphere].includes(item.geometry));assert.equal(item.material,material);}
  });
 }
 assert.equal(scene.children.length,7);
 cube.dispose();cylinder.dispose();sphere.dispose();material.dispose();
});
