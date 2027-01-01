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
function showMessage(){
 const n=Array.from(waiting.values()).filter(t=>t===serial).length;
 $('busy').classList.toggle('ok',!n);$('status').textContent=n?'Loading imagery…':bad.size?'Some images unavailable':'Ready';
 $('retryData').hidden=!bad.size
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
let running=0;const pending=[];
function pump(){
 while(running<7&&pending.length){
  const [url,grid]=pending.shift();
  if(waiting.get(url)!==serial){waiting.delete(url);continue}
  running++;
  const im=new Image();im.crossOrigin='anonymous';im.referrerPolicy='no-referrer';
  im.onload=()=>end(true);im.onerror=()=>end(false);
  function end(ok){
   running--;const visible=waiting.get(url)===serial;waiting.delete(url);
   if(!visible){pump();showMessage();return}
   try{
    if(!ok)throw Error('Failed to load image');
    const c=grid?sparse(im,grid):im;
    memo.set(url,{c,bytes:c.width*c.height*4,rev:serial})
   }catch(e){bad.add(url)}
   pump();showMessage();
   clearTimeout(paintDeadline);paintDeadline=setTimeout(redraw,waiting.size?100:0)
  }
  im.src=url
 }
}
function image(url,grid=0){
 const rec=memo.get(url);
 if(rec){rec.rev=serial;return rec.c}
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
function marsBase(){
 if(!$('source').checked)return;
 if(z<2)globalImage('mars.jpg');
 const l=clamp(Math.round(Math.log2(Math.min(sx,sy)*180/512)),0,z);
 const root='https://astro.arcgis.com/arcgis/rest/services/OnMars/CTX1/MapServer/tile/';
 rectGrid(180/2**l,(i,j,x,y,e,b)=>{
  for(let d=0;d<=Math.min(2,l);d++){
   const f=2**d,url=root+(l-d)+'/'+Math.floor(j/f)+'/'+Math.floor(i/f);
   const im=image(url);
   if(im){
    ct.drawImage(im,(i%f)*512/f,(j%f)*512/f,512/f,512/f,px(x),py(y),px(e)-px(x)+.32,py(b)-py(y)+.32);
    break
   }
   if(!bad.has(url))break
  }
 })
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
// Only opaque color previews and a transparent no-data mask are public.
// The footprint uses the outer pixel edges of the WGS 84 grid.
const bohai=(()=>{
 const box=[116.269627,36.93593159701492,119.89391232862191,40.178931];
 const [west,south,east,north]=box,midX=(west+east)/2,midY=(south+north)/2;
 const ramp=["#132e93","#129bd9","#fcfcfa","#ff912c","#b2182b"];
 const stops=ramp.map(hex=>hex.slice(1).match(/../g).map(v=>parseInt(v,16)));
 const gradient='linear-gradient(90deg,'+ramp.join(',')+')';
 document.documentElement.style.setProperty('--velocity',gradient);
 const ranges=[30,50,60,100,300],presets=[...document.querySelectorAll('[data-limit]')];
 const defaultLimit=50;
 let limit=defaultLimit,customPreview=null;
 function color(i){
  const a=clamp(i,0,240),k=Math.min(3,Math.floor(a/60)),f=a-60*k;
  return stops[k].map((v,j)=>Math.round(((60-f)*v+f*stops[k+1][j])/60))
 }
 // Build a small display-color lookup only when the user chooses a custom scale.
 function recolor(im,base){
  if(customPreview)return customPreview;
  const c=offscreen(im.width,im.height),ctx=c.getContext('2d',{willReadFrequently:true});
  ctx.drawImage(im,0,0);
  const pixels=ctx.getImageData(0,0,c.width,c.height),d=pixels.data,lut=new Map();
  const key=(r,g,b)=>(r<<16)|(g<<8)|b;
  for(let i=0;i<=240;i++)lut.set(key(...color(i)),color(120+(i-120)*base/limit));
  for(let i=0;i<d.length;i+=4){
   if(!d[i+3])continue;
   const v=lut.get(key(d[i],d[i+1],d[i+2]));
   if(v){d[i]=v[0];d[i+1]=v[1];d[i+2]=v[2]}
  }
  ctx.putImageData(pixels,0,0);customPreview=c;return c
 }
 function apply(value){
  limit=value;customPreview=null;
  for(const el of presets)el.setAttribute('aria-pressed',String(+el.dataset.limit===limit));
  $('customRange').setAttribute('aria-pressed',String(!presets.some(el=>+el.dataset.limit===limit)));
  const label=n=>n===0?'0':(n<0?'−':'+')+Math.abs(n);
  $('bayTicks').replaceChildren(...[-1,-.5,0,.5,1].map(f=>{
   const t=document.createElement('span');t.textContent=label(f*limit);return t
  }));
  $('bayCustom').hidden=true;$('customRange').setAttribute('aria-expanded','false');
 }
 function visit(){
  if(mars)return;
  $('motion').checked=true;$('baySettings').hidden=false;
  if(+$('bayAlpha').value>=100){$('bayAlpha').value='20';$('bayPct').textContent='20%'}
  if(smallScreen())fold(true);
  // Fit the geographic footprint in the unobstructed part of the map.
  const compact=smallScreen(),left=compact?12:314,right=compact?65:98;
  const top=compact?119:28,bottom=compact?146:90;
  const spaceX=Math.max(118,wide-left-right),spaceY=Math.max(105,high-top-bottom);
  const factor=sphere?cos(midY*rad):1;
  const density=.94*Math.min(spaceX/((east-west)*factor),spaceY/(north-south));
  const level=clamp(Math.floor(Math.log2(360*density/1024)),2,maxZoom());
  const pixels=1024*2**level/360;
  move(midX-(left-right)/(2*pixels*factor),midY+(top-bottom)/(2*pixels),level);
  cv.focus({preventScroll:true})
 }
 function position(){
  const pt=xy(midX,midY),enabled=$('motion').checked;
  const pin=$('bayMarker'),legend=$('bayLegend');
  const hit=pt && pt[0]>=0 && pt[0]<=wide && pt[1]>=0 && pt[1]<=high;
  pin.hidden=!enabled||!hit||z>3||measuring;
  if(!pin.hidden){
   pin.style.left=pt[0]+'px';pin.style.top=pt[1]+'px';
   pin.classList.toggle('towest',pt[0]>wide-161)
  }
  legend.hidden=!enabled||measuring||+$('bayAlpha').value===100||(!hit&&!visible(...box));
 }
 function paint(){
  position();
  if(!$('motion').checked||+$('bayAlpha').value===100)return;
  eachExtent(...box,(...extent)=>{
   const base=ranges.find(v=>v>=limit);
   // All previews preserve the source sign. Blue is negative and red is positive.
   const im=image('bohai/velocity-'+base+'.png?v=11');
   if(!im)return;
   ct.save();
   ct.globalAlpha=1-$('bayAlpha').value/100;
   // Once pixels are resolved, keep sharp valid/no-data boundaries.
   ct.imageSmoothingEnabled=(east-west)*sx<im.width;
   blit(limit===base?im:recolor(im,base),...extent);
   ct.restore()
  })
 }
 $('visitBay').onclick=$('bayMarker').onclick=visit;
 $('motion').oninput=()=>{$('baySettings').hidden=!$('motion').checked;update()};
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
 apply(defaultLimit);
 return {visit,paint}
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
 geometry();textureBounds();
 ct.imageSmoothingEnabled=true;
 if(mars){marsBase();layersOnMars()}else {earthBase();bohai.paint()}
 prune();pump();showMessage();
 try{project();extras()}catch(e){notice('Imagery unavailable. Retry the layer.');console.error(e)}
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
$('retryData').onclick=()=>{if(!cat)location.reload();else{bad.clear();update()}};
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
 }else if(!term||'BOHAI BAY'.includes(term)||term==='渤海湾'){
  add('Bohai Bay','Vertical land motion',bohai.visit);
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
async function manifest(url){const res=await fetch(url);if(!res.ok)throw Error(url);return res.json()}
Promise.all(['coverage.json?v=7','seams.json','crater-views/index.json?v=7'].map(manifest)).then(([a,c,e])=>{
 if(!(a.total>0&&e.l10.count>0&&e.s8.count>0&&e.s8.count<=a.total))throw Error('Layer index');
 cat=a;seams=c;Object.assign(layers,e);
 tiles=[...new Set(a.tiles.concat(a.missing,Object.keys(seams)))].sort().map(code=>({code,box:bcode(code)}));
 $('total').textContent=cat.total.toLocaleString('en-US');
 $('summary').textContent='The small-crater layer covers '+a.tiles.length+' CTX tiles. '+(a.missing.length?'No small-crater data for '+a.missing.join(', ')+'.':'')+' Seam boundaries cover '+Object.keys(c).length+' tiles.';
 update()
}).catch(err=>{bad.add('index');notice('Map layers could not be loaded. Select Retry.');showMessage()});
// The Mars notice changes the available map height even without a window resize.
new ResizeObserver(()=>{
 if(cv.width!==cv.clientWidth || cv.height!==cv.clientHeight)resize();
}).observe(cv);
resize();
if(location.hash==='#mars')selectPlanet(true);
else if(location.hash==='#bohai')bohai.visit();
