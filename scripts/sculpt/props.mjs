import{raw,soup,simplify,EXTTextureWebP,save,comps,io,compact,normals,F,M,sharp,Document}from'./lib.mjs';import{Grid}from'./sdf.mjs';import fs from'fs';
const OUT=process.argv[2];
const parts=[];
// statues: normalise to height 1, feet at 0, facing +z, AO baked to vertex colour
for(const[name,u,t]of[['arhat_a','dd03a4',1500],['arhat_b','9a2cd9',1700],['arhat_c','8677e5',1900],['lion','8c9cad',3000]]){
 const m=await soup(raw(u));let lo=[1e9,1e9,1e9],hi=[-1e9,-1e9,-1e9];for(let i=0;i<m.P.length;i++){lo[i%3]=Math.min(lo[i%3],m.P[i]);hi[i%3]=Math.max(hi[i%3],m.P[i])}
 const k=1/(hi[1]-lo[1]);for(let i=0;i<m.P.length;i+=3){m.P[i]=(m.P[i]-(lo[0]+hi[0])/2)*k;m.P[i+1]=(m.P[i+1]-lo[1])*k;m.P[i+2]=(m.P[i+2]-(lo[2]+hi[2])/2)*k}
 const g=new Grid([-.75,-.03,-.75],[.75,1.03,.75],.011).fromMesh(m,2);const f=g.f;for(let i=0;i<f.length;i++)f[i]=Math.abs(f[i])-.009; // shell occupancy: works for open scans too
 const NN=normals(m);const key=new Map();for(let i=0;i<m.P.length;i+=3)key.set(m.P[i]+','+m.P[i+1]+','+m.P[i+2],i);
 for(const[nm,cnt]of[[name,t],[name+'_s',420]]){const s=simplify(m,cnt,.5);const N=new Float32Array(s.P.length);for(let i=0;i<N.length;i+=3){const j=key.get(s.P[i]+','+s.P[i+1]+','+s.P[i+2]);N.set(NN.subarray(j,j+3),i)}
 const A=g.ao(s.P,N,.22,64,2.6),C=new Float32Array(s.P.length);A.forEach((a,i)=>{const q=a**1.4;C[i*3]=.22+.78*q;C[i*3+1]=.21+.79*q;C[i*3+2]=.19+.81*q});parts.push({name:nm,P:s.P,I:s.I,N,C,color:[1,1,1],rough:.55})}}
{// ridge dragon: length 1 along +z (head at +z), feet at 0
 const m=await soup(raw('a5ad5e'));const c=comps(m);const J=[];const keep=new Set(c.list.slice(0,8).map(x=>x.r));for(let i=0;i<m.I.length;i+=3)if(keep.has(c.find(m.I[i])))J.push(m.I[i],m.I[i+1],m.I[i+2]);m.I=Uint32Array.from(J);
 const L=c.list[0],k=1/(L.hi[2]-L.lo[2]);for(let i=0;i<m.P.length;i+=3){const t=(m.P[i+2]-(L.lo[2]+L.hi[2])/2)*k,fat=1+1.5*Math.min(1,Math.max(0,(t+.5)*2.2));m.P[i]=m.P[i]*k*fat*1.15+.035*Math.sin(t*15);m.P[i+1]=(m.P[i+1]-L.lo[1])*k*fat*1.15+.1*(t<.33?Math.sin((t+.5)*11.35)**2:Math.sin(.83*11.35)**2)+(t>.3?(t-.3)*.25:0)+(t<-.3?(-.3-t)*.7:0);m.P[i+2]=t}
 const s=simplify(compact(m),1100,.4,['LockBorder'].slice(1));parts.push({name:'ridge_dragon',P:s.P,I:s.I,color:[.93,.72,.27],rough:.35,metal:.3})}
await save(OUT+'/props/linh_ung_statues.glb',parts);
{// bonsai: pot + bark to vertex colour, a third of the leaves enlarged on a small masked texture
 const d=await io.read(raw('f420ea'));const root=d.getRoot();const get=async n=>{const nd=root.listNodes().find(x=>x.getMesh()?.getName().includes(n));const p=nd.getMesh().listPrimitives()[0];const w=nd.getWorldMatrix(),a=p.getAttribute('POSITION'),uv=p.getAttribute('TEXCOORD_0');const P=new Float32Array(a.getCount()*3),U=new Float32Array(a.getCount()*2),v=[];for(let i=0;i<a.getCount();i++){a.getElement(i,v);for(let k=0;k<3;k++)P[i*3+k]=w[k]*v[0]+w[4+k]*v[1]+w[8+k]*v[2]+w[12+k];uv.getElement(i,v);U[i*2]=v[0];U[i*2+1]=v[1]}const im=await sharp(Buffer.from(p.getMaterial().getBaseColorTexture().getImage())).resize(256,256).raw().ensureAlpha().toBuffer();return{P,U,I:Uint32Array.from(p.getIndices().getArray()),im,mat:p.getMaterial()}};
 const pot=await get('Pot'),bark=await get('Bark'),leaf=await get('Leaf');const P=[],C=[],I=[];const lin=x=>(x/255)**2.2;
 for(const[q,t]of[[pot,420],[bark,1100]]){const w=new Map(),W=[],r=[];for(let i=0;i<q.P.length;i+=3){const k=[0,1,2].map(j=>Math.round(q.P[i+j]*2e4)).join();let j=w.get(k);if(j===undefined){j=W.length/3;w.set(k,j);W.push(q.P[i],q.P[i+1],q.P[i+2]);const x=((q.U[i/3*2]%1+1)%1*255)|0,y=((q.U[i/3*2+1]%1+1)%1*255)|0,o=(y*256+x)*4;C.push(lin(q.im[o]),lin(q.im[o+1]),lin(q.im[o+2]))}r.push(j)}
  const base=P.length/3;const[J]=M.MeshoptSimplifier.simplify(q.I.map(i=>r[i]),Float32Array.from(W),3,t*3,.3);P.push(...W);for(const j of J)I.push(base+j)}
 const used=new Map(),P2=[],C2=[];const I2=I.map(i=>{let j=used.get(i);if(j===undefined){j=used.size;used.set(i,j);P2.push(P[i*3],P[i*3+1],P[i*3+2]);C2.push(C[i*3],C[i*3+1],C[i*3+2])}return j});
 let lo=1e9,hi=-1e9;for(const A of[P2,leaf.P])for(let i=1;i<A.length;i+=3){lo=Math.min(lo,A[i]);hi=Math.max(hi,A[i])}const k=1/(hi-lo);const fix=A=>Float32Array.from(A,(v,i)=>i%3==1?(v-lo)*k:v*k);
 // leaf components
 const wl={P:leaf.P,I:leaf.I};const n=leaf.P.length/3,pr=Array.from({length:n},(_,i)=>i);const f=i=>{while(pr[i]!==i)i=pr[i]=pr[pr[i]];return i};for(let i=0;i<leaf.I.length;i+=3){pr[f(leaf.I[i+1])]=f(leaf.I[i]);pr[f(leaf.I[i+2])]=f(leaf.I[i])}
 const G=new Map();for(let i=0;i<leaf.I.length;i+=3){const r=f(leaf.I[i]);(G.get(r)??G.set(r,[]).get(r)).push(leaf.I[i],leaf.I[i+1],leaf.I[i+2])}
 console.log('leaf comps',G.size,'tris each',[...G.values()][0].length/3);const LP=[],LU=[],LI=[],LN=[];let c=0;
 for(const T of G.values()){if((c++*0.618)%1>.42)continue;const vs=[...new Set(T)];const m=[0,1,2].map(a=>vs.reduce((s,v)=>s+leaf.P[v*3+a],0)/vs.length);const b=LP.length/3,mp=new Map(vs.map((v,i)=>[v,b+i]));for(const v of vs){for(let a=0;a<3;a++)LP.push(m[a]+(leaf.P[v*3+a]-m[a])*1.55);LU.push(leaf.U[v*2],leaf.U[v*2+1])}
  // drop inner detail of each card with the simplifier
  const loc=Float32Array.from(LP.slice(b*3)),li=Uint32Array.from(T.map(v=>mp.get(v)-b));const[J]=M.MeshoptSimplifier.simplify(li,loc,3,Math.min(li.length,24),1);for(const j of J)LI.push(b+j)}
 for(let i=0;i<LP.length;i+=3){const x=LP[i]*k,y=(LP[i+1]-lo)*k-.6,z=LP[i+2]*k,l=Math.hypot(x,y+.35,z);LN.push(x/l,(y+.35)/l,z/l)}
 const doc=new Document(),b=doc.createBuffer(),sc=doc.createScene();const acc=(t,a)=>doc.createAccessor().setType(t).setArray(a).setBuffer(b);
 const lt=doc.createTexture('leaf').setMimeType('image/webp').setImage(await sharp(Buffer.from(leaf.mat.getBaseColorTexture().getImage())).resize(256,256).webp({quality:80,alphaQuality:90}).toBuffer());
 doc.createExtension(EXTTextureWebP).setRequired(true);
 const bp={P:fix(P2),I:Uint32Array.from(I2)};sc.addChild(doc.createNode('bonsai_wood').setMesh(doc.createMesh('bonsai_wood').addPrimitive(doc.createPrimitive().setIndices(acc('SCALAR',bp.I)).setAttribute('POSITION',acc('VEC3',bp.P)).setAttribute('NORMAL',acc('VEC3',normals(bp))).setAttribute('COLOR_0',acc('VEC3',Float32Array.from(C2))).setMaterial(doc.createMaterial('bonsai_wood').setRoughnessFactor(.8).setMetallicFactor(0)))));
 sc.addChild(doc.createNode('bonsai_leaf').setMesh(doc.createMesh('bonsai_leaf').addPrimitive(doc.createPrimitive().setIndices(acc('SCALAR',Uint32Array.from(LI))).setAttribute('POSITION',acc('VEC3',fix(LP))).setAttribute('NORMAL',acc('VEC3',Float32Array.from(LN))).setAttribute('TEXCOORD_0',acc('VEC2',Float32Array.from(LU))).setMaterial(doc.createMaterial('bonsai_leaf').setBaseColorTexture(lt).setAlphaMode('MASK').setAlphaCutoff(.4).setDoubleSided(true).setRoughnessFactor(.7).setMetallicFactor(0)))));
 await doc.transform(F.prune({keepExtras:false}),F.meshopt({encoder:M.MeshoptEncoder,level:'medium',quantizePosition:12}));const file=OUT+'/props/bonsai.glb';await io.write(file,doc);console.log(file,fs.statSync(file).size>>10,'KB wood',I2.length/3,'leaf',LI.length/3)}
