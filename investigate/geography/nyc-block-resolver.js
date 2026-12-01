import {streetKey} from "./nyc-addresses.js";
import {fetchRoadNetwork} from "./road-network.js";
import {localFrame, distance, area, intersection} from "./partition-geometry.js";

const blocks = "https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/tigerWMS_Census2020/MapServer/10";
const fetchedBlocks = new Map();
const counties = {"bronx-county":"36005","kings-county":"36047","new-york-county":"36061","queens-county":"36081","richmond-county":"36085"};
function extent(points, pad) {
  const xs=points.map(p=>p[0]), ys=points.map(p=>p[1]);
  const box=[Math.min(...xs)-pad,Math.min(...ys)-pad,Math.max(...xs)+pad,Math.max(...ys)+pad];
  return {box, toBBoxString:()=>box.join(","), contains:([y,x])=>x>=box[0]&&x<=box[2]&&y>=box[1]&&y<=box[3]};
}

function segmentDistance(p,a,b) {
  const dx=b[0]-a[0],dy=b[1]-a[1];
  const t=Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dy)/(dx*dx+dy*dy||1)));
  return Math.hypot(p[0]-a[0]-t*dx,p[1]-a[1]-t*dy);
}

function blockQuery(geoid) {
  return new URLSearchParams({where:"GEOID='"+geoid+"'",outFields:"GEOID",returnGeometry:"true",outSR:"4326",f:"geojson"});
}

// A supplied GEOID must actually describe the polygon receiving the fabric.
// Cached inspected geometry also avoids a duplicate lookup after a successful
// four-street resolution.
export async function matchesCensusBlock(geoid,block,signal) {
  let official=fetchedBlocks.get(geoid);
  if (!official) {
    const res=await fetch(blocks+"/query?"+blockQuery(geoid),{signal});
    if (!res.ok) throw Error("The 2020 Census block could not be checked.");
    const result=await res.json();
    if (result.features?.length!==1 || String(result.features[0].properties?.GEOID)!==geoid) return false;
    official=result.features[0].geometry;
    if (official?.type!=="Polygon" || official.coordinates.length!==1) return false;
    fetchedBlocks.set(geoid,official);
  }
  if (official===block) return true;
  const frame=localFrame(official), ref=frame.read(official), candidate=frame.read(block);
  const difference=area(ref)+area(candidate)-2*area(intersection(ref,candidate));
  return difference <= Math.max(.05,Math.min(6,area(ref)*.0002));
}

// Every 2020 block edge must follow exactly one named road. Each street's
// edges must be contiguous around the perimeter. A nearby street alone is
// insufficient. Intermediate samples catch edges that depart from a road.
export function matchNYCPerimeter(block, streets, networks) {
  const frame=localFrame(block);
  const segments=networks.map(n=>{
    const edges=[];
    for (const [k,neighbors] of n.neighbors) for (const v of neighbors) {
      if (v<=k) continue;
      edges.push([k,v].map(key=>{const [y,x]=n.points.get(key);return frame.project([x,y]);}));
    }
    return edges;
  });
  const ring=block.coordinates[0], edges=[];
  for (let i=1;i<ring.length;i++) {
    const a=frame.project(ring[i-1]), b=frame.project(ring[i]);
    const dx=b[0]-a[0], dy=b[1]-a[1], count=Math.max(2,Math.ceil(Math.hypot(dx,dy)/15));
    if (!(dx||dy)) continue;
    const possible=segments.flatMap((road,j)=>{
      for(let k=0;k<count;k++) {
        const f=(k+.5)/count,p=[a[0]+f*dx,a[1]+f*dy];
        if(!road.some(([u,v])=>segmentDistance(p,u,v)<=2)) return [];
      }
      return [j];
    });
    if (possible.length!==1) return null;
    edges.push({j:possible[0],a:ring[i-1],b:ring[i]});
  }
  const start=edges.findIndex((e,i)=>e.j!==edges[(i+edges.length-1)%edges.length].j);
  if (start<0) return null;
  const grouped=[];
  for (const e of [...edges.slice(start),...edges.slice(0,start)]) {
    if (!grouped.length || grouped.at(-1).j!==e.j) grouped.push({j:e.j,points:[e.a]});
    grouped.at(-1).points.push(e.b);
  }
  if (grouped.length!==streets.length || new Set(grouped.map(g=>g.j)).size!==streets.length) return null;
  return grouped.map(g=>({street:streets[g.j],geometry:{type:"LineString",coordinates:g.points}}));
}

// The caller separately verifies that the original records identify a whole
// parent block. Supply only independently located schedule addresses.
export async function resolveNYCBlock({countyId,streets,points},signal) {
  const fips=counties[countyId] || String(countyId);
  if (!Object.values(counties).includes(fips) || !Array.isArray(streets) || streets.length!==4 ||
      !streets.every(s=>typeof s==="string" && s.trim() && s.length<=100) || new Set(streets.map(streetKey)).size!==4) return null;
  if (!Array.isArray(points) || points.length<2 || points.length>3000 ||
      !points.every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)&&p[0]>-74.3&&p[0]<-73.65&&p[1]>40.45&&p[1]<40.94)) return null;
  const bounds=extent(points,.00003);
  const [w,s,e,n]=bounds.box;
  if ((e-w)*84500>1000 || (n-s)*111000>1000 || Math.hypot((e-w-.00006)*84500,(n-s-.00006)*111000)<5) return null;
  const query=new URLSearchParams({geometry:bounds.toBBoxString(),geometryType:"esriGeometryEnvelope",
    spatialRel:"esriSpatialRelIntersects",inSR:"4326",outSR:"4326",where:"STATE='"+fips.slice(0,2)+"' AND COUNTY='"+fips.slice(2)+"'",
    returnGeometry:"true",outFields:"GEOID",resultRecordCount:"200",f:"geojson"});
  const response=await fetch(blocks+"/query?"+query,{signal});
  if (!response.ok) throw Error("The 2020 Census block service is unavailable.");
  const payload=await response.json();
  if (!Array.isArray(payload.features) || payload.exceededTransferLimit || payload.properties?.exceededTransferLimit || payload.features.length>=200)
    throw Error("The complete set of nearby Census blocks could not be checked.");
  const candidates=payload.features.filter(f=>{
    const block=f.geometry;
    if (block?.type!=="Polygon" || block.coordinates.length!==1 || block.coordinates[0].length>240 ||
        !String(f.properties.GEOID).startsWith(fips)) return false;
    const frame=localFrame(block), shape=frame.read(block);
    return points.every(p=>distance(shape,frame.project(p))<=1);
  });
  if (candidates.length!==1) return null;
  const {geometry:block,properties} = candidates[0];
  const networks=await fetchRoadNetwork(streets,extent(block.coordinates[0],.0017),streetKey,signal);
  const perimeter=matchNYCPerimeter(block,streets,networks);
  if (!perimeter) return null;
  const blockGeoid=String(properties.GEOID);
  fetchedBlocks.set(blockGeoid,block);
  return {block,blockGeoid,perimeter,sources:[
    {name:"2020 Census block "+blockGeoid,url:blocks+"/query?"+blockQuery(blockGeoid)},
    {name:"2020 Census TIGER/Line county roads",url:"https://www2.census.gov/geo/tiger/TIGER2020/ROADS/tl_2020_"+fips+"_roads.zip"}]};
}
