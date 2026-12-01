const text = (value, limit = 500) => String(value ?? '').trim().slice(0, limit);
const key = (ed, page) => ed + '/' + page;

function descriptionUrl(page, year) {
  const origin = 'https://nara-' + year + '-census.s3.us-east-2.amazonaws.com/';
  const directory = Number(year) === 1940 ? 'ed-descriptions/' : '1950census-descriptions/';
  return [page.url, page.image].find(url => typeof url === 'string' &&
    url.startsWith(origin + directory) && url.endsWith('.jpg'));
}

function* interleave(groups) {
  const rounds = Math.max(0, ...groups.map(group => group.length));
  for (let i = 0; i < rounds; i++) {
    for (const group of groups) if (i < group.length) yield group[i];
  }
}

// If a source contains thousands of entries, preserve a spread of pages from
// each ED. Within each page, keep the original order and line references.
function byPage(rows) {
  const pages = new Map();
  for (const row of rows) {
    if (!pages.has(row.page)) pages.set(row.page, []);
    pages.get(row.page).push(row);
  }
  return [...interleave([...pages.values()])];
}

export function buildSuggestionEvidence(contexts, addresses = [], reviews = [], sources = new Map(), conflicts = []) {
  const originals = new Set(), records = [], groupedPages = [], groupedAddresses = [], groupedFrames = [];
  const stats = new Map(), selected = new Map(), reviewed = new Map(), verified = new Map();
  for (const [i, ctx] of contexts.entries()) {
    const ed = ctx.ed, source = sources.get(ed) || {}, district = i + 1;
    selected.set(ed, {ctx, district});
    stats.set(ed, {total: ctx.pages.length, checked: new Set(), originalChecks: 0, omittedFrames: 0,
      auditCount: 0, sentAudits: 0, addressCount: 0, sentAddresses: 0, conflictCount: 0, sentConflicts: 0});
    const count = stats.get(ed);
    const checkRows = [], frameRows = [];
    const pageByNumber = new Map(ctx.pages.map(p => [p.number, p]));
    const block = ctx.blockEvidence;
    const ring = block?.block?.coordinates?.[0];
    if (block?.role === 'district' && block.ed === ed && block.block?.type === 'Polygon' && Array.isArray(ring) &&
        ring.length >= 4 && ring.every(p => Array.isArray(p) && p.length >= 2 && p.slice(0,2).every(Number.isFinite)) &&
        ring[0][0]===ring.at(-1)[0] && ring[0][1]===ring.at(-1)[1] && block.sourceUrl) {
      records.push({id:'K' + district, type:'documented_block', ed, evidenceEd:ed, role:'district',
        url:block.sourceUrl, page:Number(block.sourcePage)||1, note:text(block.note ||
          'The project source identifies the entire registered block with this enumeration district.', 1600)});
    }
    const checkedPages = new Map();
    for (const r of reviews.filter(r => r.ed === ed)) {
      const page = Number(r.number ?? r.page);
      if (!pageByNumber.has(page)) continue;
      reviewed.set(key(ed, page), r);
      count.checked.add(page);
      // Keep irregular sheets and uncertainty visible even when they contain no address entry.
      if (r.note || r.observedEd && r.observedEd !== ed || ['blank','non_schedule','partial','uncertain'].includes(r.status)) {
        checkedPages.set(page, {id:'P' + district + '.' + page, type:'schedule_check', ed, page, sheet:text(r.sheet),
          observedEd:text(r.observedEd), url:pageByNumber.get(page).url,
          note:text(['Schedule reading: ' + (r.status || 'status unspecified') + '.', r.note].filter(Boolean).join(' '), 1800)});
      }
    }
    for (const p of ctx.verifiedPages || []) {
      if (p.ed !== ed || !pageByNumber.has(p.page)) continue;
      const scan = pageByNumber.get(p.page);
      verified.set(key(ed, p.page), p);
      count.checked.add(p.page);
      count.originalChecks++;
      const details = p.entries.length + ' written house-number entries on the checked lines.';
      checkedPages.set(p.page, {id:'P' + district + '.' + p.page, type:'schedule_check', ed, page:p.page, sheet:text(p.sheet),
        url:scan.url, note:text([p.complete ? 'Original street and house-number columns checked.' : 'Selected original lines checked.',
          p.streetReading && 'Street margin reads “' + p.streetReading + '”.', details, p.note].filter(Boolean).join(' '), 1800)});
    }
    checkRows.push(...checkedPages.values());
    const description = source.description || {};
    for (const [index,p] of (description.pages || []).entries()) {
      const image = descriptionUrl(p, ctx.year);
      if (!image) continue;
      const parent = p.role === 'parent' || /\bparent ED\b/i.test(p.label || '');
      const role = parent ? 'parent' : 'district';
      const evidenceEd = p.evidenceEd || (parent ? ed.replace(/[a-z]+$/i,'') : ed);
      const region = p.regions?.find(r => r.ed === evidenceEd) || p.regions?.find(r => !r.ed);
      const note = p.evidenceText || (index === 0 && !parent && description.text ?
        'Archive description text: ' + description.text : p.label || 'Original ED description frame.');
      frameRows.push({id:'D' + district + '.' + (index + 1), type:'description', ed, evidenceEd, role,
        page:index + 1, url:image, image, note:text(note, 3800),
        ...(region && {region:{x:region.x,y:region.y,w:region.w,h:region.h}})});
    }
    if (!frameRows.length && description.text) {
      records.push({id:'D' + district + '.0', type:'description', ed, page:1, url:description.url,
        note:text('Archive index text only; no description image supplied. ' + description.text, 3800)});
    }
    const maps = new Set();
    for (const [index,p] of (source.map?.pages || []).entries()) {
      if (!p.evidenceText || !p.url || maps.has(p.url)) continue;
      maps.add(p.url);
      records.push({id:'M' + district + '.' + (index + 1), type:'historical_map_note', ed, page:index + 1,
        evidenceEd:p.evidenceEd || ed, role:p.role || 'district', url:p.url, note:text(p.evidenceText, 2600)});
    }
    groupedFrames.push(frameRows);
    groupedPages.push(checkRows);
    groupedAddresses.push([]);
  }
  for (const frame of interleave(groupedFrames)) {
    if (!originals.has(frame.image) && originals.size === 8) { stats.get(frame.ed).omittedFrames++; continue; }
    originals.add(frame.image);
    records.push(frame);
  }

  for (const a of addresses) {
    const group = selected.get(a.ed);
    if (!group) continue;
    const {ctx, district} = group, count = stats.get(a.ed);
    for (const ref of a.refs?.length ? a.refs : [a]) {
      const page = Number(ref.page ?? a.page);
      if (!Number.isSafeInteger(page) || page < 1 || !ctx.pages.some(p => p.number === page)) continue;
      const lookup = key(a.ed, page), review = reviewed.get(lookup), check = verified.get(lookup);
      const exact = !!ref.verified;
      const note = [ref.note ?? a.note, exact ? 'Checked against the original address columns.' : '',
        a.outsideBlock ? 'Outside the documented historical block; examine the original.' : ''].filter(Boolean).join(' ');
      const row = {id:'R' + district + '.' + ++count.addressCount, type:exact ? 'schedule_check' : 'schedule', ed:a.ed,
        page, sheet:text(ref.sheet || check?.sheet || review?.sheet || a.sheet), line:text(ref.line ?? a.line),
        street:text(a.street), houseNumber:text(a.number ?? a.houseNumber ?? a.house), raw:text(ref.raw ?? a.raw),
        url:ref.url || ctx.pages.find(p => p.number === page)?.url, note:text(note, 1200)};
      const observedEd = ref.observedEd || review?.observedEd;
      if (observedEd) row.observedEd = text(observedEd);
      if (a.outsideBlock) row.outsideBlock = true;
      const confidence = ref.confidence ?? (!a.refs || a.refs.length === 1 ? a.confidence : undefined);
      if (confidence) row.confidence = text(confidence);
      if (['point','building','parcel','range','candidate'].includes(a.precision) && Array.isArray(a.point) && a.point.length === 2 &&
          a.point.every(Number.isFinite) && Math.abs(a.point[0]) <= 180 && Math.abs(a.point[1]) <= 90) {
        Object.assign(row, {point:a.point,precision:a.precision,locationNote:text(a.locationNote),locationSource:text(a.locationSource)});
        if (a.bbl) row.bbl=text(a.bbl);
        if (a.bin) row.bin=text(a.bin);
        if (exact) row.verified=true;
      }
      if (!row.raw && !row.street && !row.houseNumber && !row.note) row.note = 'Address cells were unreadable.';
      groupedAddresses[district - 1].push(row);
    }
  }
  const groupedConflicts = contexts.map(ctx => {
    const count = stats.get(ctx.ed), {district} = selected.get(ctx.ed);
    return conflicts.filter(r => r.ed === ctx.ed).map(r => ({
      id:'Q' + district + '.' + ++count.conflictCount, type:'transcription_conflict', ed:ctx.ed,
      page:r.page, line:text(r.line), street:text(r.street), houseNumber:text(r.number),
      note:text('Quarantined earlier AI reading; exclude from geographic inference. ' + r.reason, 1200),
      url:ctx.pages.find(p => p.number === r.page)?.url
    }));
  });
  const encoder = new TextEncoder();
  let size = encoder.encode(JSON.stringify(records)).length;
  // Reserve room for the coverage records and request envelope.
  function append(row) {
    const bytes = encoder.encode(JSON.stringify(row)).length + 1;
    if (records.length + contexts.length >= 2500 || size + bytes > 475000) return false;
    records.push(row); size += bytes; return true;
  }
  for (const group of groupedPages) for (const r of group) stats.get(r.ed).auditCount++;
  // Alternate categories and EDs so a long set of review notes cannot crowd out all schedule addresses.
  const pools = [interleave(groupedPages), interleave(groupedAddresses.map(byPage)), interleave(groupedConflicts.map(byPage))];
  for (const row of interleave(pools.map(pool => [...pool]))) {
    if (!append(row)) continue;
    const count = stats.get(row.ed);
    if (row.id.startsWith('Q')) count.sentConflicts++;
    else if (row.id.startsWith('P')) count.sentAudits++;
    else count.sentAddresses++;
  }
  for (const [i,ctx] of contexts.entries()) {
    const s = stats.get(ctx.ed);
    const note = [
      s.checked.size + ' of ' + s.total + ' schedule images checked. ' + s.originalChecks + ' have a separate review of the original address columns.',
      s.sentAddresses + ' of ' + s.addressCount + ' address references included. ' + s.sentAudits + ' of ' + s.auditCount + ' page notes included.',
      s.conflictCount && s.sentConflicts + ' of ' + s.conflictCount + ' quarantined earlier AI readings included; exclude these from location evidence.',
      s.omittedFrames && s.omittedFrames + ' additional description frames omitted from this request.',
      s.sentAddresses < s.addressCount && 'Address references sampled across the available pages to fit one request.',
      contexts.length === 1 && 'No comparison district selected.'
    ].filter(Boolean).join(' ');
    records.push({id:'C' + (i+1),type:'coverage',ed:ctx.ed,note});
  }
  return records;
}
