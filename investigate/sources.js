import {caseFile,isBrooklyn2027} from './case-review.js?v=20261201-5';
const SEARCH_1950 = "https://1950census.archives.gov/search/";
const SEARCH_CATALOG = "https://catalog.archives.gov/search";
// The state indexes preserve NARA's ED-to-scan links and transcription. The
// 1950 release concatenates some folder and file names; archived S3 object
// listings resolve the actual keys. Missing links remain empty. Original data:
// https://www.archives.gov/developer/1940-census and /developer/1950-census.
const archiveRoot = year => `https://nara-${year}-census.s3.us-east-2.amazonaws.com/`;
const states1950 = new Set("al ct de fl ga me md ma ms nh nj ny nc pa ri sc vt va wv".split(" "));
const cached = new Map();

function naraSearch(year, state, ed, kind) {
  if (year === "1950") {
    return SEARCH_1950 + "?" + new URLSearchParams({state: state.toUpperCase(), ed});
  }
  const words = kind === "map" ? "Enumeration District Maps" : "Enumeration District Descriptions";
  return SEARCH_CATALOG + "?" + new URLSearchParams({q: `${year} New York ${words} ${ed}`});
}

async function loadIndex(year, state) {
  const id = `${year}-${state}`;
  if (!cached.has(id)) {
    const request = (async () => {
      const response = await fetch(new URL(`./sources/${id}.json.gz`, import.meta.url));
      if (!response.ok) throw new Error("Unable to load the NARA image index.");
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes[0] !== 31 || bytes[1] !== 139) return JSON.parse(new TextDecoder().decode(bytes));
      const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
      return new Response(stream).json();
    })();
    cached.set(id, request);
    request.catch(() => cached.delete(id));
  }
  return cached.get(id);
}

function source(kind, pages, scope, search, text = "") {
  const label = kind === "map" ? "Historical ED Map" : "Original ED Description";
  return {
    ...(pages[0] || {image: null, label, url: search}),
    pages, scope, search, text
  };
}

function imagePage(year, key, label) {
  const url = archiveRoot(year) + key.split("/").map(encodeURIComponent).join("/");
  return {image: url, url, label};
}

function pilotSources(ed) {
  const prefix = "ed-descriptions/ny/kings-county/m-t1224-00106-";
  const page = imagePage("1940", prefix + "01631.jpg", "T1224 · roll 106 · frame 01631 · A/B descriptions");
  page.image = new URL("./sources/kings-01631.jpg", import.meta.url).href;
  page.regions = [
    {ed: "24-2013A", x: 0.254, y: 0.249, w: 0.443, h: 0.131},
    {ed: "24-2013B", x: 0.254, y: 0.398, w: 0.443, h: 0.138}
  ];
  const earlier = imagePage("1940", prefix + "01630.jpg", "T1224 · roll 106 · frame 01630 · parent ED 24-2013");
  const map = imagePage("1940", "ed-maps/ny/kings-county/m-a3378-00042-00284.jpg",
    "A3378 · roll 42 · frame 00284 · full sheet");
  const blockDetail = {...map, image: new URL("./sources/kings-block-c.jpg", import.meta.url).href,
    label: "Block C detail · parent ED 24-2013 · A3378, frame 00284"};
  // The map labels the parent district. The A/B subdivision appears on the description frame.
  const descriptions = {
    "24-2013A": "Block C-pt. — Utica Ave., St. Marks Ave., Rochester Ave. Show separately apartments on Rochester Ave., S. W. corner St. Marks Ave.",
    "24-2013B": "Block C-pt. — Prospect Pl. Show separately apartments on Prospect Pl., N. W. corner Rochester Ave."
  };
  return {
    description: source("desc", [page, earlier], "ed", page.url, descriptions[ed]),
    map: source("map", [blockDetail, map], "ed", map.url),
    location: {lat: 40.67363, lon: -73.92927, label: "Tract 347, Block C · Brooklyn"}
  };
}

function manhattan645Sources(ed) {
  const prefix = "ed-descriptions/ny/new-york-county/m-t1224-00107-";
  const heading = "Manhattan borough - That part of Assembly District 8 (Tract 40 - part) in";
  const blockEntry = ed === "31-645A"
    ? "Block D-pt. - 2nd Ave., E. 11th\nShow separately Apartments at 170- 2nd Ave."
    : "Block D-pt. - 1st Ave., E. 10th";
  const child = {
    ...imagePage("1940", prefix + "00168.jpg", "T1224 · roll 107 · frame 00168 · 31-645A and 31-645B"),
    role: "district", evidenceEd: ed, evidenceText: `${heading}\n${blockEntry}`,
    regions: [
      {ed: "31-645A", x: 0.205, y: 0.235, w: 0.396, h: 0.110},
      {ed: "31-645B", x: 0.205, y: 0.349, w: 0.396, h: 0.090}
    ]
  };
  const parent = {
    ...imagePage("1940", prefix + "00167.jpg", "T1224 · roll 107 · frame 00167 · parent 31-645 (whole Block D)"),
    role: "parent", evidenceEd: "31-645",
    evidenceText: `${heading}\nBlock D - E. 11th, 1st Ave., E. 10th, 2nd Ave.\nShow separately - Apartments at 170 - 2nd Ave.`,
    regions: [{x: 0.205, y: 0.581, w: 0.397, h: 0.112}]
  };
  // Frame 167 gives the perimeter of the parent block. Keep its four streets
  // separate from the partial frontages assigned to each child on frame 168.
  const map = {
    ...imagePage("1940", "ed-maps/ny/new-york-county/m-a3378-00042-00334.jpg",
      "A3378 · roll 42 · frame 00334 · full sheet and legend"),
    role: "parent", evidenceEd: "31-645",
    evidenceText: "Tract 40, Block D contains the number 645. The map legend gives prefix 31. The map shows the parent district as one block."
  };
  const detail = {
    ...map, image: new URL("./sources/manhattan-block-d.jpg", import.meta.url).href,
    label: "Block D, labeled 645 · parent ED 31-645 · detail of frame 00334"
  };
  return {
    description: source("desc", [child, parent], "ed", child.url, child.evidenceText),
    map: source("map", [detail, map], "parent", map.url)
  };
}

/** Archive sources are independent of household address extraction and require no AI key. */
export async function getSources(context) {
  const year = String(context.year);
  const state = String(context.state || "").trim().toLowerCase();
  const ed = String(context.ed || "").trim().toUpperCase();
  if(isBrooklyn2027(context)){
    const archive=await caseFile('brooklyn-2027-sources.json');
    const d=archive.descriptions;
    const child=d.children[ed];
    const frame=(p,role)=>({image:p.image,url:p.image,role,evidenceEd:p.ed,evidenceText:p.text,
      label:'T1224 · frame '+p.frame+' · '+p.ed+(role==='parent'?' · parent block':''),regions:p.regions||[]});
    const pages=[frame(child,'district'),frame(d.parent,'parent')];
    const description=source('desc',pages,'ed',child.image,child.text);
    const map=archive.map;
    if(map?.image){
      const detail={image:map.image,url:map.image,label:'1940 ED map · frame '+map.frame+' · parent 24-2027',
        evidenceText:map.text,evidenceEd:'24-2027',role:'parent',regions:map.region?[map.region]:[]};
      return {description,map:source('map',[detail],'parent',map.image)};
    }
    const index=await loadIndex(year,state);
    const county=index.eds[ed]?.[1];
    const maps=(index.countyMaps[county]||[]).map((i,n)=>imagePage(year,index.keys[i],'Kings County · map sheet '+(n+1)));
    return {description,map:source('map',maps,'county',naraSearch(year,state,ed,'map'))};
  }
  if (year === "1940" && state === "ny" && /^24-2013[AB]$/.test(ed)) return pilotSources(ed);
  if (year === "1940" && state === "ny" && /^31-645[AB]$/.test(ed)) return manhattan645Sources(ed);
  const descSearch = naraSearch(year, state, ed, "desc");
  const mapSearch = naraSearch(year, state, ed, "map");
  const empty = {description: source("desc", [], "ed", descSearch), map: source("map", [], "ed", mapSearch)};
  if (!(year === "1940" && state === "ny" || year === "1950" && states1950.has(state))) return empty;
  let index;
  try {
    index = await loadIndex(year, state);
  } catch {
    return {...empty, error: "The source index could not be loaded. Try again or search NARA."};
  }
  const row = Object.hasOwn(index.eds, ed) && index.eds[ed];
  if (!row) return empty;
  const [descIDs, mapIDorCounty, text] = row;
  const countyMaps = year === "1940";
  const mapIDs = countyMaps ? index.countyMaps[mapIDorCounty] || [] : mapIDorCounty;
  function pages(ids, label) {
    return ids.map((id, i) => {
      const key = index.keys[id];
      const name = key.split("/").pop().replace(/\.jpg$/i, "");
      return imagePage(year, key, `${label} ${i + 1} of ${ids.length} · ${name}`);
    });
  }
  const descPages = pages(descIDs, "Microfilm image");
  const mapPages = pages(mapIDs, countyMaps ? "County collection, sheet" : "NARA-linked map");
  return {
    description: source("desc", descPages, "ed", descSearch, text),
    map: source("map", mapPages, countyMaps ? "county" : "ed", mapSearch)
  };
}
