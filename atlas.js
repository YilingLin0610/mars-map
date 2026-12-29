'use strict';
const $=s=>document.getElementById(s),publishedBoundary=document.querySelector('meta[name="mars-boundary"]').content.trim();
const M=3396190*Math.PI/180, num=n=>n.toLocaleString('en-US'),fmt=(x,y)=>((x+360)%360).toFixed(4)+'°E  '+Math.abs(y).toFixed(4)+'°'+(y>=0?'N':'S');
const mars=L.extend({},L.CRS.EPSG4326,{code:'ESRI:104971',R:3396190,scale:z=>512*2**z,zoom:s=>Math.log2(s/512)});
const map=L.map('map',{crs:mars,zoomControl:false,attributionControl:false,minZoom:0,maxZoom:12,preferCanvas:true,zoomAnimation:false,fadeAnimation:false,maxBounds:[[-90,-180],[90,180]],maxBoundsViscosity:1});
const base='https://astro.arcgis.com/arcgis/rest/services/OnMars/CTX1/MapServer';
let cat,timer,opacity=.9;
const frames=L.layerGroup().addTo(map);
const intersects=(a,b)=>a[0]<=b[2]&&a[1]<=b[3]&&a[2]>=b[0]&&a[3]>=b[1];
function notice(text){clearTimeout(timer);$('notice').hidden=!text;$('notice').textContent=text;timer=setTimeout(()=>$('notice').hidden=true,4800)}
function state(text,done=false){$('status').textContent=text;$('busy').classList.toggle('ok',done)}
function home(){map.setView([-14.862857,-72.895874-(innerWidth>760 ? .019 : 0)],11,{animate:false})}
home();
const layer=L.gridLayer({tileSize:512,noWrap:true,maxZoom:12,updateWhenIdle:true,keepBuffer:1});
layer.createTile=function(c,done){
 const frame=document.createElement('div'),img=document.createElement('img');
 frame.style.overflow='hidden';frame.dataset.level=c.z;
 frame.appendChild(img);img.alt='';img.referrerPolicy='no-referrer';
 let depth=0;
 function paint(){
  const f=2**depth;
  frame.dataset.depth=depth;img.style.cssText='position:absolute;max-width:none!important;max-height:none!important;width:'+f*512+'px;height:'+f*512+'px;left:'+-512*(c.x%f)+'px;top:'+-512*(c.y%f)+'px';
  img.src=base+'/tile/'+(c.z-depth)+'/'+Math.floor(c.y/f)+'/'+Math.floor(c.x/f);
 }
 img.onload=()=>done(null,frame);
 img.onerror=e=>{
  if(!frame.isConnected)return;
  if(depth>=2||c.z===depth){img.remove();done(null,frame);return}
  depth++;paint();
 };
 paint();return frame;
};
layer.on('load',()=>{
 const items=[...document.querySelectorAll('#map .leaflet-tile[data-level="'+map.getZoom()+'"]')];
 const failed=items.filter(i=>!i.firstChild).length;
 $('retry').hidden=!failed||$('source').value==='off';
 if(failed&&failed===items.length)notice('CTX imagery is unavailable. You can still view crater rims.');
 else if(items.some(i=>+i.dataset.depth>0))notice('Some CTX images are shown at lower resolution.');
});
$('retry').onclick=()=>{$('retry').hidden=true;layer.redraw()};
layer.addTo(map);
$('source').onchange=()=>{
 $('retry').hidden=true;
 layer.remove();
 if($('source').value!=='off')layer.addTo(map);
};
function bcode(code){const [,x,y]=code.match(/E(-?\d+)_N(-?\d+)/);return [+x,+y,+x+4,+y+4]}
function metadata(){
 const p=map.getCenter(),z=map.getZoom(),m=M*180/(512*2**z)*Math.max(.01,Math.cos(p.lat*Math.PI/180)),val=[1,2,5,10,20,50,100,200,500,1000,2000,5000,10000,20000,50000,100000,200000,500000,1e6,2e6].filter(v=>v/m<=135).pop();
 $('center').textContent=fmt(p.lng,p.lat);$('zoom').textContent='L'+z;
 $('scale').style.width=val/m+'px';$('scale').innerHTML='<span>'+(val>=1e3?val/1e3+' km':val+' m')+'</span>';
 const name=cat?.tiles.find(t=>intersects(bcode(t.code),[p.lng,p.lat,p.lng,p.lat]));
 $('tile').textContent=name?.code||'';
 $('plus').disabled=z>=12;$('minus').disabled=z<=map.getMinZoom();
}
// Public display uses raster images only. No feature records are fetched.
const outlinePane=map.createPane('rims');
outlinePane.style.zIndex=340;
outlinePane.style.pointerEvents='none';
let overview, detail, active;
function rimStatus(){
 if(!cat)return;
 const z=map.getZoom(),on=$('craters').checked;
 $('mode').textContent=!on?($('seams')?.checked?'Seam boundaries':'Basemap only'):z<9?'Zoom to level 9 to see rims':z<11?'Rim overview':'Rim imagery · 4.93 m/px';
 $('retryData').hidden=true;
 if(!on||z<9){state(on?'Ready':'Rims off',true);return}
 if(active?.isLoading()){state('Loading rims…');return}
 const tiles=outlinePane.querySelectorAll('img.rim-image');
 if(Array.from(tiles).some(e=>e.classList.contains('missing-rim'))){
   state('Some tiles failed');$('retryData').hidden=false;return;
 }
 state(tiles.length?'Ready':'No rims in view',true);
}
function createOverlay(coverage,dir,minZoom,maxZoom){
 const rows=new Map(Object.entries(coverage.rows).map(([k,v])=>[Number(k),new Set(v)]));
 const rims=L.gridLayer({pane:'rims', tileSize:coverage.size, minNativeZoom:coverage.native, maxNativeZoom:coverage.native,
   minZoom,maxZoom,noWrap:true,updateWhenIdle:true,keepBuffer:0,opacity});
 rims.createTile=function(c,done){
  if(!rows.get(c.y)?.has(c.x)){
   const blank=document.createElement('div');requestAnimationFrame(()=>done(null,blank));return blank;
  }
  const img=document.createElement('img');
  img.className='rim-image';img.alt='';img.draggable=false;img.decoding='async';img.referrerPolicy='no-referrer';
  img.onload=()=>done(null,img);
  img.onerror=()=>{img.classList.add('missing-rim');done(new Error('Rim tile unavailable'),img)};
  img.src=dir+'/'+c.y+'/'+c.x+'.png';
  return img;
 };
 rims.on('load loading remove',()=>requestAnimationFrame(rimStatus));
 return rims;
}
function refresh(){
 metadata();
 if(!cat)return;
 const z=map.getZoom();
 const next=!$('craters').checked||z<9?null:z<11?overview:detail;
 if(active!==next){
  active?.remove();
  active=next;
  if(active)active.setOpacity(opacity).addTo(map);
 }
 requestAnimationFrame(rimStatus);
}
function grid(){
 frames.clearLayers();if(!$('grid').checked||!cat)return;
 for(const k of cat.tiles.map(t=>t.code).concat(cat.missing)){
  const [x,y,e,n]=bcode(k),missing=cat.missing.includes(k);
  L.rectangle([[y,x],[n,e]],{fill:false,weight:1.6,color:missing?'#fc6779':'#96e2ff',dashArray:'6 5',interactive:false}).addTo(frames)
 }
}
function all(){
 if(!cat)return;const bb=L.latLngBounds([]);
 for(const t of cat.tiles){const [w,s,e,n]=t.box;bb.extend([s,w]).extend([n,e])}
 map.fitBounds(bb,{paddingTopLeft:innerWidth>760?[314,20]:[8,112],paddingBottomRight:[55,25],maxZoom:8,animate:false});
}
const hits=$('results'),search=$('search');
function choices(){
 if(!cat)return;
 hits.replaceChildren();hits.hidden=false;
 const term=search.value.toUpperCase().trim().replace('MURRAYLAB_GLOBALCTXMOSAIC_V01_','');
 const pair=term.match(/^(-?\d+(?:\.\d+)?)\s*[,\uFF0C\s]\s*(-?\d+(?:\.\d+)?)$/);
 function add(label,note,go){
  const el=document.createElement('button'),m=document.createElement('small');
  el.type='button';el.textContent=label;m.textContent=note;el.append(m);
  el.onclick=()=>{go();hits.hidden=true;search.value='';search.blur()};hits.append(el);
 }
 if(pair){
  let x=+pair[1],y=+pair[2];
  if(x>=-180&&x<=360&&Math.abs(y)<=90)add(fmt(x,y),'Go to',()=>map.setView([y,x>180?x-360:x],11,{animate:false,reset:true}));
 }else{
  for(const t of cat.tiles.filter(t=>t.code.includes(term))){
   add(t.code,'View tile',()=>{const [x,y,e,n]=bcode(t.code);map.fitBounds([[y,x],[n,e]],{paddingTopLeft:innerWidth>760?[315,25]:[8,115],paddingBottomRight:[55,32],maxZoom:8,animate:false})});
  }
  for(const k of cat.missing.filter(k=>k.includes(term)))add(k,'No rim layer',()=>{const [x,y]=bcode(k);map.setView([y+2,x+2],7);notice('No rim layer is available for this tile.')});
 }
 if(!hits.childElementCount)hits.textContent='No tile found or coordinates out of range.';
}
$('locate').onsubmit=e=>{e.preventDefault();choices();if(search.value.trim())hits.querySelector('button')?.click()};
search.oninput=choices;search.onfocus=choices;
document.addEventListener('pointerdown',e=>{if(!$('locate').contains(e.target))hits.hidden=true});
document.addEventListener('keydown',e=>{if(e.key==='Escape'){hits.hidden=true;search.blur()}});
$('plus').onclick=()=>map.zoomIn();$('minus').onclick=()=>map.zoomOut();$('home').onclick=home;$('all').onclick=all;
if(!document.fullscreenEnabled)$('full').hidden=true;
$('full').onclick=()=>document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen();
$('fold').onclick=()=>{$('settings').hidden=!$('settings').hidden;$('fold').setAttribute('aria-expanded',!$('settings').hidden)};
if(innerWidth<=760||innerHeight<525)$('fold').click();
$('overlay').onclick=()=>$('attach').showModal();$('help').onclick=()=>$('guide').showModal();
$('grid').onchange=grid;$('craters').onchange=refresh;
$('alpha').oninput=()=>{
 opacity=1-$('alpha').value/100;
 $('percent').textContent=$('alpha').value+'%';
 active?.setOpacity(opacity);
};
$('retryData').onclick=()=>{if(active)active.redraw();else location.reload()};
map.on('moveend',refresh);metadata();
async function manifest(name) {
 const res=await fetch(name,{credentials:'omit',referrerPolicy:'no-referrer'});
 if(!res.ok)throw Error('Rim index unavailable');
 return res.json();
}
Promise.all([manifest('coverage.json'),manifest('coverage5.json')]).then(([v,hi])=>{
 const valid=/^E-?\d{3}_N-?\d{2}$/;
 if(v.size!==2048||v.native!==10||hi.size!==4096||hi.native!==12||hi.pixels!==4224||
    hi.total!==v.total||!v.tiles.every(c=>valid.test(c))||!v.missing.every(c=>valid.test(c)))throw Error('Invalid rim index');
 overview=createOverlay(v,'rims',9,10);
 detail=createOverlay(hi,'rims5',11,12);
 cat={tiles:v.tiles.map(code=>({code,box:bcode(code)})),missing:v.missing};
 $('total').textContent=num(v.total);
 $('frameTotal').textContent=num(v.tiles.length);
 $('summary').textContent='The layer shows '+num(v.total)+' crater rims across '+v.tiles.length+' CTX tiles. Blue dashed lines mark tile boundaries. '+(v.missing.length?'Red dashed lines mark tiles without results ('+v.missing.join(', ')+').':'');
 grid();refresh();
}).catch(e=>{cat=null;$('retryData').hidden=false;state('Index unavailable');notice('Could not load crater rims. Select Retry to reload.');console.error(e)});
// Mars Atlas • distance tool
(() => {
  const surface=map.getContainer(), tools=document.querySelector('.tools');
  const tray=document.createElement('div');
  tray.innerHTML='<button id="ruler" title="Measure distance (R)" aria-label="Measure distance" aria-pressed="false" aria-controls="rulerPanel"><svg viewBox="0 0 24 24"><g transform="rotate(-45 12 12)"><rect x="1" y="7.5" width="22" height="9" rx="1.5"/><path d="M5 8v3m3.5-3v5M12 8v3m3.5-3v5M19 8v3"/></g></svg></button>';
  tools.insertBefore(tray,tools.lastElementChild);
  const bar=document.createElement('section');
  bar.id='rulerPanel';bar.hidden=true;bar.setAttribute('aria-label','Distance on Mars');
  bar.innerHTML='<div class="measure-row"><span class="measure-caption">Distance</span><output id="length">0 m</output><span class="right"></span><span id="segments"></span><button id="exitRuler" aria-label="Exit ruler" title="Exit ruler (Esc)">×</button></div>'+
    '<div class="measure-row"><span id="measureHelp"></span><span class="right"></span><button id="stepBack" title="Undo last point (Backspace)">Undo</button><button id="wipe">Clear</button><button id="finish" title="Finish or resume (Enter)">Finish</button></div>';
  document.querySelector('main').append(bar);
  const info=document.createElement('p');
  info.textContent='Select the ruler or press R, then click points on the map. Double-click the last point or select Finish. Press Esc to exit. Distances follow great-circle arcs on a sphere of radius 3,396,190 m and exclude terrain relief.';
  $('guide').insertBefore(info,$('guide').querySelector('h3'));

  const radius=3396190, rad=Math.PI/180, color='#64ffdf';
  const pane=map.createPane('measures');
  pane.style.zIndex=615;pane.style.pointerEvents='none';
  const renderer=L.svg({pane:'measures',padding:.35});
  const marks=L.layerGroup().addTo(map), ghost=L.layerGroup().addTo(map);
  let nodes=[],fixed=0,finished=false,hadDoubleClick=true,frame=0,cursor=null;
  const enabled=()=>!bar.hidden;
  const drawing=()=>enabled()&&!finished;

  // Leaflet's default distance uses Earth. Mars surface distances use haversine.
  function distance(a,b){
    const q=Math.sin((b.lat-a.lat)*rad/2)**2+
      Math.cos(a.lat*rad)*Math.cos(b.lat*rad)*Math.sin((b.lng-a.lng)*rad/2)**2;
    return radius*2*Math.asin(Math.sqrt(Math.max(0,Math.min(1,q))));
  }
  function format(m){
    if(m<.05)return '0 m';
    if(m<1000)return +m.toFixed(1)+' m';
    return +(m/1000).toFixed(m<100000?3:2)+' km';
  }
  // Follow the short spherical arc for long lines. Split at the +/-180° map seam.
  function arc(a,b,d){
    const angle=d/radius;
    const a0=a.lat*rad, lon=a.lng*rad, b0=b.lat*rad, dl=(b.lng-a.lng)*rad;
    const bearing=Math.atan2(Math.sin(dl)*Math.cos(b0),
      Math.cos(a0)*Math.sin(b0)-Math.sin(a0)*Math.cos(b0)*Math.cos(dl));
    const steps=Math.max(2,2*Math.ceil(d/20000));
    let previous=a,cur=[[a.lat,a.lng]],sections=[cur],middle;
    for(let k=1;k<=steps;k++){
      const v=angle*k/steps;
      const sine=Math.sin(a0)*Math.cos(v)+Math.cos(a0)*Math.sin(v)*Math.cos(bearing);
      const lat=Math.asin(Math.min(1,Math.max(-1,sine)))/rad;
      const lng=(lon+Math.atan2(Math.sin(bearing)*Math.sin(v)*Math.cos(a0),
        Math.cos(v)-Math.sin(a0)*sine))/rad;
      const now=k===steps?b:L.latLng(lat,((lng+540)%360)-180);
      if(k===steps/2)middle=now;
      if(Math.abs(now.lng-previous.lng)>180){
        const edge=previous.lng>=0?180:-180,span=now.lng+edge*2-previous.lng;
        const y=previous.lat+(now.lat-previous.lat)*(span?(edge-previous.lng)/span:0);
        cur.push([y,edge]);cur=[[y,-edge]];sections.push(cur);
      }
      cur.push([now.lat,now.lng]);previous=now;
    }
    return {sections,middle};
  }
  function drawSegment(a,b,d,group,live=false){
    const {sections,middle}=arc(a,b,d);
    const props={pane:'measures',renderer,interactive:false,smoothFactor:0,dashArray:live?'6 6':null};
    L.polyline(sections,{...props,color:'#071c1b',opacity:.8,weight:4.8}).addTo(group);
    L.polyline(sections,{...props,color,weight:2.5,opacity:1}).addTo(group);
    const pixels=map.latLngToLayerPoint(a).distanceTo(map.latLngToLayerPoint(b));
    if(pixels>68||live||nodes.length===2){
      const icon=L.divIcon({className:'distance-label',html:'<span>'+format(d)+'</span>',iconSize:[0,0],iconAnchor:[0,0]});
      L.marker(middle,{pane:'measures',icon,interactive:false,keyboard:false}).addTo(group);
    }
  }
  function clearPreview(){
    if(frame)cancelAnimationFrame(frame);
    frame=0;cursor=null;ghost.clearLayers();
    $('length').textContent=format(fixed);
    $('length').classList.remove('tentative');
    bar.querySelector('.measure-caption').textContent='Distance';
  }
  function paint(){
    clearPreview();marks.clearLayers();fixed=0;
    if(!enabled())return;
    for(let i=1;i<nodes.length;i++){
      const d=distance(nodes[i-1],nodes[i]);
      drawSegment(nodes[i-1],nodes[i],d,marks);fixed+=d;
    }
    nodes.forEach((p,i)=>L.circleMarker(p,{
      pane:'measures',renderer,interactive:false,color:'#0a2624',weight:2,
      fillColor:i===0?'#fff':color,fillOpacity:1,radius:i===0||i===nodes.length-1?5.3:4
    }).addTo(marks));
    $('length').textContent=format(fixed);
    $('segments').textContent=nodes.length>1?(nodes.length-1)+(nodes.length===2?' segment':' segments'):'';
    $('measureHelp').textContent=finished?'Complete':!nodes.length?'Pick a start point':nodes.length===1?'Pick an end point':'Add more points';
    $('stepBack').disabled=$('wipe').disabled=!nodes.length;
    $('finish').disabled=nodes.length<2;
    $('finish').textContent=finished?'Resume':'Finish';
    surface.classList.toggle('measuring',drawing());
  }
  function toggle(on){
    if(on===enabled())return;
    bar.hidden=!on;$('ruler').setAttribute('aria-pressed',String(on));
    nodes=[];finished=false;
    if(on){
      map.closePopup();hadDoubleClick=map.doubleClickZoom.enabled();
      map.doubleClickZoom.disable();surface.classList.add('measuring');
      $('results').hidden=true;
      if(innerWidth<=760&&!$('settings').hidden)$('fold').click();
    } else {
      if(hadDoubleClick)map.doubleClickZoom.enable();
      surface.classList.remove('measuring');
    }
    paint();
  }
  function finish(){
    if(!enabled()||nodes.length<2)return;
    map.closePopup();finished=!finished;paint();
  }
  function undo(){
    if(enabled()&&nodes.length){nodes.pop();finished=false;paint()}
  }
  $('ruler').onclick=()=>toggle(!enabled());
  $('exitRuler').onclick=()=>toggle(false);
  $('wipe').onclick=()=>{nodes=[];finished=false;paint()};
  $('stepBack').onclick=undo;$('finish').onclick=finish;
  function valid(point){return point&&Math.abs(point.lat)<=90&&Math.abs(point.lng)<=180}
  map.on('click',e=>{
    if(!drawing()||!valid(e.latlng))return;
    const last=nodes[nodes.length-1];
    if(last&&distance(last,e.latlng)<.05)return;
    if(last&&e.originalEvent?.detail>1&&map.latLngToContainerPoint(last).distanceTo(e.containerPoint)<5)return;
    nodes.push(e.latlng);paint();
  });
  map.on('dblclick',()=>{if(drawing())finish()});
  map.on('mousemove',e=>{
    if(!drawing()||!nodes.length||e.originalEvent.buttons||!valid(e.latlng))return;
    cursor=e.latlng;
    if(frame)return;
    frame=requestAnimationFrame(()=>{
      frame=0;ghost.clearLayers();
      if(!drawing()||!nodes.length||!cursor)return;
      const a=nodes[nodes.length-1],d=distance(a,cursor);
      if(d<.05){clearPreview();return}
      drawSegment(a,cursor,d,ghost,true);
      $('length').textContent=format(fixed+d);
      $('length').classList.add('tentative');
      bar.querySelector('.measure-caption').textContent='Preview';
    });
  });
  surface.addEventListener('mouseleave',clearPreview);
  map.on('movestart',clearPreview);
  map.on('zoomend',()=>{if(enabled())paint()});
  document.addEventListener('keydown',e=>{
    if(e.ctrlKey||e.altKey||e.metaKey||e.repeat||document.querySelector('dialog[open]')||
       e.target.matches('input,textarea,select,[contenteditable="true"]'))return;
    if(e.key.toLowerCase()==='r'){e.preventDefault();toggle(!enabled());return}
    if(!enabled())return;
    if(e.key==='Escape')toggle(false);
    if(e.key==='Backspace'){e.preventDefault();undo()}
    if(e.key==='Enter'&&(!e.target.closest('button')||e.target.id==='ruler')){
      e.preventDefault();finish();
    }
  });
})();


