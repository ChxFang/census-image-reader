import assert from "node:assert/strict";
import test from "node:test";
import {analyzeAddresses,getCachedAnalysis} from "../investigate/analysis.js";
import {handleRequest} from "./worker.mjs";

const endpoint = "https://example.test";
const image = "https://nara-1940-census.s3.us-east-2.amazonaws.com/population-schedules/ny/new-york-county/ed/31-645B/m-t0627-02638-00893.jpg";
const pages = [1,2].map(number=>({number,image:image.replace("00893",number===1?"00893":"00894"),label:"Image "+number,url:""}));
const context = {year:1940,state:"ny",ed:"31-645B",countyId:"061",pages};
const read = (street,note="")=>({status:"read",observedEd:context.ed,sheet:"1A",note,addresses:[
  {street,houseNumber:"201",raw:"201 "+street,confidence:"clear",line:"1",note:""}
]});

test("one-page rereads keep other cached pages and preserve the old result when a reread fails", async t=>{
  let answer = read("Previous reading","original observation");
  let calls = 0;
  t.mock.method(globalThis,"fetch",async()=>{calls++;return Response.json(answer);});
  const args = {contexts:[context],mode:"personal",key:"test",endpoint};
  await analyzeAddresses(args);
  const cached = await analyzeAddresses(args);
  assert.equal(cached.cachedPages,2);
  await assert.rejects(analyzeAddresses({...args,forceRead:true}),/one schedule page/);
  assert.equal(calls,2);
  const one = {...args,contexts:[{...context,pages:[pages[0]]}],forceRead:true};
  answer = {status:"unreadable",addresses:[]};
  await assert.rejects(analyzeAddresses(one),/previous reading has been kept/);
  answer = {status:"read",addresses:[{}]};
  await assert.rejects(analyzeAddresses(one),/incomplete transcription/);
  assert.deepEqual(await getCachedAnalysis([context]),{pages:cached.pages,addresses:cached.addresses});
  answer = read("East 10 Street","checked columns 1 and 2");
  assert.equal((await analyzeAddresses(one)).cachedPages,0);
  const updated = await getCachedAnalysis([context]);
  assert.deepEqual(updated.pages.map(p=>p.note),["checked columns 1 and 2","original observation"]);
  assert.deepEqual(updated.addresses.map(a=>[a.street,a.page]),[["East 10 Street",1],["Previous reading",2]]);
});

test("1940 address reading uses the original alongside a bounded inline street-column detail",async()=>{
  const origin = "https://chxfang.github.io";
  const body = {year:1940,state:"ny",ed:context.ed,page:1,image,addressDetail:"data:image/jpeg;base64,/9j/2Q=="};
  const call = (input,fetcher)=>handleRequest(new Request(endpoint+"/analyze-page",{method:"POST",
    headers:{Origin:origin,"Content-Type":"application/json",Authorization:"Bearer sk-test","X-Analysis-Mode":"personal"},
    body:JSON.stringify(input)}),{},fetcher);
  const response = await call(body, async (url,options)=>{
    const payload=JSON.parse(options.body);
    assert.match(payload.instructions,/Column 2 contains the house number/);
    assert.match(payload.instructions,/Column 3 is the household visit number/);
    const images = payload.input[0].content.filter(item=>item.type==="input_image");
    assert.deepEqual(images.map(i=>i.image_url),[image,body.addressDetail]);
    return Response.json({status:"completed",output:[{type:"message",content:[{type:"output_text",text:JSON.stringify(read("East 10 Street"))}]}]});
  });
  assert.equal(response.status,200);
  for (const bad of ["https://example.test/detail.jpg","data:image/jpeg;base64,"+"a".repeat(370000)]) {
    assert.equal((await call({...body,addressDetail:bad},()=>assert.fail("Unexpected provider request"))).status,400);
  }
});
