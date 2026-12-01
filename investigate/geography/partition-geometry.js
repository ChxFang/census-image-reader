import clipping from "./vendor/polygon-clipping.js";

const empty=[];
export const union=parts=>{
  const nonempty=parts.filter(p=>p?.length);
  return nonempty.length ? clipping.union(...nonempty) : empty;
};
export const intersection=(a,b)=>a.length && b.length ? clipping.intersection(a,b) : empty;
export const difference=(a,b)=>a.length && b.length ? clipping.difference(a,b) : a;
function ringArea(ring){
  let sum=0;
  for(let i=1;i<ring.length;i++)sum+=ring[i-1][0]*ring[i][1]-ring[i][0]*ring[i-1][1];
  return Math.abs(sum)/2;
}
export const area=multi=>multi.reduce((sum,poly)=>sum+ringArea(poly[0])-poly.slice(1).reduce((holes,r)=>holes+ringArea(r),0),0);
export function extent(multi){
  const box=[Infinity,Infinity,-Infinity,-Infinity];
  for(const poly of multi)for(const [x,y] of poly[0]){
    box[0]=Math.min(box[0],x);box[1]=Math.min(box[1],y);box[2]=Math.max(box[2],x);box[3]=Math.max(box[3],y);
  }
  return box;
}
export function localFrame(polygon){
  const [lon,lat]=polygon.coordinates[0][0];
  const dx=111320*Math.cos(lat*Math.PI/180),dy=110980;
  const project=([x,y])=>{
    if(!Number.isFinite(x)||!Number.isFinite(y)||Math.abs(x)>180||Math.abs(y)>85)throw Error("Invalid reference coordinates.");
    return [Math.round((x-lon)*dx*1e6)/1e6,Math.round((y-lat)*dy*1e6)/1e6];
  };
  const unproject=([x,y])=>[lon+x/dx,lat+y/dy];
  return {project,unproject,
    read:g=>{
      const polygons=g?.type==="Polygon"?[g.coordinates]:g?.type==="MultiPolygon"?g.coordinates:null;
      if(!polygons?.length)throw Error("A parcel or building is missing polygon geometry.");
      return polygons.map(poly=>poly.map(r=>r.map(project)));
    },
    write:multi=>multi.length===1?{type:"Polygon",coordinates:multi[0].map(r=>r.map(unproject))}:
      {type:"MultiPolygon",coordinates:multi.map(p=>p.map(r=>r.map(unproject)))}
  };
}
function inRing([x,y],ring){
  let inside=false;
  for(let i=1;i<ring.length;i++){
    const [a,b]=ring[i-1],[c,d]=ring[i];
    if((b>y)!==(d>y) && x<(c-a)*(y-b)/(d-b)+a)inside=!inside;
  }
  return inside;
}
export const contains=(multi,p)=>multi.some(poly=>inRing(p,poly[0])&&!poly.slice(1).some(r=>inRing(p,r)));
function distanceToEdge(p,a,b){
  const dx=b[0]-a[0],dy=b[1]-a[1],t=Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dy)/(dx*dx+dy*dy||1)));
  return Math.hypot(p[0]-a[0]-t*dx,p[1]-a[1]-t*dy);
}
export function edgeDistance(multi,p){
  let min=Infinity;
  for(const poly of multi)for(const r of poly)for(let i=1;i<r.length;i++)min=Math.min(min,distanceToEdge(p,r[i-1],r[i]));
  return min;
}
export const distance=(multi,p)=>contains(multi,p)?0:edgeDistance(multi,p);
export function interior(multi){
  // Pick the midpoint of a wide horizontal interior span, including for concave lots.
  const poly=multi.reduce((a,b)=>area([a])>=area([b])?a:b),box=extent([poly]);
  let best, width=-1;
  const ys=[.5,.33,.67,.15,.85].map(f=>box[1]+(box[3]-box[1])*f);
  for(const y of ys){
    const hits=[];
    for(const r of poly)for(let i=1;i<r.length;i++){
      const [ax,ay]=r[i-1],[bx,by]=r[i];
      if((ay>y)!==(by>y))hits.push(ax+(bx-ax)*(y-ay)/(by-ay));
    }
    hits.sort((a,b)=>a-b);
    for(let i=1;i<hits.length;i+=2)if(hits[i]-hits[i-1]>width){
      width=hits[i]-hits[i-1];best=[(hits[i]+hits[i-1])/2,y];
    }
  }
  if(!best)throw Error("No interior point could be established for a reference feature.");
  return best;
}
// Half-plane nearer site a than site b, in local metres.
function nearer(poly,a,b){
  const dx=b[0]-a[0],dy=b[1]-a[1],k=(dx*(a[0]+b[0])+dy*(a[1]+b[1]))/2;
  const out=[];
  for(let i=0;i<poly.length;i++){
    const s=poly[i],e=poly[(i+1)%poly.length],ds=s[0]*dx+s[1]*dy-k,de=e[0]*dx+e[1]*dy-k;
    if(ds<=0)out.push(s);
    if((ds<=0)!==(de<=0)){
      const t=ds/(ds-de);
      out.push([s[0]+t*(e[0]-s[0]),s[1]+t*(e[1]-s[1])]);
    }
  }
  return out;
}
function edgeSites(own,other,step){
  const sites=[];
  for(const poly of own)for(const ring of poly)for(let i=1;i<ring.length;i++){
    const [x,y]=ring[i-1],dx=ring[i][0]-x,dy=ring[i][1]-y,len=Math.hypot(dx,dy);
    const n=Math.ceil(len/step);
    for(let j=0;j<n;j++){
      const t=(j+.5)/n,p=[x+dx*t,y+dy*t];
      if(distance(other,p)>.05)sites.push(p);
    }
  }
  return sites;
}
export function allocateOpenSpace(parent,owned,frontages=[[],[]]){
  const open=difference(parent,union(owned));
  if(!open.length)return owned[0];
  const box=extent(parent),step=Math.max(6,Math.hypot(box[2]-box[0],box[3]-box[1])/80);
  const sites=owned.map((g,i)=>edgeSites(g,owned[1-i],step));
  for(const [side,lines] of frontages.entries())for(const line of lines){
    for(let i=1;i<line.length;i++){
      const a=line[i-1],b=line[i],count=Math.ceil(Math.hypot(b[0]-a[0],b[1]-a[1])/step);
      for(let j=0;j<count;j++){
        const t=(j+.5)/count;
        sites[side].push([a[0]+t*(b[0]-a[0]),a[1]+t*(b[1]-a[1])]);
      }
    }
  }
  if(sites.some(s=>!s.length))throw Error("The parcels do not provide opposing block edges for the unassigned land.");
  const rectangle=[[box[0]-1,box[1]-1],[box[2]+1,box[1]-1],[box[2]+1,box[3]+1],[box[0]-1,box[3]+1]];
  const contributions=[];
  for(const a of sites[0]){
    let cell=rectangle;
    for(const b of sites[1]){cell=nearer(cell,a,b);if(cell.length<3)break;}
    if(cell.length>=3){
      cell=cell.map(p=>p.map(n=>Math.round(n*1e6)/1e6));
      contributions.push([[cell.concat([cell[0]])]]);
    }
  }
  return union([owned[0],intersection(open,union(contributions))]);
}
const separation=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const snap=p=>p.map(n=>Math.round(n*1e6)/1e6);
const pointId=p=>p.join(",");
const edgeId=(p,q)=>{const a=pointId(p),b=pointId(q);return a<b?a+"|"+b:b+"|"+a;};
export function cleanGeometry(g){
  const result=[];
  for(const poly of g){
    const clean=[];
    for(const ring of poly){
      const vertices=ring.slice(0,-1).map(snap);
      let removed=true;
      while(removed && vertices.length>=3){
        removed=false;
        for(let i=0;i<vertices.length;i++){
          const a=vertices[(i+vertices.length-1)%vertices.length],b=vertices[i],c=vertices[(i+1)%vertices.length];
          const ab=[b[0]-a[0],b[1]-a[1]],bc=[c[0]-b[0],c[1]-b[1]];
          const ac=separation(a,c),turn=Math.abs(ab[0]*bc[1]-ab[1]*bc[0]);
          if(separation(a,b)<.00001 || (ab[0]*bc[0]+ab[1]*bc[1]<0 && (ac<.00001 || turn/ac<.00005))){
            vertices.splice(i,1);removed=true;break;
          }
        }
      }
      const closed=vertices.length>=3?[...vertices,vertices[0]]:[];
      if(closed.length && ringArea(closed)>.00005)clean.push(closed);
      else if(ring===poly[0])break;
    }
    if(clean.length)result.push(clean);
  }
  return result;
}
// Boolean engines may drop an intermediate collinear vertex from just one ring.
// Insert its opposite ID so adjacent output polygons share an identical edge chain.
export function nodeSharedEdges(parts){
  const points=parts.map(m=>[...new Map(m.flat(1).flat(1).map(p=>[pointId(p),p])).values()]);
  return parts.map((m,side)=>m.map(poly=>poly.map(ring=>{
    const result=[];
    for(let i=1;i<ring.length;i++){
      const a=ring[i-1],b=ring[i],dx=b[0]-a[0],dy=b[1]-a[1],d=dx*dx+dy*dy;
      result.push(a);
      const between=[];
      for(const p of points[1-side]){
        if(separation(a,p)<.00001 || separation(b,p)<.00001 || distanceToEdge(p,a,b)>.00001)continue;
        const t=((p[0]-a[0])*dx+(p[1]-a[1])*dy)/d;
        if(t>0 && t<1)between.push([t,p]);
      }
      between.sort((p,q)=>p[0]-q[0]);
      for(const [,p] of between)if(separation(result.at(-1),p)>.00001)result.push(p);
    }
    return [...result,result[0]];
  })));
}
export function simplePolygons(multi){
  // Check edge crossings in the geometry that will actually be serialized.
  const edges=[];
  for(const poly of multi)for(const ring of poly){
    if(new Set(ring.slice(0,-1).map(pointId)).size!==ring.length-1)return false;
    for(let i=1;i<ring.length;i++)edges.push({a:ring[i-1],b:ring[i],i,ring});
  }
  const cross=(p,q,r)=>(q[0]-p[0])*(r[1]-p[1])-(q[1]-p[1])*(r[0]-p[0]);
  for(let i=0;i<edges.length;i++)for(let j=0;j<i;j++){
    const x=edges[i],y=edges[j];
    if(x.ring===y.ring && (x.i-y.i===1 || x.i-y.i===x.ring.length-2))continue;
    if(Math.max(x.a[0],x.b[0])<Math.min(y.a[0],y.b[0]) || Math.max(y.a[0],y.b[0])<Math.min(x.a[0],x.b[0]) ||
       Math.max(x.a[1],x.b[1])<Math.min(y.a[1],y.b[1]) || Math.max(y.a[1],y.b[1])<Math.min(x.a[1],x.b[1]))continue;
    if(cross(x.a,x.b,y.a)*cross(x.a,x.b,y.b)<=0 && cross(y.a,y.b,x.a)*cross(y.a,y.b,x.b)<=0){
      if(x.ring!==y.ring && [x.a,x.b].some(p=>[y.a,y.b].some(q=>pointId(p)===pointId(q))))continue;
      return false;
    }
  }
  return true;
}
export function commonLines(a,b,unproject){
  const lines=[];let length=0;
  const other=new Set(b.flatMap(poly=>poly.flatMap(r=>r.slice(1).map((p,i)=>edgeId(r[i],p)))));
  for(const poly of a)for(const r of poly){
    let run=[];
    const flush=()=>{if(run.length>1)lines.push({type:"LineString",coordinates:run.map(unproject)});run=[];};
    for(let i=1;i<r.length;i++){
      const p=r[i-1],q=r[i];
      if(other.has(edgeId(p,q))){
        if(!run.length)run.push(p);
        run.push(q);length+=Math.hypot(q[0]-p[0],q[1]-p[1]);
      }else flush();
    }
    flush();
  }
  return {lines,length};
}
