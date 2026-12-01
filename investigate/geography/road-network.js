const endpoint="https://tigerweb.geo.census.gov/arcgis/rest/services/Census2020/tigerWMS_PhysicalFeatures/MapServer/";
const nodeKey=([x,y])=>x.toFixed(6)+","+y.toFixed(6);
const linkKey=(a,b)=>a<b?a+"|"+b:b+"|"+a;

export async function fetchRoadNetwork(names,bounds,streetKey,signal) {
  const variants=names.map(name=>{const k=streetKey(name);return new Set([k,k.replace(/^st /,"saint "),k.replace(/^saint /,"st ")]);});
  if(variants.some(v=>!v.size || !v.values().next().value) || variants.some((v,i)=>variants.slice(0,i).some(other=>[...v].some(n=>other.has(n)))))
    throw Error("Enter distinct street names.");
  // TIGER uses names such as "E 11th St"; the matching key uses "e 11 st".
  const ordinal=n=>{const v=Number(n),last=v%100;return n+((last>10&&last<14)?"th":({1:"st",2:"nd",3:"rd"}[v%10]||"th"));};
  const words=["","first","second","third","fourth","fifth","sixth","seventh","eighth","ninth","tenth","eleventh","twelfth"];
  const terms=new Set();
  for(const [i,v] of variants.entries()){
    terms.add(names[i].trim());
    for(const k of v){
      terms.add(k);terms.add(k.replace(/\b\d+\b/g,ordinal));
      terms.add(k.replace(/\b\d+\b/g,n=>words[Number(n)]||n));
    }
  }
  const quoted=[...terms].map(n=>"'"+n.toUpperCase().replaceAll("'","''")+"'").join(",");
  const params=new URLSearchParams({where:"UPPER(NAME) IN ("+quoted+")",geometry:bounds.toBBoxString(),
    geometryType:"esriGeometryEnvelope",spatialRel:"esriSpatialRelIntersects",inSR:"4326",outSR:"4326",
    returnGeometry:"true",outFields:"NAME",resultRecordCount:"400",f:"json"});
  const layers=await Promise.all([1,3,5].map(async id=>{
    const response=await fetch(endpoint+id+"/query?"+params,{signal});
    if(!response.ok)throw Error("The Census road service could not complete this search.");
    const payload=await response.json();
    if(!Array.isArray(payload.features))throw Error("The Census road service could not complete this search.");
    if(payload.exceededTransferLimit)throw Error("Zoom in to search a smaller area.");
    return payload.features;
  }));
  return buildNetworks(layers.flat(),variants,bounds,streetKey);
}

export function buildNetworks(features,variants,bounds,streetKey) {
  const networks=variants.map(()=>({points:new Map(),neighbors:new Map()}));
  for(const feature of features){
    const idx=variants.findIndex(v=>v.has(streetKey(feature.attributes.NAME)));
    if(idx<0) continue;
    const {points,neighbors}=networks[idx];
    for(const path of feature.geometry?.paths || []){
      let prev=null;
      for(const xy of path){
        const latLng=[xy[1],xy[0]];
        if(!bounds.contains(latLng)){prev=null;continue;}
        const key=nodeKey(xy);
        points.set(key,latLng);
        if(!neighbors.has(key)) neighbors.set(key,new Set());
        if(prev && prev!==key){neighbors.get(prev).add(key);neighbors.get(key).add(prev);}
        prev=key;
      }
    }
  }
  return networks;
}

export const commonNodes=(a,b)=>[...a.points.keys()].filter(k=>b.points.has(k));

export function boundedRoute([road,fromRoad,toRoad]){
  const starts=commonNodes(road,fromRoad),ends=commonNodes(road,toRoad);
  if(starts.length!==1 || ends.length!==1 || starts[0]===ends[0])
    return {drawn:false,note:"The two archival corners could not each be matched to a unique 2020 road vertex in this map view."};
  const start=starts[0],end=ends[0];
  const via=new Map([[start,null]]), queue=[start];
  for(let i=0;i<queue.length && !via.has(end);i++){
    for(const next of road.neighbors.get(queue[i])){
      if(!via.has(next)){via.set(next,queue[i]);queue.push(next);}
    }
  }
  if(!via.has(end))return {drawn:false,note:"The modern street is disconnected between the two corners in this map view."};
  const path=[];
  for(let v=end;v!==null;v=via.get(v))path.push(v);
  path.reverse();
  // Remove the candidate path's edges. If two distinct path vertices are
  // still connected there is another possible route between the corners.
  const pathNodes=new Set(path), pathEdges=new Set(path.slice(1).map((v,i)=>linkKey(v,path[i])));
  const seen=new Set();
  for(const root of path){
    if(seen.has(root))continue;
    const component=[root];seen.add(root);
    for(let i=0;i<component.length;i++){
      for(const v of road.neighbors.get(component[i])){
        if(pathEdges.has(linkKey(v,component[i]))||seen.has(v))continue;
        if(pathNodes.has(v))return {drawn:false,note:"Multiple named-street routes connect these corners. This segment requires review."};
        seen.add(v);component.push(v);
      }
    }
  }
  return {drawn:true,latLngs:path.map(v=>road.points.get(v)),note:"Candidate follows the connected 2020 street between the two named archival corners. Check it against the original description."};
}
