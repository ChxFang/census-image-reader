import "./geography/leaflet.js";
import {fetchRoadNetwork,commonNodes,boundedRoute} from "./geography/road-network.js";

const L = window.L;
const asset = name => new URL("./geography/" + name, import.meta.url).href;
const style = document.createElement("link");
style.rel = "stylesheet";
style.href = asset("leaflet.css");
document.head.append(style);
const localStyle = document.createElement("link");
localStyle.rel = "stylesheet";
localStyle.href = asset("locator.css");
document.head.append(localStyle);

const states = new Map();
const lookupCache = new Map();
const boroughCities = {36047:"Brooklyn", 36061:"New York", 36085:"Staten Island", 36005:"Bronx"};
const color = ["#692a79","#0e6c71"];
const element = (tag,text) => {
  const el = document.createElement(tag);
  if (text) el.textContent = text;
  return el;
};
const normalize = value => String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g,"")
  .toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
const countyKey = value => normalize(String(value ?? "").replace(/\s*\([^)]*\)/g,"")).replace(/^st /,"saint ").replaceAll(" ","");
const placeType = /\s+(city|town|village|borough|cdp|township|plantation)$/i;

function localityFromDescription(text, county, id, indexedCity) {
  if (indexedCity && String(indexedCity).length < 90) {
    const matches=county.places.filter(p=>normalize(p[0].replace(placeType,""))===normalize(indexedCity));
    const matched=matches.find(p=>/ (city|village|borough)$/i.test(p[0])) || matches[0];
    return {name:indexedCity, label:matched?.[0] || indexedCity, point:matched?.slice(1), source:"schedule index"};
  }
  // NARA uses colon-separated headings from larger to smaller areas, e.g.
  // "Rye town - outside Mamaroneck village: Port Chester village: ...".
  const headings = String(text || "").split(/bounded by|that part|ward \d+/i)[0].slice(0,260).split(":").reverse();
  for (const heading of headings) {
    const affirmative = heading.split(/\b(?:outside|except|excluding|not including)\b/i)[0];
    const start = " "+normalize(affirmative)+" ";
    const candidates = county.places.filter(([name]) => {
      if (!placeType.test(name)) return false;
      const full = normalize(name), base = normalize(name.replace(placeType,"")), type = normalize(name.match(placeType)[1]);
      return start.includes(" "+full+" ") || start.includes(" "+type+" of "+base+" ");
    });
    const groups = new Set(candidates.map(p=>normalize(p[0].replace(placeType,""))));
    if (groups.size === 1) {
      const place=candidates[0];
      return {name:place[0].replace(placeType,""),label:place[0],point:place.slice(1),source:"ED description"};
    }
    if (groups.size > 1) break;
  }
  if (boroughCities[id]) return {name:boroughCities[id]};
  if (/ city$/i.test(county.name)) return {name:county.name.replace(/ city$/i,"")};
  return null;
}

function countyFor(context, data) {
  const wanted = new Set([countyKey(context.county),countyKey(context.countyId)]);
  for (const [id,county] of Object.entries(data)) {
    if (wanted.has(id) || wanted.has(countyKey(county.name))) return {id,county};
  }
  return null;
}

async function reference(state) {
  if (!/^[a-z]{2}$/i.test(state)) throw Error("Invalid state");
  if (!states.has(state)) {
    const request = fetch(asset(state.toLowerCase()+".json")).then(r=>{
      if (!r.ok) throw Error("County file unavailable");
      return r.json();
    }).catch(error=>{states.delete(state);throw error;});
    states.set(state,request);
  }
  return states.get(state);
}

const abbreviations = new Map(Object.entries({
  street:"st", avenue:"ave", boulevard:"blvd", circle:"cir", court:"ct", drive:"dr",
  lane:"ln", parkway:"pkwy", place:"pl", road:"rd", square:"sq", terrace:"ter",
  east:"e", north:"n", south:"s", west:"w", northeast:"ne", northwest:"nw", southeast:"se", southwest:"sw"
}));
const streetKey = street => normalize(street).split(" ").map(s=>abbreviations.get(s)||s).join(" ");

// Look for common vertices rather than apparent line crossings at overpasses.
function addStreetFinder(container,map,life){
  const details=element("details");
  details.className="geo-street-finder";
  details.append(element("summary","Find a street corner from the description"));
  const form=element("form"); form.className="geo-form";
  const inputs=["First street","Cross street"].map(name=>{
    const label=element("label",name), field=element("input");
    field.maxLength=70;field.required=true;label.append(field);form.append(label);
    return field;
  });
  const submit=element("button","Find corner");submit.type="submit";
  form.append(submit);
  const status=element("p","Search the visible area using two 2020 street names.");
  status.setAttribute("aria-live","polite");details.append(form,status);container.append(details);
  const hits=L.layerGroup().addTo(map);
  form.addEventListener("submit",async event=>{
    event.preventDefault();
    const wanted=inputs.map(input=>streetKey(input.value));
    if(wanted.some(n=>!n)||wanted[0]===wanted[1]) {status.textContent="Enter two distinct street names.";return;}
    const bounds=map.getBounds();
    hits.clearLayers();submit.disabled=true;status.textContent="Checking 2020 Census roads in this view…";
    const timer=AbortSignal.timeout(18000);
    const signal=AbortSignal.any([life.signal,timer]);
    try{
      const [first,second]=await fetchRoadNetwork(wanted,bounds,streetKey,signal);
      const points=commonNodes(first,second).map(k=>first.points.get(k));
      if(!points.length){status.textContent="No shared 2020 road vertex found here. Check the street spelling, zoom out or consult the historical map.";return;}
      const label=inputs.map(i=>i.value.trim()).join(" / ");
      for(const point of points){
        const text=element("span",label+" · Shared vertex on 2020 roads");
        L.circleMarker(point,{radius:7,color:"#533762",weight:3,fillColor:"#ffc857",fillOpacity:1}).bindTooltip(text).addTo(hits);
      }
      map.fitBounds(points,{padding:[35,35],maxZoom:17});
      status.textContent=points.length===1?"One shared vertex found on 2020 Census roads. Compare it with the original map.":points.length+" candidate road vertices. Check the historical map to identify the corner.";
    }catch(error){if(!life.signal.aborted)status.textContent=error.message.includes("Zoom in")?error.message:"The Census road service could not complete this search. Please try again.";}
    finally{if(!life.signal.aborted)submit.disabled=false;}
  },{signal:life.signal});
}

function evaluate(matches, street, number, city, state, countyId) {
  const qualified = matches.filter(m=>{
    const p = m.parts || {};
    const road = [p.preDirection,p.preType,p.preQualifier,p.streetName,p.suffixType,p.suffixDirection,p.suffixQualifier].filter(Boolean).join(" ");
    return m.county === countyId && normalize(p.state) === normalize(state)
      && normalize(p.city) === normalize(city) && streetKey(road) === streetKey(street)
      && String(m.name || "").split(/\s/)[0].toLowerCase() === number.toLowerCase()
      && Array.isArray(m.point) && m.point.every(Number.isFinite);
  });
  if (qualified.length !== 1) return {point:null,precision:"unlocated",status:qualified.length>1?
    "Multiple matching street ranges in this locality.": matches.length?
    "Returned addresses did not uniquely match the named street, locality and county.":"No matching 2020 street range."};
  return {point:qualified[0].point, precision:"range", status:"Interpolated on a 2020 Census street range.", matchedAddress:String(qualified[0].name)};
}

function censusClient(container, signal) {
  const frame = element("iframe");
  frame.setAttribute("sandbox","allow-scripts");
  frame.title = "Census address service";
  frame.hidden = true;
  frame.src = asset("census-geocoder.html");
  const ready = new Promise(resolve=>frame.addEventListener("load",resolve,{once:true}));
  container.append(frame);
  let sequence = 0;
  const pending = new Map();
  function receive(event) {
    if (event.source !== frame.contentWindow || event.origin !== "null" || event.data?.type !== "located") return;
    const resolve = pending.get(event.data.id);
    if (resolve) resolve(event.data);
  }
  window.addEventListener("message", receive, {signal});
  signal.addEventListener("abort", ()=>{
    for (const finish of [...pending.values()]) finish({error:true});
    frame.remove();
  },{once:true});
  return async (street,city,state) => {
    const id = ++sequence;
    return new Promise(resolve=>{
      const finish = data=>{clearTimeout(timer);pending.delete(id);resolve(data);};
      const timer = setTimeout(()=>finish({error:true}),24000);
      pending.set(id, finish);
      ready.then(()=>{if (pending.has(id)) frame.contentWindow?.postMessage({type:"locate",id,street,city,state},"*");});
      if (signal.aborted) finish({error:true});
    });
  };
}

export function renderGenericMap(container,{contexts,addresses=[],onSelect,onLocated,signal}={}) {
  const life = new AbortController();
  const context = contexts?.[0];
  container.replaceChildren();
  container.classList.add("geo-locator");
  const inactive={destroy(){},select(){},clearCandidates(){},async showCandidate(){return {drawn:false,note:"Select an ED first."};}};
  if (!context) return inactive;
  const notice = element("p","Finding the reference area…");
  const canvas = element("div");
  canvas.className = "geo-canvas";
  canvas.setAttribute("aria-label","Modern reference map");
  const form = element("form");
  form.className = "geo-form";
  const label = element("label","City or town on the schedule");
  const city = element("input");
  city.placeholder = "Enter a locality";
  city.maxLength = 100;
  label.append(city);
  const locate = element("button","Locate addresses");
  locate.type = "submit";
  locate.disabled = true;
  form.append(label,locate);
  const info = element("p");
  info.setAttribute("aria-live","polite");
  const detail = element("details");
  const missing = element("summary","Address match details");
  const report = element("ul");
  detail.append(missing, report);
  detail.hidden = true;
  const maps = element("a","Open in Google Maps");
  maps.target = "_blank"; maps.rel="noopener noreferrer";
  const source = element("a","U.S. Census 2020 reference data");
  source.href="https://www.census.gov/geographies/reference-files/time-series/geo/gazetteer-files.2020.html";
  source.target="_blank"; source.rel="noopener noreferrer";
  const attribution = element("p"); attribution.className = "geo-attribution";
  attribution.append(source,document.createTextNode(" · "),maps);
  container.append(notice,canvas,form,info,detail,attribution);
  const map = L.map(canvas,{scrollWheelZoom:false,zoomControl:true,keyboard:true}).setView([38,-80],5);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png",{
    maxZoom:19,attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
  }).addTo(map);
  const markers = L.layerGroup().addTo(map);
  const candidates = L.featureGroup().addTo(map);
  let candidateGeneration=0, candidateExtent=null;
  addStreetFinder(container,map,life);
  const byAddress = new Map();
  map.on("moveend",()=>{
    const p=map.getCenter();
    maps.href="https://www.google.com/maps/@?"+new URLSearchParams({api:"1",map_action:"map",center:p.lat+","+p.lng,zoom:String(map.getZoom())});
  });
  function fit(bounds,maxZoom=17) {map.fitBounds(bounds,{padding:[24,24],maxZoom,animate:false});}
  const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(()=>map.invalidateSize({pan:false}));
  observer?.observe(canvas);
  let active = true, busy=false, countyId=null, state=context.state.toUpperCase(), client=null;
  function destroy(){
    if (!active) return;
    active=false;observer?.disconnect();life.abort();map.remove();
  }
  if (signal?.aborted) {destroy();return inactive;}
  signal?.addEventListener("abort",destroy,{once:true,signal:life.signal});
  function select(address){
    const marker=byAddress.get(address.id || address);
    if(marker) {map.setView(marker.getLatLng(),Math.max(16,map.getZoom()));marker.openPopup();}
  }
  function clearCandidates(){candidateGeneration++;candidateExtent=null;candidates.clearLayers();}
  async function showCandidate(candidate,onReview){
    const {street,fromStreet,toStreet}=candidate || {};
    if(!active || !countyId || [street,fromStreet,toStreet].some(n=>typeof n!=="string"||!n.trim()||n.length>100))
      return {drawn:false,note:"A named street and two distinct archival cross streets are required."};
    const generation=candidateGeneration;
    try{
      const abort=AbortSignal.any([life.signal,AbortSignal.timeout(20000)]);
      candidateExtent ||= map.getBounds();
      const networks=await fetchRoadNetwork([street,fromStreet,toStreet],candidateExtent,streetKey,abort);
      if(!active || generation!==candidateGeneration)return {drawn:false,note:"Map selection changed."};
      const route=boundedRoute(networks);
      if(route.drawn){
        const line=L.polyline(route.latLngs,{color:"#702879",weight:5,opacity:0.95,dashArray:"9 7"}).addTo(candidates);
        const title=street+" from "+fromStreet+" to "+toStreet+" · Candidate";
        line.bindTooltip(element("span",title));
        line.on("click",()=>onReview?.(candidate));
        const path=line.getElement();
        if(path){
          path.setAttribute("tabindex","0");path.setAttribute("role","button");path.setAttribute("aria-label",title);
          path.addEventListener("keydown",e=>{if(["Enter"," "].includes(e.key)){e.preventDefault();onReview?.(candidate);}});
        }
        fit(candidates.getBounds(),17);
      }
      return route;
    }catch(error){return {drawn:false,note:error.message.includes("Zoom in")?error.message:"The road network could not be matched in this view. Check the two named corners against the source."};}
  }
  reference(state).then(data=>{
    if (!active) return;
    const match=countyFor(context,data);
    const county=match?.county;
    if (!county) {
      const stateBounds=[];
      for(const item of Object.values(data)) {
        const [w,s,e,n]=item.bounds;stateBounds.push([s,w],[n,e]);
      }
      if(stateBounds.length) fit(stateBounds);
      notice.textContent="State overview. A corresponding 2020 county could not be identified for this historical area.";
      form.hidden=true;
      return;
    }
    countyId=match.id;
    const [w,s,e,n]=county.bounds;
    const locality=localityFromDescription(context.descriptionText || context.description,county,countyId,context.city);
    city.value=locality?.name || "";
    if(locality?.point) {
      map.setView([locality.point[1],locality.point[0]],13);
      notice.textContent=locality.label+" · Locality named in the "+locality.source+". The map opens at its 2020 reference point.";
    } else {
      fit([[s,w],[n,e]]);
      notice.textContent=county.name+" · 2020 county overview. Use the original description to identify the neighborhood.";
    }
    locate.disabled=!addresses.length;
    form.hidden=!addresses.length;
    info.textContent=addresses.length?"Confirm the locality before looking up the transcribed addresses.":"Address locations will appear here after transcription and matching.";
  }).catch(()=>{if(active){notice.textContent="County reference data could not be loaded.";form.hidden=true;}});
  map.fire("moveend");

  form.addEventListener("submit",async event=>{
    event.preventDefault();
    if(busy || !countyId || !addresses.length) return;
    const town=city.value.trim();
    if(!town){info.textContent="Enter the city or town recorded on these schedules first.";city.focus();return;}
    busy=true; locate.disabled=true;city.disabled=true;report.replaceChildren();detail.hidden=true;
    markers.clearLayers();byAddress.clear();
    client ||= censusClient(container,life.signal);
    const results=[], grouped=new Map();
    let failed=false;
    try {
      for (const address of addresses){
        if(!active) return;
        const street=String(address.street || "").trim();
        const number=String(address.house || address.number || address.houseNumber || "").trim();
        const q=number+" "+street;
        const cacheKey=[state,countyId,normalize(town),q.toLowerCase()].join("|");
        let result = lookupCache.get(cacheKey);
        if (!result && (!/^\d{1,6}(?:-\d{1,5})?[A-Za-z]?$/.test(number) || !street || /[?\[\]]/.test(street))) {
          result={point:null,precision:"unlocated",status:"Incomplete or uncertain house number or street."};
        }
        if(!result && !failed) {
          info.textContent="Looking up "+q+" · "+(results.length+1)+" of "+addresses.length;
          const response=await client(q,town,state);
          if(!active) return;
          if (!Array.isArray(response.matches)) failed=true;
          else {result=evaluate(response.matches,street,number,town,state,countyId);lookupCache.set(cacheKey,result);}
        }
        if (!result) result={point:null,precision:"unlocated",status:"Lookup unavailable. Retry when the Census address service responds."};
        results.push({address,...result});
        if (!result.point) continue;
        const key=result.point.join(",");
        if(!grouped.has(key)) grouped.set(key,[]);
        grouped.get(key).push({address,...result});
      }
      for(const group of grouped.values()) {
        const {point,address}=group[0];
        const index=contexts.findIndex(x=>x.ed===address.ed);
        const shared=new Set(group.map(x=>x.address.ed)).size>1;
        const marker=L.circleMarker([point[1],point[0]],{radius:7,weight:2,color:"#fff",fillColor:shared?"#483d48":color[Math.max(0,index)%2],fillOpacity:0.95}).addTo(markers);
        const popup=element("div");
        popup.append(element("p",group[0].matchedAddress),element("p","Approximate position on a 2020 Census address range."));
        for(const {address:a} of group){
          const link=element("button","ED "+a.ed+" · View record");
          link.type="button"; link.addEventListener("click",()=>onSelect?.(a));popup.append(link);
          byAddress.set(a.id||a,marker);
        }
        marker.bindPopup(popup);
        marker.bindTooltip(String(address.number || address.house || "")+" "+address.street);
        if(group.length===1) marker.on("click",()=>onSelect?.(address));
      }
      if(grouped.size) fit([...grouped.values()].map(([r])=>[r.point[1],r.point[0]]));
      for(const r of results){
        const li=element("li");
        const link=element("button",(r.address.house || r.address.number || "?")+" "+(r.address.street || "?")+" · "+r.address.ed);
        link.type="button";link.addEventListener("click",()=>{select(r.address);onSelect?.(r.address);});
        li.append(link,document.createTextNode(" "+r.status));report.append(li);
      }
      detail.hidden=false;
      info.textContent=results.filter(r=>r.point).length+" of "+results.length+" addresses matched a 2020 street range in "+town+". Positions are approximate."+(failed?" Some lookups could not be completed.":"");
      onLocated?.(results);
    } finally {if(active){busy=false;locate.disabled=false;city.disabled=false;}}
  },{signal:life.signal});
  return {destroy,select,showCandidate,clearCandidates};
}
