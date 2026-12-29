'use strict';
// Display the original CTX mosaic edges as unfilled raster outlines.
(() => {
 const toggle=$('seams'), info=$('seamInfo');
 const pane=map.createPane('seams');
 Object.assign(pane.style,{zIndex:330,pointerEvents:'none'});
 const sheet=L.DomUtil.create('canvas','leaflet-layer',pane);
 sheet.setAttribute('aria-hidden','true');
 Object.assign(sheet.style,{position:'absolute',opacity:'.90'});
 const cache=new Map();
 let index, revision=0;

 function status(msg=''){
   info.textContent=msg;
   info.hidden=!msg;
 }
 // At full detail, each scanline in the PNG stores a nonempty 32 x 32
 // transparent bitmap cell. Its first 16 alpha bits locate the cell.
 // Retain only nontransparent pixels for the current view.
 function pixels(image){
   if(image.width!==1040 || image.height>15376)throw Error('Invalid seam image');
   const work=document.createElement('canvas');
   const ctx=work.getContext('2d',{willReadFrequently:true});
   const points=[];
   work.width=1040;work.height=Math.min(1024,image.height);
   for(let head=0;head<image.height;head+=work.height){
     const rows=Math.min(work.height,image.height-head);
     ctx.clearRect(0,0,1040,rows);
     ctx.drawImage(image,0,head,1040,rows,0,0,1040,rows);
     const a=ctx.getImageData(0,0,1040,rows).data;
     for(let row=0,i=3;row<rows;row++){
       let cell=0;
       for(let k=0;k<16;k++,i+=4)cell=cell*2+(a[i]>0);
       const x=(cell&255)*32,y=(cell>>8)*32;
       for(let k=0;k<1024;k++,i+=4){
         if(a[i])points.push(((y+(k>>5))<<12)|(x+(k&31)));
       }
     }
   }
   work.width=work.height=0;
   return Uint32Array.from(points);
 }
 function load(tile){
   if(!cache.has(tile.src)){
     const image=new Image();
     image.referrerPolicy='no-referrer';
     image.src=tile.src;
     const data=image.decode().then(()=>tile.hi?pixels(image):image);
     cache.set(tile.src,data);
   }
   return cache.get(tile.src);
 }
 function drawDetail(ctx,width,height,images){
   const frame=ctx.createImageData(width,height);
   const out=new Uint32Array(frame.data.buffer);
   const lime=new Uint32Array(new Uint8Array([184,255,105,255]).buffer)[0];
   for(const {left,top,right,bottom,img} of images){
     if(!img)continue;
     const dx=(right-left)/3968,dy=(bottom-top)/3968;
     for(let i=0;i<img.length;i++){
       const x=left+Math.floor(((img[i]&4095)+.5)*dx);
       const y=top+Math.floor(((img[i]>>12)+.5)*dy);
       if(x<0||y<0||x>=width||y>=height)continue;
       const j=y*width+x;
       out[j]=lime;
       if(x+1<width)out[j+1]=lime;
       if(y+1<height)out[j+width]=lime;
     }
   }
   ctx.putImageData(frame,0,0);
 }
 function visible(z){
   const level=z>=9?12:z>=7?8:z>=5?6:4;
   const hi=level===12, side=hi?12:1, span=4/side;
   const b=map.getBounds(),bb=[b.getWest(),b.getSouth(),b.getEast(),b.getNorth()];
   const items=[];
   for(const [name,parts] of Object.entries(index)){
     const extent=bcode(name);
     if(!intersects(extent,bb))continue;
     const [w,,,n]=extent;
     for(const id of hi?parts:[0]){
       const x=w+(id%side)*span,y=n-Math.floor(id/side)*span;
       if(!intersects([x,y-span,x+span,y],bb))continue;
       const a=map.latLngToContainerPoint([y,x]),c=map.latLngToContainerPoint([y-span,x+span]);
       items.push({hi,src:'seams/'+level+'/'+name+'/'+id+'.png',left:a.x,top:a.y,right:c.x,bottom:c.y});
     }
   }
   return items;
 }
 async function refreshSeams(){
   const current=++revision;
   rimStatus();
   if(!toggle.checked){
     cache.clear();sheet.width=sheet.height=0;status();return;
   }
   status('Loading seams…');
   try{
     if(!index)index=await manifest('seams.json');
     if(current!==revision)return;
     const zoom=map.getZoom(),items=visible(zoom);
     const keep=new Set(items.map(t=>t.src));
     for(const src of cache.keys())if(!keep.has(src))cache.delete(src);
     let next=0,missing=0;
     async function run(){
       while(next<items.length&&current===revision){
         const tile=items[next++];
         try{tile.img=await load(tile)}
         catch(e){if(current===revision){cache.delete(tile.src);missing++}}
       }
     }
     await Promise.all(Array.from({length:Math.min(6,items.length)},run));
     if(current!==revision)return;
     const {x:width,y:height}=map.getSize();
     L.DomUtil.setPosition(sheet,map.containerPointToLayerPoint([0,0]));
     sheet.width=width;sheet.height=height;
     const ctx=sheet.getContext('2d');
     if(zoom>=9)drawDetail(ctx,width,height,items);
     else for(const {img,left,top,right,bottom} of items){
       if(img)ctx.drawImage(img,left,top,right-left,bottom-top);
     }
     sheet.style.visibility='visible';
     status(missing?'Some seams failed to load. Toggle to retry.':items.length?'':'No seam image in view');
   }catch(e){if(current===revision)status('Seams unavailable. Toggle to retry.')}
 }
 toggle.addEventListener('change',refreshSeams);
 map.on('zoomstart',()=>{revision++;sheet.style.visibility='hidden'});
 map.on('moveend',()=>{if(toggle.checked)refreshSeams()});
 if(toggle.checked)refreshSeams();
})();
