import {boundedRoute} from "./road-network.js";
import {streetKey} from "./nyc-addresses.js";

const validPoint = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) &&
  Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90;
const turn = (a,b,c) => (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
const same = (a,b) => a[0] === b[0] && a[1] === b[1];
const pointKey = p => p.map(n=>n.toFixed(7)).join(",");
const palette=["#12656b","#a33914"];
export function districtColor(ed,contexts){
  const names=[...new Set(contexts.map(c=>String(c.ed).toUpperCase()))].sort();
  const name=String(ed||"").toUpperCase(),suffix=key=>key.match(/[AB]$/)?.[0];
  if(names.length<=2 && names.filter(key=>suffix(key)===suffix(name)).length===1){
    const letter=suffix(name)||({A:"B",B:"A"}[suffix(names.find(n=>n!==name)||"")]);
    if(letter)return palette[letter==="A"?1:0];
  }
  return palette[Math.max(0,names.indexOf(name))%palette.length];
}

export function citedRows(area, rows) {
  const ids = new Set(area?.evidenceIds || []);
  return rows.filter(row=>row.ed === area.ed && ids.has(row.id));
}

// Some street ranges lie on the centerline, a few metres outside the block.
export function nearBlock(point,geometry){
  const poly=geometry?.type==="Polygon"?geometry.coordinates[0]:null;
  if(!poly?.length)return true;
  const cos=Math.cos(point[1]*Math.PI/180);
  let inside=false;
  for(let i=0,j=poly.length-1;i<poly.length;j=i++){
    const a=poly[i],b=poly[j];
    if((a[1]>point[1])!==(b[1]>point[1]) && point[0]<(b[0]-a[0])*(point[1]-a[1])/(b[1]-a[1])+a[0])inside=!inside;
    const ax=(a[0]-point[0])*cos*111000,ay=(a[1]-point[1])*111000;
    const dx=(b[0]-a[0])*cos*111000,dy=(b[1]-a[1])*111000;
    const t=Math.max(0,Math.min(1,-(ax*dx+ay*dy)/(dx*dx+dy*dy||1)));
    if(Math.hypot(ax+t*dx,ay+t*dy)<=30)return true;
  }
  return inside;
}

function hull(points) {
  const sorted=[...points].sort((a,b)=>a[0]-b[0] || a[1]-b[1]);
  function half(vertices) {
    const edge=[];
    for(const p of vertices){
      while(edge.length>1 && turn(edge.at(-2),edge.at(-1),p)<=0)edge.pop();
      edge.push(p);
    }
    return edge.slice(0,-1);
  }
  return [...half(sorted),...half(sorted.reverse())];
}

export function addressExtent(area, rows, block) {
  const chosen=citedRows(area, rows);
  const eligible=chosen.filter(r=>
    ["schedule","schedule_check"].includes(r.type) && r.street && r.houseNumber &&
    !/[?]/.test(r.street+r.houseNumber) && !r.outsideBlock &&
    (!r.observedEd || String(r.observedEd).toUpperCase() === area.ed.toUpperCase()) &&
    validPoint(r.point) && ["point","building","parcel","range"].includes(r.precision) &&
    r.locationSource && nearBlock(r.point, block));
  const addressKey=r=>streetKey(r.street)+"|"+String(r.houseNumber).trim().toLowerCase();
  const locations=new Map();
  for(const row of eligible){
    const name=addressKey(row);
    if(!locations.has(name))locations.set(name,new Set());
    locations.get(name).add(pointKey(row.point));
  }
  const records=eligible.filter(r=>locations.get(addressKey(r)).size===1);
  const addresses=new Set(records.map(addressKey));
  const points=[...new Map(records.map(r=>[pointKey(r.point),r.point])).values()];
  const result={ed:area.ed,kind:area.kind,records,evidenceIds:records.map(r=>r.id),drawn:false};
  if(points.length<3 || addresses.size<3)
    return {...result,note:"At least three distinct matched addresses at different positions are needed. "+points.length+" cited location(s) can be shown."};
  const vertices=hull(points);
  const [lon,lat]=vertices[0], scale=Math.cos(lat*Math.PI/180)*111000;
  const xy=vertices.map(p=>[(p[0]-lon)*scale,(p[1]-lat)*111000]);
  const end=xy.reduce((best,p)=>Math.hypot(...p)>Math.hypot(...best)?p:best,xy[0]);
  const width=Math.max(...xy.map(p=>Math.abs(end[0]*p[1]-end[1]*p[0])/Math.hypot(...end)));
  if(vertices.length<3 || !(width>=2))
    return {...result,note:"The cited locations lie along essentially one line. Their pins show the known frontage."};
  // Detect a single isolated geocode only when other points provide a local scale.
  // Never remove it silently or infer which of two disconnected groups is correct.
  if(points.length>=4){
    const distances=points.map((p,i)=>{
      let best=Infinity;
      for(let j=0;j<points.length;j++)if(i!==j)best=Math.min(best,Math.hypot((p[0]-points[j][0])*scale,(p[1]-points[j][1])*111000));
      return best;
    }).sort((a,b)=>a-b);
    if(distances.at(-1)>Math.max(1000,10*distances[Math.floor((distances.length-1)/2)]))
      return {...result,note:"An isolated address match is far from the other cited locations. Inspect its original page and modern match before connecting these points."};
  }
  const ranges=records.some(r=>r.precision==="range");
  return {...result,drawn:true,geometry:{type:"Polygon",coordinates:[[...vertices,vertices[0]]]},
    note:"Outline around "+points.length+" distinct modern locations for "+addresses.size+" cited addresses. The boundary between EDs may fall inside or outside this outline."+
      (ranges?" Some locations are interpolated street-range matches.":"")};
}

export function documentedBlock(area,rows,contexts) {
  const i=contexts.findIndex(ctx=>ctx.ed===area.ed), reference=contexts[i]?.blockEvidence;
  const records=citedRows(area,rows).filter(r=>r.type==="documented_block" && r.role==="district" && r.id==="K"+(i+1));
  const base={ed:area.ed,kind:area.kind,records,evidenceIds:records.map(r=>r.id),drawn:false};
  if(!records.length || reference?.ed!==area.ed || reference.role!=="district" || reference.block?.type!=="Polygon")
    return {...base,note:"A source assigning the entire mapped block to this ED is required. The parent block alone cannot establish its internal division."};
  return {...base,drawn:true,geometry:reference.block,note:"The archival reference assigns this complete block to the selected ED. The displayed street geometry comes from the modern block layer."};
}

function simpleRing(ring) {
  const last=ring.length-1;
  if(last<3 || !same(ring[0],ring[last]) || new Set(ring.slice(0,last).map(pointKey)).size!==last)return false;
  const edges=ring.slice(0,-1).map((p,i)=>({i,p,q:ring[i+1],min:Math.min(p[0],ring[i+1][0]),max:Math.max(p[0],ring[i+1][0])})).sort((a,b)=>a.min-b.min);
  for(let i=0;i<edges.length;i++){
    const a=edges[i];
    for(let j=i+1;j<edges.length && edges[j].min<=a.max;j++){
      const b=edges[j],distance=Math.abs(a.i-b.i);
      if(distance===1 || distance===last-1 || Math.max(a.p[1],a.q[1])<Math.min(b.p[1],b.q[1]) || Math.max(b.p[1],b.q[1])<Math.min(a.p[1],a.q[1]))continue;
      if(turn(a.p,a.q,b.p)*turn(a.p,a.q,b.q)<=0 && turn(b.p,b.q,a.p)*turn(b.p,b.q,a.q)<=0)return false;
    }
  }
  return true;
}

export function streetCircuit(networks) {
  const ring=[];
  for(const [i,road] of networks.entries()){
    const route=boundedRoute([road,networks[(i+networks.length-1)%networks.length],networks[(i+1)%networks.length]]);
    if(!route.drawn)return {drawn:false,note:route.note};
    const coords=route.latLngs.map(([lat,lon])=>[lon,lat]);
    if(i && !same(ring.at(-1),coords[0]))return {drawn:false,note:"The mapped street sections do not meet at a common corner."};
    ring.push(...(i?coords.slice(1):coords));
  }
  if(!ring.length || !simpleRing(ring))return {drawn:false,note:"The streets do not produce a single closed outline. Check the source and the street names."};
  return {drawn:true,geometry:{type:"Polygon",coordinates:[ring]},note:"The named streets form one closed circuit on the 2020 road network. Check for changes since enumeration."};
}
