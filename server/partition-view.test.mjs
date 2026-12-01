import assert from 'node:assert/strict';
import test from 'node:test';
import {preparedAddressIndex,verifiedSharedReference,exportGeometry} from '../investigate/geography/partition-view.js';

const eds=['24-2027A','24-2027B'],source='https://example.org/record';
const block={type:'Polygon',coordinates:[[[-73.91,40.68],[-73.92,40.68],[-73.92,40.69],[-73.91,40.68]]]};
const ref={eds,verifiedParent:true,block,blockGeoid:'360470000000099',sources:[{url:source}]};
const ctx=(ed,blockEvidence=ref)=>({ed,state:'ny',year:1940,countyId:'kings-county',blockEvidence});

test('partition review needs the verified common parent and its exact selected pair',()=>{
  assert.equal(verifiedSharedReference(eds.map(ed=>ctx(ed))),ref);
  assert.equal(verifiedSharedReference(eds.map(ed=>ctx(ed)).reverse()),ref);
  for(const contexts of [[ctx(eds[0])],[ctx(eds[0]),ctx('24-2028')],[ctx(eds[0]),{...ctx(eds[1]),year:1950}],
    [ctx(eds[0]),ctx(eds[1],{...ref,blockGeoid:'wrong'})],
    eds.map(ed=>ctx(ed,{...ref,verifiedParent:false})),eds.map(ed=>ctx(ed,{...ref,verifiedParent:'unconfirmed'}))]){
    assert.equal(verifiedSharedReference(contexts),null);
  }
});

test('the prepared address index preserves provenance and marks nonunique locations for review',()=>{
  const entry={street:'Prospect Place',number:'1203',point:[-73.92,40.68],sourceUrl:source,bbl:'3000010001',bin:'3000011'};
  const index=entries=>preparedAddressIndex({addressPoints:entries}).get('prospect pl|1203');
  assert.equal(index([entry]).source,source);
  assert.equal(index([entry]).bbl,entry.bbl);
  assert.equal(index([{...entry,precision:'parcel'}]).precision,'parcel');
  assert.equal(index([{...entry,precision:'range'},entry]).precision,'point');
  assert.equal(index([entry,{...entry,point:[-73.921,40.68]}]).precision,'building');
  assert.equal(index([entry,{...entry,point:[-73.921,40.68],bin:'3000012'}]).precision,'unlocated');
  assert.equal(index([{...entry,sourceUrl:null}]),undefined);
  const reviewed=preparedAddressIndex({addressPoints:[entry],addressPointSource:source,
    addressReview:[{street:entry.street,number:entry.number,note:'Pseudo-address; historical entrance unresolved.'}]});
  assert.equal(reviewed.get('prospect pl|1203').point,null);
  assert.match(reviewed.get('prospect pl|1203').status,/Pseudo-address/);
});

test('GIS exports contain supported district geometry and its original sources',()=>{
  const contexts=eds.map(ed=>ctx(ed)),checks={gapM2:0,overlapM2:0};
  const record={type:'schedule_check',id:'R1.1',ed:eds[0],url:source,page:1,line:'1',houseNumber:'1',street:'Ralph Avenue'};
  const valid={kind:'shared_partition',ed:eds[0],drawn:true,exportable:true,geometry:block,evidenceIds:[record.id],records:[record],note:'Candidate.'};
  const reports=[valid,{...valid,kind:'address_extent',ed:eds[1]},
    {...valid,drawn:false},{...valid,kind:'street_circuit',exportable:false}];
  assert.deepEqual(exportGeometry(reports,contexts,ref,checks),[]);
  const second={...valid,ed:eds[1],records:[],evidenceIds:[]};
  const result=exportGeometry([...reports,second],contexts,ref,checks,['One parcel needs review.']);
  assert.equal(result.length,2);assert.equal(result[0].geometry,block);
  const {properties:p}=result[0];assert.equal(p.ed,eds[0]);assert.deepEqual(p.topology,checks);
  assert.deepEqual(p.sourceUrls,[source]);assert.equal(p.records[0].line,'1');
  assert.match(p.review,/One parcel needs review/);
});
