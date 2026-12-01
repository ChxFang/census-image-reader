import assert from "node:assert/strict";
import test from "node:test";
import {handleRequest} from "./worker.mjs";

const origin = "http://127.0.0.1:8787";
const env = { ALLOWED_ORIGINS: origin, OPENAI_API_KEY: "mock-upstream", PROJECT_ACCESS_TOKEN: "mock-team" };
const page = { year:1940, state:"ny", ed:"24-2013A", page:3,
  image:"https://nara-1940-census.s3.us-east-2.amazonaws.com/population-schedules/ny/kings-county/ed/24-2013A/m-t0627-02598-00920.jpg" };
const read = {status:"read",sheet:"",observedEd:"24-2013A", addresses:[
  {raw:"1417 Prospect Pl",street:"Prospect Pl",houseNumber:"1417",line:"",confidence:"clear",note:""}
],note:""};
const suggestion = {assessment:"Compare the source descriptions.",segments:[],unresolved:["Check the rear lots."]};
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
