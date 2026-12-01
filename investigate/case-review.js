import {addressKey,streetKey as modernStreetKey} from './geography/nyc-addresses.js';
import {preparedAddressIndex} from './geography/partition-view.js';

export function isManhattan645(context) {
  return Number(context?.year) === 1940 && String(context.state).toLowerCase() === "ny" &&
    (!context.countyId || context.countyId === "new-york-county") && /^31-645[AB]$/i.test(context.ed);
}

export function isBrooklyn2027(context) {
  return Number(context?.year)===1940 && String(context.state).toLowerCase()==='ny' &&
    context.countyId==='kings-county' && /^24-2027[AB]$/i.test(context.ed);
}

const reviewedFiles=new Map();
export function caseFile(name){
  if(!reviewedFiles.has(name)){
    const pending=fetch(new URL('./cases/maps/'+name,import.meta.url)).then(response=>{
      if(!response.ok)throw new Error('The historical block evidence could not be loaded.');
      return response.json();
    });
    reviewedFiles.set(name,pending);pending.catch(()=>reviewedFiles.delete(name));
  }
  return reviewedFiles.get(name);
}

export async function loadBrooklyn2027(){
  const [archive,blockEvidence]=await Promise.all([caseFile('brooklyn-2027-sources.json'),caseFile('brooklyn-2027.json')]);
  return {...archive,blockEvidence};
}

export function attachFabric(reference,fabric){
  return {...reference,...fabric,frontages:fabric.frontages?.length?fabric.frontages:reference.frontages,
    sources:[...new Map([...(reference.sources||[]),...(fabric.sources||[])].map(s=>[s.url,s])).values()]};
}

export function augmentCaseAddresses(addresses,contexts){
  const indexes=new Map(contexts.map(ctx=>[ctx.ed,preparedAddressIndex(ctx.blockEvidence)]));
  for(const a of addresses){
    if(!a.refs?.some(r=>r.verified))continue;
    const p=indexes.get(a.ed)?.get(addressKey(a.street,a.number));
    if(!p?.point)continue;
    a.bbl=p.bbl;a.bin=p.bin;
    if(!a.verifiedLocation){
      Object.assign(a,{point:p.point,precision:p.precision,verifiedLocation:true,locationSource:p.source,locationNote:p.status});
    }
  }
}

export async function loadManhattan645() {
  const [schedule, reference] = await Promise.all([
    "./cases/manhattan-645.json", "./cases/maps/manhattan-645.json"
  ].map(async path => {
    const response = await fetch(new URL(path, import.meta.url));
    if (!response.ok) throw new Error("The reviewed Manhattan evidence could not be loaded.");
    return response.json();
  }));
  const fabric=await caseFile('manhattan-645-fabric.json');
  return {...schedule, blockEvidence:attachFabric(reference,fabric)};
}

// Only equivalent spellings are folded. East and West remain distinct.
function streetKey(street) {
  return modernStreetKey(String(street || "").replace(/\bstr\b/gi,"St"));
}

function lines(value) {
  const match = String(value || "").trim().match(/^(?:lines?\s*)?(\d+)(?:\s*[-–—]\s*(\d+))?$/i);
  return match ? [Number(match[1]), Number(match[2] || match[1])] : [];
}

// The reviewed index records the line where a house number was written.
// Residents on following lines often continued the same address with no new number.
export function reviewTranscriptions(contexts, cached, caseData) {
  const selected = new Map(contexts.map(c => [c.ed.toUpperCase(), c]));
  const pageKey = (ed, page) => `${ed}/${Number(page)}`;
  const numberKey = value => String(value ?? "").trim().toLowerCase();
  const reviewed = new Map(), pages = new Map(), addresses = new Map(), conflicts = new Map();

  function add(address, ref) {
    const number = address.number ?? address.houseNumber ?? address.house ?? "";
    const incomplete = !address.street || !number || /\?/.test(address.street + number);
    const key = [ref.ed, streetKey(address.street), numberKey(number), incomplete ? `${ref.page}@${ref.line}` : ""].join("|");
    if (!addresses.has(key)) {
      addresses.set(key, {...address, ed: ref.ed, number, page: ref.page, line: ref.line, refs: []});
    }
    const record = addresses.get(key);
    if (!record.refs.some(r => r.page === ref.page && r.line === ref.line)) record.refs.push(ref);
  }

  for (const report of cached?.pages || []) {
    const ed = String(report.ed).toUpperCase();
    if (selected.has(ed)) pages.set(pageKey(ed, report.number ?? report.page), {...report, ed});
  }
  for (const page of caseData?.verifiedPages || []) {
    const ed = page.ed.toUpperCase(), context = selected.get(ed);
    if (!context || !caseData.eds?.includes(ed)) continue;
    const scan = context.pages.find(p => p.number === page.page);
    if (!scan) continue;
    const key = pageKey(ed, page.page);
    reviewed.set(key, page);
    pages.set(key, {ed, number: page.page, sheet: page.sheet, status: page.complete ? "reviewed" : "partial",
      note: [page.complete ? "Address columns checked against the original scan." : "Selected lines checked against the original scan.", page.note].filter(Boolean).join(" ")});
    for (const entry of page.entries) {
      add({...entry, verified: true}, {ed, page: page.page, sheet: page.sheet, line: entry.line,
        url: scan.url, imageUrl: scan.image, raw: entry.raw ?? entry.number,
        note: entry.note || page.note || "", ...(entry.rowBox && {rowBox:entry.rowBox}), verified: true});
    }
  }

  const blockStreets = new Set((caseData?.blockEvidence?.frontages||[]).map(f=>streetKey(f.street)));
  for (const address of cached?.addresses || []) {
    const ed = String(address.ed).toUpperCase(), context = selected.get(ed);
    if (!context) continue;
    const street = address.street || "", number = String(address.number ?? address.houseNumber ?? address.house ?? "");
    const streetId = streetKey(street);
    for (const ref of address.refs?.length ? address.refs : [address]) {
      const page = Number(ref.page), line = String(ref.line ?? ""), checked = reviewed.get(pageKey(ed, page));
      const [first, last] = lines(line);
      const rows = checked?.entries.filter(row => Number(row.line) >= first && Number(row.line) <= last) || [];
      const same = row => streetKey(row.street) === streetId && numberKey(row.number) === numberKey(number);
      let reason = "";
      if (rows.some(row => Number(row.line) === first && same(row)) && rows.every(same)) {
        // Its verified written line is already represented, including the original citation.
        continue;
      } else if (caseData?.eds?.includes(ed) && blockStreets.size && streetId && !blockStreets.has(streetId)) {
        reason = "The saved street differs from the streets named for the parent block. Check the street margin on the cited scan.";
      } else if (rows.length) {
        reason = "The cited lines have a different address entry in the verified transcription.";
      } else if (checked?.complete) {
        reason = "The verified address columns have no matching written entry at the cited line. Blank house-number cells may continue an earlier address.";
      }
      if (reason) {
        const key = JSON.stringify([ed, page, line, streetId, number]);
        conflicts.set(key, {ed, page, sheet:checked?.sheet||ref.sheet, line, number, street, reason});
      } else {
        add(address, {...ref, ed, page, line});
      }
    }
  }
  return {addresses: [...addresses.values()], pages: [...pages.values()], conflicts: [...conflicts.values()]};
}
