import {streetKey} from "./nyc-addresses.js";
import {allocateOpenSpace,area,cleanGeometry,commonLines,contains,difference,distance,extent,interior,intersection,localFrame,nodeSharedEdges,simplePolygons,union} from "./partition-geometry.js";

const tolerance=.02; // Square metres; coordinates retain sub-millimetre precision.
const fail=note=>{throw Error(note);};
const str=n=>String(n??"").trim();
const canonical=s=>str(s).toUpperCase();
const intersectsBox=(a,b)=>a[0]<=b[2]&&b[0]<=a[2]&&a[1]<=b[3]&&b[1]<=a[3];
const validNumber=n=>/^[\da-z -]+$/i.test(str(n))&&/\d/.test(str(n));
const roundup=n=>Math.round(n*10000)/10000;

function readFeatures(items,key,frame,parent){
  const byId=new Map(),parentBox=extent(parent);
  for(const item of items){
    const g=frame.read(item.geometry),id=str(item[key]);
    if(!id)fail("A reference feature has no stable identifier.");
    if(!intersectsBox(extent(g),parentBox))continue;
    const clipped=intersection(g,parent);
    if(area(clipped)<=tolerance)continue;
    if(byId.has(id)){
      const existing=byId.get(id);
      existing.g=union([existing.g,clipped]);existing.whole=union([existing.whole,g]);
    }else byId.set(id,{...item,id,g:clipped,whole:g,votes:new Map()});
  }
  return [...byId.values()].map(f=>({...f,box:extent(f.g),sample:interior(f.g)}));
}

function votedBy(feature,side,row) {
  if(!feature.votes.has(side))feature.votes.set(side,[]);
  feature.votes.get(side).push(row);
}
function soleVote(f,label){
  if(f.votes.size>1)fail("Both EDs have original address evidence in "+label+" "+f.id+". Resolve its assignment before drawing a two-dimensional divider.");
  return f.votes.size?[...f.votes.keys()][0]:null;
}
function containing(features,p){
  return features.filter(f=>intersectsBox(f.box,[...p,...p])&&contains(f.g,p));
}
function closestSide(p,anchors){
  const nearest=anchors.map(group=>Math.min(...group.map(f=>distance(f.g,p))));
  return nearest[0]<=nearest[1]?0:1;
}
function recordVotes(rows,eds,frame,parent,lots,buildings,ignored){
  const lotById=new Map(lots.map(l=>[l.id,l])),buildingById=new Map(buildings.map(b=>[b.id,b]));
  const seen=new Set(),accepted=[];
  for(const r of rows){
    const side=eds.indexOf(canonical(r.ed));
    if(side<0||!["schedule","schedule_check"].includes(r.type)||!r.id||seen.has(r.id))continue;
    seen.add(r.id);
    if(!validNumber(r.houseNumber)||!str(r.street)||/[?]/.test(r.street)||!r.locationSource||r.outsideBlock||
        /^(uncertain|low|illegible)$/i.test(str(r.confidence))||!str(r.line)||
        !r.url || (r.observedEd&&canonical(r.observedEd)!==eds[side]) || !Number.isSafeInteger(Number(r.page)) || Number(r.page)<1 ||
        !["point","building","parcel","range"].includes(r.precision)||!Array.isArray(r.point)||r.point.length!==2||!r.point.every(Number.isFinite)){
      if(r.street&&r.houseNumber)ignored.add(r.id);
      continue;
    }
    const p=frame.project(r.point);
    const explicitLot=lotById.get(str(r.bbl)),explicitBuilding=buildingById.get(str(r.bin));
    if(distance(parent,p)>15 || r.precision==="range"&&!explicitLot&&!explicitBuilding){ignored.add(r.id);continue;}
    const directLots=containing(lots,p),directBuildings=containing(buildings,p);
    let lot=explicitLot,building=explicitBuilding;
    if((lot&&distance(lot.g,p)>15)||(building&&distance(building.g,p)>15)||
      (lot&&directLots.length===1&&directLots[0]!==lot)||(building&&directBuildings.length===1&&directBuildings[0]!==building)){
      ignored.add(r.id);continue;
    }
    lot ||= directLots.length===1?directLots[0]:null;
    building ||= directBuildings.length===1?directBuildings[0]:null;
    if(!lot&&building)lot=lotById.get(str(building.bbl))||lotById.get(str(building.baseBbl));
    if(!lot&&!building){ignored.add(r.id);continue;}
    if(lot)votedBy(lot,side,r);
    if(building)votedBy(building,side,r);
    accepted.push({row:r,side,lot,building});
  }
  return accepted;
}

function assignLots(lots,buildings){
  const anchors=[[],[]],lotsById=new Map(lots.map(l=>[l.id,l]));
  for(const l of lots){l.side=soleVote(l,"tax lot");if(l.side!==null)anchors[l.side].push(l);}
  for(const b of buildings){b.side=soleVote(b,"building");if(b.side!==null)anchors[b.side].push(b);}
  if(anchors.some(set=>!set.length))fail("Each ED needs at least one original schedule address independently matched to a parcel or building inside the same parent block.");
  const inferred=[];
  for(const l of lots)if(l.side===null){l.side=closestSide(l.sample,anchors);inferred.push(l.id);}
  for(const b of buildings){
    if(b.side!==null)continue;
    const described=lotsById.get(str(b.bbl))||lotsById.get(str(b.baseBbl));
    if(described && intersectsBox(described.box,b.box) && area(intersection(described.g,b.g))>=area(b.g)*.5){b.side=described.side;continue;}
    const portions=[0,0];
    for(const l of lots)if(intersectsBox(b.box,l.box))portions[l.side]+=area(intersection(l.g,b.g));
    b.side=Math.max(...portions)>tolerance && Math.abs(portions[1]-portions[0])>tolerance?
      Number(portions[1]>portions[0]):closestSide(b.sample,anchors);
  }
  return inferred;
}
function ownedGeometry(lots,buildings,reviews) {
  const owners=[0,1];
  const roofs=owners.map(side=>union(buildings.filter(f=>f.side===side).map(f=>f.g)));
  if(area(intersection(...roofs))>tolerance)fail("Opposing address assignments fall in overlapping modern building footprints. Check the original schedules and building identifiers.");
  const land=owners.map(side=>union(lots.filter(f=>f.side===side).map(f=>f.g)));
  const overlaps=intersection(...land);
  if(area(overlaps)>tolerance)reviews.push("Some modern tax-lot outlines overlap. Ambiguous land was allocated jointly after protecting the buildings.");
  return owners.map(side=>union([difference(difference(land[side],overlaps),roofs[1-side]),roofs[side]]));
}

// Overhanging or slightly overlapping footprint records form a single unit in
// a planar map. Keep the whole unit on one side when the schedules permit it.
function joinOverlappingBuildings(buildings,reviews){
  const parent=buildings.map((_,i)=>i);
  function root(i){while(parent[i]!==i)i=parent[i];return i;}
  for(let i=0;i<buildings.length;i++)for(let j=0;j<i;j++){
    const a=buildings[i],b=buildings[j];
    if(!intersectsBox(a.box,b.box))continue;
    if(area(intersection(a.g,b.g))>.0001)parent[root(i)]=root(j);
  }
  const groups=new Map();
  buildings.forEach((b,i)=>{const p=root(i);if(!groups.has(p))groups.set(p,[]);groups.get(p).push(b);});
  for(const group of groups.values()){
    if(new Set(group.map(b=>b.side)).size<2)continue;
    const votes=new Set(group.flatMap(b=>[...b.votes.keys()]));
    if(votes.size>1)fail("Buildings with opposing recorded EDs have overlapping footprints. Review buildings "+group.map(b=>b.id).join(", ")+".");
    const size=[0,0];
    for(const b of group)size[b.side]+=area(b.g);
    const side=votes.size?[...votes][0]:Number(size[1]>size[0]);
    for(const b of group)b.side=side;
    reviews.push("Overlapping modern building outlines "+group.map(b=>b.id).join(", ")+" were kept on one side. Check this property against the historical map.");
  }
}

export function partitionSharedBlock({reference,contexts=[],rows=[]}={}){
  const reviews=[],checks={},references=reference?.sources||[];
  const failure=note=>({drawn:false,areas:[],boundaries:[],checks,note,reviews,references});
  if(!reference?.verifiedParent || reference.block?.type!=="Polygon" || reference.block.coordinates.length!==1 ||
    !reference.coverage?.lots || !reference.coverage?.buildings || !Array.isArray(reference.lots) || !Array.isArray(reference.buildings) ||
    !references.some(s=>s.url))return failure("The common parent block, complete parcel and building references, and their sources are needed.");
  const eds=[...new Set(contexts.map(c=>canonical(c.ed)))].sort();
  if(eds.length!==2 || !Array.isArray(reference.eds) || reference.eds.length!==2 || !eds.every(ed=>reference.eds.map(canonical).includes(ed)))
    return failure("Select the two documented subdivisions of this parent block.");
  try{
    const frame=localFrame(reference.block),parent=union([frame.read(reference.block)]);
    if(parent.length!==1 || area(parent)<=1)fail("The parent must be one verified, nonempty census block.");
    const lots=readFeatures(reference.lots,"bbl",frame,parent),buildings=readFeatures(reference.buildings,"bin",frame,parent);
    if(!lots.length||!buildings.length)fail("No usable parcel or building polygons were found inside the common block.");
    Object.assign(checks,{parentAreaM2:roundup(area(parent)),lotsChecked:lots.length,buildingsChecked:buildings.length,toleranceM2:tolerance});
    const crossing=buildings.filter(b=>area(b.whole)-area(b.g)>Math.max(1,.02*area(b.whole)));
    if(crossing.length)fail("The given parent perimeter crosses a modern building ("+crossing[0].id+"). Review its outer boundary first.");
    const ignored=new Set();
    const accepted=recordVotes(rows,eds,frame,parent,lots,buildings,ignored);
    const inferred=assignLots(lots,buildings);
    checks.anchoredLots=lots.filter(l=>l.votes.size).length;checks.inferredLots=inferred.length;
    const name=r=>canonical(r.ed)+"|"+str(r.houseNumber)+"|"+streetKey(r.street);
    const usedNames=new Set(accepted.map(a=>name(a.row)));
    const ignoredRows=rows.filter(r=>ignored.has(r.id)&&!usedNames.has(name(r)));
    const ambiguous=new Map();
    for(const r of ignoredRows)if(r.locationSource && ["point","parcel","building"].includes(r.precision) &&
        !r.outsideBlock && r.point?.length===2 && r.point.every(Number.isFinite) && distance(parent,frame.project(r.point))<=15)
      ambiguous.set(name(r),r);
    const missingNames=new Set(ignoredRows.filter(r=>!ambiguous.has(name(r))).map(name));
    checks.locatedAddresses=usedNames.size+ambiguous.size;checks.anchoredAddresses=usedNames.size;checks.unlocatedAddresses=missingNames.size;
    if(missingNames.size)reviews.push(missingNames.size+" distinct schedule addresses lacked a unique supported location in this block and were excluded from assignment.");
    if(ambiguous.size){
      const examples=[...ambiguous.values()].slice(0,4).map(r=>r.houseNumber+" "+r.street).join(", ");
      reviews.push(ambiguous.size+" located address(es) did not have an unambiguous parcel or building assignment ("+examples+"). Their markers remain available for review.");
    }
    if(inferred.length)reviews.push("No direct address assignment for "+inferred.length+" modern tax lots. They were assigned to the nearest address-supported parcel or building, using an interior point for each lot.");
    const disputed=new Set();
    for(const a of accepted){
      const face=(reference.frontages||[]).find(f=>streetKey(f.street)===streetKey(a.row.street));
      if(face && canonical(face.ed)!==eds[a.side])disputed.add(a.row.street);
    }
    if(disputed.size)reviews.push("The recorded ED differs from the written frontage description on "+[...disputed].join(", ")+". The candidate follows the schedule addresses on these streets.");
    joinOverlappingBuildings(buildings,reviews);
    const owned=ownedGeometry(lots,buildings,reviews);
    function pairedParts(frontages){
      const first=cleanGeometry(intersection(parent,allocateOpenSpace(parent,owned,frontages)));
      return nodeSharedEdges([first,cleanGeometry(difference(parent,first))]);
    }
    let parts=pairedParts();
    if(parts.some(g=>g.length>1)){
      // If a subdivision is fragmented, use only block faces corroborated by
      // both schedules and the description to allocate its adjoining street space.
      // The interiors of already assigned lots and buildings stay fixed.
      const faces=[[],[]];
      for(const f of reference.frontages||[]){
        const side=eds.indexOf(canonical(f.ed));
        const hits=accepted.filter(v=>streetKey(v.row.street)===streetKey(f.street));
        if(side<0 || !hits.length || hits.some(v=>v.side!==side))continue;
        const lines=f.geometry?.type==="LineString"?[f.geometry.coordinates]:f.geometry?.type==="MultiLineString"?f.geometry.coordinates:[];
        for(const line of lines)faces[side].push(line.map(frame.project));
      }
      if(faces[0].length&&faces[1].length){
        const withFaces=pairedParts(faces);
        if(withFaces[0].length+withFaces[1].length<parts[0].length+parts[1].length){
          parts=withFaces;reviews.push("Where streets separate modern lots, the road space was assigned using block faces supported by both schedules and the description.");
        }
      }
    }
    const cover=union(parts);
    if(parts.some(g=>!g.length || area(g)<=tolerance))fail("The evidence does not define two nonempty subdivisions.");
    const shared=commonLines(...parts,frame.unproject);
    if(parts.some(g=>!simplePolygons(g)))fail("The resulting polygon rings are not simple. The source shapes need review before export.");
    Object.assign(checks,{gapM2:roundup(area(difference(parent,cover))),overlapM2:roundup(area(intersection(...parts))),
      outsideM2:roundup(area(difference(cover,parent))),sharedLengthM:roundup(shared.length),
      splitBuildings:buildings.filter(b=>area(difference(b.g,parts[b.side]))>tolerance).length});
    if(checks.gapM2>tolerance || checks.overlapM2>tolerance || checks.outsideM2>tolerance || checks.splitBuildings || !shared.lines.length)
      fail("The two candidate areas failed the coverage, building, or shared-line checks. Inspect the reference geometry before drawing.");
    checks.componentsByEd=Object.fromEntries(eds.map((ed,i)=>[ed,parts[i].length]));
    if(parts.some(g=>g.length>1))reviews.push("At least one candidate ED has disconnected pieces. Check these assignments before drawing a continuous historical division.");
    const year=Number(reference.year||contexts[0]?.year);
    if(year){
      checks.buildingsAfterCensus=buildings.filter(b=>Number(b.constructionYear)>year).length;
      if(checks.buildingsAfterCensus)reviews.push(checks.buildingsAfterCensus+" current building footprints date after "+year+". These protect present sites and cannot establish the historical building outlines.");
    }
    const partInfo=parts.map((geometry,side)=>{
      const records=accepted.filter(v=>v.side===side).map(v=>v.row);
      return {ed:eds[side],kind:"shared_partition",drawn:true,geometry:frame.write(geometry),records,evidenceIds:records.map(r=>r.id),
        note:records.length+" cited schedule entries. The proposed division follows parcel edges and preserves building footprints. Street space is extended to the parent perimeter."};
    });
    return {drawn:true,areas:partInfo,boundaries:shared.lines,checks,reviews,references,
      note:"Two candidate areas cover the common parent block once. Modern lots and intact buildings guide the interior line. The exact historical division remains subject to archival review."};
  }catch(e){return failure(e.message||"The supplied geometries could not be reconciled.");}
}
