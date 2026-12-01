import {recordLink} from "./area-view.js";

export function addAddressLots({L,map,container,reference,contexts,colorFor,signal,onRecord}) {
  const file=reference?.addressLotsFile;
  if(!file || !/^[a-z0-9-]+\.json$/.test(file))return;
  const checkbox=document.createElement("input");
  checkbox.type="checkbox";
  const label=document.createElement("label");label.className="geo-lot-control";
  label.append(checkbox," Show present-day tax lots with matched census addresses");
  const status=document.createElement("span");status.className="geo-lot-status";status.setAttribute("aria-live","polite");
  container.append(label,status);
  map.createPane("matchedLots").style.zIndex=395;
  const layer=L.featureGroup();
  let loaded=false;
  checkbox.addEventListener("change",async()=>{
    if(!checkbox.checked){layer.remove();status.textContent="";return;}
    if(!loaded){
      checkbox.disabled=true;status.textContent="Loading matched lots…";
      try{
        const resource=new URL("../cases/maps/"+file,import.meta.url);
        const response=await fetch(resource,{signal});
        if(!response.ok)throw Error();
        const data=await response.json();
        const chosen=new Set(contexts.map(c=>c.ed));
        for(const f of data.features){
          const p=f.properties;
          if(!chosen.has(p.ed)||!Array.isArray(p.addresses)||!p.addresses.length)continue;
          const group=L.geoJSON(f,{pane:"matchedLots",style:{pane:"matchedLots",color:colorFor(p.ed),weight:1,opacity:.58,fillOpacity:.13}});
          const popup=document.createElement("div");popup.className="geo-area-popup";
          const heading=document.createElement("strong");heading.textContent="Tax lot "+p.lot+" · ED "+p.ed;
          const list=document.createElement("ul");list.className="geo-evidence-list";
          for(const a of p.addresses){
            const li=document.createElement("li");li.append(a.number+" "+a.street+" · ",recordLink({...a,ed:p.ed,url:a.recordUrl},onRecord));list.append(li);
          }
          popup.append(heading,list);
          const sourceUrl=p.sourceUrl||data.sourceUrl;
          if(typeof sourceUrl==="string" && sourceUrl.startsWith("https://")){
            const a=document.createElement("a");a.href=sourceUrl;a.rel="noopener noreferrer";a.target="_blank";a.textContent=data.sourceLabel||"NYC MapPLUTO source";popup.append(a);
          }
          const tip=document.createElement("span");tip.textContent=heading.textContent;
          group.bindTooltip(tip).bindPopup(popup);group.addTo(layer);
        }
        loaded=true;
      }catch{
        if(!signal.aborted){checkbox.checked=false;status.textContent="The matched lots could not be loaded. Select the layer to retry.";}
        return;
      }finally{if(!signal.aborted)checkbox.disabled=false;}
    }
    if(!signal.aborted&&checkbox.checked){
      layer.addTo(map);
      status.textContent=layer.getLayers().length+" modern lots matched to original census addresses. Unmatched lots remain open for review. Historical parcel lines may differ.";
    }
  },{signal});
  checkbox.checked=true;checkbox.dispatchEvent(new Event("change"));
}
