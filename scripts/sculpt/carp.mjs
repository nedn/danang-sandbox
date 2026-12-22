import{raw,soup,simplify,compact,normals,simplifyBy,save,comps}from'./lib.mjs';import{Grid,sm,smax,cap,ell,chain}from'./sdf.mjs';
const out=process.argv[2],test=process.argv[3];const cl=(x,a,b)=>Math.max(a,Math.min(b,x));
const head=await soup(raw('521309'));
const HS=.185,PH=-.22,NK=[-1.5,-3,-8],AT=[-2.9,11.5,0];
const tx=(x,y,z)=>{let X=-(z-NK[2])*HS,Y=(y-NK[1])*HS,Z=(x-NK[0])*HS;const c=Math.cos(PH),s=Math.sin(PH);return[AT[0]+c*X-s*Y,AT[1]+s*X+c*Y,AT[2]+Z]};
for(let i=0;i<head.P.length;i+=3){const q=tx(head.P[i],head.P[i+1],head.P[i+2]);head.P.set(q,i)}
// the head keeps its own surface (its hollow back is plugged by the neck)
const HN=normals(head),HK=new Map();for(let i=0;i<head.P.length;i+=3)HK.set(head.P[i]+','+head.P[i+1]+','+head.P[i+2],i);
console.log('mouth',tx(-1.5,-11.5,12));
const g=new Grid([-10.5,2,-5.2],[8.5,18,5.2],test?.1:.055);
// spine
const K=[[-3.1,11.15],[-1.7,10.85],[.1,9.75],[1.3,8.0],[1.15,6.4],[1.05,4.6],[2.5,3.5],[4.5,4.0],[5.7,5.7],[6.0,7.2]],RR=[1.2,1.5,1.8,1.95,1.8,1.5,1.15,.8,.52,.36];
const cr=(a,b,c,d,t)=>.5*(2*b+(c-a)*t+(2*a-5*b+4*c-d)*t*t+(3*b-a-3*c+d)*t*t*t);const S=[];
for(let i=0;i<K.length-1;i++)for(let k=0;k<24;k++){const t=k/24,q=j=>K[cl(i+j,0,K.length-1)],r=j=>RR[cl(i+j,0,RR.length-1)];S.push([0,1].map(a=>cr(q(-1)[a],q(0)[a],q(1)[a],q(2)[a],t)).concat(cr(r(-1),r(0),r(1),r(2),t)))}
S.push([...K.at(-1),RR.at(-1)]);let L=0;S.forEach((p,i)=>{if(i)L+=Math.hypot(p[0]-S[i-1][0],p[1]-S[i-1][1]);p[3]=L});console.log('len',L);
S.forEach((p,i)=>{const a=S[Math.max(0,i-1)],b=S[Math.min(S.length-1,i+1)];const l=Math.hypot(b[0]-a[0],b[1]-a[1]);p[4]=(b[0]-a[0])/l;p[5]=(b[1]-a[1])/l});
const near=(x,y)=>{let b=0,bd=1e9;for(let i=0;i<S.length;i++){const d=(x-S[i][0])**2+(y-S[i][1])**2;if(d<bd){bd=d;b=i}}return S[b]};
const fan=(p,o,u,v,len,ha,th,curl,notch=0)=>{const w=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];const q=[p[0]-o[0],p[1]-o[1],p[2]-o[2]];const a=q[0]*u[0]+q[1]*u[1]+q[2]*u[2],b=q[0]*v[0]+q[1]*v[1]+q[2]*v[2];let c=q[0]*w[0]+q[1]*w[1]+q[2]*w[2];const r=Math.hypot(a,b),t=Math.atan2(b,a);c-=curl*(r/len)**2+.06*Math.sin(t/ha*9)*(r/len);const R=len*(1-.12*Math.abs(Math.sin(t/ha*7))-.18*(t/ha)**2-notch*Math.exp(-(((t/ha)*3)**2)));return Math.max(Math.abs(c)-(th*(1-.6*r/len)+.03*Math.cos(t/ha*24)*Math.min(1,r)),r-R,(Math.abs(t)-ha)*Math.min(r,2))*.8};
const nz=v=>{const l=Math.hypot(...v);return v.map(x=>x/l)};
g.edit([-4.2,2,-3],[8.5,14.5,3],(x,y,z,d)=>{const s=near(x,y);const ip=(x-s[0])*-s[5]+(y-s[1])*s[4];const r=Math.hypot(ip,z*1.12),th=Math.atan2(z*1.12,ip);let b=r-s[2];{const al=(x-s[0])*s[4]+(y-s[1])*s[5];const e=s===S[0]?-al:s===S.at(-1)?al:0;if(e>0)b=Math.hypot(r,e)-s[2]}if(b<.8){
  const sl=.5*Math.max(.55,s[2]/2),m=22,arc=s[3]/sl;let h=0;for(let k=0;k<2;k++){const row=Math.floor(arc)-k,a=arc-row,w=th/(2*Math.PI)*m+(row&1?.5:0),bb=2*(w-Math.floor(w)-.5);if(a<1+Math.sqrt(Math.max(0,1-bb*bb))*.95)h=Math.max(h,.03+.075*a-.03*Math.abs(bb))}
  const belly=cl((Math.abs(th)-2.25)/.3,0,1);h=h*(1-belly)+belly*.07*Math.abs(Math.sin(s[3]*4.2));b-=h*cl(s[2]/1.2,.4,1)*1.25}
 b*=.85;
 // dorsal fin
 const f=cl((s[3]-3.0)/1.4,0,1)*cl((13.2-s[3])/3,0,1);if(f>0&&Math.abs(z)<.7&&ip>0){const H=s[2]+1.45*f*(.86+.14*Math.abs(Math.sin(s[3]*3.1)));b=sm(b,Math.max(Math.abs(z-.12*Math.sin(s[3]*1.3))-(.17-.07*cl((ip-s[2])/1.4,0,1)+.035*Math.cos(s[3]*12.4)),ip-H,-ip)*.8,.18)}
 return sm(d,b,.45)});
// fins: tail, pectorals, pelvics
g.edit([3.5,5,-3.2],[8.5,12.5,3.2],(x,y,z,d)=>sm(d,fan([x,y,z],[5.95,6.7,0],nz([.12,1,0]),nz([1,-.12,0]),4.6,.88,.2,-.7,.45),.25));
for(const s of[-1,1]){g.edit([-4,5.4,s>0?0:-5.2],[4,12.5,s>0?5.2:0],(x,y,z,d)=>sm(d,fan([x,y,z],[-.4,9.0,s*1.4],nz([.45,-.55,s*.85]),nz([.75,.6,0]),3.3,.75,.19,s*.5),.25));
 g.edit([-3,3,s>0?0:-5],[4,8,s>0?5:0],(x,y,z,d)=>sm(d,fan([x,y,z],[.2,6.0,s*1.2],nz([-.35,-.5,s*.8]),nz([.75,-.5,0]),2.2,.7,.17,s*.3),.25))}
// curling waves at the foot
g.edit([-6,2,-5.2],[7,8,5.2],(x,y,z,d)=>{let w=ell([x,y,z],[.8,2.6,0],[4.1,1.5,3.6])-.1*Math.sin(Math.hypot(x-.8,z)*5+Math.atan2(z,x)*3);for(let i=0;i<9;i++){const a=i/9*Math.PI*2+.35,ca=Math.cos(a),sa=Math.sin(a),k=.78+.3*((i*7)%5)/5;const X=x-.6,o=(X*ca+z*sa)-2.0,t=(-X*sa+z*ca)*.48;const q=[o/k,(y-2.3)/k,t/k];let c=chain(q,[[-.3,.1,0],[.5,1.5,0],[1.3,2.5,0],[2.0,2.7,0],[2.4,2.2,0],[2.1,1.75,0],[1.75,2.0,0]],[.75,.62,.46,.34,.27,.22,.18],.15);c-=.045*Math.sin(Math.atan2(q[1]-1,q[0]+.5)*0+t*16);w=sm(w,c*k*.85,.35)}return sm(d,Math.max(w,2.35-y),.3)});
let f=g.mesh();const c=comps(f),J=[];for(let i=0;i<f.I.length;i+=3)if(c.find(f.I[i])===c.list[0].r)J.push(f.I[i],f.I[i+1],f.I[i+2]);f.I=Uint32Array.from(J);console.log('dense',J.length/3);
const reg=()=>1;const hs=new Grid([-10.5,7,-5.2],[2,18,5.2],.08).fromMesh(head,2);for(let i=0;i<hs.f.length;i++)hs.f[i]=Math.abs(hs.f[i])-.05;const at0=hs.at.bind(hs);hs.at=(x,y,z)=>Math.min(at0(x,y,z),g.at(x,y,z));const parts=[];for(const[n,h,t]of(test?[['a',60000,[0,60000]]]:[['near',11000,[0,15000]],['far',2000,[0,3000]]])){const s=simplifyBy(f,reg,t),N=g.grad(s.P),A=g.ao(s.P,N,2.6,72),C=new Float32Array(s.P.length);A.forEach((a,v)=>{const k=a**1.3;C[v*3]=.26+.74*k;C[v*3+1]=.25+.75*k;C[v*3+2]=.23+.77*k});const q=simplify(head,h,.05),QN=new Float32Array(q.P.length);for(let i=0;i<QN.length;i+=3){const j=HK.get(q.P[i]+','+q.P[i+1]+','+q.P[i+2]);QN.set(HN.subarray(j,j+3),i)}const QA=hs.ao(q.P,QN,1.6,72,2.2);const cat=(a,b)=>{const r=new a.constructor(a.length+b.length);r.set(a);r.set(b,a.length);return r};const QC=new Float32Array(q.P.length);QA.forEach((a,v)=>{const k=a**1.5;QC[v*3]=.2+.8*k;QC[v*3+1]=.19+.81*k;QC[v*3+2]=.17+.83*k});const bN=s.P.length/3;
 parts.push({name:'carp_'+n,P:cat(s.P,q.P),I:cat(s.I,q.I.map(i=>i+bN)),N:cat(N,QN),C:cat(C,QC),color:[1,1,1],rough:.38})}
if(test)await save(out,parts);else for(const p of parts)await save(out.replace('.glb',`_${p.name.slice(5)}.glb`),[p]);
