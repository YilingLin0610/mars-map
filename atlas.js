'use strict';
const $=id=>document.getElementById(id), clamp=(x,a,b)=>Math.max(a,Math.min(b,x)),wrap=x=>((x+540)%360+360)%360-180;
const cv=$('map'),g=cv.getContext('2d'),rad=Math.PI/180,cos=Math.cos,sin=Math.sin,asin=Math.asin;
const smallScreen=()=>innerWidth<801||innerHeight<590;
const memo=new Map(),waiting=new Map(),bad=new Set(),caches={},maps={},layers={};
let mars=false,sphere=true,z=0,lon=105,lat=26,cat,seams,tiles=[],wide,high,cx,cy,R,phi,lambda,u0,v0,
  paintDeadline,paintToken=0,serial=0,dragging=false,frame=0,timer,vector=null;
const origin={earth:[105,26,0],mars:[-60,-8,0]},viewpoint={earth:null,mars:null};
const pos=(x,y)=>[(x+180)/360,(90-y)/180],world=()=>1024*2**z;
const angleLon=x=>mars?((x+360)%360).toFixed(4)+'°E':Math.abs(x).toFixed(4)+'°'+(x<0?'W':'E');
const fmt=(x,y)=>angleLon(x)+'  '+Math.abs(y).toFixed(4)+'°'+(y<0?'S':'N');
const bcode=k=>{const m=k.match(/E(-?\d+)_N(-?\d+)/);return [+m[1],+m[2],+m[1]+4,+m[2]+4]};
const radius=()=>mars?3396190:6371008.8;
const planet=()=>mars?'mars':'earth';
const publishedBoundary='';
function notice(msg){clearTimeout(timer);$('notice').textContent=msg;$('notice').hidden=!msg;timer=setTimeout(()=>$('notice').hidden=true,4300)}
const ctxRoot='https://astro.arcgis.com/arcgis/rest/services/OnMars/CTX1/MapServer/tile/';
const needed=new Set(),failedAt=new Map(),active=new Map();
let indexState='loading';
const maskedCTX=new Set();
const basemapFailure='Basemap download failed';
function statusLine(text,state='loading',retry=false){
 const holder=$('busy');
 holder.classList.toggle('ok',state==='ok');holder.dataset.state=state;
 $('status').textContent=text;$('retryData').hidden=!retry;
 holder.title=maskedCTX.size?maskedCTX.size+(maskedCTX.size===1?' CTX tile masked. ':' CTX tiles masked. ')+'Select Retry to request missing images again.':
  state==='failed'?'Not all visible layers could be loaded. Retry requests the missing images.':''
}
function showMessage(){
 const needIndex=mars&&['large','craters','grid','seams'].some(id=>$(id).checked);
 const urls=[...needed],left=urls.filter(u=>!memo.has(u)&&!bad.has(u)).length;
 const failed=urls.filter(u=>bad.has(u)&&!u.startsWith(ctxRoot));
 if(needIndex&&indexState==='loading')return statusLine('Loading layers…');
 if(left)return statusLine('Loading · '+left+' left'+(maskedCTX.size?' · '+maskedCTX.size+' masked':''));
 if(needIndex&&indexState==='failed')return statusLine('Layer index unavailable','failed',true);
 const errors=[];

 for(const [prefix,name] of [['rims/','Craters'],['crater-views/','Craters'],['seams/','Seams'],['bohai/','Bohai Bay'],['qtp/','QTP']]){
  if(failed.some(u=>u.startsWith(prefix))&&!errors.includes(name))errors.push(name)
 }
 if(failed.length&&!errors.length)errors.push('Imagery');
 if(maskedCTX.size){
  return statusLine(basemapFailure+(errors.length?' · Layers incomplete':''),'failed',true)
 }
 if(errors.length)return statusLine(errors.join(' + ')+' incomplete','failed',true);
 statusLine(restoredCTX?'Ready · CTX restored':'Ready','ok')
}
const redraw=()=>{if(!frame)frame=requestAnimationFrame(()=>{frame=0;paint()})};
const offscreen=(x,y)=>{const c=document.createElement('canvas');c.width=x;c.height=y;return c};
function sparse(im,sz){
 // Each row represents one nonempty 32 by 32 alpha bitmap and its position.
 if(im.width!==1040||im.height>16384)throw Error('Unexpected raster');
 const c=offscreen(sz,sz),dc=c.getContext('2d'),sheet=offscreen(1040,Math.min(im.height,512)),sc=sheet.getContext('2d',{willReadFrequently:true});
 const cell=dc.createImageData(32,32),raw=new Uint32Array(cell.data.buffer);
 for(let a=0;a<im.height;a+=sheet.height){
  const h=Math.min(im.height-a,sheet.height);sc.clearRect(0,0,1040,h);sc.drawImage(im,0,a,1040,h,0,0,1040,h);
  const b=sc.getImageData(0,0,1040,h).data;
  for(let y=0,i=3;y<h;y++){
   let addr=0;for(let k=0;k<16;k++,i+=4)addr=2*addr+(b[i]>0);
   for(let k=0;k<1024;k++,i+=4)raw[k]=b[i]?0xffffffff:0;
   dc.putImageData(cell,(addr&255)*32,(addr>>8)*32)
  }
 }
 sheet.width=0;return c
}
// Some CTX responses are truncated even with HTTP 200 and a successful img.onload.
async function fetchImage(url,refresh,controller){
 const timeout=setTimeout(()=>controller.abort(),13000);
 try{
  const srcUrl=refresh&&url.startsWith(ctxRoot)?url+'?blankTile=false':url;
  const response=await fetch(srcUrl,{signal:controller.signal,cache:refresh?'reload':'default',referrerPolicy:'no-referrer'});
  if(!response.ok)throw Error('HTTP '+response.status);
  const bytes=new Uint8Array(await response.arrayBuffer());
  const jpeg=bytes[0]===255&&bytes[1]===216;
  const png=bytes[0]===137&&bytes[1]===80;
  if(jpeg&&(bytes.at(-2)!==255||bytes.at(-1)!==217))throw Error('Incomplete JPEG');
  if(png&&String.fromCharCode(...bytes.subarray(-8,-4))!=='IEND')throw Error('Incomplete PNG');
  if(!jpeg&&!png)throw Error('Invalid tile');
  const im=new Image(),src=URL.createObjectURL(new Blob([bytes],{type:jpeg?'image/jpeg':'image/png'}));
  try{
   im.src=src;await im.decode();
   if(url.startsWith(ctxRoot)){
    if(im.naturalWidth!==512||im.naturalHeight!==512)throw Error('Invalid CTX dimensions');
    if(png){
     const probe=offscreen(20,20).getContext('2d');
     probe.drawImage(im,0,0,20,20);
     const data=probe.getImageData(0,0,20,20).data;
     for(let i=3;i<data.length;i+=4)if(!data[i])throw Error('Empty CTX pixels')
    }
   }
   return im
  }finally{URL.revokeObjectURL(src)}
 }finally{clearTimeout(timeout)}
}
let running=0;const pending=[];
function repaintSoon(){
 if(!paintDeadline)paintDeadline=setTimeout(()=>{paintDeadline=null;redraw()},50)
}
async function loadTile(url,grid){
 try{
  for(let attempt=0;attempt<=1;attempt++){
   const ctrl=new AbortController();active.set(url,ctrl);
   try{
    const im=await fetchImage(url,attempt>0||failedAt.has(url),ctrl);
    if(waiting.get(url)!==serial)return;
    let c=grid?sparse(im,grid):im;
    if(url.startsWith(ctxRoot)){
     const level=Number(url.slice(ctxRoot.length).split('/')[0]);
     if(level===11||level===12){
      // Keep only the pixels needed at L10, even on very large screens.
      const size=512>>(level-10);
      c=offscreen(size,size);
      const down=c.getContext('2d');down.imageSmoothingQuality='high';
      down.drawImage(im,0,0,size,size)
     }
    }
    memo.set(url,{c,bytes:c.width*c.height*4,rev:serial});
    failedAt.delete(url);bad.delete(url);return
   }catch(error){
    if(waiting.get(url)!==serial)return;
    if(attempt===1){
     bad.add(url);failedAt.set(url,Date.now());return
    }
    await new Promise(resolve=>setTimeout(resolve,(url.startsWith(ctxRoot+'12/')?750:250)+Math.random()*300));
    if(waiting.get(url)!==serial)return
   }
  }
 }finally{
  running--;active.delete(url);
  const visible=waiting.get(url)===serial;
  waiting.delete(url);pump();
  if(visible)repaintSoon()
 }
}
function pump(){
 while(running<8&&pending.length){
  const [url,grid]=pending.shift();
  if(waiting.get(url)!==serial){waiting.delete(url);continue}
  running++;loadTile(url,grid)
 }
}
function image(url,grid=0){
 needed.add(url);
 const rec=memo.get(url);
 if(rec){rec.rev=serial;return rec.c}
 if(bad.has(url)&&Date.now()-(failedAt.get(url)||0)>120000)bad.delete(url);
 if(!bad.has(url)){
  if(!waiting.has(url))pending.push([url,grid]);
  waiting.set(url,serial)
 }
 return null
}
function prune(){
 let n=0;
 for(const {bytes} of memo.values())n+=bytes;
 for(const [url,e] of memo)if(e.rev!==serial&&(n>120e6||e.rev+5<serial)){
  n-=e.bytes;memo.delete(url);if(e.c.tagName==='CANVAS')e.c.width=0
 }
}
function geometry(){
 wide=cv.width;high=cv.height;
 const gap=innerWidth>960&&z===0?Math.min(90,wide*.07):0;
 cx=wide/2+gap;cy=high/2+(smallScreen()&&z===0?38:0);
 R=(z===0?(sphere?Math.min(high*.408,wide*.422):Math.min(wide*.96/(2*Math.PI),high*.95/Math.PI)):world()/(2*Math.PI));
 if(z===1&&sphere)R=Math.max(R,Math.min(high*.638,wide*.6));
 phi=lat*rad;lambda=lon*rad;u0=sin(phi);v0=cos(phi)
}
function xy(x,y){
 const del=wrap(x-lon)*rad,Y=y*rad;
 if(!sphere)return[cx+R*del,cy-R*(Y-phi)];
 const k=cos(Y)*cos(del);
 if(u0*sin(Y)+v0*k<0)return null;
 return[cx+R*cos(Y)*sin(del),cy-R*(v0*sin(Y)-u0*k)]
}
function inverse(x,y){
 const a=(x-cx)/R,b=(cy-y)/R;
 if(!sphere)return Math.abs(a)>Math.PI||Math.abs(b+phi)>Math.PI/2?null:[wrap(lon+a/rad),lat+b/rad];
 const h=1-a*a-b*b;if(h<0)return null;
 const c=Math.sqrt(h);
 return[wrap(lon+Math.atan2(a,c*v0-b*u0)/rad),asin(clamp(c*u0+b*v0,-1,1))/rad]
}
function stars(){
 const c=$('stars'),w=c.width=wide,h=c.height=high,t=c.getContext('2d');
 let seed=234987;
 const rand=()=>{seed=(seed*16807)%2147483647;return seed/2147483647};
 const grad=t.createRadialGradient(cx,cy,Math.min(w,h)*.18,cx,cy,Math.max(w,h)*.67);
 grad.addColorStop(0,mars?'#211b21':'#112743');grad.addColorStop(.5,'#08111f');grad.addColorStop(1,'#030710');
 t.fillStyle=grad;t.fillRect(0,0,w,h);
 for(let i=0;i<w*h/760;i++){const r=rand();t.fillStyle='rgba(190,219,255,'+(.09+r*r*.52)+')';t.fillRect(rand()*w,rand()*h,.5+r*r,.5+r*r)}
}
function resize(){
 cv.width=cv.clientWidth;cv.height=cv.clientHeight;geometry();stars();update()
}
function update(){
 serial++;
 geometry();metadata();redraw()
}
const maxZoom=()=>mars?10:16;
function move(x,y,level=z){
 lon=wrap(x);lat=clamp(y,-89.9999,89.9999);z=clamp(Math.round(level),0,maxZoom());
 if(!sphere&&z===0)lat=0;
 update();
}
function gotoRegion(){
 const w=wide-(smallScreen()?24:400);
 move(-60-(smallScreen()?0:7),-8,clamp(Math.floor(Math.log2(w/209)),1,4))
}
function selectPlanet(toMars){
 if(toMars===mars)return;
 viewpoint[planet()]=[lon,lat,z];mars=toMars;
 document.body.dataset.planet=planet();$('mars').setAttribute('aria-pressed',String(mars));$('earth').setAttribute('aria-pressed',String(!mars));
 $('search').value='';$('results').hidden=true;$('search').placeholder=mars?'Tile ID or lon, lat':'Longitude, latitude';
 bad.clear();toggleMeasure(false);if(typeof clear==='function')clear();
 move(...(viewpoint[planet()]||origin[planet()]));stars();
 // Only the first visit to Mars on this page opens the notice automatically.
 if(mars && $('catalogBanner').hidden)$('catalogNote').showModal();
}
function switchMode(val){
 sphere=val;$('globe').setAttribute('aria-pressed',String(val));$('plane').setAttribute('aria-pressed',String(!val));
 move(lon,lat,z);stars()
}
function metadata(){
 const m=radius()/R*(sphere?1:Math.max(.005,v0));
 const v=[.5,1,2,5,10,20,50,100,200,500,1000,2000,5000,10000,20000,50000,1e5,2e5,5e5,1e6,2e6,5e6,1e7].filter(n=>n/m<Math.min(133,wide*.3)).pop()||1;
 $('scale').style.width=v/m+'px';$('scale').textContent=(v>=1000?v/1000+' km':v+' m');$('scale').title='Approximate scale at map center';
 $('center').textContent=fmt(lon,lat);$('zoom').textContent='L'+z;$('minus').disabled=!z;$('plus').disabled=z===maxZoom();
 const t=tiles.find(({box:[x,y,e,n]})=>lon>=x&&lon<e&&lat>=y&&lat<n);
 $('tile').textContent=mars?t?.code||'':'';
 const lg=$('large').checked,sm=$('craters').checked;
 const status=lg&&z<5?'≥ 10 km':lg&&z<7?'≥ 5 km':lg&&z<8?'1 km catalogue':sm&&z===8?'≥ 500 m':sm&&z>=9?(lg?'All crater sizes':'Small craters'):lg?'1 km catalogue':sm?'Zoom to L8':'Crater layers off';
 $('mode').textContent=mars?'Mars · '+status:'Earth · '+(sphere?'Globe':'Map');
 $('threshold').textContent='L'+z+' · '+status;
 $('hint').textContent=z<9?'Small rims appear from L8. All crater sizes appear at L9.':!t?'Outside the survey area':z===maxZoom()?'Maximum Mars zoom · L10':'Zoom to L10 for maximum detail';
 $('detail').hidden=!!(t&&z>=9&&lg&&sm);
 $('percent').textContent=$('alpha').value+'%';
}
function goDetail(){
 $('large').checked=$('craters').checked=true;
 if(+$('alpha').value>85)$('alpha').value='5';
 if($('tile').textContent&&z>=5)move(lon,lat,Math.max(9,z));else move(-72.895874,-14.862857,10);
 if(smallScreen())fold(true)
}


// Orthographic globe and equidistant cylindrical map share one geographic texture.
// Render real geographic tiles at the selected resolution before sampling the sphere.
const sheet=offscreen(1,1),ct=sheet.getContext('2d',{willReadFrequently:true});
let W,H,minX,maxX,minY,maxY,sx,sy,levels=0;
const px=x=>(x-minX)*sx,py=y=>(maxY-y)*sy;
function textureBounds(){
 const ax=Math.max(cx,wide-cx)/R,ay=Math.max(cy,high-cy)/R;
 const a=Math.hypot(ax,ay);
 let dx=sphere?(a>=v0?180:asin(Math.min(1,a/v0))/rad):ax/rad;
 let dy=sphere?asin(Math.min(1,a))/rad:ay/rad;
 dx=Math.min(180,dx*1.01);dy*=1.01;
 minX=lon-dx;maxX=lon+dx;minY=Math.max(-90,lat-dy);maxY=Math.min(90,lat+dy);
 
 const density=R*rad;
 W=clamp(Math.ceil((maxX-minX)*density),2,Math.max(2600,wide*1.8));
 H=clamp(Math.ceil((maxY-minY)*density),2,Math.max(1900,high*1.85));
 sx=W/(maxX-minX);sy=H/(maxY-minY);
 if(sheet.width!==W||sheet.height!==H){sheet.width=W;sheet.height=H}
 ct.fillStyle=mars?'#292529':'#102131';ct.fillRect(0,0,W,H)
}
function eachExtent(left,bottom,right,top,fn){
 if(bottom>=maxY||top<=minY)return;
 for(let k of [-360,0,360]){
  if(right+k<=minX||left+k>=maxX)continue;
  fn(left+k,top,right+k,bottom)
 }
}
function blit(im,x,y,e,b){
 if(im)ct.drawImage(im,px(x),py(y),px(e)-px(x),py(b)-py(y))
}
function globalImage(file,alpha=1){
 const im=image(file);ct.globalAlpha=alpha;
 eachExtent(-180,-90,180,90,(...v)=>blit(im,...v));ct.globalAlpha=1
}
function rectGrid(span,fn){
 for(const shift of [-360,0,360]){
  const x0=Math.max(0,Math.floor((minX+180-shift)/span)),x1=Math.min(Math.ceil(360/span),Math.ceil((maxX+180-shift)/span));
  const y0=Math.max(0,Math.floor((90-maxY)/span)),y1=Math.min(Math.ceil(180/span),Math.ceil((90-minY)/span));
  for(let j=y0;j<y1;j++)for(let i=x0;i<x1;i++){
   const x=i*span-180+shift,y=90-j*span;
   fn(i,j,x,y,x+span,y-span)
  }
 }
}
// Retry at the requested level. Only a failed L10 tile may use its own
// finer children down to L12. The map, scale and feature overlays stay at L10.
let restoredCTX=false;
let missingPattern;
const maskBounds=[];
function maskCTX(left,top,w,h){
 if(!missingPattern){
  const swatch=offscreen(18,18),s=swatch.getContext('2d');
  s.fillStyle='#303944';s.fillRect(0,0,18,18);
  s.strokeStyle='#485563';s.lineWidth=3;s.beginPath();
  for(let k=0;k<=36;k+=18){s.moveTo(k,0);s.lineTo(k-18,18)}
  s.stroke();missingPattern=ct.createPattern(swatch,'repeat')
 }
 ct.fillStyle=missingPattern;
 ct.fillRect(left,top,w,h)
}
function marsBase(){
 if(!$('source').checked)return;
 const level=z;
 function drawCell(l,i,j,x,y,e,b){
  // Clip to the geographic texture before requesting any child images.
  const left=Math.round(px(x)),top=Math.round(py(y));
  const right=Math.round(px(e)),bottom=Math.round(py(b));
  if(left>=W||right<=0||top>=H||bottom<=0||right<=left||bottom<=top)return;
  const url=ctxRoot+l+'/'+j+'/'+i,im=image(url),w=right-left,h=bottom-top;
  if(im){
   if(l>level)restoredCTX=true;
   ct.drawImage(im,left,top,w,h);
   return
  }
  if(!bad.has(url)){
   ct.fillStyle='#242b34';ct.fillRect(left,top,w,h);
   return
  }
  if(level===10&&l<12){
   const mx=(x+e)/2,my=(y+b)/2;
   // Rows increase southward. The four child boxes partition the parent exactly.
   const start=maskBounds.length;
   drawCell(l+1,2*i,2*j,x,y,mx,my);
   drawCell(l+1,2*i+1,2*j,mx,y,e,my);
   drawCell(l+1,2*i,2*j+1,x,my,mx,b);
   drawCell(l+1,2*i+1,2*j+1,mx,my,e,b);
   // Four entirely missing siblings need one label, without hiding any good quadrant.
   if(maskBounds.length-start===4&&
      maskBounds[start].every((n,k)=>n===[x,y,mx,my][k])&&
      maskBounds[start+1].every((n,k)=>n===[mx,y,e,my][k])&&
      maskBounds[start+2].every((n,k)=>n===[x,my,mx,b][k])&&
      maskBounds[start+3].every((n,k)=>n===[mx,my,e,b][k])){
    maskBounds.splice(start,4,[x,y,e,b])
   }
   return
  }
  maskedCTX.add(url);maskBounds.push([x,y,e,b]);
  maskCTX(left,top,w,h)
 }
 rectGrid(180/2**level,(...cell)=>drawCell(level,...cell))
}
function drawMaskLabels(){
 if(!mars||!$('source').checked||!maskBounds.length)return;
 g.save();g.textAlign='center';g.textBaseline='middle';
 const rect=cv.getBoundingClientRect(),rx=wide/rect.width,ry=high/rect.height;
 const controls=[...document.querySelectorAll('.panel,.tools,#search,#scale,#credit,#rulerPanel')]
  .map(el=>el.getBoundingClientRect()).filter(r=>r.width&&r.height)
  .map(r=>[(r.left-rect.left-6)*rx,(r.top-rect.top-8)*ry,(r.right-rect.left+6)*rx,(r.bottom-rect.top+8)*ry]);
 for(const [x,y,e,b] of maskBounds){
  const inside=(a,c)=>{
   const loc=inverse(a,c);if(!loc)return false;
   const u=wrap(loc[0]-(x+e)/2);
   return Math.abs(u)<(e-x)/2&&loc[1]<y&&loc[1]>b
  };
  // Keep text upright in globe mode and inside the visible part of the missing tile.
  const mid=xy((x+e)/2,(y+b)/2);
  const candidates=[];
  if(mid)candidates.push([clamp(mid[0],75,wide-75),clamp(mid[1],32,Math.max(32,high-32-48*ry))]);
  for(const f of [.33,.67,.12,.88])for(const v of [.33,.67,.12,.88]){
   const pt=xy(x+(e-x)*f,y+(b-y)*v);
   if(pt)candidates.push(pt)
  }
  let spot,scale;
  for(scale of [1,.82,.63]){
   spot=candidates.find(([a,c])=>a>=67*scale&&a<wide-67*scale&&c>=28*scale&&c<high-28*scale&&
    !controls.some(([l,t,r,b])=>a+67*scale>l&&a-67*scale<r&&c+28*scale>t&&c-28*scale<b)&&
    [-67,0,67].every(dx=>[-28,0,28].every(dy=>inside(a+dx*scale,c+dy*scale))));
   if(spot)break
  }
  if(!spot)continue;
  g.save();g.translate(...spot.map(Math.round));g.scale(scale,scale);
  const tx=0,ty=0;
  g.fillStyle='#121b28ef';g.beginPath();g.roundRect(tx-66,ty-26,132,52,7);g.fill();
  g.fillStyle='#fff';g.font='600 15px "Segoe UI",sans-serif';g.fillText('Basemap',tx,ty-10,118);
  g.font='13px "Segoe UI",sans-serif';g.fillStyle='#e7edf6';g.fillText('download failed',tx,ty+10,118);g.restore()
 }
 g.restore()
}
function earthBase(){
 if(!$('earthbase').checked)return;
 globalImage('earth.jpg');
 if(z<3){
  if($('clouds').checked)globalImage('clouds.png',[.72,.5,.25][z])
  return
 }
 const level=clamp(Math.floor(Math.log2(Math.min(sx,sy*Math.max(.02,v0))*360/256)),1,18);
 const n=2**level;
 const merc=y=>clamp((1-Math.asinh(Math.tan(clamp(y,-85.05112878,85.05112878)*rad))/Math.PI)/2*n,0,n);
 const latitude=v=>Math.atan(Math.sinh(Math.PI*(1-2*v/n)))/rad;
 for(const off of [-360,0,360]){
  const start=Math.max(0,Math.floor((minX+180-off)/360*n));
  const end=Math.min(n,Math.ceil((maxX+180-off)/360*n));
  for(let j=Math.floor(merc(maxY));j<Math.ceil(merc(minY));j++)for(let i=start;i<end;i++){
   const url='https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/'+level+'/'+j+'/'+i;
   const im=image(url);if(!im)continue;
   let x=px(i*360/n-180+off),w=360/n*sx;
   for(let q=0;q<256;q+=16){
    let y=py(latitude(j+q/256)),y2=py(latitude(j+(q+16)/256));
    ct.drawImage(im,0,q,256,16,x,y,w+.28,y2-y+.3);
   }
  }
 }
}
// Both Earth overlays use the same colors. Only display PNGs are served.
const bohai=(()=>{
 const ramp=["#7072ff","#7174ff","#7476ff","#7578ff","#767aff","#787cff","#797fff","#7b81ff","#7c83ff","#7d85ff","#7d87ff","#7e88ff","#7e89ff","#7f8aff","#7f8bff","#808dff","#818fff","#8191ff","#8292ff","#8494ff","#8596ff","#8598ff","#8599ff","#859bff","#869dff","#879eff","#87a0ff","#86a1ff","#86a3ff","#87a4ff","#87a5ff","#88a7ff","#88a8ff","#88aaff","#88adff","#88afff","#8ab1ff","#8ab1ff","#89b3ff","#89b4ff","#8ab6ff","#8ab8ff","#8ab9ff","#8abaff","#8abcff","#8abeff","#89c0ff","#8ac1ff","#8ac3ff","#8ac5ff","#89c6ff","#88c8ff","#88caff","#88ccff","#87ceff","#87d0ff","#87d2ff","#87d4ff","#87d6ff","#87d8ff","#86d8ff","#85daff","#84dbff","#83ddff","#83deff","#82e0ff","#82e2ff","#81e4ff","#80e5ff","#7ee9ff","#7debff","#7cedff","#7cefff","#7bf1ff","#79f2ff","#76f4ff","#74f6ff","#72f8ff","#6ef9fe","#69fbfe","#69fdfe","#6efffd","#74fffc","#7bfffa","#81fff9","#85fff7","#89fff5","#8bfff5","#8ffff3","#93fff1","#96ffef","#98ffee","#9affec","#9dffeb","#a0ffe9","#a2ffe8","#a4ffe6","#a6ffe4","#a8ffe2","#abffe0","#adffdf","#afffdd","#b0ffdc","#b2ffdb","#b5ffda","#b7ffd8","#b9ffd6","#bbffd5","#bdffd3","#beffd2","#c1ffcf","#c3ffcd","#c3ffcb","#c5ffca","#c6ffc8","#c8ffc6","#c9ffc5","#caffc4","#cbffc3","#ccffc1","#ceffc0","#cfffbe","#d0ffbe","#d2ffbb","#d3ffb9","#d5ffb8","#d6ffb7","#d7ffb5","#d8ffb3","#d9ffb2","#daffb0","#dbffaf","#ddffae","#deffac","#dfffaa","#e0ffa8","#e1ffa7","#e2ffa5","#e3ffa3","#e5ffa1","#e6ffa0","#e7ff9e","#e9ff9d","#eaff9b","#ebff98","#edff96","#eeff95","#eeff93","#efff90","#efff90","#f0ff8d","#f1ff8b","#f3ff8a","#f3ff88","#f5ff86","#f6ff85","#f7ff84","#f7ff82","#f8ff7f","#f9ff7c","#faff79","#faff76","#fbfe74","#fcfe72","#fdfd6e","#fefc69","#fffb67","#fffa67","#fff867","#fff667","#fff567","#fff467","#fff367","#fff267","#fff167","#ffee67","#ffed67","#ffec67","#ffea66","#ffe966","#ffe766","#ffe567","#ffe366","#ffe266","#ffe166","#ffe067","#ffde66","#ffdd66","#ffdb66","#ffda67","#ffd967","#ffd867","#ffd567","#ffd467","#ffd267","#ffcf67","#ffcd67","#ffcb67","#ffca67","#ffc967","#ffc767","#ffc667","#ffc467","#ffc266","#ffc066","#ffbe67","#ffbe67","#ffbd67","#ffbc67","#ffba67","#ffb867","#ffb767","#ffb667","#ffb467","#ffb367","#ffb266","#ffb066","#ffae67","#ffac67","#ffa966","#ffa766","#ffa667","#ffa467","#ffa367","#ffa167","#ff9f67","#ff9e67","#ff9d67","#ff9b66","#ff9966","#ff9866","#ff9767","#ff9567","#ff9267","#ff9066","#ff8e66","#ff8c67","#ff8b67","#ff8a67","#ff8867","#ff8868"];
 const stops=ramp.map(hex=>hex.slice(1).match(/../g).map(v=>parseInt(v,16)));
 document.documentElement.style.setProperty('--velocity','linear-gradient(to top,'+ramp.join(',')+')');
 const bay={box:[116.269627,36.93593159701492,119.89391232862191,40.178931],toggle:'motion',pin:'bayMarker',scale:'bayScale'};
 const qtp={box:[72.49538571758512,25.496010818495066,106.50461428241489,41.503989181504934],toggle:'plateau',pin:'qtpMarker',scale:'qtpScale'};
 const ranges=[30,50,60,100,200,300],presets=[...document.querySelectorAll('[data-limit]')];
 let limit=200,custom=null;
 function recolor(im,base){
  if(custom)return custom;
  const canvas=offscreen(im.width,im.height),ctx=canvas.getContext('2d',{willReadFrequently:true});
  ctx.drawImage(im,0,0);
  const pixels=ctx.getImageData(0,0,canvas.width,canvas.height),d=pixels.data,lut=new Map();
  const key=(r,g,b)=>(r<<16)|(g<<8)|b;
  stops.forEach((rgb,i)=>lut.set(key(...rgb),stops[clamp(Math.round(120+(i-120)*base/limit),0,240)]));
  for(let i=0;i<d.length;i+=4){
   if(!d[i+3])continue;
   const v=lut.get(key(d[i],d[i+1],d[i+2]));
   if(v){d[i]=v[0];d[i+1]=v[1];d[i+2]=v[2]}
  }
  ctx.putImageData(pixels,0,0);custom=canvas;return canvas
 }
 function apply(value){
  limit=value;custom=null;
  for(const el of presets)el.setAttribute('aria-pressed',String(+el.dataset.limit===limit));
  $('customRange').setAttribute('aria-pressed',String(!presets.some(el=>+el.dataset.limit===limit)));
  $('bayTicks').replaceChildren(...['+'+limit,'0','−'+limit].map(s=>{
   const t=document.createElement('span');t.textContent=s;return t
  }));
  $('bayCustom').hidden=true;$('customRange').setAttribute('aria-expanded','false');
 }
 function focus(area){
  if(mars)return;
  $(area.toggle).checked=true;
  $('baySettings').hidden=!$('motion').checked;
  if(+$('bayAlpha').value===100){$('bayAlpha').value='0';$('bayPct').textContent='0%'}
  const [west,south,east,north]=area.box,midX=(west+east)/2,midY=(south+north)/2;
  const compact=smallScreen(),left=compact?12:314,right=compact?65:155;
  if(compact)fold(true);
  const top=compact?103:28,bottom=compact?170:70;
  const factor=sphere?cos(midY*rad):1;
  const density=.95*Math.min(Math.max(114,wide-left-right)/((east-west)*factor),Math.max(108,high-top-bottom)/(north-south));
  const fit=Math.floor(Math.log2(360*density/1024));
  const phoneQtp=area===qtp&&compact&&wide>=348&&sphere&&high>=465;
  const level=clamp(fit,phoneQtp?2:1,maxZoom());
  const pixels=1024*2**level/360;
  move(midX+(phoneQtp?12:right-left)/(2*pixels*factor),midY+(top-bottom)/(2*pixels),level);
  cv.focus({preventScroll:true})
 }
 function draw(area){
  const [west,south,east,north]=area.box,enabled=$(area.toggle).checked;
  const pt=xy((west+east)/2,(south+north)/2),pin=$(area.pin);
  const hit=pt&&pt[0]>=0&&pt[0]<=wide&&pt[1]>=0&&pt[1]<=high;
  pin.hidden=!enabled||!hit||z>(area===bay?3:0)||measuring;
  if(!pin.hidden){
   pin.style.left=pt[0]+'px';pin.style.top=pt[1]+'px';
   pin.classList.toggle('towest',area===bay?pt[0]>wide-123:pt[0]>98)
  }
  const shown=enabled&&+$('bayAlpha').value<100&&visible(...area.box);
  const onMap=(x,y)=>{const p=xy(x,y);return p&&p[0]>=0&&p[0]<=wide&&p[1]>=0&&p[1]<=high};
  const nearby=hit||[west,(west+east)/2,east].some(x=>[north,(north+south)/2,south].some(y=>onMap(x,y)))||
   (lon>=west&&lon<=east&&lat>=south&&lat<=north);
  $(area.scale).hidden=!shown||!nearby;
  if(!shown)return false;
  const base=ranges.find(v=>v>=limit);
  const im=image(area===qtp?'qtp/velocity-1km.png?v=12':'bohai/velocity-'+base+'.png?v=12');
  if(im){
   ct.save();ct.globalAlpha=1-$('bayAlpha').value/100;
   ct.imageSmoothingEnabled=(east-west)*sx<im.width;
   eachExtent(...area.box,(...ext)=>blit(area===bay&&base!==limit?recolor(im,base):im,...ext));
   ct.restore()
  }
  return !!nearby
 }
 function paint(){
  const one=draw(bay),two=draw(qtp);
  $('bayLegend').hidden=measuring||(!one&&!two)
 }
 const visit=()=>focus(bay),plateau=()=>focus(qtp);
 $('visitBay').onclick=$('bayMarker').onclick=visit;
 $('visitPlateau').onclick=$('qtpMarker').onclick=plateau;
 $('motion').oninput=()=>{$('baySettings').hidden=!$('motion').checked;update()};
 $('plateau').oninput=()=>update();
 $('bayAlpha').oninput=()=>{$('bayPct').textContent=$('bayAlpha').value+'%';redraw()};
 for(const el of presets)el.onclick=()=>{apply(+el.dataset.limit);update()};
 $('customRange').onclick=()=>{
  const f=$('bayCustom');f.hidden=!f.hidden;
  $('customRange').setAttribute('aria-expanded',String(!f.hidden));
  if(!f.hidden){$('limitValue').focus();$('limitValue').select()}
 };
 $('bayCustom').onsubmit=e=>{
  e.preventDefault();const v=$('limitValue').valueAsNumber;
  if(Number.isInteger(v)&&v>=1&&v<=300){apply(v);$('customRange').focus();update()}
 };
 apply(200);
 return {visit,plateau,paint}
})();
function tintLayer(c,color){
 const ctx=c.getContext('2d');ctx.globalCompositeOperation='source-in';ctx.fillStyle=color;ctx.fillRect(0,0,c.width,c.height);ctx.globalCompositeOperation='source-over'
}
function drawRims(def,folder,packed=false){
 if(!def)return;
 const span=180*def.size/(512*2**def.native);
 rectGrid(span,(i,j,...extent)=>{
  if(!def.rows[j]?.includes(i))return;
  const revision=folder==='rims'||folder==='crater-views/s8'?'?v=7':'';
  const im=image(folder+'/'+j+'/'+i+'.png'+revision,packed?def.pixels:0);
  if(im&&packed&&!im.tinted){tintLayer(im,'#ff8a2a');im.tinted=1}
  blit(im,...extent)
 })
}
function drawSeams(){
 const level=z>=7?8:z>=5?6:4;
 for(const k of Object.keys(seams||{})){
  const [w,s,e,n]=bcode(k);
  if(!visible(w,s,e,n))continue;
  eachExtent(w,s,e,n,(...extent)=>blit(image('seams/'+level+'/'+k+'/0.png'),...extent))
 }
}
function visible(w,s,e,n){return s<maxY&&n>minY&&[-360,0,360].some(k=>w+k<maxX&&e+k>minX)}
function layersOnMars(){
 if(!visible(-97,-22,110,6))return;
 if($('seams').checked)drawSeams();
 ct.globalAlpha=1-$('alpha').value/100;
 if($('large').checked){
  const id=z<=1?'l1':z<=3?'l3':z<=8?'l'+z:'l10';
  drawRims(layers[id],'crater-views/'+id,z>=9)
 }
 if($('craters').checked){
  if(z===8)drawRims(layers.s8,'crater-views/s8');
  else if(z>=9)drawRims(cat,'rims')
 }
 ct.globalAlpha=1
}
function project(){
 g.clearRect(0,0,wide,high);
 if(!sphere){
  g.drawImage(sheet,cx+(minX-lon)*R*rad,cy+(lat-maxY)*R*rad,(maxX-minX)*R*rad,(maxY-minY)*R*rad);return
 }
 const left=Math.max(0,Math.floor(cx-R)),right=Math.min(wide,Math.ceil(cx+R)),top=Math.max(0,Math.floor(cy-R)),bot=Math.min(high,Math.ceil(cy+R));
 const step=dragging?Math.max(1,Math.ceil((right-left)/520)):1;
 let w=Math.ceil((right-left)/step),h=Math.ceil((bot-top)/step);
 const im=g.createImageData(w,h),dst=im.data;
 const tex=ct.getImageData(0,0,W,H).data;
 const dark=mars?0.83:.63,shade=z>=3?0:1-z/3;
 const xscale=sx/rad,yscale=sy/rad,xc=px(lon),yc=py(0);
 for(let r=0;r<h;r++){
  const y=(cy-top-(r+.5)*step)/R, y2=1-y*y;
  for(let col=0,q=r*w*4;col<w;col++,q+=4){
   const x=(left+(col+.5)*step-cx)/R,h2=y2-x*x;if(h2<0)continue;
   const dep=Math.sqrt(h2);
   let ix=xc+Math.atan2(x,dep*v0-y*u0)*xscale,iy=yc-Math.asin(Math.max(-1,Math.min(1,dep*u0+y*v0)))*yscale;
   const k=4*((Math.min(H-1,Math.max(0,iy))|0)*W+(Math.min(W-1,Math.max(0,ix))|0));
   const light=1+shade*(Math.min(1.15,dark+.54*dep-.27*x+.17*y)-1);
   const rim=shade*(1-dep)**3;
   dst[q]=tex[k]*light+rim*(mars?64:22);dst[q+1]=tex[k+1]*light+rim*(mars?34:77);dst[q+2]=tex[k+2]*light+rim*(mars?26:130);dst[q+3]=255;
  }
 }
 const buf=offscreen(w,h);buf.getContext('2d').putImageData(im,0,0);
 if(z<=1){
  const aura=g.createRadialGradient(cx,cy,R*.99,cx,cy,R*1.13);
  aura.addColorStop(0,mars?'#ffa26a88':'#4ebaffb0');aura.addColorStop(.22,mars?'#92432335':'#208cff45');aura.addColorStop(1,'transparent');
  g.fillStyle=aura;g.fillRect(0,0,wide,high)
 }
 g.drawImage(buf,left,top,right-left,bot-top);
 if(z<=1){g.strokeStyle=mars?'#fff3d369':'#acf1ffa3';g.lineWidth=1.3;g.beginPath();g.arc(cx,cy,R,0,Math.PI*2);g.stroke()}
 buf.width=0
}
function stroke(line,color,width=1,dash=[]){
 g.beginPath();let last=null;
 for(const p of line){
  const a=xy(p[0],p[1]);
  if(a){if(!last||Math.abs(a[0]-last[0])>Math.PI*R)g.moveTo(...a);else g.lineTo(...a)}
  last=a
 }
 g.lineWidth=width;g.strokeStyle=color;g.setLineDash(dash);g.stroke();g.setLineDash([])
}
function extras(){
 if(mars&&$('grid').checked){
  for(const {code,box:[x,y,e,n]} of tiles){
   if(!visible(x,y,e,n))continue;
   stroke([[x,y],[x,n],[e,n],[e,y],[x,y]],cat?.missing.includes(code)?'#ff5a85':'#86deff',1,[5,4])
  }
 }
 if(!mars&&$('graticule').checked){
  const d=z<3?15:z<6?5:z<9?1:z<12?.1:.02;
  for(let x=Math.ceil(minX/d)*d;x<=maxX;x+=d)stroke(Array.from({length:91},(_,k)=>[x,minY+(maxY-minY)*k/90]),'#c6edff55');
  for(let y=Math.ceil(minY/d)*d;y<=maxY;y+=d)stroke(Array.from({length:181},(_,k)=>[minX+(maxX-minX)*k/180,y]),'#c6edff55')
 }
 if(vector&&$('show').checked)for(const v of vector.lines)stroke(v,'#64ffdf',2.3);
 measurePaint()
}
function paint(){
 if(!wide||!high)return;
 needed.clear();maskedCTX.clear();maskBounds.length=0;restoredCTX=false;
 try{
  geometry();textureBounds();ct.imageSmoothingEnabled=true;
  if(mars){marsBase();layersOnMars()}else {earthBase();bohai.paint()}
  for(const [url,ctrl] of active)if(!needed.has(url))ctrl.abort();
  prune();pump();project();extras();drawMaskLabels();
  showMessage()
 }catch(e){
  statusLine('Render failed','failed',true);notice('Imagery unavailable. Retry the layer.');console.error(e)
 }
}
let measuring=false,done=false,points=[],probe=null;
function distance(a,b){
 const v=sin((a[1]-b[1])*rad/2)**2+cos(a[1]*rad)*cos(b[1]*rad)*sin((a[0]-b[0])*rad/2)**2;
 return 2*radius()*asin(Math.sqrt(clamp(v,0,1)))
}
function great(a,b){
 const t=distance(a,b)/radius(),u=a[1]*rad,v=b[1]*rad,dl=(b[0]-a[0])*rad;
 const az=Math.atan2(sin(dl)*cos(v),cos(u)*sin(v)-sin(u)*cos(v)*cos(dl));
 const steps=Math.max(2,Math.ceil(t*100)),line=[a];
 for(let j=1;j<steps;j++){
  const d=j*t/steps,q=sin(u)*cos(d)+cos(u)*sin(d)*cos(az);
  line.push([wrap(a[0]+Math.atan2(sin(az)*sin(d)*cos(u),cos(d)-sin(u)*q)/rad),asin(clamp(q,-1,1))/rad])
 }
 return line.concat([b])
}
function measurePaint(){
 if(!measuring)return;
 const list=probe&&points.length?[...points,probe]:points;
 let len=0;
 for(let j=1;j<list.length;j++){
  len+=distance(list[j-1],list[j]);
  const a=great(list[j-1],list[j]);
  stroke(a,'#0b2528',4.5);stroke(a,'#6cffdc',2.6,j===points.length?[5,4]:[])
 }
 for(const p of points){
  const q=xy(...p);if(q){g.fillStyle='#c3fff7';g.strokeStyle='#081714';g.lineWidth=2;g.beginPath();g.arc(q[0],q[1],5,0,2*Math.PI);g.fill();g.stroke()}
 }
 $('length').textContent=len>=1000?+(len/1000).toFixed(3)+' km':+len.toFixed(1)+' m';
 $('measureHelp').textContent=done?'Complete':!points.length?'Pick a start point':points.length===1?'Pick an end point':'Add a point';
 $('finish').disabled=points.length<2;$('finish').textContent=done?'Resume':'Finish';$('wipe').disabled=$('stepBack').disabled=!points.length;
}
function toggleMeasure(val){measuring=val;done=false;points=[];probe=null;$('rulerPanel').hidden=!val;
 $('ruler').setAttribute('aria-pressed',String(val));cv.classList.toggle('measuring',val);
 if(val&&smallScreen())fold(true);redraw()
}
$('ruler').onclick=()=>toggleMeasure(!measuring);$('exitRuler').onclick=()=>toggleMeasure(false);
$('wipe').onclick=()=>toggleMeasure(true);$('stepBack').onclick=()=>{points.pop();probe=null;done=false;redraw()};
$('finish').onclick=()=>{done=!done;probe=null;redraw()};
function fold(val){$('settings').hidden=val;$('fold').setAttribute('aria-expanded',String(!val))}
$('fold').onclick=()=>fold(!$('settings').hidden);
fold(smallScreen());
$('earth').onclick=()=>selectPlanet(false);$('mars').onclick=$('visit').onclick=()=>selectPlanet(true);
$('globe').onclick=()=>switchMode(true);$('plane').onclick=()=>switchMode(false);
$('home').onclick=()=>{move(...origin[planet()]);stars()};
$('plus').onclick=()=>move(lon,lat,z+1);$('minus').onclick=()=>move(lon,lat,z-1);
$('all').onclick=()=>{gotoRegion();if(smallScreen())fold(true)};
$('detail').onclick=goDetail;
for(const id of ['large','craters','source','seams','grid','earthbase','clouds','graticule','alpha']){
 $(id).oninput=()=>{bad.clear();update()}
}
$('catalogNote').onclose=()=>{$('catalogBanner').hidden=false};
$('showCatalogNote').onclick=()=>$('catalogNote').showModal();
$('overlay').onclick=()=>$('attach').showModal();$('credits').onclick=$('help').onclick=()=>$('guide').showModal();
$('retryData').onclick=()=>{
 for(const url of needed)bad.delete(url);
 if(mars&&indexState==='failed')loadIndexes();
 update()
};
if(!document.fullscreenEnabled)$('full').hidden=true;
$('full').onclick=()=>document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen();
function zoomAt(x,y,d){
 const start=inverse(x,y);move(lon,lat,z+d);
 const after=inverse(x,y);
 if(start&&after&&z>0)move(lon+wrap(start[0]-after[0]),lat+start[1]-after[1])
}
let wheelTime=-Infinity,pinch=0,press,ptr=new Map();
cv.addEventListener('wheel',e=>{e.preventDefault();if(e.timeStamp-wheelTime<100)return;wheelTime=e.timeStamp;
 zoomAt(e.offsetX,e.offsetY,e.deltaY>0?-1:1)},{passive:false});
cv.ondblclick=e=>{if(measuring){if(!done&&points.length>1)$('finish').click()}else zoomAt(e.offsetX,e.offsetY,1)};
function span(){const [a,b]=ptr.values();return Math.hypot(b[0]-a[0],b[1]-a[1])}
cv.onpointerdown=e=>{
 if(e.button!==0)return;
 ptr.set(e.pointerId,[e.offsetX,e.offsetY]);cv.setPointerCapture(e.pointerId);
 if(ptr.size===1)press={x:e.offsetX,y:e.offsetY,l:lon,p:lat};else {press=null;pinch=span()}
};
cv.onpointermove=e=>{
 if(!ptr.has(e.pointerId)){
  if(measuring&&!done&&points.length){probe=inverse(e.offsetX,e.offsetY);redraw()}return
 }
 ptr.set(e.pointerId,[e.offsetX,e.offsetY]);probe=null;
 if(ptr.size>1){const now=span();if(now>pinch*1.36||now<pinch/1.36){move(lon,lat,z+(now>pinch?1:-1));pinch=now}return}
 if(!press)return;
 const dx=e.offsetX-press.x,dy=e.offsetY-press.y;
 if(Math.hypot(dx,dy)<3&&!dragging)return;
 dragging=true;
 move(press.l-dx/(R*rad*(sphere?Math.max(.12,cos(press.p*rad)):1)),press.p+dy/(R*rad))
};
cv.onpointerup=cv.onpointercancel=e=>{
 const p=inverse(e.offsetX,e.offsetY);
 if(e.type==='pointerup'&&press&&!dragging&&p&&measuring&&!done&&(!points.length||distance(points.at(-1),p)>.05))points.push(p);
 ptr.delete(e.pointerId);press=null;probe=null;
 if(!ptr.size){dragging=false;update()}
};
cv.onmouseleave=()=>{if(probe){probe=null;redraw()}};
const search=$('search'),hits=$('results');
function choices(){
 const term=search.value.trim().toUpperCase().replace('MURRAYLAB_GLOBALCTXMOSAIC_V01_','');
 hits.replaceChildren();hits.hidden=false;
 const pair=term.match(/^(-?\d+(?:\.\d+)?)\s*[,，\s]\s*(-?\d+(?:\.\d+)?)$/);
 function add(label,note,fn){
  const b=document.createElement('button');b.type='button';b.textContent=label;
  const s=document.createElement('small');s.textContent=note;b.append(s);
  b.onclick=()=>{fn();hits.hidden=true;search.value='';search.blur();if(smallScreen())fold(true)};hits.append(b)
 }
 if(pair&&+pair[1]>=-180&&+pair[1]<=360&&Math.abs(pair[2])<=90){
  add(fmt(wrap(+pair[1]),+pair[2]),'Go to',()=>move(+pair[1],+pair[2],Math.min(11,maxZoom())))
 }else if(mars){
  for(const t of tiles.filter(t=>t.code.includes(term))){
   const [x,y]=t.box;add(t.code,'View tile',()=>move(x+2,y+2,clamp(Math.floor(Math.log2(Math.min(wide*.8,high*.85)*360/4096)),3,8)))
  }
}else{
  if(!term||'BOHAI BAY'.includes(term)||term==='渤海湾')add('Bohai Bay','Vertical velocity · ±200 mm/yr',bohai.visit);
  if(!term||'QINGHAI–TIBET PLATEAU QTP'.includes(term)||term==='青藏高原')add('Qinghai–Tibet Plateau','1 km · ±50 mm/yr',bohai.plateau);
  if(!term)for(const [place,x,y] of [['East Asia',112,30],['Africa',18,7],['North America',-100,43],['South America',-60,-17],['Australia',134,-25],['Europe',13,49]])add(place,'Go to',()=>move(x,y,2))
 }
 if(!hits.firstChild)hits.textContent=mars?'Enter a CTX tile or lon, lat.':'Enter longitude, latitude.'
}
search.oninput=choices;search.onfocus=choices;
$('locate').onsubmit=e=>{e.preventDefault();choices();if(search.value.trim())hits.querySelector('button')?.click()};
document.addEventListener('pointerdown',e=>{if(!$('locate').contains(e.target))hits.hidden=true});
document.addEventListener('keydown',e=>{
 if(document.querySelector('dialog[open]')||e.ctrlKey||e.metaKey||e.altKey)return;
 if(e.key==='Escape'){hits.hidden=true;search.blur();toggleMeasure(false);return}
 if(e.target.matches('input,select,textarea'))return;
 const k=e.key,step=80/(R*rad);
 if(k==='r'||k==='R')toggleMeasure(!measuring);
 if(k==='+'||k==='=')$('plus').click();if(k==='-')$('minus').click();
 if(k==='ArrowLeft'||k==='ArrowRight')move(lon+(k==='ArrowRight'?step:-step),lat);
 if(k==='ArrowUp'||k==='ArrowDown')move(lon,lat+(k==='ArrowUp'?step:-step));
 if(measuring&&k==='Backspace')$('stepBack').click();
 if(measuring&&k==='Enter'&&!e.target.closest('button'))$('finish').click()
});
async function manifest(url){
 const ctrl=new AbortController(),timeout=setTimeout(()=>ctrl.abort(),20000);
 try{
  const res=await fetch(url,{signal:ctrl.signal,cache:'no-cache'});
  if(!res.ok)throw Error(url);
  return await res.json()
 }finally{clearTimeout(timeout)}
}
function loadIndexes(){
 indexState='loading';
 return Promise.all(['coverage.json?v=7','seams.json','crater-views/index.json?v=7'].map(manifest)).then(([a,c,e])=>{
 if(!(a.total>0&&Object.keys(c).length&&e.l10.count>0&&e.s8.count>0&&e.s8.count<=a.total))throw Error('Layer index');
 cat=a;seams=c;Object.assign(layers,e);
 tiles=[...new Set(a.tiles.concat(a.missing,Object.keys(seams)))].sort().map(code=>({code,box:bcode(code)}));
 $('total').textContent=cat.total.toLocaleString('en-US');
 $('summary').textContent='The small-crater layer covers '+a.tiles.length+' CTX tiles. '+(a.missing.length?'No small-crater data for '+a.missing.join(', ')+'.':'')+' Seam boundaries cover '+Object.keys(c).length+' tiles.';
 indexState='ready';update()
 }).catch(()=>{
  indexState='failed';if(mars)notice('Map layers could not be loaded. Select Retry.');update()
 })
}
loadIndexes();
// The Mars notice changes the available map height even without a window resize.
new ResizeObserver(()=>{
 if(cv.width!==cv.clientWidth || cv.height!==cv.clientHeight)resize();
}).observe(cv);
resize();
if(location.hash==='#mars')selectPlanet(true);
else if(location.hash==='#bohai')bohai.visit();
else if(location.hash==='#qtp')bohai.plateau();
