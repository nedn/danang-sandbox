import{raw,soup,simplify,simplifyBy,normals,save,comps}from'./lib.mjs';import{Grid,sm,smax,cap,ell,chain}from'./sdf.mjs';
const out=process.argv[2],test=process.argv[3];
let m=await soup(raw('4b0410'));const n=m.P.length/3;
// --- 1. melt the drip-shaped blobs off the robe: small isolated bumps standing proud of the smoothed surface
const nb=Array.from({length:n},()=>[]);for(let i=0;i<m.I.length;i+=3){const[a,b,c]=[m.I[i],m.I[i+1],m.I[i+2]];nb[a].push(b);nb[b].push(c);nb[c].push(a)}
const P=m.P,S=P.slice();for(let it=0;it<160;it++){const lam=it%2?-.53:.5;const T=S.slice();for(let v=0;v<n;v++){let x=0,y=0,z=0;for(const u of nb[v]){x+=T[u*3];y+=T[u*3+1];z+=T[u*3+2]}const k=nb[v].length;if(!k)continue;S[v*3]+=lam*(x/k-T[v*3]);S[v*3+1]+=lam*(y/k-T[v*3+1]);S[v*3+2]+=lam*(z/k-T[v*3+2])}}
// heavier plain blur as the reference
const R=P.slice();for(let it=0;it<220;it++){const T=R.slice();for(let v=0;v<n;v++){let x=0,y=0,z=0;for(const u of nb[v]){x+=T[u*3];y+=T[u*3+1];z+=T[u*3+2]}const k=nb[v].length;if(!k)continue;R[v*3]=x/k;R[v*3+1]=y/k;R[v*3+2]=z/k}}
const N=normals({P:R,I:m.I});const d=new Float32Array(n);for(let v=0;v<n;v++)d[v]=(P[v*3]-R[v*3])*N[v*3]+(P[v*3+1]-R[v*3+1])*N[v*3+1]+(P[v*3+2]-R[v*3+2])*N[v*3+2];
let blobs=0;const free=new Uint8Array(n);for(const[TH,H,WD,G]of[[2.2,66,50,7],[4,66,46,10],[6.5,60,42,13]]){const lab=new Int32Array(n).fill(-1);
for(let v=0;v<n;v++){if(lab[v]>=0||d[v]<TH||P[v*3+1]>455||P[v*3+1]<-560)continue;const q=[v];lab[v]=v;let lo=[1e9,1e9,1e9],hi=[-1e9,-1e9,-1e9];for(let i=0;i<q.length;i++){const u=q[i];for(let a=0;a<3;a++){lo[a]=Math.min(lo[a],P[u*3+a]);hi[a]=Math.max(hi[a],P[u*3+a])}for(const w of nb[u])if(lab[w]<0&&d[w]>=TH){lab[w]=v;q.push(w)}}
 const s=hi.map((h,i)=>h-lo[i]);if(!free[v]&&q.length>40&&s[1]<H&&Math.hypot(s[0],s[2])<WD&&!(Math.abs((lo[0]+hi[0])/2-25)<58&&lo[1]>262&&lo[2]>40)){blobs++;let ring=q;for(const u of q)free[u]=1;for(let g=0;g<G;g++){const nx=[];for(const u of ring)for(const w of nb[u])if(!free[w]){free[w]=1;nx.push(w)}ring=nx}}}}
console.log('blobs',blobs);
for(let it=0;it<700;it++)for(let v=0;v<n;v++)if(free[v]){let x=0,y=0,z=0;const k=nb[v].length;for(const u of nb[v]){x+=P[u*3];y+=P[u*3+1];z+=P[u*3+2]}P[v*3]=x/k;P[v*3+1]=y/k;P[v*3+2]=z/k}
// --- 2. voxelise, cut the scroll away, sculpt the raised right hand, the vase and the left hand
const g=new Grid([-215,-626,-182],[222,832,205],test?3:1.9).fromMesh(m);
const cl=(x,a,b)=>Math.max(a,Math.min(b,x));
g.edit([-50,75,60],[100,262,200],(x,y,z,d)=>{const box=Math.max(Math.abs(x-22)-62,Math.abs(y-165)-76,107-z);return smax(d,-box,14)});
// lower robe panel behind the vase, so the cut reads as folds
g.edit([-75,60,40],[120,300,150],(x,y,z,d)=>{const e=Math.hypot(Math.max(0,Math.abs(x-22)-40)/34,Math.max(0,Math.abs(y-190)-40)/52);const f=104-46*e*e+4.5*Math.sin(x*.21+.6*Math.sin(y*.02))+2*Math.sin(x*.47+1);const s=Math.max(z-f,Math.abs(x-22)-74,Math.abs(y-185)-95,50-z);return sm(d,s,16)});
const rot=(v,ax,a)=>{const c=Math.cos(a),s=Math.sin(a),[x,y,z]=v;return ax==='x'?[x,c*y-s*z,s*y+c*z]:ax==='y'?[c*x+s*z,y,-s*x+c*z]:[c*x-s*y,s*x+c*y,z]};
// hand in local units: palm centre origin, +y fingers, +z palm side, +x thumb side
const T=[[14,2,2],[27,12,8],[31,27,15],[25,41,19]];// thumb
const fingers=[
 {p:[[17,24,0],[21,44,4],[24,53,14],[24,45,22]],r:[7.2,6.6,5.8,5]},// index bends to meet the thumb
 {p:[[5.5,27,0],[7,52,1],[8,74,3],[8,92,8]],r:[7.4,6.9,6,4.8]},
 {p:[[-6,25,0],[-7,49,2],[-7.5,69,7],[-7,85,15]],r:[7.1,6.6,5.7,4.6]},
 {p:[[-17,20,0],[-20,38,3],[-22,54,9],[-22,66,17]],r:[6.4,5.8,5,4]}];
const hand=(x,y,z)=>{const p=[x,y,z];let d=ell(p,[0,2,-1],[24,33,11.5]);d=sm(d,ell(p,[13,-6,4],[12,20,9]),8);d=sm(d,ell(p,[-13,-8,3],[9,20,8]),8);d=sm(d,cap(p,[0,-18,-1],[0,-62,-3],15,16),12);d=smax(d,-ell(p,[0,6,15],[13,16,7]),6);for(const f of fingers)d=sm(d,chain(p,f.p,f.r,2),3.2);return sm(d,chain(p,T,[9.5,7.8,6.6,5.2],2),5)};
// right hand (statue's right = -x), palm to the front
const H=[-88,392,148],W=[-91,336,143];const HS=1.12;
const toH=(x,y,z)=>{let v=[x-H[0],y-H[1],z-H[2]];v=rot(v,'z',.10);v=rot(v,'x',.16);v=rot(v,'y',-.22);return v.map(q=>q/HS)};
const E=[-142,214,50];
g.edit([-212,40,-20],[-10,520,204],(x,y,z,d)=>{const p=[x,y,z];
 // upper sleeve + forearm
 const L=[W[0]-E[0],W[1]-E[1],W[2]-E[2]],len=Math.hypot(...L),u=L.map(q=>q/len);const q=[x-E[0],y-E[1],z-E[2]];const t=q[0]*u[0]+q[1]*u[1]+q[2]*u[2];const tt=cl(t/len,0,1);
 let ax=[q[0]-tt*len*u[0],q[1]-tt*len*u[1],q[2]-tt*len*u[2]];const ang=Math.atan2(ax[0],ax[1]*.7-ax[2]*.7);
 let a=cap(p,E,[W[0]-4,W[1]+2,W[2]-2],50,35)-2.6*Math.sin(t*.16+2.2*Math.sin(ang*2))*(.35+.65*tt)-1.4*Math.sin(ang*7+t*.05);
 a=smax(a,t-len+2,5);
 a=smax(a,-cap(p,[W[0]-u[0]*30,W[1]-u[1]*30,W[2]-u[2]*30],[W[0]+u[0]*60,W[1]+u[1]*60,W[2]+u[2]*60],22,31),4);
 // hanging sleeve: folded cloth in the vertical plane of the forearm
 const hx=u[0]/Math.hypot(u[0],u[2]),hz=u[2]/Math.hypot(u[0],u[2]);const s=q[0]*hx+q[2]*hz,o=-q[0]*hz+q[2]*hx,top=E[1]+s*(L[1]/Math.hypot(L[0],L[2]));
 const bot=118+26*Math.cos((s-60)*.034)*0+.0045*(s-40)*(s-40)*1.6+5*Math.sin(s*.16);const drop=cl((top-y)/160,0,1);
 let c=Math.max(Math.abs(o-3-6*Math.sin(s*.105+drop*1.4)*drop-2.5*Math.sin(s*.24+1)*drop)-(15-6*drop),s-108-7*Math.sin(y*.05),-s-22,y-top,bot-y);
 c-=2.5;a=sm(a,c,15);
 const h=hand(...toH(x,y,z))*HS;return Math.min(sm(d,a,13),h)});
// vase (bình cam lồ) held in the left hand
const VS=1.18,V=[22,92,140];const prof=[[0,19],[6,21],[10,17],[16,20],[40,33],[62,36],[82,30],[98,16],[112,10.5],[132,10],[142,14],[150,20],[154,20.5]];
const vr=y=>{if(y<=0)return prof[0][1];for(let i=0;i+1<prof.length;i++)if(y<=prof[i+1][0]){let t=(y-prof[i][0])/(prof[i+1][0]-prof[i][0]);t=t*t*(3-2*t);return prof[i][1]+(prof[i+1][1]-prof[i][1])*t}return prof.at(-1)[1]};
g.edit([-45,70,60],[215,310,205],(x,y,z,d)=>{const lx=(x-V[0]-(y-V[1])*-.05)/VS,lz=(z-V[2]-(y-V[1])*.03)/VS,ly=(y-V[1])/VS;const r=Math.hypot(lx,lz);let v=Math.max((r-vr(ly))*.82,-ly,ly-154);v=smax(v,-Math.max(r-7.5,146-ly),2);
 // left hand: back of the hand on the +x side, fingers wrapped round the shoulder of the vase
 const p=[lx,ly,lz];let h=ell(p,[43,84,2],[17,24,22]);h=sm(h,cap(p,[48,84,-4],[78,96,-34],18,23),14);
 for(let i=0;i<4;i++){const yy=104-i*13.5,rr=Math.max(vr(yy),16)+3.5,b=[.18,.75,1.3,1.75-(i==3?.25:0)];h=sm(h,chain(p,b.map((a,j)=>[Math.cos(a)*(rr+(j?1:7)),yy-j*2.5,Math.sin(a)*(rr+(j?1:5))]),[8,7.4,6.6,5.4],3),3)}
 h=sm(h,chain(p,[[40,100,-6],[26,114,-12],[8,119,-9]],[8.5,7.4,5.8],3),6);
 // cuff
 const cu=(cap(p,[58,92,-14],[66,108,-62],29,40)-1.6*Math.sin(Math.atan2(p[1]-92,p[2]+20)*7)*cl((p[2]+50)/34,0,1));
 return Math.min(sm(d,cu*VS,30),sm(v,h,1.5)*VS)});
// little seated Amitabha on the crown
const B=[0,672,0];{let bz=-1e9;for(let x=-40;x<80;x+=1)for(let z=200;z>0;z-=1)if(g.at(x,588,z)<0){if(z>bz){bz=z;B[0]=x}break}console.log('nose x',B[0]);}{let bz=-1e9,bx=0;for(let x=B[0]-35;x<=B[0]+35;x+=1)for(let z=200;z>-60;z-=1)if(g.at(x,B[1],z)<0){if(z>bz){bz=z;bx=x}break}console.log('crown bead',bx,bz);B[0]=bx;B[2]=bz+1}
const AS=1.35;
g.edit([B[0]-60,600,B[2]-40],[B[0]+60,750,B[2]+45],(x,y,z,d)=>{const p=[(x-B[0])/AS,(y-B[1]-4)/AS,(z-B[2])/AS];let b=ell(p,[0,-12,6],[21,7.5,12]);b=sm(b,ell(p,[0,4,3],[11.5,16,9]),6);b=sm(b,ell(p,[-11,2,5],[4.5,13,6]),4);b=sm(b,ell(p,[11,2,5],[4.5,13,6]),4);b=sm(b,ell(p,[0,-5,13],[11,4.5,6]),3);b=sm(b,cap(p,[0,16,4],[0,21,4],4.5),3);b=Math.min(b,ell(p,[0,28,5],[7.6,9,7.6]));b=sm(b,ell(p,[0,37,4],[4,4,4]),2);
 b=Math.min(b,ell(p,[0,-22,5],[25,5.5,14]));const rr=Math.hypot(p[0],p[1]-12);b=Math.min(b,Math.max(Math.abs(rr-30)-2.6,Math.abs(p[2]+3)-3,-p[1]-16));return sm(d,b*AS,2)});
let full=g.mesh();{const c=comps(full);const keep=new Set(c.list.filter(x=>x.t>3000).map(x=>x.r));const J=[];for(let i=0;i<full.I.length;i+=3)if(keep.has(c.find(full.I[i])))J.push(full.I[i],full.I[i+1],full.I[i+2]);full.I=Uint32Array.from(J)}
console.log('dense tris',full.I.length/3);
const reg=(P,i)=>P[i+1]>505&&P[i+1]<740&&P[i+2]>-20&&P[i]>-20?0:(P[i+2]>95&&P[i+1]>85&&P[i+1]<500)?1:2;const K=67/1439.9,y0=-619.7,parts=[];
for(const[name,t]of(test?[['a',150000]]:[['near',[10500,6500,16000]],['mid',[3500,3000,5500]],['far',2600]])){const s=Array.isArray(t)?simplifyBy(full,reg,t):simplify(full,t,.05);const N=g.grad(s.P),A=g.ao(s.P,N,170,72);const C=new Float32Array(s.P.length),Q=new Float32Array(s.P.length);for(let v=0;v<A.length;v++){const k=Math.pow(A[v],1.25);const o=.30+.70*k;C[v*3]=o;C[v*3+1]=.27+.73*k;C[v*3+2]=.225+.775*k;Q[v*3]=(s.P[v*3]-2)*K;Q[v*3+1]=(s.P[v*3+1]-y0)*K;Q[v*3+2]=(s.P[v*3+2]-4)*K}
 parts.push({name:'buddha_'+name,P:Q,I:s.I,N,C,color:[1,1,1],rough:.42})}
if(test)await save(out,parts);else for(const p of parts)await save(out.replace('.glb',`_${p.name.slice(7)}.glb`),[p]);
