import assert from "node:assert/strict";
import test from "node:test";
import {analyzeAddresses,getCachedAnalysis,suggestBoundary} from "../investigate/analysis.js";
import {DEFAULT_MODEL} from "../investigate/models.js";
import {handleRequest} from "./worker.mjs";

const endpoint = "https://example.test";
const image = "https://nara-1940-census.s3.us-east-2.amazonaws.com/population-schedules/ny/new-york-county/ed/31-645B/m-t0627-02638-00893.jpg";
const pages = [1,2].map(number=>({number,image:image.replace("00893",number===1?"00893":"00894"),label:"Image "+number,url:""}));
const context = {year:1940,state:"ny",ed:"31-645B",countyId:"061",pages};
const read = (street,note="")=>({status:"read",observedEd:context.ed,sheet:"1A",note,addresses:[
  {street,houseNumber:"201",raw:"201 "+street,confidence:"clear",line:"1",note:"",rowBox:[]}
]});

test("one-page rereads keep other cached pages and preserve the old result when a reread fails", async t=>{
  let answer = read("Previous reading","original observation");
  let calls = 0;
  t.mock.method(globalThis,"fetch",async()=>{calls++;return Response.json({...answer,model:DEFAULT_MODEL});});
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

test("both stages send the selected model and keep different models and districts separate",async t=>{
  const one = {...context,countyId:"cache-comparison",pages:[pages[0]]};
  const two = {...one,ed:"31-645A",pages:[{...pages[1],number:1}]};
  const records = [];
  const box = [.077202,.210507,.055323,.203055];
  let mismatched = false;
  t.mock.method(globalThis,"fetch",async(url,options)=>{
    const body = JSON.parse(options.body);
    records.push({path:new URL(url).pathname,body});
    const response = read(body.model+" "+body.ed);
    response.addresses[0].rowBox = body.ed === one.ed ? box : [.3,.9,.2,.5];
    return Response.json({...response,model:mismatched ? "unconfirmed" : body.model});
  });
  const args = {contexts:[one,two],mode:"personal",key:"test",endpoint,model:"gpt-4.1"};
  await analyzeAddresses(args);
  assert.deepEqual(records.map(r=>[r.path,r.body.model,r.body.ed]),[
    ["/analyze-page","gpt-4.1",one.ed],["/analyze-page","gpt-4.1",two.ed]]);
  assert.equal((await getCachedAnalysis([one,two],DEFAULT_MODEL)).pages.length,0);
  assert.equal((await analyzeAddresses({...args,contexts:[one]})).cachedPages,1);
  assert.equal(records.length,2);
  await analyzeAddresses({...args,contexts:[one],model:DEFAULT_MODEL});
  assert.equal((await getCachedAnalysis([one,two],DEFAULT_MODEL)).pages.length,1);
  const gpt4 = await getCachedAnalysis([one,two],"gpt-4.1");
  assert.deepEqual(gpt4.pages.map(p=>p.model),["gpt-4.1","gpt-4.1"]);
  assert.deepEqual(gpt4.addresses.map(a=>[a.refs[0].model,a.refs[0].rowBox]),[["gpt-4.1",box],["gpt-4.1",[]]]);
  await suggestBoundary({...args,context:one,districts:[one.ed,two.ed],evidence:[],question:"Unsent free text"});
  assert.equal(records[3].path,"/suggest");
  assert.equal(records[3].body.model,"gpt-4.1");
  assert.equal("question" in records[3].body,false);
  assert.deepEqual(records[3].body.districts,[one.ed,two.ed]);
  mismatched=true;
  await assert.rejects(analyzeAddresses({...args,contexts:[one],forceRead:true}),/did not confirm/);
  assert.deepEqual(await getCachedAnalysis([one,two],"gpt-4.1"),gpt4);
  await assert.rejects(analyzeAddresses({...args,model:"unlisted"}),/available analysis model/);
  assert.equal(records.length,5);
});

test("earlier untagged IndexedDB readings stay available after a model-specific reread",async t=>{
  const c = {...context,pages:[pages[0]]};
  const legacyKey = JSON.stringify([c.year,c.state,c.countyId,c.ed,1,image]);
  const records = new Map([[legacyKey,read("Previously saved street")]]);
  const prior = Object.getOwnPropertyDescriptor(globalThis,"indexedDB");
  t.after(()=>{if (prior) Object.defineProperty(globalThis,"indexedDB",prior); else delete globalThis.indexedDB;});
  // Emulate an existing v1 database with the original unqualified page key.
  Object.defineProperty(globalThis,"indexedDB",{configurable:true,value:{open(){
    const req = {result:{transaction(){
      const table = {get:id=>({result:records.get(id)}),put:(value,id)=>{records.set(id,value);return {result:id};}};
      const tx = {objectStore:()=>table};
      queueMicrotask(()=>tx.oncomplete());
      return tx;
    }}};
    queueMicrotask(()=>req.onsuccess());
    return req;
  }}});
  const client = await import("../investigate/analysis.js?legacy-cache-fixture");
  const requests = t.mock.method(globalThis,"fetch",async()=>Response.json({...read("New reading"),model:"gpt-4.1"}));
  const legacy = await client.getLegacyAnalysis([c]);
  assert.equal(legacy.pages[0].model,null);
  assert.equal(legacy.addresses[0].refs[0].model,null);
  assert.deepEqual(await client.getCachedAnalysis([c],"gpt-4.1"),legacy);
  assert.equal((await client.getCachedAnalysis([c],DEFAULT_MODEL)).pages.length,0);
  const args = {contexts:[c],mode:"personal",key:"test",model:"gpt-4.1",endpoint};
  assert.equal((await client.analyzeAddresses(args)).cachedPages,1);
  assert.equal(requests.mock.callCount(),0);
  await client.analyzeAddresses({...args,forceRead:true});
  assert.equal(requests.mock.callCount(),1);
  const fresh = await client.getCachedAnalysis([c],"gpt-4.1");
  assert.equal(fresh.pages[0].model,"gpt-4.1");
  assert.equal(fresh.addresses[0].street,"New reading");
  assert.deepEqual(await client.getLegacyAnalysis([c]),legacy);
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
