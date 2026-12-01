import {localFrame, area, contains, intersection} from "./partition-geometry.js";
import {addressKey} from "./nyc-addresses.js";
import {matchesCensusBlock} from "./nyc-block-resolver.js";
export {resolveNYCBlock} from "./nyc-block-resolver.js";

const lotsService = "https://a841-dotweb01.nyc.gov/arcgis/rest/services/GAZETTEER/MapPLUTO/MapServer/0";
const openData = "https://data.cityofnewyork.us/resource/";
const addressService = openData + "uf93-f8nk.json";
const buildingService = openData + "5zhs-2jue.json";
const addressPointSource = "https://data.cityofnewyork.us/City-Government/AddressPoint/uf93-f8nk";
const buildingSource = "https://data.cityofnewyork.us/Housing-Development/Building-Footprints/5zhs-2jue";
const bbl = n => /^[1-5]\d{9}$/.test(String(n)) ? String(n) : "";
const polygons = g => g?.type === "Polygon" ? [g.coordinates] : g?.type === "MultiPolygon" ? g.coordinates : [];
const round = n => Math.round(n * 1e7) / 1e7;

function geometry(g) {
  const rings = polygons(g).map(poly => poly.map(ring => ring.map(([x,y]) => [round(x),round(y)])));
  return rings.length === 1 ? {type:"Polygon", coordinates:rings[0]} : {type:"MultiPolygon", coordinates:rings};
}

// This is also used to prepare the cases bundled with the reader. Inputs are
// all spatial-query results for the parent, not just lots with matching homes.
export function assembleNYCFabric({block,blockGeoid}, features, footprints, locations) {
  const frame = localFrame(block), parent = frame.read(block);
  function shapeInParent(g) {
    if (!polygons(g).length) throw Error("A modern feature is missing its polygon.");
    const shape = frame.read(g), size = area(shape), overlap = area(intersection(parent,shape));
    if (size <= 0) throw Error("A modern polygon has no area.");
    if (overlap < .02) return null; // An exact boundary touch has no land in the block.
    return {shape, crosses: size-overlap > Math.max(.25, size*.002)};
  }
  const lots = [], lotShapes = new Map(), buildings = [], byBin = new Map(), versions = new Set();
  let crossingLots = 0, crossingBuildings = 0;
  for (const f of features) {
    const p = f.properties, id = bbl(p.BBL), g = geometry(f.geometry), item = shapeInParent(g);
    if (!item) continue;
    if (!id || lotShapes.has(id)) throw Error("The block has an unresolved modern tax-lot identifier.");
    lotShapes.set(id,item.shape);
    lots.push({bbl:id, address:p.Address || "", yearBuilt:Number(p.YearBuilt) || null, geometry:g});
    if (p.Version) versions.add(p.Version);
    if (item.crosses) crossingLots++;
  }
  for (const f of footprints) {
    const bin = String(f.bin || ""), g = geometry(f.the_geom), item = shapeInParent(g);
    if (!item) continue;
    const building = {bin, baseBbl:bbl(f.base_bbl), bbl:bbl(f.mappluto_bbl),
      constructionYear:Number(f.construction_year) || null, geometry:g};
    buildings.push(building);
    if (!byBin.has(bin)) byBin.set(bin, []);
    byBin.get(bin).push(building);
    if (item.crosses) crossingBuildings++;
  }
  const grouped = new Map();
  for (const row of locations) {
    const point = row.the_geom?.coordinates, number = String(row.house_number || "").trim();
    const street = String(row.full_street_name || "").trim().replace(/\s+/g," ");
    if (!number || !street || !Array.isArray(point) || !point.every(Number.isFinite) || !/^\d+$/.test(row.addresspointid)) continue;
    const xy = frame.project(point);
    if (!contains(parent, xy)) continue;
    const bin = String(row.bin || ""), linked = byBin.get(bin) || [];
    const lotHits = [...lotShapes.keys()].filter(id => contains(lotShapes.get(id), xy));
    const buildingLots = new Set(linked.map(b => b.bbl || b.baseBbl).filter(id => lotShapes.has(id)));
    // Entrance points can fall just outside a tax lot. A unique official
    // building identifier is a second route to its lot; conflicting links stay blank.
    const fromBuilding = /^[1-5](?!000000$)\d{6}$/.test(bin) && buildingLots.size === 1 ? [...buildingLots][0] : "";
    const lot = lotHits.length === 1 && (!fromBuilding || lotHits[0] === fromBuilding) ? lotHits[0] :
      !lotHits.length ? fromBuilding : "";
    const key = addressKey(street, number);
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push({number,street,point:point.map(round),bin,bbl:lot,sourceUrl:addressService+"?addresspointid="+row.addresspointid});
  }
  const addressPoints = [];
  let ambiguousAddresses = 0;
  for (const matches of grouped.values()) {
    const points = new Set(matches.map(m => m.point.join(",")));
    const stableBuilding = matches[0].bbl && /^[1-5](?!000000$)\d{6}$/.test(matches[0].bin) &&
      matches.every(m => m.bbl === matches[0].bbl && m.bin === matches[0].bin);
    if (points.size > 1 && !stableBuilding) { ambiguousAddresses++; continue; }
    const location = {...matches[0], precision:points.size > 1 ? "building" : "point"};
    if (matches.some(m => m.bbl !== location.bbl)) location.bbl = "";
    if (matches.some(m => m.bin !== location.bin)) location.bin = "";
    addressPoints.push(location);
  }
  lots.sort((a,b)=>a.bbl.localeCompare(b.bbl));
  buildings.sort((a,b)=>a.bin.localeCompare(b.bin));
  return {blockGeoid, lots, buildings, addressPoints, addressPointSource,
    coverage:{lots:lots.length>0 && !crossingLots, buildings:!crossingBuildings, crossingLots, crossingBuildings, ambiguousAddresses},
    sources:[{name:"NYC MapPLUTO tax-lot polygons"+(versions.size?" ("+[...versions].join(", ")+")":""),url:lotsService},
      {name:"NYC OTI building footprints",url:buildingSource}, {name:"NYC OTI address points",url:addressPointSource}]};
}

async function query(url, params, signal) {
  const response = await fetch(url + "?" + new URLSearchParams(params), {signal});
  if (!response.ok) throw Error("The New York City reference service could not return this block.");
  const value = await response.json();
  if (value?.error) throw Error("The New York City reference query failed.");
  return value;
}

export async function loadNYCBlockFabric({block,blockGeoid,verifiedParent}, signal) {
  if (verifiedParent !== true || !/^360(?:05|47|61|81|85)\d{10}$/.test(blockGeoid) ||
      block?.type !== "Polygon" || block.coordinates.length !== 1) return null;
  const ring = block.coordinates[0];
  if (ring.length < 4 || ring.length > 240 || !ring.every(p => p.length === 2 && p[0] > -74.3 && p[0] < -73.65 && p[1] > 40.45 && p[1] < 40.94)) return null;
  const parent = localFrame(block);
  if (area(parent.read(block)) > 750000 || !await matchesCensusBlock(blockGeoid,block,signal)) return null;
  const clockwise = ring.slice(1).reduce((s,p,i)=>s+(p[0]-ring[i][0])*(p[1]+ring[i][1]),0) > 0;
  const shape = {rings:[clockwise?ring:[...ring].reverse()],spatialReference:{wkid:4326}};
  const wkt = "POLYGON(("+ring.map(p=>p.map(round).join(" ")).join(",")+"))";
  const where = "intersects(the_geom,'"+wkt+"')";
  async function getLots() {
    const ids = await query(lotsService+"/query",{geometry:JSON.stringify(shape),geometryType:"esriGeometryPolygon",
      inSR:"4326",spatialRel:"esriSpatialRelIntersects",returnIdsOnly:"true",f:"json"},signal);
    if (!Array.isArray(ids.objectIds) || ids.objectIds.length>2000) throw Error("The block's tax lot list could not be verified.");
    const features = [];
    for (let i=0;i<ids.objectIds.length;i+=200) {
      const batch = ids.objectIds.slice(i,i+200);
      const result = await query(lotsService+"/query",{objectIds:batch.join(","),outFields:"BBL,Address,YearBuilt,Version",
        returnGeometry:"true",outSR:"4326",geometryPrecision:"8",f:"geojson"},signal);
      if (result.features?.length !== batch.length) throw Error("Some modern parcels were missing.");
      features.push(...result.features);
    }
    return features;
  }
  async function cityRows(service, fields) {
    const rows = await query(service, {$where:where, $select:fields, $order:"objectid", $limit:"3000"},signal);
    if (!Array.isArray(rows) || rows.length >= 3000) throw Error("The block's modern reference data are incomplete.");
    return rows;
  }
  const [lots, buildings, points] = await Promise.all([getLots(),
    cityRows(buildingService,"the_geom,bin,base_bbl,mappluto_bbl,construction_year,objectid"),
    cityRows(addressService,"the_geom,addresspointid,bin,full_street_name,house_number,objectid")]);
  return assembleNYCFabric({block,blockGeoid}, lots, buildings, points);
}
