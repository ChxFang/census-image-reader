import test from "node:test";
import assert from "node:assert/strict";
import {bindBoundarySave, makeBoundaryExport} from "../investigate/save-boundaries.js";

const contexts = ["24-2027A", "24-2027B"].map(ed => ({ed, year:1940, state:"ny", countyId:"kings-county", county:"Kings County (Brooklyn)"}));
const ring = [[-74,40],[-74,41],[-73,41],[-73,40],[-74,40]];
const hole = [[-73.8,40.2],[-73.2,40.2],[-73.2,40.8],[-73.8,40.8],[-73.8,40.2]];
const polygon = {type:"Polygon",coordinates:[ring]};
const feature = (ed, kind, geometry=polygon) => ({type:"Feature", geometry, properties:{ed, kind,
  state:"ny", county:"Kings County (Brooklyn)", year:1940, source:"Original schedules and historical map",
  sourceUrls:["https://catalog.archives.gov/id/123?objectPage=3&token=private"], review:"Review southern edge",
  evidenceIds:["R1.1"], records:[{ed, type:"schedule", page:3, sheet:"2A", line:"1", raw:"unrelated household details"}]}});

test("GIS file carries both EDs, archival attributes and clean sources, with a stable safe filename", () => {
  const features = contexts.map(c => feature(c.ed, "shared_partition"));
  features[0].properties.apiKey = "private";
  features[0].properties.topology = {gapM2:0, overlapM2:0.002, outsideM2:0, sharedLengthM:24.5};
  const out = makeBoundaryExport(contexts.toReversed(), {type:"FeatureCollection", features});
  assert.equal(out.filename,"NY_Kings-County_24-2027A_24-2027B_1940.geojson");
  assert.equal(out.collection.type,"FeatureCollection");
  const fields = out.collection.features[0].properties;
  assert.equal(fields.STATE,"NY"); assert.equal(fields.COUNTY,"kings-county"); assert.equal(fields.YEAR,1940);
  assert.equal(fields.ED,"24-2027A"); assert.equal(fields.KIND,"shared_partition");
  assert.equal(fields.REVIEW,"Review southern edge"); assert.equal(fields.SOURCE_URL,"https://catalog.archives.gov/id/123?objectPage=3");
  assert.equal(fields.GAP_M2,0); assert.equal(fields.OVERLAP_M2,0.002); assert.equal(fields.SHARED_M,24.5);
  assert.equal(out.collection.features[1].properties.GAP_M2,null);
  assert.match(fields.CITATIONS,/image 3.*sheet 2A.*line 1/);
  assert.doesNotMatch(JSON.stringify(out),/private|unrelated household details|apiKey/);
  assert.deepEqual(Object.keys(fields),Object.keys(out.collection.features[1].properties));
});

test("polygons and multipolygons preserve vertices and holes and use RFC exterior/interior winding", () => {
  const before = JSON.stringify(ring);
  const multi = {type:"MultiPolygon",coordinates:[[ring,hole]]};
  const f = feature(contexts[0].ed,"documented_block",multi);
  const out = makeBoundaryExport([contexts[0]], [f]);
  assert.equal(out.filename,"NY_Kings-County_24-2027A_1940.geojson");
  assert.deepEqual(out.collection.features[0].geometry.coordinates,[[ring.toReversed(),hole.toReversed()]]);
  assert.equal(JSON.stringify(ring),before);
  assert(!Object.hasOwn(out.collection,"crs"));
});

test("hulls, segments, incomplete partitions and stale candidates never become ED files", () => {
  const f=feature(contexts[0].ed,"street_circuit");
  const malformed=[{type:"LineString",coordinates:ring}, {type:"Polygon",coordinates:[ring.slice(0,-1)]},
    {type:"Polygon",coordinates:[[[0,0],[1,1],[2,2],[0,0]]]}, {type:"Polygon",coordinates:[[[NaN,0],[1,1],[0,1],[NaN,0]]]}];
  for (const bad of [feature(contexts[0].ed,"address_extent"),feature(contexts[0].ed,"shared_partition"),
    feature("24-555","documented_block"),...malformed.map(g=>feature(contexts[0].ed,"street_circuit",g)),
    {...f,properties:{...f.properties,state:"pa"}}, {...f,properties:{...f.properties,county:"bronx-county"}}]) {
    assert.equal(makeBoundaryExport(contexts,[bad]),null);
  }
  assert.equal(makeBoundaryExport([contexts[0],{...contexts[1],year:1950}], [f]),null);
  assert.equal(makeBoundaryExport(contexts,null),null);
  assert.ok(makeBoundaryExport(contexts,[f]));
  const unusual={...contexts[0],countyId:"King's /County",county:"King's County", ed:"24-9/A"};
  const odd=feature(unusual.ed,"street_circuit"); odd.properties.county=unusual.county;
  assert.equal(makeBoundaryExport([unusual],[odd]).filename,"NY_King-S-County_24-9-A_1940.geojson");
});

test("save action only enables after map geometry, resetting on a scope change", () => {
  const button=new EventTarget(), status={};
  const update=bindBoundarySave(button,status);
  assert.equal(button.disabled,true);
  update(contexts,contexts.map(c=>feature(c.ed,"shared_partition")));
  assert.equal(button.disabled,false); assert.match(status.textContent,/2 polygons/);
  update(contexts,[]);
  assert.equal(button.disabled,true);
  button.dispatchEvent(new Event("click"));
  assert.doesNotMatch(status.textContent,/Download started/);
});
