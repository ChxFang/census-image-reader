// A common number or a tight group of addresses alone cannot establish an outer boundary.
function siblingPair(contexts){
  if(contexts.length!==2)return null;
  const [a,b]=contexts;
  if(a.state!==b.state||a.year!==b.year||a.countyId!==b.countyId)return null;
  const base=a.ed.toUpperCase().replace(/[AB]$/,'');
  const ids=[a.ed.toUpperCase(),b.ed.toUpperCase()].sort();
  if(ids.join('|')!==base+'A|'+base+'B')return null;
  if(a.choices.some(c=>c.ed.toUpperCase().replace(/[A-Z]+$/,'')===base&&!ids.includes(c.ed.toUpperCase())&&c.ed.toUpperCase()!==base))return null;
  return {base,ids};
}

// An image indexed under a child can also contain the unsplit parent's row.
// Give the model a separate citation for that possible row, while sending each image once.
export function withParentTargets(contexts,rows){
  const pair=siblingPair(contexts);
  if(!pair||contexts.some(c=>c.blockEvidence)||rows.some(r=>r.role==='parent')||rows.length>2470)return rows;
  const frames=new Set(),targets=[];
  for(const r of rows){
    if(r.type!=='description'||!r.image||frames.has(r.image))continue;
    frames.add(r.image);
    targets.push({id:'parent-'+r.id,type:'description',ed:r.ed,evidenceEd:pair.base,role:'parent',
      page:r.page,url:r.url,image:r.image,note:'Check the full frame for a separately printed row for parent '+pair.base+'. Cite only if that exact unsuffixed row is visible.'});
  }
  return rows.concat(targets);
}

const norm=text=>String(text||'').toLowerCase().replace(/\.(?!\d)/g,'').replace(/\s+/g,' ').trim();
function parseRow(quote,ed,partial){
  const value=norm(quote);
  const label=value.match(/\b\d+-\d+[a-z]*\b/i);
  const tract=value.match(/\btract\s+(\d+[a-z]?(?:\.\d+)?)\b/);
  const block=value.match(/\bblock\s+([a-z\d]+)(?:\s*[-–]?\s*(pt|part)\b)?/);
  if(label?.[0]!==ed.toLowerCase()||!tract||!block||!!block[2]!==partial)return;
  if(/\b(?:except|exclusive|excluding|remainder|diagonal|alley|rear|includes only)\b/.test(value))return;
  const section=value.slice(block.index+block[0].length).split(/\bshow separately\b/)[0].replace(/^\W+|\W+$/g,'');
  const streets=section.split(/\s*,\s*/).map(s=>s.trim());
  if(streets.length!==(partial?2:4)||new Set(streets).size!==streets.length||
     streets.some(s=>!s||!/^[-\p{L}\d '\u2019]+$/u.test(s)||s.length>70||!/(?:\b(?:ave|avenue|st|street|blvd|boulevard|pl|place|rd|road|ln|lane|dr|drive|court|ct|terrace|ter|parkway|pkwy|way)|broadway)$/.test(s)))return;
  return {ed,tract:tract[1],block:block[1],streets};
}

export function parentFromReadings(contexts,result,records){
  const pair=siblingPair(contexts);
  if(!pair||contexts.some(c=>c.blockEvidence))return null;
  const byId=new Map(records.map(r=>[r.id,r])), parsed=new Map();
  for(const reading of result.readings||[]){
    const record=byId.get(reading.evidenceId),ed=reading.ed.toUpperCase();
    if(!record?.image||record.type!=='description'||(record.evidenceEd||record.ed)!==ed)continue;
    if((ed===pair.base)!==(record.role==='parent'))continue;
    const row=parseRow(reading.quote,ed,ed!==pair.base);
    if(!row)continue;
    const prior=parsed.get(ed);
    if(prior&&(prior.tract!==row.tract||prior.block!==row.block||prior.streets.join('|')!==row.streets.join('|')))return null;
    parsed.set(ed,{...row,url:record.url,quote:reading.quote});
  }
  const parent=parsed.get(pair.base),children=pair.ids.map(ed=>parsed.get(ed));
  if(!parent||children.some(r=>!r||r.tract!==parent.tract||r.block!==parent.block))return null;
  const joined=children.flatMap(c=>c.streets).sort();
  if(joined.join('|')!==[...parent.streets].sort().join('|'))return null;
  return {eds:pair.ids,parent,children};
}
