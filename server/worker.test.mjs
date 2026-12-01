import assert from "node:assert/strict";
import test from "node:test";
import {readFile} from "node:fs/promises";
import {handleRequest} from "./worker.mjs";
import {getSources} from "../investigate/sources.js";
import {buildSuggestionEvidence} from "../investigate/suggestion-evidence.js";
import {reviewTranscriptions} from "../investigate/case-review.js";

const origin = "http://127.0.0.1:8787";
const env = { ALLOWED_ORIGINS: origin, OPENAI_API_KEY: "mock-upstream", PROJECT_ACCESS_TOKEN: "mock-team" };
const page = { year:1940, state:"ny", ed:"24-2013A", page:3,
  image:"https://nara-1940-census.s3.us-east-2.amazonaws.com/population-schedules/ny/kings-county/ed/24-2013A/m-t0627-02598-00920.jpg" };
const read = {status:"read",sheet:"",observedEd:"24-2013A", addresses:[
  {raw:"1417 Prospect Pl",street:"Prospect Pl",houseNumber:"1417",line:"",confidence:"clear",note:"",rowBox:[]}
],note:""};
const suggestion = {assessment:"Compare the source descriptions.",readings:[],observations:[],segments:[],areas:[],unresolved:["Check the rear lots."]};
const evidence = {...page,evidence:[{id:"page-3",street:"Prospect Pl",houseNumber:"1417",line:10,page:3},
  {id:"microfilm",type:"description",note:"The written description names a street corner."}]};

function request(path, body, overrides = {}) {
  return new Request(origin + path, {method:"POST",headers:{
    Origin: origin, "Content-Type":"application/json", "Authorization":"Bearer mock-team", "X-Analysis-Mode":"project",
    ...overrides
  },body:JSON.stringify(body)});
}
function completed(value) {
  return Response.json({status:"completed",output:[
    {type:"message",content:[{type:"output_text",text:JSON.stringify(value)}]}
  ]});
}
const never = () => assert.fail("This request must not call the upstream provider.");

test("the Worker uses a compatible redirect mode and stops on an upstream redirect", async () => {
  const calls = [];
  const res = await handleRequest(request("/analyze-page",page),env,async (url,options) => {
    calls.push(url);
    assert.equal(options.redirect,"manual");
    return Response.redirect("https://example.invalid/redirect-target",307);
  });
  assert.equal(res.status,502);
  assert.match((await res.json()).error,/unexpected redirect/);
  assert.deepEqual(calls,["https://api.openai.com/v1/responses"]);
});

test("health and validation have no model cost", async () => {
  const health = await handleRequest(new Request(origin + "/health"), {}, never);
  assert.deepEqual(await health.json(),{ok:true,projectEnabled:false,personalEnabled:true});
  const root = await handleRequest(new Request(origin + "/"), env, never);
  assert.deepEqual(await root.json(),{ok:true,projectEnabled:true,personalEnabled:true});
  for (const [req,status] of [
    [request("/analyze-page",page,{Origin:"https://unrelated.example"}),403],
    [request("/analyze-page",page,{Authorization:"Bearer other"}),403],
    [request("/analyze-page",page,{"X-Analysis-Mode":"unknown"}),400],
    [request("/analyze-page",{...page,image:"https://another.example/scan.jpg"}),400],
    [request("/analyze-page",{...page,image:page.image+"?redirect=https://another.example"}),400],
    [request("/analyze-page",{...page,ed:"31-1"}),400],
    [request("/analyze-page",{...page,page:-1}),400],
    [request("/suggest",{...page,evidence:[{id:"a",note:"a"},{id:"a",note:"b"}]}),400]
  ]) assert.equal((await handleRequest(req,env,never)).status,status);
});
test("each scan uses exactly the requested key and an official source image", async () => {
  const page1950 = {...page,year:1950,state:"pa",ed:"1-1", page:1,
    image:"https://nara-1950-census.s3.us-east-2.amazonaws.com/1950census/43290879-Pennsylvania/43290879-Pennsylvania-123456/43290879-Pennsylvania-123456-0001.jpg"};
  const stLawrence = {...page,image:page.image.replace("kings-county","st.-lawrence-county")};
  const p8 = {...page1950,state:"fl", ed:"6-48",
    image:"https://nara-1950-census.s3.us-east-2.amazonaws.com/1950-IndianCensus/572858-Florida/572858-Florida-127/572858-Florida-127-001.jpg"};
  for (const [input,headers,expectedKey] of [[page,{},"mock-upstream"],[stLawrence,{},"mock-upstream"],
    [p8,{},"mock-upstream"],
    [page1950,{"X-Analysis-Mode":"personal",Authorization:"Bearer sk-mock"},"sk-mock"]]) {
    const res = await handleRequest(request("/analyze-page",input,headers),env,async (url,opts) => {
      assert.equal(url,"https://api.openai.com/v1/responses");
      assert.equal(opts.headers.Authorization,"Bearer "+expectedKey);
      const task = JSON.parse(opts.body);
      assert.equal(task.store,false);
      assert.equal(task.input[0].content[1].image_url,input.image);
      assert.equal(task.text.format.strict,true);
      return completed(read);
    });
    assert.equal(res.status,200);
    assert.deepEqual(await res.json(),read);
  }
});
test("unknown evidence IDs, incomplete model responses and unreadable output are never accepted", async () => {
  const cases = [
    completed({...suggestion,segments:[{description:"Somewhere",evidenceIds:["unavailable"],confidence:"tentative"}]}),
    completed({...suggestion,segments:[{description:"Somewhere",evidenceIds:[],confidence:"tentative"}]}),
    Response.json({status:"incomplete",output:[]}), completed(null)
  ];
  for (const response of cases) {
    const res = await handleRequest(request("/suggest",evidence),env,async () => response);
    assert.equal(res.status,422);
  }
  const valid = await handleRequest(request("/suggest",evidence),env,async () => completed(suggestion));
  assert.deepEqual(await valid.json(),suggestion);
});
test("project quota and upstream limits do not trigger fallback to another key", async () => {
  const quotaEnv = {...env, PROJECT_RATE_LIMITER:{limit:async () => ({success:false})}};
  const result = await handleRequest(request("/analyze-page",page),quotaEnv,never);
  assert.equal(result.status,429);
  const res = await handleRequest(request("/analyze-page",page),env,async () => new Response("mock private provider text",{status:429}));
  assert.equal(res.status,429);
  assert.doesNotMatch(await res.text(),/mock private/);
});

test("modern road overlay requires all three road names in one cited original description", async () => {
  const data = {...page,evidence:[
    {id:"description-A",type:"description",note:"Boundary proceeds along Prospect Pl., from Utica Ave. to Rochester Ave."},
    {id:"description-B",type:"description",note:"Boundary follows St. Marks Ave."},
    {id:"schedule",street:"Prospect Pl.",houseNumber:"1417",note:"Near Utica Ave. and Rochester Ave."}
  ]};
  const course = {description:"Compare the modern centerline with the historical map.",
    confidence:"tentative",evidenceIds:["description-A"],street:"Prospect Pl.",fromStreet:"Utica Ave.",toStreet:"Rochester Ave."};
  for (const [change, verified] of [
    [{},true], [{street:"Prospect PL"},true], [{street:"Prospect Place"},false],
    [{fromStreet:"Rochester Ave."},false], [{toStreet:"Hester Ave."},false],
    [{toStreet:"St. Marks Ave.",evidenceIds:["description-A","description-B"]},false],
    [{evidenceIds:["schedule"]},false], [{fromStreet:""},false]
  ]) {
    const segment = {...course,...change};
    const res = await handleRequest(request("/suggest",data),env,async () => completed({...suggestion,segments:[segment]}));
    assert.equal(res.status,200);
    const [out] = (await res.json()).segments;
    for (const key of ["street","fromStreet","toStreet"]) assert.equal(out[key],verified ? segment[key] : "");
    assert.deepEqual(out.evidenceIds,segment.evidenceIds);
    assert.equal(out.description,segment.description);
  }
});

const microfilm = "https://nara-1940-census.s3.us-east-2.amazonaws.com/ed-descriptions/ny/new-york-county/m-t1224-00107-00168.jpg";
const comparison = {year:1940,state:"ny",ed:"31-645A",districts:["31-645A","31-645B"],countyId:"new-york-county",
  evidence:[
    {id:"micro-A",type:"description",ed:"31-645A",image:microfilm,note:"Tract 40, part"},
    {id:"micro-B",type:"description",ed:"31-645B",image:microfilm,note:"Tract 40, part",region:{x:.1,y:.2,w:.3,h:.2}},
    {id:"row-B",ed:"31-645B",page:1,line:1,street:"Example St",observedEd:"31-645B",
      houseNumber:"170",point:[-73.98,40.73],precision:"range",locationNote:"Interpolated modern range."}
  ]};
async function localIndex(url,options) {
  assert.deepEqual(Object.keys(options).sort(),["redirect","signal"]);
  const filename=url.split("/").pop();
  assert.ok(["1940-ny.json.gz","1950-ny.json.gz"].includes(filename));
  return new Response(await readFile(new URL("../investigate/sources/"+filename,import.meta.url)));
}
test("comparison sends verified shared microfilm once, associates both EDs and includes source precision", async () => {
  const model = async (url,opts) => {
    const task=JSON.parse(opts.body);
    const [selection,targets,frame] = task.input[0].content;
    assert.deepEqual(JSON.parse(selection.text).districts,comparison.districts);
    assert.deepEqual(JSON.parse(selection.text).evidence[2].point,[-73.98,40.73]);
    assert.equal(JSON.parse(selection.text).evidence[2].precision,"range");
    assert.equal(JSON.parse(targets.text).originalDescriptionRows[1].id,"micro-B");
    assert.equal(JSON.parse(targets.text).originalDescriptionRows[1].region.x,.1);
    assert.deepEqual(frame,{type:"input_image",image_url:microfilm,detail:"high"});
    assert.equal(task.input[0].content.length,3);
    return completed({...suggestion,readings:[{evidenceId:"micro-A",ed:"31-645A",quote:"Apartments at 170 2nd Av."}],
      observations:[{description:"Inspect the apartment building.",evidenceIds:["micro-A"]}]});
  };
  const response=await handleRequest(request("/suggest",comparison),env,model,localIndex);
  assert.equal(response.status,200);assert.equal((await response.json()).readings[0].evidenceId,"micro-A");
});
test("description links must belong to the selected districts in the published collection", async () => {
  const [a,b,row]=comparison.evidence;
  const alterations=[
    {countyId:"kings-county"},{districts:["31-645A"]},
    {evidence:[{...a,image:microfilm.replace("00168","00177")}]},
    {evidence:[{...a,image:microfilm.replace("nara-1940","nara-1950")}]},
    {evidence:[{...a,image:microfilm.replace("ed-descriptions","ed-maps")}]},
    {evidence:[{...a,image:"https://example.invalid/scan.jpg"}]},
    {evidence:[a,{...b,region:{x:.5,y:.5,w:.8,h:.1}}]},
    {evidence:[a,{...row,point:[-223,42]}]}
  ];
  for(const edit of alterations){
    const response=await handleRequest(request("/suggest",{...comparison,...edit}),env,never,localIndex);
    assert.equal(response.status,400,JSON.stringify(edit));
  }
  const unavailable=await handleRequest(request("/suggest",comparison),env,never,async()=>new Response(null,{status:404}));
  assert.equal(unavailable.status,503);
  const image="https://nara-1950-census.s3.us-east-2.amazonaws.com/1950census-descriptions/New_York/New_York-0001/New_York-0001_0001.jpg";
  const ny1950={year:1950,state:"ny",ed:"1-1",districts:["1-1"],countyId:"albany-county",evidence:[{id:"frame",ed:"1-1",type:"description",image}]};
  const ok=await handleRequest(request("/suggest",ny1950),env,async()=>completed(suggestion),localIndex);
  assert.equal(ok.status,200);
});
test("unverified, mismatched or uncited frame readings cannot support street geometry", async () => {
  const quote="Along Example St. from First Ave. to Second Ave.";
  const reading={evidenceId:"micro-A",ed:"31-645A",quote};
  const segment={description:"Compare the historic course with the current street.",street:"Example St.",
    fromStreet:"First Ave.",toStreet:"Second Ave.",confidence:"supported",evidenceIds:["micro-A"]};
  for(const [readings,changes,status,willDraw] of [
    [[reading],{},200,true],[[{...reading,ed:"31-645B"}],{},422,false],[[{...reading,evidenceId:"other-frame"}],{},422,false],
    [[reading],{evidenceIds:["micro-B"]},200,false],[[reading],{toStreet:"Third Ave."},200,false]
  ]){
    const model=async()=>completed({...suggestion,readings,segments:[{...segment,...changes}]});
    const response=await handleRequest(request("/suggest",comparison),env,model,localIndex);
    assert.equal(response.status,status);
    if(status===200){
      const s=(await response.json()).segments[0];assert.equal(Boolean(s.street),willDraw);
      if(willDraw)assert.equal(s.confidence,"tentative");
    }
  }
});

test("the Manhattan comparison sends child and parent originals, checked entries and quarantined readings", async () => {
  const collection = JSON.parse(await readFile(new URL("../investigate/cases/manhattan-645.json",import.meta.url)));
  const contexts = ["31-645B","31-645A"].map(ed => {
    const verifiedPages = collection.verifiedPages.filter(p => p.ed === ed);
    const pages = verifiedPages.map(p => ({number:p.page,url:"https://catalog.archives.gov/id/" +
      collection.sources.find(s => s.ed === ed).naId + "?objectPage=" + p.page}));
    return {year:1940,state:"ny",countyId:"new-york-county",ed,pages,verifiedPages};
  });
  const cached = {addresses:[{ed:"31-645B",street:"Riverside Drive",number:"332",page:1,line:"6-10"}]};
  const {addresses,pages,conflicts} = reviewTranscriptions(contexts,cached,collection);
  const source = new Map(await Promise.all(contexts.map(async c => [c.ed,await getSources(c)])));
  const a = addresses.find(a => a.ed === "31-645B" && a.number === "201" && a.street === "East 10th Street");
  assert.ok(a);
  Object.assign(a,{point:[-73.986,40.729],precision:"building",locationNote:"Test modern building match."});
  const evidence = buildSuggestionEvidence(contexts,addresses,pages,source,conflicts);
  const written = evidence.find(r => r.street === a.street && r.houseNumber === "201" && r.page === 1 && r.line === "1");
  assert.equal(written.precision,"building");assert.equal(written.type,"schedule_check");assert.match(written.url,/objectPage=1$/);
  assert.equal(evidence.find(r => r.street === "Riverside Drive").type,"transcription_conflict");
  assert.ok(evidence.some(r => r.id === 'C1' && r.note.includes('22 of 22')));
  assert.ok(evidence.some(r => r.id === 'C2' && r.note.includes('30 of 30')));
  assert.equal(evidence.filter(r => r.type === "description").length,4);
  assert.equal(evidence.filter(r => r.type === "historical_map_note").length,2);
  const segment = {description:"Parent perimeter, supplied to exercise the geometry check.",confidence:"supported",
    street:"E. 11th",fromStreet:"1st Ave.",toStreet:"2nd Ave.",evidenceIds:["D1.2"]};
  const model = async (_url,opts) => {
    const content = JSON.parse(opts.body).input[0].content;
    assert.equal(content.filter(v => v.type === "input_image").length,2);
    const targets = content.slice(1).filter(v => v.type === "input_text").flatMap(v => JSON.parse(v.text).originalDescriptionRows);
    assert.deepEqual(targets.map(t => t.ed).sort(),["31-645","31-645","31-645A","31-645B"]);
    assert.ok(targets.every(t => t.region));
    return completed({...suggestion,segments:[segment],readings:[
      {evidenceId:"D1.2",ed:"31-645",quote:"Block D - E. 11th, 1st Ave., E. 10th, 2nd Ave."}],
      observations:[{description:"The original marks a written address.",evidenceIds:[written.id,"D1.1"]}]});
  };
  const body = {...comparison,ed:contexts[0].ed,districts:contexts.map(c => c.ed),evidence};
  const res = await handleRequest(request("/suggest",body),env,model,localIndex);
  assert.equal(res.status,200);
  const result = await res.json();
  assert.equal(result.segments[0].street,"");assert.equal(result.readings[0].ed,"31-645");
  const bad = evidence.map(r => r.id === "D1.2" ? {...r,evidenceEd:"31-646"} : r);
  assert.equal((await handleRequest(request("/suggest",{...body,evidence:bad}),env,never,localIndex)).status,400);
});

test("generic evidence includes image and header separately, works without cache and represents both EDs under limits", () => {
  const contexts = ["20-1","20-2"].map(ed => ({year:1950,state:"ny",ed,pages:[{number:1},{number:2}]}));
  const frameRoot = "https://nara-1950-census.s3.us-east-2.amazonaws.com/1950census-descriptions/New_York/file";
  const sources = new Map(contexts.map((c,i) => [c.ed,{description:{text:"Archive heading",pages:Array.from({length:7},(_,n) =>
    ({url:frameRoot + (i * 10 + n) + ".jpg",image:"https://example.invalid/mirror.jpg"}))},map:{pages:[{url:"county.jpg"}]}}]));
  const rows = buildSuggestionEvidence(contexts,[],[],sources);
  assert.equal(rows.filter(r => r.image).length,8);assert.ok(rows.every(r => !r.image || r.image.startsWith(frameRoot)));
  assert.equal(rows.filter(r => r.type === "historical_map_note").length,0);
  const cover = rows.filter(r => r.type === "coverage");assert.equal(cover.length,2);
  assert.ok(cover.every(r => r.note.includes("0 of 2") && r.note.includes("3 additional")));
  const addresses = contexts.flatMap(c => Array.from({length:1500},(_,n) => ({ed:c.ed,number:n,street:"Test Street",
    refs:[{page:n%2+1,line:n%40+1,raw:"handwriting",note:"An uncertain house number. ".repeat(20)}]})));
  const reviews = [{ed:"20-1",number:1,sheet:"1A",observedEd:"20-2",status:"read"}];
  const full = buildSuggestionEvidence(contexts,addresses,reviews,sources);
  assert.ok(Buffer.byteLength(JSON.stringify(full)) <= 510000 && full.length<=2500);
  assert.equal(new Set(full.map(r => r.id)).size,full.length);
  assert.ok(full.some(r => r.type==="schedule" && r.ed==="20-1" && r.page===1 && r.observedEd==="20-2" && r.raw==="handwriting"));
  assert.ok(full.filter(r => r.type==="coverage").every(r => r.note.includes("sampled")));
  for(const c of contexts) assert.deepEqual(new Set(full.filter(r => r.ed===c.ed && r.type==="schedule").map(r => r.page)),new Set([1,2]));
});
