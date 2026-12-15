/**
 * Illustrative dollhouse furniture for the seven fictional homes.
 * These rooms are visual scenery, not persisted facts about a resident's house.
 * All meshes use the caller's shared geometries/materials and disposal lifecycle.
 */
export function buildHouseCutaway({THREE,place,id,box,mesh,cube,cylinder,sphere,scene}) {
 const home=new THREE.Group();
 home.name=`cutaway-${id}`;
 home.position.set(place.x,0,place.z);
 home.visible=false;
 home.userData={homeId:id,illustrative:true};
 scene.add(home);
 const variants=[0x96a58c,0xb28c78,0x8999a6,0xb3a477,0x8caaa0,0xa694a7,0xa4a77c];
 const number=Math.max(0,'abcdefg'.indexOf(String(id).slice(-1)));
 const fabric=variants[number%variants.length];
 const timber=0xb28c65,lightTimber=0xd2b38b,darkTimber=0x836c50,linen=0xf2ead7;
 const floorY=.14;
 const b=(color,x,y,z,w,h,d,parent=home,options={})=>box(color,x,y,z,w,h,d,parent,options);
 const round=(color,x,y,z,r,h,parent=home,options={})=>mesh(cylinder,color,x,y,z,r,h,r,parent,options);
 const ball=(color,x,y,z,r,parent=home)=>mesh(sphere,color,x,y,z,r,r,r,parent);
 function item(name) {const group=new THREE.Group();group.name=name;group.userData.illustrative=true;home.add(group);return group;}
 function leg(x,z,height,parent) {b(darkTimber,x,floorY+height/2,z,.025,height,.025,parent);}
 // Keep the same footprint as the exterior. The open front and low side wall
 // let the elevated camera see furnishings and symbolic occupants at close zoom.
 b(0xd4c7ad,0,.065,0,1.86,.13,1.76);
 b(0xe3d1ad,0,.12,0,1.65,.1,1.25);
 for(let x=-.72;x<.8;x+=.16)b(0xc9b594,x,.173,0,.007,.003,1.22);
 b(0xe9ddc5,0,.54,-.59,1.65,.74,.07);
 b(0xe8ddc9,-.79,.32,0,.07,.3,1.18);
 b(0xd9cbb2,0,.19,-.54,1.52,.045,.025);
 b(0xd9cbb2,-.745,.19,0,.025,.045,1.1);
 // A framed window remains in the rear wall after the roof is removed.
 b(0xd4b98f,-.17,.66,-.546,.4,.34,.028);
 b(0xb7d0c4,-.17,.66,-.525,.34,.28,.015);
 b(linen,-.17,.66,-.512,.022,.29,.018);
 b(linen,-.17,.66,-.51,.35,.022,.018);
 b(linen,-.17,.845,-.53,.49,.025,.035);
 // Bedroom corner: timber frame, mattress, blanket and pillow.
 const bed=item('bed');
 b(timber,-.48,.23,.12,.43,.13,.72,bed);
 b(linen,-.48,.325,.12,.41,.09,.7,bed);
 b(fabric,-.48,.38,.24,.42,.045,.43,bed);
 b(0xf8f2e4,-.48,.393,-.11,.31,.065,.14,bed);
 b(darkTimber,-.48,.41,-.25,.46,.32,.045,bed);
 for(const x of [-.64,-.32])for(const z of [-.16,.4])leg(x,z,.16,bed);
 // A kitchenette along the back wall, with cupboard fronts, hob and sink.
 const kitchen=item('kitchen');
 b(0xb1b79c,.43,.34,-.43,.68,.34,.25,kitchen);
 b(0xe4dec7,.43,.525,-.43,.73,.045,.29,kitchen);
 b(0xd6d5bd,.43,.55,-.562,.74,.07,.025,kitchen);
 for(const x of [.2,.43,.66]) {
  b(0x929d80,x,.34,-.296,.014,.27,.014,kitchen);
  b(0x6c7865,x+.07,.39,-.286,.035,.014,.014,kitchen);
 }
 b(0x58746d,.62,.554,-.43,.19,.012,.17,kitchen);
 round(0x465f5b,.57,.568,-.47,.032,.013,kitchen);
 round(0x465f5b,.67,.568,-.39,.032,.013,kitchen);
 b(0x9fae9e,.25,.554,-.43,.17,.014,.14,kitchen);
 b(0xc7d2c0,.25,.565,-.43,.125,.012,.095,kitchen);
 b(0x778d7e,.25,.61,-.49,.016,.09,.016,kitchen);
 b(0x778d7e,.25,.65,-.46,.016,.016,.07,kitchen);
 b(0xc8d0b4,.48,.78,-.535,.56,.25,.1,kitchen);
 b(0x9da58d,.48,.78,-.477,.012,.19,.018,kitchen);
 // Living corner: low sofa faces the open room rather than the exterior wall.
 const sofa=item('sofa');
 b(darkTimber,.6,.235,.25,.32,.12,.56,sofa);
 b(fabric,.6,.325,.25,.34,.1,.56,sofa);
 b(fabric,.745,.46,.25,.09,.29,.58,sofa);
 for(const z of [-.02,.52])b(fabric,.6,.39,z,.35,.23,.075,sofa);
 b(linen,.58,.397,.13,.19,.055,.14,sofa);
 b(0xcaba8c,.58,.397,.37,.19,.055,.14,sofa);
 for(const z of [.05,.45])leg(.57,z,.18,sofa);
 // A small dining table leaves the middle open for the resident symbols.
 const table=item('dining-table');
 round(lightTimber,.075,.44,.17,.2,.055,table);
 round(darkTimber,.075,.3,.17,.027,.25,table);
 round(darkTimber,.075,.184,.17,.105,.025,table);
 round(0xf5e9d2,.075,.478,.17,.063,.014,table);
 ball(0xc3936c,.075,.505,.17,.027,table);
 for(const z of [-.11,.45]) {
  b(timber,.075,.305,z,.19,.045,.17,table);
  b(timber,.075,.43,z+(z<0?-.075:.075),.19,.23,.025,table);
  for(const x of [.015,.135])leg(x,z,.14,table);
 }
 // Desk, reading lamp and a closed notebook; no fabricated private content.
 const desk=item('desk');
 b(lightTimber,-.57,.5,-.42,.4,.045,.22,desk);
 for(const x of [-.71,-.43])for(const z of [-.49,-.35])leg(x,z,.32,desk);
 b(0x73928a,-.57,.532,-.4,.15,.012,.11,desk);
 round(darkTimber,-.7,.543,-.43,.034,.018,desk);
 b(darkTimber,-.7,.61,-.43,.01,.13,.01,desk);
 const lamp=mesh(cylinder,0xd2b375,-.69,.68,-.43,.048,.05,.048,desk);
 lamp.rotation.z=-.15;
 b(timber,-.57,.32,-.21,.18,.04,.16,desk);
 b(timber,-.57,.45,-.14,.18,.23,.025,desk);
 for(const x of [-.63,-.51])leg(x,-.21,.16,desk);
 // Small personal touches vary by household without suggesting stored facts.
 const details=item('details');
 b(0xdfd3bc,.07,.175,.17,.54,.008,.72,details);
 round(0xbb9273,-.7,.23,.52,.055,.1,details);
 ball(0x6d8c60,-.7,.33,.52,.075,details);
 ball(0x8d9d6d,-.67,.39,.52,.045,details);
 b(darkTimber,.13,.71,-.54,.18,.16,.02,details);
 b(fabric,.13,.71,-.525,.13,.11,.012,details);
 return home;
}
