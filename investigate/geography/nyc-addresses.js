// NYC OTI AddressPoint (CSCL). These are modern reference positions.
export const nycSource = "https://data.cityofnewyork.us/City-Government/AddressPoint/uf93-f8nk/about_data";
export const boroughs = {
  "36061":["1","Manhattan","New York"], "36005":["2","Bronx","Bronx"],
  "36047":["3","Brooklyn","Brooklyn"], "36081":["4","Queens","Queens"],
  "36085":["5","Staten Island","Staten Island"]
};

const ordinals = {first:"1",second:"2",third:"3",fourth:"4",fifth:"5",sixth:"6",seventh:"7",eighth:"8",ninth:"9",tenth:"10",eleventh:"11",twelfth:"12"};
const abbrev = {street:"st",avenue:"ave",av:"ave",road:"rd",drive:"dr",place:"pl",boulevard:"blvd",court:"ct",terrace:"ter",parkway:"pkwy",east:"e",west:"w",north:"n",south:"s",circle:"cir",lane:"ln",square:"sq",northeast:"ne",northwest:"nw",southeast:"se",southwest:"sw"};
export function streetKey(value){
  const words=String(value||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase()
    .replace(/[’']/g,"").replace(/[^a-z0-9]+/g," ").trim().split(/\s+/);
  return words.map(w=>abbrev[w]||ordinals[w]||w.replace(/^(\d+)(?:st|nd|rd|th)$/,"$1")).join(" ");
}

function spellings(street){
  const upper=street.toUpperCase();
  const match=/^([EWNS]) (\d{1,3})( .*)$/.exec(upper);
  if(!match)return [upper];
  // The city pads some numbered streets ("W  89 ST", "E   9 ST").
  return [...new Set([1,2,3].map(n=>match[1]+" ".repeat(n)+match[2]+match[3]))];
}

export const addressKey=(street,number)=>streetKey(street)+"|"+String(number).trim().toUpperCase();
export const completeAddress=(street,number)=>/^[0-9]{1,6}(?:-[0-9]{1,5})?[A-Za-z]?$/.test(number)
  && !!streetKey(street) && street.length<=140 && !/[?\[\]]/.test(street);
const quote=value=>"'"+value.replaceAll("'","''")+"'";
const rowsURL="https://data.cityofnewyork.us/resource/uf93-f8nk.json";

function resultFor(rows,street,number){
  const points=new Map(), bins=new Set();
  for(const row of rows){
    const xy=row.the_geom?.coordinates;
    if(!Array.isArray(xy)||xy.length!==2||!xy.every(Number.isFinite))continue;
    points.set(xy.join(","),xy);bins.add(row.bin||"");
  }
  if(!points.size)return null;
  const coords=[...points.values()];
  const simple=coords.length===1;
  // Multiple points can mark several entrances to the same modern building.
  // Generic BINs (borough + six zeros) do not identify any particular building.
  if(!simple&&(bins.size!==1||!/^[1-5](?!000000$)\d{6}$/.test([...bins][0]))){
    return {precision:"unlocated",point:null,status:"The same modern address has multiple locations. Check the candidate buildings.",source:nycSource};
  }
  return {precision:simple?"point":"building",point:coords[0],source:nycSource,
    status:simple?"Exact modern NYC address point.":"Multiple modern address points share one building; one entrance is shown.",
    matchedAddress:number+" "+street,bin:[...bins].length===1?[...bins][0]:""};
}

// Query only the selected borough and requested addresses. Grouped membership
// predicates normally retrieve a whole street's schedule numbers in one call.
export async function matchNYC(items,countyId,signal){
  const borough=boroughs[countyId]?.[0], hits=new Map();
  if(!borough||!items.length)return hits;
  const groups=new Map();
  for(const item of items){
    const street=streetKey(item.street);
    if(!groups.has(street))groups.set(street,new Set());
    groups.get(street).add(item.number.toUpperCase());
  }
  const clauses=[];
  for(const [street,numbers] of groups){
    const streetClause="full_street_name in ("+spellings(street).map(quote).join(",")+")";
    const values=[...numbers];
    for(let i=0;i<values.length;i+=60)
      clauses.push("("+streetClause+" and house_number in ("+values.slice(i,i+60).map(quote).join(",")+"))");
  }
  const chunks=[];
  for(const clause of clauses){
    if(!chunks.length || chunks.at(-1).join(" or ").length+clause.length>2200)chunks.push([]);
    chunks.at(-1).push(clause);
  }
  const records=new Map();
  for(const chunk of chunks){
    const limit=2000;
    for(let offset=0;;offset+=limit){
      const url=new URL(rowsURL);
      url.search=new URLSearchParams({$select:"addresspointid,house_number,full_street_name,boroughcode,the_geom,bin",
        $where:"boroughcode="+quote(borough)+" and ("+chunk.join(" or ")+")",
        $order:"addresspointid",$limit:String(limit),$offset:String(offset)});
      const res=await fetch(url,{signal:AbortSignal.any([signal,AbortSignal.timeout(15000)]),credentials:"omit",referrerPolicy:"no-referrer"});
      if(!res.ok)throw Error("The NYC AddressPoint service could not complete the lookup.");
      const rows=await res.json();
      if(!Array.isArray(rows))throw Error("Invalid NYC AddressPoint response.");
      for(const row of rows){
        if(String(row.boroughcode)!==borough)continue;
        const key=addressKey(row.full_street_name,row.house_number);
        if(!records.has(key))records.set(key,[]);
        records.get(key).push(row);
      }
      if(rows.length<limit)break;
    }
  }
  for(const item of items){
    const key=addressKey(item.street,item.number),result=resultFor(records.get(key)||[],item.street,item.number);
    if(result)hits.set(key,result);
  }
  return hits;
}
