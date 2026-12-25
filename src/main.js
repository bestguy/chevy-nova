import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createMirror } from './mirror.js';

// ───────────────────────── constants & helpers
function mulberry(a){return()=>{a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}
const R = mulberry(1975);
const rr = (a,b)=>a+R()*(b-a);
const pick = a=>a[Math.floor(R()*a.length)];
const clamp = (v,a,b)=>Math.max(a,Math.min(b,v));
const lerp = (a,b,t)=>a+(b-a)*t;
const smooth = (a,b,x)=>{const t=clamp((x-a)/(b-a),0,1);return t*t*(3-2*t)};
const C = h=>new THREE.Color(h);
const $ = id=>document.getElementById(id);

// PS1-style vertex snapping (the wobble). The snap grid is shared so it can follow the render resolution.
const ps1Grid = {value: new THREE.Vector2(220, 165)};
function ps1(mat){
  mat.onBeforeCompile = s=>{
    s.uniforms.ps1Grid = ps1Grid;
    s.vertexShader = 'uniform vec2 ps1Grid;\n' + s.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
      if (gl_Position.w > 0.05) { gl_Position.xy = floor(gl_Position.xy / gl_Position.w * ps1Grid + 0.5) / ps1Grid * gl_Position.w; }`);
  };
  return mat;
}
const lam = o=>ps1(new THREE.MeshLambertMaterial(Object.assign({flatShading:true}, o)));

// tiny merged-mesh builder (no normals: every material is flat-shaded from screen-space derivatives)
class MB{
  constructor(){this.p=[];this.c=[];this.u=[]}
  tri(a,b,c,col,ua,ub,uc){
    this.p.push(a[0],a[1],a[2],b[0],b[1],b[2],c[0],c[1],c[2]);
    for(let i=0;i<3;i++)this.c.push(col.r,col.g,col.b);
    this.u.push(ua?ua[0]:0,ua?ua[1]:0,ub?ub[0]:0,ub?ub[1]:0,uc?uc[0]:0,uc?uc[1]:0);
  }
  quad(a,b,c,d,col,uv){uv=uv||[];this.tri(a,b,c,col,uv[0],uv[1],uv[2]);this.tri(a,c,d,col,uv[0],uv[2],uv[3])}
  flat(x0,z0,x1,z1,y,col,uv){this.quad([x0,y,z0],[x1,y,z0],[x1,y,z1],[x0,y,z1],col,uv)}
  box(x0,y0,z0,x1,y1,z1,col,top){
    const t=top||col;
    this.quad([x0,y0,z1],[x1,y0,z1],[x1,y1,z1],[x0,y1,z1],col);
    this.quad([x1,y0,z0],[x0,y0,z0],[x0,y1,z0],[x1,y1,z0],col);
    this.quad([x1,y0,z1],[x1,y0,z0],[x1,y1,z0],[x1,y1,z1],col);
    this.quad([x0,y0,z0],[x0,y0,z1],[x0,y1,z1],[x0,y1,z0],col);
    this.quad([x0,y1,z1],[x1,y1,z1],[x1,y1,z0],[x0,y1,z0],t);
  }
  mesh(mat){
    const g=new THREE.BufferGeometry();
    g.setAttribute('position',new THREE.Float32BufferAttribute(this.p,3));
    g.setAttribute('color',new THREE.Float32BufferAttribute(this.c,3));
    g.setAttribute('uv',new THREE.Float32BufferAttribute(this.u,2));
    g.computeBoundingSphere();
    return new THREE.Mesh(g,mat);
  }
}
// the map is big, so static geometry is bucketed into 640 m chunks that three.js can frustum-cull
const CH=640;
class Chunks{
  constructor(){this.m=new Map()}
  at(x,z){const k=Math.floor(x/CH)+','+Math.floor(z/CH);let b=this.m.get(k);if(!b){b=new MB();this.m.set(k,b)}return b}
  add(mat){for(const b of this.m.values())if(b.p.length)scene.add(b.mesh(mat))}
}

function canvasTex(w,h,draw){
  const cv=document.createElement('canvas');cv.width=w;cv.height=h;draw(cv.getContext('2d'),w,h);
  const t=new THREE.CanvasTexture(cv);t.magFilter=THREE.NearestFilter;t.minFilter=THREE.NearestFilter;t.generateMipmaps=false;
  t.colorSpace=THREE.SRGBColorSpace;t.wrapS=t.wrapT=THREE.RepeatWrapping;return t;
}

// ───────────────────────── renderer / scene
const canvas=$('c');
const renderer=new THREE.WebGLRenderer({canvas,antialias:false});
renderer.setPixelRatio(1);
renderer.autoClear=false;
const scene=new THREE.Scene();
scene.fog=new THREE.Fog(0xd98a5a,90,1900);
const camera=new THREE.PerspectiveCamera(62,1,1,3200);
let LINES=600;                                              // vertical render resolution; press L in game to cycle 300 / 450 / 600
const dashEl=$('dash'), dashCtx=dashEl.getContext('2d'), dashBg=document.createElement('canvas');
let dashBgReady=false, dashGen=0;
function resizeDash(s){
  const cssW=dashEl.clientWidth||Math.min(innerWidth*0.96,780), w=Math.max(1,Math.round(cssW/s)), h=Math.max(1,Math.round(cssW*120/540/s));
  if(dashEl.width===w&&dashEl.height===h&&dashGen)return;
  dashEl.width=w;dashEl.height=h;
  const svg=$('dashTpl').content.firstElementChild.cloneNode(true);
  svg.setAttribute('width',w);svg.setAttribute('height',h);
  const xml=new XMLSerializer().serializeToString(svg), gen=++dashGen, img=new Image();
  img.onload=()=>{
    if(gen!==dashGen)return;
    dashBg.width=w;dashBg.height=h;
    const g=dashBg.getContext('2d');g.clearRect(0,0,w,h);g.drawImage(img,0,0,w,h);
    dashBgReady=true;
    if(!G&&typeof S!=='undefined')drawDash();
  };
  img.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(xml);
}
const SIGN_W=800, SIGN_H=140, signEl=$('street'), signCtx=signEl.getContext('2d');
let signDirty=true;
function resizeSign(s){
  const cssW=signEl.clientWidth||Math.min(innerWidth*0.96,SIGN_W), w=Math.max(1,Math.round(cssW/s)), h=Math.max(1,Math.round(cssW*SIGN_H/SIGN_W/s));
  if(signEl.width===w&&signEl.height===h)return;
  signEl.width=w;signEl.height=h;signDirty=true;
}
const FUEL_W=220, FUEL_H=166, fuelEl=$('fuelP'), fuelCtx=fuelEl.getContext('2d'), fuelTmp=document.createElement('canvas'), fuelTmpCtx=fuelTmp.getContext('2d',{willReadFrequently:true});
function resizeFuel(s){
  const cssW=fuelEl.clientWidth||Math.min(232,innerWidth*0.26), w=Math.max(1,Math.round(cssW/s)), h=Math.max(1,Math.round(cssW*FUEL_H/FUEL_W/s));
  if(fuelEl.width===w&&fuelEl.height===h)return;
  fuelEl.width=fuelTmp.width=w;fuelEl.height=fuelTmp.height=h;
}
const OV_W=940, OV_H=286, ovEl=$('ovCanvas'), ovCtx=ovEl.getContext('2d'), ovTmp=document.createElement('canvas'), ovTmpCtx=ovTmp.getContext('2d',{willReadFrequently:true});
const ovText={msg:"Wayne's low on gas - see how far he can make it around Honolulu!",sub:'Grab gas cans and collect empties for gas money to fill up at gas stations.',go:'Loading Honolulu\u2026'};
let ovDirty=true, ovBlink=true;
function resizeOv(s){
  const cssW=ovEl.clientWidth||Math.min(OV_W,innerWidth*0.92), w=Math.max(1,Math.round(cssW/s)), h=Math.max(1,Math.round(cssW*OV_H/OV_W/s));
  if(ovEl.width===w&&ovEl.height===h)return;
  ovEl.width=ovTmp.width=w;ovEl.height=ovTmp.height=h;ovDirty=true;
}
const PAUSE_W=820, PAUSE_H=320, pauseEl=$('pauseCanvas'), pauseCtx=pauseEl.getContext('2d'), pauseTmp=document.createElement('canvas'), pauseTmpCtx=pauseTmp.getContext('2d',{willReadFrequently:true});
let pauseDirty=true;
function resizePause(s){
  const cssW=pauseEl.clientWidth||Math.min(PAUSE_W,innerWidth*0.92), w=Math.max(1,Math.round(cssW/s)), h=Math.max(1,Math.round(cssW*PAUSE_H/PAUSE_W/s));
  if(pauseEl.width===w&&pauseEl.height===h)return;
  pauseEl.width=pauseTmp.width=w;pauseEl.height=pauseTmp.height=h;pauseDirty=true;
}
const TOAST_W=900, TOAST_H=92, toastEl=$('toast'), toastCtx=toastEl.getContext('2d'), toastTmp=document.createElement('canvas'), toastTmpCtx=toastTmp.getContext('2d',{willReadFrequently:true});
let toastStr='', toastDirty=false;
function resizeToast(s){
  const cssW=toastEl.clientWidth||Math.min(TOAST_W,innerWidth*0.94), w=Math.max(1,Math.round(cssW/s)), h=Math.max(1,Math.round(cssW*TOAST_H/TOAST_W/s));
  if(toastEl.width===w&&toastEl.height===h)return;
  toastEl.width=toastTmp.width=w;toastEl.height=toastTmp.height=h;if(toastStr)toastDirty=true;
}
let mirror=null;
function resize(){
  const s=Math.max(1,innerHeight/LINES);                    // stretch factor to fill the window (hard pixel edges)
  renderer.setSize(Math.round(innerWidth/s),Math.round(innerHeight/s),false);
  ps1Grid.value.set(220,165).multiplyScalar(LINES/300);     // keep the vertex wobble the same size in screen pixels
  camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();
  resizeDash(s);resizeSign(s);resizeFuel(s);resizeOv(s);resizePause(s);resizeToast(s);if(mirror)mirror.resize(s);
}
addEventListener('resize',resize);
addEventListener('orientationchange',()=>setTimeout(resize,140));
resize();
if(document.fonts){
  const markFonts=()=>{ovDirty=true;pauseDirty=true;if(toastStr)toastDirty=true};
  if(document.fonts.load)document.fonts.load('400 35px "Luckiest Guy"').then(markFonts);
  if(document.fonts.ready)document.fonts.ready.then(markFonts);
}

const hemi=new THREE.HemisphereLight(0xffffff,0x444444,1);scene.add(hemi);
const sun=new THREE.DirectionalLight(0xffffff,1);scene.add(sun);scene.add(sun.target);

// sky dome
const skyU={top:{value:C(0)},hor:{value:C(0)},sunDir:{value:new THREE.Vector3()},sunCol:{value:C(0xffb060)},night:{value:0},moonDir:{value:new THREE.Vector3(0.45,0.5,-0.74).normalize()}};
mirror=createMirror($('mirror'),skyU);
mirror.resize(Math.max(1,innerHeight/LINES));
const sky=new THREE.Mesh(new THREE.SphereGeometry(2600,24,12),new THREE.ShaderMaterial({
  uniforms:skyU,side:THREE.BackSide,depthWrite:false,fog:false,
  vertexShader:`varying vec3 vDir;void main(){vDir=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`,
  fragmentShader:`varying vec3 vDir;uniform vec3 top,hor,sunDir,sunCol,moonDir;uniform float night;
    void main(){vec3 d=normalize(vDir);float h=floor(max(d.y,0.0)*28.0)/28.0;
      vec3 c=mix(hor,top,pow(h,0.5));
      float s=max(dot(d,sunDir),0.0);
      c+=sunCol*pow(s,10.0)*0.55*(1.0-night);
      c=mix(c,vec3(1.0,0.82,0.45),step(0.9965,s)*step(0.0,d.y)*(1.0-night));
      float m=max(dot(d,moonDir),0.0);
      c=mix(c,vec3(0.9,0.92,1.0),step(0.9985,m)*night);
      gl_FragColor=vec4(c,1.0);
      #include <colorspace_fragment>
    }`}));
sky.frustumCulled=false;sky.renderOrder=-10;scene.add(sky);

// stars
let stars;
{
  const p=[];for(let i=0;i<500;i++){const a=R()*Math.PI*2,y=rr(0.05,1),r=Math.sqrt(1-y*y);p.push(Math.cos(a)*r*2500,y*2500,Math.sin(a)*r*2500)}
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(p,3));
  stars=new THREE.Points(g,new THREE.PointsMaterial({color:0xffffff,size:1.5,sizeAttenuation:false,transparent:true,opacity:0,fog:false,depthWrite:false}));
  stars.frustumCulled=false;stars.renderOrder=-9;scene.add(stars);
}

// materials shared by the world: four building facade styles so hotels, houses, shops and parking decks read distinctly
function bldStyle(drawMap,drawGlow){
  return lam({vertexColors:true,map:canvasTex(64,64,drawMap),emissiveMap:canvasTex(64,64,drawGlow),emissive:0xffffff,emissiveIntensity:0,side:THREE.DoubleSide});
}
const bldMats={
  // Waikiki hotels & condos: horizontal concrete lanai slabs with recessed dark balcony bays
  lanai:bldStyle(
    g=>{g.fillStyle='#fff';g.fillRect(0,0,64,64);for(let y=0;y<8;y++){const py=y*8;g.fillStyle='#46566c';g.fillRect(0,py,64,5);g.fillStyle='#dedee2';for(let x=0;x<4;x++)g.fillRect(x*16,py,2,5);g.fillStyle='#c4c4ca';g.fillRect(0,py+5,64,1)}},
    g=>{g.fillStyle='#000';g.fillRect(0,0,64,64);for(let y=0;y<8;y++)for(let x=0;x<4;x++){const r=R();if(r<0.44){g.fillStyle=r<0.06?'#8fd8ff':r<0.24?'#ffd47e':'#ffb54c';g.fillRect(x*16+3,y*8+1,11,4)}}}
  ),
  // Honolulu plantation & residential houses: subtle clapboard siding + framed jalousie windows
  house:bldStyle(
    g=>{g.fillStyle='#fff';g.fillRect(0,0,64,64);g.fillStyle='#efefef';for(let y=0;y<64;y+=4)g.fillRect(0,y,64,1);for(let y=0;y<4;y++)for(let x=0;x<4;x++){g.fillStyle='#e4e4e4';g.fillRect(x*16+3,y*16+4,10,9);g.fillStyle='#4a5e6e';g.fillRect(x*16+4,y*16+5,8,7);g.fillStyle='#62788a';g.fillRect(x*16+4,y*16+7,8,1);g.fillRect(x*16+4,y*16+10,8,1)}},
    g=>{g.fillStyle='#000';g.fillRect(0,0,64,64);for(let y=0;y<4;y++)for(let x=0;x<4;x++){const r=R();if(r<0.42){g.fillStyle=r<0.04?'#9ee0ff':r<0.25?'#ffd27a':'#ffaa44';g.fillRect(x*16+4,y*16+5,8,7)}}}
  ),
  // retail, commercial & offices: wide glazed strip-window bays
  shop:bldStyle(
    g=>{g.fillStyle='#fff';g.fillRect(0,0,64,64);for(let y=0;y<8;y++){const py=y*8;g.fillStyle='#3f5870';g.fillRect(0,py+1,64,5);g.fillStyle='#728496';for(let x=0;x<8;x++)g.fillRect(x*8,py+1,1,5);g.fillStyle='#dcdce2';for(let x=0;x<4;x++)g.fillRect(x*16,py+1,2,5)}},
    g=>{g.fillStyle='#000';g.fillRect(0,0,64,64);for(let y=0;y<8;y++)for(let x=0;x<4;x++){const r=R();if(r<0.58){g.fillStyle=r<0.12?'#9ce4ff':r<0.36?'#fff0b8':'#ffd070';g.fillRect(x*16+2,y*8+1,13,5)}}}
  ),
  // parking structures: concrete deck rails with dark open ventilation slits and faint fluorescent glow
  deck:bldStyle(
    g=>{g.fillStyle='#fff';g.fillRect(0,0,64,64);for(let y=0;y<8;y++){const py=y*8;g.fillStyle='#383b44';g.fillRect(0,py+1,64,4);g.fillStyle='#e2e2e0';for(let x=0;x<4;x++)g.fillRect(x*16,py,3,6)}},
    g=>{g.fillStyle='#000';g.fillRect(0,0,64,64);g.fillStyle='#5c5644';for(let y=0;y<8;y++)for(let x=0;x<4;x++)if(R()<0.7)g.fillRect(x*16+4,y*8+1,10,1)}
  ),
};
const bldMatList=Object.values(bldMats);
const worldMat=lam({vertexColors:true,side:THREE.DoubleSide});
const layer=n=>lam({vertexColors:true,side:THREE.DoubleSide,polygonOffset:true,polygonOffsetFactor:-n,polygonOffsetUnits:-n});
const bulbMat=ps1(new THREE.MeshBasicMaterial({color:0x888888,side:THREE.DoubleSide}));
const glowTex=canvasTex(32,32,(g)=>{const gr=g.createRadialGradient(16,16,0,16,16,16);gr.addColorStop(0,'rgba(255,200,110,1)');gr.addColorStop(1,'rgba(255,200,110,0)');g.fillStyle='#000';g.fillRect(0,0,32,32);g.fillStyle=gr;g.fillRect(0,0,32,32)});
const glowMat=new THREE.MeshBasicMaterial({map:glowTex,transparent:true,opacity:0,blending:THREE.AdditiveBlending,side:THREE.DoubleSide,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-5,polygonOffsetUnits:-5});
const oceanMat=new THREE.MeshLambertMaterial({color:0x1b6f8f,flatShading:true});
const hillMat=new THREE.MeshLambertMaterial({color:0x5a6a48,flatShading:true,fog:false,side:THREE.DoubleSide});

// ───────────────────────── world: real Honolulu, baked by tools/build_map.py from OpenStreetMap + elevation tiles
let G=null, B=null, mapTheta=0, startHint=[-250,150];     // height grid, map bounds, rotation (rad), Waikiki start hint
const stations=[];                          // {x,z}
const barriers=[], EDGE=60;                 // the car is kept EDGE metres inside the map bounds
const blinkMat=ps1(new THREE.MeshBasicMaterial({color:0xff8a00,side:THREE.DoubleSide}));
const HC=64, bHash=new Map(), blds=[];      // building collision polygons, spatial hash
const zones=[];                             // named parks, beaches, golf courses, zoo: {n,k,p,x0,x1,z0,z1}
const RC=32, rHash=new Map();               // road segments, spatial hash
let SEG=null, SEGN=null, SEGR=null, roadNames=[], canSegs=[];
const nameBox=[];                           // per street: [minx,maxx,minz,maxz], to decide which way its block numbers run

// terrain height (m). Uses the same diagonal split as the terrain mesh so the car sits exactly on it.
function H(x,z){
  const fx=clamp((x-G.x0)/G.cell,0,G.nx-1.001), fz=clamp((z-G.z0)/G.cell,0,G.nz-1.001), i=fx|0, j=fz|0, u=fx-i, v=fz-j, a=G.h, k=j*G.nx+i;
  return u>v ? a[k]+u*(a[k+1]-a[k])+v*(a[k+G.nx+1]-a[k+1]) : a[k]+v*(a[k+G.nx]-a[k])+u*(a[k+G.nx+1]-a[k+G.nx]);
}
function cls(x,z){const i=clamp(Math.round((x-G.x0)/G.cell),0,G.nx-1), j=clamp(Math.round((z-G.z0)/G.cell),0,G.nz-1);return G.c.charCodeAt(j*G.nx+i)-48}

function inBuilding(x,z){
  const list=bHash.get(Math.floor(x/HC)*8192+Math.floor(z/HC));if(!list)return false;
  for(const b of list){
    if(x<b.x0||x>b.x1||z<b.z0||z>b.z1)continue;
    const p=b.p,n=p.length/2;let ins=false;
    for(let i=0,j=n-1;i<n;j=i++){const xi=p[i*2],zi=p[i*2+1],xj=p[j*2],zj=p[j*2+1];if((zi>z)!==(zj>z)&&x<(xj-xi)*(z-zi)/(zj-zi)+xi)ins=!ins}
    if(ins)return true;
  }
  return false;
}
function zoneAt(x,z){
  for(const zn of zones){
    if(x<zn.x0||x>zn.x1||z<zn.z0||z>zn.z1)continue;
    const p=zn.p,n=p.length/2;let ins=false;
    for(let i=0,j=n-1;i<n;j=i++){const xi=p[i*2],zi=p[i*2+1],xj=p[j*2],zj=p[j*2+1];if((zi>z)!==(zj>z)&&x<(xj-xi)*(z-zi)/(zj-zi)+xi)ins=!ins}
    if(ins)return zn;
  }
  return null;
}
// nearest road(s) to a point: out.m = metres outside the road edge (negative = on it), out.a / out.b = street names
const _near=new Map();
function roadAt(x,z,out){
  _near.clear();out.m=1e9;
  const cx=Math.floor(x/RC),cz=Math.floor(z/RC);
  for(let dx=-1;dx<=1;dx++)for(let dz=-1;dz<=1;dz++){
    const list=rHash.get((cx+dx)*8192+(cz+dz));if(!list)continue;
    for(const s of list){
      const ax=SEG[s*5],az=SEG[s*5+1],bx=SEG[s*5+2],bz=SEG[s*5+3],ex=bx-ax,ez=bz-az;
      const t=clamp(((x-ax)*ex+(z-az)*ez)/(ex*ex+ez*ez||1),0,1), m=Math.hypot(x-ax-ex*t,z-az-ez*t)-SEG[s*5+4];
      if(m<out.m)out.m=m;
      const n=SEGN[s];if(n>=0&&m<2.5){const e=_near.get(n);if(!e||m<e.m)_near.set(n,{n,m,r:Math.max(SEGR[s],e?e.r:0),ex,ez})}
    }
  }
  const names=[..._near.entries()].sort((p,q)=>q[1].r-p[1].r);
  out.a=names[0]?roadNames[names[0][0]]:'';out.b=names[1]?roadNames[names[1][0]]:'';out.ad=names[0]&&names[0][1];out.bd=names[1]&&names[1][1];
  return out;
}
const plain=n=>n.normalize('NFD').replace(/[\u0300-\u036f]/g,'');
const short=n=>n.replace(/ Avenue$/,' Ave').replace(/ Street$/,' St').replace(/ Boulevard$/,' Blvd').replace(/ Road$/,' Rd').replace(/ Drive$/,' Dr').replace(/ Highway$/,' Hwy').replace(/ Place$/,' Pl').replace(/ Lane$/,' Ln');

const PAL={
  H:[0xf7efe0,0xf2e4cc,0xead8be,0xf6dcd4,0xe8eef4,0xf5e8c8].map(C),
  A:[0xeae4d6,0xd8e4ea,0xf0dcd0,0xe6e8e0,0xdcd4c4,0xcfdce8].map(C),
  h:[0xf5ebd2,0xc8e0c4,0xf4d8b8,0xbcd8e6,0xf2e4a8,0xe8d0c4,0xd8e8d8,0xf7f2e4].map(C),
  R:[0xf4c6b8,0xf7e3b5,0xa9e0d6,0xf2a7a0,0xffe9c9,0xe8b4d8,0x9fd0e8,0xf0d090].map(C),
  O:[0xb8cce0,0xc8d4dc,0xd8dce0,0xa4bcd0,0xd0ccc2].map(C),
  S:[0xe8dec6,0xd8d0b8,0xc8d4c0,0xe2ceb0].map(C),
  C:[0xf4eee2,0xe8dcc8,0xdfd4c4].map(C),
  P:[0xbab8b2,0xa8a8a4,0xc6c2b8,0x9e9c98].map(C),
};
PAL.g=PAL.P;PAL.s=PAL.S;PAL.y=PAL.R;
const roofCols=[0x9e543c,0x3f6b56,0x584d46,0x4e5662,0x8c4c38,0x6e5a48].map(C);
const shopNames=['SHAVE ICE','POKE','TIKI BAR','LEI STAND','MOTEL','SURF SHOP','LOCO MOCO','ALOHA','UKULELES','MAI TAI','LUAU','SPAM MUSUBI'];
const poleC=C(0x555566);

function buildWorld(data){
  B={x0:data.bounds[0],z0:data.bounds[1],x1:data.bounds[2],z1:data.bounds[3]};
  mapTheta=(data.theta||0)*Math.PI/180;
  if(data.startHint)startHint=data.startHint;
  const g=data.grid;G={x0:g.x0,z0:g.z0,cell:g.cell,nx:g.nx,nz:g.nz,c:g.c,h:Float32Array.from(g.h,v=>v/10)};
  const worldC=new Chunks(), walkC=new Chunks(), roadC=new Chunks(), dashC=new Chunks(), bulbC=new Chunks(), glowC=new Chunks();
  const bldC={lanai:new Chunks(),house:new Chunks(),shop:new Chunks(),deck:new Chunks()};
  const signs=[];

  // ── terrain: indexed grid chunks, coloured by land use and height
  {
    const urban=C(0x6c6874), green=C(0x2f7d46), fairway=C(0x469c46), courtG=C(0x767c78), wood=C(0x235a32), scrubC=C(0x687a42), rockLo=C(0x8e7c62), rockHi=C(0x6e6252), sand=C(0xd9b877), wall=C(0x9a968c), bed=C(0x2a5a6a), hillLo=C(0x6f7a4a), hillHi=C(0x7a6848), col=new THREE.Color();
    const terrMat=lam({vertexColors:true});
    const wet=(i,j)=>G.h[clamp(j,0,G.nz-1)*G.nx+clamp(i,0,G.nx-1)]<0;
    const T=64;
    for(let cj=0;cj<G.nz-1;cj+=T)for(let ci=0;ci<G.nx-1;ci+=T){
      const w=Math.min(T,G.nx-1-ci), d=Math.min(T,G.nz-1-cj), pos=[], cols=[], idx=[];
      for(let j=0;j<=d;j++)for(let i=0;i<=w;i++){
        const gi=ci+i, gj=cj+j, h=G.h[gj*G.nx+gi], k=G.c.charCodeAt(gj*G.nx+gi)-48, dem=(h-1.2)/1.4;
        pos.push(G.x0+gi*G.cell,h,G.z0+gj*G.cell);
        if(h<0)col.copy(bed);
        else{
          const shore=wet(gi-1,gj)||wet(gi+1,gj)||wet(gi,gj-1)||wet(gi,gj+1);
          if(k===2)col.copy(sand);else if(shore)col.copy(wall);else if(k===3)col.copy(fairway).multiplyScalar((gi+gj)&1?1.05:0.94);else if(k===4)col.copy(courtG);
          else if(k===5)col.copy(wood);else if(k===6)col.copy(scrubC);else if(k===7)col.lerpColors(rockLo,rockHi,clamp((dem-20)/120,0,1));else if(k===1)col.copy(green);
          else if(dem>14)col.lerpColors(hillLo,hillHi,clamp((dem-14)/110,0,1));else col.copy(urban);
          if(k!==3)col.multiplyScalar(0.9+((gi*7+gj*13)%5)*0.04);
        }
        cols.push(col.r,col.g,col.b);
      }
      for(let j=0;j<d;j++)for(let i=0;i<w;i++){const a=j*(w+1)+i,b=a+1,c=a+w+1,e=c+1;idx.push(a,e,b,a,c,e)}
      const geo=new THREE.BufferGeometry();
      geo.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));geo.setAttribute('color',new THREE.Float32BufferAttribute(cols,3));geo.setIndex(idx);geo.computeBoundingSphere();
      scene.add(new THREE.Mesh(geo,terrMat));
    }
    const ocean=new THREE.Mesh(new THREE.PlaneGeometry(26000,26000),oceanMat);ocean.rotation.x=-Math.PI/2;scene.add(ocean);   // sea level = 0
    // far-off Ko'olau ridge to the north (mauka), as an unfogged silhouette
    const mb=new MB();let prev=null;
    const rx=Math.max(7000,Math.ceil(Math.max(-B.x0,B.x1)+5500));
    for(let x=-rx;x<=rx;x+=230){
      const cur={x,h:rr(330,700),z:B.z0-2300+rr(-150,150)};
      if(prev){const c=C(0x35523a).offsetHSL(0,0,rr(-.04,.04));
        mb.tri([prev.x,0,B.z0-1500],[cur.x,0,B.z0-1500],[prev.x,prev.h,prev.z],c);mb.tri([cur.x,0,B.z0-1500],[cur.x,cur.h,cur.z],[prev.x,prev.h,prev.z],c.clone().multiplyScalar(.85));}
      prev=cur;
    }
    const ridge=mb.mesh(new THREE.MeshLambertMaterial({vertexColors:true,flatShading:true,fog:false,side:THREE.DoubleSide}));ridge.frustumCulled=false;ridge.renderOrder=-5;scene.add(ridge);
  }

  // ── buildings: extruded OSM footprints with type-aware facades, rooflines, penthouses & open pavilions
  const ptIn=(x,z,p)=>{let ins=false,n=p.length/2;for(let i=0,j=n-1;i<n;j=i++){const xi=p[i*2],zi=p[i*2+1],xj=p[j*2],zj=p[j*2+1];if((zi>z)!==(zj>z)&&x<(xj-xi)*(z-zi)/(zj-zi)+xi)ins=!ins}return ins};
  const isConvex=p=>{let n=p.length/2,sg=0;for(let i=0;i<n;i++){const x0=p[i*2],z0=p[i*2+1],x1=p[((i+1)%n)*2],z1=p[((i+1)%n)*2+1],x2=p[((i+2)%n)*2],z2=p[((i+2)%n)*2+1],cr=(x1-x0)*(z2-z1)-(z1-z0)*(x2-x1);if(Math.abs(cr)>1e-3){const s=cr>0?1:-1;if(sg&&s!==sg)return false;sg=s}}return true};
  data.buildings.forEach((b)=>{
    const p=b.p,n=p.length/2;if(n<3)return;
    let area=0,x0=1e9,x1=-1e9,z0=1e9,z1=-1e9,lo=1e9,hi=-1e9,sx=0,sz=0;
    for(let i=0,j=n-1;i<n;j=i++){
      area+=p[j*2]*p[i*2+1]-p[i*2]*p[j*2+1];
      x0=Math.min(x0,p[i*2]);x1=Math.max(x1,p[i*2]);z0=Math.min(z0,p[i*2+1]);z1=Math.max(z1,p[i*2+1]);
      sx+=p[i*2];sz+=p[i*2+1];
      const h=H(p[i*2],p[i*2+1]);lo=Math.min(lo,h);hi=Math.max(hi,h);
    }
    area=Math.abs(area)/2;if(area<12)return;
    const r=R(), kind=b.t||'y', dem=(hi-1.2)/1.4;
    let h=b.h;
    if(!h){
      if(kind==='h')h=3.8+r*2.8;
      else if(kind==='g')h=3.0+r*1.4;
      else if(kind==='s')h=3.2+r*1.2;
      else if(kind==='C')h=6.5+r*5.0;
      else if(kind==='P')h=area>800?10+r*14:6+r*6;
      else if(kind==='R')h=area<250?4.2+r*2.8:area<1200?5.0+r*5.5:7.0+r*8.0;
      else if(kind==='S')h=area<400?5.0+r*3.5:7.0+r*8.0;
      else if(kind==='O')h=area<400?8+r*12:14+r*r*45;
      else if(kind==='H')h=area<400?12+r*18:22+r*r*70;
      else if(kind==='A')h=area<260?6+r*8:area<900?10+r*r*38:16+r*r*55;
      else h=area<150?4+r*2.8:dem>18?5+r*4.5:area<450?6+r*10:area<1400?9+r*r*48:11+r*r*62;
    }
    h*=b.h?1.1:1.2;                                                 // subtle cartoon vertical boost while keeping real towers faithful
    const base=Math.max(lo-0.5,-0.5), top=hi+h;
    const col=b.c?C(b.c):pick(PAL[kind]||PAL.y).clone().offsetHSL(rr(-.015,.015),rr(-.03,.03),rr(-.04,.04));
    const wmb=worldC.at(p[0],p[1]);

    // collision record
    const rec={p,x0,x1,z0,z1};blds.push(rec);
    for(let cx=Math.floor(x0/HC);cx<=Math.floor(x1/HC);cx++)for(let cz=Math.floor(z0/HC);cz<=Math.floor(z1/HC);cz++){
      const k=cx*8192+cz;let l=bHash.get(k);if(!l)bHash.set(k,l=[]);l.push(rec)}

    // open beach / park pavilions: slender corner posts + overhanging roof cap instead of solid walls
    if(kind==='s'&&h<8){
      const pc=C(0x786654), rc=pick(roofCols), eave=top-0.4;
      let px=1e9,pz=1e9;
      for(let i=0;i<n;i++){
        const ax=p[i*2],az=p[i*2+1];
        if(Math.hypot(ax-px,az-pz)>3.5){wmb.box(ax-.13,base,az-.13,ax+.13,eave,az+.13,pc);px=ax;pz=az}
      }
      const contour=[];for(let i=0;i<n;i++)contour.push(new THREE.Vector2(p[i*2],p[i*2+1]));
      for(let i=0,j=n-1;i<n;j=i++)wmb.quad([p[j*2],eave,p[j*2+1]],[p[i*2],eave,p[i*2+1]],[p[i*2],top,p[i*2+1]],[p[j*2],top,p[j*2+1]],rc.clone().multiplyScalar(0.82));
      if(isConvex(p)&&area<400){
        const cx=sx/n,cz=sz/n,pk=[cx,top+Math.min(1.6,Math.sqrt(area)*0.12),cz];
        for(let i=0,j=n-1;i<n;j=i++)wmb.tri([p[j*2],top,p[j*2+1]],[p[i*2],top,p[i*2+1]],pk,rc);
      }else{
        for(const f of THREE.ShapeUtils.triangulateShape(contour,[]))
          wmb.tri([p[f[0]*2],top,p[f[0]*2+1]],[p[f[1]*2],top,p[f[1]*2+1]],[p[f[2]*2],top,p[f[2]*2+1]],rc);
      }
      return;
    }

    // choose facade texture style & UV tiling scale
    let style=null, bayW=4.2, flH=3.4;
    if(kind==='g'){style=null}                                      // sheds & small garages: plain stucco/concrete, no windows
    else if(kind==='P'){style='deck';bayW=5.0;flH=3.2}
    else if(kind==='H'||kind==='A'||(kind==='y'&&h>18)){style='lanai';bayW=4.6;flH=3.3}
    else if(kind==='R'||kind==='O'){style='shop';bayW=4.8;flH=3.6}
    else{style='house';bayW=4.2;flH=3.6}
    const mb=style?bldC[style].at(p[0],p[1]):wmb;
    const uDiv=style==='house'?4:style==='lanai'||style==='shop'||style==='deck'?4:8;
    const vDiv=style==='house'?4:8;
    const off=Math.floor(R()*uDiv)/uDiv, voff=Math.floor(R()*vDiv)/vDiv;

    // find longest wall (for roof orientation and neon signs)
    let longest=0,li=0;
    for(let i=0,j=n-1;i<n;j=i++){const len=Math.hypot(p[i*2]-p[j*2],p[i*2+1]-p[j*2+1]);if(len>longest){longest=len;li=i}}

    // roofline choice: hipped on convex 4-pt houses/churches, shed-sloped on L-shaped/multi-wing houses, flat (+ penthouse) on towers/commercial
    const wantsPitch=b.r==='p'||(b.r!=='f'&&(kind==='h'||kind==='C'||(kind==='y'&&area<160&&h<10)));
    const rectHip=wantsPitch&&n===4&&isConvex(p);
    const shedSlope=wantsPitch&&!rectHip;
    let topV=null;
    if(shedSlope){
      const j0=(li+n-1)%n, ux=(p[li*2]-p[j0*2])/longest, uz=(p[li*2+1]-p[j0*2+1])/longest, px=-uz, pz=ux;
      let pMin=1e9,pMax=-1e9;const pr=[];
      for(let i=0;i<n;i++){const v=p[i*2]*px+p[i*2+1]*pz;pr.push(v);if(v<pMin)pMin=v;if(v>pMax)pMax=v}
      const rise=kind==='C'?rr(2.5,4.2):rr(1.1,2.2), span=Math.max(pMax-pMin,1), flip=R()<0.5;
      topV=pr.map(v=>top+(flip?(pMax-v):(v-pMin))/span*rise);
    }

    // extrude walls
    for(let i=0,j=n-1;i<n;j=i++){
      const ax=p[j*2],az=p[j*2+1],bx=p[i*2],bz=p[i*2+1],len=Math.hypot(bx-ax,bz-az);
      const ta=topV?topV[j]:top, tb=topV?topV[i]:top;
      if(style){
        const nW=Math.max(1,Math.round(len/bayW)), nFa=Math.max(1,(ta-base)/flH), nFb=Math.max(1,(tb-base)/flH);
        mb.quad([ax,base,az],[bx,base,bz],[bx,tb,bz],[ax,ta,az],col,[[off,voff],[off+nW/uDiv,voff],[off+nW/uDiv,voff+nFb/vDiv],[off,voff+nFa/vDiv]]);
      }else{
        wmb.quad([ax,base,az],[bx,base,bz],[bx,tb,bz],[ax,ta,az],col);
      }
    }

    // roofs go in worldC (flat-shaded, no window texture)
    if(rectHip){
      const d0=Math.hypot(p[2]-p[0],p[3]-p[1]), d1=Math.hypot(p[4]-p[2],p[5]-p[3]);
      const o=d0>=d1?0:1, V=k=>[p[((o+k)%4)*2],top,p[((o+k)%4)*2+1]];
      const v0=V(0),v1=V(1),v2=V(2),v3=V(3), Llong=Math.max(d0,d1), Lshort=Math.min(d0,d1);
      const rise=kind==='C'?rr(3.2,5.5):clamp(Lshort*0.18,1.3,2.8);
      const ins=Math.min(0.35,Lshort/(2*Math.max(Llong,1)));
      const eAx=(v3[0]+v0[0])/2,eAz=(v3[2]+v0[2])/2, eBx=(v1[0]+v2[0])/2,eBz=(v1[2]+v2[2])/2;
      const rA=[lerp(eAx,eBx,ins),top+rise,lerp(eAz,eBz,ins)], rB=[lerp(eBx,eAx,ins),top+rise,lerp(eBz,eAz,ins)];
      const rc=pick(roofCols), rc2=rc.clone().multiplyScalar(0.84);
      wmb.quad(v0,v1,rB,rA,rc);wmb.tri(v1,v2,rB,rc2);wmb.quad(v2,v3,rA,rB,rc);wmb.tri(v3,v0,rA,rc2);
    }else{
      const contour=[];for(let i=0;i<n;i++)contour.push(new THREE.Vector2(p[i*2],p[i*2+1]));
      const rc=shedSlope?pick(roofCols):col.clone().multiplyScalar(0.55);
      for(const f of THREE.ShapeUtils.triangulateShape(contour,[]))
        wmb.tri([p[f[0]*2],topV?topV[f[0]]:top,p[f[0]*2+1]],[p[f[1]*2],topV?topV[f[1]]:top,p[f[1]*2+1]],[p[f[2]*2],topV?topV[f[2]]:top,p[f[2]*2+1]],rc);
      // rooftop mechanical penthouse / upper tier on tall flat-roofed towers
      if(!shedSlope&&h>16&&area>220&&kind!=='P'){
        const cx=sx/n, cz=sz/n, pw=clamp((x1-x0)*0.22,2.5,11), pd=clamp((z1-z0)*0.22,2.5,11);
        if(ptIn(cx-pw,cz-pd,p)&&ptIn(cx+pw,cz-pd,p)&&ptIn(cx+pw,cz+pd,p)&&ptIn(cx-pw,cz+pd,p)){
          const ph=rr(2.5,Math.min(7.5,h*0.14)), pc=col.clone().multiplyScalar(0.86), pt=col.clone().multiplyScalar(0.5);
          wmb.box(cx-pw,top,cz-pd,cx+pw,top+ph,cz+pd,pc,pt);
          if(h>44)wmb.box(cx-pw*0.45,top+ph,cz-pd*0.45,cx+pw*0.45,top+ph+2.8,cz+pd*0.45,col.clone().multiplyScalar(0.72),pt);
        }
      }
    }

    // real Honolulu hotel & shop signs (plus parody shop signs on unnamed retail/roadside buildings)
    const signTop=(topV?Math.max(...topV):top);
    if(kind==='H'&&b.n&&longest>7){
      const j=(li+n-1)%n,ax=p[j*2],az=p[j*2+1],bx=p[li*2],bz=p[li*2+1],mx=(ax+bx)/2,mz=(az+bz)/2;
      let nx=(bz-az)/longest,nz=-(bx-ax)/longest;
      rec.sign={x:mx,z:mz,nx,nz,y:signTop+2.0,w:clamp(longest-1,8,18),h:3.4,text:b.n.toUpperCase(),hotel:true};signs.push(rec.sign);
    }else if(kind==='R'&&b.n&&longest>5){
      const j=(li+n-1)%n,ax=p[j*2],az=p[j*2+1],bx=p[li*2],bz=p[li*2+1],mx=(ax+bx)/2,mz=(az+bz)/2;
      let nx=(bz-az)/longest,nz=-(bx-ax)/longest;
      rec.sign={x:mx,z:mz,nx,nz,y:signTop+1.4,w:clamp(longest-1,6,13),h:2.6,text:b.n.toUpperCase()};signs.push(rec.sign);
    }else{
      const signChance=kind==='R'?0.38:kind==='y'&&h<18&&area>160&&area<1100?0.08:0;
      if(signChance&&h<24&&longest>6&&R()<signChance&&signs.length<360){
        const j=(li+n-1)%n,ax=p[j*2],az=p[j*2+1],bx=p[li*2],bz=p[li*2+1],mx=(ax+bx)/2,mz=(az+bz)/2;
        let nx=(bz-az)/longest,nz=-(bx-ax)/longest;
        rec.sign={x:mx,z:mz,nx,nz,y:signTop+1.5,w:Math.min(longest-1,11),h:2.6,text:pick(shopNames)};signs.push(rec.sign);
      }
    }
  });
  for(const s of signs){if(inBuilding(s.x+s.nx*0.6,s.z+s.nz*0.6)){s.nx=-s.nx;s.nz=-s.nz}s.x+=s.nx*0.3;s.z+=s.nz*0.3;s.rotY=Math.atan2(s.nx,s.nz)}

  // ── roads: ribbons draped on the terrain, with real lane widths and one-way / two-way markings
  const asphalt=C(0x34343f), lane=C(0x3d3d48), walk=C(0x8a8a9c), yel=C(0xe8c438), wht=C(0xdce0e8), nameIdx=new Map(), segs=[], RD=[];
  for(const r of data.roads){
    const raw=r.p, pts=[];
    for(let i=0;i<raw.length-2;i+=2){
      const ax=raw[i],az=raw[i+1],bx=raw[i+2],bz=raw[i+3],n=Math.max(1,Math.ceil(Math.hypot(bx-ax,bz-az)/8));
      for(let k=0;k<n;k++)pts.push([lerp(ax,bx,k/n),lerp(az,bz,k/n)]);
    }
    pts.push([raw[raw.length-2],raw[raw.length-1]]);
    const N=pts.length, hw=r.w/2, nrm=[];
    for(let i=0;i<N;i++){const a=pts[Math.max(0,i-1)],b=pts[Math.min(N-1,i+1)];let tx=b[0]-a[0],tz=b[1]-a[1];const l=Math.hypot(tx,tz)||1;nrm.push([-tz/l,tx/l])}
    const ribbon=(set,half,o,col)=>{
      let pl,pc,pr;
      for(let i=0;i<N;i++){
        const [x,z]=pts[i],[nx,nz]=nrm[i];
        const l=[x+nx*half,0,z+nz*half],c=[x,H(x,z)+o,z],rt=[x-nx*half,0,z-nz*half];l[1]=H(l[0],l[2])+o;rt[1]=H(rt[0],rt[2])+o;
        if(i){const mb=set.at(x,z);mb.quad(pl,pc,c,l,col);mb.quad(pc,pr,rt,c,col)}
        pl=l;pc=c;pr=rt;
      }
    };
    if(r.r>=1)ribbon(walkC,hw+(r.b?1.1:2.4),0.05,walk);
    ribbon(roadC,hw,0.12,r.r?asphalt:lane);
    if(r.b){                                                         // concrete bridge parapets & posts along both edges
      const railSide=C(0xc4c0b4), railTop=C(0xdcd8ce), postC=C(0xb0aca0);
      for(const sd of[-1,1]){
        const roff=sd*(hw+0.92), rt=0.17;
        for(let i=0;i<N-1;i++){
          const a=pts[i],b=pts[i+1],[nax,naz]=nrm[i],[nbx,nbz]=nrm[i+1];
          const ax=a[0]+nax*roff,az=a[1]+naz*roff,bx=b[0]+nbx*roff,bz=b[1]+nbz*roff;
          const ya=H(ax,az),yb=H(bx,bz),mb=worldC.at(ax,az);
          const al=[ax+nax*rt,ya,az+naz*rt],ar=[ax-nax*rt,ya,az-naz*rt],bl=[bx+nbx*rt,yb,bz+nbz*rt],br=[bx-nbx*rt,yb,bz-nbz*rt];
          const al1=[al[0],ya+1.15,al[2]],ar1=[ar[0],ya+1.15,ar[2]],bl1=[bl[0],yb+1.15,bl[2]],br1=[br[0],yb+1.15,br[2]];
          mb.quad(al,bl,bl1,al1,railSide);mb.quad(br,ar,ar1,br1,railSide);mb.quad(al1,bl1,br1,ar1,railTop);
          if(i%2===0)mb.box(ax-0.24,ya,az-0.24,ax+0.24,ya+1.35,az+0.24,postC,railTop);
        }
        const e=pts[N-1],[nx,nz]=nrm[N-1],ex=e[0]+nx*roff,ez=e[1]+nz*roff,ey=H(ex,ez);
        worldC.at(ex,ez).box(ex-0.24,ey,ez-0.24,ex+0.24,ey+1.35,ez+0.24,postC,railTop);
      }
    }
    for(const e of [pts[0],pts[N-1]]){                               // round caps fill the gaps where ways meet
      const mb=roadC.at(e[0],e[1]), c=[e[0],H(e[0],e[1])+0.12,e[1]];let pv=null;
      for(let k=0;k<=8;k++){const a=k/8*6.283,v=[e[0]+Math.cos(a)*hw,0,e[1]+Math.sin(a)*hw];v[1]=H(v[0],v[2])+0.12;if(pv)mb.tri(c,pv,v,r.r?asphalt:lane);pv=v}
    }
    if(r.r>=2){
      const stripe=(i,off,sw,col,dashed)=>{
        const a=pts[i],b=pts[i+1],[nax,naz]=nrm[i],[nbx,nbz]=nrm[i+1];
        const ax0=a[0]+nax*off,az0=a[1]+naz*off,bx0=b[0]+nbx*off,bz0=b[1]+nbz*off;
        const ax=dashed?lerp(ax0,bx0,.15):ax0, az=dashed?lerp(az0,bz0,.15):az0;
        const bx=dashed?lerp(ax0,bx0,.85):bx0, bz=dashed?lerp(az0,bz0,.85):bz0;
        const ya=H(ax,az)+0.17, yb=H(bx,bz)+0.17;
        dashC.at(ax,az).quad([ax+nax*sw,ya,az+naz*sw],[ax-nax*sw,ya,az-naz*sw],[bx-nbx*sw,yb,bz-nbz*sw],[bx+nbx*sw,yb,bz+nbz*sw],col);
      };
      const ln=r.l||2;
      if(r.o!==0){                                                   // one-way multi-lane (Kalakaua, Kuhio, Ala Moana, H-1): white dashed lane dividers
        if(ln>=2)for(let m=1;m<ln;m++){const off=lerp(-hw,hw,m/ln);for(let i=0;i<N-1;i+=2)stripe(i,off,0.14,wht,true)}
      }else if(r.r>=3||ln>=4){                                       // two-way arterial (Kapahulu, King St): double solid yellow + white lane dashes
        for(let i=0;i<N-1;i++){stripe(i,-0.22,0.095,yel,false);stripe(i,0.22,0.095,yel,false)}
        const hl=Math.floor(ln/2);
        if(hl>=2)for(const sd of[-1,1])for(let m=1;m<hl;m++){const off=sd*hw*m/hl;for(let i=0;i<N-1;i+=2)stripe(i,off,0.13,wht,true)}
      }else{                                                         // smaller two-way collector: classic dashed yellow centerline
        for(let i=0;i<N-1;i+=2)stripe(i,0,0.16,yel,true);
      }
    }
    let ni=-1;
    if(r.n){                                                          // OSM has both "Kalakaua" and "Kalākaua": treat as one street, show the proper spelling
      const key=plain(r.n);if(!nameIdx.has(key)){nameIdx.set(key,roadNames.length);roadNames.push(short(r.n))}
      ni=nameIdx.get(key);if(r.n!==key&&plain(roadNames[ni])===roadNames[ni])roadNames[ni]=short(r.n);
    }
    for(let i=0;i<N-1;i++)segs.push(pts[i][0],pts[i][1],pts[i+1][0],pts[i+1][1],hw,ni,r.r);
    RD.push({pts,nrm,hw,rank:r.r});
    tWay(r);
  }
  const ns=segs.length/7;SEG=new Float32Array(ns*5);SEGN=new Int16Array(ns);SEGR=new Int8Array(ns);
  for(let s=0;s<ns;s++){
    for(let k=0;k<5;k++)SEG[s*5+k]=segs[s*7+k];SEGN[s]=segs[s*7+5];SEGR[s]=segs[s*7+6];
    const k=Math.floor((SEG[s*5]+SEG[s*5+2])/2/RC)*8192+Math.floor((SEG[s*5+1]+SEG[s*5+3])/2/RC);
    let l=rHash.get(k);if(!l)rHash.set(k,l=[]);l.push(s);
    if(SEGR[s]>=1)canSegs.push(s);
    const n=SEGN[s];if(n>=0){const b=nameBox[n]||(nameBox[n]=[1e9,-1e9,1e9,-1e9]);b[0]=Math.min(b[0],SEG[s*5]);b[1]=Math.max(b[1],SEG[s*5]);b[2]=Math.min(b[2],SEG[s*5+1]);b[3]=Math.max(b[3],SEG[s*5+1])}
  }

  // ── sports courts (draped crisp polygons with white court lines + low nets on tennis courts)
  if(data.courts){
    const tennisCols=[0x2c7c66,0x2f688e].map(C), bballCols=[0xb05a3c,0x4c647c].map(C), netC=C(0x283034), cLine=C(0xedf2f0);
    const lineQuad=(mb,ax,az,bx,bz,sw,yOff)=>{
      const dx=bx-ax,dz=bz-az,l=Math.hypot(dx,dz)||1,nx=-dz/l*sw,nz=dx/l*sw,ya=H(ax,az)+yOff,yb=H(bx,bz)+yOff;
      mb.quad([ax+nx,ya,az+nz],[ax-nx,ya,az-nz],[bx-nx,yb,bz-nz],[bx+nx,yb,bz+nz],cLine);
    };
    for(const ct of data.courts){
      const p=ct.p, n=p.length/2; if(n<3)continue;
      const contour=[]; let cx=0,cz=0;
      for(let i=0;i<n;i++){contour.push(new THREE.Vector2(p[i*2],p[i*2+1]));cx+=p[i*2];cz+=p[i*2+1]}
      cx/=n;cz/=n;
      const col=pick(ct.s==='t'?tennisCols:bballCols), rmb=roadC.at(cx,cz), dmb=dashC.at(cx,cz);
      for(const f of THREE.ShapeUtils.triangulateShape(contour,[])){
        const a=[p[f[0]*2],H(p[f[0]*2],p[f[0]*2+1])+0.09,p[f[0]*2+1]];
        const b=[p[f[1]*2],H(p[f[1]*2],p[f[1]*2+1])+0.09,p[f[1]*2+1]];
        const c=[p[f[2]*2],H(p[f[2]*2],p[f[2]*2+1])+0.09,p[f[2]*2+1]];
        rmb.tri(a,b,c,col);
      }
      // inset perimeter boundary lines
      for(let i=0,j=n-1;i<n;j=i++){
        const ax=lerp(p[j*2],cx,0.12),az=lerp(p[j*2+1],cz,0.12),bx=lerp(p[i*2],cx,0.12),bz=lerp(p[i*2+1],cz,0.12);
        lineQuad(dmb,ax,az,bx,bz,0.09,0.14);
      }
      // center line (+ low tennis net on rectangular tennis courts)
      if(n===4){
        const d0=Math.hypot(p[2]-p[0],p[3]-p[1]), d1=Math.hypot(p[4]-p[2],p[5]-p[3]);
        const o=d0>=d1?0:1, pt=k=>[p[((o+k)%4)*2],p[((o+k)%4)*2+1]];
        const v0=pt(0),v1=pt(1),v2=pt(2),v3=pt(3);
        const mAx=(v0[0]+v1[0])/2,mAz=(v0[1]+v1[1])/2, mBx=(v2[0]+v3[0])/2,mBz=(v2[1]+v3[1])/2;
        const ax=lerp(mAx,mBx,0.12),az=lerp(mAz,mBz,0.12),bx=lerp(mBx,mAx,0.12),bz=lerp(mBz,mAz,0.12);
        lineQuad(dmb,ax,az,bx,bz,0.09,0.14);
        if(ct.s==='t'){
          const wmb=worldC.at(cx,cz), ya=H(ax,az)+0.09, yb=H(bx,bz)+0.09;
          wmb.quad([ax,ya,az],[bx,yb,bz],[bx,yb+0.88,bz],[ax,ya+0.88,az],netC);
          wmb.quad([ax,ya+0.88,az],[bx,yb+0.88,bz],[bx,yb+0.98,bz],[ax,ya+0.98,az],cLine);
        }
      }
    }
  }

  // ── named parks, beaches, golf courses & zoo for off-road signposts
  if(data.zones){
    for(const z of data.zones){
      const p=z.p, n=p.length/2; let x0=1e9,x1=-1e9,z0=1e9,z1=-1e9;
      for(let i=0;i<n;i++){x0=Math.min(x0,p[i*2]);x1=Math.max(x1,p[i*2]);z0=Math.min(z0,p[i*2+1]);z1=Math.max(z1,p[i*2+1])}
      zones.push({n:z.n,k:z.k,p,x0,x1,z0,z1});
    }
  }

  // ── street furniture
  const ro={};
  const free=(x,z,margin)=>H(x,z)>0.6&&!inBuilding(x,z)&&roadAt(x,z,ro).m>margin;
  function palm(x,z,h){
    const mb=worldC.at(x,z), y=H(x,z)-0.3, la=R()*6.283, ldx=Math.cos(la), ldz=Math.sin(la), lean=rr(0.6,2.8);
    const tc=C(0x84674a).offsetHSL(rr(-.02,.02),rr(-.05,.05),rr(-.06,.06));
    const NS=6, SIDES=6, rot0=R()*6.283, ux=-ldz, uz=ldx;
    const ring=(cx,cy,cz,slope,rad)=>{
      const il=1/Math.hypot(1,slope), vx=ldx*il, vy=-slope*il, vz=ldz*il, pts=[];
      for(let k=0;k<SIDES;k++){
        const a=rot0+k/SIDES*6.283, ca=Math.cos(a)*rad, sa=Math.sin(a)*rad;
        pts.push([cx+ux*ca+vx*sa,cy+vy*sa,cz+uz*ca+vz*sa]);
      }
      return pts;
    };
    const rings=[], th=h-0.45;
    for(let s=0;s<=NS;s++){
      const t=s/NS, f=t*t*lean, rad=lerp(0.36,0.18,t)+(s===0?0.12:0);
      rings.push(ring(x+ldx*f,y+t*th,z+ldz*f,2*t*lean/th,rad));
    }
    for(let s=0;s<NS;s++){
      const r0=rings[s], r1=rings[s+1];
      const sc=tc.clone().multiplyScalar((s&1?0.87:1.0)*lerp(0.84,1.06,s/(NS-1)));     // alternating bark rings, darker near the root
      for(let k=0;k<SIDES;k++){const k1=(k+1)%SIDES;mb.quad(r0[k],r0[k1],r1[k1],r1[k],sc)}
    }
    const tx=x+ldx*lean, tz=z+ldz*lean, ty=y+h, top=[tx,ty,tz], L=rr(5.5,7.5);
    // compact hexagonal crown husk where the fronds emerge
    const hc=C(0x4e3922), hc2=C(0x3f2d1a), rBase=rings[NS], rMid=ring(tx,ty-0.12,tz,2*lean/th,0.38), apex=[tx,ty+0.25,tz];
    for(let k=0;k<SIDES;k++){const k1=(k+1)%SIDES;mb.quad(rBase[k],rBase[k1],rMid[k1],rMid[k],hc);mb.tri(rMid[k],rMid[k1],apex,hc2)}
    const n=7;
    for(let k=0;k<n;k++){
      const a=k/n*6.283+rr(-.2,.2), dx=Math.cos(a), dz=Math.sin(a), px=-dz, pz=dx;
      const gc=C(0x2f9a4a).offsetHSL(rr(-.03,.03),0,rr(-.06,.06));
      const m=[tx+dx*L*.5,ty+1.2,tz+dz*L*.5], t=[tx+dx*L,ty-2.4,tz+dz*L];
      const mL=[m[0]+px*1.1,m[1],m[2]+pz*1.1], mR=[m[0]-px*1.1,m[1],m[2]-pz*1.1];
      mb.tri(top,mL,mR,gc);mb.tri(mL,t,mR,gc.clone().multiplyScalar(.8));
    }
  }
  // low-poly canopy dome helper shared by spreading monkeypod/banyan trees and Diamond Head scrub bushes
  function dome(mb,cx,cy,cz,rx,ry,rz,cTop,cBot,sides,rot){
    const pts=[];
    for(let k=0;k<sides;k++){const a=rot+k/sides*6.283;pts.push([cx+Math.cos(a)*rx,cy,cz+Math.sin(a)*rz])}
    const top=[cx,cy+ry,cz], bot=[cx,cy-ry*0.45,cz];
    for(let k=0;k<sides;k++){const k1=(k+1)%sides;mb.tri(pts[k],pts[k1],top,cTop);mb.tri(pts[k1],pts[k],bot,cBot)}
  }
  function shadeTree(x,z,sc,lowland){
    const mb=worldC.at(x,z), y=H(x,z)-0.4, h=rr(3.4,5.4)*sc, la=R()*6.283, lean=rr(0.2,0.9)*sc;
    const tx=x+Math.cos(la)*lean, tz=z+Math.sin(la)*lean, tc=C(0x634a34).offsetHSL(0,0,rr(-.05,.05));
    const r0=0.46*sc, r1=0.28*sc, rot=R()*6.283;
    const p0=[],p1=[];
    for(let k=0;k<5;k++){const a=rot+k/5*6.283;p0.push([x+Math.cos(a)*r0,y,z+Math.sin(a)*r0]);p1.push([tx+Math.cos(a)*r1,y+h,tz+Math.sin(a)*r1])}
    for(let k=0;k<5;k++){const k1=(k+1)%5;mb.quad(p0[k],p0[k1],p1[k1],p1[k],tc)}
    // wide flat-topped monkeypod / tropical canopy (occasional golden or coral shower tree in lowland parks)
    const bloom=lowland&&R()<0.035;
    const gc=bloom?(R()<0.5?C(0xe6b832):C(0xe05848)):C(0x287338).offsetHSL(rr(-.04,.04),rr(-.08,.06),rr(-.08,.06));
    const gcBot=gc.clone().multiplyScalar(0.68), cy=y+h+0.8*sc, cr=rr(3.6,5.0)*sc, ch=rr(1.7,2.5)*sc;
    dome(mb,tx,cy,tz,cr,ch,cr*rr(0.88,1.12),gc,gcBot,6,rot);
    for(let l=0;l<2;l++){
      const a=rot+l*2.7+rr(-0.5,0.5), d=cr*0.52, lr=cr*rr(0.55,0.72);
      dome(mb,tx+Math.cos(a)*d,cy-0.3*sc,tz+Math.sin(a)*d,lr,ch*0.75,lr,gc.clone().multiplyScalar(l?0.92:1.06),gcBot,5,rot+l);
    }
  }
  function scrub(x,z,sc){
    const mb=worldC.at(x,z), y=H(x,z)-0.15, rot=R()*6.283;
    const gc=C(0x5a723a).offsetHSL(rr(-.04,.04),rr(-.08,.06),rr(-.06,.06)), gcBot=gc.clone().multiplyScalar(0.72);
    const r=rr(1.5,2.4)*sc, h=rr(0.95,1.55)*sc;
    dome(mb,x,y+h*0.35,z,r,h,r*rr(0.8,1.2),gc,gcBot,5,rot);
    const a=rot+rr(0,6.28), r2=r*rr(0.6,0.85);
    dome(mb,x+Math.cos(a)*r*0.55,y+h*0.25,z+Math.sin(a)*r*0.55,r2,h*0.8,r2,gc.clone().multiplyScalar(0.9),gcBot,5,rot+1);
  }
  const white=C(0xffffff), guv=[[0,0],[1,0],[1,1],[0,1]];
  function lamp(x,z,cx,cz){
    const y=H(x,z), gy=H(cx,cz)+0.3;
    worldC.at(x,z).box(x-.2,y,z-.2,x+.2,y+8,z+.2,poleC);
    bulbC.at(x,z).box(x-.8,y+8,z-.8,x+.8,y+8.6,z+.8,white);
    glowC.at(cx,cz).flat(cx-13,cz-13,cx+13,cz+13,gy,white,guv);
  }
  let side=1;
  for(const rd of RD){
    if(rd.rank<1)continue;
    const step=rd.rank>=2?7:12;
    for(let i=3;i<rd.pts.length;i+=step){
      const [x,z]=rd.pts[i],[nx,nz]=rd.nrm[i];side=-side;
      const lx=x+nx*side*(rd.hw+1.4),lz=z+nz*side*(rd.hw+1.4);
      if(free(lx,lz,0.5))lamp(lx,lz,x+nx*side*rd.hw*0.4,z+nz*side*rd.hw*0.4);
      if(rd.rank>=3){const px=x-nx*side*(rd.hw+3.5),pz=z-nz*side*(rd.hw+3.5);if(free(px,pz,1.5)&&cls(px,pz)!==4)palm(px,pz,rr(9,15))}
    }
  }
  const areaScale=(B.x1-B.x0)*(B.z1-B.z0)/26e6;
  const palmCap=Math.round(areaScale*1800), woodCap=Math.round(areaScale*2400), scrubCap=Math.round(areaScale*1300);
  for(let k=0,pN=0,wN=0,sN=0;k<160000&&(pN<palmCap||wN<woodCap||sN<scrubCap);k++){
    const x=rr(B.x0,B.x1),z=rr(B.z0,B.z1),c=cls(x,z);
    if(c===5&&wN<woodCap&&free(x,z,2.4)){
      const dem=(H(x,z)-1.2)/1.4;
      if(dem<18&&R()<0.14&&pN<palmCap){palm(x,z,rr(9,16));pN++}
      else{shadeTree(x,z,dem>25?rr(0.95,1.55):rr(0.75,1.25),dem<20);wN++}
    }else if(c===6&&sN<scrubCap&&free(x,z,1.8)){
      scrub(x,z,rr(0.75,1.4));sN++;
    }else if((c===1&&R()<0.45||c===2&&R()<0.25||c===3&&R()<0.06)&&pN<palmCap&&free(x,z,2)){
      palm(x,z,rr(8,16));pN++;
    }
  }

  // ── road-construction barricades wherever a street crosses the edge of the drivable area
  {
    const orange=C(0xff7a1a), legC=C(0x777788), blinkC=new Chunks();
    const inside=p=>p[0]>B.x0+EDGE&&p[0]<B.x1-EDGE&&p[1]>B.z0+EDGE&&p[1]<B.z1-EDGE;
    const obox=(mb,cx,cz,ux,uz,hl,ht,y0,y1,col)=>{                    // box with its long axis along (ux,uz)
      const P=(a,b,y)=>[cx+ux*a-uz*b,y,cz+uz*a+ux*b], cs=[[-hl,-ht],[hl,-ht],[hl,ht],[-hl,ht]];
      for(let i=0;i<4;i++){const p=cs[i],q=cs[(i+1)%4];mb.quad(P(p[0],p[1],y0),P(q[0],q[1],y0),P(q[0],q[1],y1),P(p[0],p[1],y1),col)}
      mb.quad(P(-hl,-ht,y1),P(hl,-ht,y1),P(hl,ht,y1),P(-hl,ht,y1),col);
    };
    for(const rd of RD)for(let i=0;i<rd.pts.length-1;i++){
      const a=rd.pts[i],b=rd.pts[i+1],ia=inside(a);if(ia===inside(b))continue;
      const pin=ia?a:b,pout=ia?b:a;let lo=0,hi=1;                       // bisect to the exact crossing point
      for(let k=0;k<12;k++){const m=(lo+hi)/2;if(inside([lerp(pin[0],pout[0],m),lerp(pin[1],pout[1],m)]))lo=m;else hi=m}
      let dx=pout[0]-pin[0],dz=pout[1]-pin[1];const l=Math.hypot(dx,dz)||1;dx/=l;dz/=l;
      const cx=lerp(pin[0],pout[0],lo)+dx*3.2,cz=lerp(pin[1],pout[1],lo)+dz*3.2;   // just past the wall, where the Nova's nose stops
      if(H(cx,cz)<0.6)continue;
      const ux=-dz,uz=dx,hl=Math.ceil(rd.hw+1.5),mb=worldC.at(cx,cz);
      for(let k=-hl;k<hl;k++){                                           // two striped boards
        const px=cx+ux*(k+.5),pz=cz+uz*(k+.5),y=H(px,pz),col=(k&1)?white:orange,col2=(k&1)?orange:white;
        obox(mb,px,pz,ux,uz,0.5,0.07,y+0.55,y+0.95,col);obox(mb,px,pz,ux,uz,0.5,0.07,y+1.2,y+1.6,col2);
      }
      for(const k of[-hl,0,hl]){
        const px=cx+ux*k,pz=cz+uz*k,y=H(px,pz);
        obox(mb,px,pz,ux,uz,0.09,0.09,y-0.3,y+1.75,legC);
        if(k)obox(blinkC.at(px,pz),px,pz,ux,uz,0.22,0.22,y+1.75,y+2.15,white);
      }
      signs.push({x:cx-dx*0.3,y:H(cx,cz)+2.55,z:cz-dz*0.3,w:Math.min(5,hl*2),h:1.5,text:'ROAD CLOSED',rotY:Math.atan2(-dx,-dz),closed:true});
      barriers.push({x:cx,z:cz,dx,dz});
    }
    blinkC.add(blinkMat);
  }

  // ── gas stations (the real ones, with brand canopy colors and pole signs)
  const GAS_BRANDS={
    '76':   {fascia:0x14408a, roof:0xff6a14, pump:0xff6a14, sbg:'#123c84', sfg:'#ff9422'},
    shell:  {fascia:0xf8f4e8, roof:0xffd020, pump:0xd82424, sbg:'#ffd020', sfg:'#d41e1e'},
    texaco: {fascia:0xf0f0f4, roof:0xc82024, pump:0xc82024, sbg:'#b8181c', sfg:'#ffffff'},
    aloha:  {fascia:0xf4efe4, roof:0x168a7a, pump:0xff8a24, sbg:'#0e584e', sfg:'#ffb840'},
    hele:   {fascia:0xe8f0f8, roof:0x185aa6, pump:0x185aa6, sbg:'#144888', sfg:'#ffe040'},
    '711':  {fascia:0xf2f2ee, roof:0x1b7d46, pump:0xef6a20, sbg:'#146638', sfg:'#ff9838'},
    auto:   {fascia:0xf0e4c8, roof:0x3a8a88, pump:0xc84b31, sbg:'#265c5a', sfg:'#f5e2a8'},
    gas:    {fascia:0xe8e8f0, roof:0xd03030, pump:0xd03030, sbg:'#b01818', sfg:'#ffe14f'},
  };
  for(const f of data.fuel){
    const cx=f[0],cz=f[1],label=f[2]||'GAS',brand=f[3]||'gas',y=H(cx,cz);if(y<0.6)continue;
    const br=GAS_BRANDS[brand]||GAS_BRANDS.gas, mb=worldC.at(cx,cz);
    mb.box(cx-10,y+5.6,cz-6,cx+10,y+6.5,cz+6,C(br.fascia),C(br.roof));
    mb.box(cx-10.1,y+6.25,cz-6.1,cx+10.1,y+6.55,cz+6.1,C(br.roof));
    for(const sx of[-9,9])for(const sz of[-5,5])mb.box(cx+sx-.3,y-1,cz+sz-.3,cx+sx+.3,y+5.6,cz+sz+.3,C(0xcccccc));
    for(const sx of[-4,4])mb.box(cx+sx-.6,y,cz-.5,cx+sx+.6,y+2,cz+.5,C(br.pump),white);
    bulbC.at(cx,cz).flat(cx-8,cz-4,cx+8,cz+4,y+5.55,white);
    glowC.at(cx,cz).flat(cx-22,cz-18,cx+22,cz+18,y+0.35,white,guv);
    mb.box(cx+10.7,y-1,cz+6.7,cx+11.3,y+15,cz+7.3,C(0x888888));
    const sw=label.length>6?10:8;
    signs.push({x:cx+11,y:y+16.5,z:cz+7,w:sw,h:3.6,text:label,rotY:0,gas:true,brand},{x:cx+11,y:y+16.5,z:cz+7,w:sw,h:3.6,text:label,rotY:Math.PI/2,gas:true,brand});
    stations.push({x:cx,z:cz,name:label});
  }

  // ── neon, hotel & gas signs: back-to-back front-facing quads so every sign reads left-to-right from either side
  const signGeo=new THREE.BufferGeometry();
  signGeo.setAttribute('position',new THREE.Float32BufferAttribute([
    -0.5,-0.5, 0.04,  0.5,-0.5, 0.04,  0.5, 0.5, 0.04,  -0.5,-0.5, 0.04,  0.5, 0.5, 0.04, -0.5, 0.5, 0.04,
     0.5,-0.5,-0.04, -0.5,-0.5,-0.04, -0.5, 0.5,-0.04,   0.5,-0.5,-0.04, -0.5, 0.5,-0.04,  0.5, 0.5,-0.04,
  ],3));
  signGeo.setAttribute('uv',new THREE.Float32BufferAttribute([
    0,0, 1,0, 1,1, 0,0, 1,1, 0,1,
    0,0, 1,0, 1,1, 0,0, 1,1, 0,1,
  ],2));
  signGeo.computeBoundingSphere();

  const signMats={}, neon=['#ff4fa3','#4ff0ff','#ffe14f','#7dff6b','#ff8a3c'];
  const hotelCols=[['#122038','#ffd870'],['#3a1426','#ffb0c8'],['#102d34','#7ff0e4'],['#2c1b12','#ffe6b0']];
  const shopFonts=[
    fs=>'900 '+fs+'px Phosphate,"Arial Black",Impact,sans-serif',
    fs=>'italic 900 '+fs+'px "Trebuchet MS","Arial Black",sans-serif',
    fs=>'700 '+fs+'px Rockwell,"Arial Black",serif',
    fs=>'900 '+fs+'px Impact,"Arial Black",sans-serif',
    fs=>'700 '+fs+'px Futura,"Trebuchet MS",sans-serif',
  ];
  const hotelFonts=[
    fs=>'700 '+fs+'px Futura,"Trebuchet MS",sans-serif',
    fs=>'700 '+fs+'px Copperplate,Futura,serif',
  ];
  for(const s of signs){
    const mk=(s.gas?'G:'+s.brand:s.hotel?'H':s.closed?'X':'N')+':'+s.text;
    if(!signMats[mk]){
      let bg,fg,font;
      const fs=Math.min(36,Math.max(18,Math.floor(236/Math.max(s.text.length,5)*1.55)));
      if(s.gas){const br=GAS_BRANDS[s.brand]||GAS_BRANDS.gas;bg=br.sbg;fg=br.sfg;font='900 '+Math.min(40,fs+2)+'px "Arial Black",Impact,sans-serif'}
      else if(s.closed){bg='#ff8a1f';fg='#111111';font='900 30px "Arial Narrow",Impact,"Arial Black",sans-serif'}
      else if(s.hotel){[bg,fg]=pick(hotelCols);font=pick(hotelFonts)(Math.min(32,fs))}
      else{bg='#14081f';fg=pick(neon);font=pick(shopFonts)(fs)}
      signMats[mk]=new THREE.MeshBasicMaterial({side:THREE.FrontSide,map:canvasTex(256,64,(g)=>{
        g.fillStyle=bg;g.fillRect(0,0,256,64);
        if(s.gas&&s.text==='76'){
          g.strokeStyle=fg;g.lineWidth=3;g.strokeRect(3,3,250,58);
          g.fillStyle=fg;g.beginPath();g.arc(128,32,25,0,Math.PI*2);g.fill();
          g.fillStyle=bg;g.font='900 34px "Arial Black",Impact,sans-serif';g.textAlign='center';g.textBaseline='middle';g.fillText('76',128,34);
          return;
        }
        g.strokeStyle=fg;g.lineWidth=s.hotel?2:3;g.strokeRect(3,3,250,58);
        if(s.hotel||s.closed){g.lineWidth=1;g.strokeRect(7,7,242,50)}
        g.font=font;g.textAlign='center';g.textBaseline='middle';
        if(!s.closed&&!s.gas){g.fillStyle='rgba(0,0,0,0.65)';g.fillText(s.text,130,35,232)}
        g.fillStyle=fg;g.fillText(s.text,128,33,232);
      })});
    }
    const m=new THREE.Mesh(signGeo,signMats[mk]);
    m.scale.set(s.w,s.h,1);m.position.set(s.x,s.y,s.z);m.rotation.y=s.rotY;scene.add(m);
  }

  worldC.add(worldMat);for(const k in bldC)bldC[k].add(bldMats[k]);walkC.add(layer(1));roadC.add(layer(2));dashC.add(layer(3));bulbC.add(bulbMat);glowC.add(glowMat);
  $('credit').innerHTML='Map: <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">\u00A9 OpenStreetMap</a> \u00B7 <a href="https://esa-worldcover.org" target="_blank" rel="noopener">ESA WorldCover</a> \u00B7 AWS Terrain';
}

// a random spot along a real street, some distance from the car: mostly in the gutter / on the verge, sometimes in the lane
const _rp={};
function roadPoint(nearX,nearZ,rMin,rMax,where){             // where: 'lane', 'side', or leave out for mostly-side
  let x=0,z=0;
  for(let tries=0;tries<20;tries++){
    let s=0;
    for(let k=0;k<400;k++){
      s=canSegs[Math.floor(Math.random()*canSegs.length)];
      const d=Math.hypot(SEG[s*5]-nearX,SEG[s*5+1]-nearZ);
      if(d>rMin&&d<rMax&&SEG[s*5]>B.x0+EDGE+20&&SEG[s*5]<B.x1-EDGE-20&&SEG[s*5+1]>B.z0+EDGE+20&&SEG[s*5+1]<B.z1-EDGE-20)break;
    }
    const hw=SEG[s*5+4], t=Math.random(), sd=Math.random()<0.5?-1:1;
    const o=where==='side'?sd*(hw+0.5+Math.random()*1.2):where!=='lane'&&Math.random()<0.8?sd*(hw-0.6+Math.random()*2.4):(Math.random()-.5)*hw;
    const ex=SEG[s*5+2]-SEG[s*5],ez=SEG[s*5+3]-SEG[s*5+1],l=Math.hypot(ex,ez)||1;
    x=SEG[s*5]+ex*t-ez/l*o;z=SEG[s*5+1]+ez*t+ex/l*o;
    if(where==='side'&&roadAt(x,z,_rp).m<0.4)continue;                   // 'side' must be off every road, including a crossing one
    if(H(x,z)>0.6&&!inBuilding(x,z))break;
  }
  return{x,z};
}

// recyclables scattered on the streets around the car: every empty bottle is a nickel (HI-5 deposit), and nickels buy gas
const TANK_GAL=16, GAS_PRICE=0.57, PCT_COST=TANK_GAL/100*GAS_PRICE;        // 1975 prices, to match the car
const LOOT=[{name:'empty bottle',cents:5,p:0.5},{name:'six-pack of empties',cents:30,p:0.3},{name:'trash can full of empties',cents:150,p:0.2}];
const cans=[], spillPool=[];
{
  const mat=(c,e,o)=>ps1(new THREE.MeshLambertMaterial(Object.assign({color:c,emissive:e,flatShading:true},o)));
  const glass=mat(0x1f9a48,0x0c5a24), label=mat(0xf4f4ec,0x77776f), band=mat(0x141414,0x000000), star=mat(0xd81e1e,0x6a0808), cap=mat(0x2fae52,0x12602a), card=mat(0x2a7d3c,0x10401c), steel=mat(0x9aa3ad,0x4a5058,{side:THREE.DoubleSide}), rib=mat(0x6f7780,0x353a40), dark=mat(0x0c0f10,0x000000);
  // one green beer bottle, standing on y=0, as three pieces (glass, label, cap). place() copies it somewhere, optionally tilted.
  const cylG=(r0,r1,h,y)=>new THREE.CylinderGeometry(r0,r1,h,7).translate(0,y+h/2,0);
  // the label: a white oval on each side with a black name band across it and a red star above, bent round the glass
  const wrap=(g,r,y)=>{const q=g.attributes.position;for(let i=0;i<q.count;i++){const a=q.getX(i)/r;q.setXYZ(i,r*Math.sin(a),q.getY(i)+y,r*Math.cos(a))}g.computeVertexNormals();return g};
  const both=g=>mergeGeometries([g,g.clone().rotateY(Math.PI)]);
  const STAR=new THREE.Shape([0,1,2,3,4,5,6,7,8,9].map(i=>{const a=i*Math.PI/5,r=i%2?0.02:0.05;return new THREE.Vector2(-Math.sin(a)*r,Math.cos(a)*r)}));
  const BOTTLE={glass:mergeGeometries([cylG(0.2,0.2,0.55,0),cylG(0.075,0.2,0.18,0.55),cylG(0.075,0.075,0.3,0.73)]),label:both(wrap(new THREE.CircleGeometry(1,14).scale(0.2,0.15,1),0.235,0.3)),band:both(wrap(new THREE.PlaneGeometry(0.37,0.075,6,1),0.246,0.3)),star:both(wrap(new THREE.ShapeGeometry(STAR),0.246,0.385)),cap:cylG(0.09,0.09,0.07,1.03)};
  const bottles=(spots,sc=1)=>{const out={};for(const k in BOTTLE)out[k]=mergeGeometries(spots.map(([x,y,z,tx,tz,ry])=>{const g=BOTTLE[k].clone();if(sc!==1)g.scale(sc,sc,sc);return g.rotateY(ry||0).rotateX(tx||0).rotateZ(tz||0).translate(x,y,z)}));return out};
  const add=(grp,parts)=>{grp.add(new THREE.Mesh(parts.glass,glass),new THREE.Mesh(parts.label,label),new THREE.Mesh(parts.band,band),new THREE.Mesh(parts.star,star),new THREE.Mesh(parts.cap,cap))};
  const one=bottles([[0,-0.55,0]]);
  const six=bottles([0,1,2,3,4,5].map(i=>[(i%3-1)*0.45,-0.55,i<3?-0.23:0.23]));
  // green cardboard carrier: a tray round the lower half of the bottles and a handle board down the middle
  const carrier=mergeGeometries([new THREE.BoxGeometry(1.42,0.5,0.98).translate(0,-0.3,0),new THREE.BoxGeometry(1.42,0.95,0.05).translate(0,0.15,0),new THREE.BoxGeometry(0.6,0.12,0.09).translate(0,0.68,0)]);
  // the same oval badge printed on both long sides of the carrier
  const badge={label:both(new THREE.CircleGeometry(1,14).scale(0.42,0.19,1).translate(0,-0.3,0.495)),band:both(new THREE.PlaneGeometry(0.76,0.1).translate(0,-0.3,0.5)),star:both(new THREE.ShapeGeometry(STAR).scale(1.5,1.5,1).translate(0,-0.19,0.5))};
  // shorter, ring-free galvanised trash can (base at y=0, rim at y=0.88) stuffed with a jumbled heap of empties inside the rim
  const drum=new THREE.CylinderGeometry(0.43,0.35,0.88,10,1,true).translate(0,0.44,0);
  const rim=new THREE.TorusGeometry(0.43,0.028,6,10).rotateX(Math.PI/2).translate(0,0.88,0);
  const fill=new THREE.CylinderGeometry(0.39,0.39,0.04,10).translate(0,0.62,0);
  const heap=bottles([
    [ 0.02,0.62, 0.03, 0.08,-0.07,0.4],
    [ 0.18,0.52, 0.09,-0.10, 0.24,1.9],
    [-0.17,0.56, 0.13,-0.16,-0.22,3.1],
    [-0.16,0.47,-0.15, 0.18,-0.15,5.0],
    [ 0.15,0.58,-0.15, 0.22, 0.16,2.6],
    [ 0.01,0.44,-0.19, 0.12, 0.06,4.2],
    [-0.03,0.68, 0.14, 0.30, 0.12,0.9],
  ],0.56);
  for(let n=0;n<30;n++){
    const g=new THREE.Group(), kinds=[new THREE.Group(),new THREE.Group(),new THREE.Group()];
    add(kinds[0],one);kinds[0].rotation.z=0.35;kinds[0].scale.setScalar(1.25);
    add(kinds[1],six);kinds[1].add(new THREE.Mesh(carrier,card),new THREE.Mesh(badge.label,label),new THREE.Mesh(badge.band,band),new THREE.Mesh(badge.star,star));
    kinds[2].add(new THREE.Mesh(drum,steel),new THREE.Mesh(rim,rib),new THREE.Mesh(fill,dark));add(kinds[2],heap);kinds[2].scale.setScalar(1.38);
    g.add(...kinds);g.userData.kinds=kinds;g.scale.setScalar(1.5);g.visible=false;scene.add(g);cans.push(g);
  }
  // pool of flying green bottles that erupt from the Nova on a crash (non-recoverable)
  for(let n=0;n<36;n++){
    const g=new THREE.Group();add(g,one);g.visible=false;scene.add(g);
    spillPool.push({m:g,life:0,age:1,x:0,y:0,z:0,vx:0,vy:0,vz:0,rx:0,ry:0,rz:0,vrx:0,vry:0,vrz:0,bounced:0});
  }
}
let spillI=0, cashFlashT=0, clinkT=0;
function spillBottles(impact,speed){
  if(S.mode!=='play'||S.spillCd>0)return 0;
  const have=Math.floor(S.cash/0.05+1e-6);
  const force=impact*0.75+speed*0.25;
  if(have<=0||force<4.5)return 0;
  const want=Math.max(1,Math.round((force-3.5)*0.55));
  const lost=Math.min(have,want);
  S.cash=Math.max(0,Math.round((S.cash-lost*0.05)*100)/100);
  S.spillCd=0.45;cashFlashT=0.55;
  const nVis=Math.min(lost,24), a0=Math.random()*6.283;
  const spdOut=clamp(5.5+force*0.34,6,16), upBase=clamp(7.5+force*0.22,8,14.5);
  for(let k=0;k<nVis;k++){
    const b=spillPool[spillI];spillI=(spillI+1)%spillPool.length;
    const a=a0+k/nVis*6.283+rr(-0.22,0.22), sp=spdOut*rr(0.75,1.25);
    b.x=S.x+rr(-0.5,0.5);b.y=S.y+1.45+rr(0,0.35);b.z=S.z+rr(-0.5,0.5);
    b.vx=Math.cos(a)*sp+S.vx*0.3;b.vz=Math.sin(a)*sp+S.vz*0.3;b.vy=upBase*rr(0.8,1.25);
    b.rx=rr(0,6.28);b.ry=rr(0,6.28);b.rz=rr(0,6.28);
    b.vrx=rr(-15,15);b.vry=rr(-10,10);b.vrz=rr(-15,15);
    b.age=0;b.life=rr(1.8,2.45);b.bounced=0;
    b.m.position.set(b.x,b.y,b.z);b.m.scale.setScalar(1.35);b.m.visible=true;
  }
  clink(Math.min(lost,8));
  return lost;
}
function updateSpill(dt){
  if(S.spillCd>0)S.spillCd=Math.max(0,S.spillCd-dt);
  if(cashFlashT>0)cashFlashT=Math.max(0,cashFlashT-dt);
  for(const b of spillPool){
    if(b.age>=b.life){if(b.m.visible)b.m.visible=false;continue}
    b.age+=dt;b.vy-=24*dt;
    b.x+=b.vx*dt;b.y+=b.vy*dt;b.z+=b.vz*dt;
    const gnd=H(b.x,b.z)+0.35;
    if(b.y<gnd){
      b.y=gnd;
      if(b.vy<-2.2){
        b.vy=-b.vy*0.46;b.vx*=0.68;b.vz*=0.68;b.vrx*=0.7;b.vrz*=0.7;
        if(!b.bounced){b.bounced=1;clinkOne()}
      }else{b.vy=0;b.vx*=0.85;b.vz*=0.85}
    }
    b.rx+=b.vrx*dt;b.ry+=b.vry*dt;b.rz+=b.vrz*dt;
    b.m.position.set(b.x,b.y,b.z);b.m.rotation.set(b.rx,b.ry,b.rz);
    const rem=b.life-b.age;
    if(rem<=0){b.m.visible=false}
    else{
      b.m.visible=rem>0.65||Math.floor(b.age*24)%2===0;
      b.m.scale.setScalar(1.35*(rem<0.25?rem/0.25:1));
    }
  }
}
function clearSpill(){for(const b of spillPool){b.age=b.life=0;b.m.visible=false}cashFlashT=0}
function placeCan(c,rMin){
  let r=Math.random(),k=0;while(k<LOOT.length-1&&r>LOOT[k].p){r-=LOOT[k].p;k++}
  const p=roadPoint(S.x,S.z,rMin,480,k===2?'side':undefined);                 // trash cans always stand at the side of the road
  c.position.set(p.x,0,p.z);c.userData.y=H(p.x,p.z)+(k===2?0.02:1.9);c.visible=true;
  c.userData.k=k;c.userData.kinds.forEach((m,i)=>m.visible=i===k);
  if(k===2){c.rotation.y=Math.random()*6.28;c.position.y=c.userData.y}
}
// red jerry cans: straight into the tank, no station needed. These sit in the lanes.
const gasCans=[];
{
  const red=ps1(new THREE.MeshLambertMaterial({color:0xde1d1d,emissive:0x780909,flatShading:true}));
  const redDk=ps1(new THREE.MeshLambertMaterial({color:0xa21010,emissive:0x4a0505,flatShading:true}));
  const capDk=ps1(new THREE.MeshLambertMaterial({color:0x2b2c32,emissive:0x101014,flatShading:true}));
  const yel=ps1(new THREE.MeshLambertMaterial({color:0xffd23f,emissive:0x8a6a00,flatShading:true}));
  const part=(geo,x=0,y=0,z=0,rx=0,ry=0,rz=0)=>{
    const g=geo.index?geo.toNonIndexed():geo.clone();
    if(rx||ry||rz)g.rotateX(rx),g.rotateY(ry),g.rotateZ(rz);
    if(x||y||z)g.translate(x,y,z);
    g.deleteAttribute('uv');g.computeVertexNormals();return g;
  };
  const rParts=[], dParts=[], cParts=[], yParts=[];
  // main steel jerry-can body + tapered upper shoulder & recessed handle bay
  rParts.push(part(new THREE.BoxGeometry(1.48,1.52,0.78),0,-0.12,0));
  rParts.push(part(new THREE.BoxGeometry(1.38,0.12,0.72),0,-0.92,0));           // bottom stamped foot rim
  rParts.push(part(new THREE.BoxGeometry(0.96,0.22,0.72),-0.22,0.73,0));        // left upper shoulder under handle
  rParts.push(part(new THREE.BoxGeometry(0.48,0.24,0.70),0.44,0.70,0,0,0,-0.28)); // sloped spout shoulder
  // classic jerry-can top carry handle (3-bar steel grip with open cutout)
  rParts.push(part(new THREE.BoxGeometry(0.98,0.13,0.44),-0.22,1.06,0));        // top grip bar
  rParts.push(part(new THREE.BoxGeometry(0.15,0.28,0.44),-0.63,0.90,0));        // rear handle strut
  rParts.push(part(new THREE.BoxGeometry(0.15,0.28,0.44),0.19,0.90,0));         // front handle strut
  // iconic embossed X-rib stamp + side seam beads on both faces
  for(const sz of[-0.405,0.405]){
    dParts.push(part(new THREE.BoxGeometry(0.98,0.13,0.05),0,-0.14,sz,0,0,0.78));
    dParts.push(part(new THREE.BoxGeometry(0.98,0.13,0.05),0,-0.14,sz,0,0,-0.78));
    dParts.push(part(new THREE.BoxGeometry(0.32,0.32,0.06),0,-0.14,sz));
    dParts.push(part(new THREE.BoxGeometry(1.32,0.08,0.04),0,0.46,sz));
    dParts.push(part(new THREE.BoxGeometry(1.32,0.08,0.04),0,-0.74,sz));
  }
  // dark collar + angled yellow pouring spout & cap
  cParts.push(part(new THREE.CylinderGeometry(0.16,0.18,0.14,8),0.48,0.88,0,0,0,-0.48));
  yParts.push(part(new THREE.CylinderGeometry(0.11,0.15,0.24,8),0.56,1.02,0,0,0,-0.48));
  yParts.push(part(new THREE.CylinderGeometry(0.075,0.10,0.46,7),0.72,1.25,0,0,0,-0.62));
  const rGeo=mergeGeometries(rParts,false), dGeo=mergeGeometries(dParts,false), cGeo=mergeGeometries(cParts,false), yGeo=mergeGeometries(yParts,false);
  for(let n=0;n<14;n++){
    const g=new THREE.Group();
    g.add(new THREE.Mesh(rGeo,red),new THREE.Mesh(dGeo,redDk),new THREE.Mesh(cGeo,capDk),new THREE.Mesh(yGeo,yel));
    g.visible=false;scene.add(g);gasCans.push(g);
  }
}
function placeGas(c,rMin){const p=roadPoint(S.x,S.z,rMin,480,'lane');c.position.set(p.x,0,p.z);c.userData.y=H(p.x,p.z)+1.8;c.visible=true}
const GAS_CAN_PCT=10;
const money=v=>v<0.995?Math.round(v*100)+'\u00A2':'$'+v.toFixed(2);

// ───────────────────────── car
const car=new THREE.Group();scene.add(car);
let body=null;const wheels=[];
// The Nova's lamps, after the real car (nova.jpeg). Each is its own material so it can light independently:
//   LAMP.tail[side]   rear cluster: red, doing tail + brake + turn signal (the signalling side flashes instead of braking)
//   LAMP.rev          white reversing lamp set in the inner half of each rear cluster
//   LAMP.front[side]  amber turn signal beside the grille + amber marker on the front wing
//   LAMP.side         red marker on each rear wing
// side: 1 = left (+x), -1 = right.
const lensMats=[], LAMP={tail:{},front:{},rev:null,side:null}, reds=[], ambers=[], chromes=[];let copper=null;
const lampMat=c=>lam({color:c,side:THREE.DoubleSide});
new GLTFLoader().load('sedan75_lowpoly.glb',gltf=>{
  const root=gltf.scene;
  root.traverse(o=>{
    if(!o.isMesh)return;
    const src=o.material, m=lam({color:src.color});m.name=src.name;
    if(src.name==='lens')lensMats.push(m);
    if(src.name==='red')reds.push(o);
    if(src.name==='amber')ambers.push(o);
    if(src.name==='chrome')chromes.push(o);
    if(src.name==='plate')m.color.set(0x1f64c7);                         // old California blue plate
    if(src.name==='paint_copper')copper=m;
    o.material=m;
  });
  for(const o of chromes)if(o.parent!==reds[0].parent)o.material=copper;   // wheel rims in body colour (the chrome on the wheels, not the body)
  // pull the triangles of a model mesh apart into new meshes, by a rule on each triangle's centre
  const split=(o,bucketOf,mats)=>{
    const p=o.geometry.toNonIndexed().attributes.position, out={};
    for(let i=0;i<p.count;i+=3){
      const ax=[Math.abs(p.getX(i)),Math.abs(p.getX(i+1)),Math.abs(p.getX(i+2))];
      const k=bucketOf((p.getX(i)+p.getX(i+1)+p.getX(i+2))/3,(p.getZ(i)+p.getZ(i+1)+p.getZ(i+2))/3,(p.getY(i)+p.getY(i+1)+p.getY(i+2))/3,Math.min(...ax),Math.max(...ax));if(k===null)continue;
      (out[k]=out[k]||[]);for(let q=i;q<i+3;q++)out[k].push(p.getX(q),p.getY(q),p.getZ(q));
    }
    for(const k in out){
      const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(out[k],3));
      const m=new THREE.Mesh(g,mats[k]);m.position.copy(o.position);m.quaternion.copy(o.quaternion);m.scale.copy(o.scale);o.parent.add(m);
    }
    o.parent.remove(o);
  };
  const quad=(parent,mat,x0,x1,y0,y1,z)=>{
    const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute([x0,y0,z,x1,y0,z,x1,y1,z,x0,y0,z,x1,y1,z,x0,y1,z],3));parent.add(new THREE.Mesh(g,mat));
  };
  LAMP.side=lampMat(0x3a0606);LAMP.rev=lampMat(0x77776f);
  for(const sd of[1,-1]){LAMP.tail[sd]=lampMat(0x3a0606);LAMP.front[sd]=lampMat(0x5a3306)}
  const bodyGroup=reds[0].parent;
  for(const o of reds)split(o,(x,z)=>Math.abs(x)>0.8?'side':null,{side:LAMP.side});        // keep the wing markers; the rear lenses are rebuilt below
  for(const o of ambers)split(o,x=>x>0?'L':'R',{L:LAMP.front[1],R:LAMP.front[-1]});
  // no chrome trim round the tail lights or the front indicators: those bezels are painted body colour instead
  for(const o of chromes)if(o.parent===bodyGroup)split(o,(x,z,y,x0,x1)=>y>0.615&&Math.abs(x)>=0.39&&(z<-1.69&&x0>=0.39&&x1<=0.79||z>1.69&&x0>=0.41&&x1<=0.545)?'paint':'keep',{paint:copper,keep:o.material});
  for(const sd of[1,-1]){                                                                  // split rear clusters: [ red | amber with reverse ] plate [ amber with reverse | red ]
    quad(bodyGroup,LAMP.tail[sd],sd*0.40,sd*0.78,0.63,0.81,-1.752);                         // one red lens across the whole face of the housing
    quad(bodyGroup,LAMP.rev,sd*0.425,sd*0.565,0.685,0.755,-1.757);                          // white reversing lamp, set in the inner half
  }
  const cb=chibi(root);body=cb.body;wheels.push(...cb.wheels);
  car.add(root);
});
const headlight=new THREE.SpotLight(0xfff0c8,0,90,0.55,0.6,1);
headlight.position.set(0,1.1,1.6);headlight.target.position.set(0,-0.5,22);car.add(headlight,headlight.target);
// reversing lamps throw a shorter, wider, weaker pool of white light behind the car
// the red rear lamps and amber front indicators each throw a small pool of their own colour on the road, one per corner
const tailLight={},sigLight={};
for(const sd of[1,-1]){
  const r=tailLight[sd]=new THREE.SpotLight(0xff2a14,0,20,1.05,0.8,1);r.position.set(sd*0.6,0.75,-1.75);r.target.position.set(sd*1.3,-0.75,-3.6);
  const a=sigLight[sd]=new THREE.SpotLight(0xff9418,0,14,1.0,0.8,1);a.position.set(sd*0.75,0.6,1.8);a.target.position.set(sd*2.8,-0.6,5.5);
  car.add(r,r.target,a,a.target);
}
const revLight=new THREE.SpotLight(0xf4f6ff,0,28,0.85,0.7,1);
revLight.position.set(0,0.85,-1.7);revLight.target.position.set(0,-0.6,-9);car.add(revLight,revLight.target);

// exhaust: chunky low-poly puffs
const NP=140;
const puffs=new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1,0),ps1(new THREE.MeshLambertMaterial({flatShading:true,emissive:0x222222})),NP);
puffs.frustumCulled=false;scene.add(puffs);
const pf=[];for(let i=0;i<NP;i++)pf.push({life:0,age:1,p:new THREE.Vector3(),v:new THREE.Vector3(),s:1,rot:R()*6});
let pfi=0;const _m=new THREE.Matrix4(),_q=new THREE.Quaternion(),_s=new THREE.Vector3(),_e=new THREE.Euler(),_c=new THREE.Color(),_v=new THREE.Vector3();
function puff(size,grey,kick,lx=-0.62,ly=0.42,lz=-1.95){       // default spot is the tailpipe; tyre smoke passes a wheel position
  const q=pf[pfi];pfi=(pfi+1)%NP;
  q.p.set(lx,ly,lz).applyMatrix4(car.matrixWorld);
  const fx=Math.sin(S.h),fz=Math.cos(S.h);
  q.v.set(-fx*(1.5+kick)+rr(-.6,.6),rr(1.2,2.4)+kick*.3,-fz*(1.5+kick)+rr(-.6,.6));
  q.age=0;q.life=rr(1.3,2.2);q.s=size;q.g=grey;
  puffs.setColorAt(pfi===0?NP-1:pfi-1,_c.setScalar(grey));puffs.instanceColor.needsUpdate=true;
}
function updatePuffs(dt){
  for(let i=0;i<NP;i++){
    const q=pf[i];
    if(q.age>=q.life){_m.makeScale(0,0,0);puffs.setMatrixAt(i,_m);continue}
    q.age+=dt;q.p.addScaledVector(q.v,dt);q.v.multiplyScalar(1-1.2*dt);q.v.y+=0.6*dt;
    const t=q.age/q.life, sc=q.s*(t<0.25?lerp(0.25,1,t/0.25):t>0.7?lerp(1,0,(t-0.7)/0.3):1)*(1+t*0.9);
    _e.set(q.rot+q.age,q.rot*2+q.age*.7,0);_q.setFromEuler(_e);_s.setScalar(Math.max(sc,0.001));
    _m.compose(q.p,_q,_s);puffs.setMatrixAt(i,_m);
  }
  puffs.instanceMatrix.needsUpdate=true;
}
for(let i=0;i<NP;i++)puffs.setColorAt(i,_c.setScalar(.8));

// skid marks: a ring buffer of dark quads laid down behind the rear tyres
const SKN=500, skidPos=new Float32Array(SKN*18), skidGeo=new THREE.BufferGeometry();
skidGeo.setAttribute('position',new THREE.BufferAttribute(skidPos,3));
const skidMesh=new THREE.Mesh(skidGeo,new THREE.MeshBasicMaterial({color:0x0c0c10,transparent:true,opacity:0.55,side:THREE.DoubleSide,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-4,polygonOffsetUnits:-4}));
skidMesh.frustumCulled=false;scene.add(skidMesh);
let skidI=0;const skidLast={1:null,[-1]:null};
function skidMark(sd,x,z,on){
  const last=skidLast[sd];skidLast[sd]=on?[x,z]:null;
  if(!on||!last)return;
  const dx=x-last[0],dz=z-last[1],l=Math.hypot(dx,dz);if(l<0.05||l>4)return;
  const nx=-dz/l*0.16,nz=dx/l*0.16,ya=H(last[0],last[1])+0.2,yb=H(x,z)+0.2,o=skidI*18;skidI=(skidI+1)%SKN;
  skidPos.set([last[0]+nx,ya,last[1]+nz,last[0]-nx,ya,last[1]-nz,x-nx,yb,z-nz, last[0]+nx,ya,last[1]+nz,x-nx,yb,z-nz,x+nx,yb,z+nz],o);
  skidGeo.attributes.position.needsUpdate=true;
}
function clearSkids(){skidPos.fill(0);skidGeo.attributes.position.needsUpdate=true;skidLast[1]=skidLast[-1]=null}

// ───────────────────────── audio
const music=new Audio('theme.m4a');music.loop=true;music.volume=0.65;
let actx=null,engOsc,engOsc2,engGain,squealGain,sfx,muted=false;
function initAudio(){
  if(actx)return;
  actx=new (window.AudioContext||window.webkitAudioContext)();
  sfx=actx.createGain();sfx.gain.value=1;sfx.connect(actx.destination);
  const lp=actx.createBiquadFilter();lp.type='lowpass';lp.frequency.value=420;
  engGain=actx.createGain();engGain.gain.value=0;
  engOsc=actx.createOscillator();engOsc.type='sawtooth';engOsc2=actx.createOscillator();engOsc2.type='square';
  engOsc.connect(lp);engOsc2.connect(lp);lp.connect(engGain);engGain.connect(sfx);engOsc.start();engOsc2.start();
  // tyre squeal: looping noise through a narrow band-pass, faded in by how hard the car is sliding
  const nb=actx.createBuffer(1,actx.sampleRate,actx.sampleRate),nd=nb.getChannelData(0);for(let i=0;i<nd.length;i++)nd[i]=Math.random()*2-1;
  const ns=actx.createBufferSource();ns.buffer=nb;ns.loop=true;const bp=actx.createBiquadFilter();bp.type='bandpass';bp.frequency.value=1500;bp.Q.value=6;
  squealGain=actx.createGain();squealGain.gain.value=0;ns.connect(bp);bp.connect(squealGain);squealGain.connect(sfx);ns.start();
}
function bang(vol=0.5,dur=0.25){
  if(!actx)return;
  const n=actx.sampleRate*dur,b=actx.createBuffer(1,n,actx.sampleRate),d=b.getChannelData(0);
  for(let i=0;i<n;i++)d[i]=(Math.random()*2-1)*Math.pow(1-i/n,3);
  const s=actx.createBufferSource();s.buffer=b;const g=actx.createGain();g.gain.value=vol;
  const f=actx.createBiquadFilter();f.type='lowpass';f.frequency.value=900;s.connect(f);f.connect(g);g.connect(sfx);s.start();
}
function tick(f){                                   // the blinker relay
  if(!actx)return;const t=actx.currentTime,o=actx.createOscillator(),g=actx.createGain();o.type='square';o.frequency.value=f;
  g.gain.setValueAtTime(0.07,t);g.gain.linearRampToValueAtTime(0,t+0.03);o.connect(g);g.connect(sfx);o.start(t);o.stop(t+0.035);
}
function blip(f1,f2){
  if(!actx)return;const t=actx.currentTime,o=actx.createOscillator(),g=actx.createGain();o.type='square';
  o.frequency.setValueAtTime(f1,t);o.frequency.setValueAtTime(f2,t+0.08);g.gain.setValueAtTime(0.12,t);g.gain.linearRampToValueAtTime(0,t+0.2);
  o.connect(g);g.connect(sfx);o.start(t);o.stop(t+0.21);
}
function clink(n=4){                                // scattered glass-bottle chimes when empties fly out on impact
  if(!actx)return;const t0=actx.currentTime;
  for(let i=0;i<n;i++){
    const t=t0+i*0.035+Math.random()*0.025, o=actx.createOscillator(), g=actx.createGain();
    o.type='triangle';o.frequency.setValueAtTime(1900+Math.random()*2200,t);
    g.gain.setValueAtTime(0.075,t);g.gain.exponentialRampToValueAtTime(0.001,t+0.11);
    o.connect(g);g.connect(sfx);o.start(t);o.stop(t+0.12);
  }
}
function clinkOne(){
  if(!actx||S.time-clinkT<0.045)return;clinkT=S.time;
  const t=actx.currentTime, o=actx.createOscillator(), g=actx.createGain();
  o.type='sine';o.frequency.setValueAtTime(2200+Math.random()*1800,t);
  g.gain.setValueAtTime(0.045,t);g.gain.exponentialRampToValueAtTime(0.001,t+0.08);
  o.connect(g);g.connect(sfx);o.start(t);o.stop(t+0.09);
}

// ───────────────────────── traffic
//
// VEHICLE REGISTRY — to add a new vehicle (truck, bus, moped...), add one entry here. Nothing else needs to change.
//
//   id      any unique name
//   file    path to a .glb model            ── or ──   build: () => THREE.Object3D   (made in code)
//   weight  how common it is relative to the others
//   speed   cruising-speed multiplier (1 = normal car)
//   paint   names of the model's materials that should take the random body colour
//   lamps   {materialName: colour} for materials that should glow (headlights, tail lights)
//   paints  optional list of body colours for this vehicle (defaults to PAINTS)
//   prepare optional (root) => void, run once on the loaded model, e.g. to rescale or re-proportion it
//
// Model conventions (same as the Nova): metres, y up, origin on the ground under the middle of the car,
// front facing +z. Everything else (materials, wheels) is flattened into the vehicle as it stands, so any
// node structure is fine. The collision size is measured from the model automatically.
//   kind    optional driving style: 'bus' (stops at the kerb, then pulls out without looking), 'tourist' (stops dead
//           to admire the view), 'moped' (rides the centre line and filters past everything). Default: ordinary driver.
const PAINTS=[0x6b8e23,0xd9a520,0x8ec5e8,0xf2e6c4,0x6b4423,0xf0f0f0,0xc0392b,0x2a9d8f,0xe67e22,0x3a3a48,0x9b6bb3,0x1f4e8a];
const LAMPS={lens:0xfff2c0,red:0xff2a1a,amber:0xffa020};
const VEHICLES=[
  {id:'sedan',   file:'sedan75_lowpoly.glb', weight:6, speed:1, paint:['paint_copper','paint_black'], lamps:LAMPS, prepare:root=>{chibi(root)}},
  {id:'pickup',  build:buildPickup,  weight:1.6, speed:0.95, paint:['paint'], lamps:LAMPS},
  {id:'van',     build:buildVan,     weight:1.2, speed:0.85, paint:['paint'], lamps:LAMPS, paints:[0xf0f0f0,0xd9a520,0x8ec5e8,0xe67e22,0x2a9d8f]},
  {id:'moped',   build:buildMoped,   weight:1.8, speed:1.15, paint:['paint'], lamps:LAMPS, kind:'moped'},
  {id:'bus',     build:buildBus,     weight:0.9, speed:0.75, paint:['paint'], lamps:LAMPS, kind:'bus', paints:[0xf2c230,0xf0f0f0,0x8ec5e8]},
  {id:'trolley', build:buildTrolley, weight:0.7, speed:0.6,  paint:['paint'], lamps:LAMPS, kind:'tourist', paints:[0xb02a2a,0x1f6b4a]},
];
const TRAFFIC_COUNT=40;                     // vehicles kept alive around the player

// the Nova's cartoon proportions (fat, tall, short body on chunky tyres); shared by the player's car and traffic sedans
function chibi(root){
  const body=root.getObjectByName('body'), wheels=[];
  body.scale.set(1.22,1.28,0.94);
  for(const n of['wheel_FL','wheel_FR','wheel_RL','wheel_RR']){
    const w=root.getObjectByName(n);
    w.scale.set(1.9,1.3,1.3);
    w.position.set(Math.sign(w.position.x)*0.98,0.38*1.3,Math.sign(w.position.z)*1.07*0.94);
    wheels.push({o:w,base:w.quaternion.clone(),flip:w.position.x<0?-1:1,front:w.position.z>0});
  }
  body.position.y=0.38*1.3-0.38*1.28+0.02;
  return {body,wheels};
}
// ── vehicles made in code (stand-ins until there are models). All use the same named materials as the registry expects.
function vparts(){
  const g=new THREE.Group(), mats={};
  const m=(name,color)=>mats[name]||(mats[name]=Object.assign(new THREE.MeshLambertMaterial({color}),{name}));
  const box=(mat,w,h,d,x,y,z,rx)=>{const b=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),mat);b.position.set(x,y,z);if(rx)b.rotation.x=rx;g.add(b)};
  const wheel=(r,w,x,z)=>{const c=new THREE.Mesh(new THREE.CylinderGeometry(r,r,w,8),m('tire',0x101010));c.rotation.z=Math.PI/2;c.position.set(x,r,z);g.add(c)};
  return {g,box,wheel,paint:m('paint',0xffffff),glass:m('glass',0x10161c),chrome:m('chrome',0x9aa3ad),lens:m('lens',0xffffff),red:m('red',0xff0000),amber:m('amber',0xffa020),m};
}
function buildVan(){
  const {g,box,wheel,paint,glass,chrome,lens,red}=vparts();
  box(paint,2.3,2.0,5.0,0,1.55,-0.2);box(paint,2.2,1.0,0.9,0,1.05,2.7);                    // body, stubby nose
  box(glass,2.1,0.8,0.1,0,2.0,2.33);box(glass,2.34,0.7,1.3,0,2.0,1.4);                      // windscreen, cab side windows
  box(chrome,2.4,0.3,0.25,0,0.55,3.2);box(chrome,2.4,0.3,0.25,0,0.55,-2.8);                 // bumpers
  for(const sx of[-0.8,0.8]){box(lens,0.4,0.3,0.1,sx,1.05,3.16);box(red,0.35,0.5,0.1,sx,1.1,-2.71)}
  for(const sx of[-1.05,1.05])for(const sz of[1.9,-1.7])wheel(0.55,0.5,sx,sz);
  return g;
}
function buildPickup(){                                                                    // pickup with surfboards hanging out of the bed
  const {g,box,wheel,paint,glass,chrome,lens,red,m}=vparts();
  box(paint,2.2,0.75,5.3,0,0.95,0);box(paint,2.1,0.85,1.7,0,1.7,0.55);                      // chassis, cab
  box(glass,2.14,0.5,1.3,0,1.8,0.55);box(glass,1.9,0.5,0.1,0,1.8,1.41);
  for(const sx of[-1.02,1.02])box(paint,0.16,0.45,2.3,sx,1.5,-1.45);box(paint,2.2,0.45,0.16,0,1.5,-2.57);   // bed sides, tailgate
  box(chrome,2.3,0.28,0.22,0,0.55,2.75);box(chrome,2.3,0.28,0.22,0,0.55,-2.75);
  for(const sx of[-0.8,0.8]){box(lens,0.38,0.28,0.1,sx,1.0,2.66);box(red,0.3,0.4,0.1,sx,1.05,-2.66)}
  box(m('board1',0xffe14f),0.55,0.09,3.3,-0.35,1.95,-1.2,0.13);box(m('board2',0x4ff0ff),0.55,0.09,3.1,0.35,1.9,-1.3,0.11);
  for(const sx of[-1.0,1.0])for(const sz of[1.75,-1.7])wheel(0.52,0.45,sx,sz);
  return g;
}
function buildBus(){                                                                       // city bus
  const {g,box,wheel,paint,glass,chrome,lens,red,amber,m}=vparts();
  box(paint,2.6,2.7,10.6,0,1.9,0);box(m('stripe',0xe67e22),2.64,0.3,10.62,0,1.45,0);
  box(glass,2.64,0.95,9.2,0,2.45,-0.3);box(glass,2.4,1.2,0.1,0,2.3,5.27);
  box(amber,1.7,0.32,0.1,0,3.05,5.28);                                                      // lit destination board
  box(chrome,2.7,0.35,0.25,0,0.6,5.35);box(chrome,2.7,0.35,0.25,0,0.6,-5.35);
  for(const sx of[-1.0,1.0]){box(lens,0.4,0.3,0.1,sx,1.0,5.3);box(red,0.35,0.6,0.1,sx,1.3,-5.3)}
  for(const sx of[-1.15,1.15])for(const sz of[3.5,-3.2])wheel(0.6,0.5,sx,sz);
  return g;
}
function buildTrolley(){                                                                   // Waikiki open-sided tour trolley, packed with expressive chibi sightseers
  const {g,box,paint,glass,chrome,lens,red,amber,m}=vparts();
  const add=(geo,mat,x=0,y=0,z=0,rx=0,ry=0,rz=0,sx=1,sy=1,sz=1)=>{
    const o=new THREE.Mesh(geo,mat);o.position.set(x,y,z);if(rx||ry||rz)o.rotation.set(rx,ry,rz);if(sx!==1||sy!==1||sz!==1)o.scale.set(sx,sy,sz);g.add(o);return o;
  };
  const wood=m('wood',0x8c5628), woodDk=m('woodDk',0x5c3416), brass=m('brass',0xd9a838), cream=m('cream',0xf2ebd4);
  const tire=m('tire',0x16161a), wall=m('wall',0xeae4d2), dark=m('dark',0x1c1e24), mapPaper=m('map',0xf5efdc);

  // chunky retro tires with whitewalls & gleaming brass hubcaps
  for(const sx of[-1.02,1.02])for(const sz of[2.1,-2.1]){
    add(new THREE.CylinderGeometry(0.52,0.52,0.42,10),tire,sx,0.52,sz,0,0,Math.PI/2);
    add(new THREE.CylinderGeometry(0.36,0.36,0.44,10),wall,sx,0.52,sz,0,0,Math.PI/2);
    add(new THREE.CylinderGeometry(0.22,0.22,0.46,8),brass,sx,0.52,sz,0,0,Math.PI/2);
  }

  // lower trolley hull: painted skirt + warm varnished teak wainscoting + brass trim rails
  box(paint,2.32,0.72,6.7,0,0.92,0);
  box(wood,2.38,0.34,5.4,0,1.22,-0.32);                                                    // side wood panelling
  box(brass,2.42,0.07,6.72,0,1.40,0);                                                      // upper brass belt trim
  box(brass,2.40,0.06,6.72,0,0.62,0);                                                      // lower brass sill trim
  box(woodDk,2.16,0.12,6.4,0,1.24,-0.05);                                                  // slatted wooden floor
  // front cab cowl, wooden-framed split windshield & front destination brow
  box(paint,2.32,1.34,1.05,0,1.98,2.82);
  box(wood,2.16,0.92,0.14,0,2.24,3.30);
  box(glass,0.92,0.74,0.16,0.50,2.24,3.32);box(glass,0.92,0.74,0.16,-0.50,2.24,3.32);      // split windscreen
  box(amber,1.42,0.24,0.10,0,2.86,3.36);                                                   // lit WAIKIKI header sign
  // vintage brass bell on the front brow
  add(new THREE.ConeGeometry(0.14,0.18,8),brass,0,3.18,3.44);
  add(new THREE.SphereGeometry(0.06,6,5),brass,0,3.08,3.44);
  // iconic two-tier Waikiki clerestory monitor roof + cream transom windows
  box(paint,2.52,0.20,7.05,0,3.04,0.05);                                                   // main roof canopy
  box(brass,2.56,0.06,7.10,0,2.94,0.05);                                                   // brass roof drip rail
  box(paint,1.48,0.32,5.65,0,3.26,-0.05);                                                  // raised clerestory monitor
  box(cream,1.52,0.14,5.30,0,3.24,-0.05);                                                  // clerestory transom panes
  // turned wood/brass open-side stanchions & side safety rails
  for(const sx of[-1.11,1.11]){
    for(const sz of[-3.15,-1.65,-0.15,1.35]){
      add(new THREE.CylinderGeometry(0.055,0.065,1.62,7),wood,sx,2.20,sz);
      add(new THREE.CylinderGeometry(0.075,0.075,0.12,7),brass,sx,1.52,sz);
      add(new THREE.CylinderGeometry(0.075,0.075,0.12,7),brass,sx,2.85,sz);
    }
    box(brass,0.05,0.05,4.6,sx,1.62,-0.90);                                                // side safety grab rail
  }
  // rear observation railing
  for(const sx of[-0.75,0,0.75])add(new THREE.CylinderGeometry(0.04,0.04,0.78,6),brass,sx,1.64,-3.32);
  box(brass,2.24,0.05,0.06,0,2.02,-3.32);
  // chunky bumpers & glowing lamps (round headlights in brass bezels, red tail lamps, amber roof markers)
  box(chrome,2.44,0.26,0.24,0,0.56,3.42);box(chrome,2.44,0.26,0.24,0,0.56,-3.44);
  for(const sx of[-0.86,0.86]){
    add(new THREE.CylinderGeometry(0.20,0.22,0.12,10),brass,sx,1.16,3.34,Math.PI/2,0,0);
    add(new THREE.CylinderGeometry(0.16,0.16,0.06,10),lens,sx,1.16,3.39,Math.PI/2,0,0);
    box(red,0.28,0.34,0.10,sx,1.16,-3.36);
    box(amber,0.14,0.12,0.10,sx,2.94,3.52);
    box(amber,0.14,0.12,0.10,sx,2.94,-3.44);
  }

  // wooden slatted passenger benches (seat + angled backrest) + driver steering wheel
  for(const sz of[-2.45,-0.95,0.55]){
    box(wood,2.02,0.12,0.44,0,1.56,sz+0.12);                                               // bench seat
    add(new THREE.BoxGeometry(2.02,0.48,0.10),woodDk,0,1.82,sz-0.12,-0.16,0,0);            // angled backrest
  }
  // trolley driver up front (Aloha shirt, cap, gripping big vintage steering wheel)
  const drvSkin=m('tSkin0',0xd98f55), drvShirt=m('tDrv',0x2a8c82), drvCap=m('tCap',0x1c2b4a);
  add(new THREE.CylinderGeometry(0.035,0.04,0.68,6),dark,0.48,1.56,2.78,-0.45,0,0);        // steering column
  add(new THREE.TorusGeometry(0.20,0.03,6,10),dark,0.48,1.86,2.62,1.1,0,0);                // steering wheel
  add(new THREE.CylinderGeometry(0.20,0.19,0.50,8),drvShirt,0.48,1.84,2.14,0.08,0,0,1.1,1,0.82);
  add(new THREE.IcosahedronGeometry(0.21,1),drvSkin,0.48,2.30,2.18);
  add(new THREE.SphereGeometry(0.22,8,5,0,Math.PI*2,0,Math.PI*0.5),drvCap,0.48,2.35,2.16);
  box(drvCap,0.28,0.05,0.18,0.48,2.38,2.34);                                               // driver cap brim
  for(const ax of[-0.24,0.24])add(new THREE.CylinderGeometry(0.055,0.05,0.44,6),drvSkin,0.48+ax,1.92,2.40,1.25,0,-ax*0.4);

  // chibi sightseers: varied outfits, skin tones, leis, sun hats, shades, camera & pointing/waving poses!
  const skins=[0xf3b892,0xf69a88,0xe59d62,0xc67c48,0xf0be96,0x8c5634].map((c,i)=>m('pSk'+i,c));
  const shirts=[0xe84a42,0x2eb8b0,0xf5c83c,0xe665a4,0x48b85a,0x3664b8,0xf07a28,0x7cd49c,0xd6486e].map((c,i)=>m('pSh'+i,c));
  const hairs=[0x241914,0x704828,0xd9b24c,0xc45828,0xd8d6d0,0x1a1a22].map((c,i)=>m('pHr'+i,c));
  const hats=[0xedd69a,0xf5f2e8,0x3a78c4,0xe8647c].map((c,i)=>m('pHt'+i,c));
  const leiPink=m('leiP',0xff7eb6), leiYel=m('leiY',0xffe04a), shades=m('tShades',0x111218);

  // [x, rowZ, skinIdx, shirtIdx, hairIdx, hatType, yaw, pose, lei]
  // (+x is left side, -x is right/curb side; hatType: 0=none, 1=straw sun hat, 2=cap, 3=bucket hat, 4=visor; pose: 0=chill, 1=camera, 2=pointing, 3=waving, 4=map; lei: 0=none, 1=pink, 2=yellow)
  const pax=[
    [-0.68, 0.55, 1, 0, 2, 1, -0.45, 1, 1],                                                // front-right: sunburned tourist snapping photos out the curb side!
    [ 0.02, 0.55, 0, 1, 0, 0,  0.10, 4, 0],                                                // front-mid: reading a folded Honolulu map
    [ 0.68, 0.55, 2, 2, 1, 2,  0.40, 2, 2],                                                // front-left: pointing excitedly out the left!
    [-0.68,-0.95, 3, 3, 5, 3, -0.32, 0, 2],                                                // mid-right: bucket hat + yellow lei
    [ 0.00,-0.95, 4, 4, 3, 0, -0.18, 0, 0],                                                // mid-mid: ginger hair, taking in the breeze
    [ 0.68,-0.95, 0, 5, 4, 1,  0.48, 1, 0],                                                // mid-left: silver-haired tourist with sun hat & camera!
    [-0.65,-2.45, 5, 6, 5, 4, -0.25, 3, 1],                                                // back-right: waving cheerfully from the back row!
    [ 0.02,-2.45, 1, 7, 1, 2,  0.12, 0, 0],                                                // back-mid: cap & shades
    [ 0.66,-2.45, 2, 8, 0, 0,  0.35, 3, 2],                                                // back-left: waving with a yellow lei
  ];
  for(const [px,pz,sk,sh,hr,ht,yaw,pose,lei] of pax){
    const pg=new THREE.Group();pg.position.set(px,1.62,pz+0.08);pg.rotation.y=yaw;
    const pAdd=(geo,mat,x=0,y=0,z=0,rx=0,ry=0,rz=0,sx=1,sy=1,sz=1)=>{
      const o=new THREE.Mesh(geo,mat);o.position.set(x,y,z);if(rx||ry||rz)o.rotation.set(rx,ry,rz);if(sx!==1||sy!==1||sz!==1)o.scale.set(sx,sy,sz);pg.add(o);return o;
    };
    const pSk=skins[sk], pSh=shirts[sh], pHr=hairs[hr];
    // chunky seated torso + short-sleeve shoulders + legs on bench
    pAdd(new THREE.CylinderGeometry(0.18,0.19,0.48,8),pSh,0,0.24,0,0,0,0,1.15,1,0.82);
    pAdd(new THREE.BoxGeometry(0.36,0.14,0.34),m('tShrt',0x354860),0,0.02,0.12);
    if(lei)pAdd(new THREE.TorusGeometry(0.17,0.045,5,9),lei===1?leiPink:leiYel,0,0.44,0.02,Math.PI/2+0.2,0,0);
    // chibi head + dark sunglasses + hair / tourist hat
    pAdd(new THREE.IcosahedronGeometry(0.21,1),pSk,0,0.68,0.02,0,0,0,0.96,1.03,0.96);
    pAdd(new THREE.BoxGeometry(0.30,0.08,0.07),shades,0,0.69,0.20);
    if(ht===1){                                                                            // wide straw sun hat + ribbon
      pAdd(new THREE.CylinderGeometry(0.36,0.38,0.04,10),hats[0],0,0.83,0.02);
      pAdd(new THREE.CylinderGeometry(0.18,0.22,0.14,9),hats[0],0,0.90,0.02);
      pAdd(new THREE.CylinderGeometry(0.21,0.22,0.045,9),hats[3],0,0.86,0.02);
    }else if(ht===2){                                                                      // baseball cap
      pAdd(new THREE.SphereGeometry(0.22,8,5,0,Math.PI*2,0,Math.PI*0.52),hats[2],0,0.73,0.01);
      pAdd(new THREE.BoxGeometry(0.26,0.04,0.18),hats[2],0,0.77,0.20);
    }else if(ht===3){                                                                      // floppy bucket hat
      pAdd(new THREE.CylinderGeometry(0.25,0.31,0.08,9),hats[1],0,0.80,0.02);
      pAdd(new THREE.CylinderGeometry(0.18,0.22,0.13,9),hats[1],0,0.88,0.02);
    }else if(ht===4){                                                                      // sun visor + hair puff
      pAdd(new THREE.SphereGeometry(0.22,8,6,0,Math.PI*2,0,Math.PI*0.56),pHr,0,0.72,-0.01,-0.2,0,0);
      pAdd(new THREE.BoxGeometry(0.28,0.04,0.16),hats[3],0,0.78,0.19);
    }else{                                                                                 // bare hair cap
      pAdd(new THREE.SphereGeometry(0.22,8,6,0,Math.PI*2,0,Math.PI*0.58),pHr,0,0.72,-0.02,-0.25,0,0);
    }
    // arms + tourist props!
    for(const sx of[-1,1])pAdd(new THREE.SphereGeometry(0.095,6,5),pSh,sx*0.24,0.40,0.02);
    if(pose===1){                                                                          // holding up a retro camera!
      for(const sx of[-1,1])pAdd(new THREE.CylinderGeometry(0.05,0.045,0.34,6),pSk,sx*0.18,0.50,0.18,1.1,0,-sx*0.35);
      pAdd(new THREE.BoxGeometry(0.22,0.14,0.12),dark,0,0.62,0.32);
      pAdd(new THREE.CylinderGeometry(0.055,0.06,0.09,8),chrome,0,0.62,0.40,Math.PI/2,0,0);
    }else if(pose===2){                                                                    // pointing excitedly out the side!
      const side=px<0?-1:1;
      pAdd(new THREE.CylinderGeometry(0.05,0.045,0.44,6),pSk,side*0.34,0.50,0.12,0.45,0,-side*1.05);
      pAdd(new THREE.CylinderGeometry(0.05,0.045,0.32,6),pSk,-side*0.24,0.26,0.06,0.3,0,side*0.15);
    }else if(pose===3){                                                                    // waving cheerfully up high!
      const side=px<0?-1:1;
      pAdd(new THREE.CylinderGeometry(0.05,0.045,0.44,6),pSk,side*0.28,0.66,0.04,0,0,-side*0.35);
      pAdd(new THREE.SphereGeometry(0.06,6,5),pSk,side*0.36,0.88,0.04);
      pAdd(new THREE.CylinderGeometry(0.05,0.045,0.32,6),pSk,-side*0.24,0.26,0.06,0.25,0,side*0.15);
    }else if(pose===4){                                                                    // holding a folded tourist map!
      for(const sx of[-1,1])pAdd(new THREE.CylinderGeometry(0.05,0.045,0.32,6),pSk,sx*0.20,0.36,0.18,1.25,0,-sx*0.2);
      pAdd(new THREE.BoxGeometry(0.36,0.24,0.03),mapPaper,0,0.40,0.32,-0.45,0,0);
    }else{
      for(const sx of[-1,1])pAdd(new THREE.CylinderGeometry(0.05,0.045,0.32,6),pSk,sx*0.24,0.26,0.08,0.35,0,-sx*0.1);
    }
    g.add(pg);
  }
  return g;
}
function buildMoped(){                                                                     // chunky vintage Honolulu scooter + rider in aloha shirt & shades, no helmet
  const {g,box,paint,chrome,lens,red,amber,m}=vparts();
  const add=(geo,mat,x=0,y=0,z=0,rx=0,ry=0,rz=0,sx=1,sy=1,sz=1)=>{
    const o=new THREE.Mesh(geo,mat);o.position.set(x,y,z);if(rx||ry||rz)o.rotation.set(rx,ry,rz);if(sx!==1||sy!==1||sz!==1)o.scale.set(sx,sy,sz);g.add(o);return o;
  };
  const tire=m('tire',0x16161a), wall=m('wall',0xeae4d2), rubber=m('rubber',0x24262b), seat=m('seat',0x3d2618);
  const skin=m('skin',0xe89c60), hair=m('hair',0x241a14), shades=m('shades',0x111218);
  const shirt=m('shirt',0xe0483e), pattern=m('pattern',0xf7d86c), shorts=m('shorts',0x2b4868), flip=m('flip',0x22a699);

  // chunky chibi wheels with whitewalls & chrome hubcaps (matching the Nova's fat-tire vibe)
  for(const sz of[0.72,-0.68]){
    add(new THREE.CylinderGeometry(0.34,0.34,0.24,10),tire,0,0.34,sz,0,0,Math.PI/2);
    add(new THREE.CylinderGeometry(0.24,0.24,0.255,10),wall,0,0.34,sz,0,0,Math.PI/2);
    add(new THREE.CylinderGeometry(0.16,0.16,0.27,8),chrome,0,0.34,sz,0,0,Math.PI/2);
  }

  // vintage Vespa-style curved step-through body (takes random vehicle paint color!)
  // plump rounded rear cowl & side fenders
  add(new THREE.SphereGeometry(0.46,10,8),paint,0,0.62,-0.52,0,0,0,0.82,0.72,1.25);
  box(paint,0.52,0.24,0.72,0,0.40,-0.02);                                                  // floorboard chassis
  box(rubber,0.44,0.04,0.56,0,0.53,-0.02);                                                 // dark rubber floor mat
  // swept front leg shield + classic nose horn crest + front mudguard
  add(new THREE.BoxGeometry(0.56,0.68,0.14),paint,0,0.78,0.50,-0.24,0,0);
  add(new THREE.BoxGeometry(0.18,0.50,0.12),paint,0,0.78,0.58,-0.24,0,0);
  add(new THREE.BoxGeometry(0.10,0.18,0.06),chrome,0,0.74,0.64,-0.24,0,0);                 // chrome nose badge
  add(new THREE.SphereGeometry(0.36,8,6,0,Math.PI*2,0,Math.PI*0.55),paint,0,0.42,0.74,0.18,0,0,0.68,0.85,1.08); // front fender
  // steering column, sculpted handlebar nacelle, grips & twin chrome mirrors
  add(new THREE.CylinderGeometry(0.065,0.08,0.48,7),paint,0,1.00,0.46,-0.24,0,0);
  add(new THREE.BoxGeometry(0.34,0.18,0.24),paint,0,1.22,0.42,-0.12,0,0);
  add(new THREE.CylinderGeometry(0.032,0.032,0.82,7),chrome,0,1.23,0.40,0,0,Math.PI/2);    // handlebars
  for(const sx of[-0.36,0.36]){
    add(new THREE.CylinderGeometry(0.045,0.045,0.18,7),rubber,sx,1.23,0.40,0,0,Math.PI/2); // rubber handgrips
    add(new THREE.CylinderGeometry(0.015,0.015,0.22,5),chrome,sx*0.62,1.34,0.41,0,0,-sx*0.35);
    add(new THREE.CylinderGeometry(0.065,0.065,0.03,8),chrome,sx*0.72,1.45,0.41,Math.PI/2,0,0); // round mirrors
  }
  // plump cushioned brown vinyl saddle + rear chrome grab rack + side muffler
  add(new THREE.BoxGeometry(0.42,0.18,0.66),seat,0,0.92,-0.34,0.06,0,0);
  add(new THREE.CylinderGeometry(0.18,0.21,0.18,8),seat,0,0.92,-0.02,0,0,0,1.05,1,0.8);
  add(new THREE.BoxGeometry(0.34,0.05,0.24),chrome,0,0.92,-0.80,0.15,0,0);                 // rear luggage rack
  add(new THREE.CylinderGeometry(0.065,0.075,0.52,7),chrome,-0.29,0.34,-0.52,Math.PI/2+0.12,0,0); // muffler

  // glowing lamps: big round front headlight + chrome bezel, bright red tail light + amber turn pods
  add(new THREE.CylinderGeometry(0.145,0.155,0.10,10),chrome,0,1.22,0.52,Math.PI/2,0,0);
  add(new THREE.CylinderGeometry(0.12,0.12,0.06,10),lens,0,1.22,0.56,Math.PI/2,0,0);
  box(red,0.20,0.15,0.09,0,0.74,-1.08);
  for(const sx of[-0.22,0.22])box(amber,0.08,0.08,0.08,sx,0.74,-1.02);

  // chunky chibi rider: Aloha shirt, surf shorts, slippahs, windblown hair & shades
  // torso leaning slightly into the breeze + shirt collar & bright floral accent bands
  add(new THREE.CylinderGeometry(0.22,0.20,0.54,8),shirt,0,1.30,-0.24,0.18,0,0,1.12,1,0.82);
  add(new THREE.BoxGeometry(0.48,0.10,0.34),pattern,0,1.34,-0.23,0.18,0,0);                // aloha print stripe
  add(new THREE.BoxGeometry(0.44,0.07,0.32),pattern,0,1.16,-0.26,0.18,0,0);
  add(new THREE.CylinderGeometry(0.085,0.095,0.14,7),skin,0,1.60,-0.17,0.12,0,0);          // neck
  // expressive slightly oversized chibi head + nose + cool sunglasses + windblown hair
  add(new THREE.IcosahedronGeometry(0.23,1),skin,0,1.79,-0.14,0,0,0,0.96,1.04,0.96);
  add(new THREE.SphereGeometry(0.24,8,6,0,Math.PI*2,0,Math.PI*0.56),hair,0,1.84,-0.19,-0.32,0,0,1.02,1.0,1.06);
  add(new THREE.ConeGeometry(0.16,0.22,5),hair,0,1.92,-0.32,-0.75,0,0);                    // windblown hair tuft
  box(shades,0.34,0.09,0.08,0,1.80,0.06);                                                  // sunglasses
  // arms reaching from shoulders to the handlebars
  for(const sx of[-1,1]){
    add(new THREE.SphereGeometry(0.11,6,5),shirt,sx*0.28,1.48,-0.18);                      // short sleeve shoulder
    add(new THREE.CylinderGeometry(0.065,0.055,0.56,6),skin,sx*0.31,1.36,0.10,1.15,0,-sx*0.14); // forearm to grip
    add(new THREE.SphereGeometry(0.065,6,5),skin,sx*0.34,1.23,0.38);                       // hand on grip
  }
  // seated legs (surf shorts + calves + slippahs resting on the floorboard)
  add(new THREE.BoxGeometry(0.44,0.20,0.38),shorts,0,1.02,-0.24);
  for(const sx of[-0.17,0.17]){
    add(new THREE.CylinderGeometry(0.095,0.085,0.38,7),shorts,sx,0.97,-0.02,1.35,0,0);     // thigh
    add(new THREE.CylinderGeometry(0.075,0.065,0.40,7),skin,sx,0.75,0.14,-0.18,0,0);       // shin
    add(new THREE.BoxGeometry(0.12,0.05,0.22),flip,sx,0.57,0.14);                          // slippah
  }
  return g;
}

// ── road network for traffic: nodes at every OSM point, directed edges that respect one-way streets.
// Service roads and anything beyond the barricades are left out, so traffic stays where the player can go.
const TN=[], TE=[], tNodeIdx=new Map(), tHash=new Map(), TCELL=128;
function tNode(x,z){const k=x+','+z;let i=tNodeIdx.get(k);if(i===undefined){i=TN.length;TN.push({x,z,out:[]});tNodeIdx.set(k,i)}return i}
function tEdge(a,b,r){
  const A=TN[a],Bn=TN[b],len=Math.hypot(Bn.x-A.x,Bn.z-A.z);
  const e={a,b,len,dx:(Bn.x-A.x)/len,dz:(Bn.z-A.z)/len,hw:r.w/2,rank:r.r,one:!!r.o};
  A.out.push(TE.length);
  const k=Math.floor((A.x+Bn.x)/2/TCELL)*8192+Math.floor((A.z+Bn.z)/2/TCELL);let l=tHash.get(k);if(!l)tHash.set(k,l=[]);l.push(TE.length);
  TE.push(e);
}
function tWay(r){
  if(r.r<1)return;
  const p=r.p, m=EDGE+8;let prev=-1;
  for(let i=0;i<p.length;i+=2){
    const x=p[i],z=p[i+1], n=x>B.x0+m&&x<B.x1-m&&z>B.z0+m&&z<B.z1-m?tNode(x,z):-1;
    if(n>=0&&prev>=0&&n!==prev){if(r.o!==-1)tEdge(prev,n,r);if(r.o!==1)tEdge(n,prev,r)}
    prev=n;
  }
}

// ── vehicle types: each becomes three instanced meshes (body paint / trim / glowing lamps), so 36 cars cost a handful of draw calls
const tTypes=[], tCars=[];let trafficReady=false;
function makeType(def,root){
  if(def.prepare)def.prepare(root);
  root.updateMatrixWorld(true);
  const parts={paint:[[],[]],trim:[[],[]],lamps:[[],[]]}, v=new THREE.Vector3(), box=new THREE.Box3(), white=C(0xffffff);
  root.traverse(o=>{
    if(!o.isMesh)return;
    const name=o.material.name||'', part=def.paint.includes(name)?'paint':def.lamps&&name in def.lamps?'lamps':'trim';
    const col=part==='paint'?white:part==='lamps'?C(def.lamps[name]):o.material.color;
    const g=o.geometry.index?o.geometry.toNonIndexed():o.geometry, pos=g.attributes.position;
    for(let i=0;i<pos.count;i++){v.fromBufferAttribute(pos,i).applyMatrix4(o.matrixWorld);parts[part][0].push(v.x,v.y,v.z);parts[part][1].push(col.r,col.g,col.b);box.expandByPoint(v)}
  });
  const t={def,meshes:[],n:0,hl:Math.max(box.max.z,-box.min.z),hw:Math.max(box.max.x,-box.min.x)};
  const mats={paint:lam({vertexColors:true}),trim:lam({vertexColors:true}),lamps:ps1(new THREE.MeshBasicMaterial({vertexColors:true}))};
  t.build=count=>{
    for(const k in parts){
      if(!parts[k][0].length)continue;
      const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(parts[k][0],3));g.setAttribute('color',new THREE.Float32BufferAttribute(parts[k][1],3));
      const m=new THREE.InstancedMesh(g,mats[k],count);m.frustumCulled=false;m.userData.paint=k==='paint';
      for(let i=0;i<count;i++){m.setMatrixAt(i,_m.makeScale(0,0,0));if(k==='paint')m.setColorAt(i,white)}
      scene.add(m);t.meshes.push(m);
    }
  };
  return t;
}
function initTraffic(){
  const loader=new GLTFLoader();
  return Promise.all(VEHICLES.map(def=>def.file?new Promise((ok,no)=>loader.load(def.file,g=>ok(makeType(def,g.scene)),undefined,no)):Promise.resolve(makeType(def,def.build())))).then(types=>{
    tTypes.push(...types);
    const total=VEHICLES.reduce((a,d)=>a+d.weight,0);
    for(let i=0;i<TRAFFIC_COUNT;i++){
      let r=(i+0.5)/TRAFFIC_COUNT*total,k=0;while(k<types.length-1&&r>VEHICLES[k].weight){r-=VEHICLES[k].weight;k++}      // spread types through the pool by weight
      tCars.push({type:types[k],slot:types[k].n++,on:false,e:null,s:0,v:0,x:0,z:0,y:0,h:0,lane:1,next:-1,stun:0,wait:0,ghost:0,honkT:0,hitT:0,spd:1,dodge:0,jolt:0,weaveT:0,smoke:0,gawkT:0,busT:0,blindT:0,nerve:0.5,tourist:false,gawkCd:20,busCd:10});
    }
    for(const t of types)t.build(t.n);
    trafficReady=true;
  });
}

const tRail=(c,out)=>{const e=c.e,A=TN[e.a],moped=c.type.def.kind==='moped',off=(e.one?c.lane*(moped?0.08:e.hw>4.4?0.45:0):moped?0.1:0.45)*e.hw+c.dodge+c.jolt;out.x=A.x+e.dx*c.s-e.dz*off;out.z=A.z+e.dz*c.s+e.dx*off;return out};
function tPickNext(c){                                         // choose where to go at the end of this edge: mostly straight on
  const e=c.e,outs=TN[e.b].out;let tot=0,ws=[];
  for(const i of outs){const n=TE[i];if(n.b===e.a){ws.push(0);continue}const cs=e.dx*n.dx+e.dz*n.dz,w=(cs>0.8?5:cs>-0.2?1.5:0.3)*(n.rank+1);ws.push(w);tot+=w}
  c.next=-1;c.turn=1;if(!tot)return;
  let r=Math.random()*tot;for(let k=0;k<outs.length;k++){r-=ws[k];if(r<=0&&ws[k]>0){c.next=outs[k];break}}
  if(c.next<0)c.next=outs[ws.findIndex(w=>w>0)];
  c.turn=e.dx*TE[c.next].dx+e.dz*TE[c.next].dz;
}
const _tp={x:0,z:0};
function tSpawn(c,rMin,rMax){
  for(let tries=0;tries<6;tries++){
    const a=Math.random()*6.283,r=rMin+Math.random()*(rMax-rMin);
    const list=tHash.get(Math.floor((S.x+Math.cos(a)*r)/TCELL)*8192+Math.floor((S.z+Math.sin(a)*r)/TCELL));if(!list)continue;
    const e=TE[list[Math.floor(Math.random()*list.length)]];
    if(Math.random()>(e.rank+1)/4)continue;                              // busier on the bigger roads
    c.e=e;c.s=Math.random()*e.len;c.lane=Math.random()<0.5?1:-1;c.dodge=c.jolt=0;tRail(c,_tp);
    if(Math.hypot(_tp.x-S.x,_tp.z-S.z)<rMin*0.8)continue;
    let clear=true;for(const o of tCars)if(o.on&&Math.hypot(o.x-_tp.x,o.z-_tp.z)<14){clear=false;break}
    if(!clear)continue;
    c.on=true;c.x=_tp.x;c.z=_tp.z;c.y=H(c.x,c.z);c.h=Math.atan2(e.dx,e.dz);c.stun=c.wait=c.ghost=0;c.pitch=0;c.roll=0;c.dodge=c.jolt=c.weaveT=c.smoke=c.gawkT=c.busT=c.blindT=0;
    c.nerve=Math.random();c.yieldT=0;c.hiT=0;c.tourist=c.type.def.kind==='tourist'||!c.type.def.kind&&Math.random()<0.12;c.gawkCd=8+Math.random()*30;c.busCd=6+Math.random()*16;
    c.spd=(0.8+Math.random()*0.35)*c.type.def.speed;c.v=TSPEED[e.rank]*c.spd*0.7;tPickNext(c);
    const paints=c.type.def.paints||PAINTS;_c.setHex(paints[Math.floor(Math.random()*paints.length)]);
    for(const m of c.type.meshes)if(m.userData.paint){m.setColorAt(c.slot,_c);m.instanceColor.needsUpdate=true}
    return;
  }
}
function resetTraffic(){for(const c of tCars)c.on=false;for(const c of tCars)tSpawn(c,70,430)}
function honk(d){
  if(!actx||d>90)return;const t=actx.currentTime,g=actx.createGain(),vol=0.09*(1-d/90);
  g.gain.setValueAtTime(vol,t);g.gain.setValueAtTime(vol,t+0.22);g.gain.linearRampToValueAtTime(0,t+0.28);g.connect(sfx);
  for(const f of[370,466]){const o=actx.createOscillator();o.type='square';o.frequency.value=f;o.connect(g);o.start(t);o.stop(t+0.3)}
}
let hornGain=null;
function novaHorn(on){                                   // the Nova's own horn: two flat notes for as long as the button is held
  if(!actx)return;
  if(!hornGain){if(!on)return;hornGain=actx.createGain();hornGain.gain.value=0;hornGain.connect(sfx);for(const f of[311,392]){const o=actx.createOscillator();o.type='sawtooth';o.frequency.value=f;o.connect(hornGain);o.start()}}
  hornGain.gain.setTargetAtTime(on?0.07:0,actx.currentTime,0.012);
}
const TSPEED=[0,9,11,13,15,22];              // cruising speed (m/s) by road class
const tSaid={};                             // when each traffic one-liner was last used
function stepTraffic(dt){
  S.tailNear=false;
  if(!trafficReady)return;
  let spawned=0;
  if(S.bang){                                                  // a backfire makes everyone nearby jump
    S.bang=false;let n=0;
    for(const c of tCars)if(c.on&&Math.hypot(c.x-S.x,c.z-S.z)<34){c.jolt=(Math.random()<0.5?-1:1)*(1.6+Math.random()*1.4);c.stun=Math.max(c.stun,0.25);if(n++<2)honk(Math.hypot(c.x-S.x,c.z-S.z))}
  }
  // the horn, or a flash of the high beams, at the cars ahead: some pull over to the kerb, some ignore it, some answer back
  if(S.hornEv||S.flashEv){
    const isHorn=S.hornEv, pfx=Math.sin(S.h), pfz=Math.cos(S.h), reach=isHorn?45:70, p=isHorn?0.55:0.3+0.35*S.tod;   // lights get noticed more after dark
    S.hornEv=S.flashEv=false;let moved=0,back=0;
    for(const c of tCars)if(c.on){
      const rx=c.x-S.x,rz=c.z-S.z,f=rx*pfx+rz*pfz,lat=Math.abs(rx*pfz-rz*pfx);
      if(f<2||f>reach||lat>6+f*0.15)continue;
      const same=Math.sin(c.h)*pfx+Math.cos(c.h)*pfz>0, kind=c.type.def.kind;
      if(!same&&!isHorn&&S.hiAge>0&&Math.random()<0.35&&back++<1)honk(f);                            // dazzled oncoming driver
      if(c.gawkT>0){if(isHorn&&Math.random()<0.7){c.gawkT=0;moved++}continue}                      // a honk gets a gawking tourist going again
      if(c.busT>0||kind==='bus'&&Math.random()<0.7)continue;                                       // buses do not care
      if(Math.random()<p*(same?1:0.6)){c.yieldT=2.5+Math.random()*2;moved++}
      else if(isHorn&&c.nerve<0.2){c.stun=Math.max(c.stun,0.35)}                                    // nervous ones brake in fright
      else if(c.nerve>0.75&&back++<1)honk(f);                                                      // and the bold ones honk back
    }
    if(S.mode==='play'&&!(S.time-tSaid.horn<25)){
      if(moved){tSaid.horn=S.time;toast(pick(isHorn?['Coming through.','They moved. For a Nova.','Aloha, and move.']:['Flash to pass.','They saw that.']),1.6)}
      else if(back){tSaid.horn=S.time;toast(pick(['Same to you.','Everyone\u2019s a critic.']),1.6)}
    }
  }
  for(const c of tCars){
    if(!c.on){if(spawned<2){tSpawn(c,240,440);spawned++}continue}
    const dP=Math.hypot(c.x-S.x,c.z-S.z);
    if(dP>520){c.on=false;continue}
    const e=c.e, fx=Math.sin(c.h), fz=Math.cos(c.h);
    const kind=c.type.def.kind;
    // how fast do we want to go? road class, slowing for a turn, and whatever is in the way
    let want=TSPEED[e.rank]*c.spd, dodgeT=0;
    if(c.turn<0.7&&e.len-c.s<14)want=Math.min(want,5.5);
    let blockedByPlayer=false;
    // bolder drivers leave their braking later; mopeds only care about what is dead ahead
    const look=7+c.v*(1.7-c.nerve*0.9), lane=kind==='moped'?1.0:2.3, see=(ox,oz,isPlayer)=>{
      const rx=ox-c.x,rz=oz-c.z,f=rx*fx+rz*fz;if(f<=0.5||f>look)return;
      if(Math.abs(rx*fz-rz*fx)>(isPlayer?2.3:lane))return;
      want=Math.min(want,Math.max(0,f-7.5)*0.9);if(isPlayer&&f<12)blockedByPlayer=true;
    };
    // something slow or stopped (or coming the wrong way) in our lane: swing round it, passing on its far side
    const swerve=(ox,oz,vAlong,brave)=>{
      const rx=ox-c.x,rz=oz-c.z,f=rx*fx+rz*fz,lat=-rx*fz+rz*fx,closing=c.v-vAlong;
      if(f<-6||f>12+closing*1.8||Math.abs(lat)>3.4||closing<1.5&&c.v>1||!brave)return false;
      const sd=lat>0.4?-1:lat<-0.4?1:-1;
      dodgeT=clamp(c.dodge+sd*(3.2-Math.abs(lat)),-4.4,4.4);
      return closing>c.v+3;                                                        // true = it was coming straight at us
    };
    const pAlong=S.vx*fx+S.vz*fz, parked=c.gawkT>0||c.busT>0;
    if(c.blindT>0)c.blindT-=dt;                                                    // a bus pulling out sees nothing
    else{
      if(c.ghost>0)c.ghost-=dt;
      else for(const o of tCars)if(o!==c&&o.on){
        if((o.gawkT>0||o.busT>0)&&!parked)swerve(o.x,o.z,0,c.nerve>0.35);          // go round stopped tourists and buses
        see(o.x,o.z,false);
      }
      if(!parked){
        const headOn=swerve(S.x,S.z,pAlong,c.nerve>0.3||c.v-pAlong>c.v+2);         // timid drivers just stop and honk; everyone dodges a head-on
        if(headOn&&c.honkT<=0){c.honkT=2;honk(dP)}
      }
      see(S.x,S.z,true);
    }
    // behind the Nova: its smoke makes following drivers weave, a forgotten blinker gets honked at
    const pfx=Math.sin(S.h),pfz=Math.cos(S.h),back=-((c.x-S.x)*pfx+(c.z-S.z)*pfz),behind=back>3&&back<24&&Math.abs((c.x-S.x)*pfz-(c.z-S.z)*pfx)<3.5&&fx*pfx+fz*pfz>0.5;
    if(behind&&back<18)S.tailNear=true;
    c.smoke=behind&&S.thr&&S.fuel>0?c.smoke+dt*(S.fuel<12?2:1):Math.max(0,c.smoke-dt);
    if(c.smoke>1.5){c.weaveT=1.5;if(S.mode==='play'&&!(S.time-tSaid.smoke<30)){tSaid.smoke=S.time;toast(pick(['Sorry about the smoke.','They can\u2019t see a thing back there.','Fogging the mosquitoes, officer.']),1.8)}}
    if(c.weaveT>0){c.weaveT-=dt;dodgeT+=Math.sin(S.time*4+c.slot)*1.7;want*=0.75}
    if(behind&&S.sigStuck>0&&S.sigAge>4){c.honkT-=dt;if(c.honkT<=0){c.honkT=2.5+Math.random()*3;honk(dP);mirror.react('tail',0.9);if(S.mode==='play'&&!(S.time-tSaid.blink<20)){tSaid.blink=S.time;toast(pick(['That honk was about your blinker.','Yes, yes, the blinker.']),1.8)}}}
    // tourists stop dead to look at something; buses stop at the kerb and then pull out blind
    if(c.tourist){
      if(c.gawkT>0){c.gawkT-=dt;want=0}
      else if(c.v>4&&e.rank>=2){c.gawkCd-=dt;if(c.gawkCd<=0){c.gawkT=2.5+Math.random()*3;c.gawkCd=20+Math.random()*35;
        if(S.mode==='play'&&dP<45&&!(S.time-tSaid.gawk<30)){tSaid.gawk=S.time;toast(pick(['Tourists. They saw a rainbow.','Stopped for a photo. In the road.','\u201cHoney, look, a palm tree!\u201d']),2)}}}
    }
    if(kind==='bus'){
      if(c.busT>0){c.busT-=dt;want=0;dodgeT=e.hw*0.45+0.8;if(c.busT<=0){c.blindT=2.5;c.busCd=14+Math.random()*18}}
      else if(c.v>3&&e.rank>=2){c.busCd-=dt;if(c.busCd<=0)c.busT=4+Math.random()*3}
    }
    if(c.yieldT>0){c.yieldT-=dt;if(!parked){dodgeT=e.hw*0.45+0.8;want=Math.min(want,TSPEED[e.rank]*0.55)}}      // pulled over to let the Nova by
    if(S.hi&&S.hiAge>6&&dP<55&&fx*Math.sin(S.h)+fz*Math.cos(S.h)<-0.5&&(c.x-S.x)*Math.sin(S.h)+(c.z-S.z)*Math.cos(S.h)>4){   // high beams left on: oncoming drivers complain
      c.hiT=(c.hiT||0)-dt;if(c.hiT<=0){c.hiT=4+Math.random()*4;honk(dP);if(S.mode==='play'&&!(S.time-tSaid.hi<30)){tSaid.hi=S.time;toast(pick(['Dip your lights, brah.','That honk was about the high beams.']),1.8)}}
    }
    if(kind==='moped')dodgeT+=Math.sin(S.time*2.3+c.slot*1.7)*0.5;
    c.dodge=lerp(c.dodge,dodgeT,1-Math.exp(-2.6*dt));c.jolt*=Math.exp(-2.5*dt);
    if(c.stun>0){c.stun-=dt;want=0}
    c.v+=clamp(want-c.v,-(8+c.nerve*7)*dt,(kind==='moped'?5:3.2)*dt);if(c.v<0)c.v=0;
    // stuck behind another car for a while (crude intersections do that): squeeze through. Stuck behind the Nova: lean on the horn.
    if(c.v<0.6&&c.stun<=0&&!parked){c.wait+=dt;if(!blockedByPlayer&&c.wait>3){c.ghost=1.6;c.wait=0}}else c.wait=0;
    if(blockedByPlayer&&c.v<2){c.honkT-=dt;if(c.honkT<=0){c.honkT=1.5+Math.random()*2.5;honk(dP);mirror.react('tail',0.9)}}
    // advance along the rail, hopping to the next edge at each node
    c.s+=c.v*dt;
    while(c.s>=c.e.len){
      if(c.next<0){if(dP>150){c.on=false;break}const back=TN[c.e.b].out.find(i=>TE[i].b===c.e.a);if(back===undefined){c.on=false;break}c.next=back}   // dead end: turn round, or just leave if nobody's looking
      c.s-=c.e.len;c.e=TE[c.next];tPickNext(c);
    }
    if(!c.on)continue;
    // the drawn car chases its rail position, which rounds off the corners
    tRail(c,_tp);
    const k=1-Math.exp(-5*dt), mx=(_tp.x-c.x)*k, mz=(_tp.z-c.z)*k;
    c.x+=mx;c.z+=mz;
    // steer towards a point a little way ahead on the rail, with a limit on how fast the car can turn.
    // (Facing "the way it last moved" made cars whip round at corners and turn sideways when sliding to the kerb.)
    const la=4+c.v*0.35;let dh=Math.atan2(_tp.x+c.e.dx*la-c.x,_tp.z+c.e.dz*la-c.z)-c.h;dh=Math.atan2(Math.sin(dh),Math.cos(dh));
    c.h+=clamp(dh*(1-Math.exp(-6*dt)),-2.6*dt,2.6*dt);
    // bump into the player
    if(c.hitT>0)c.hitT-=dt;
    const hl=c.type.hl-c.type.hw*0.6, t=clamp((S.x-c.x)*fx+(S.z-c.z)*fz,-hl,hl), qx=c.x+fx*t, qz=c.z+fz*t;
    let nx=S.x-qx,nz=S.z-qz;const d=Math.hypot(nx,nz), rad=c.type.hw*0.95+1.45;
    if(d<rad&&d>1e-3){
      nx/=d;nz/=d;const pen=rad-d;
      S.x+=nx*pen*0.65;S.z+=nz*pen*0.65;c.x-=nx*pen*0.35;c.z-=nz*pen*0.35;
      const pSp=Math.hypot(S.vx,S.vz), closing=-((S.vx-fx*c.v)*nx+(S.vz-fz*c.v)*nz);
      if(closing>0){
        S.vx+=nx*closing*0.6;S.vz+=nz*closing*0.6;                  // lose most of the closing speed, with only a slight bounce
        S.v=S.vx*Math.sin(S.h)+S.vz*Math.cos(S.h);
        c.v*=0.3;
        if(closing>2.5&&c.hitT<=0){
          c.hitT=0.7;c.stun=0.6+Math.random()*0.9;S.shake=Math.min(0.7,closing*0.05);bang(Math.min(0.5,0.15+closing*0.02),0.2);honk(0);
          mirror.react('crash',1.1);
          const lost=spillBottles(closing,pSp);
          if(S.mode==='play'){
            if(closing>6)S.fuel=Math.max(0,S.fuel-1.5);
            if(lost)toast('-'+lost+(lost===1?' bottle':' bottles')+' (-'+money(lost*0.05)+')  '+pick(['Empties everywhere.','There goes the deposit.','Back seat yard sale.','Trading glass.']),2.0);
            else if(closing>6)toast(pick(['Aloha means sorry, too.','Trading paint.','No insurance. No problem.','They started it.','That one was the blinker\u2019s fault.']),1.6);
          }
        }
      }
    }
    // draw: match both pitch (up/down) and roll (side-to-side bank) to the terrain surface
    c.y=H(c.x,c.z)+0.13;
    const dfx=Math.sin(c.h), dfz=Math.cos(c.h), dL=Math.max(1.0,c.type.hl*0.7), dW=Math.max(0.6,c.type.hw*0.85), tk=1-Math.exp(-10*dt);
    const pitch=-Math.atan((H(c.x+dfx*dL,c.z+dfz*dL)-H(c.x-dfx*dL,c.z-dfz*dL))/(2*dL));
    const roll=Math.atan((H(c.x+dfz*dW,c.z-dfx*dW)-H(c.x-dfz*dW,c.z+dfx*dW))/(2*dW));
    c.pitch=lerp(c.pitch,pitch,tk);c.roll=lerp(c.roll,roll,tk);
    _e.set(c.pitch,c.h,c.roll,'YXZ');_q.setFromEuler(_e);_s.set(1,1,1);_m.compose(_v.set(c.x,c.y,c.z),_q,_s);
    for(const m of c.type.meshes)m.setMatrixAt(c.slot,_m);
  }
  for(const c of tCars)if(!c.on&&!c.hidden){_m.makeScale(0,0,0);for(const m of c.type.meshes)m.setMatrixAt(c.slot,_m);c.hidden=true}else if(c.on)c.hidden=false;
  for(const t of tTypes)for(const m of t.meshes)m.instanceMatrix.needsUpdate=true;
}

// ───────────────────────── game state
const S={mode:'load',x:0,y:0,z:0,h:0,v:0,vx:0,vz:0,steer:0,fuel:0,dist:0,tod:0,time:0,backfire:5,shake:0,spin:0,overT:0,skid:0,yawV:0,sig:0,sigDir:0,sigHold:0,sigStuck:0,sigT:0,sigOn:false,heat:0.35,bulb:0,genT:0,brakeT:0,oilT:0,warn:{GEN:false,TEMP:false,BRAKE:false,OIL:false},cash:0,cansFound:0,spillCd:0,pump:null,roll:0,pitch:0,tiltX:0,tiltZ:0,sp:0,thr:0,offroad:false,said:{}};
const camPos=new THREE.Vector3(), camLook=new THREE.Vector3();
const start0={x:0,z:0,h:0}, _ro={};
function findStart(){
  // nearest bit of Kalakaua Ave to the middle of Waikiki, pointed Ewa towards the sunset
  let best=1e9;const want=roadNames.findIndex(n=>plain(n)==='Kalakaua Ave'), [hx,hz]=startHint;
  for(let s=0;s<SEGN.length;s++){
    if(want>=0&&SEGN[s]!==want)continue;
    const d=Math.hypot(SEG[s*5]-hx,SEG[s*5+1]-hz);
    if(d<best){best=d;let ex=SEG[s*5+2]-SEG[s*5],ez=SEG[s*5+3]-SEG[s*5+1];if(ex>0){ex=-ex;ez=-ez}start0.x=SEG[s*5];start0.z=SEG[s*5+1];start0.h=Math.atan2(ex,ez)}
  }
}
function reset(){
  Object.assign(S,{x:start0.x,z:start0.z,h:start0.h,v:0,vx:0,vz:0,steer:0,fuel:50,dist:0,tod:0,time:0,backfire:4,shake:0,overT:0,tiltX:0,tiltZ:0,skid:0,yawV:0,hi:false,horn:false,hornT:0,hiAge:0,heat:0.35,bulb:0,genT:0,brakeT:0,oilT:0,sig:0,sigDir:0,sigHold:0,sigStuck:0,sigT:0,sigOn:false,cash:0.35,cansFound:0,spillCd:0,pump:null,said:{}});
  $('tBeams').classList.remove('lit');
  S.y=H(S.x,S.z);
  camPos.set(S.x-Math.sin(S.h)*10+4,S.y+5,S.z-Math.cos(S.h)*10);camLook.set(S.x,S.y+1.6,S.z);
  for(const c of cans)placeCan(c,60);
  for(const c of gasCans)placeGas(c,60);
  resetTraffic();clearSkids();clearSpill();
}
const keys={};
let restartArmUntil=0;
function requestRestart(){
  if(S.mode==='pause'){restartArmUntil=0;togglePause();reset();toast('Fresh start. Same leak.');return}
  if(S.mode!=='play')return;
  const now=performance.now();
  if(now<restartArmUntil){restartArmUntil=0;reset();toast('Fresh start. Same leak.')}
  else{restartArmUntil=now+2200;toast('Press R / SELECT again to restart',2.0)}
}
function toggleMute(){
  muted=!muted;music.muted=muted;if(sfx)sfx.gain.value=muted?0:1;
  pauseDirty=true;$('pMute').textContent=muted?'MUTED':'SOUND: ON';
  if(S.mode==='play')toast(muted?'Muted':'Sound on',1.2);
}
addEventListener('keydown',e=>{
  keys[e.code]=true;
  if(S.mode==='play'&&typeof actx!=='undefined'&&actx&&actx.state==='suspended'){actx.resume();music.play().catch(()=>{})}   // sound may be blocked if the game was started from a gamepad; any key wakes it
  if(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Space'].includes(e.code))e.preventDefault();
  if((e.code==='Enter'||e.code==='Space')&&!e.repeat&&(S.mode==='title'||S.mode==='over'))start();
  else if((e.code==='Escape'||e.code==='KeyP'||(e.code==='Enter'&&S.mode==='pause'))&&!e.repeat)togglePause();
  if(e.code==='KeyR'&&!e.repeat)requestRestart();
  if(e.code==='KeyL'&&!e.repeat){LINES=LINES===300?450:LINES===450?600:300;resize();toast(LINES+' lines',1.2)}
  if(e.code==='KeyF'&&!e.repeat)toggleHi();
  if(e.code==='KeyM'&&!e.repeat)toggleMute();
});
addEventListener('keyup',e=>keys[e.code]=false);
function clearInput(){
  for(const k in keys)keys[k]=false;
  touch.thr=touch.brk=touch.st=0;touch.hb=touch.horn=false;
  tSteerPtr=null;tDown.clear();
  $('tSteer').classList.remove('on');$('tSteer').style.transform='';$('tKnob').style.transform='';
  for(const id of['tLeft','tRight','tGas','tBrk','tDrift','tHorn'])$(id).classList.remove('on');
}
addEventListener('blur',()=>{clearInput();if(S.mode==='play')togglePause()});
document.addEventListener('visibilitychange',()=>{if(document.hidden){clearInput();if(S.mode==='play')togglePause()}});
// ───────────────────────── unified input (keyboard + gamepad + touch)
// Gamepad: RT or A = gas, LT or B = brake/rev, Stick or D-Pad = steer, X = handbrake (Mute when paused),
//          LB / RB / L3 = horn, Y = high beams, Start = drive / pause, Back/Select = restart (double-tap or while paused), R3 = secret rocket
const pad={thr:0,brk:0,st:0,hb:false,horn:false,boost:false,prev:[],rT:0};
const touch={thr:0,brk:0,st:0,hb:false,horn:false};
const inp={thr:0,brk:0,st:0,hb:false,horn:false,boost:false};
function toggleHi(){if(S.mode!=='play')return;S.hi=!S.hi;S.hiAge=0;tick(S.hi?900:600);if(S.hi)S.flashEv=true;$('tBeams').classList.toggle('lit',S.hi)}      // every switch to high beam is a flash at whoever is ahead
function togglePause(){
  if(S.mode==='play'){
    S.mode='pause';clearInput();
    document.body.classList.remove('playing');
    pauseDirty=true;drawPause();
    $('pause').classList.add('show');
    if(actx){engGain.gain.value=0;squealGain.gain.value=0;novaHorn(false)}
    music.pause();
  }else if(S.mode==='pause'){
    S.mode='play';
    document.body.classList.add('playing');
    $('pause').classList.remove('show');
    if(actx&&actx.state==='suspended')actx.resume();
    music.play().catch(()=>{});
  }
}
function pollPad(now){
  pad.thr=pad.brk=pad.st=0;pad.hb=pad.horn=pad.boost=false;
  const g=navigator.getGamepads?[...navigator.getGamepads()].find(p=>p&&p.connected):null;
  if(!g){pad.prev=[];return}
  const b=i=>{const x=g.buttons[i];return x?Math.max(x.value||0,x.pressed?1:0):0}, hit=i=>b(i)>0.5&&!pad.prev[i];
  const std=g.mapping==='standard', ax=g.axes[0]||0, dz=Math.abs(ax)<0.15?0:Math.sign(ax)*Math.pow((Math.abs(ax)-0.15)/0.85,1.5);   // dead zone, then a soft curve so small stick movements are small corrections
  pad.st=clamp(-dz+(std?b(14)-b(15):0),-1,1);
  pad.thr=Math.max(b(0),std?b(7):0);pad.brk=Math.max(b(1),std?b(6):0);pad.hb=b(2)>0.5;
  pad.horn=b(4)>0.5||b(5)>0.5||(std&&b(10)>0.5);                                          // LB, RB, or L3 click
  pad.boost=std&&b(11)>0.5;                                                                // secret R3 rocket boost
  if(hit(3))toggleHi();
  if((hit(9)||hit(0))&&(S.mode==='title'||S.mode==='over'))start();
  else if(hit(9)&&(S.mode==='play'||S.mode==='pause'))togglePause();
  else if(hit(0)&&S.mode==='pause')togglePause();
  else if(hit(2)&&S.mode==='pause')toggleMute();
  else if(hit(8)&&(S.mode==='play'||S.mode==='pause'))requestRestart();
  pad.prev=g.buttons.map((x,i)=>b(i)>0.5);
  const a=g.vibrationActuator, buzz=S.mode==='play'?Math.max(S.skid*0.5,S.shake||0):0;                                         // rumble in a skid or a crash, where the pad has motors
  if(a&&a.playEffect&&buzz>0.15&&now-pad.rT>90){pad.rT=now;try{const q=a.playEffect('dual-rumble',{duration:120,strongMagnitude:Math.min(1,(S.shake||0)*1.4),weakMagnitude:Math.min(1,buzz)});if(q&&q.catch)q.catch(()=>{})}catch(e){}}
}
function readInput(now){
  pollPad(now);
  const kThr=(keys.ArrowUp||keys.KeyW)?1:0, kBrk=(keys.ArrowDown||keys.KeyS)?1:0;
  const kSt=((keys.ArrowLeft||keys.KeyA)?1:0)-((keys.ArrowRight||keys.KeyD)?1:0);
  inp.thr=Math.max(kThr,pad.thr,touch.thr);
  inp.brk=Math.max(kBrk,pad.brk,touch.brk);
  inp.st=clamp(kSt+pad.st+touch.st,-1,1);
  inp.hb=!!(keys.Space||pad.hb||touch.hb);
  inp.horn=!!(keys.KeyH||pad.horn||touch.horn);
  inp.boost=!!(keys.KeyZ||pad.boost);
}
addEventListener('gamepadconnected',()=>toast('Gamepad connected',1.5));
// ───────────────────────── mobile / touch controls (auto-enabled on coarse pointers or first touch)
const tDown=new Map();                                                                     // active pointerId -> control key
let tSteerPtr=null;
function enableTouchUI(){
  if(document.body.classList.contains('touch-on'))return;
  document.body.classList.add('touch-on');
  setTimeout(resize,0);
}
if((matchMedia&&matchMedia('(pointer: coarse)').matches)||('ontouchstart' in window&&navigator.maxTouchPoints>0))enableTouchUI();
// disable iOS Safari double-tap & pinch zoom across the game canvas and touch controls (keep #credit links clickable)
{
  let lastTapEnd=0;
  addEventListener('gesturestart',e=>e.preventDefault(),{passive:false});
  addEventListener('gesturechange',e=>e.preventDefault(),{passive:false});
  addEventListener('touchstart',e=>{
    if(e.target.closest&&e.target.closest('#credit a'))return;
    if(e.touches.length>1||(S.mode==='play'&&e.target.closest&&(e.target.closest('#touchUI')||e.target===canvas)))e.preventDefault();
  },{passive:false});
  addEventListener('touchend',e=>{
    if(e.target.closest&&e.target.closest('#credit a'))return;
    const now=performance.now();
    if(now-lastTapEnd<380)e.preventDefault();
    lastTapEnd=now;
  },{passive:false});
  addEventListener('dblclick',e=>e.preventDefault(),{passive:false});
}
addEventListener('pointerdown',e=>{
  if(e.pointerType==='touch')enableTouchUI();
  if(S.mode==='play'&&typeof actx!=='undefined'&&actx&&actx.state==='suspended'){actx.resume();music.play().catch(()=>{})}
},{passive:true});

// floating analog steering thumbstick: touch anywhere in lower-left and rock/slide thumb left or right
{
  const zoneEl=$('tStickZone'), ringEl=$('tSteer'), knobEl=$('tKnob'), lEl=$('tLeft'), rEl=$('tRight');
  let originX=0, originY=0, baseX=0, baseY=0;
  const MAX_R=44, DEAD=5, DRAG=54;
  const updateStick=(cx,cy)=>{
    let dx=cx-originX, dy=cy-originY;
    // drag-following origin: sliding far past full lock drags center along so reversing direction is instant
    if(Math.abs(dx)>DRAG){
      originX=cx-Math.sign(dx)*DRAG;dx=cx-originX;
      const ox=clamp(originX-baseX,-24,52), oy=clamp(originY-baseY,-64,20);
      ringEl.style.transform='translate('+ox.toFixed(1)+'px,'+oy.toFixed(1)+'px)';
    }
    const ax=Math.abs(dx), mag=ax<=DEAD?0:clamp((ax-DEAD)/(MAX_R-DEAD),0,1);
    const st=-Math.sign(dx)*Math.pow(mag,1.15);                                            // left (dx<0) => +steer, right (dx>0) => -steer
    touch.st=st;
    const kx=clamp(dx,-MAX_R,MAX_R), ky=clamp(dy,-MAX_R*0.35,MAX_R*0.35);
    knobEl.style.transform='translate('+kx.toFixed(1)+'px,'+ky.toFixed(1)+'px)';
    lEl.classList.toggle('on',st>0.12);rEl.classList.toggle('on',st<-0.12);
  };
  zoneEl.addEventListener('pointerdown',e=>{
    e.preventDefault();tSteerPtr=e.pointerId;
    if(zoneEl.setPointerCapture)try{zoneEl.setPointerCapture(e.pointerId)}catch(_){}
    const rc=ringEl.getBoundingClientRect();
    baseX=rc.left+rc.width/2;baseY=rc.top+rc.height/2;
    originX=e.clientX;originY=e.clientY;
    // gently float the visible ring toward where the thumb landed (clamped near lower-left)
    const ox=clamp(originX-baseX,-24,52), oy=clamp(originY-baseY,-64,20);
    ringEl.style.transform='translate('+ox.toFixed(1)+'px,'+oy.toFixed(1)+'px)';
    ringEl.classList.add('on');
    updateStick(e.clientX,e.clientY);
  });
  zoneEl.addEventListener('pointermove',e=>{if(e.pointerId===tSteerPtr){e.preventDefault();updateStick(e.clientX,e.clientY)}});
  const endSteer=e=>{
    if(e.pointerId!==tSteerPtr)return;
    tSteerPtr=null;touch.st=0;
    ringEl.classList.remove('on');ringEl.style.transform='';knobEl.style.transform='';
    lEl.classList.remove('on');rEl.classList.remove('on');
  };
  zoneEl.addEventListener('pointerup',endSteer);zoneEl.addEventListener('pointercancel',endSteer);
}
// hold buttons (gas, brake, drift handbrake, horn) with multi-touch pointer tracking
{
  const syncHold=()=>{
    let thr=0,brk=0,hb=false,horn=false;
    for(const k of tDown.values()){if(k==='thr')thr=1;else if(k==='brk')brk=1;else if(k==='hb')hb=true;else if(k==='horn')horn=true}
    touch.thr=thr;touch.brk=brk;touch.hb=hb;touch.horn=horn;
    $('tGas').classList.toggle('on',!!thr);$('tBrk').classList.toggle('on',!!brk);
    $('tDrift').classList.toggle('on',hb);$('tHorn').classList.toggle('on',horn);
  };
  const bindHold=(id,key)=>{
    const el=$(id);
    el.addEventListener('pointerdown',e=>{e.preventDefault();tDown.set(e.pointerId,key);if(el.setPointerCapture)try{el.setPointerCapture(e.pointerId)}catch(_){}syncHold()});
    const up=e=>{if(tDown.delete(e.pointerId))syncHold()};
    el.addEventListener('pointerup',up);el.addEventListener('pointercancel',up);
  };
  bindHold('tGas','thr');bindHold('tBrk','brk');bindHold('tDrift','hb');bindHold('tHorn','horn');
  $('tBeams').addEventListener('pointerdown',e=>{e.preventDefault();toggleHi()});
  $('tPause').addEventListener('pointerdown',e=>{e.preventDefault();togglePause()});
}

$('overlay').addEventListener('click',()=>{if(S.mode==='title'||S.mode==='over')start()});
$('pause').addEventListener('click',()=>{if(S.mode==='pause')togglePause()});
$('pResume').addEventListener('click',e=>{e.stopPropagation();if(S.mode==='pause')togglePause()});
$('pMute').addEventListener('click',e=>{e.stopPropagation();toggleMute()});
$('pRestart').addEventListener('click',e=>{e.stopPropagation();requestRestart()});
function start(){
  initAudio();if(actx.state==='suspended')actx.resume();
  music.play().catch(()=>{});
  reset();S.mode='play';S.bulb=1.6;clearInput();
  document.body.classList.add('playing');$('tBeams').classList.remove('lit');
  $('overlay').classList.add('hidden');$('pause').classList.remove('show');         // all four warning lamps light briefly at the turn of the key
  toast('Half a tank and 35\u00A2. Find some empties.');
}
// shared pixel-canvas text helpers (soft anti-aliasing ramp + word-wrap + outlined Luckiest Guy styling)
const LUCK_FONT='"Luckiest Guy","Arial Black",Impact,sans-serif';
function stampPix(dstCtx,tmp,tmpCtx,w,h,sx,sy,draw,alpha=1){
  tmpCtx.clearRect(0,0,w,h);
  tmpCtx.save();tmpCtx.scale(sx,sy);draw(tmpCtx);tmpCtx.restore();
  const img=tmpCtx.getImageData(0,0,w,h), d=img.data;
  for(let i=3;i<d.length;i+=4){const a=d[i];d[i]=a<=64?0:a>=192?255:(a-64)<<1}
  tmpCtx.putImageData(img,0,0);
  dstCtx.save();dstCtx.globalAlpha=alpha;dstCtx.imageSmoothingEnabled=false;dstCtx.drawImage(tmp,0,0);dstCtx.restore();
}
function wrapPix(ctx,text,maxW){
  const words=text.split(' '), lines=[];let cur='';
  for(const wd of words){
    const next=cur?cur+' '+wd:wd;
    if(cur&&ctx.measureText(next).width>maxW){lines.push(cur);cur=wd}
    else cur=next;
  }
  if(cur)lines.push(cur);
  return lines;
}
function drawPixRows(dstCtx,tmp,tmpCtx,W,H,rows,alpha=1){
  const w=dstCtx.canvas.width, h=dstCtx.canvas.height;
  if(!w||!h||!rows.length)return;
  const sx=w/W, sy=h/H;
  stampPix(dstCtx,tmp,tmpCtx,w,h,sx,sy,c=>{
    c.textAlign='center';c.textBaseline='middle';c.lineJoin='round';
    if('letterSpacing' in c)c.letterSpacing='1.5px';
    for(const r of rows){
      c.font='400 '+r.sz+'px '+LUCK_FONT;c.lineWidth=r.outW||7;
      c.fillStyle=r.shCol||'#0b0316';c.strokeStyle=r.shCol||'#0b0316';
      c.strokeText(r.ln,W/2+(r.shX||3.5),r.y+(r.shY||4),r.maxW);
      c.fillText(r.ln,W/2+(r.shX||3.5),r.y+(r.shY||4),r.maxW);
      c.fillStyle='#0b0316';c.strokeStyle='#0b0316';
      c.strokeText(r.ln,W/2,r.y,r.maxW);c.fillText(r.ln,W/2,r.y,r.maxW);
    }
    if('letterSpacing' in c)c.letterSpacing='0px';
  },alpha);
  stampPix(dstCtx,tmp,tmpCtx,w,h,sx,sy,c=>{
    c.textAlign='center';c.textBaseline='middle';
    if('letterSpacing' in c)c.letterSpacing='1.5px';
    for(const r of rows){
      c.font='400 '+r.sz+'px '+LUCK_FONT;
      const gr=c.createLinearGradient(0,r.y-r.sz*0.45,0,r.y+r.sz*0.45);
      gr.addColorStop(0,r.cTop);gr.addColorStop(1,r.cBot);
      c.fillStyle=gr;c.fillText(r.ln,W/2,r.y,r.maxW);
    }
    if('letterSpacing' in c)c.letterSpacing='0px';
  },alpha);
}

let toastT=0;
function drawToast(){
  toastDirty=false;
  const w=toastEl.width, h=toastEl.height;
  if(!w||!h)return;
  toastCtx.clearRect(0,0,w,h);
  if(!toastStr)return;
  toastTmpCtx.font='400 34px '+LUCK_FONT;
  if('letterSpacing' in toastTmpCtx)toastTmpCtx.letterSpacing='1.5px';
  const lines=wrapPix(toastTmpCtx,toastStr,TOAST_W-40).slice(0,2);
  if('letterSpacing' in toastTmpCtx)toastTmpCtx.letterSpacing='0px';
  const isGain=toastStr[0]==='+', isLoss=toastStr[0]==='-';
  const cTop=isLoss?'#ffb266':isGain?'#dcff78':'#fff082';
  const cBot=isLoss?'#ff2626':isGain?'#3fe054':'#ffa824';
  const sz=lines.length>1?30:35;
  const rows=lines.map((ln,i)=>({ln,y:lines.length>1?(i?67:27):48,sz,cTop,cBot,outW:6.5,maxW:TOAST_W-36}));
  drawPixRows(toastCtx,toastTmp,toastTmpCtx,TOAST_W,TOAST_H,rows,1);
}
function toast(t,d=2.6){toastStr=t;toastDirty=true;drawToast();toastEl.classList.add('show');toastT=d}
const best=()=>+(localStorage.getItem('novaBest')||0);

function drawPause(){
  pauseDirty=false;
  const w=pauseEl.width, h=pauseEl.height;
  if(!w||!h)return;
  pauseCtx.clearRect(0,0,w,h);
  const muteLabel=muted?'MUTE: M / X  (MUTED)':'MUTE: M / X';
  drawPixRows(pauseCtx,pauseTmp,pauseTmpCtx,PAUSE_W,PAUSE_H,[
    {ln:'PAUSED',y:52,sz:84,cTop:'#fff082',cBot:'#ff9224',outW:10,shX:5,shY:6,shCol:'#5a1040'},
    {ln:'START / ESC / CLICK to resume',y:118,sz:30,cTop:'#d4ffff',cBot:'#48ccf8',outW:6.5,maxW:PAUSE_W-32},
    {ln:'DRIVE: WASD / ARROWS  \u00B7  RT / LT / STICK',y:176,sz:24,cTop:'#dcff78',cBot:'#3fe054',outW:5.5,maxW:PAUSE_W-36},
    {ln:'HANDBRAKE: SPACE / X  \u00B7  HORN: H / LB / RB / L3',y:212,sz:24,cTop:'#dcff78',cBot:'#3fe054',outW:5.5,maxW:PAUSE_W-36},
    {ln:'HIGH BEAMS: F / Y  \u00B7  '+muteLabel,y:248,sz:24,cTop:'#dcff78',cBot:'#3fe054',outW:5.5,maxW:PAUSE_W-36},
    {ln:'RESTART: R / SELECT',y:284,sz:24,cTop:'#ffe882',cBot:'#ff9a38',outW:5.5,maxW:PAUSE_W-36},
  ],1);
}

function setOverlay(msg,sub,go){
  if(msg!==undefined)ovText.msg=msg;
  if(sub!==undefined)ovText.sub=sub;
  if(go!==undefined)ovText.go=go;
  ovDirty=true;
}
function drawOverlayText(now){
  const blink=Math.floor(now/500)%2===0;
  if(!ovDirty&&blink===ovBlink)return;
  ovDirty=false;ovBlink=blink;
  const w=ovEl.width, h=ovEl.height;
  if(!w||!h)return;
  const isOver=S.mode==='over', msgSz=isOver?40:35;
  ovTmpCtx.font='400 '+msgSz+'px '+LUCK_FONT;
  if('letterSpacing' in ovTmpCtx)ovTmpCtx.letterSpacing='1.5px';
  const msgLines=wrapPix(ovTmpCtx,ovText.msg,OV_W-40);
  ovTmpCtx.font='400 35px '+LUCK_FONT;
  const subLines=wrapPix(ovTmpCtx,ovText.sub,OV_W-40);
  ovTmpCtx.font='400 43px '+LUCK_FONT;
  const goLines=wrapPix(ovTmpCtx,ovText.go,OV_W-40);
  if('letterSpacing' in ovTmpCtx)ovTmpCtx.letterSpacing='0px';

  const bodyRows=[], goRows=[];
  let y=34;
  for(const ln of msgLines){
    bodyRows.push({ln,y,sz:msgSz,cTop:isOver?'#ffe866':'#dcff78',cBot:isOver?'#ff5228':'#3fe054',outW:isOver?7.5:6.5});
    y+=msgSz+7;
  }
  y+=10;
  for(const ln of subLines){
    bodyRows.push({ln,y,sz:35,cTop:'#dcff78',cBot:'#3fe054',outW:6.5});
    y+=42;
  }
  y+=20;
  for(const ln of goLines){
    goRows.push({ln,y,sz:43,cTop:'#d4ffff',cBot:'#48ccf8',outW:7.5});
    y+=48;
  }

  ovCtx.clearRect(0,0,w,h);
  drawPixRows(ovCtx,ovTmp,ovTmpCtx,OV_W,OV_H,bodyRows,1);
  drawPixRows(ovCtx,ovTmp,ovTmpCtx,OV_W,OV_H,goRows,blink?1:0.25);
}

function gameOver(){
  S.mode='over';clearInput();document.body.classList.remove('playing');
  const mi=S.dist/1609.34, b=Math.max(best(),mi);localStorage.setItem('novaBest',b.toFixed(2));
  setOverlay(
    'OUT OF GAS on '+streetName().replace(' & ',' at ')+'.',
    'You made it '+mi.toFixed(2)+' miles on '+Math.round(S.cansFound)+' empties'+(S.cash>=0.05?', with '+money(S.cash)+' rattling in the back seat':'')+'.  Best: '+b.toFixed(2)+' mi.',
    'TAP, ENTER or START to try again'
  );
  $('overlay').classList.remove('hidden');
}

function streetName(){
  roadAt(S.x,S.z,_ro);
  if(_ro.a)return _ro.b?_ro.a+' & '+_ro.b:_ro.a;
  if(_ro.m<1)return 'Some Back Alley';
  const z=zoneAt(S.x,S.z);
  if(z)return z.n;
  const c=cls(S.x,S.z);
  return c===2?'The Beach':c===3?'Ala Wai Golf Course':c===4?'The Courts':c===1?'Somebody\u2019s Lawn':(S.y-1.2)/1.4>40?(S.x<-2000?'Punchbowl':S.z<0&&S.x<1200?'Round Top':'Diamond Head'):'Off Road';
}

// Honolulu-style street blades: one blade for the street you're on, a second (smaller, crossed) one popping up from behind at intersections.
// Block numbers are invented but plausible: they climb heading Diamond Head-wards on cross-town streets and
// mauka (inland) on the others, and the arrow points the way they increase, relative to the car.
const SFX={Ave:'AV',St:'ST',Blvd:'BL',Rd:'RD',Dr:'DR',Hwy:'HWY',Pl:'PL',Ln:'LN',Way:'WAY',Freeway:'FWY',Loop:'LP',Circle:'CIR',Court:'CT',Terrace:'TER'};
const SIGN_FONT='"Arial Narrow","Helvetica Neue",Helvetica,Arial,sans-serif';
function blade(name,d){
  const w=name.split(' '), sfx=w.length>1&&SFX[w[w.length-1]]?SFX[w.pop()]:'';
  let tab='';
  if(d){
    let ex=d.ex,ez=d.ez,num;const l=Math.hypot(ex,ez)||1;ex/=l;ez/=l;
    const b=nameBox[d.n], crossTown=b?b[1]-b[0]>=b[3]-b[2]:Math.abs(ex)>Math.abs(ez);          // decided once per street, so numbers never jump on a bend
    if(crossTown){if(ex<0){ex=-ex;ez=-ez}num=1400+(S.x-B.x0)/(B.x1-B.x0)*2600}
    else{if(ez>0){ex=-ex;ez=-ez}num=100+(B.z1-S.z)/8}
    const fx=Math.sin(S.h),fz=Math.cos(S.h),f=ex*fx+ez*fz,lf=ex*fz-ez*fx;
    const arrow=Math.abs(f)>Math.abs(lf)?(f>0?'\u2191':'\u2193'):(lf>0?'\u2190':'\u2192');
    tab=arrow+' '+Math.floor(num/10)*10;
  }
  const text=w.join(' ').toUpperCase();
  return {tab,text,sfx,key:tab+'|'+text+'|'+sfx};
}
function cbez(t,x1,y1,x2,y2){
  let u=t;
  for(let i=0;i<5;i++){
    const m=1-u, x=3*m*m*u*x1+3*m*u*u*x2+u*u*u-t, dx=3*m*m*x1+6*m*u*(x2-x1)+3*u*u*(1-x2);
    if(Math.abs(x)<1e-4||dx<1e-5)break;
    u=clamp(u-x/dx,0,1);
  }
  const m=1-u;return 3*m*m*u*y1+3*m*u*u*y2+u*u*u;
}
function drawBlade(g,b,isCross){
  const fs=isCross?21:32, ls=isCross?2.2:3, padX=isCross?13:18, padT=isCross?4:5, padB=isCross?3:4, bh=fs+padT+padB, r=isCross?6:8;
  const sfxFs=fs*0.42, sfxGap=isCross?5:8;
  const tabFs=isCross?12:17, tabLs=isCross?1.5:2, tabPadX=isCross?9:12, tabH=isCross?14:20;
  const setLs=v=>{if('letterSpacing' in g)g.letterSpacing=v+'px'};

  g.font='700 '+fs+'px '+SIGN_FONT;setLs(ls);const mainW=g.measureText(b.text).width;
  let sfxW=0;if(b.sfx){g.font='700 '+sfxFs+'px '+SIGN_FONT;setLs(1);sfxW=g.measureText(b.sfx).width}
  let tabW=0;if(b.tab){g.font='700 '+tabFs+'px '+SIGN_FONT;setLs(tabLs);tabW=g.measureText(b.tab).width+tabPadX*2}
  const cw=mainW+(b.sfx?sfxGap+sfxW:0), bw=Math.max(cw+padX*2,tabW+r*2);
  const fit=Math.min(1,(SIGN_W-36)/bw);

  g.save();
  if(fit<1)g.scale(fit,fit);
  const bg=isCross?'#1b7855':'#1f8b63', fg=isCross?'#dcdcdc':'#ffffff', rim=isCross?'rgba(255,255,255,0.10)':'rgba(255,255,255,0.14)';

  // drop shadow + rounded body + inner rim
  g.fillStyle='rgba(0,0,0,0.45)';rrect(g,-bw/2,3,bw,bh,r);g.fill();
  g.fillStyle=bg;rrect(g,-bw/2,0,bw,bh,r);g.fill();
  g.strokeStyle=rim;g.lineWidth=1;rrect(g,-bw/2+0.5,0.5,bw-1,bh-1,r-0.5);g.stroke();

  // raised block-number tab (overlaps 2 px into body to erase the top rim seamlessly)
  if(b.tab){
    const tr=r, tx=-tabW/2, ty=-tabH;
    g.beginPath();g.moveTo(tx,2);g.lineTo(tx,ty+tr);g.arcTo(tx,ty,tx+tr,ty,tr);g.lineTo(tx+tabW-tr,ty);g.arcTo(tx+tabW,ty,tx+tabW,ty+tr,tr);g.lineTo(tx+tabW,2);g.closePath();
    g.fillStyle=bg;g.fill();
    g.beginPath();g.moveTo(tx+0.5,0.5);g.lineTo(tx+0.5,ty+tr);g.arcTo(tx+0.5,ty+0.5,tx+tr,ty+0.5,tr-0.5);g.lineTo(tx+tabW-tr,ty+0.5);g.arcTo(tx+tabW-0.5,ty+0.5,tx+tabW-0.5,ty+tr,tr-0.5);g.lineTo(tx+tabW-0.5,0.5);
    g.strokeStyle=rim;g.lineWidth=1;g.stroke();
    g.font='700 '+tabFs+'px '+SIGN_FONT;setLs(tabLs);g.fillStyle=fg;g.textAlign='center';g.textBaseline='middle';
    g.fillText(b.tab,0,ty+tabH*0.56);
  }

  // street name + raised suffix
  const x0=-cw/2;
  g.font='700 '+fs+'px '+SIGN_FONT;setLs(ls);g.fillStyle=fg;g.textAlign='left';g.textBaseline='alphabetic';
  g.fillText(b.text,x0,padT+fs*0.82);
  if(b.sfx){g.font='700 '+sfxFs+'px '+SIGN_FONT;setLs(1);g.fillText(b.sfx,x0+mainW+sfxGap,padT+sfxFs*0.95)}
  setLs(0);
  g.restore();
}
let signM=null,signX=null,signPlain=false,signShow=false,signDropT=0,signPopT=0;
function drawSign(){
  const w=signEl.width, h=signEl.height, g=signCtx;
  g.clearRect(0,0,w,h);
  if(!signM)return;
  g.save();
  g.scale(w/SIGN_W,h/SIGN_H);
  const cx=SIGN_W/2;
  const dropK=signShow?cbez(signDropT,0,0,0.58,1):1-cbez(1-signDropT,0,0,0.58,1);
  const topY=lerp(8,44,dropK), mainY=topY+(signPlain?6:22);

  // cross street behind the main blade: bounces up and tilts -4 deg at an intersection, then tucks back behind it
  if(signX&&signPopT>0){
    const u=1-signPopT;
    const k=signShow?cbez(signPopT,0.3,1.6,0.5,1):1-cbez(u,0.42,0,1,1);
    const alpha=signShow?clamp(signPopT/(0.08/0.42),0,1):clamp(1-(u-0.18/0.28)/(0.10/0.28),0,1);
    if(alpha>0.01){
      const crossH=28, showBottom=topY+9, yOff=(1-k)*crossH*1.25, sc=lerp(0.7,1,k), rot=k*-4*Math.PI/180;
      g.save();
      g.globalAlpha=alpha;
      g.translate(cx,showBottom-crossH/2+yOff);
      g.rotate(rot);g.scale(sc,sc);
      g.translate(0,-crossH/2);
      drawBlade(g,signX,true);
      g.restore();
    }
  }

  g.save();
  g.translate(cx,mainY);
  drawBlade(g,signM,false);
  g.restore();
  g.restore();
}
function updateSign(dt){
  roadAt(S.x,S.z,_ro);
  let main,cross=null;const plain=!_ro.a;
  if(plain)main=blade(streetName(),null);
  else if(!_ro.b)main=blade(_ro.a,_ro.ad);
  else{                                                             // at an intersection the street you're driving along gets the big blade
    const fx=Math.sin(S.h),fz=Math.cos(S.h),al=d=>Math.abs(d.ex*fx+d.ez*fz)/(Math.hypot(d.ex,d.ez)||1);
    const mainA=al(_ro.ad)>=al(_ro.bd);
    main=blade(mainA?_ro.a:_ro.b,mainA?_ro.ad:_ro.bd);cross=blade(mainA?_ro.b:_ro.a,mainA?_ro.bd:_ro.ad);
  }
  if(!signM||main.key!==signM.key){signM=main;signDirty=true}
  if(plain!==signPlain){signPlain=plain;signDirty=true}
  if(cross&&(!signX||cross.key!==signX.key)){signX=cross;signDirty=true}    // keep the old text while it slides away
  const show=!!cross;
  if(show!==signShow){signShow=show;signDirty=true}
  const dropGoal=show?1:0, popGoal=show?1:0;
  if(signDropT!==dropGoal){signDropT=clamp(signDropT+(show?dt/0.30:-dt/0.30),0,1);signDirty=true}
  if(signPopT!==popGoal){signPopT=clamp(signPopT+(show?dt/0.42:-dt/0.28),0,1);signDirty=true}
  if(signDirty){signDirty=false;drawSign()}
}

// ───────────────────────── simulation
const VMAX=36, ACC=8;
function step(dt){
  S.time+=dt;S.tod=Math.min(1,S.tod+dt/150);
  let thr=0,brk=0,st=0;
  if(S.mode==='play'){thr=inp.thr;brk=inp.brk;st=inp.st}
  const hb=inp.hb&&S.mode==='play';
  const horn=S.mode==='play'&&inp.horn;                              // the horn runs off the battery, so it still works on an empty tank
  if(horn){if(!S.horn)S.hornT=0;S.hornT-=dt;if(S.hornT<=0){S.hornT=0.7;S.hornEv=true}}   // leaning on it keeps asking
  S.horn=horn;novaHorn(horn);if(S.hi)S.hiAge+=dt;
  const running=S.fuel>0||S.mode==='title';
  if(S.fuel<=0){thr=0;if(brk&&S.v<=0.5)brk=0}
  const sputter=S.fuel>0&&S.fuel<12&&(Math.sin(S.time*13)+Math.sin(S.time*7.3))>0.5;
  if(sputter)thr*=0.15;
  let fx=Math.sin(S.h),fz=Math.cos(S.h);
  const offroad=roadAt(S.x,S.z,_ro).m>1.5, vmax=VMAX*(offroad?0.6:1);
  // the hill under the car: slope along and across it
  const slope=clamp((H(S.x+fx*1.6,S.z+fz*1.6)-H(S.x-fx*1.6,S.z-fz*1.6))/3.2,-1,1);
  const bank=clamp((H(S.x+fz*0.9,S.z-fx*0.9)-H(S.x-fz*0.9,S.z+fx*0.9))/1.8,-1,1);

  if(thr)S.v+=ACC*thr*Math.max(0,1-S.v/vmax)*dt;
  // secret rocket (Z or gamepad R3): no fuel used, ignores top speed (up to ~135 mph), works on an empty tank
  if(inp.boost&&S.mode==='play'){S.v=Math.min(60,S.v+26*dt);S.shake=Math.max(S.shake,0.12);if(Math.random()<0.6)puff(rr(0.9,1.5),rr(0.85,1),6)}
  if(brk){if(S.v>0.5)S.v-=24*brk*dt;else S.v=Math.max(-9,S.v-7*brk*dt)}
  if(hb)S.v-=Math.sign(S.v)*Math.min(Math.abs(S.v),14*dt);
  S.v-=9.8*0.8*slope*dt;                                             // gravity: the Nova does not love hills
  S.v-=S.v*(offroad?0.45:0.05)*dt;S.v-=Math.sign(S.v)*Math.min(Math.abs(S.v),(offroad?1.2:0.3)*dt);   // low rolling resistance on tarmac, so she coasts

  S.steer=lerp(S.steer,st,1-Math.exp(-7*dt));
  const turn=S.steer*clamp(S.v/7,-1,1)*2.0*(1-0.5*Math.min(1,Math.abs(S.v)/VMAX));
  // tyres: steering asks for a sideways force (turn rate x speed). Ask for more than the tyres have and they let go:
  // the car keeps travelling the way it was going while the nose comes round, and past a point the tail overtakes it.
  // grip by surface: tarmac 19, sports court 17, bare ground 15, rock 12, sand 11, grass/wood/scrub 9
  const surf=offroad?cls(S.x,S.z):0, GRIP=(!offroad?19:surf===1||surf===3||surf===5||surf===6?9:surf===2?11:surf===7?12:surf===4?17:15)*(hb?0.45:1), aLat=Math.abs(turn*S.v), sp0=Math.hypot(S.vx,S.vz), over=aLat/GRIP-1;
  const sd=sp0>3?(fx*S.vz-fz*S.vx)/sp0:0, slip=Math.abs(sd);                // slip: 0 = pointing where it's going, 1 = fully sideways (sd is signed: which way the nose is out)
  const counter=S.v>0&&slip>0.08&&sd*turn<0;                                 // steering into the slide
  // a little too fast only gets a part slide (a drift you can hold on the throttle); a lot too fast lets go completely.
  // lifting off or steering into it lets the tyres bite again.
  S.skid=clamp(S.skid+(over>0&&!counter?Math.max(0,clamp(over*1.8,0,1)-S.skid)*3:slip>0.3&&sp0>4&&!counter?(thr>0.3?0:-0.5):counter?-2.5:-1.6)*dt,0,1);
  if(S.skid>0.85&&!counter&&sp0>6&&Math.abs(S.steer)>0.5)S.yawV+=Math.sign(turn||S.yawV)*S.skid*2.5*dt;   // spin: only when it is fully gone and the wheel is still held over
  if(counter)S.yawV*=Math.exp(-4*dt);
  S.yawV*=Math.exp(-(1.2+(1-S.skid)*5)*dt);
  S.h+=(turn+S.yawV)*dt;fx=Math.sin(S.h);fz=Math.cos(S.h);
  const grip=1-Math.exp(-lerp(hb?1.6:7,1.2,S.skid)*dt);
  S.vx=lerp(S.vx,fx*S.v,grip);S.vz=lerp(S.vz,fz*S.v,grip);
  if(S.skid>0&&sp0>0.5){
    const scrub=Math.max(0,1-S.skid*GRIP*(thr>0.3?0.2:0.4)*slip*dt/sp0);S.vx*=scrub;S.vz*=scrub;       // sliding sideways burns off speed
    S.v=lerp(S.v,S.vx*fx+S.vz*fz,1-Math.exp(-S.skid*6*dt));                               // and the wheels end up doing whatever the car is doing (backwards, after a spin)
    if(S.skid>0.8&&S.mode==='play'&&!(S.time-S.said.skid<15)){S.said.skid=S.time;toast(pick(['Too hot into that one.','Bias-ply tyres. 1975.','Sideways is still forwards.','She\u2019s not a sports car.']),1.8)}
  }
  const ox=S.x,oz=S.z;
  S.x+=S.vx*dt;S.z+=S.vz*dt;
  const sp=Math.hypot(S.vx,S.vz);
  if(S.mode==='play')S.dist+=sp*dt;

  // collide with building footprints
  const list=bHash.get(Math.floor(S.x/HC)*8192+Math.floor(S.z/HC)), r=1.7;
  if(list)for(const b of list){
    if(S.x<b.x0-r||S.x>b.x1+r||S.z<b.z0-r||S.z>b.z1+r)continue;
    const p=b.p,n=p.length/2;let ins=false,bd=1e9,qx=0,qz=0;
    for(let i=0,j=n-1;i<n;j=i++){
      const xi=p[i*2],zi=p[i*2+1],xj=p[j*2],zj=p[j*2+1],ex=xi-xj,ez=zi-zj;
      if((zi>S.z)!==(zj>S.z)&&S.x<(xj-xi)*(S.z-zi)/(zj-zi)+xi)ins=!ins;
      const t=clamp(((S.x-xj)*ex+(S.z-zj)*ez)/(ex*ex+ez*ez||1),0,1),cx=xj+ex*t,cz=zj+ez*t,d=Math.hypot(S.x-cx,S.z-cz);
      if(d<bd){bd=d;qx=cx;qz=cz}
    }
    if(ins||bd<r){
      let dx=S.x-qx,dz=S.z-qz;const d=Math.hypot(dx,dz)||1;dx/=d;dz/=d;if(ins){dx=-dx;dz=-dz}
      S.x=qx+dx*r;S.z=qz+dz*r;
      const impact=Math.max(-(S.vx*dx+S.vz*dz),sp*0.35);
      const lost=spillBottles(impact,sp);
      if(sp>7||lost){
        S.shake=Math.max(S.shake,Math.min(0.65,0.2+impact*0.03));bang(Math.min(0.5,0.18+impact*0.02),0.18);
        mirror.react('crash',1.1);
        if(S.mode==='play'){
          if(sp>7)S.fuel=Math.max(0,S.fuel-1.5);
          if(lost)toast('-'+lost+(lost===1?' bottle':' bottles')+' (-'+money(lost*0.05)+')  '+pick(['Glass everywhere.','There goes the gas money.','Back seat yard sale.','That\u2019s not refundable.']),2.0);
          else toast(pick(['That\u2019ll buff out.','Dented the tank. Again.','Insurance? In this economy?']),1.6);
        }
      }
      S.v*=0.35;S.vx*=0.3;S.vz*=0.3;
    }
  }
  // water and the edge of the map
  if(H(S.x,S.z)<0.3){S.x=ox;S.z=oz;S.v*=-0.2;S.vx=S.vz=0;if(S.mode==='play'&&!(S.time-S.said.sea<4)){S.said.sea=S.time;toast('It\u2019s a Nova, not a boat.')}}
  const bx=clamp(S.x,B.x0+EDGE,B.x1-EDGE),bz=clamp(S.z,B.z0+EDGE,B.z1-EDGE);
  if(bx!==S.x||bz!==S.z){S.x=bx;S.z=bz;S.v*=0.6;if(S.mode==='play'&&!(S.time-S.said.edge<5)){S.said.edge=S.time;toast(pick(['Road closed. It\u2019s an island.','Road work. Since 1974.','End of the line, brah.']))}}
  S.y=lerp(S.y,H(S.x,S.z)+(offroad?0.02:0.13),1-Math.exp(-25*dt));

  if(S.mode==='play'){
    // off-road named park / beach / golf / zoo toasts
    if(offroad&&sp>3){
      const zn=zoneAt(S.x,S.z);
      if(zn&&!(S.time-S.said['z_'+zn.k]<28)){
        S.said['z_'+zn.k]=S.time;
        if(zn.k==='g')toast(pick(['Playing through on Ala Wai.','Fore! Coming through in a Nova.','That\u2019s a two-stroke penalty.']));
        else if(zn.k==='z')toast(pick(['Don\u2019t feed the Nova.','The giraffes are staring.','Honolulu Zoo. Wrong kind of safari.']));
        else if(zn.k==='b')toast(pick(['Sand in the carburettor.','Beachfront parking.','No lifeguard on duty for a \u201975 Nova.']));
        else if(zn.n.includes('Don Ho'))toast('Tiny bubbles in the radiator.');
        else toast(pick(['Not a designated parking spot.','Shortcuts through the park. Classic.','Watch the picnic tables.']));
      }
    }
  // gas stations: pull in (or just roll through) and the can money goes straight into the tank.
    // This runs on an empty tank too, so you can coast in on fumes and be saved.
    let at=null;for(const g of stations)if(Math.abs(S.x-g.x)<17&&Math.abs(S.z-g.z)<17){at=g;break}
    if(at){
      if(!S.pump)S.pump={spent:0,pct:0,name:at.name};
      const pct=Math.min(70*dt,100-S.fuel,S.cash/PCT_COST);
      if(pct>0.001){
        S.fuel+=pct;S.cash=Math.max(0,S.cash-pct*PCT_COST);S.pump.spent+=pct*PCT_COST;S.pump.pct+=pct;
        if(!(S.time-S.said.pump<0.25)){S.said.pump=S.time;blip(300+S.pump.pct*8,360+S.pump.pct*8);mirror.react('happy',0.7)}
      }else if(!S.pump.told&&S.pump.spent<0.005&&S.fuel<99){S.pump.told=1;toast(pick(['No empties, no gas.','Cash only. You have lint.','The pump wants nickels.']))}
    }else if(S.pump){
      const where=S.pump.name&&S.pump.name!=='GAS'?' at '+S.pump.name:'';
      if(S.pump.spent>=0.005)toast((S.pump.pct/100*TANK_GAL).toFixed(1)+' gal'+where+' for '+money(S.pump.spent)+(S.cash<0.05?'. Broke again.':'. '+money(S.cash)+' left.'),3.2);
      S.pump=null;
    }
  }

  // fuel
  if(S.mode==='play'&&S.fuel>0){
    const leak=1+S.dist/1609.34*0.12;
    S.fuel-=(0.2+0.9*thr*(1+Math.max(0,slope)*6)+(S.v<-0.5?0.6:0))*(offroad?1.4:1)*leak*dt;
    if(!thr&&slope<-0.04&&sp>6&&!(S.time-S.said.coast<30)){S.said.coast=S.time;toast(pick(['Coasting. Free miles.','Gravity: the Nova\u2019s best gear.','Foot off. Let her roll.']))}
    if(slope>0.12&&thr&&!(S.time-S.said.hill<20)){S.said.hill=S.time;toast(pick(['Uphill. In this thing.','She\u2019s drinking it now.','Come on, old girl.']))}
    if(S.fuel<25&&!S.said.q){S.said.q=1;toast('Fuel light\u2019s on. It\u2019s always on.')}
    if(S.fuel>40)S.said.q=0;
    if(S.fuel<10&&!S.said.l){S.said.l=1;toast('Running on fumes and aloha.')}
    if(S.fuel>20)S.said.l=0;
    if(S.fuel<=0){S.fuel=0;toast('\u2026and that\u2019s the last of it.');bang(0.5,0.4)}
  }
  if(S.mode==='play'&&S.fuel>0)S.overT=0;
  if(S.mode==='play'&&S.fuel<=0){if(sp<0.8){S.overT+=dt;if(S.overT>1.2)gameOver()}else S.overT=0}   // out of gas: game ends only once she has actually stopped rolling

  // cans
  for(const c of cans){
    if(c.userData.k!==2){c.rotation.y+=dt*2.5;c.position.y=c.userData.y+Math.sin(S.time*3+c.position.x)*0.2}     // bottles float and spin; the trash can just stands there
    const d=Math.hypot(c.position.x-S.x,c.position.z-S.z);
    if(S.mode==='play'&&d<4.2){const L=LOOT[c.userData.k];S.cash+=L.cents/100;S.cansFound+=L.cents/5;blip(500+L.cents*3,800+L.cents*4);mirror.react('happy',1.2);toast('+'+L.cents+'\u00A2  '+L.name,1.2);placeCan(c,150)}
    else if(d>650)placeCan(c,150);
  }

  for(const c of gasCans){
    c.rotation.y+=dt*2.5;c.position.y=c.userData.y+Math.sin(S.time*3+c.position.x)*0.3;
    const d=Math.hypot(c.position.x-S.x,c.position.z-S.z);
    if(S.mode==='play'&&d<3.6){S.fuel=Math.min(100,S.fuel+GAS_CAN_PCT);blip(660,990);mirror.react('happy',1.3);toast('+1 gas can',1.1);placeGas(c,150)}
    else if(d>650)placeGas(c,150);
  }

  // car visuals
  S.tiltX=lerp(S.tiltX,-Math.atan(slope),1-Math.exp(-10*dt));S.tiltZ=lerp(S.tiltZ,Math.atan(bank),1-Math.exp(-10*dt));
  car.position.set(S.x,S.y,S.z);car.rotation.set(S.tiltX,S.h,S.tiltZ,'YXZ');car.updateMatrixWorld();
  S.spin+=S.v/0.49*dt;
  for(const w of wheels){
    w.o.quaternion.identity();
    if(w.front)w.o.quaternion.setFromAxisAngle(_v.set(0,1,0),S.steer*0.45);
    w.o.quaternion.multiply(w.base).multiply(_q.setFromAxisAngle(_v.set(1,0,0),S.spin*w.flip));
  }
  if(body){
    const idle=running?Math.sin(S.time*38)*0.012*(1+thr):0;
    S.roll=lerp(S.roll,clamp(-turn*sp*0.006-S.yawV*0.05,-0.22,0.22),1-Math.exp(-6*dt));
    S.pitch=lerp(S.pitch,(brk&&S.v>1?0.07:0)-thr*0.045*(1-S.v/VMAX),1-Math.exp(-5*dt));
    body.rotation.z=S.roll+idle;body.rotation.x=S.pitch;
    body.position.y=0.027+Math.abs(Math.sin(S.time*(offroad?17:9)))*(offroad?0.07:0.03)*Math.min(1,sp/10)+idle;
  }

  stepTraffic(dt);

  // dash warning lamps: not a simulation, just the car complaining about how it is being driven
  {
    const play=S.mode==='play', fl=hz=>Math.sin(S.time*hz)+Math.sin(S.time*hz*1.7)>0.3, w=S.warn, lat=Math.abs(turn)*sp;
    // TEMP: engine heat creeps towards a level set by throttle, climbing and speed, and falls again when you ease off
    const heatTo=0.35+(running&&play?thr*(0.35+clamp(slope*4,0,0.5))+0.15*Math.min(1,sp/VMAX):0);
    S.heat=lerp(S.heat,heatTo,1-Math.exp(-dt/(heatTo>S.heat?11:16)));
    if(brk&&sp>22&&S.brakeT<=0&&Math.random()<dt*2)S.brakeT=2+Math.random()*3;                 // cooked brakes linger
    if((lat>9||brk&&sp>14)&&Math.random()<dt*3)S.oilT=0.3+Math.random()*0.8;                   // oil sloshing away from the pickup
    for(const k of['bulb','genT','brakeT','oilT'])if(S[k]>0)S[k]-=dt;
    const bulb=S.bulb>0, wasTemp=w.TEMP;
    w.TEMP=play&&(bulb||S.heat>0.86||S.heat>0.79&&fl(9));
    w.OIL=play&&(bulb||S.oilT>0&&fl(21)||S.fuel>0&&!thr&&sp<1.5&&S.heat>0.6&&fl(6));
    w.BRAKE=play&&(bulb||hb||brk&&sp>15||S.brakeT>0&&fl(4));
    w.GEN=S.mode!=='title'&&(bulb||S.fuel<=0||sputter||S.genT>0||thr&&sp<5&&fl(13)||!thr&&sp<1.5&&fl(5)&&S.tod>0.4);   // dead engine, belt slip off the line, dim idle with the lights on
    if(w.TEMP&&!wasTemp&&!bulb&&!(S.time-S.said.temp<25)){S.said.temp=S.time;toast(pick(['TEMP light. Ease off.','She\u2019s running hot.','That needle would be in the red, if it had one.']),2)}
  }

  // turn signals (the red tail lights + the dash arrows): come on for a real turn (not a lane wiggle), cancel when the wheel straightens... usually
  const want=Math.abs(S.steer)>0.6&&sp>2?Math.sign(S.steer):0;
  if(want){
    S.sigHold=S.sigDir===want?S.sigHold+dt:0;S.sigDir=want;
    if(S.sigHold>0.35){S.sig=want;S.sigStuck=0}
  }else{
    S.sigHold=0;
    if(S.sig&&!S.sigStuck&&Math.abs(S.steer)<0.2){if(Math.random()<0.3){S.sigStuck=8+Math.random()*17;S.sigAge=0}else S.sig=0}   // sometimes it just gets forgotten
    if(S.sigStuck>0){
      S.sigStuck-=dt;S.sigAge+=dt;
      if(S.sigAge>6&&S.sigAge-dt<=6)toast(pick(['Blinker\u2019s still on.','Left it on. Classic.','tick\u2026 tick\u2026 tick\u2026','Signalling to nobody.']),1.8);
      if(S.sigStuck<=0){S.sig=0;S.sigStuck=0}
    }
  }
  if(S.sig){S.sigT+=dt;const on=S.sigT*1.5%1<0.5;if(on!==S.sigOn){S.sigOn=on;if(!S.haz)tick(on?1100:800)}}else{S.sigT=0;S.sigOn=false}
  // out of gas: emergency flashers (both sides together), which carry on after she rolls to a stop
  S.haz=(S.mode==='play'||S.mode==='over')&&S.fuel<=0;
  if(S.haz){S.hazT=(S.hazT||0)+dt;const on=S.hazT*1.5%1<0.5;if(on!==S.hazOn){S.hazOn=on;tick(on?1100:800)}}else{S.hazT=0;S.hazOn=false}

  // sliding: smoke off the rear tyres and black marks on the road
  {
    const sliding=S.skid>0.3&&sp>4;
    for(const sd of[1,-1]){
      _v.set(sd*0.98,0,-1.0).applyMatrix4(car.matrixWorld);skidMark(sd,_v.x,_v.z,sliding&&!offroad);
      if(sliding&&Math.random()<S.skid*22*dt)puff(rr(0.5,1.0),offroad?rr(0.55,0.7):rr(0.85,1),1,sd*0.98,0.3,-1.0);
    }
  }

  // exhaust
  if(running){
    const rate=7+thr*26+(sputter?10:0)+(thr&&slope>0.08?14:0);
    S.puffAcc=(S.puffAcc||0)+rate*dt;
    while(S.puffAcc>1){S.puffAcc--;puff(rr(0.4,0.7)+thr*0.4,S.fuel<12?rr(0.12,0.3):rr(0.62,0.9),thr*2)}
    S.backfire-=dt*(thr?1:0.3)*(sputter?4:1);
    if(S.backfire<0&&S.mode==='play'){
      S.backfire=rr(5,13);for(let i=0;i<12;i++)puff(rr(1.0,1.9),rr(0.05,0.18),rr(2,7));
      bang(0.55,0.3);S.shake=0.35;S.v+=1.5;S.genT=0.8;S.bang=true;mirror.react('crash',0.55);
      if(R()<0.4)toast(pick(['*BANG*','She does that.','That smell is normal.','8 MPG. Downhill.','Nova. No va.']),1.5);
    }
  }
  updatePuffs(dt);
  updateSpill(dt);

  // engine sound
  if(actx){
    const on=S.mode==='play'&&S.fuel>0;
    engOsc.frequency.value=42+Math.abs(S.v)*3.6+thr*18+(sputter?Math.random()*30:0);engOsc2.frequency.value=engOsc.frequency.value*0.503;
    engGain.gain.value=on?0.05+thr*0.05:0;
    squealGain.gain.value=S.mode==='play'&&sp>4?S.skid*(offroad?0.05:0.22):0;
  }
  S.thr=thr;S.sp=sp;S.offroad=offroad;S.slope=slope;
}

// ───────────────────────── look: time of day, camera, HUD
const KEY={
  top:[0x3b4fa8,0x1a1c5c,0x04051a],hor:[0xff9a4a,0xd0507a,0x1c2a66],fog:[0xe09060,0x7a3a6a,0x141c48],
  hs:[0xffd0a8,0x9a88c8,0x7080d0],hg:[0x80605c,0x483858,0x242448],sun:[0xff9050,0xc06080,0x8898ff],sea:[0x2a7f9a,0x3a3a78,0x0a1840],hill:[0x7a6a48,0x4a3a5a,0x101830]
};
for(const k in KEY)KEY[k]=KEY[k].map(C);
const k3=(a,t,o)=>t<.5?o.lerpColors(a[0],a[1],t*2):o.lerpColors(a[1],a[2],(t-.5)*2);
const sunDir=new THREE.Vector3();let camDx=0,camDz=1;
function look(dt){
  const t=S.tod, n=smooth(0.3,0.85,t);
  k3(KEY.top,t,skyU.top.value);k3(KEY.hor,t,skyU.hor.value);k3(KEY.fog,t,scene.fog.color);
  k3(KEY.hs,t,hemi.color);k3(KEY.hg,t,hemi.groundColor);hemi.intensity=lerp(1.7,1.35,n);
  k3(KEY.sun,t,sun.color);sun.intensity=lerp(2.2,0.7,smooth(0,0.6,t));
  k3(KEY.sea,t,oceanMat.color);
  const se=-1, ss=0.32, ct=Math.cos(mapTheta), st=Math.sin(mapTheta);
  sunDir.set(se*ct+ss*st,lerp(0.13,-0.2,smooth(0,0.45,t)),-se*st+ss*ct).normalize();skyU.sunDir.value.copy(sunDir);skyU.night.value=smooth(0.35,0.5,t);
  _v.copy(sunDir).lerp(skyU.moonDir.value,n);_v.y=Math.max(_v.y,0.15);
  sun.position.copy(car.position).addScaledVector(_v,100);sun.target.position.copy(car.position);
  stars.material.opacity=n;blinkMat.color.setHex(Math.floor(S.time*2.2)%2?0xffa020:0x4a2600);
  const bGlow=lerp(0.25,1.25,n);for(const m of bldMatList)m.emissiveIntensity=bGlow;glowMat.opacity=lerp(0.08,0.75,n);
  bulbMat.color.setRGB(lerp(0.6,1,n),lerp(0.55,0.85,n),lerp(0.5,0.5,n));
  headlight.intensity=(S.fuel>0||S.mode==='title')?lerp(10,70,n)*(S.hi?1.8:1):0;headlight.distance=S.hi?160:90;headlight.target.position.set(0,S.hi?0.5:-0.5,S.hi?45:22);
  for(const m of lensMats)m.emissive.setScalar(S.fuel>0?0.9:0);
  // the Nova's lamps: red at the back for tail, brake and turn; amber turn signals at the front; white reversing lamps
  if(LAMP.rev){
    const run=(S.fuel>0||S.mode==='title')?lerp(0.2,0.62,n):0, braking=S.mode==='play'&&inp.brk>0.1&&S.v>-0.3, rev=S.mode==='play'&&S.fuel>0&&S.v<-0.3;
    for(const sd of[1,-1]){
      const flashing=S.haz||S.sig===sd, on=S.haz?S.hazOn:S.sig===sd&&S.sigOn;
      const hi=flashing?on:braking;
      const t=flashing?(on?1.15:run*0.22):braking?1.15:run;
      LAMP.tail[sd].emissive.setRGB(t,t*(hi?0.14:0.08),t*(hi?0.06:0.035));tailLight[sd].intensity=t*lerp(14,82,n);   // red does it all at the back: glowing tail at night, brighter brake & turn signal
      const f=on?1.1:flashing?0:Math.min(0.45,run*0.75);LAMP.front[sd].emissive.setRGB(f,f*0.5,f*0.04);sigLight[sd].intensity=f*lerp(10,45,n);       // parking light when idle, full flash when signalling
    }
    LAMP.rev.emissive.setScalar(rev?1:0);revLight.intensity=rev?lerp(5,26,n):0;
    const sm=S.haz?(S.hazOn?1.1:0):Math.min(0.75,run*1.1);LAMP.side.emissive.setRGB(sm,sm*0.08,sm*0.035);          // rear wing markers join in with the hazards
  }

  const fx=Math.sin(S.h),fz=Math.cos(S.h);
  if(S.mode==='title'){
    const a=S.time*0.25;_v.set(S.x+Math.cos(a)*10,S.y+3.2,S.z+Math.sin(a)*10);camPos.lerp(_v,1-Math.exp(-3*dt));camLook.set(S.x,S.y+1.3,S.z);
  }else{
    const back=9.5+S.sp*0.07;
    if(S.sp>4&&S.skid>0){const k=S.skid*0.85,vx=S.vx/S.sp,vz=S.vz/S.sp;camDx=lerp(fx,vx,k);camDz=lerp(fz,vz,k);const l=Math.hypot(camDx,camDz)||1;camDx/=l;camDz/=l}else{camDx=fx;camDz=fz}
    _v.set(S.x-camDx*back,S.y+4.4,S.z-camDz*back);_v.y=Math.max(_v.y,H(_v.x,_v.z)+2.2);camPos.lerp(_v,1-Math.exp(-4.5*dt));
    _v.set(S.x+fx*5,S.y+1.6,S.z+fz*5);camLook.lerp(_v,1-Math.exp(-9*dt));
  }
  S.shake=Math.max(0,S.shake-dt*1.5);
  camera.position.copy(camPos);
  if(S.shake>0){camera.position.x+=(Math.random()-.5)*S.shake;camera.position.y+=(Math.random()-.5)*S.shake}
  camera.lookAt(camLook);
  const fov=62+S.sp*0.4;if(Math.abs(fov-camera.fov)>0.05){camera.fov=fov;camera.updateProjectionMatrix()}
  sky.position.copy(camera.position);stars.position.copy(camera.position);
}

const GEARS=['P','R','N','D','L2','L1'], GEARX={P:231,R:247,N:263,D:279,L2:295,L1:311};
const WARNS=[['GEN',130],['TEMP',174],['BRAKE',342],['OIL',386]];
function rrect(g,x,y,w,h,r){
  g.beginPath();
  if(g.roundRect)g.roundRect(x,y,w,h,r);
  else{g.moveTo(x+r,y);g.arcTo(x+w,y,x+w,y+h,r);g.arcTo(x+w,y+h,x,y+h,r);g.arcTo(x,y+h,x,y,r);g.arcTo(x,y,x+w,y,r);g.closePath()}
}
function drawDash(){
  const w=dashEl.width, h=dashEl.height, g=dashCtx;
  g.clearRect(0,0,w,h);
  if(dashBgReady){g.imageSmoothingEnabled=false;g.drawImage(dashBg,0,0,w,h)}
  g.save();
  g.scale(w/540,h/120);
  g.textBaseline='alphabetic';

  // fuel needle + hub cap
  g.save();
  g.translate(63,80);g.rotate(lerp(-48,48,S.fuel/100)*Math.PI/180);
  if(S.fuel<15&&Math.floor(S.time*5)%2)g.globalAlpha=0.25;
  g.strokeStyle='#ff5a1f';g.lineWidth=2.6;g.lineCap='round';
  g.beginPath();g.moveTo(0,2);g.lineTo(0,-33);g.stroke();
  g.restore();
  g.fillStyle='#2a2a2c';g.strokeStyle='#777';g.lineWidth=1;
  g.beginPath();g.arc(63,80,4,0,Math.PI*2);g.fill();g.stroke();

  // turn-signal & high-beam tell-tales
  const sg=S.haz?(S.hazOn?2:0):S.sigOn?S.sig:0;
  g.fillStyle=sg===1||sg===2?'#5cff6a':'#0f2a14';
  g.beginPath();g.moveTo(128,62);g.lineTo(148,56.5);g.lineTo(148,67.5);g.closePath();g.fill();
  g.fillStyle=sg===-1||sg===2?'#5cff6a':'#0f2a14';
  g.beginPath();g.moveTo(428,62);g.lineTo(408,56.5);g.lineTo(408,67.5);g.closePath();g.fill();
  g.fillStyle=S.hi&&S.mode==='play'?'#7fd6ff':'#0d222c';
  rrect(g,270.5,48.4,15,2.6,1.2);g.fill();

  // grade / coasting indicator
  const gr=Math.round((S.slope||0)*100), coast=S.mode==='play'&&!S.thr&&S.sp>3;
  const gt=(Math.abs(gr)>=2?(gr>0?'\u25B2 ':'\u25BC ')+Math.abs(gr)+'%  ':'')+(coast?'COAST':'');
  if(gt){g.font='700 6.5px Helvetica,Arial,sans-serif';g.fillStyle='#7dff6b';g.textAlign='left';g.fillText(gt,130,74.5)}

  // strip speedometer needle: angle is linear in speed (1.05 deg per mph, upright at 50), so the printed scale bunches up in the middle
  const mph=Math.min(104,Math.abs(S.v)*2.237), tx=278+(138-36)*Math.tan((mph-50)*1.05*Math.PI/180);
  g.save();
  g.beginPath();g.rect(124,10,308,66);g.clip();
  g.strokeStyle='#ff5a1f';g.lineWidth=3;g.lineCap='round';
  g.beginPath();g.moveTo(278,138);g.lineTo(tx,36);g.stroke();
  g.restore();

  // lit warning lamps (unlit dark housings are already on the static plate)
  g.font='700 7.2px Helvetica,Arial,sans-serif';g.textAlign='center';
  if('letterSpacing' in g)g.letterSpacing='0.5px';
  for(const [k,x] of WARNS){
    if(!S.warn[k])continue;
    g.fillStyle='#ff3a26';g.strokeStyle='#3a2a1c';g.lineWidth=1;
    rrect(g,x,87,40,13,1.5);g.fill();g.stroke();
    g.fillStyle='#120806';g.fillText(k,x+20,96.3);
  }
  if('letterSpacing' in g)g.letterSpacing='0px';

  // odometer drums: the last one turns continuously; each other drum only turns while the one to its right rolls from 9 to 0
  let v=(S.dist/1609.34*100)%1e6, pos=v%10;
  g.font='700 11px Helvetica,Arial,sans-serif';g.textAlign='center';
  for(let i=5;i>=0;i--){
    if(i<5){const base=Math.floor(v/10**(5-i))%10;pos=pos>9?base+(pos-9):base}
    const d=Math.floor(pos)%10, frac=pos-Math.floor(pos), x=236+i*14;
    g.save();
    g.beginPath();g.rect(x,83.5,13,14);g.clip();
    g.fillStyle=i<4?'#f3efdf':'#111';
    g.fillText(d,x+6.5,94.5-frac*15);
    g.fillText((d+1)%10,x+6.5,109.5-frac*15);
    g.restore();
  }

  // column shifter: Park when stopped, Reverse, Neutral when the tank is dry, Low on a steep climb
  const gear=S.mode!=='play'?'P':S.fuel<=0?'N':S.v<-0.3?'R':Math.abs(S.v)<0.3&&!S.thr?'P':S.slope>0.2?'L1':S.slope>0.1?'L2':'D';
  g.fillStyle='rgba(255,90,31,0.9)';g.fillRect(GEARX[gear],104,14,11.5);
  for(let i=0;i<GEARS.length;i++){
    const lb=GEARS[i], cx=238+i*16;
    g.fillStyle=lb===gear?'#111':'#8d8a7c';
    if(lb.length===1){g.font='700 9.5px Helvetica,Arial,sans-serif';g.textAlign='center';g.fillText(lb,cx,113)}
    else{
      g.font='700 9.5px Helvetica,Arial,sans-serif';const w1=g.measureText(lb[0]).width;
      g.font='700 5.5px Helvetica,Arial,sans-serif';const w2=g.measureText(lb[1]).width;
      const sx=cx-(w1+w2)/2;g.textAlign='left';
      g.font='700 9.5px Helvetica,Arial,sans-serif';g.fillText(lb[0],sx,113);
      g.font='700 5.5px Helvetica,Arial,sans-serif';g.fillText(lb[1],sx+w1,114.2);
    }
  }

  // dash clock: 6:00 pm at sunset, three hours of evening per 150 s of play
  const mins=18*60+S.time*72/60;
  const hand=(deg,y0,y1,col,lw,cap)=>{
    g.save();g.translate(486,60);g.rotate(deg*Math.PI/180);
    g.strokeStyle=col;g.lineWidth=lw;g.lineCap=cap;
    g.beginPath();g.moveTo(0,y0-60);g.lineTo(0,y1-60);g.stroke();
    g.restore();
  };
  hand(mins/60%12*30,60,42,'#f3efdf',3,'round');
  hand(mins%60*6,60,32,'#f3efdf',2,'round');
  hand(Math.floor(S.time)%60*6,66,30,'#ff5a1f',1,'butt');
  g.fillStyle='#ff5a1f';g.beginPath();g.arc(486,60,3,0,Math.PI*2);g.fill();

  g.restore();
}
const ARCADE_FONT='"Arial Black",Impact,"Franklin Gothic Heavy",sans-serif';
const HWY_FONT='"Helvetica Neue",Helvetica,Arial,sans-serif';
function drawFuel(rel,distMi){
  const w=fuelEl.width, h=fuelEl.height, g=fuelCtx, t=fuelTmpCtx;
  if(!w||!h)return;
  const sx=w/FUEL_W, sy=h/FUEL_H;
  // rasterize a layer onto fuelTmp and tighten the anti-aliasing ramp (trims fuzzy outer halo without harsh 1-bit stair-stepping)
  const stamp=(draw)=>{
    t.clearRect(0,0,w,h);
    t.save();t.scale(sx,sy);draw(t);t.restore();
    const img=t.getImageData(0,0,w,h), d=img.data;
    for(let i=3;i<d.length;i+=4){const a=d[i];d[i]=a<=64?0:a>=192?255:(a-64)<<1}
    t.putImageData(img,0,0);
    g.imageSmoothingEnabled=false;
    g.drawImage(fuelTmp,0,0);
  };

  g.clearRect(0,0,w,h);
  // subtle drop shadow under the highway sign
  g.save();g.scale(sx,sy);
  g.fillStyle='rgba(0,0,0,0.48)';
  rrect(g,7,63,208,99,14);g.fill();
  g.restore();

  // 1. floating cash dark outline + hard drop shadow (crisp hard edges)
  const loss=cashFlashT>0, cashTxt=money(S.cash);
  stamp(c=>{
    c.font='900 45px '+ARCADE_FONT;c.textAlign='center';c.textBaseline='middle';c.lineJoin='round';c.lineWidth=7.5;
    c.fillStyle='#0b0316';c.strokeStyle='#0b0316';
    c.strokeText(cashTxt,112.5,30.5,208);c.fillText(cashTxt,112.5,30.5,208);
    c.strokeText(cashTxt,109,27,208);c.fillText(cashTxt,109,27,208);
  },110);
  // 2. floating cash bright fill (thresholded separately so green/red never bleeds muddy into the dark outline)
  stamp(c=>{
    c.font='900 45px '+ARCADE_FONT;c.textAlign='center';c.textBaseline='middle';
    const cg=c.createLinearGradient(0,8,0,46);
    cg.addColorStop(0,loss?'#ffb266':'#dcff78');
    cg.addColorStop(1,loss?'#ff2626':'#3fe054');
    c.fillStyle=cg;
    c.fillText(cashTxt,109,27,208);
  },115);

  // 3. interstate EXIT-style green highway sign plate + crisp white border
  stamp(c=>{
    c.fillStyle='#0e744a';
    rrect(c,4,59,208,99,14);c.fill();
    c.strokeStyle='#073d26';c.lineWidth=2.5;
    rrect(c,4,59,208,99,14);c.stroke();
    c.strokeStyle='#f4f6f0';c.lineWidth=4.5;
    rrect(c,9,64,198,89,10);c.stroke();
  },120);

  // 4. razor-sharp highway white lettering ("GAS", "0.4 MI") + chunky MUTCD exit arrow
  const low=S.mode==='play'&&S.fuel<20;
  const pulse=low?1+Math.sin(S.time*11)*0.08:1;
  stamp(c=>{
    c.fillStyle='#f4f6f0';
    c.font='800 28px '+HWY_FONT;c.textAlign='center';c.textBaseline='middle';
    if('letterSpacing' in c)c.letterSpacing='3px';
    c.fillText('GAS',110,87);
    if('letterSpacing' in c)c.letterSpacing='0px';

    const numTxt=distMi.toFixed(1), unitTxt='MI';
    c.font='800 29px '+HWY_FONT;const nw=c.measureText(numTxt).width;
    c.font='800 17px '+HWY_FONT;const uw=c.measureText(unitTxt).width;
    const x0=74-(nw+5+uw)/2;
    c.textAlign='left';c.textBaseline='alphabetic';
    c.font='800 29px '+HWY_FONT;c.fillText(numTxt,x0,141);
    c.font='800 17px '+HWY_FONT;c.fillText(unitTxt,x0+nw+5,141);

    c.save();
    c.translate(164,125);c.rotate(-rel);c.scale(pulse,pulse);
    c.beginPath();
    c.moveTo(0,-21);           // tip
    c.lineTo(15,-2);           // right wing
    c.lineTo(11,2);            // right barb tip
    c.lineTo(5.5,-3);          // right barb inner notch
    c.lineTo(5.5,19);          // right shaft base
    c.lineTo(-5.5,19);         // left shaft base
    c.lineTo(-5.5,-3);         // left barb inner notch
    c.lineTo(-11,2);           // left barb tip
    c.lineTo(-15,-2);          // left wing
    c.closePath();
    c.fillStyle=low?'#ffd23f':'#f4f6f0';
    c.fill();
    c.restore();
  },105);
}
function hud(dt){
  drawDash();
  updateSign(dt);
  let bd=1e9,bg=null;for(const g of stations){const d=Math.hypot(g.x-S.x,g.z-S.z);if(d<bd){bd=d;bg=g}}
  drawFuel(bg?Math.atan2(bg.x-S.x,bg.z-S.z)-S.h:0,bg?bd/1609.34:0);
  if(toastDirty&&toastStr)drawToast();
  if(toastT>0){toastT-=dt;if(toastT<=0)toastEl.classList.remove('show')}
}

// ───────────────────────── loop
let last=0;
function frame(now){
  const dt=clamp((now-last)/1000,0,0.05);last=now;
  if(G){readInput(now);if(S.mode!=='pause'){step(dt);look(dt);hud(dt);mirror.update(dt,S,inp,smooth(0.3,0.85,S.tod),S.tailNear)}else if(pauseDirty)drawPause()}
  if(S.mode==='load'||S.mode==='title'||S.mode==='over')drawOverlayText(now);
  renderer.clear();
  renderer.render(scene,camera);
  if(G)mirror.render(renderer,S);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

fetch('data/honolulu.json').then(r=>r.json()).then(data=>{
  buildWorld(data);findStart();reset();S.mode='title';
  initTraffic().then(resetTraffic).catch(e=>console.error('traffic failed to load',e));
  setOverlay(undefined,undefined,'TAP, ENTER or START to drive');
  window.__nova={S,keys,cls,pad,touch,inp,pollPad,start,car,camera,camPos,camLook,LAMP,step,tCars,tTypes,TE,TN,gasCans,cans,stations,barriers,H,roadAt,blds,mirror};   // handy for poking at it from the console
  // dev hook: index.html#demo or #demo=tod,x,z,heading drives itself with no audio, for screenshots
  if(location.hash.startsWith('#demo')){
    const a=(location.hash.split('=')[1]||'').split(',').map(Number);
    S.mode='play';S.tod=a[0]||0;if(a.length>2){S.x=a[1];S.z=a[2];S.h=a[3]||0;S.y=H(S.x,S.z);camPos.set(S.x-Math.sin(S.h)*10,S.y+5,S.z-Math.cos(S.h)*10);camLook.set(S.x,S.y+1.6,S.z)}
    keys.ArrowUp=!location.hash.includes('park');$('overlay').classList.add('hidden');
  }
}).catch(e=>{setOverlay(undefined,undefined,'Could not load data/honolulu.json');console.error(e)});
