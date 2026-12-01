import assert from "node:assert/strict";
import test from "node:test";
import {handleRequest} from "./worker.mjs";

const a = "20-1A", b = "20-1B";
const base = {year:1940, state:"ny", ed:a, districts:[a,b], model:"gpt-6.2-astra"};
const returned = {assessment:"Review these candidate areas.", segments:[], readings:[], observations:[], unresolved:[]};

async function run(path, data, modelResult) {
  const req = new Request("https://worker.invalid" + path, {
    method:"POST", headers:{Origin:"https://chxfang.github.io", "Content-Type":"application/json",
      Authorization:"Bearer sk-test", "X-Analysis-Mode":"personal"}, body:JSON.stringify(data)
  });
  const res = await handleRequest(req,{},async () => Response.json({status:"completed",
    output:[{type:"message",content:[{type:"output_text",text:JSON.stringify(modelResult)}]}]}));
  return {status:res.status, data:await res.json()};
}

function candidate(ed,kind,evidenceIds,extra = {}) {
  return {ed,kind,evidenceIds,note:"Compare the cited records.",streets:[],circuitQuote:"",...extra};
}
function review(evidence,areas) {
  return run("/suggest",{...base,evidence},{...returned,areas});
}
function checkedAddresses(ed, prefix, dx = 0) {
  return [
    {houseNumber:"1", street:"Birch Place", point:[-73.986 + dx,40.729]},
    {houseNumber:"3", street:"Birch Place", point:[-73.985 + dx,40.729]},
    {houseNumber:"10", street:"Pine Street", point:[-73.986 + dx,40.730]}
  ].map((row, i) => ({...row,id:prefix + (i+1),type:"schedule_check",ed,observedEd:ed,page:1,line:String(i+1),
    confidence:"clear",precision:i === 1 ? "range" : "point",locationSource:"Modern address match."}));
}
const primary = checkedAddresses(a,"A"), comparison = checkedAddresses(b,"B",.003);
const ids = rows => rows.map(r => r.id);

test("each ED can return its own extent supported by three distinct located addresses", async () => {
  const shapes = [candidate(a,"address_extent",ids(primary)),candidate(b,"address_extent",ids(comparison))];
  const {status,data} = await review([...primary,...comparison],shapes);
  assert.equal(status,200);
  assert.deepEqual(data.areas.map(area => [area.ed,area.kind,area.evidenceIds]),
    shapes.map(area => [area.ed,area.kind,area.evidenceIds]));
});

test("overlapping references with exactly the same outer footprint cannot assign that shape to both EDs", async () => {
  const same = checkedAddresses(b,"B");
  same.push({...same[0],id:"B4",houseNumber:"15",point:[-73.9858,40.7292]});
  const {status,data} = await review([...primary,...same],[
    candidate(a,"address_extent",ids(primary)),candidate(b,"address_extent",ids(same))
  ]);
  assert.equal(status,200);
  assert.deepEqual(data.areas,[]);
  assert.ok(data.unresolved.some(note => note.includes(a)) && data.unresolved.some(note => note.includes(b)));
});

test("ineligible or insufficient address references cannot generate a polygon", async () => {
  const changed = fields => [primary[0],primary[1],{...primary[2],...fields}];
  const cases = [
    ["two addresses",primary.slice(0,2)],["different ED",changed({ed:b,observedEd:b})],
    ["collinear positions",changed({point:[-73.984,40.729]})],
    ["one modern position twice",changed({point:primary[0].point})],
    ["one historical address twice",changed({street:primary[0].street,houseNumber:primary[0].houseNumber})],
    ["unlocated",changed({point:undefined,precision:"unlocated"})],
    ["uncertain reading",changed({confidence:"uncertain"})],
    ["conflicting header",changed({observedEd:b})],
    ["outside the documented block",changed({outsideBlock:true})],
    ["quarantined transcription",changed({type:"transcription_conflict",note:"Superseded reading."})]
  ];
  for (const [label,rows] of cases) {
    const {status,data} = await review(rows,[candidate(a,"address_extent",ids(rows))]);
    assert.ok(status === 200 || (label === "different ED" && status === 422),label);
    if (status === 200) {
      assert.deepEqual(data.areas,[],label);
      assert.ok(data.unresolved.length > 0,label);
    }
  }
});

test("unknown references or geometry invented in a model reply cannot be rendered", async () => {
  for (const shape of [candidate(a,"address_extent",["A1","A2","unavailable"]),
    candidate(a,"address_extent",ids(primary),{geometry:{type:"Polygon",coordinates:[[[0,0],[1,0],[0,1],[0,0]]]}})]) {
    const {status,data} = await review(primary,[shape]);
    assert.ok(status === 422 || (status === 200 && !data.areas.length));
  }
});

const streets = ["Ash Street","First Avenue","Beech Street","Second Avenue"];
const quote = "Bounded by Ash Street, First Avenue, Beech Street, and Second Avenue.";
const description = {id:"D1",ed:a,role:"district",evidenceEd:a,type:"description",note:quote};
const circuit = candidate(a,"street_circuit",["D1"],{streets,circuitQuote:quote});

test("a district's explicit ordered street circuit can be supported by its written description alone", async () => {
  const {status,data} = await review([description],[circuit]);
  assert.equal(status,200);
  assert.equal(data.areas.length,1);
  assert.deepEqual(data.areas[0].streets,streets);
  assert.equal(data.areas[0].circuitQuote,quote);
});

test("a parent, frontage, unrelated source or altered street circuit cannot define the selected ED", async () => {
  const frontage = "Apartments on Ash Street, First Avenue, Beech Street, and Second Avenue.";
  const cases = [
    [{...description,role:"parent",evidenceEd:"20-1"},circuit],
    [{...description,note:frontage},{...circuit,circuitQuote:frontage}],
    [{...description,note:"Block D (part). " + quote},circuit],
    [description,{...circuit,streets:["Ash Street","First Avenue","Cedar Street","Second Avenue"]}],
    [description,{...circuit,streets:streets.slice(0,3)}],
    [description,{...circuit,streets:streets.slice(0,3),circuitQuote:"Bounded by Ash Street, First Avenue, Beech Street"}],
    [description,{...circuit,streets:[streets[0],streets[2],streets[1],streets[3]]}],
    [{...description,type:"coverage"},circuit]
  ];
  for (const [source,shape] of cases) {
    const {status,data} = await review([source],[shape]);
    assert.equal(status,200);
    assert.deepEqual(data.areas,[],JSON.stringify(source));
    assert.ok(data.unresolved.length > 0);
  }
});

test("a documented whole block requires the registered block record for that exact district", async () => {
  const block = {id:"K1",type:"documented_block",role:"district",ed:a,evidenceEd:a,note:"The district covers the entire documented block."};
  const other = {...block,id:"K2",ed:b,evidenceEd:b};
  const {status,data} = await review([block,other],[candidate(a,"documented_block",["K1"]),candidate(b,"documented_block",["K2"])]);
  assert.equal(status,200);
  assert.deepEqual(data.areas.map(r => [r.ed,r.evidenceIds]),[[a,["K1"]],[b,["K2"]]]);
  for (const [record,shape] of [
    [{...block,role:"parent",evidenceEd:"20-1"},candidate(a,"documented_block",["K1"])],
    [other,candidate(a,"documented_block",["K2"])],
    [{...block,id:"D1",type:"description"},candidate(a,"documented_block",["D1"])]
  ]) {
    const result = await review([record],[shape]);
    assert.ok(result.status === 422 || (result.status === 200 && !result.data.areas.length));
  }
});

test("address rectangles use normalized full-sheet x/y/width/height and survive missing or unusable coordinates", async () => {
  const ed = "31-645B", valid = [.037,.12,.04,.011];
  const boxes = [valid,undefined,[],[-.01,.3,.08,.01],[.94,.3,.1,.01],[.01,.999,.03,.01],
    [.02,.2,0,.01],[0,0,1,1],[".037",.12,.04,.011]];
  const addresses = boxes.map((rowBox,i) => ({street:"East 10th Street",houseNumber:String(201+i),line:String(i+1),
    raw:String(201+i),confidence:"clear",note:"",...(rowBox !== undefined && {rowBox})}));
  const {status,data} = await run("/analyze-page", {year:1940,state:"ny",ed,page:1,model:base.model,
    image:"https://nara-1940-census.s3.us-east-2.amazonaws.com/population-schedules/ny/new-york-county/ed/31-645B/m-t0627-02638-00893.jpg"},
    {status:"read",sheet:"1A",observedEd:ed,addresses,note:""});
  assert.equal(status,200);
  assert.deepEqual(data.addresses.map(a => a.rowBox),[valid,...boxes.slice(1).map(() => [])]);
});
