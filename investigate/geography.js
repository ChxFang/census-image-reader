import "./geography/leaflet.js";
import {fetchRoadNetwork,commonNodes,boundedRoute} from "./geography/road-network.js";
import {boroughs,matchNYC,nycSource,addressKey,completeAddress,streetKey} from "./geography/nyc-addresses.js";
import {districtColor,nearBlock} from "./geography/evidence-areas.js";
import {createAreaView,precisionLabel,recordLink} from "./geography/area-view.js";
import {preparedAddressIndex,verifiedSharedReference} from "./geography/partition-view.js";
import {buildSuggestionEvidence} from "./suggestion-evidence.js";
import {addAddressLots} from "./geography/address-lots.js";
import {addMapSplitter} from "./panel-resize.js";

const L = window.L;
const asset = name => new URL("./geography/" + name, import.meta.url).href;
const style = document.createElement("link");
style.rel = "stylesheet";
style.href = asset("leaflet.css");
document.head.append(style);
const localStyle = document.createElement("link");
localStyle.rel = "stylesheet";
localStyle.href = asset("locator.css?v=20261227-1");
document.head.append(localStyle);

const states = new Map();
const lookupCache = new Map();
const censusSource="https://geocoding.geo.census.gov/geocoder/Geocoding_Services_API.html";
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
  if (boroughs[id]) return {name:boroughs[id][1],source:"county index"};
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
    const numeric=/^\d+$/.test(number)&&/^\d+$/.test(p.fromAddress)&&/^\d+$/.test(p.toAddress);
    if(numeric){
      const n=Number(number),a=Number(p.fromAddress),b=Number(p.toAddress);
      if(n<Math.min(a,b)||n>Math.max(a,b)||(a%2===b%2&&n%2!==a%2))return false;
    }
    return m.county === countyId && normalize(p.state) === normalize(state)
      && normalize(p.city) === normalize(city) && streetKey(road) === streetKey(street)
      && String(m.name || "").split(/\s/)[0].toLowerCase() === number.toLowerCase()
      && Array.isArray(m.point) && m.point.every(Number.isFinite);
  });
  if (qualified.length !== 1) return {point:null,precision:"unlocated",status:qualified.length>1?
    "Multiple matching street ranges in this locality.": matches.length?
    "Returned addresses did not uniquely match the named street, locality and county.":"No matching 2020 street range."};
  return {point:qualified[0].point, precision:"range",status:"Interpolated on a 2020 Census street range.",source:censusSource,matchedAddress:String(qualified[0].name)};
}

function cachedMatch(key){
  if(lookupCache.has(key))return lookupCache.get(key);
  try{
    const saved=JSON.parse(localStorage.getItem("ed-map-address-v1:"+key));
    if(saved?.expires>Date.now() && saved.result && (!saved.result.point ||
      (saved.result.point.length===2&&saved.result.point.every(Number.isFinite)))){
      lookupCache.set(key,saved.result);return saved.result;
    }
  }catch{/* Local storage is optional. */}
  return null;
}
function saveMatch(key,result){
  lookupCache.set(key,result);
  try{localStorage.setItem("ed-map-address-v1:"+key,JSON.stringify({
    expires:Date.now()+(result.precision==="point"||result.precision==="building"?90:7)*86400000,result
  }));}catch{/* Keep session results when storage is full or disabled. */}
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

export function renderGenericMap(container,{contexts,addresses=[],onSelect,onLocated,onRecord,getEvidenceRows,onGeometryChange,signal}={}) {
  const life = new AbortController();
  const context = contexts?.[0];
  onGeometryChange?.([]);
  container.replaceChildren();
  container.classList.add("geo-locator");
  const inactive={destroy(){},select(){},clearCandidates(){},async whenLocated(){return [];},async showAreas(){return [];},async showCandidate(){return {drawn:false,note:"Select an ED first."};}};
  if (!context) return inactive;
  const notice = element("p","Finding the reference area…");
  const canvas = element("div");
  canvas.className = "geo-canvas";
  canvas.id = "address-map";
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
  const views=element("div");views.className="geo-views";
  const allButton=element("button","Show all matched addresses"),blockButton=element("button","Show historical block");
  for(const b of [allButton,blockButton]){b.type="button";b.hidden=true;views.append(b);}
  const areasPanel=element("div");areasPanel.className="geo-area-legend";areasPanel.hidden=true;
  const tileStatus=element("p");tileStatus.hidden=true;
  container.append(notice,canvas,tileStatus,areasPanel,views,form,info,detail,attribution);
  addMapSplitter(canvas,life.signal);
  const map = L.map(canvas,{scrollWheelZoom:true,zoomControl:true,keyboard:true}).setView([38,-80],5);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png",{
    maxZoom:19,attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
  }).on("tileerror",()=>{tileStatus.hidden=false;tileStatus.textContent="Some background street-map tiles could not load. The evidence layers and original record links remain available.";}).addTo(map);
  const markers = L.layerGroup().addTo(map);
  const outsideMarkers=L.layerGroup();
  const referenceLayers=L.featureGroup().addTo(map);
  const candidates = L.featureGroup().addTo(map);
  let candidateGeneration=0, candidateExtent=null;
  addStreetFinder(container,map,life);
  const byAddress = new Map();
  map.on("moveend",()=>{
    const p=map.getCenter();
    maps.href="https://www.google.com/maps/@?"+new URLSearchParams({api:"1",map_action:"map",center:p.lat+","+p.lng,zoom:String(map.getZoom())});
  });
  let pendingFit=null;
  function fit(bounds,maxZoom=17) {
    if(!canvas.clientWidth || !canvas.clientHeight){pendingFit={bounds,maxZoom};return;}
    pendingFit=null;map.fitBounds(bounds,{padding:[24,24],maxZoom,animate:false});
  }
  const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(()=>{
    if(!canvas.clientWidth || !canvas.clientHeight)return;
    map.invalidateSize({animate:false,debounceMoveend:true});
    if(pendingFit)fit(pendingFit.bounds,pendingFit.maxZoom);
  });
  observer?.observe(canvas);
  let active = true, busy=false, countyId=null, state=context.state.toUpperCase(), client=null;
  let allPoints=[],latestResults=[],currentRun=null;
  const blockEvidence=context.blockEvidence;
  const verifiedParent=verifiedSharedReference(contexts);
  const preparedMatches=preparedAddressIndex(blockEvidence);
  const knownMatches=new Map();
  for(const a of addresses){
    if(!a.verifiedLocation || !a.locationSource)continue;
    const matchedAddress=a.matchedAddress||[a.number??a.houseNumber??a.house,a.street].filter(Boolean).join(" ");
    const precedent={point:a.point||null,precision:a.precision,status:a.locationNote||"Checked against the modern address source.",
      source:a.locationSource,matchedAddress,bin:a.bin||"",bbl:a.bbl||""};
    if(a.precision==="unlocated" && !a.point || ["point","building","parcel","range"].includes(a.precision) &&
        Array.isArray(a.point) && a.point.length===2 && a.point.every(Number.isFinite))knownMatches.set(a,precedent);
  }
  if(verifiedParent)outsideMarkers.addTo(map);
  let manualAreas=false,autoState="";
  const colorFor=ed=>districtColor(ed,contexts);
  const areaView=createAreaView({L,map,panel:areasPanel,contexts,fit,life,
    colorFor,onRecord,onGeometryChange,
    getSearchBounds:async()=>{await ready;return active&&countyId?map.getBounds().pad(.15):null;}});
  addAddressLots({L,map,container:views,reference:blockEvidence,contexts,colorFor,signal:life.signal,onRecord});
  function showBlock(){
    if(!referenceLayers.getLayers().length)return;
    if(!verifiedParent)outsideMarkers.remove();
    fit(referenceLayers.getBounds(),18);
  }
  if(blockEvidence?.block){
    map.createPane("historicalBlock").style.zIndex=375;
    const outline=L.geoJSON(blockEvidence.block,{pane:"historicalBlock",style:{pane:"historicalBlock",color:"#655b52",weight:3,fillColor:"#fff9ea",fillOpacity:.11}}).addTo(referenceLayers);
    outline.bindTooltip(element("span","Block identified in the historical records · modern outline"));
    for(const f of blockEvidence.frontages||[]){
      if(!f.geometry||!contexts.some(c=>c.ed===f.ed))continue;
      L.geoJSON(f.geometry,{style:{color:colorFor(f.ed),weight:6,opacity:.85}})
        .bindTooltip(element("span","ED "+f.ed+" · "+f.street+" · frontage named in the record")).addTo(referenceLayers);
    }
    const apartment=blockEvidence.namedApartment;
    if(apartment?.coordinates?.length===2&&contexts.some(c=>c.ed===apartment.ed)){
      L.circleMarker([apartment.coordinates[1],apartment.coordinates[0]],{color:"#fff",weight:2,radius:8,fillColor:colorFor(apartment.ed),fillOpacity:1})
        .bindTooltip(element("span",apartment.address+" · ED "+apartment.ed))
        .bindPopup(element("p",apartment.address+" · ED "+apartment.ed+". "+(apartment.note||"Named in the ED description; marker is the modern address point.")))
        .addTo(referenceLayers);
    }
    blockButton.hidden=false;showBlock();
    blockButton.addEventListener("click",showBlock,{signal:life.signal});
    const archival=element("p",blockEvidence.note||"The outline locates the historical block on modern streets. Its internal ED boundary remains uncertain.");
    container.insertBefore(archival,views);
    const key=element("div");key.className="geo-frontages";
    for(const c of contexts){
      const names=(blockEvidence.frontages||[]).filter(f=>f.ed===c.ed).map(f=>f.street);
      if(names.length){const span=element("span","ED "+c.ed+" · "+names.join(", "));span.style.setProperty("--ed-color",colorFor(c.ed));key.append(span);}
    }
    container.insertBefore(key,views);
    for(const src of blockEvidence.sources||[]){
      if(!/^https:\/\//i.test(src.url))continue;
      const a=element("a",src.name);a.href=src.url;a.target="_blank";a.rel="noopener noreferrer";
      attribution.append(document.createTextNode(" · "),a);
    }
  }
  allButton.addEventListener("click",()=>{if(allPoints.length){outsideMarkers.addTo(map);fit(allPoints);}}, {signal:life.signal});
  function destroy(){
    if (!active) return;
    active=false;observer?.disconnect();life.abort();areaView.clear();map.remove();
  }
  if (signal?.aborted) {destroy();return inactive;}
  signal?.addEventListener("abort",destroy,{once:true,signal:life.signal});
  function select(address){
    const marker=byAddress.get(address.id || address);
    if(marker) {if(outsideMarkers.hasLayer(marker))outsideMarkers.addTo(map);map.setView(marker.getLatLng(),Math.max(16,map.getZoom()));marker.openPopup();}
  }
  function clearCandidates(restorePrepared=false){
    manualAreas=!restorePrepared;candidateGeneration++;candidateExtent=null;candidates.clearLayers();areaView.clear();
    if(restorePrepared){autoState="";showPrepared();}
  }
  function evidenceRows(fallback){
    return getEvidenceRows?.() || fallback || buildSuggestionEvidence(contexts,addresses);
  }
  function showAreas(plans,rows){
    manualAreas=true;
    return areaView.showAreas(plans,verifiedParent?evidenceRows(rows):rows);
  }
  function showPrepared(){
    if(!verifiedParent || manualAreas || !active)return;
    const rows=evidenceRows();
    const key=JSON.stringify(rows.filter(r=>r.street && r.houseNumber).map(r=>[r.id,r.ed,r.street,r.houseNumber,r.point,r.bin,r.bbl,r.outsideBlock,r.confidence,r.observedEd,r.precision]));
    if(key===autoState)return;
    autoState=key;
    areaView.showAreas([],rows);
  }
  function notifyLocations(results){
    for(const r of results){
      const a=r.address;
      Object.assign(a,{point:r.point||null,precision:r.point?r.precision:'unlocated',locationSource:r.source||'',
        locationNote:r.status||'',outsideBlock:!!r.outsideBlock,bbl:r.bbl||'',bin:r.bin||''});
    }
    onLocated?.(results);
    showPrepared();
  }
  function preparedMatch(a){
    const key=addressKey(a.street,a.house??a.number??a.houseNumber??"");
    const known=knownMatches.get(a), match=preparedMatches.get(key);
    if(match?.reviewed)return match;
    if(!known)return match;
    if(!known.point || !match?.point || known.point[0]!==match.point[0] || known.point[1]!==match.point[1])return known;
    return {...known,bin:known.bin||match.bin,bbl:known.bbl||match.bbl};
  }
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
  const ready=reference(state).then(data=>{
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
    if(blockEvidence?.block) {
      notice.textContent="Historical block · current street geography. The original records identify the block shown here.";
    } else if(areaView.hasAreas()){
      notice.textContent="Map centered on the cited evidence.";
    } else if(locality?.point) {
      map.setView([locality.point[1],locality.point[0]],13);
      notice.textContent=locality.label+" · Locality named in the "+locality.source+". The map opens at its 2020 reference point.";
    } else {
      fit([[s,w],[n,e]]);
      notice.textContent=county.name+" · 2020 county overview. Use the original description to identify the neighborhood.";
    }
    locate.disabled=!addresses.length;
    form.hidden=!addresses.length;
    if(boroughs[countyId]){
      const a=element("a","NYC AddressPoint");a.href=nycSource;a.target="_blank";a.rel="noopener noreferrer";
      attribution.append(document.createTextNode(" · "),a);
    }
    info.textContent=addresses.length?"Enter the locality from the census schedule to locate its addresses.":"Address locations will appear here after transcription and matching.";
    if(addresses.length && city.value)startLookup();
    else showPrepared();
  }).catch(()=>{if(active){notice.textContent="County reference data could not be loaded.";form.hidden=true;}});
  map.fire("moveend");

  // A prepared pair already carries its source records and local geographic
  // reference. Display these even if the remote map tiles or geocoder are offline.
  if(verifiedParent){
    latestResults=addresses.flatMap(address=>{
      const match=preparedMatch(address);
      return match?[{...match,address,outsideBlock:!!(match.point&&!nearBlock(match.point,blockEvidence.block))}]:[];
    });
    plot(latestResults);notifyLocations(latestResults);
  }

  const unavailable={point:null,precision:"unlocated",status:"Address lookup unavailable. Retry when the service responds."};
  function plot(results){
    markers.clearLayers();outsideMarkers.clearLayers();byAddress.clear();
    const grouped=new Map();
    for(const r of results.filter(x=>x.point)){
      const k=r.point.join(",");
      if(!grouped.has(k))grouped.set(k,[]);
      grouped.get(k).push(r);
    }
    for(const group of grouped.values()){
      const {point,address,status,matchedAddress,outsideBlock}=group[0];
      const different=new Set(group.map(r=>r.address.ed)).size>1;
      const marker=L.circleMarker([point[1],point[0]],{radius:7,weight:2,color:"#fff",
        fillColor:different?"#483d48":colorFor(address.ed),fillOpacity:.92}).addTo(outsideBlock?outsideMarkers:markers);
      const popup=element("div");popup.className="geo-area-popup";
      popup.append(element("strong",matchedAddress || [address.house || address.number,address.street].filter(Boolean).join(" ")),element("p",status));
      if(outsideBlock)popup.append(element("p","Outside the documented block. Check the historical address."));
      for(const item of group){
        const a=item.address,link=element("button",[a.house || a.number,a.street].filter(Boolean).join(" ")+" · ED "+a.ed);
        link.type="button";link.addEventListener("click",()=>onSelect?.(a));popup.append(link);
        popup.append(element("p",precisionLabel[item.precision] || "Modern reference location"));
        const refs=element("ul");refs.className="geo-evidence-list";
        for(const ref of a.refs?.length?a.refs:[a]){
          const li=element("li");li.append(recordLink({...ref,ed:a.ed},onRecord));refs.append(li);
        }
        popup.append(refs);
        byAddress.set(a.id||a,marker);
      }
      marker.bindPopup(popup).bindTooltip(element("span",String(address.house||address.number||"")+" "+address.street));
    }
    allPoints=[...grouped.values()].map(([r])=>[r.point[1],r.point[0]]);
    allButton.hidden=allPoints.length===0;
  }
  function fitMatches(points){
    if(blockEvidence?.block||areaView.hasAreas()||!points.length)return;
    let focus=points;
    if(boroughs[countyId]&&points.length>=5){
      const median=numbers=>numbers.sort((a,b)=>a-b)[Math.floor(numbers.length/2)];
      const center=L.latLng(median(points.map(p=>p[0])),median(points.map(p=>p[1])));
      const distances=points.map(p=>center.distanceTo(p));
      const radius=Math.max(650,3*median([...distances]));
      const core=points.filter((_,i)=>distances[i]<=radius);
      if(core.length>=points.length*.7 && core.length<points.length)focus=core;
    }
    fit(focus);
    notice.textContent=focus.length<points.length?"Map centered on the main group of matched addresses. Choose Show all matched addresses to inspect distant matches.":"Map centered on the matched schedule addresses.";
  }
  function startLookup(){
    if(busy||!active||!countyId||!addresses.length)return;
    const town=city.value.trim();
    if(!town){info.textContent="Enter the city or town recorded on these schedules first.";city.focus();return;}
    currentRun=lookup(town).catch(()=>{if(active)info.textContent="Address lookup could not finish. Retry to use any saved matches.";return latestResults;});
  }
  async function lookup(town){
    busy=true;locate.disabled=true;city.disabled=true;detail.hidden=true;
    const boro=boroughs[countyId],knownBoro=boro&&boro.slice(1).some(n=>normalize(n)===normalize(town));
    const mailing=knownBoro?boro[2]:town;
    const items=addresses.map(address=>({address,street:String(address.street||"").trim(),number:String(address.house||address.number||address.houseNumber||"").trim()}));
    const distinct=new Map(),results=new Map();
    const cacheKey=k=>[state,countyId,normalize(mailing),k].join("|");
    for(const item of items){
      item.key=addressKey(item.street,item.number);
      const a=item.address;
      if(knownBoro){
        const match=preparedMatch(a);
        if(match){results.set(item.key,match);continue;}
      }
      if(!completeAddress(item.street,item.number)){
        item.key="incomplete:"+String(item.address.id??items.indexOf(item));
        results.set(item.key,{point:null,precision:"unlocated",status:"Incomplete or uncertain house number or street."});continue;
      }
      if(!distinct.has(item.key))distinct.set(item.key,item);
      const saved=cachedMatch(cacheKey(item.key));if(saved)results.set(item.key,saved);
    }
    const current=()=>items.filter(item=>results.has(item.key)).map(({address,key})=>{
      const r=results.get(key);
      return {...r,address,outsideBlock:!!(r.point&&blockEvidence?.block&&!nearBlock(r.point,blockEvidence.block))};
    });
    let cityUnavailable=false,censusUnavailable=false;
    try{
      let pending=[...distinct.values()].filter(i=>!results.has(i.key));
      if(knownBoro&&pending.length){
        info.textContent="Matching "+pending.length+" distinct schedule addresses against NYC AddressPoint.";
        try{
          const exact=await matchNYC(pending,countyId,life.signal);
          if(!active)return [];
          for(const [k,r] of exact){results.set(k,r);saveMatch(cacheKey(k),r);}
        }catch{if(!active)return [];cityUnavailable=true;}
      }
      latestResults=current();plot(latestResults);fitMatches(allPoints);notifyLocations(latestResults);
      pending=[...distinct.values()].filter(i=>!results.has(i.key));
      if(pending.length){
        client ||= censusClient(container,life.signal);
        let index=0,done=0;
        const work=async()=>{
          while(active&&!censusUnavailable&&index<pending.length){
            const item=pending[index++];
            info.textContent="Checking remaining addresses against 2020 Census ranges · "+done+" of "+pending.length+".";
            const response=await client(item.number+" "+item.street,mailing,state);
            if(!active)return;
            if(!Array.isArray(response.matches)){censusUnavailable=true;return;}
            const r=evaluate(response.matches,item.street,item.number,mailing,state,countyId);
            results.set(item.key,r);if(!cityUnavailable)saveMatch(cacheKey(item.key),r);done++;
          }
        };
        await Promise.all(Array.from({length:Math.min(3,pending.length)},work));
      }
      if(!active)return [];
      for(const i of pending)if(!results.has(i.key))results.set(i.key,unavailable);
      latestResults=current();plot(latestResults);fitMatches(allPoints);
      report.replaceChildren();
      for(const r of latestResults){
        const li=element("li"),a=r.address,link=element("button",(a.house||a.number||"?")+" "+(a.street||"?")+" · "+a.ed);
        link.type="button";link.addEventListener("click",()=>{select(a);onSelect?.(a);});
        li.append(link,document.createTextNode(" "+r.status+(r.outsideBlock?" Outside the documented block.":"")));report.append(li);
      }
      detail.hidden=false;
      const located=latestResults.filter(r=>r.point).length,outside=latestResults.filter(r=>r.outsideBlock).length;
      info.textContent=located+" of "+items.length+" schedule addresses matched in "+town+". "+
        (outside?outside+" matched outside the documented block; use Show all matched addresses to check them. ":"")+
        (cityUnavailable||censusUnavailable?"Some reference lookups were unavailable. Retry to check them.":"");
      notifyLocations(latestResults);
      return latestResults;
    }finally{if(active){busy=false;locate.disabled=false;city.disabled=false;locate.textContent="Locate addresses again";}}
  }
  form.addEventListener("submit",event=>{
    event.preventDefault();
    if(busy || !active || !city.value.trim())return;
    clearCandidates();manualAreas=false;autoState="";
    startLookup();
  },{signal:life.signal});
  return {destroy,select,showCandidate,clearCandidates,showAreas,async whenLocated(){await ready;return currentRun||latestResults;}};
}
