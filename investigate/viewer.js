import {getContext} from './catalog.js';
import {getSources} from './sources.js?v=20261201-3';
import {analyzeAddresses, suggestBoundary, getDefaultEndpoint, getCachedAnalysis, serviceUrl} from './analysis.js?v=20261201-3';
import {renderGenericMap} from './geography.js?v=20261201-3';
import {isManhattan645, loadManhattan645, reviewTranscriptions} from './case-review.js';
import {buildSuggestionEvidence} from './suggestion-evidence.js';

const $ = id => document.getElementById(id);
const color = ['#12656b', '#a33914'];
const precisionText = {point:'Modern address point',building:'Modern building',parcel:'Tax lot',range:'Address range',candidate:'Possible historic lots',unlocated:'Unlocated'};
const labels = {description:'Original ED description (microfilm)',schedule:'Population schedule',map:'Historical ED map'};
const state = {contexts:[],sources:new Map(),addresses:[],reviews:[],pilot:null,tab:'description',page:1,sourceEd:'',selection:null,ref:null,request:0,scanRequest:0,boundary:false,segment:null,job:null,generic:null};
const node = (tag, text, className) => {const n=document.createElement(tag);if(text!=null)n.textContent=text;if(className)n.className=className;return n;};
const button = (text, action, className) => {const e=node('button',text,className);e.type='button';e.addEventListener('click',action);return e;};
const option = (value,label) => {const e=node('option',label);e.value=value;return e;};
const cleanED = ed => String(ed||'').toUpperCase();
const ctxFor = ed => state.contexts.find(c=>cleanED(c.ed)===cleanED(ed));
const currentCtx = () => ctxFor(state.sourceEd) || state.contexts[0];
const addressName = a => [a.number,a.street].filter(Boolean).join(' ') || 'Unclear address';
const shade = ed => state.pilot ? (cleanED(ed).endsWith('A')?color[1]:color[0]) : color[Math.max(0,state.contexts.findIndex(c=>cleanED(c.ed)===cleanED(ed)))%2];

function safeLink(url) {
  if (!url) return null;
  try {
    const link = new URL(url,location.href);
    return ['https:','http:'].includes(link.protocol) ? link.href : null;
  } catch {return null;}
}
function external(label,url) {
  const link=node('a',label);const href=safeLink(url);
  if(href){link.href=href;link.target='_blank';link.rel='noopener noreferrer';} return link;
}
function setStatus(message,kind='info') {
  const status=$('analysis-status');
  status.hidden=!message;status.dataset.kind=kind;status.textContent=message;
}
function recordLabel(r) {
  return [r.page?'Image '+r.page:'Open record',r.sheet?'sheet '+r.sheet:null,r.line?'line '+r.line:null].filter(Boolean).join(' · ');
}

// The same camera keeps the point beneath the mouse stationary while zooming either pane.
function makeViewport(view,stage) {
  let w=1,h=1,z=1,x=0,y=0,base=1,pointer=null,lastW=0,lastH=0,ignoreClick=false;
  const clamp=(v,low,high)=>Math.max(low,Math.min(high,v));
  const layout=()=>{
    const vw=view.clientWidth,vh=view.clientHeight;
    if(!vw||!vh)return;
    const sw=w*base*z,sh=h*base*z;
    x=sw<=vw?(vw-sw)/2:clamp(x,vw-sw,0);
    y=sh<=vh?(vh-sh)/2:clamp(y,vh-sh,0);
    stage.style.transform='translate('+x+'px,'+y+'px) scale('+(base*z)+')';
  };
  function fit(){base=Math.min(view.clientWidth/w,view.clientHeight/h)||1;z=1;x=0;y=0;layout();}
  function size(width,height){w=width||1;h=height||1;stage.style.width=w+'px';stage.style.height=h+'px';fit();}
  function zoom(factor,px=view.clientWidth/2,py=view.clientHeight/2){
    const next=clamp(z*factor,1,18),ratio=next/z;x=px-(px-x)*ratio;y=py-(py-y)*ratio;z=next;layout();
  }
  function focus(rect){if(!rect)return;const [rx,ry,rw,rh]=rect;
    z=clamp(Math.min(view.clientWidth/(w*base*Math.max(.07,rw)*1.12),view.clientHeight/(h*base*Math.max(.09,rh)*1.18)),1,18);
    x=view.clientWidth/2-(rx+rw/2)*w*base*z;y=view.clientHeight/2-(ry+rh/2)*h*base*z;layout();}
  view.addEventListener('wheel',event=>{event.preventDefault();const r=view.getBoundingClientRect();zoom(Math.exp(-Math.sign(event.deltaY)*.16),event.clientX-r.left,event.clientY-r.top);},{passive:false});
  view.addEventListener('pointerdown',e=>{if(e.button!==0||!e.isPrimary)return;pointer={id:e.pointerId,x:e.clientX,y:e.clientY,sx:x,sy:y,moved:false};ignoreClick=false;});
  view.addEventListener('pointermove',e=>{if(!pointer||e.pointerId!==pointer.id)return;
    const dx=e.clientX-pointer.x,dy=e.clientY-pointer.y;
    if(!pointer.moved && Math.hypot(dx,dy)>4){pointer.moved=true;view.setPointerCapture(e.pointerId);view.classList.add('dragging');}
    if(pointer.moved){x=pointer.sx+dx;y=pointer.sy+dy;layout();}
  });
  function finish(){if(pointer?.moved){ignoreClick=true;setTimeout(()=>{ignoreClick=false;},0);}pointer=null;view.classList.remove('dragging');}
  view.addEventListener('pointerup',finish);view.addEventListener('pointercancel',finish);
  view.addEventListener('pointerleave',()=>{if(pointer&&!pointer.moved)finish();});
  view.addEventListener('click',e=>{if(ignoreClick){e.preventDefault();e.stopImmediatePropagation();}},true);
  view.addEventListener('keydown',e=>{if(e.target!==view)return;if(e.key==='+'||e.key==='=')zoom(1.3);else if(e.key==='-')zoom(1/1.3);else if(e.key==='Home')fit();else if(e.key.startsWith('Arrow')){x+=({'ArrowLeft':80,'ArrowRight':-80}[e.key]||0);y+=({'ArrowUp':80,'ArrowDown':-80}[e.key]||0);layout();}else return;e.preventDefault();});
  new ResizeObserver(()=>{const nw=view.clientWidth,nh=view.clientHeight;if(nw&&nh&&(lastW!==nw||lastH!==nh)){lastW=nw;lastH=nh;fit();}}).observe(view);
  return {fit,size,zoom,focus};
}
const scan=makeViewport($('scan'),$('scan-canvas')), mapCam=makeViewport($('map-view'),$('map-canvas'));
let focusBox=null;

function sourceList(ctx){
  if(state.tab==='schedule')return ctx.pages.map((p,i)=>({image:p.image,url:p.url,label:p.label||'Image '+(i+1)}));
  const source=state.sources.get(ctx.ed)?.[state.tab];
  return source?.pages?.length?source.pages:source?[source]:[];
}
function switchTab(tab,opts={}){
  state.tab=tab;state.page=opts.page||1;state.ref=opts.ref||null;
  if(opts.ed&&ctxFor(opts.ed))state.sourceEd=ctxFor(opts.ed).ed;
  $('source-ed').value=state.sourceEd;
  document.querySelectorAll('[data-tab]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.tab===tab)));
  renderScan();
}
function renderScan(){
  const ctx=currentCtx();if(!ctx)return;
  const ticket=++state.scanRequest,list=sourceList(ctx);
  state.page=Math.min(Math.max(state.page,1),Math.max(list.length,1));
  const src=list[state.page-1]||{}, group=state.sources.get(ctx.ed)?.[state.tab];
  $('test-target').textContent='Test one page checks ED '+ctx.ed+', schedule image '+testPage(ctx)+'. Full analysis checks '+state.contexts.reduce((sum,c)=>sum+c.pages.length,0)+' images and reuses completed readings on this device.';
  const image=safeLink(src.image),url=safeLink(src.url||group?.url);
  if(state.caseData&&isManhattan645(ctx))$('test-target').textContent='Test page: ED '+ctx.ed+', schedule image '+testPage(ctx)+'. The checked address columns are available below. To compare a fresh AI reading of this page, select the checkbox.';
  $('page-controls').hidden=list.length<2;
  $('page').replaceChildren(...list.map((p,i)=>option(i+1,(state.tab==='schedule'?'Image ':'Frame ')+(i+1)+' of '+list.length)));
  $('page').value=state.page;
  $('prev-page').disabled=state.page<=1;$('next-page').disabled=state.page>=list.length;
  $('scan-canvas').replaceChildren();$('scan-status').textContent=image?'Loading scan…':'The original image is unavailable here.'+(url?' Use the archive source below.':'');
  $('original').hidden=!url;if(url)$('original').href=url;
  const scope=src.scope||group?.scope;
  const cap=[src.label||labels[state.tab],state.ref?.sheet?'sheet '+state.ref.sheet:null,state.ref?.line?'line '+state.ref.line:null,scope==='county'?'County map sheet':scope==='city'?'City map sheet':null].filter(Boolean).join(' · ');
  $('scan-caption').textContent=cap;$('focus-entry').hidden=true;focusBox=null;
  for(const id of ['scan-fit','scan-in','scan-out'])$(id).disabled=!image;
  if(!image)return;
  const img=node('img');img.alt=cap;img.draggable=false;
  img.onload=()=>{
    if(ticket!==state.scanRequest)return;
    $('scan-status').textContent='';const canvas=$('scan-canvas');canvas.replaceChildren(img);scan.size(img.naturalWidth,img.naturalHeight);
    let regs=src.regions||[];
    if(state.tab==='description'){
      for(const c of state.contexts){
        const same=state.sources.get(c.ed)?.description;
        const page=[...(same?.pages||[]),same].find(v=>v?.image&&safeLink(v.image)===image);
        if(page?.regions)regs=regs.concat(page.regions);
      }
    }
    const drawn=new Set();let selected=null;let union=null;
  function mark(box,type,ed){
      if(!Array.isArray(box)||box.length!==4||!box.every(Number.isFinite)||!(box[2]>0&&box[3]>0))return;
      const id=box.join(',')+' '+ed;if(drawn.has(id))return;drawn.add(id);
      const h=node('div',null,'highlight '+type);const [x,y,w,hgt]=box;
      Object.assign(h.style,{left:x*100+'%',top:y*100+'%',width:w*100+'%',height:hgt*100+'%'});canvas.append(h);
      const bounds=[x,y,x+w,y+hgt];union=union?[Math.min(union[0],x),Math.min(union[1],y),Math.max(union[2],x+w),Math.max(union[3],y+hgt)]:bounds;
      if(cleanED(ed)===cleanED(ctx.ed))selected=box;
    }
    if(state.tab==='description')for(const r of regs){if(!r.ed||ctxFor(r.ed))mark([r.x,r.y,r.w,r.h],shade(r.ed)===color[1]?'a':'b',r.ed);}
    if(state.tab==='schedule'&&state.ref?.rowBox)mark(state.ref.rowBox,'row',ctx.ed);
    focusBox=state.ref?.rowBox || (union?[union[0],union[1],union[2]-union[0],union[3]-union[1]]:selected);
    $('focus-entry').hidden=!focusBox;$('focus-entry').textContent=state.tab==='schedule'?'Focus row':'Focus entry';
    if(focusBox)scan.focus(focusBox);
  };
  img.onerror=()=>{if(ticket===state.scanRequest)$('scan-status').textContent='The image could not load.'+(url?' Open the archive source below to inspect it.':'');};
  img.src=image;
}

const SVG='http://www.w3.org/2000/svg';
function sv(tag,attrs={},value){const n=document.createElementNS(SVG,tag);for(const [k,v] of Object.entries(attrs))n.setAttribute(k,v);if(value!=null)n.textContent=value;return n;}
function renderBlock(reset=true){
  const c=state.pilot, m=c.map, width=960,height=550;
  const verts=m.block.type==='Polygon'?m.block.coordinates.flat():m.block.coordinates.flat(2);
  const xs=verts.map(v=>v[0]),ys=verts.map(v=>v[1]);const x0=Math.min(...xs),x1=Math.max(...xs),y0=Math.min(...ys),y1=Math.max(...ys);
  const ratio=Math.cos(c.center[1]*Math.PI/180);
  const scale=Math.min((width-130)/((x1-x0)*ratio),(height-140)/(y1-y0));
  const xy=([lon,lat])=>[(lon-(x0+x1)/2)*ratio*scale+width/2,((y0+y1)/2-lat)*scale+height/2];
  const path=g=>{
    if(!g)return '';
    const rings=g.type==='Polygon'?g.coordinates:g.type==='MultiPolygon'?g.coordinates.flat():g.type==='MultiLineString'?g.coordinates:[g.coordinates];
    return rings.map(r=>r.map((p,i)=>(i?'L':'M')+xy(p).map(n=>n.toFixed(2)).join(' ')).join(' ')+(g.type.includes('Polygon')?' Z':'')).join(' ');
  };
  const svg=sv('svg',{viewBox:'0 0 '+width+' '+height,role:'group','aria-label':'Tax lots, buildings and census address evidence'});
  const defs=sv('defs'),pattern=sv('pattern',{id:'hatch',width:7,height:7,patternUnits:'userSpaceOnUse'});pattern.append(sv('path',{d:'M-2 2 L2 -2 M0 7 L7 0 M5 9 L9 5',stroke:'#446269','stroke-width':1.4}));defs.append(pattern);svg.append(defs);
  const shape=(geom,attr)=>{const p=sv('path',{d:path(geom),'fill-rule':'evenodd',...attr});svg.append(p);return p;};
  shape(m.block,{fill:'#f0efe8',stroke:'#778177','stroke-width':1.3});
  const lotColors=new Map();for(const a of state.addresses.filter(q=>q.precision==='point'||q.precision==='parcel'))for(const l of a.lotIds||[])lotColors.set(l,shade(a.ed));
  for(const [i,lot] of m.lots.entries())shape(lot,{fill:lotColors.get(m.lotIds?.[i])||'#efeee8','fill-opacity':lotColors.has(m.lotIds?.[i]) ? .28 : 1,stroke:'#a4aaa0','stroke-width':.75});
  for(const building of m.buildings)shape(building,{fill:'#485950','fill-opacity':.09,stroke:'#99a39b','stroke-width':.68});
  const ambiguous=state.addresses.find(a=>a.precision==='candidate');
  if(ambiguous)for(const lot of m.candidateLots||[]){
    const patch=shape(lot,{fill:'url(#hatch)',stroke:state.selection?.id===ambiguous.id?'#69328e':'#677570','stroke-width':state.selection?.id===ambiguous.id?2.5:1});
    patch.style.cursor='pointer';patch.append(sv('title',{},addressName(ambiguous)+' · possible lot'));patch.addEventListener('click',()=>selectAddress(ambiguous,ambiguous.refs[0]));
  }
  const label=(value,at,rotation=0,attr={})=>{const [x,y]=at;svg.append(sv('text',{x,y,transform:'rotate('+rotation+' '+x+' '+y+')','text-anchor':'middle','dominant-baseline':'middle','font-family':'Segoe UI, sans-serif','font-size':16,'font-weight':650,fill:'#46564d',stroke:'#fcfbf7','stroke-width':5,'stroke-linejoin':'round','paint-order':'stroke',...attr},value));};
  for(const road of m.roads){const [ax,ay]=xy(road.from),[bx,by]=xy(road.to);let angle=Math.atan2(by-ay,bx-ax)*180/Math.PI;while(angle>90)angle-=180;while(angle< -90)angle+=180;
    const mid=[(ax+bx)/2,(ay+by)/2];if(angle< -65||angle>65)mid[0]+=mid[0]>width/2?12:-12;label(road.name,mid,angle);}
  if(ambiguous&&m.candidateLots?.length){
    const v=m.candidateLots.flatMap(g=>g.type==='Polygon'?g.coordinates.flat():g.coordinates.flat(2)).map(xy);
    const x=v.reduce((a,p)=>a+p[0],0)/v.length,y=v.reduce((a,p)=>a+p[1],0)/v.length,ink=shade(ambiguous.ed);
    svg.append(sv('line',{x1:51,y1:y-2,x2:x,y2:y,stroke:ink,opacity:.55,'stroke-width':1}));
    const link=sv('text',{x:24,y:y+3,'font-size':15,'font-weight':700,fill:ink,tabindex:0,role:'button','aria-label':addressName(ambiguous)+' · two candidate lots'},ambiguous.number+'*');
    link.style.cursor='pointer';const act=()=>selectAddress(ambiguous,ambiguous.refs[0]);link.addEventListener('click',act);link.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();act();}});svg.append(link);
  }
  if(state.boundary)for(const [i,s] of c.boundary.segments.entries()){
    shape(s.geometry,{fill:'none',stroke:'white','stroke-width':5});
    shape(s.geometry,{fill:'none',stroke:state.segment===i?'#69328e':'#302137','stroke-width':state.segment===i?3.6:2.6,'stroke-dasharray':'8 5'});
    const hit=shape(s.geometry,{fill:'none',stroke:'transparent','stroke-width':14,role:'button',tabindex:0,'aria-label':'Inspect candidate boundary segment '+(i+1)});
    hit.style.cursor='pointer';const act=()=>{state.segment=i;renderBlock(false);showPilotBoundary();};hit.addEventListener('click',act);hit.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();act();}});
  }
  const marked=state.addresses.filter(a=>a.point);const north=marked.filter(a=>a.street.toLowerCase().includes('mark')).sort((a,b)=>a.point[0]-b.point[0]);
  const south=marked.filter(a=>a.street.toLowerCase().includes('prospect')).sort((a,b)=>a.point[0]-b.point[0]);
  const west=marked.filter(a=>!north.includes(a)&&!south.includes(a)).sort((a,b)=>b.point[1]-a.point[1]);
  const groupColor=shade;
  for(const a of marked){
    const [x,y]=xy(a.point);let tx,ty,rot=0;
    const i=north.indexOf(a),j=south.indexOf(a);
    if(i>=0){tx=116+i*720/Math.max(1,north.length-1);ty=35;rot=-39;}
    else if(j>=0){tx=175+j*625/Math.max(1,south.length-1);ty=height-28;}
    else {tx=38;ty=height*.32+west.indexOf(a)*52;}
    const ink=groupColor(a.ed);
    svg.append(sv('line',{x1:x,y1:y,x2:tx,y2:ty+(ty<y?8:-8),stroke:ink,opacity:.42,'stroke-width':1}));
    const g=sv('g',{role:'button',tabindex:0,'aria-label':addressName(a)+', ED '+a.ed});g.style.cursor='pointer';g.append(sv('title',{},addressName(a)+' · '+precisionText[a.precision]));
    g.append(sv('circle',{cx:x,cy:y,r:10,fill:'transparent'}));
    if(state.selection?.id===a.id)g.append(sv('circle',{cx:x,cy:y,r:9,stroke:'#492462','stroke-width':2.5,fill:'#fff2b4'}));
    if(a.precision==='parcel')g.append(sv('rect',{x:x-3.5,y:y-3.5,width:7,height:7,fill:'white',stroke:ink,'stroke-width':1.7}));
    else if(a.precision==='range')g.append(sv('path',{d:'M'+x+' '+(y-4.8)+'l4.5 8h-9z',fill:'white',stroke:ink,'stroke-width':1.5}));
    else g.append(sv('circle',{cx:x,cy:y,r:3.8,fill:ink}));
    g.append(sv('text',{x:tx,y:ty,transform:'rotate('+rot+' '+tx+' '+ty+')','text-anchor':'middle','dominant-baseline':'central','font-size':15,'font-weight':700,fill:ink},a.number));
    const act=()=>selectAddress(a,a.refs[0]);g.addEventListener('click',act);g.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();act();}});svg.append(g);
  }
  svg.append(sv('path',{d:'M929 51v-23m-4 10 4-10 4 10',fill:'none',stroke:'#46564d','stroke-width':2}));label('N',[929,18],0,{'font-size':13});
  $('map-canvas').replaceChildren(svg);if(reset)mapCam.size(width,height);
}
function showPilotBoundary(){
  const box=$('boundary-info');box.hidden=!state.boundary;box.replaceChildren();if(!state.boundary)return;
  box.append(node('h3','Candidate boundary · review required'),node('p',state.pilot.boundary.note));
  const list=node('ul');
  for(const [i,s] of state.pilot.boundary.segments.entries()){
    const li=node('li');li.append(button('Segment '+(i+1),()=>{state.segment=i;renderBlock(false);showPilotBoundary();}),document.createTextNode(' '+s.note));
    if(state.segment===i)for(const id of s.addressIds){const a=state.addresses.find(v=>v.id===id);if(a)li.append(document.createTextNode(' '),button(addressName(a),()=>selectAddress(a,a.refs[0])));}
    list.append(li);
  }
  box.append(list);
}
function setupMap(){
  state.generic?.destroy();state.generic=null;
  $('generic-map').replaceChildren();$('generic-map').hidden=!!state.pilot;$('pilot-map').hidden=!state.pilot;
  $('boundary-info').replaceChildren();$('boundary-info').hidden=true;
  if(!state.pilot){state.generic=renderGenericMap($('generic-map'),{contexts:state.contexts,addresses:state.addresses,onSelect:a=>selectAddress(a,a.refs?.[0]),onLocated:results=>{
    for(const r of results){
      if(!r.address)continue;
      Object.assign(r.address,{point:r.point||null,precision:r.point?r.precision||'range':'unlocated',locationSource:r.source||'',
        outsideBlock:!!r.outsideBlock,locationNote:[r.matchedAddress,r.status,r.outsideBlock?'Outside the documented historical block.':''].filter(Boolean).join('. ')});
    }
    renderTable();
  }});return;}
  $('color-key').replaceChildren(...state.contexts.map(c=>{const key=node('span',null,'key'),swatch=node('i');swatch.style.background=shade(c.ed);key.append(swatch,document.createTextNode(c.ed));return key;}));
  $('precision-key').replaceChildren(...[['●','Address point'],['□','Lot'],['△','Address range'],['▧','Possible historic lots']].map(([symbol,text])=>{const e=node('span');e.append(node('b',symbol),document.createTextNode(text));return e;}));
  $('google').href='https://www.google.com/maps/search/?api=1&query='+encodeURIComponent([...state.pilot.center].reverse().join(','));
  $('map-where').textContent='Tract 347 · Block C, Brooklyn';renderBlock();showPilotBoundary();
}

function normalAddress(a,i){
  const ctx=ctxFor(a.ed)||state.contexts[0],ed=ctx.ed,number=a.number??a.house??a.houseNumber??'',street=a.street||'';
  const refs=(a.refs?.length?a.refs:[a]).map(r=>{
    const num=Number(r.page||r.numberIndex)||1;
    const p=ctx.pages.find(q=>q.number===num)||ctx.pages[num-1]||{};
    return {...r,ed,page:num,sheet:r.sheet||a.sheet||'',line:r.line,url:r.url||p.url,imageUrl:r.imageUrl||p.image};
  });
  return {...a,id:a.id||[ed,street,number,i].join('/'),ed,street,number,house:number,houseNumber:number,refs,page:refs[0].page,line:refs[0].line,precision:a.precision||'unlocated'};
}
function groupAddresses(input){
  const grouped=new Map();
  for(const [i,raw] of input.entries()){
    const a=normalAddress(raw,i);
    const complete=a.number&&a.street&&!String(a.street+a.number).includes('?');
    const key=a.ed+'|'+a.street.toLowerCase().trim()+'|'+String(a.number).toLowerCase().trim()+(complete?'':'|'+i);
    if(grouped.has(key)){grouped.get(key).refs.push(...a.refs);}
    else grouped.set(key,a);
  }
  return [...grouped.values()];
}
function selectAddress(a,ref){
  state.selection=a;
  if(ref){switchTab('schedule',{ed:a.ed,page:ref.page,ref});}
  if(state.pilot)renderBlock(false);else state.generic?.select(a);
  const box=$('selection');box.hidden=false;box.replaceChildren(node('h3',addressName(a)+' · ED '+a.ed));
  box.append(node('p',[precisionText[a.precision]||a.precision,a.locationNote||a.note].filter(Boolean).join('. ')));
  if(ref?.note&&ref.note!==a.locationNote)box.append(node('p',ref.note));
  const refs=node('div',null,'controls');
  for(const r of a.refs)refs.append(button(recordLabel(r),()=>selectAddress(a,r),'record-link'));
  box.append(refs);
  renderTable();
  const rect=$('scan').getBoundingClientRect();
  if(rect.bottom<innerHeight*.35||rect.top>innerHeight*.75)$('archive-heading').scrollIntoView({block:'start'});
}
function renderTable(){
  const query=$('search').value.trim().toLowerCase(),rows=[];
  for(const a of state.addresses){
    if(query&&!([a.number,a.street,a.ed].join(' ').toLowerCase().includes(query)))continue;
    const tr=node('tr');tr.dataset.active=String(a.id===state.selection?.id);
    const name=node('td');name.append(button(addressName(a),()=>selectAddress(a,a.refs[0]),'address-link'));
    const evidence=node('td',precisionText[a.precision]||a.precision);if(a.precision==='unlocated'&&a.note)evidence.title=a.note;
    const record=node('td'),first=a.refs[0];record.append(button(recordLabel(first),()=>selectAddress(a,first),'record-link'));
    if(a.refs.length>1)record.append(document.createTextNode(' · '+a.refs.length+' entries'));
    tr.append(name,node('td',a.ed),evidence,record);rows.push(tr);
  }
  if(!rows.length){const tr=node('tr'),td=node('td',query?'No addresses match this search.':'Open Analyze addresses to read the schedules for this district.');td.colSpan=4;tr.append(td);rows.push(tr);}
  $('evidence-body').replaceChildren(...rows);
}
function reviewMap(){return new Map(state.reviews.map(p=>[cleanED(p.ed)+'/'+(p.number||p.page),p]));}
function reviewed(status){return ['reviewed','read','blank','non_schedule'].includes(status);}
function renderPages(){
  const audits=reviewMap(),list=$('page-list');list.replaceChildren();let total=0,completed=0,flagged=0;
  for(const c of state.contexts)for(const [i,pg] of c.pages.entries()){
    const n=pg.number||i+1,p=audits.get(cleanED(c.ed)+'/'+n);
    total++;if(reviewed(p?.status))completed++;else if(p?.status&&p.status!=='pending')flagged++;
    const item=node('div'),status=p?.status?.replaceAll('_',' ')||'Pending';
    item.append(button(c.ed+' · Image '+n,()=>switchTab('schedule',{ed:c.ed,page:n}),'record-link'),node('span',[p?.sheet?'Sheet '+p.sheet:'',status,p?.note].filter(Boolean).join(' · ')));list.append(item);
  }
  $('coverage').textContent=completed+' of '+total+' images checked · '+state.addresses.length+' distinct address entries'+(flagged?' · '+flagged+' need review':'')+(state.pilot?' · Curated Brooklyn case':'');
  if(state.caseData){
    const counts=state.contexts.filter(isManhattan645).map(c=>c.ed+': '+state.addresses.filter(a=>a.ed===c.ed).length);
    $('coverage').textContent+=' · '+counts.join(', ');
  }
}
function renderSources(){
  const list=$('sources'),seen=new Set();list.replaceChildren();
  function add(label,url){const href=safeLink(url);if(!href||seen.has(href))return;seen.add(href);const li=node('li');li.append(external(label,href));list.append(li);}
  for(const c of state.contexts){
    for(const key of ['description','map']){const item=state.sources.get(c.ed)?.[key];if(item)add((item.label||labels[key])+' · '+c.ed,item.url);}
    if(c.pages.length)add('Population schedules · '+c.ed,c.pages[0].url);
  }
  for(const s of state.pilot?.sources||[])add(s.name,s.url);
  for(const s of state.caseData?.blockEvidence?.sources||[])add(s.name,s.url);
}
function setAnalysisOpen(open){
  $('analysis').hidden=!open;$('show-analysis').setAttribute('aria-expanded',String(open));$('show-analysis').textContent=open?'Close analysis options':'Analyze addresses';
}
function apiMode(){return document.querySelector('input[name=mode]:checked').value;}
function testPage(ctx){
  if(state.tab==='schedule')return state.page;
  if(state.pilot&&cleanED(ctx.ed).endsWith('A')&&!new URLSearchParams(location.search).has('page'))return 3;
  return ctx.selectedPage||1;
}
function updateMode(){
  const own=apiMode()==='personal';$('credential-label').textContent=own?'Personal OpenAI API key':'Project access code';
  $('credential').required=true;$('credential').value='';
  $('api-notice').textContent=own?'The selected analysis service receives your key for this request and sends the selected census images to OpenAI. Your OpenAI account is billed. Only use a service you trust.':'New analysis uses the selected service’s project account. A team access code is required. Browsing saved evidence uses no AI credits.';
}
function showTestResult(result,caption){
  const box=$('test-result');box.hidden=false;box.replaceChildren(node('h3',caption));
  const rows=result.addresses||[];
  box.append(node('p',rows.length?rows.length+' address entries. Select an entry to inspect the original image.':caption==='Reading checked against the original'?'The checked address columns have no new written house number on this page.':'No addresses were returned. Check the original image and page status.'));
  const list=node('ul');
  for(const [i,raw] of rows.entries()){const a=normalAddress(raw,i),r=a.refs[0],li=node('li');li.append(button(addressName(a)+' · '+recordLabel(r),()=>{switchTab('schedule',{ed:a.ed,page:r.page,ref:r});$('archive-heading').scrollIntoView({block:'nearest'});},'record-link'));if(a.note)li.append(document.createTextNode(' '+a.note));list.append(li);}
  for(const p of result.pages||[])if(p.note)list.append(node('li',(p.sheet||'Image '+(p.number||p.page))+' · '+p.note));
  box.append(list);
}
function applyAnalysis(result){
  setReadings(result);
  state.selection=null;$('selection').hidden=true;
  renderPages();renderTable();setupMap();
}
function setReadings(result){
  const merged=state.caseData?reviewTranscriptions(state.contexts,result,state.caseData):result;
  state.addresses=groupAddresses(merged?.addresses||[]);state.reviews=merged?.pages||[];
  const conflicts=merged?.conflicts||[],panel=$('previous-readings');
  state.conflicts=conflicts;
  panel.hidden=!conflicts.length;panel.open=false;
  panel.querySelector('summary').textContent='Previous AI readings to check ('+conflicts.length+')';
  panel.querySelector('ul').replaceChildren(...conflicts.map(r=>{
    const li=node('li');
    li.append(button(r.ed+' · '+recordLabel(r),()=>openRecord('schedule',r)),document.createTextNode(' '+addressName(r)+' — '+r.reason));
    return li;
  }));
}
function openRecord(tab,r){
  switchTab(tab,{ed:r.ed,page:r.page||1,ref:tab==='schedule'?r:null});
  $('archive-heading').scrollIntoView({block:'nearest'});
}
function renderCaseEvidence(){
  const box=$('case-evidence');box.replaceChildren();box.hidden=!state.caseData;
  if(box.hidden)return;
  box.append(node('h3','Tract 40 · Block D, Manhattan'));
  for(const c of state.contexts.filter(isManhattan645)){
    const a=c.ed.toUpperCase().endsWith('A');
    const p=node('p');
    p.append(node('strong',c.ed+' · '),document.createTextNode(a?'Second Avenue and East 11th Street. The description lists the apartments at 170 Second Avenue separately. ':'First Avenue and East 10th Street. On sheet 1A, line 1, the enumerator entered 201 East 10th Street. '),
      button('Read description',()=>openRecord('description',{ed:c.ed,page:1}),'record-link'));
    if(!a)p.append(document.createTextNode(' · '),button('Read sheet 1A, line 1',()=>{
      const entry=state.addresses.find(item=>item.ed===c.ed&&item.number==='201'&&item.street==='East 10th Street');
      const firstLine=entry?.refs.find(r=>r.page===1&&r.line==='1');
      openRecord('schedule',firstLine||{ed:c.ed,page:1,sheet:'1A',line:'1'});
    },'record-link'));
    box.append(p);
  }
  const ed=state.contexts.find(isManhattan645).ed,p=node('p','The parent map shows one block. The records establish the street faces. The interior division between the buildings is unresolved. ');
  p.append(button('View the 1940 block map',()=>openRecord('map',{ed,page:1}),'record-link'));box.append(p);
  const atlas=state.caseData.blockEvidence.sources.find(s=>/Bromley/i.test(s.name));
  if(atlas){const lots=node('p');lots.append(external('Inspect the 1930 lots and buildings on Bromley plate 29',atlas.url));box.append(lots);}
  box.append(button('Ask AI about this boundary',openSuggestionForm,'secondary'));
}
function evidenceForSuggestion(){
  return buildSuggestionEvidence(state.contexts,state.addresses,state.reviews,state.sources,state.conflicts||[]);
}
function displaySuggestion(result,rows){
  state.generic?.clearCandidates?.();
  const box=$('boundary-info');box.hidden=false;
  box.replaceChildren(node('h3',result.segments?.length?'Candidate boundary · review required':'Boundary evidence'),node('p',result.assessment||'Review the cited evidence.'));
  function cite(item,id){
    const r=rows.find(row=>row.id===id);if(!r)return;
    const tab=r.type==='description'?'description':r.type==='historical_map_note'?'map':'schedule';
    const label=tab==='description'?'ED description · '+r.ed+' · frame '+r.page:tab==='map'?'Historical map · '+r.ed:r.type==='coverage'?'Page review · '+r.ed:r.ed+' · '+recordLabel(r);
    item.append(document.createTextNode(' '),button(label,()=>{
      if(r.type==='coverage'){const pages=$('page-list').parentElement;pages.open=true;pages.scrollIntoView({block:'nearest'});}
      else openRecord(tab,r);
    },'record-link'));
  }
  for(const reading of result.readings||[]){
    const p=node('p',(reading.ed?reading.ed+' · ':'')+reading.quote);cite(p,reading.evidenceId);box.append(p);
  }
  for(const observation of result.observations||[]){
    const p=node('p',observation.description);for(const id of observation.evidenceIds||[])cite(p,id);box.append(p);
  }
  const list=node('ul');
  for(const s of result.segments||[]){
    const li=node('li',s.description+(s.confidence?' ('+s.confidence+')':''));li.tabIndex=-1;
    for(const id of s.evidenceIds||[])cite(li,id);
    if(s.street&&s.fromStreet&&s.toStreet&&state.generic?.showCandidate){
      const note=node('span');note.setAttribute('role','status');
      const show=button('Show candidate on map',async()=>{
        const map=state.generic;show.disabled=true;note.textContent=' Checking the named intersections…';
        try{
          const review=()=>{li.focus({preventScroll:true});li.scrollIntoView({block:'nearest'});};
          const outcome=await map.showCandidate(s,review);
          if(map!==state.generic)return;
          note.textContent=' '+outcome.note;
          if(outcome.drawn){show.textContent='Candidate shown on map';$('map-heading').scrollIntoView({block:'nearest'});}
          else show.disabled=false;
        }catch{show.disabled=false;note.textContent=' The road segment could not be verified. The source citations remain available.';}
      });
      li.append(document.createTextNode(' '),show,note);
    }
    list.append(li);
  }
  box.append(list);for(const issue of result.unresolved||[])box.append(node('p',issue));
  box.scrollIntoView({block:'nearest'});
}
async function submitAI(event){
  event.preventDefault();if(state.job)return;
    const submitter=event.submitter||$('test-one'),action=submitter.value;
    const endpoint=$('endpoint'),credential=$('credential');
    for(const field of [endpoint,credential])field.removeAttribute('aria-invalid');
    endpoint.value=endpoint.value.trim()||getDefaultEndpoint();
    const opt={mode:apiMode(),endpoint:endpoint.value,key:credential.value.trim()};
    function invalid(field,message){
      setStatus(message,'error');field.setAttribute('aria-invalid','true');
      field.setAttribute('aria-describedby','analysis-status');field.focus();
    }
    try {serviceUrl(opt.endpoint,'/analyze-page');}
    catch(err){invalid(endpoint,err.message);return;}
  const controller=new AbortController();state.job=controller;
  const ticket=state.request;$('cancel').hidden=false;
    const originalLabel=submitter.textContent,started=Date.now();
    const runningLabel=action==='suggest'?'Reviewing evidence':action==='test'?'Reading image':'Reading schedules';
    submitter.textContent=runningLabel+'…';
    const timer=setInterval(()=>{submitter.textContent=runningLabel+'… '+Math.floor((Date.now()-started)/1000)+' s';},1000);
    $('test-result').hidden=true;
  for(const id of ['run','test-one','run-suggest','suggest','show-analysis','compare','source-ed'])$(id).disabled=true;
  try{
    if(action==='suggest'){
      setStatus('Comparing the original descriptions and available address matches.');
      if(state.generic?.whenLocated)await Promise.race([state.generic.whenLocated(),new Promise(resolve=>setTimeout(resolve,3000))]);
      controller.signal.throwIfAborted();
      const evidence=evidenceForSuggestion();
      if(!evidence.some(r=>r.type!=='coverage'))throw new Error('Open an original description or read schedule pages first.');
      setStatus('Comparing the available evidence…');
      const question=$('question').value.trim()||'Which ED boundary segments can the supplied records support? Identify conflicts and uncertain locations.';
      const result=await suggestBoundary({...opt,context:state.contexts[0],districts:state.contexts.map(c=>c.ed),evidence,question,signal:controller.signal});
      if(ticket===state.request){displaySuggestion(result,evidence);setStatus('Suggestion ready. Open each cited record to check it.');}return;
    }
    const one=action==='test';let contexts=state.contexts;
    if(one){
      const c=currentCtx(),n=testPage(c);
      const page=c.pages.find(p=>p.number===n)||c.pages[n-1];if(!page)throw new Error('No schedule image is available for this test.');
      switchTab('schedule',{ed:c.ed,page:n});contexts=[{...c,pages:[page]}];
    }
    setStatus(one?'Reading the selected schedule image…':'Reading the selected districts…');
    const forceRead=one&&$('fresh-page').checked;
    if(!forceRead&&state.caseData){
      const checked=new Map(state.caseData.verifiedPages.filter(p=>p.complete).map(p=>[p.ed+'/'+p.page,p]));
      if(one){
        const c=contexts[0],page=checked.get(c.ed+'/'+c.pages[0].number);
        if(page){
          const entries=page.entries.map(r=>({...r,ed:page.ed,page:page.page,sheet:page.sheet}));
          showTestResult({addresses:entries,pages:[page]},'Reading checked against the original');
        }
      }
      contexts=contexts.map(c=>({...c,pages:c.pages.filter(p=>!checked.has(c.ed+'/'+p.number))})).filter(c=>c.pages.length);
      if(!contexts.length){setStatus('Showing the checked address columns. No new AI request was sent.');return;}
    }
    const result=await analyzeAddresses({...opt,contexts,forceRead,signal:controller.signal,onProgress:progress=>{if(ticket===state.request)setStatus([progress.message,progress.total?progress.done+' / '+progress.total:null].filter(Boolean).join(' · '));}});
    if(ticket!==state.request)return;
    if(one||state.pilot){
      showTestResult(result,one?'AI page reading':'AI reading of selected schedules');
      if(one&&state.caseData&&reviewTranscriptions(state.contexts,result,state.caseData).conflicts.length){
        $('test-result').append(node('p','This AI reading conflicts with the original address columns. The map uses the checked reading. See Previous AI readings to check for the individual entries.'));
      }
    }
    if(!state.pilot)applyAnalysis((await getCachedAnalysis(state.contexts))||result);
      setStatus(result.cachedPages===result.pages.length?'Opened the saved reading. No new AI request was sent.':'Analysis finished. Review the readings against the original records.');
  }catch(err){
    if(ticket!==state.request)return;
      const canceled=controller.signal.aborted;
      if(err?.field==='credential'&&!canceled)invalid(credential,err.message);
      else setStatus(canceled?'Analysis canceled. Completed page readings are kept on this device.':(err?.message||'The analysis service could not complete the request.'),canceled?'info':'error');
    if(!state.pilot){const partial=await getCachedAnalysis(state.contexts).catch(()=>null);if(partial?.pages?.length&&ticket===state.request)applyAnalysis(partial);}
  }finally{
      clearInterval(timer);submitter.textContent=originalLabel;
      if(state.job===controller){state.job=null;$('cancel').hidden=true;$('credential').value='';for(const id of ['run','test-one','run-suggest','suggest','show-analysis','compare','source-ed'])$(id).disabled=false;}
  }
}

function comparisonId(c){
  const p=new URLSearchParams(location.search);if(p.has('compare'))return p.get('compare');
  if(state.pilot)return state.pilot.eds.find(ed=>cleanED(ed)!==cleanED(c.ed));
  const suffix=/^(.*\d)([AB])$/.exec(cleanED(c.ed));
  return suffix?suffix[1]+(suffix[2]==='A'?'B':'A'):'';
}
async function load(){
  const ticket=++state.request;state.job?.abort();state.generic?.destroy();state.generic=null;
  const p=new URLSearchParams(location.search),c=await getContext(p);
  if(ticket!==state.request)return;
  state.pilot=null;state.caseData=null;state.conflicts=[];
  const known=c.year==1940&&String(c.state).toLowerCase()==='ny'&&['24-2013A','24-2013B'].includes(cleanED(c.ed));
  if(known){const res=await fetch('./pilot/brooklyn.json');if(!res.ok)throw new Error('The prepared Brooklyn evidence could not be loaded.');const pilot=await res.json();if(ticket!==state.request)return;state.pilot=pilot;}
  let comparison=comparisonId(c),other=(c.choices||[]).find(o=>cleanED(o.ed)===cleanED(comparison)&&cleanED(o.ed)!==cleanED(c.ed));
  const newContexts=[c];if(other){const url=new URL(other.url,location.href),peer=await getContext(url.searchParams);if(ticket!==state.request)return;newContexts.push(peer);}
  state.contexts=newContexts;
  if(newContexts.some(isManhattan645)){
    const caseData=await loadManhattan645();if(ticket!==state.request)return;
    state.caseData=caseData;
    for(const ctx of newContexts.filter(isManhattan645)){
      ctx.blockEvidence=caseData.blockEvidence;
      ctx.verifiedPages=caseData.verifiedPages.filter(p=>p.ed===ctx.ed);
    }
  }
  if(state.pilot&&other&&!state.pilot.eds.includes(cleanED(other.ed)))state.pilot=null;
  const all=state.contexts.slice();state.sources=new Map();state.sourceEd=c.ed;state.selection=null;state.ref=null;state.boundary=false;state.segment=null;state.addresses=[];state.reviews=[];
  $('archive-heading').textContent='Original records';$('reader').href=c.readerUrl;$('identity').textContent=c.year+' · '+[c.county,c.stateName||String(c.state).toUpperCase()].filter(Boolean).join(', ')+' · ED '+all.map(t=>t.ed).join(' and ');
  $('compare').replaceChildren(option('','Single district'),...(c.choices||[]).filter(o=>cleanED(o.ed)!==cleanED(c.ed)).map(o=>option(o.ed,'ED '+o.ed)));
  $('compare').value=other?.ed||'';$('compare').parentElement.hidden=$('compare').options.length<=1;
  $('source-ed').replaceChildren(...all.map(v=>option(v.ed,'ED '+v.ed)));$('source-ed').value=c.ed;$('source-ed').hidden=all.length<2;
  $('fresh-page').checked=false;$('previous-readings').hidden=true;$('case-evidence').hidden=true;
  $('fatal').hidden=true;$('workspace').hidden=false;$('selection').hidden=true;$('test-result').hidden=true;$('search').value='';$('question').value='';$('question-label').hidden=true;$('run-suggest').hidden=true;$('suggest').textContent='Suggest a boundary';
  switchTab('description');$('scan-status').textContent='Finding the original ED description…';setStatus('');
  await Promise.all(all.map(async ctx=>{
    try{const sources=await getSources(ctx);if(ticket===state.request){state.sources.set(ctx.ed,sources);ctx.descriptionText=sources?.description?.text||'';}}
    catch{/* The census schedule remains available from the catalog. */}
  }));
  if(ticket!==state.request)return;
  if(state.pilot){
    state.addresses=state.pilot.addresses.filter(a=>ctxFor(a.ed)).map(normalAddress);
    state.reviews=state.pilot.pages.filter(s=>ctxFor(s.ed));
  }else{
    const cached=await getCachedAnalysis(all);if(ticket!==state.request)return;
    setReadings(cached);
  }
  renderScan();renderTable();renderPages();renderSources();setupMap();renderCaseEvidence();
}
function start(){
  load().catch(err=>{state.generic?.destroy();$('workspace').hidden=true;$('identity').textContent='';$('fatal').textContent=err?.message||'The selected district could not be opened.';$('fatal').hidden=false;});
}
document.querySelectorAll('[data-tab]').forEach(b=>b.addEventListener('click',()=>switchTab(b.dataset.tab)));
$('source-ed').addEventListener('change',e=>switchTab(state.tab,{ed:e.target.value}));
$('page').addEventListener('change',e=>switchTab(state.tab,{page:Number(e.target.value)}));
$('prev-page').addEventListener('click',()=>switchTab(state.tab,{page:state.page-1}));
$('next-page').addEventListener('click',()=>switchTab(state.tab,{page:state.page+1}));
$('focus-entry').addEventListener('click',()=>scan.focus(focusBox));
for(const [prefix,cam] of [['scan',scan],['map',mapCam]]){
  $(prefix+'-in').addEventListener('click',()=>cam.zoom(1.35));$(prefix+'-out').addEventListener('click',()=>cam.zoom(1/1.35));$(prefix+'-fit').addEventListener('click',cam.fit);
}
$('compare').addEventListener('change',e=>{const url=new URL(location.href);url.searchParams.set('compare',e.target.value);history.pushState(null,'',url);start();});
window.addEventListener('popstate',start);$('search').addEventListener('input',renderTable);
function openSuggestionForm(){
  setAnalysisOpen(true);$('run-suggest').hidden=false;$('question-label').hidden=false;
  setStatus(evidenceForSuggestion().some(r=>r.type!=='coverage')?'The request will compare the available original descriptions and address evidence.':'Read the schedule addresses first, then request a suggestion for this boundary.');
  $('analysis').scrollIntoView({block:'center'});
}
$('suggest').addEventListener('click',()=>{
  if(state.pilot){if(state.contexts.length<2){setStatus('Choose the other Brooklyn district in Compare with to examine the proposed shared boundary.');$('compare').focus();return;}state.boundary=!state.boundary;state.segment=null;renderBlock(false);showPilotBoundary();$('suggest').textContent=state.boundary?'Hide candidate':'Suggest a boundary';return;}
  if(state.caseData&&isManhattan645(state.contexts[0])){
    $('case-evidence').scrollIntoView({block:'center'});
    return;
  }
  openSuggestionForm();
});
$('show-analysis').addEventListener('click',()=>setAnalysisOpen($('analysis').hidden));
document.querySelectorAll('input[name=mode]').forEach(e=>e.addEventListener('change',updateMode));
$('analysis').addEventListener('submit',submitAI);$('cancel').addEventListener('click',()=>state.job?.abort());
updateMode();$('endpoint').value=getDefaultEndpoint()||'';
if(!$('endpoint').value){
  const guide=external('Connect an analysis service','https://github.com/ChxFang/census-image-reader/tree/main/server');
  $('endpoint').parentElement.append(guide);guide.style.fontWeight='normal';
}
start();
