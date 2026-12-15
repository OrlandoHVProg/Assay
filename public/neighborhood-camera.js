import {Vector2, Vector3, Raycaster, Plane} from './vendor/three-0.187.0/three.module.js';

export const INTERIOR_ZOOM = 3;
export const MIN_ZOOM = .8;
export const MAX_ZOOM = 7;

// Keep overlays at their world anchor. Off-screen residents stay off-screen,
// instead of acquiring a floating label at an unrelated viewport edge.
export function projectResidentAnchor(position,camera,width,height) {
 const point=position.clone().project(camera);
 const x=(point.x+1)*width/2,y=(1-point.y)*height/2;
 return {x,y,visible:point.z>=-1&&point.z<=1&&x>=0&&x<=width&&y>=0&&y<=height};
}

export function groundPoint(camera,client,rect) {
 if(!rect.width||!rect.height)return null;
 const ray=new Raycaster();
 ray.setFromCamera(new Vector2((client.x-rect.left)/rect.width*2-1,-(client.y-rect.top)/rect.height*2+1),camera);
 return ray.ray.intersectPlane(new Plane(new Vector3(0,1,0),0),new Vector3());
}

export function dragTarget(camera,target,previous,current,rect) {
 const before=groundPoint(camera,previous,rect),after=groundPoint(camera,current,rect);
 if(!before||!after)return target.clone();
 const next=target.clone().add(before.sub(after));
 next.set(Math.max(-10.5,Math.min(10.5,next.x)),0,Math.max(-6.6,Math.min(6.6,next.z)));
 return next;
}

export function focusedHouse(places,target,zoom) {
 if(zoom<INTERIOR_ZOOM)return null;
 let nearest=null,distance=Infinity;
 for(const[id,place]of Object.entries(places)) {
  if(place.kind!=='home')continue;
  const d=Math.hypot(target.x-place.x,target.z-place.z);
  if(d<distance){distance=d;nearest=id;}
 }
 return distance<=2.15?nearest:null;
}

/**
 * Labels that would land on top of one another are laid out in columns: the people of one place, or the people
 * walking close together, share a column of one row each, bottom row first. A column that would still cross
 * another one is lifted clear of it, with room left for the name of the place below. Returns where every label
 * goes and the block each column fills, so nothing else is drawn under it. `single` is the height of a label that stands alone; `half` and `soloHalf`
 * are half the width of a row and of a lone label, unless an anchor brings its own; `tick` is the mark that
 * joins a column to its people. A lone label that would touch a neighbour steps aside first, and `nudge` says how far.
 */
export function stackLabels(anchors,{reach=56,rise=30,row=18,single=50,half=38,soloHalf=28,gap=22,tick=8}={}) {
 const groups=[];
 const ordered=[...anchors].sort((a,b)=>a.x-b.x||a.y-b.y||String(a.id).localeCompare(String(b.id)));
 for(const anchor of ordered) {
  const key=anchor.group??null;
  const group=groups.find(item=>item.key===key&&Math.abs(item.x-anchor.x)<=reach&&Math.abs(item.y-anchor.y)<=rise);
  if(!group){groups.push({key,x:anchor.x,y:anchor.y,members:[anchor]});continue;}
  group.members.push(anchor);
  group.x=group.members.reduce((sum,item)=>sum+item.x,0)/group.members.length;
  // The column starts above the highest head, so no label covers a person of its own group.
  group.y=Math.min(group.y,anchor.y);
 }
 const blocks=[];
 for(const group of groups) {
  const size=group.members.length,wide=Math.max(...group.members.map(member=>member.half??half));
  const block={key:group.key,x:group.x,bottom:group.y,top:group.y-(size===1?single:size*row+tick),half:size===1?group.members[0].soloHalf??soloHalf:wide,size,lift:0,nudge:0};
  const crosses=other=>Math.abs(other.x-block.x)<other.half+block.half-1&&block.top<other.bottom&&other.top<block.bottom;
  // A lone label that touches a neighbour first steps aside, no further than half its own width, so its mark still
  // reaches the head under it; the nearer side that crosses nothing wins.
  const first=size===1?blocks.find(crosses):null;
  if(first) {
   const sides=[first.x+first.half+block.half-1-block.x,first.x-first.half-block.half+1-block.x].sort((a,b)=>Math.abs(a)-Math.abs(b));
   const step=sides.find(dx=>Math.abs(dx)<=block.half&&!blocks.some(other=>crosses({...other,x:other.x-dx})));
   if(step!==undefined){block.x+=step;block.nudge=step;}
  }
  // Otherwise lifted until it crosses no column already placed. A lone label that has to move becomes a row, as wide as one.
  for(let pass=0;pass<8;pass++) {
   const hit=blocks.find(crosses);
   if(!hit)break;
   if(size===1&&!block.lift){block.top=block.bottom-row-tick;block.half=wide;}
   const shift=block.bottom-(hit.top-gap);
   block.top-=shift;block.bottom-=shift;block.lift+=shift;
  }
  blocks.push(block);
  group.block=block;
 }
 const labels=new Map();
 for(const group of groups) {
  const {block}=group,size=group.members.length,stacked=size>1||block.lift>0;
  // Rows follow the ids, so two people standing together never swap places between frames.
  [...group.members].sort((a,b)=>String(a.id).localeCompare(String(b.id)))
   .forEach((member,index)=>labels.set(member.id,{x:size===1?member.x+block.nudge:group.x,y:block.bottom-index*row,row:index,size,stacked,lifted:block.lift>0,nudge:block.nudge}));
 }
 return {labels,blocks};
}

/**
 * Where the name of each place goes. A place with people in it heads their column; any other keeps its own
 * anchor. A name that would cross a column or another name moves a line up or down until it is clear; with no
 * room within reach it is left out rather than written over something else.
 * `names` are {id,x,y,half}; returns a Map of id to {x,y}, or to null for a name left out.
 */
export function placeNames(names,blocks,{line=16,tall=8}={}) {
 const placed=[],spots=new Map();
 const clear=spot=>!placed.some(other=>Math.abs(other.x-spot.x)<other.half+spot.half&&Math.abs(other.y-spot.y)<tall*2-.5)
  &&!blocks.some(block=>Math.abs(block.x-spot.x)<block.half+spot.half&&spot.y+tall>block.top&&spot.y-tall<block.bottom);
 const column=name=>blocks.find(block=>block.key!==null&&block.key===name.id);
 // Names that head a column are placed first: the others make room for them.
 for(const name of [...names].sort((a,b)=>Number(Boolean(column(b)))-Number(Boolean(column(a))))) {
  const own=column(name),base=own?{x:own.x,y:own.top-tall-2}:{x:name.x,y:name.y};
  const spot=[0,-1,1,-2,2,-3,3].map(step=>({x:base.x,y:base.y+step*line,half:name.half})).find(clear)||null;
  if(spot)placed.push(spot);
  spots.set(name.id,spot&&{x:spot.x,y:spot.y});
 }
 return spots;
}
