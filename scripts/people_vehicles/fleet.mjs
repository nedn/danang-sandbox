import { MODELS, RAW } from './env.mjs';
import * as L from './lib.mjs';import {gather,comps,fit,lod,write,K,bounds} from './vlib.mjs';
const OUT=MODELS+'vehicles/',PV=RAW+'carros/',G=RAW+'glb/';
const only=process.argv[2];
const GL={k:K.glass,c:[16,20,23],r:.05,m:0},PT={k:K.paint,c:[255,255,255],r:.2,m:.25},TY={c:[24,24,25],r:.85,m:0},RIM={c:[175,178,182],r:.3,m:.6},BLK={c:[22,22,23],r:.5,m:0},CH={c:[190,192,195],r:.15,m:.9},HD={k:K.head,c:[215,220,226],r:.08,m:.3},TL={k:K.tail,c:[140,12,10],r:.12,m:.1};
const ht=z=>({fn:w=>w[2]>z?HD:TL});
const V={
 city:[PV+'honda-city.glb',4.44,n=>n==='Body'?PT:n==='Kaca'||n==='bodyList1'?GL:n==='Lamp_1Material'?ht(0):n==='TransLampu'?null:/Chrome/.test(n)?CH:/ban/.test(n)?TY:/Blin/.test(n)?GL:BLK],
 camry:[PV+'toyota-camry.glb',4.85,n=>n==='CAMRY'?PT:n==='CAMRY_int'||n==='disk'?null:n==='CAMRY_luz'?ht(0):n==='CAMRY_luz2'?TL:n==='vidrios'?GL:n==='CAMRY_rin'?RIM:/Mold/.test(n)?TY:n==='cromo'?CH:BLK],
 civic:[PV+'honda-civic.glb',4.35,n=>n==='Car_Paint'?PT:n==='velg'?RIM:n==='Window_Glass'?GL:n==='lampu'?ht(0):n==='plate'?{c:[235,235,235],r:.5,m:0}:n==='Material.005'?TY:BLK],
 tucson:[PV+'hyundai-tucson.glb',4.48,n=>n==='varnish'?PT:n==='glass'?GL:/sits|panel|interior|brakes/.test(n)?null:n==='front_lamps'?HD:/brakelights/.test(n)?TL:/rubber/.test(n)?TY:/metal|chrome|mirror/.test(n)?RIM:/blink/.test(n)?{c:[220,110,20],r:.2,m:0}:/rearlights/.test(n)?CH:BLK],
 carry:[PV+'suzuki-carry.glb',3.4,n=>n==='S_Boya'?PT:n==='Zemin'?null:n==='Material_326'||n==='mirror'?GL:n==='Lights'?HD:n==='Stop'?TL:n==='Signal'?{c:[225,120,30],r:.2,m:0}:n==='Tires'?TY:/Rims/.test(n)?RIM:n==='Chrome'?CH:BLK,{yaw:-3*Math.PI/4}],
 sprinter:[G+'f69de1315bb049c8946d57f6006acd73/m.glb',5.9,n=>n==='Interrieur'?null:/Carrosserie/.test(n)?PT:n==='Vitre'?GL:n==='Phare'?HD:/Porte/.test(n)?null:/^material/.test(n)?{fn:(w,c)=>({r:.7,m:0})}:{r:.6,m:0},{side:1}]};
for(const n in V){if(only&&only!==n&&only!=='all')continue;const [f,len,rule,o={}]=V[n];let gs=await gather(f,rule);if(n==='carry'){}
 const ax=o.yaw??Math.PI;fit(gs,{yaw:ax,len});let cs=gs.flatMap(g=>(g.tol=1e3,comps(g)));
 if(n==='sprinter'){// remove far outliers
  cs=cs.filter(c=>Math.abs(c.c[0])<1.3)}
 const b=bounds(cs);console.log(n,b.mn.map(x=>x.toFixed(2)).join(),b.mx.map(x=>x.toFixed(2)).join(),cs.length);
 await write(OUT+n+'.glb',[{n:'LOD0',g:lod(cs,.006,{min:.05,max:6000})},{n:'LOD1',g:lod(cs,.035,{min:.18,max:950,permissive:true})}])}
