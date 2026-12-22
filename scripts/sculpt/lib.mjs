import {createRequire} from 'module';import fs from 'fs';import path from 'path';
// Shared helpers for the sculpture bakes. Dependencies come from GLTF_TOOLS_DIR (see ../fetch_models.mjs)
export const raw=u=>path.join(process.env.SCULPT_RAW,u,'m.glb');
const req=createRequire(path.join(path.resolve(process.env.GLTF_TOOLS_DIR || 'node_modules'), '_resolver.js'));
export const {NodeIO,Document}=req('@gltf-transform/core');export const {KHRONOS_EXTENSIONS,EXTMeshoptCompression,EXTTextureWebP}=req('@gltf-transform/extensions');export const F=req('@gltf-transform/functions');export const M=req('meshoptimizer');export const sharp=req('sharp');
await M.MeshoptDecoder.ready;await M.MeshoptEncoder.ready;await M.MeshoptSimplifier.ready;
export const io=new NodeIO().registerExtensions(KHRONOS_EXTENSIONS).registerExtensions([EXTMeshoptCompression,EXTTextureWebP]).registerDependencies({'meshopt.decoder':M.MeshoptDecoder,'meshopt.encoder':M.MeshoptEncoder});
// all geometry in world space, welded by position
export async function soup(file){const d=await io.read(file);let P=[],I=[];let off=0;
 for(const n of d.getRoot().listNodes()){const m=n.getMesh();if(!m)continue;const w=n.getWorldMatrix();for(const p of m.listPrimitives()){const a=p.getAttribute('POSITION'),ix=p.getIndices();const c=a.getCount();const v=[0,0,0];
 for(let i=0;i<c;i++){a.getElement(i,v);P.push(w[0]*v[0]+w[4]*v[1]+w[8]*v[2]+w[12],w[1]*v[0]+w[5]*v[1]+w[9]*v[2]+w[13],w[2]*v[0]+w[6]*v[1]+w[10]*v[2]+w[14])}
 const k=ix?ix.getCount():c;for(let i=0;i<k;i++)I.push(off+(ix?ix.getScalar(i):i));off+=c}}
 return weld(Float32Array.from(P),Uint32Array.from(I))}
export function weld(P,I,eps=0){let lo=[1e9,1e9,1e9],hi=[-1e9,-1e9,-1e9];for(let i=0;i<P.length;i++){const k=i%3;lo[k]=Math.min(lo[k],P[i]);hi[k]=Math.max(hi[k],P[i])}const s=1e6/Math.max(...hi.map((h,i)=>h-lo[i]));
 const map=new Map(),r=new Uint32Array(P.length/3),Q=[];for(let i=0;i<r.length;i++){const key=Math.round((P[i*3]-lo[0])*s)+','+Math.round((P[i*3+1]-lo[1])*s)+','+Math.round((P[i*3+2]-lo[2])*s);let j=map.get(key);if(j===undefined){j=Q.length/3;map.set(key,j);Q.push(P[i*3],P[i*3+1],P[i*3+2])}r[i]=j}
 const J=[];for(let i=0;i<I.length;i+=3){const a=r[I[i]],b=r[I[i+1]],c=r[I[i+2]];if(a!==b&&b!==c&&a!==c)J.push(a,b,c)}return{P:Float32Array.from(Q),I:Uint32Array.from(J)}}
export function comps({P,I}){const n=P.length/3,p=new Uint32Array(n).map((_,i)=>i);const f=i=>{while(p[i]!==i)i=p[i]=p[p[i]];return i};for(let i=0;i<I.length;i+=3){const a=f(I[i]);p[f(I[i+1])]=a;p[f(I[i+2])]=a}
 const C=new Map();for(let i=0;i<I.length;i+=3){const r=f(I[i]);let c=C.get(r);if(!c)C.set(r,c={r,t:0,lo:[1e9,1e9,1e9],hi:[-1e9,-1e9,-1e9]});c.t++;for(let k=0;k<3;k++)for(let a=0;a<3;a++){const v=P[I[i+k]*3+a];c.lo[a]=Math.min(c.lo[a],v);c.hi[a]=Math.max(c.hi[a],v)}}return{list:[...C.values()].sort((a,b)=>b.t-a.t),find:f}}
export function simplify({P,I},tris,err=1,flags=[]){const[J,e]=M.MeshoptSimplifier.simplify(I,P,3,Math.floor(tris)*3,err,flags);return{...compact({P,I:J}),e}}
export function compact({P,I}){const m=new Map(),Q=[];const J=I.map(i=>{let j=m.get(i);if(j===undefined){j=m.size;m.set(i,j);Q.push(P[i*3],P[i*3+1],P[i*3+2])}return j});return{P:Float32Array.from(Q),I:Uint32Array.from(J)}}
export function normals({P,I}){const N=new Float32Array(P.length);for(let i=0;i<I.length;i+=3){const[a,b,c]=[I[i]*3,I[i+1]*3,I[i+2]*3];const ux=P[b]-P[a],uy=P[b+1]-P[a+1],uz=P[b+2]-P[a+2],vx=P[c]-P[a],vy=P[c+1]-P[a+1],vz=P[c+2]-P[a+2];const x=uy*vz-uz*vy,y=uz*vx-ux*vz,z=ux*vy-uy*vx;for(const q of[a,b,c]){N[q]+=x;N[q+1]+=y;N[q+2]+=z}}for(let i=0;i<N.length;i+=3){const l=Math.hypot(N[i],N[i+1],N[i+2])||1;N[i]/=l;N[i+1]/=l;N[i+2]/=l}return N}
// parts:[{name,P,I,N?,C?,color,rough,metal}]
export async function save(file,parts){const d=new Document();const b=d.createBuffer();const s=d.createScene();for(const q of parts){const pr=d.createPrimitive().setIndices(d.createAccessor().setType('SCALAR').setArray(Uint32Array.from(q.I)).setBuffer(b)).setAttribute('POSITION',d.createAccessor().setType('VEC3').setArray(q.P).setBuffer(b)).setAttribute('NORMAL',d.createAccessor().setType('VEC3').setArray(q.N??normals(q)).setBuffer(b));
 if(q.C)pr.setAttribute('COLOR_0',d.createAccessor().setType('VEC3').setArray(q.C).setBuffer(b));
 pr.setMaterial(d.createMaterial(q.name).setBaseColorFactor([...(q.color??[.9,.9,.89]),1]).setRoughnessFactor(q.rough??.5).setMetallicFactor(q.metal??0));s.addChild(d.createNode(q.name).setMesh(d.createMesh(q.name).addPrimitive(pr)))}
 if(q0(parts))0;await d.transform(F.meshopt({encoder:M.MeshoptEncoder,level:'medium',quantizePosition:14,quantizeNormal:10}));await io.write(file,d);console.log(file,(fs.statSync(file).size/1024|0)+'KB',parts.map(p=>p.name+':'+p.I.length/3).join(' '))}
const q0=()=>0;

export function simplifyN({P,I},N,tris,w=.012){const[J,e]=M.MeshoptSimplifier.simplifyWithAttributes(I,P,3,N,3,[w,w,w],null,Math.floor(tris)*3,1);return compact({P,I:J})}

// split by region so faces and hands keep more triangles; shared borders stay locked
export function simplifyBy({P,I},region,budgets){const R=budgets.map(()=>[]);for(let i=0;i<I.length;i+=3){const r=region(P,I[i]*3);R[r].push(I[i],I[i+1],I[i+2])}const J=[];budgets.forEach((t,r)=>{if(!R[r].length)return;const[a]=M.MeshoptSimplifier.simplify(Uint32Array.from(R[r]),P,3,Math.floor(t)*3,.05,['LockBorder']);for(const x of a)J.push(x)});return compact({P,I:Uint32Array.from(J)})}
