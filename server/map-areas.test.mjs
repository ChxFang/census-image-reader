import test from "node:test";
import assert from "node:assert/strict";
import {addressExtent,documentedBlock,streetCircuit,districtColor} from "../investigate/geography/evidence-areas.js";
import {buildNetworks,fetchRoadNetwork} from "../investigate/geography/road-network.js";
import {streetKey} from "../investigate/geography/nyc-addresses.js";

const ed="31-645B";
const sample=[[-73.9848,40.7297],[-73.9847,40.7300],[-73.9851,40.7299],[-73.98488,40.72985]];
const rows=sample.map((point,i)=>({id:"R1."+i,ed,type:"schedule",point,precision:"point",locationSource:"https://example.test/reference",street:"East 10th Street",houseNumber:String(201+i*2)}));
const request=(evidence)=>({ed,kind:"address_extent",evidenceIds:evidence.map(r=>r.id)});

test("a comparison keeps the same colors if its primary ED is switched",()=>{
  const ids=["31-645B","31-645A"].map(ed=>({ed}));
  for(const c of ids)assert.equal(districtColor(c.ed,ids),districtColor(c.ed,[...ids].reverse()));
  assert.equal(districtColor(ids[0].ed,ids),"#12656b");assert.equal(districtColor(ids[1].ed,[ids[1]]),"#a33914");
});

test("the area uses only cited schedule points in this ED and preserves interior sources",()=>{
  const fake={...rows[0],id:"other",ed:"31-645A",point:[0,0]};
  const discarded={...rows[1],id:"bad",type:"transcription_conflict",point:[20,20]};
  const misleading={...rows[2],id:"bad-ed",observedEd:"31-645A",point:[10,10]};
  const source=[...rows,fake,discarded,misleading];
  const result=addressExtent(request(source),source);
  assert.equal(result.drawn,true);
  assert.equal(result.geometry.coordinates[0].length,4);
  assert.deepEqual(result.evidenceIds,rows.map(r=>r.id));
});

test("sparse, unlocated, nearly collinear or isolated evidence remains inspectable without a polygon",()=>{
  const extremelyThin=rows.map((r,i)=>({...r,point:[-74+i*.001,40.729999+(i%2)*.000001]}));
  for(const source of [rows.slice(0,2),extremelyThin,rows.map((r,i)=>i===1?{...r,point:[-75,41]}:r),
    rows.map((r,i)=>i>1?{...r,precision:"candidate"}:r),rows.map((r,i)=>i>1?{...r,outsideBlock:true}:r)]){
    const res=addressExtent(request(source),source);
    assert.equal(res.drawn,false);assert.ok(res.records.length);
  }
});

test("a current block cited only for the parent can never be assigned to a child",()=>{
  const block={type:"Polygon",coordinates:[[...sample.slice(0,3),sample[0]]]};
  const area={ed,kind:"documented_block",evidenceIds:["K1"]};
  const source=[{ed,id:"K1",type:"documented_block",role:"district"}];
  assert.equal(documentedBlock(area,source,[{ed,blockEvidence:{block}}]).drawn,false);
  assert.equal(documentedBlock(area,source,[{ed,blockEvidence:{ed,role:"district",block}}]).drawn,true);
});

const bounds={contains:()=>true,toBBoxString:()=>"-74,40,-73,41"};
function networks(lines){
  const roads=lines.map((path,i)=>({attributes:{NAME:"road"+i},geometry:{paths:[path]}}));
  return buildNetworks(roads,roads.map(r=>new Set([r.attributes.NAME])),bounds,streetKey);
}
test("street circuit requires a single closed simple route along the named roads",()=>{
  const good=networks([[[0,0],[1,0]],[[1,0],[1,1]],[[1,1],[0,1]],[[0,1],[0,0]]]);
  assert.equal(streetCircuit(good).drawn,true);
  const crossing=networks([[[0,0],[1,1]],[[1,1],[0,1]],[[0,1],[1,0]],[[1,0],[0,0]]]);
  assert.equal(streetCircuit(crossing).drawn,false);
  assert.equal(streetCircuit(good.slice(0,3)).drawn,false);
});

test("TIGER query includes the physical street spelling in addition to normalized lookup keys",async t=>{
  const where=[];
  t.mock.method(globalThis,"fetch",async url=>{
    where.push(new URL(url).searchParams.get("where"));return {ok:true,json:async()=>({features:[]})};
  });
  await fetchRoadNetwork(["First Avenue","East 10th Street","Second Avenue"],bounds,streetKey);
  assert.equal(where.length,3);
  assert.match(where[0],/\b1ST AVE\b/);assert.match(where[0],/\bE 10TH ST\b/);assert.match(where[0],/\b2ND AVE\b/);
});
