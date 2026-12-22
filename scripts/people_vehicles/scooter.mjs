import { MODELS, RAW } from './env.mjs';
import * as L from './lib.mjs';import {gather,comps,fit,lod,write,K,bounds,strip} from './vlib.mjs';
const OUT=MODELS+'vehicles/';const f=RAW+'glb/efe90392b2154e4e9d7dfe7e39952c68/m.glb';
const rule=n=>{if(/Texto|Calcom|Icono|Velocimetro2|Augja|Detalles|Tornillo|Tuercas/.test(n))return null;if(/^Plastico_2$|Rayado|Secundario/.test(n))return{k:K.paint,r:.22,m:.05,c:[255,255,255]};if(n==='Plastico_1')return{k:0,r:.3,m:0};if(/Llanta_2/.test(n))return{k:0,c:[70,12,12],r:.5,m:.2};if(/^Llanta/.test(n))return{c:[22,22,23],r:.85,m:0};if(/Asiento/.test(n))return{c:[24,23,23],r:.62,m:0};if(/Cristal_Luces_Frente|Cristal_Foco_Delante|Luz_delantera/.test(n))return{fn:w=>w[2]>0.4?{k:K.head}:{k:K.tail},c:[215,220,225],r:.08,m:.3};if(/Trasera|Trasero/.test(n))return{k:K.tail,c:[150,14,12],r:.12,m:.1};if(/Luces_2|Luces_Reflectivo/.test(n))return{c:[190,195,200],r:.2,m:.8};if(/Cristal_Panel/.test(n))return{k:K.glass,c:[18,22,26],r:.06,m:0};if(/^Matricula$/.test(n))return{c:[235,235,235],r:.5,m:0};if(/^Espejo/.test(n))return{c:[150,165,180],r:.04,m:1};if(/Plastico_Base|Mate|Botones|Negro$/.test(n))return{c:[26,26,28],r:.5,m:0};if(/Reflectivo/.test(n))return{c:[235,110,20],r:.2,m:.1};return{}};
let gs=await gather(f,rule);const k=fit(gs,{yaw:Math.PI,len:1.86});console.log('scale',k,bounds(gs));
let cs=[];for(const g of gs){g.tol=3e3;cs.push(...comps(g))}console.log('comps',cs.length);
// after flip front is -Z. locate axles from tyres
const ty=cs.filter(c=>c.mat==='Llanta'&&c.dg>.4);const F=bounds(ty.filter(c=>c.c[2]<0)),B=bounds(ty.filter(c=>c.c[2]>0));const ax=b=>[0,(b.mn[1]+b.mx[1])/2,(b.mn[2]+b.mx[2])/2];const fa=ax(F),ra=ax(B),R=(F.mx[1]-F.mn[1])/2;console.log('front axle',fa,'rear',ra,'R',R);
const within=(c,a,r)=>[[c.mn[1],c.mn[2]],[c.mn[1],c.mx[2]],[c.mx[1],c.mn[2]],[c.mx[1],c.mx[2]]].every(([y,z])=>Math.hypot(y-a[1],z-a[2])<r*1.45)&&Math.hypot(c.c[1]-a[1],c.c[2]-a[2])<R*.12&&c.mx[0]-c.mn[0]<.15;
const part={wheelF:[],wheelR:[],steer:[],body:[]};
for(const c of cs){if(c.dg<.004)continue;if(within(c,fa,R)&&/Llanta|Rin|Tornillo|Freno/.test(c.mat))part.wheelF.push(c);else if(within(c,ra,R)&&/Llanta|Rin/.test(c.mat))part.wheelR.push(c);else if(c.mn[1]>.90||(c.c[1]>.93)||(c.c[2]<-.42&&c.c[1]<.52))part.steer.push(c);else part.body.push(c)}
for(const p in part)console.log(p,part[p].length,part[p].reduce((s,c)=>s+c.idx.length/3,0)|0,JSON.stringify(bounds(part[p])));
const O={steer:[0,.96,-.30],wheelF:fa,wheelR:ra};
const P=[];for(const [n,e,par] of [['body',.0022],['steer',.002],['wheelF',.0022,'steer'],['wheelR',.0022]])P.push({n,p:par,o:O[n],g:lod(part[n],e,{min:.008})});
await write(OUT+'scooter.glb',P,{extras:{rake:Math.atan2(fa[2]+.30,fa[1]-.96)}});
const all=Object.values(part).flat();
await write(OUT+'scooter_lod.glb',[{n:'LOD0',g:lod(all,.007,{min:.03,max:4200})},{n:'LOD1',g:lod(all,.03,{min:.09,max:620,permissive:true})}]);
