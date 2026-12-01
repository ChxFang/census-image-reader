import {addressKey,completeAddress} from './nyc-addresses.js';

export function verifiedSharedReference(contexts) {
  if (contexts.length !== 2) return null;
  const [a,b] = contexts;
  const ref = a.blockEvidence, other = b.blockEvidence;
  if (a.ed === b.ed || String(a.year) !== String(b.year) || a.state !== b.state || a.countyId !== b.countyId ||
      ref?.verifiedParent !== true || other?.verifiedParent !== true || ref.block?.type !== 'Polygon' ||
      !Array.isArray(ref.eds) || ref.eds.length !== 2 || ![a.ed,b.ed].every(ed => ref.eds.includes(ed))) return null;
  if (ref !== other && (!ref.blockGeoid || ref.blockGeoid !== other.blockGeoid ||
      ![a.ed,b.ed].every(ed => other.eds?.includes(ed)))) return null;
  return ref;
}

// The prepared city directory supplies modern positions only for addresses
// already transcribed from a schedule. Several positions for one name need review.
export function preparedAddressIndex(reference) {
  const groups = new Map();
  for (const row of reference?.addressPoints || []) {
    const number = String(row.number || '');
    if (!completeAddress(row.street || '',number) || !Array.isArray(row.point) || row.point.length!==2 ||
        !row.point.every(Number.isFinite) || Math.abs(row.point[0])>180 || Math.abs(row.point[1])>90) continue;
    const key=addressKey(row.street,number);
    if (!groups.has(key)) groups.set(key,[]);
    groups.get(key).push(row);
  }
  const matches = new Map();
  for (const [key,rows] of groups) {
    const rank={point:0,building:1,parcel:2,range:3};
    const eligible=rows.filter(r=>Object.hasOwn(rank,r.precision || 'point'));
    if(!eligible.length)continue;
    const best=eligible.reduce((n,r)=>Math.min(n,rank[r.precision || 'point']),Infinity);
    const chosen=eligible.filter(r=>rank[r.precision || 'point']===best);
    const first=chosen[0], source=first.sourceUrl || reference.addressPointSource;
    if (typeof source!=='string' || !source.startsWith('https://')) continue;
    const coordinates=new Set(chosen.map(r=>r.point.join(',')));
    const bins=new Set(chosen.map(r=>String(r.bin || ''))), bbls=new Set(chosen.map(r=>String(r.bbl || '')));
    const single=coordinates.size===1;
    const building=bins.size===1 && /^[1-5](?!000000$)\d{6}$/.test(String(first.bin));
    const oneParcel=bbls.size===1 && /^\d{10}$/.test(String(first.bbl));
    if (!single && !(best<=1 && building) && !(best===2 && oneParcel)) {
      matches.set(key,{precision:'unlocated',point:null,source,status:'This address has several modern locations; its historical position needs review.'});
      continue;
    }
    const precision=single?first.precision||'point':best<=1?'building':'parcel';
    const notes={point:'Exact modern address point in the documented block.',
      building:'Modern building match; one representative position is shown.',
      parcel:'Modern tax parcel matched to the historical address. The marker represents the parcel.',
      range:'Position interpolated from a modern address range.'};
    matches.set(key,{precision,point:first.point,source,
      bin:building?String(first.bin):'',bbl:bbls.size===1?String(first.bbl||''):'',
      matchedAddress:first.number+' '+first.street,
      status:first.locationNote || first.note || notes[precision]});
  }
  for(const review of reference?.addressReview || []){
    if(!review.note || !review.street || !review.number)continue;
    const source=review.sourceUrl || reference.sources?.find(s=>/Property Address Directory/i.test(s.name||''))?.url ||
      reference.addressPointSource;
    matches.set(addressKey(review.street,review.number),{precision:'unlocated',point:null,source,status:review.note,reviewed:true});
  }
  return matches;
}

const exportKinds = new Set(['shared_partition','documented_block','street_circuit']);

export function exportGeometry(reports,contexts,reference,checks,extraReviews=[]) {
  const features=[];
  const pair=reports.filter(r=>r.kind==='shared_partition' && r.drawn && r.exportable);
  const completePair=!!reference && !!verifiedSharedReference(contexts) && pair.length===2 &&
    contexts.every(c=>pair.some(r=>r.ed===c.ed && ['Polygon','MultiPolygon'].includes(r.geometry?.type)));
  for (const r of reports) {
    if (!r.drawn || !r.exportable || !exportKinds.has(r.kind) || !['Polygon','MultiPolygon'].includes(r.geometry?.type)) continue;
    if (r.kind==='shared_partition' && !completePair)continue;
    const ctx=contexts.find(c=>c.ed===r.ed);
    if (!ctx) continue;
    const records=(r.records || []).map(source => Object.fromEntries(
      ['id','ed','type','page','sheet','line','url','street','houseNumber','locationSource','precision','bbl','bin']
        .filter(key=>source[key]!=null && source[key]!=='').map(key=>[key,source[key]])));
    const block=reference || ctx.blockEvidence;
    const sourceUrls=[...new Set([...records.flatMap(s=>[s.url,s.locationSource]),
      ...(block?.sources || []).map(s=>s.url),block?.sourceUrl].filter(s=>typeof s==='string' && /^https?:\/\//.test(s)))];
    const properties={ed:r.ed,year:Number(ctx.year),state:ctx.state,county:ctx.county||ctx.countyId,
      kind:r.kind,source:r.kind==='shared_partition'?'Verified historical parent and census address records; modern parcel and building geometry':
        r.kind==='documented_block'?'Original ED assignment and geographic block reference':'Original ED description and modern Census street centerlines',
      review:[r.note,...extraReviews].filter(Boolean).join(' '),evidenceIds:r.evidenceIds||[],records,sourceUrls};
    if (r.kind==='shared_partition') {
      properties.topology={...checks};
      properties.parentBlock=block?.blockGeoid || '';
    }
    if(r.kind==='street_circuit'){
      properties.streets=r.streets;
      properties.circuitQuote=r.circuitQuote;
      properties.sourceUrls.push('https://tigerweb.geo.census.gov/arcgis/rest/services/Census2020/tigerWMS_PhysicalFeatures/MapServer');
    }
    features.push({type:'Feature',properties,geometry:r.geometry});
  }
  return features;
}
