import assert from "node:assert/strict";
import test from "node:test";
import {DEFAULT_MODEL, MODEL_OPTIONS} from "../investigate/models.js";
import {handleRequest} from "./worker.mjs";

const origin = "https://chxfang.github.io";
const provider = "https://api.openai.com/v1/responses";
const env = {OPENAI_API_KEY:"sk-project-fixture", PROJECT_ACCESS_TOKEN:"team-fixture"};
const models = ["gpt-6.2-astra", "gpt-6.2-sol", "gpt-6.1-terra", "gpt-4.1"];
const selection = {year:1940, state:"ny", ed:"31-645B"};
const actions = {
  "/analyze-page":{
    body:{...selection, page:1, image:"https://nara-1940-census.s3.us-east-2.amazonaws.com/population-schedules/ny/new-york-county/ed/31-645B/m-t0627-02638-00893.jpg"},
    result:{status:"read", sheet:"1A", observedEd:selection.ed, addresses:[], note:"No new house number."}
  },
  "/suggest":{
    body:{...selection, districts:[selection.ed], evidence:[{id:"C1", ed:selection.ed, type:"coverage", note:"One page checked."}]},
    result:{assessment:"Insufficient evidence.", readings:[], observations:[], segments:[], areas:[], unresolved:["Need located addresses."]}
  }
};

function request(path, fields, mode = "personal") {
  const credential = mode === "personal" ? "sk-personal-fixture" : env.PROJECT_ACCESS_TOKEN;
  return new Request("https://worker.invalid" + path, {
    method:"POST", headers:{Origin:origin, "Content-Type":"application/json",
      Authorization:"Bearer " + credential, "X-Analysis-Mode":mode},
    body: JSON.stringify({...actions[path].body, ...fields})
  });
}

function successful(path) {
  return Response.json({status:"completed", output:[{type:"message", content:[
    {type:"output_text", text:JSON.stringify(actions[path].result)}
  ]}]});
}

test("the analysis model catalog exposes four distinct English options and defaults to Astra", () => {
  assert.deepEqual(MODEL_OPTIONS.map(option => option.id).sort(), [...models].sort());
  assert.equal(DEFAULT_MODEL, "gpt-6.2-astra");
  assert.equal(new Set(MODEL_OPTIONS.map(option => option.label)).size, models.length);
  for (const option of MODEL_OPTIONS) assert.match(option.label, /GPT/i);
});

test("each analysis action honors an explicit model choice for personal and project access", async () => {
  for (const path of Object.keys(actions)) {
    for (const mode of ["project","personal"]) {
      for (const model of models) {
        const req = request(path,{model, question:"private free-text field fixture"},mode);
        const calls = [];
        const res = await handleRequest(req, {...env,OPENAI_MODEL:"gpt-4.1"}, async (url, options) => {
          calls.push({url,authorization:options.headers.Authorization,payload:JSON.parse(options.body)});
          return successful(path);
        });
        assert.equal(res.status, 200, [path,mode,model].join(" "));
        assert.equal(calls.length, 1);
        const [{url,authorization,payload}] = calls;
        assert.equal(url, provider);
        assert.equal(authorization, "Bearer " + (mode === "project" ? env.OPENAI_API_KEY : "sk-personal-fixture"));
        assert.equal(payload.model, model);
        assert.equal(payload.text.format.type, "json_schema");
        assert.equal(payload.text.format.strict, true);
        assert.doesNotMatch(JSON.stringify(payload), /private free-text field fixture/);
        assert.equal((await res.json()).model, model);
      }
    }
  }
});

test("clients that omit the model use the configured legacy default", async () => {
  for (const path of Object.keys(actions)) {
    for (const [config, expected] of [[env,"gpt-4.1"],[{...env,OPENAI_MODEL:"gpt-6.2-sol"},"gpt-6.2-sol"]]) {
      const sent = [];
      const res = await handleRequest(request(path,{}), config, async (_url, options) => {
        sent.push(JSON.parse(options.body).model);
        return successful(path);
      });
      assert.equal(res.status, 200);
      assert.deepEqual(sent, [expected]);
    }
  }
});

test("unsupported selections are rejected before calling OpenAI in either access mode", async () => {
  for (const mode of ["project","personal"]) {
    for (const path of Object.keys(actions)) {
      let contacted = false;
      const res = await handleRequest(request(path,{model:"unsupported-model"},mode), env, async () => {
        contacted = true;
        return successful(path);
      });
      assert.equal(res.status, 400);
      assert.equal(contacted, false);
    }
  }
});

test("model access errors identify the requested model without fallback or leaking provider details", async () => {
  for (const status of [403,404]) {
    const model = "gpt-6.2-astra", calls = [];
    const res = await handleRequest(request("/analyze-page",{model}), env, async (_url, options) => {
      calls.push(JSON.parse(options.body).model);
      return Response.json({error:{code:"model_not_found",type:"invalid_request_error",
        message:"The provider message contains a private account reference."}}, {status});
    });
    assert.deepEqual(calls,[model]);
    assert.ok(res.status >= 400);
    const {error} = await res.json();
    assert.ok(error.includes(model));
    assert.doesNotMatch(error, /private account reference|sk-personal-fixture/);
  }
});
