let vector;
function coord(pair){
 const [x,y]=pair;
 if(!Number.isFinite(x)||!Number.isFinite(y)||x < -180.00001||x>360.00001||Math.abs(y)>90.00001)
   throw Error('Coordinates are out of range. Use Mars longitude and latitude in degrees.');
 return [y,x>180?x-360:x];
}
function shp(buf){
 const dv=new DataView(buf), len=dv.byteLength, i=n=>dv.getInt32(n,true);
 if(len<100||dv.getInt32(0)!==9994||dv.getInt32(24)*2!==len)throw Error('Invalid SHP header or file length.');
 const out=[];
 for(let p=100;p<len;){
  const stop=p+8+dv.getInt32(p+4)*2;p+=8;
  if(stop-p<4||stop>len)throw Error('A record in the SHP file is damaged.');
  const type=i(p);
  if(type){
   if(![3,5,13,15,23,25].includes(type))throw Error('Choose a polygon or polyline SHP file.');
   const n=i(p+36),m=i(p+40),data=p+44+4*n;
   if(n<1||m<n||data+16*m>stop)throw Error('Invalid SHP vertex count.');
   const read=j=>i(p+44+j*4);
   for(let j=0;j<n;j++){
    const a=read(j),b=j+1<n?read(j+1):m;
    if(a<0||b>m||b<=a)throw Error('Invalid SHP part index.');
    const line=[];
    for(let k=a;k<b;k++)line.push(coord([dv.getFloat64(data+16*k,true),dv.getFloat64(data+16*k+8,true)]));
    out.push(line);
   }
  }
  p=stop;
 }
 return out;
}
function geoJSON(g,out=[]){
 if(!g)return out;
 const c=g.coordinates;
 switch(g.type){
 case 'FeatureCollection':g.features.forEach(o=>geoJSON(o,out));break;
 case 'GeometryCollection':g.geometries.forEach(o=>geoJSON(o,out));break;
 case 'Feature':geoJSON(g.geometry,out);break;
 case 'LineString':out.push(c.map(coord));break;
 case 'MultiLineString':case 'Polygon':c.forEach(a=>out.push(a.map(coord)));break;
 case 'MultiPolygon':c.forEach(p=>p.forEach(a=>out.push(a.map(coord))));break;
 default:throw Error('Only lines and polygons are supported.');
 }return out;
}
function fit(){if(vector)map.fitBounds(vector.getBounds(),{paddingTopLeft:innerWidth>660?[325,35]:[15,Math.min(innerHeight*.52,300)],paddingBottomRight:[60,50],maxZoom:12,animate:false})}
let request;
function stop(){request?.abort();request=null;$('feedback').textContent=''}
function panel(open){$('remote').hidden=!open;$('online').setAttribute('aria-expanded',String(open));if(open)$('link').focus()}
function clear(){stop();if(vector)map.removeLayer(vector);vector=null;$('controls').hidden=true;$('details').textContent=''}
function render(lines,name){
 if(!lines.length)throw Error('No boundaries found.');
 const v=L.polyline(lines,{weight:2.6,color:'#55ffe1',opacity:1,interactive:false});
 if(!v.getBounds().isValid())throw Error('No valid coordinates found.');
 if(v.getBounds().getEast()-v.getBounds().getWest()>180)throw Error('Choose a local layer that does not cross the 180° meridian.');
 clear();panel(false);vector=v.addTo(map);$('show').checked=true;$('controls').hidden=false;
 $('details').textContent=name+' · '+lines.length+(lines.length===1?' boundary':' boundaries');fit();document.getElementById('attach').close();if(name.includes('Example outline'))notice('The cyan outline is an example for display only.');
}
function report(e){$('feedback').textContent=e.message||'Unable to read this file.'}
function read(name,buf){
 if(/^\s*</.test(new TextDecoder().decode(buf.slice(0,100))))throw Error('The URL points to a web page. Enter a direct file link.');
 const lines=/\.shp$/i.test(name)?shp(buf):geoJSON(JSON.parse(new TextDecoder().decode(buf)));
 render(lines,name==='sample.shp'?'Example outline':name);
}
$('load').onclick=()=>$('file').click();
$('file').onchange=async e=>{const f=e.target.files[0];if(!f)return;stop();try{read(f.name,await f.arrayBuffer())}catch(err){report(err)}e.target.value=''};
$('demo').onclick=()=>render([[[284.249,-10.375],[284.29,-10.348],[284.327,-10.38],[284.35,-10.421],[284.3,-10.449],[284.27,-10.428],[284.249,-10.375]].map(coord)],'Example outline');
$('show').onchange=()=>{if(vector)$('show').checked?vector.addTo(map):vector.remove()};
$('fit').onclick=fit;$('remove').onclick=clear;
async function fromURL(input,auto=false){
 stop();const task=request=new AbortController();
 const timer=setTimeout(()=>task.abort(),45000);
 try{
  const url=new URL(input,document.baseURI);
  if(url.username||url.password||!(url.protocol==='https:'||(url.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(url.hostname))))throw Error('Enter a direct HTTPS file link without credentials.');
  if(url.hostname==='github.com'&&url.pathname.includes('/blob/'))throw Error('This is a GitHub preview. Use a direct file link instead.');
  const file=decodeURIComponent(url.pathname.split('/').pop());
  if(!/\.(shp|geojson|json)$/i.test(file))throw Error('Link directly to a .shp or .geojson file. ZIP files are unsupported.');
  $('feedback').textContent='Loading overlay…';
  const res=await fetch(url,{signal:task.signal,credentials:'omit',referrerPolicy:'no-referrer'});
  if(!res.ok){
   if(auto&&res.status===404&&input==='boundaries.shp'){$('feedback').textContent='';return}
   throw Error('File request returned HTTP '+res.status+'. Check the link and access permissions.');
  }
  const buf=await res.arrayBuffer();if(request!==task)return;
  read(file,buf);
 }catch(e){
  if(request!==task)return;
  if(e.name==='AbortError')report(Error('Request timed out. Check the file size and your connection.'));
  else if(e instanceof TypeError)report(Error('Unable to load this file. Check the URL, connection and CORS settings.'));
  else if(e instanceof SyntaxError)report(Error('Invalid GeoJSON. Check that the URL links directly to the file.'));
  else report(e);
 }finally{clearTimeout(timer);if(request===task)request=null}
}
$('online').onclick=()=>panel($('remote').hidden);
$('remote').onsubmit=e=>{e.preventDefault();fromURL($('link').value.trim())};
if(publishedBoundary && (/^https?:$/.test(location.protocol)||publishedBoundary.startsWith('https://')))fromURL(publishedBoundary,true);



