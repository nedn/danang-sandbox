import { THREE_DIR } from './env.mjs';
import {createRequire} from 'module';import fs from 'fs';
const R=THREE_DIR;
globalThis.window=globalThis;globalThis.self=globalThis;
globalThis.document={createElementNS:()=>({addEventListener(){},removeEventListener(){},set src(v){},style:{}})};
export const THREE=await import(R+'build/three.module.js');
const {FBXLoader}=await import(R+'examples/jsm/loaders/FBXLoader.js');
export function parse(f){const b=fs.readFileSync(f);const w=console.warn;console.warn=()=>{};try{return new FBXLoader().parse(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength),'/x/')}finally{console.warn=w}}
