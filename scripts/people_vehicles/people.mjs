import { MODELS, RAW } from './env.mjs';
import {parse,THREE} from './fbx.mjs';import {tgaSharp} from './tga.mjs';import * as L from './lib.mjs';import fs from 'fs';const {sharp}=L;
const R=RAW+'',OUT=process.env.OUT||MODELS+'people/';fs.mkdirSync(OUT,{recursive:true});
const S=.01;const V=THREE.Vector3;
const CAST=[['m_polo','Male_Adult_01',{full:7400,W:1024,q:84}],['m_track','Male_Adult_10',{}],['m_tee','Male_Adult_09',{}],['m_office','Business_Male_06',{}],['f_hoodie','Female_Adult_12',{}],['f_top','Female_Adult_03',{}],['f_jacket','Female_Adult_05',{noTint:1}],['f_aodai','Medical_Female_01',{dress:1}]];
const keep=n=>!/Lip|Caninus|Eye|Mouth|Cheek|brow|Nose|Jaw|Tongue|Masse|Finger\d2$/i.test(n);
const only=process.argv[2];
function skeleton(g){const bones=[];g.updateMatrixWorld(true);g.traverse(o=>o.isBone&&keep(o.name)&&bones.push(o));return bones}
const up=(b,set)=>{while(b&&!set.has(b.name))b=b.parent;return b};
function makeSkel(doc,buf,bones){const nodes=new Map();for(const b of bones){const n=doc.createNode(b.name).setTranslation(b.position.toArray().map(x=>x*S)).setRotation(b.quaternion.toArray());nodes.set(b.name,n);if(b.parent&&nodes.has(b.parent.name))nodes.get(b.parent.name).addChild(n)}return nodes}
for(const [name,src,o] of CAST){if(only&&only!==name&&only!=='all')continue;if(only==='anims')break;
 const g=parse(R+`rb/${src}/${src}.fbx`);const bones=skeleton(g),set=new Map(bones.map((b,i)=>[b.name,i]));let m;g.traverse(x=>x.isSkinnedMesh&&(m=x));
 const G=m.geometry,P=G.attributes.position,N=G.attributes.normal,U=G.attributes.uv,SI=G.attributes.skinIndex,SW=G.attributes.skinWeight;const mats=[].concat(m.material).map(x=>x.name.split('_').pop());
 const W=o.W||768,k=W/1024,H=640*k;const rect={body:[0,0,640*k,640*k],head:[640*k,0,384*k,384*k],opacity:[640*k,384*k,384*k,256*k]};const mi=new Uint8Array(P.count);for(const gr of G.groups)for(let i=gr.start;i<gr.start+gr.count;i++)mi[i]=gr.materialIndex;
 const tf={};for(const t of ['body','head','opacity']){const f=fs.readdirSync(R+'rb/'+src).find(x=>x.endsWith(t+'_color.tga'));if(f)tf[t]=R+`rb/${src}/`+f}
 // body: classify skin -> alpha marks tintable cloth
 const bs=640*k;const br=await(await tgaSharp(tf.body)).resize(bs,bs).removeAlpha().raw().toBuffer();if(name==='m_tee')wipe(br,bs);const mask=Buffer.alloc(bs*bs);const lum={1:[0,0],2:[0,0]};
 for(let i=0;i<bs*bs;i++){const r=br[i*3]/255,gg=br[i*3+1]/255,b=br[i*3+2]/255,mx=Math.max(r,gg,b),mn=Math.min(r,gg,b),d=mx-mn,s=mx?d/mx:0,h=d?(mx===r?((gg-b)/d+6)%6:mx===gg?(b-r)/d+2:(r-gg)/d+4)*60:0;const skin=(h<38||h>350)&&s>.22&&s<.68&&mx>.5&&r>gg&&gg>=b*.95&&!o.noTint;mask[i]=skin?0:255}
 let mk=await sharp(mask,{raw:{width:bs,height:bs,channels:1}}).median(5).blur(1).raw().toColourspace('b-w').toBuffer();
 const alpha=Buffer.alloc(bs*bs);for(let i=0;i<bs*bs;i++)alpha[i]=o.noTint||o.dress?255:255-Math.round(mk[i]*.35);
 const comp=[{input:await sharp(br,{raw:{width:bs,height:bs,channels:3}}).joinChannel(alpha,{raw:{width:bs,height:bs,channels:1}}).png().toBuffer(),left:0,top:0}];
 comp.push({input:await(await tgaSharp(tf.head)).resize(rect.head[2],rect.head[3]).removeAlpha().ensureAlpha(1).png().toBuffer(),left:rect.head[0],top:0});
 if(tf.opacity){const os=await(await tgaSharp(tf.opacity)).resize(rect.opacity[2],rect.opacity[3],{fit:'fill'}).ensureAlpha().raw().toBuffer();for(let i=3;i<os.length;i+=4)os[i]=Math.min(255,os[i]*1.6);comp.push({input:await sharp(os,{raw:{width:rect.opacity[2],height:rect.opacity[3],channels:4}}).png().toBuffer(),left:rect.opacity[0],top:rect.opacity[1]})}
 let TW=W,TH=H;
 const n=P.count,a={POSITION:{s:3,d:new Float32Array(n*3)},NORMAL:{s:3,d:new Float32Array(n*3)},TEXCOORD_0:{s:2,d:new Float32Array(n*2)},JOINTS_0:{s:4,d:new Float32Array(n*4)},WEIGHTS_0:{s:4,d:new Float32Array(n*4)},_AP:{s:4,d:new Float32Array(n*4)}};
 const nm=new THREE.Matrix3().getNormalMatrix(m.matrixWorld),v=new V();const sb=m.skeleton.bones;const J=sb.map(b=>{const u=up(b,set);return u?set.get(u.name):0});
 const reg=b=>/Thigh|Calf|Pelvis|Bip01$/.test(b)?2:/Foot|Toe/.test(b)?0:/Head|Hand|Finger/.test(b)?0:1;
 if(o.dress)TH=H+512*k*1.5;
 for(let i=0;i<n;i++){v.fromBufferAttribute(P,i).applyMatrix4(m.matrixWorld).multiplyScalar(S);v.toArray(a.POSITION.d,i*3);v.fromBufferAttribute(N,i).applyMatrix3(nm).normalize().toArray(a.NORMAL.d,i*3);
  const t=mats[mi[i]],r=rect[t];a.TEXCOORD_0.d[i*2]=(r[0]+1+Math.min(1,Math.max(0,U.getX(i)))*(r[2]-2))/TW;a.TEXCOORD_0.d[i*2+1]=(r[1]+1+(1-Math.min(1,Math.max(0,U.getY(i))))*(r[3]-2))/TH;
  const acc=new Map();for(let j=0;j<4;j++){const w=SW.getComponent(i,j);if(w>0){const q=J[SI.getComponent(i,j)];acc.set(q,(acc.get(q)||0)+w)}}const e=[...acc].sort((x,y)=>y[1]-x[1]).slice(0,4),tw=e.reduce((s,x)=>s+x[1],0)||1;e.forEach(([q,w],j)=>{a.JOINTS_0.d[i*4+j]=q;a.WEIGHTS_0.d[i*4+j]=w/tw});
  const rg=t==='body'&&e.length?reg(bones[e[0][0]].name):0;a._AP.d[i*4]=rg/8;
 }
 let geo=L.weldG({n,a,idx:null},{POSITION:2e4,NORMAL:50,TEXCOORD_0:4e3,JOINTS_0:1,WEIGHTS_0:100,_AP:8});
 if(o.dress){const D=await dress(geo,bones,{W,H,TH,k});geo=D.geo;comp.push({input:D.png,left:0,top:H})}
 const AH=Math.round(TH);const atlas=Buffer.alloc(TW*AH*4);for(let i=0;i<TW*AH;i++)atlas.set([60,50,45,255],i*4);for(const c of comp){const {data,info}=await sharp(c.input).ensureAlpha().raw().toBuffer({resolveWithObject:true});const x0=Math.round(c.left),y0=Math.round(c.top);for(let y=0;y<info.height&&y+y0<AH;y++)data.copy(atlas,((y+y0)*TW+x0)*4,y*info.width*4,(y*info.width+Math.min(info.width,TW-x0))*4)}
 // mean luminance per region
 const px=(u,w)=>(Math.min(Math.round(TH)-1,Math.floor(w*TH))*TW+Math.min(TW-1,Math.floor(u*TW)))*4;const lm={1:[0,0],2:[0,0]};for(let i=0;i<geo.n;i++){const r=Math.round(geo.a._AP.d[i*4]*8);if(!r)continue;const p=px(geo.a.TEXCOORD_0.d[i*2],geo.a.TEXCOORD_0.d[i*2+1]);if(atlas[p+3]>200)continue;const c=[0,1,2].map(j=>Math.pow(atlas[p+j]/255,2.2));lm[r][0]+=c[0]*.2126+c[1]*.7152+c[2]*.0722;lm[r][1]++}
 const extras={lum:[lm[1][1]?+(lm[1][0]/lm[1][1]).toFixed(4):.5,lm[2][1]?+(lm[2][0]/lm[2][1]).toFixed(4):.5]};
 const webp=await sharp(atlas,{raw:{width:TW,height:Math.round(TH),channels:4}}).webp({quality:o.q||80,alphaQuality:60,effort:6}).toBuffer();
 const doc=new L.Document(),buf=doc.createBuffer();doc.createExtension(L.EXTTextureWebP).setRequired(true);const nodes=makeSkel(doc,buf,bones);
 const tex=doc.createTexture(name).setMimeType('image/webp').setImage(webp);const mat=doc.createMaterial('person').setBaseColorTexture(tex).setAlphaMode('MASK').setAlphaCutoff(.4).setRoughnessFactor(.78).setMetallicFactor(0).setExtras(extras);
 const sk=doc.createSkin();bones.forEach(b=>sk.addJoint(nodes.get(b.name)));const im=new Float32Array(bones.length*16);bones.forEach((b,i)=>{const M=b.matrixWorld.clone();const p=new V(),q=new THREE.Quaternion(),s=new V();M.decompose(p,q,s);new THREE.Matrix4().compose(p.multiplyScalar(S),q,new V(1,1,1)).invert().toArray(im,i*16)});sk.setInverseBindMatrices(doc.createAccessor().setType('MAT4').setArray(im).setBuffer(buf));
 const root=doc.createNode(name);root.addChild(nodes.get(bones[0].name));const at=[['NORMAL',.35],['TEXCOORD_0',1.2]];
 const lods={LOD0:L.simp(geo,o.full||3300,{attrs:at}),LOD1:L.simp(geo,650,{attrs:[['NORMAL',.15],['TEXCOORD_0',.5]],flags:['Permissive']})};if(o.full)lods.LOD0=geo,lods.LODM=L.simp(geo,3300,{attrs:at});
 for(const l in lods)root.addChild(doc.createNode(l).setMesh(doc.createMesh(l).addPrimitive(L.prim(doc,buf,lods[l],mat))).setSkin(sk));
 doc.createScene().addChild(root);await L.save(doc,OUT+name+'.glb');console.log(' lum',extras.lum.join(),'webp',(webp.length/1024).toFixed(0),'bones',bones.length)}

// removes the printed cartoon on the T-shirt: replaces it with fabric mirrored from the plain side of the panel
function wipe(b,n){const c0=Buffer.from(b);const x0=.42,x1=.66,y0=.56,y1=.80;const ss=THREE.MathUtils.smoothstep;for(let y=Math.floor(y0*n);y<y1*n;y++)for(let x=Math.floor(x0*n);x<x1*n;x++){const u=x/n,v=y/n,w=ss(u,x0,x0+.03)*(1-ss(u,x1-.03,x1))*ss(v,y0,y0+.03)*(1-ss(v,y1-.03,y1));const sy=Math.floor((.30-(v-y0)*.55)*n),q=(sy*n+x)*3,d=(y*n+x)*3;for(let j=0;j<3;j++)b[d+j]=c0[d+j]*(1-w)+c0[q+j]*w}}
async function dress(geo,bones,{W,H,TH,k}){
 const d=await L.io.read(R+'glb/a688cd1e486c422d8f00276c66a255c8/m.glb');const bi=n=>bones.findIndex(b=>b.name==='Bip01_'+n);
 // pose arms down to match the sleeves
 const wp=n=>bones[bi(n)].getWorldPosition(new V()).multiplyScalar(S);const ang=-13*Math.PI/180;
 const restW=bones.map(b=>b.matrixWorld.clone());const inA=(b,s)=>{while(b){if(b.name===`Bip01_${s}_UpperArm`)return true;b=b.parent}return false};
 const MT=bones.map(b=>{for(const [s,sg] of [['L',1],['R',-1]])if(inA(b,s)){const c=wp(s+'_UpperArm');return new THREE.Matrix4().makeTranslation(c.x,c.y,c.z).multiply(new THREE.Matrix4().makeRotationZ(ang*sg)).multiply(new THREE.Matrix4().makeTranslation(-c.x,-c.y,-c.z))}return new THREE.Matrix4()});
 const v=new V(),t=new V(),PP=new Float32Array(geo.n*3);const blend=(w,j,M=MT)=>{const e=new Float32Array(16);for(let q=0;q<4;q++)if(w[q])for(let z=0;z<16;z++)e[z]+=w[q]*M[j[q]].elements[z];return new THREE.Matrix4().fromArray(e)};
 const A=geo.a;for(let i=0;i<geo.n;i++){v.fromArray(A.POSITION.d,i*3).applyMatrix4(blend(A.WEIGHTS_0.d.subarray(i*4,i*4+4),A.JOINTS_0.d.subarray(i*4,i*4+4))).toArray(PP,i*3)}
 const cand=[];for(let i=0;i<geo.n;i++){const b=bones[A.JOINTS_0.d[i*4]].name;if(!/Head|Hand|Finger|Foot|Toe/.test(b)||(/Hand/.test(b)))cand.push(i)}
 const cell=.04,gridm=new Map();const ck=(x,y,z)=>`${Math.floor(x/cell)},${Math.floor(y/cell)},${Math.floor(z/cell)}`;for(const i of cand){const q=ck(PP[i*3],PP[i*3+1],PP[i*3+2]);(gridm.get(q)??gridm.set(q,[]).get(q)).push(i)}
 const near=(x,y,z)=>{const out=[];for(let r=1;r<7&&out.length<4;r++){out.length=0;for(let a=-r;a<=r;a++)for(let b=-r;b<=r;b++)for(let c=-r;c<=r;c++){const l=gridm.get(ck(x+a*cell,y+b*cell,z+c*cell));if(l)for(const i of l)out.push([Math.hypot(PP[i*3]-x,PP[i*3+1]-y,PP[i*3+2]-z),i])}}return out.sort((p,q)=>p[0]-q[0]).slice(0,4)};
 const tex=d.getRoot().listTextures()[0];const src=[];let img=null;
 const parts=[];for(const nd of d.getRoot().listNodes()){const me=nd.getMesh();if(!me)continue;const M=new THREE.Matrix4().fromArray(nd.getWorldMatrix());for(const p of me.listPrimitives()){img??=p.getMaterial().getBaseColorTexture();const Po=p.getAttribute('POSITION'),No=p.getAttribute('NORMAL'),Uo=p.getAttribute('TEXCOORD_0'),n=Po.getCount();const g={n,idx:Uint32Array.from(p.getIndices().getArray()),a:{POSITION:{s:3,d:new Float32Array(n*3)},NORMAL:{s:3,d:new Float32Array(n*3)},TEXCOORD_0:{s:2,d:new Float32Array(n*2)}}};const e=[];for(let i=0;i<n;i++){Po.getElement(i,e);v.fromArray(e).applyMatrix4(M).toArray(g.a.POSITION.d,i*3);No.getElement(i,e);v.fromArray(e).transformDirection(M).toArray(g.a.NORMAL.d,i*3);Uo.getElement(i,e);g.a.TEXCOORD_0.d[i*2]=e[0];g.a.TEXCOORD_0.d[i*2+1]=e[1]}parts.push(g)}}
 let dg=L.concat(parts);dg=L.simp(L.weldG(dg,{POSITION:3e3,NORMAL:20,TEXCOORD_0:2e3}),4200,{attrs:[['NORMAL',.3],['TEXCOORD_0',.8]]});
 const D=Math.round(512*k*1.5);const im=await sharp(Buffer.from(img.getImage())).resize(D,D).removeAlpha().raw().toBuffer();
 const n=dg.n;dg.a.JOINTS_0={s:4,d:new Float32Array(n*4)};dg.a.WEIGHTS_0={s:4,d:new Float32Array(n*4)};dg.a._AP={s:4,d:new Float32Array(n*4)};
 const s=.955,oy=.79,oz=-.045,ss=THREE.MathUtils.smoothstep;const JT={LT:bi('L_Thigh'),RT:bi('R_Thigh'),LC:bi('L_Calf'),RC:bi('R_Calf'),P:bi('Pelvis')};
 for(let i=0;i<n;i++){const p=dg.a.POSITION.d;const x=p[i*3]*1.02,y=p[i*3+1]*s+oy,z=p[i*3+2]*.98+oz-.02*ss(y,1.25,1.5);const u=dg.a.TEXCOORD_0.d[i*2],w=dg.a.TEXCOORD_0.d[i*2+1];const q=(Math.min(D-1,Math.floor((w%1)*D))*D+Math.min(D-1,Math.floor((u%1)*D)))*3;let X=x,Z=z;const pants=y<.98&&im[q]+im[q+1]+im[q+2]<150&&Math.max(im[q],im[q+1],im[q+2])<70;
  if(y<.95){const t=ss(-y,-.95,-.8);if(pants){const lx=(x>0?1:-1)*.105,lz=y>.5?-.03:-.05;X=lx+(x-lx)*(1-.22*t);Z=lz+(z-lz)*(1-.3*t)}else{Z=z+(z>-.03?1:-1)*.022*t;X=x*(1+.06*t)}}else if(y>1.40&&Math.abs(x)<.12){const t=ss(y,1.40,1.47);X=x*(1+.12*t);Z=-.055+(z+.055)*(1+.12*t)}
  let W4=new Map();if(y<.93){const l=pants?(x>0?1:0):ss(x,-.09,.09);const th=ss(-y,-.93,-.78),ca=ss(-y,-.56,-.42)*(pants?1:.75);const ad=(j,w)=>w>.001&&W4.set(j,(W4.get(j)||0)+w);ad(JT.P,1-th);ad(JT.LT,l*th*(1-ca));ad(JT.RT,(1-l)*th*(1-ca));ad(JT.LC,l*th*ca);ad(JT.RC,(1-l)*th*ca)}
  else for(const [ds,c] of near(x,y,z)){const f=1/(ds+.004);for(let j=0;j<4;j++){const w=A.WEIGHTS_0.d[c*4+j];if(w)W4.set(A.JOINTS_0.d[c*4+j],(W4.get(A.JOINTS_0.d[c*4+j])||0)+w*f)}}
  const e=[...W4].sort((a,b)=>b[1]-a[1]).slice(0,4),tw=e.reduce((a,b)=>a+b[1],0);e.forEach(([j,w],c)=>{dg.a.JOINTS_0.d[i*4+c]=j;dg.a.WEIGHTS_0.d[i*4+c]=w/tw});
  // unpose to bind
  const inv=blend(dg.a.WEIGHTS_0.d.subarray(i*4,i*4+4),dg.a.JOINTS_0.d.subarray(i*4,i*4+4)).invert();v.set(X,y,Z).applyMatrix4(inv).toArray(p,i*3);v.fromArray(dg.a.NORMAL.d,i*3).transformDirection(inv).toArray(dg.a.NORMAL.d,i*3);
  dg.a._AP.d[i*4]=(pants?2:1)/8;dg.a.TEXCOORD_0.d[i*2]=((u%1)*(D-2)+1)/W;dg.a.TEXCOORD_0.d[i*2+1]=(H+1+(w%1)*(D-2))/TH}
 const I=[];const cov=i=>{const b=bones[A.JOINTS_0.d[i*4]].name;const isBody=A.TEXCOORD_0.d[i*2]*W<640*k&&A.TEXCOORD_0.d[i*2+1]*TH<640*k;if(/Forearm/.test(b)){const h=wp(b.includes('_L_')?'L_Hand':'R_Hand');if(Math.hypot(...[0,1,2].map(j=>A.POSITION.d[i*3+j]-h.getComponent(j)))<.09)return false}return isBody&&!/Hand|Finger|Foot|Toe|Head/.test(b)};for(let t=0;t<geo.idx.length;t+=3){const f=[geo.idx[t],geo.idx[t+1],geo.idx[t+2]];if(!f.every(cov))I.push(...f)}
 const rest=L.compact({...geo,idx:Uint32Array.from(I)});
 for(let i=0;i<rest.n;i++)rest.a._AP.d[i*4]=0;
 const al=Buffer.alloc(D*D,166);return {geo:L.concat([rest,dg]),png:await sharp(im,{raw:{width:D,height:D,channels:3}}).joinChannel(al,{raw:{width:D,height:D,channels:1}}).png().toBuffer()}}

if(!only||only==='anims'||only==='all'){
 const ref=parse(R+'rb/Male_Adult_01/Male_Adult_01.fbx'),bones=skeleton(ref);const doc=new L.Document(),buf=doc.createBuffer();const nodes=makeSkel(doc,buf,bones);const root=doc.createNode('rig').addChild(nodes.get('Bip01'));doc.createScene().addChild(root);
 const C=[['m_walk','m_walk_neutral'],['f_walk','f_walk_neutral'],['m_run','m_run_slow_01'],['m_sprint','m_run_neutral'],['m_idle','m_idle_neutral_01',4],['f_idle','f_idle_neutral_01',4],['m_sit','m_sit_chair_breathe_01',3],['m_phone','m_cell_phone_textmessage',4]];
 for(const [n,f,max] of C){const g=parse(R+`rbanim/${f}.fbx`),c=g.animations[0],mx=new THREE.AnimationMixer(g);mx.clipAction(c).play();const dur=Math.min(max||99,c.duration),fps=max?6:20,K=Math.round(dur*fps),T=new Float32Array(K+1);const an=doc.createAnimation(n);const bs=bones.map(b=>g.getObjectByName(b.name));const Q=bones.map(()=>new Float32Array((K+1)*4)),Pz=new Float32Array((K+1)*3);let p0,p1;
  mx.setTime(0);const z0=bs[0].position.clone();mx.setTime(c.duration*.999);const z1=bs[0].position.clone();const h0=bones[0].position.y||89.5;
  for(let i=0;i<=K;i++){const t=T[i]=i/K*dur;mx.setTime(Math.min(t,c.duration*.9995));const f=max?0:i/K;Pz.set([(bs[0].position.x-z0.x-(z1.x-z0.x)*f)*S,(bs[0].position.y)*S,(bs[0].position.z-z0.z-(z1.z-z0.z)*f)*S],i*3);bs.forEach((b,j)=>{const q=b.quaternion;let w=(max&&i/K>.75)?(i/K-.75)*4:0;const o=Q[j];const r=q.clone();if(w)r.slerp(new THREE.Quaternion(o[0],o[1],o[2],o[3]),w);if(i&&(r.x*o[i*4-4]+r.y*o[i*4-3]+r.z*o[i*4-2]+r.w*o[i*4-1])<0)r.set(-r.x,-r.y,-r.z,-r.w);r.toArray(o,i*4)})}
  if(n==='m_walk')console.log('root pos sample',[...Pz.slice(0,6)].map(x=>x.toFixed(3)).join(),'axis',z0.toArray().map(x=>x.toFixed(1)).join(),z1.toArray().map(x=>x.toFixed(1)).join());
  const ta=doc.createAccessor().setType('SCALAR').setArray(T).setBuffer(buf);const ch=(nd,path,type,arr)=>{const s=doc.createAnimationSampler().setInput(ta).setOutput(doc.createAccessor().setType(type).setArray(arr).setBuffer(buf));an.addSampler(s).addChannel(doc.createAnimationChannel().setTargetNode(nd).setTargetPath(path).setSampler(s))};
  bones.forEach((b,j)=>ch(nodes.get(b.name),'rotation','VEC4',Q[j]));ch(nodes.get('Bip01'),'translation','VEC3',Pz);
 }
 await doc.transform(L.F.resample({tolerance:.0015}));await L.save(doc,OUT+'anims.glb')}
