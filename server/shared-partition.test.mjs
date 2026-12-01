import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import {partitionSharedBlock} from "../investigate/geography/shared-partition.js";
import {area,difference,intersection,localFrame,simplePolygons,union} from "../investigate/geography/partition-geometry.js";
import {streetKey} from "../investigate/geography/nyc-addresses.js";

const read=name=>JSON.parse(fs.readFileSync(new URL("../investigate/cases/maps/"+name,import.meta.url)));
const ref=read("brooklyn-2027.json"),archive=read("brooklyn-2027-sources.json");
const contexts=archive.eds.map(ed=>({ed,year:1940}));
const rows=archive.verifiedPages.flatMap(p=>p.entries.map((entry,i)=>{
  const hits=ref.addressPoints.filter(a=>a.number===entry.number && streetKey(a.street)===streetKey(entry.street));
  const m=hits.length===1?hits[0]:{};
  return {...entry,id:p.ed+"/"+p.page+"/"+i,type:"schedule_check",ed:p.ed,page:p.page,sheet:p.sheet,houseNumber:entry.number,
    url:archive.sources.find(s=>s.ed===p.ed).url+"?objectPage="+p.page,point:m.point,precision:m.precision,bbl:m.bbl,bin:m.bin,locationSource:m.sourceUrl};
}));
const solve=(selected=contexts,records=rows)=>partitionSharedBlock({reference:ref,contexts:selected,rows:records});
const edgeId=(a,b)=>{const ends=[JSON.stringify(a),JSON.stringify(b)].sort();return ends.join("|");};
const edges=geo=>new Set(geo.coordinates.flatMap(ring=>ring.slice(1).map((p,i)=>edgeId(p,ring[i]))));

test("1940 Brooklyn 24-2027 A/B preserves public building geometry, fills its parent and shares exactly the exported chain",()=>{
  const r=solve();
  assert.ok(r.drawn,r.note);assert.equal(r.checks.locatedAddresses,62);assert.equal(r.checks.unlocatedAddresses,4);
  assert.equal(r.checks.anchoredAddresses,61);assert.ok(r.reviews.some(msg=>msg.includes("1681 Park Place")));
  assert.equal(r.checks.lotsChecked,73);assert.equal(r.checks.buildingsChecked,78);assert.equal(r.checks.buildingsAfterCensus,47);
  assert.equal(r.checks.splitBuildings,0);assert.equal(r.areas.length,2);assert.equal(r.boundaries.length,1);
  assert.ok(r.reviews.some(msg=>msg.includes("Park Place")&&msg.includes("Prospect Place")));
  const f=localFrame(ref.block),parent=f.read(ref.block),parts=r.areas.map(a=>f.read(a.geometry));
  const cover=union(parts);assert.ok(area(difference(parent,cover))<.02);assert.ok(area(difference(cover,parent))<.02);
  assert.ok(area(intersection(...parts))<.02);
  for(const a of r.areas){assert.equal(a.geometry.type,"Polygon");assert.equal(a.geometry.coordinates.length,1);assert.ok(simplePolygons(f.read(a.geometry)));}
  const [ea,eb]=r.areas.map(a=>edges(a.geometry));
  const expected=new Set([...ea].filter(e=>eb.has(e)));
  const shared=r.boundaries[0].coordinates,actual=new Set(shared.slice(1).map((p,i)=>edgeId(shared[i],p)));
  assert.deepEqual(actual,expected);
  for(const roof of ref.buildings){
    const g=intersection(f.read(roof.geometry),parent);
    const shares=parts.map(d=>area(intersection(g,d)));
    assert.ok(Math.min(...shares)<.02,"Cut building "+roof.bin);
  }
  assert.ok(r.areas.every(a=>a.evidenceIds.some(id=>rows.find(r=>r.id===id)?.ed===a.ed)));
});

test("the same streets and original sources yield the same geographic result when the primary ED is swapped",()=>{
  const first=solve(),second=solve([...contexts].reverse(),[...rows].reverse());
  assert.ok(second.drawn,second.note);
  assert.deepEqual(second.boundaries,first.boundaries);
  assert.deepEqual(second.areas.map(a=>[a.ed,a.geometry]),first.areas.map(a=>[a.ed,a.geometry]));
});

test("generic safeguards decline an undocumented parent and incompatible original votes in one occupied lot",()=>{
  const unchecked=partitionSharedBlock({reference:{...ref,verifiedParent:false},contexts,rows});
  assert.equal(unchecked.drawn,false);assert.equal(unchecked.areas.length,0);
  const anchored=rows.find(r=>r.bbl && r.bin);
  const other=contexts.find(c=>c.ed!==anchored.ed).ed;
  const contradictory=solve(contexts,[...rows,{...anchored,ed:other,id:"conflict"}]);
  assert.equal(contradictory.drawn,false);assert.match(contradictory.note,/Both EDs|opposing/);
  const sparse=solve(contexts,rows.filter(r=>r.ed===contexts[0].ed));
  assert.equal(sparse.drawn,false);assert.match(sparse.note,/Each ED needs/);
});
