import {addressExtent,documentedBlock,citedRows,streetCircuit} from "./evidence-areas.js";
import {streetKey} from "./nyc-addresses.js";
import {fetchRoadNetwork} from "./road-network.js";
import {verifiedSharedReference,exportGeometry} from "./partition-view.js";

const el=(tag,text)=>{const n=document.createElement(tag);if(text)n.textContent=text;return n;};
const titles={address_extent:"Address evidence footprint",documented_block:"Documented whole block",street_circuit:"Candidate street circuit",shared_partition:"Proposed ED polygon"};
export const precisionLabel={point:"Modern address point",building:"Modern building match",parcel:"Modern parcel match",range:"Interpolated street range",candidate:"Location to verify"};
const pages=r=>[r.page && "image "+r.page,r.sheet && "sheet "+r.sheet,r.line && "line "+r.line].filter(Boolean).join(" · ");

export function recordLink(r,onRecord) {
  const record=el("span",[r.ed,pages(r)].filter(Boolean).join(" · "));
  const inApp=onRecord && Number(r.page)>0 && r.type!=="documented_block";
  if(inApp){
    const b=el("button",record.textContent);b.type="button";b.className="geo-record-open";
    b.addEventListener("click",()=>onRecord(r));record.replaceChildren(b);
  }
  try{
    const u=new URL(r.url);
    if(u.protocol!=="https:")return record;
    const a=el("a",inApp?"Original scan":record.textContent || "Original record");
    a.href=u.href;a.target="_blank";a.rel="noopener noreferrer";
    if(inApp){record.append(" · ",a);return record;}
    return a;
  }catch{return record;}
}

function evidenceList(rows,onRecord) {
  const list=el("ul");list.className="geo-evidence-list";
  for(const r of rows){
    const item=el("li");
    if(r.street)item.append(el("span",[r.houseNumber,r.street].filter(Boolean).join(" ")+" · "));
    item.append(recordLink(r,onRecord));
    list.append(item);
  }
  return list;
}

export function createAreaView({L,map,panel,contexts,colorFor,fit,getSearchBounds,life,onRecord,onGeometryChange}) {
  const fills=L.featureGroup().addTo(map),pins=L.featureGroup().addTo(map);
  const shared=verifiedSharedReference(contexts);
  map.createPane("evidenceAreas").style.zIndex=390;
  map.createPane("sharedDivider").style.zIndex=398;
  map.createPane("evidencePins").style.zIndex=450;
  let epoch=0,request=null,extent=null;
  function clear(){
    epoch++;request?.abort();request=null;extent=null;
    panel.replaceChildren();panel.hidden=true;fills.clearLayers();pins.clearLayers();
    onGeometryChange?.([]);
  }
  function showExtent(){if(extent?.isValid())fit(extent,18);}
  function drawPins(reports) {
    const groups=new Map();
    for(const result of reports)for(const row of result.records || []){
      if(!row.point || !row.houseNumber || !row.street)continue;
      const k=row.point.join(",");
      if(!groups.has(k))groups.set(k,new Map());
      groups.get(k).set(row.id,row);
    }
    for(const byId of groups.values()){
      const rows=[...byId.values()],first=rows[0],p=first.point;
      const shared=new Set(rows.map(r=>r.ed)).size>1;
      const marker=L.circleMarker([p[1],p[0]],{pane:"evidencePins",color:shared?"#232129":colorFor(first.ed),weight:2.5,radius:5,
        fillColor:rows.some(r=>r.precision==="range")?"#fff":shared?"#655669":colorFor(first.ed),fillOpacity:1}).addTo(pins);
      const title=first.houseNumber+" "+first.street+(shared?" · multiple EDs":" · "+first.ed);
      const popup=el("div");popup.className="geo-area-popup";popup.append(el("strong",title));
      const unique=new Set(rows.map(r=>precisionLabel[r.precision]||"Modern reference location"));
      popup.append(el("p",[...unique].join(" · ")),evidenceList(rows,onRecord));
      marker.bindTooltip(el("span",title)).bindPopup(popup);
    }
  }
  async function showAreas(areas,rows){
    clear();const generation=epoch;
    request=new AbortController();
    const signal=AbortSignal.any([request.signal,life.signal]);
    panel.hidden=false;
    panel.setAttribute("aria-live","polite");
    panel.append(el("p","Checking cited locations and map geometry…"));
    const plans=Array.isArray(areas)?areas:[];
    const records=Array.isArray(rows)?rows:[];
    let partition=null;
    if(shared){
      try {
        const {partitionSharedBlock}=await import("./shared-partition.js");
        if(signal.aborted || generation!==epoch)return [];
        partition=partitionSharedBlock({reference:shared,contexts,rows:records});
      }
      catch {partition={drawn:false,note:"The shared block could not be partitioned with the available parcel and building geometry."};}
    }
    const pairDrawn=partition?.drawn && partition.areas?.length===2 &&
      contexts.every(c=>partition.areas.some(a=>a.ed===c.ed && ["Polygon","MultiPolygon"].includes(a.geometry?.type)));
    const scheduleRows=shared?records.filter(r=>["schedule","schedule_check"].includes(r.type) && r.street && r.houseNumber):[];
    const reports=shared ? (pairDrawn ? partition.areas.map(a=>({...a,kind:"shared_partition",drawn:true,exportable:true})) :
      contexts.map(c=>({ed:c.ed,kind:"shared_partition",drawn:false,exportable:false,records:scheduleRows.filter(r=>r.ed===c.ed),
        note:"This district's internal boundary still needs review."}))) : await Promise.all(plans.map(async area=>{
      const ctx=contexts.find(c=>c.ed===area?.ed);
      const base={ed:area?.ed,kind:area?.kind,drawn:false,records:[],evidenceIds:[]};
      if(!ctx)return {...base,note:"This area does not belong to a selected ED."};
      if(area.kind==="address_extent"){
        const result=addressExtent(area,records,ctx.blockEvidence?.block);
        if(contexts.length>1)return {...result,drawn:false,geometry:null,
          note:"The pins locate the cited schedules. A common perimeter and evidence for the interior division are still needed to draw the districts."};
        return result;
      }
      if(area.kind==="documented_block")return documentedBlock(area,records,contexts);
      if(area.kind!=="street_circuit")return {...base,note:"This area has no supported geometry."};
      const sources=citedRows(area,records).filter(r=>r.type==="description" && r.role!=="parent" && (!r.evidenceEd||r.evidenceEd===area.ed));
      const names=area.streets;
      const withSources={...base,records:sources,evidenceIds:sources.map(r=>r.id),streets:names,circuitQuote:area.circuitQuote};
      if(!sources.length || !area.circuitQuote || !Array.isArray(names) || names.length<3 || names.length>10 ||
        names.some(s=>typeof s!=="string"||!s.trim()||s.length>100) || new Set(names.map(streetKey)).size!==names.length)
        return {...withSources,note:"A cited ED description naming the streets around the complete circuit is required."};
      try{
        const bounds=await getSearchBounds();
        if(signal.aborted || !bounds)return {...withSources,note:"The locality for the road lookup could not be established."};
        const timer=AbortSignal.any([signal,AbortSignal.timeout(18000)]);
        const networks=await fetchRoadNetwork(names,bounds,streetKey,timer);
        return {...withSources,...streetCircuit(networks)};
      }catch(error){
        return {...withSources,note:error.message.includes("Zoom in")?error.message:"The 2020 street geometry could not be loaded. The cited description remains available."};
      }
    }));
    if(signal.aborted || generation!==epoch)return [];
    panel.replaceChildren();
    if(partition){
      const section=el("section");section.className="geo-partition-summary";
      section.append(el("strong",pairDrawn?"Shared boundary proposal":"Shared block under review"));
      section.append(el("p",partition.note || (pairDrawn?"Both districts use the same interior edge.":"There is insufficient evidence to divide this block.")));
      if(pairDrawn){
        const q=partition.checks || {};
        if(Number.isFinite(q.gapM2) && Number.isFinite(q.overlapM2)){
          const meters=value=>value>0 && value<.01?"<0.01":Number(value).toLocaleString("en-US",{maximumFractionDigits:2});
          section.append(el("p","Gap "+meters(q.gapM2)+" m² · overlap "+meters(q.overlapM2)+" m²"+
            (Number.isFinite(q.splitBuildings)?" · buildings split "+q.splitBuildings:"")+"."));
        }
        for(const line of partition.boundaries || []){
          L.geoJSON(line,{pane:"sharedDivider",style:{color:"#311e40",weight:3,dashArray:"7 4",pane:"sharedDivider"}}).addTo(fills)
            .bindTooltip(el("span","Proposed shared ED boundary"));
        }
      }
      const reviews=partition.reviews || [];
      const disagreement=reviews.filter(s=>s.includes("differs from the written frontage"));
      for(const note of disagreement)section.append(el("p",note));
      const additional=reviews.filter(s=>!disagreement.includes(s));
      if(additional.length){
        const details=el("details"),list=el("ul");
        details.append(el("summary","Locations and assumptions to review"));
        for(const note of additional)list.append(el("li",note));
        details.append(list);section.append(details);
      }
      panel.append(section);
    }
    if(!reports.length){
      panel.append(el("p","No area could be drawn from the cited evidence. Inspect the matched address pins and original pages."));
      return [];
    }
    extent=L.latLngBounds([]);
    for(const r of reports){
      r.exportable=!!r.drawn && ["shared_partition","documented_block","street_circuit"].includes(r.kind);
      const group=el("section");group.className="geo-area-summary";group.dataset.kind=r.kind;group.style.setProperty("--ed-color",colorFor(r.ed));
      const title=(r.ed?"ED "+r.ed+" · ":"")+(titles[r.kind]||"Area");
      group.append(el("strong",title),el("p",r.note));
      if(r.kind==="address_extent"&&r.drawn)group.append(el("p","This footprint shows how far the cited addresses extend. It is excluded from the ED polygon download."));
      const references=r.records || [];
      if(r.drawn){
        const layer=L.geoJSON(r.geometry,{pane:"evidenceAreas",style:{pane:"evidenceAreas",color:colorFor(r.ed),
          weight:r.kind==="shared_partition"?1.3:2.5,dashArray:r.kind==="address_extent"?"2 6":r.kind==="street_circuit"?"7 5":null,
          fillColor:colorFor(r.ed),fillOpacity:r.kind==="address_extent"?.05:.24}}).addTo(fills);
        const popup=el("div");popup.className="geo-area-popup";popup.append(el("strong",title),el("p",r.note),evidenceList(references,onRecord));
        layer.bindTooltip(el("span",title)).bindPopup(popup);
        const bounds=layer.getBounds();extent.extend(bounds);
        const zoom=el("button","Zoom to this area");zoom.type="button";zoom.addEventListener("click",()=>fit(bounds,18));
        group.append(zoom);
      }
      if(references.length){
        const details=el("details");details.append(el("summary",references.length+" cited record"+(references.length===1?"":"s")),evidenceList(references,onRecord));group.append(details);
      }
      panel.append(group);
    }
    if(!shared)drawPins(reports);
    onGeometryChange?.(exportGeometry(reports,contexts,shared,partition?.checks,[...(partition?.reviews||[]),shared?.note].filter(Boolean)));
    if(extent.isValid())showExtent();
    else{
      const sparse=reports.flatMap(r=>r.records || []).filter(r=>r.point?.length===2);
      if(sparse.length && !contexts.some(c=>c.blockEvidence?.block)){
        const b=L.latLngBounds(sparse.map(r=>[r.point[1],r.point[0]]));
        if(b.isValid())fit(b,17);
      }
    }
    return reports.map(({records,...r})=>r);
  }
  return {showAreas,clear,showExtent,hasAreas:()=>!!extent?.isValid()};
}
