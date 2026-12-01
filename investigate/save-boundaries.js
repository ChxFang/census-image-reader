const boundaryKinds = new Set(["shared_partition", "documented_block", "street_circuit"]);
const distinct = values => [...new Set(values.filter(Boolean))];
const measured = value => Number.isFinite(value) ? value : null;

function filenamePart(value) {
  return String(value ?? "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

function exportRing(ring, outer) {
  if (!Array.isArray(ring) || ring.length < 4) return null;
  if (!ring.every(p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]) &&
    Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90)) return null;
  const [x, y] = ring[0], last = ring.at(-1);
  if (last[0] !== x || last[1] !== y) return null;
  let signedArea = 0;
  for (let i = 1; i < ring.length; i++) {
    signedArea += (ring[i-1][0] - x) * (ring[i][1] - y) - (ring[i][0] - x) * (ring[i-1][1] - y);
  }
  if (!signedArea) return null;
  const coordinates = ring.map(([lon,lat]) => [lon,lat]);
  return (signedArea > 0) === outer ? coordinates : coordinates.reverse();
}

function exportGeometry(geometry) {
  const multi = geometry?.type === "MultiPolygon";
  if (!multi && geometry?.type !== "Polygon") return null;
  const polygons = multi ? geometry.coordinates : [geometry.coordinates];
  if (!Array.isArray(polygons) || !polygons.length) return null;
  const parts = [];
  for (const polygon of polygons) {
    if (!Array.isArray(polygon) || !polygon.length) return null;
    const rings = polygon.map((ring, index) => exportRing(ring, index === 0));
    if (rings.some(ring => !ring)) return null;
    parts.push(rings);
  }
  return {type: geometry.type, coordinates: multi ? parts : parts[0]};
}

// Keep public record links and page numbers without session or signed URL parameters.
function sourceUrl(value) {
  if (typeof value !== "string") return "";
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password) return "";
    const clean = new URL(url.href);
    clean.search = "";
    clean.hash = "";
    for (const key of ["objectPage", "page"]) {
      const page = url.searchParams.get(key);
      if (page && /^\d+$/.test(page)) clean.searchParams.set(key, page);
    }
    if(url.hostname==="data.cityofnewyork.us" && /^\d+$/.test(url.searchParams.get("addresspointid")||""))
      clean.searchParams.set("addresspointid",url.searchParams.get("addresspointid"));
    if(url.hostname==="tigerweb.geo.census.gov" && /^GEOID='\d{15}'$/i.test(url.searchParams.get("where")||"")){
      clean.search = new URLSearchParams({where:url.searchParams.get("where"),outFields:"GEOID",outSR:"4326",returnGeometry:"true",f:"geojson"});
    }
    return clean.href;
  } catch { return ""; }
}

export function makeBoundaryExport(contexts, input) {
  if (!Array.isArray(contexts) || !contexts.length) return null;
  const selected = new Map();
  for (const ctx of contexts) {
    const ed = String(ctx?.ed ?? "").trim().toUpperCase(), state = String(ctx?.state ?? "").trim().toUpperCase();
    const county = filenamePart(ctx?.countyId).toLowerCase(), year = Number(ctx?.year);
    if (!filenamePart(ed) || !/^[A-Z]{2}$/.test(state) || !county || !Number.isInteger(year) || year < 1790 || year > 9999) return null;
    selected.set(ed, {ed, state, county, year, countyLabel:filenamePart(ctx.county).toLowerCase()});
  }
  const ids = [...selected.keys()].sort((a,b) => a.localeCompare(b, "en", {numeric:true}));
  const {state, county, year} = selected.get(ids[0]);
  if (contexts.some(c => String(c.state).trim().toUpperCase() !== state ||
      filenamePart(c.countyId).toLowerCase() !== county || Number(c.year) !== year)) return null;
  const features = Array.isArray(input) ? input : input?.type === "FeatureCollection" ? input.features : [];
  if (!Array.isArray(features)) return null;
  const candidates = [];
  for (const feature of features) {
    const p = feature?.properties, ed = String(p?.ed || "").toUpperCase();
    if (feature?.type !== "Feature" || !selected.has(ed) || !boundaryKinds.has(p.kind)) continue;
    if ((p.state && String(p.state).toUpperCase() !== state) || (p.year && Number(p.year) !== year)) continue;
    if (p.county && ![county, selected.get(ed).countyLabel].includes(filenamePart(p.county).toLowerCase())) continue;
    const geometry = exportGeometry(feature.geometry);
    if (!geometry) continue;
    const records = Array.isArray(p.records) ? p.records : [];
    const urls = distinct([...(Array.isArray(p.sourceUrls) ? p.sourceUrls : []), ...records.map(r => r?.url)].map(sourceUrl));
    const citations = distinct(records.filter(Boolean).map(r => [r.ed, r.type, [r.houseNumber,r.street].filter(Boolean).join(" "), r.page && `image ${r.page}`,
      r.sheet && `sheet ${r.sheet}`, r.line && `line ${r.line}`, sourceUrl(r.url)].filter(Boolean).join(" · ")));
    // ArcGIS Pro infers the fields from the first feature. Use the same scalar fields on every record.
    const properties = {STATE:state, COUNTY:county, YEAR:year, ED:ed, KIND:p.kind, STATUS:"Candidate for review",
      PARENT_GEOID: /^\d{15}$/.test(String(p.parentBlock ?? "")) ? String(p.parentBlock) : "",
      GAP_M2:measured(p.topology?.gapM2), OVERLAP_M2:measured(p.topology?.overlapM2),
      OUTSIDE_M2:measured(p.topology?.outsideM2), SHARED_M:measured(p.topology?.sharedLengthM),
      SOURCE:typeof p.source === "string" ? p.source : "", SOURCE_URL:urls[0] || "", SOURCE_URLS:urls.join("\n"),
      REVIEW:typeof p.review === "string" && p.review ? p.review : "Candidate boundary for historical review.",
      EVIDENCE:distinct(Array.isArray(p.evidenceIds) ? p.evidenceIds.filter(v => typeof v === "string") : []).join(", "),
      CITATIONS:citations.join("\n")};
    candidates.push({type:"Feature", geometry, properties});
  }
  const partitionEDs = new Set(candidates.filter(f => f.properties.KIND === "shared_partition").map(f => f.properties.ED));
  const pairComplete = ids.length === 2 && ids.every(ed => partitionEDs.has(ed));
  const polygons = candidates.filter(f => f.properties.KIND !== "shared_partition" || pairComplete);
  if (!polygons.length) return null;
  const countyName = county.split("-").map(s => s[0].toUpperCase() + s.slice(1)).join("-");
  const savedIds=ids.filter(ed=>polygons.some(f=>f.properties.ED===ed));
  return {filename:[state, countyName, ...savedIds.map(filenamePart), year].join("_") + ".geojson",
    collection:{type:"FeatureCollection", features:polygons}};
}

export function bindBoundarySave(button, status) {
  let current = null;
  function update(contexts, features) {
    current = makeBoundaryExport(contexts, features);
    button.disabled = !current;
    const count = current?.collection.features.length;
    status.textContent = count ? `${count} ${count === 1 ? "polygon" : "polygons"} ready to save as GeoJSON.` : "Available when a candidate ED polygon is drawn.";
  }
  button.addEventListener("click", () => {
    if (!current) return;
    const blob = new Blob([JSON.stringify(current.collection)], {type:"application/geo+json;charset=utf-8"});
    const url = URL.createObjectURL(blob), link = document.createElement("a");
    link.href = url; link.download = current.filename;
    document.body.append(link);
    try {
      link.click();
      status.textContent = `Download started for ${current.filename}.`;
    } finally {
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  });
  update([], []);
  return update;
}
