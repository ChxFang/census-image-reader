import {DEFAULT_MODEL,MODEL_OPTIONS} from "./models.js";

const transcriptionCache = new Map();
const legacyDefault = "gpt-4.1";
let openDatabase;
const hostedAnalysis = "https://census-image-reader.fangchx-1993-dba.workers.dev";

export function getDefaultEndpoint() {
  const {hostname,port,origin} = location;
  return ["localhost","127.0.0.1"].includes(hostname) && port === "8787" ? origin : hostedAnalysis;
}

export function serviceUrl(endpoint, path) {
  if (!endpoint?.trim()) throw new Error("Enter your team's analysis service URL.");
  let url;
  try { url = new URL(endpoint); } catch { throw new Error("Enter a complete HTTPS service URL."); }
  const loopback = ["localhost","127.0.0.1","[::1]"].includes(url.hostname);
  if (url.username || url.password || url.search || url.hash ||
      !(url.protocol==="https:" || (loopback && url.protocol==="http:"))) {
    throw new Error("Use an HTTPS service URL, or HTTP on your own computer.");
  }
  url.pathname = url.pathname.replace(/\/+$/,"") + path;
  return url;
}

async function request(endpoint, path, mode, key, body, signal) {
  if (!key?.trim()) {
    const error=new Error(mode==="personal" ? "Enter your personal OpenAI API key, then try again." : "Enter your team access code, then try again.");
    error.field="credential";throw error;
  }
  const response = await fetch(serviceUrl(endpoint,path), {
    method:"POST", headers:{"Content-Type":"application/json",Authorization:"Bearer " + key.trim(),"X-Analysis-Mode":mode},
    body:JSON.stringify(body), credentials:"omit", redirect:"error", referrerPolicy:"no-referrer", cache:"no-store", signal
  });
  let data;
  try { data = await response.json(); } catch { throw new Error("The service returned an unreadable response (HTTP " + response.status + ")."); }
  if (!response.ok) throw new Error(typeof data?.error==="string" ? data.error : "The analysis service returned HTTP " + response.status + ".");
  if (data?.model !== body.model) {
    throw new Error("The analysis service did not confirm the selected model. Check its version before sending another request. Existing readings have been kept.");
  }
  return data;
}

function checkModel(model) {
  if (!MODEL_OPTIONS.some(option=>option.id===model)) throw new Error("Select an available analysis model.");
}

function originalRowBox(box) {
  if (!Array.isArray(box) || box.length !== 4 || !box.every(Number.isFinite)) return [];
  const [x,y,w,h] = box;
  return x >= 0 && y >= 0 && w > 0 && h > 0 && x+w <= 1 && y+h <= 1 && w*h <= .20 ? box : [];
}

async function db() {
  if (!openDatabase) openDatabase = new Promise(resolve => {
    try {
      const req = indexedDB.open("census-boundary-evidence-v1",1);
      req.onupgradeneeded = () => req.result.createObjectStore("pages");
      req.onsuccess = () => resolve(req.result);
      req.onerror = req.onblocked = () => resolve(null);
    } catch { resolve(null); }
  });
  return openDatabase;
}

async function pageRecord(id, value) {
  if (value) transcriptionCache.set(id,value);
  const database = await db();
  if (!database) return transcriptionCache.get(id);
  return new Promise(resolve => {
    try {
      const tx = database.transaction("pages",value ? "readwrite" : "readonly");
      const table = tx.objectStore("pages");
      const req = value ? table.put(value,id) : table.get(id);
      tx.oncomplete = () => {
        const found = value || req.result || transcriptionCache.get(id);
        if (found) transcriptionCache.set(id,found);
        resolve(found);
      };
      tx.onerror = tx.onabort = () => resolve(transcriptionCache.get(id));
    } catch { resolve(transcriptionCache.get(id)); }
  });
}

function manifest(contexts, model) {
  return contexts.flatMap(context => context.pages.map(page => {
    const parts = [context.year,context.state,context.countyId,context.ed,page.number,page.image];
    return {context,page,legacyId:JSON.stringify(parts),id:JSON.stringify([...parts,model])};
  }));
}

async function savedReading(item, model) {
  const exact = await pageRecord(item.id);
  if (exact?.model === model) return exact;
  // Before models were selectable the official service used GPT-4.1. Self-hosted
  // services could override it. Keep that prior reading available without claiming its model.
  if (model === legacyDefault) return pageRecord(item.legacyId);
}

function result(entries) {
  const pages = [], addresses = new Map();
  for (const {context,page,record} of entries) {
    if (!record) continue;
    const {ed} = context;
    const model = record.model ?? null;
    pages.push({ed,number:page.number,sheet:record.sheet,status:record.status,note:record.note,observedEd:record.observedEd,model});
    for (const a of record.addresses) {
      const norm = v => v.trim().replace(/\s+/g," ").toLowerCase();
      // Keep incomplete addresses separate, even when several are transcribed as '?'.
      const id = [ed, norm(a.street), norm(a.houseNumber),
        (!a.street || !a.houseNumber || /\?/.test(a.street+a.houseNumber)) ? page.number+"@"+a.line : ""].join("|");
      const ref = {ed,page:page.number,sheet:record.sheet,line:a.line,url:page.url,imageUrl:page.image,
        raw:a.raw,note:a.note,observedEd:record.observedEd,confidence:a.confidence,model,rowBox:originalRowBox(a.rowBox)};
      if (!addresses.has(id)) addresses.set(id,{id,ed,street:a.street,house:a.houseNumber,number:a.houseNumber,
        page:page.number,line:a.line,raw:a.raw,confidence:a.confidence,note:a.note,model,refs:[]});
      const address = addresses.get(id);
      if (address.model !== model) address.model = null;
      address.refs.push(ref);
    }
  }
  return {pages,addresses:[...addresses.values()]};
}

export async function getCachedAnalysis(contexts, model=DEFAULT_MODEL) {
  checkModel(model);
  const list = manifest(contexts,model);
  await Promise.all(list.map(async item => {item.record=await savedReading(item,model);}));
  return result(list);
}

export async function getLegacyAnalysis(contexts) {
  const list = manifest(contexts);
  await Promise.all(list.map(async item => {item.record=await pageRecord(item.legacyId);}));
  return result(list);
}

export async function analyzeAddresses({contexts, mode, key, model=DEFAULT_MODEL, endpoint=getDefaultEndpoint(), onProgress, signal, forceRead=false}) {
  checkModel(model);
  const list = manifest(contexts,model);
  if (forceRead && list.length !== 1) throw new Error("Select one schedule page to reread.");
  let done = 0, cachedPages = 0;
  for (const item of list) {
    signal?.throwIfAborted();
    const {context,page,id} = item;
    const read = async () => {
      const saved = await savedReading(item,model);
      if (saved && !forceRead) {cachedPages++;return saved;}
      onProgress?.({done,total:list.length,message:"Reading ED " + context.ed + ", " + page.label + "…"});
      let addressDetail;
      if (Number(context.year) === 1940 && key?.trim()) {
        const {makeAddressDetail} = await import("./reading-details.js");
        addressDetail = await makeAddressDetail(page.image,signal);
      }
      const data = await request(endpoint,"/analyze-page",mode,key,{
        year:context.year,state:context.state,ed:context.ed,page:page.number,image:page.image,addressDetail,model
      },signal);
      if (!["read","blank","unreadable","non_schedule"].includes(data?.status) || !Array.isArray(data.addresses) ||
          data.addresses.some(a=>!a || ["street","houseNumber","line","raw","confidence","note"].some(k=>typeof a[k]!=="string"))) {
        throw new Error("The service returned an incomplete transcription. This page can be retried.");
      }
      signal?.throwIfAborted();
      if (forceRead && saved?.addresses?.length && (data.status !== "read" || !data.addresses.length)) {
        throw new Error("The reread returned no usable address entries. The previous reading has been kept.");
      }
      // Only a completed reread may replace a cached page.
      const clean = {model:data.model,status:data.status,sheet:String(data.sheet||""),observedEd:String(data.observedEd||""),
        note:String(data.note||""),addresses:data.addresses.map(({street,houseNumber,line,raw,confidence,note,rowBox})=>
          ({street,houseNumber,line,raw,confidence,note,rowBox:originalRowBox(rowBox)}))};
      await pageRecord(id,clean);
      return clean;
    };
    item.record = globalThis.navigator?.locks ? await navigator.locks.request("census-page:"+id,{signal},read) : await read();
    onProgress?.({done:++done,total:list.length,message:"Checked ED " + context.ed + ", " + page.label + "."});
  }
  return {...result(list),cachedPages};
}

export async function suggestBoundary({context,districts=[context.ed],mode,key,model=DEFAULT_MODEL,endpoint=getDefaultEndpoint(),evidence,signal}) {
  checkModel(model);
  return request(endpoint,"/suggest",mode,key,{
    year:context.year,state:context.state,countyId:context.countyId,ed:context.ed,districts,evidence,model
  },signal);
}
