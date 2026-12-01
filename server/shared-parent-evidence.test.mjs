import test from 'node:test';
import assert from 'node:assert/strict';
import {withParentTargets,parentFromReadings} from '../investigate/shared-parent-evidence.js';

const ids=['24-2027A','24-2027B'];
const contexts=ids.map(ed=>({ed,year:1940,state:'ny',countyId:'kings-county',choices:ids.map(ed=>({ed}))}));
const frames=ids.map((ed,i)=>({id:'D'+i,ed,evidenceEd:ed,type:'description',role:'district',page:1,image:'https://example.test/description.jpg',url:'https://example.test/description.jpg'}));
const readings=[
  {ed:ids[0],evidenceId:'D0',quote:'24-2027a (Tract 359 - part) in Block F-pt. - Ralph Ave., Prospect Pl.'},
  {ed:ids[1],evidenceId:'D1',quote:'24-2027b (Tract 359 - part) in Block F-pt. - Howard Ave., Park Pl.'},
  {ed:'24-2027',evidenceId:'parent-D0',quote:'24-2027 (Tract 359 - part) in Block F - Prospect Pl., Howard Ave., Park Pl., Ralph Ave.'}
];
test('a shared image has a separate unsuffixed parent target and all three printed rows must agree on the same block',()=>{
  const rows=withParentTargets(contexts,frames);
  assert.equal(rows.length,3);
  assert.deepEqual(parentFromReadings(contexts,{readings},rows)?.eds,ids);
  const ambiguous=structuredClone(readings);ambiguous[1].quote=ambiguous[1].quote.replace('Block F','Block E');
  assert.equal(parentFromReadings(contexts,{readings:ambiguous},rows),null);
  assert.equal(parentFromReadings(contexts,{readings:readings.slice(0,2)},rows),null);
  const noLabel=structuredClone(readings);noLabel[2].quote=noLabel[2].quote.replace('24-2027 ','');
  assert.equal(parentFromReadings(contexts,{readings:noLabel},rows),null);
});
test('do not try to fill a presumed parent when an additional subdivision exists or the EDs are unrelated',()=>{
  const extra=contexts.map(c=>({...c,choices:[...c.choices,{ed:'24-2027C'}]}));
  assert.deepEqual(withParentTargets(extra,frames),frames);
  assert.deepEqual(withParentTargets([contexts[0],{...contexts[1],ed:'24-2028B'}],frames),frames);
});
