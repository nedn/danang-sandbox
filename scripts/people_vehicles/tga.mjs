import { TOOLS } from './env.mjs';
import {createRequire} from 'module';import fs from 'fs';
export const sharp=createRequire(TOOLS)('sharp');
export function tga(f){const b=fs.readFileSync(f);const id=b[0],type=b[2],w=b.readUInt16LE(12),h=b.readUInt16LE(14),bpp=b[16]/8,top=b[17]&0x20;let p=18+id;const n=w*h,out=Buffer.alloc(n*bpp);
 const px=(o,s)=>{out[o]=b[s+2];out[o+1]=b[s+1];out[o+2]=b[s];if(bpp===4)out[o+3]=b[s+3]};
 if(type===2)for(let i=0;i<n;i++,p+=bpp)px(i*bpp,p);
 else if(type===10){let i=0;while(i<n){const c=b[p++],k=(c&127)+1;if(c&128){for(let j=0;j<k;j++)px((i++)*bpp,p);p+=bpp}else for(let j=0;j<k;j++,p+=bpp)px((i++)*bpp,p)}}else throw new Error('tga type '+type);
 let s=sharp(out,{raw:{width:w,height:h,channels:bpp},limitInputPixels:false});return {w,h,bpp,buf:out,flip:!top}}
export const tgaSharp=async f=>{const t=tga(f);let s=sharp(t.buf,{raw:{width:t.w,height:t.h,channels:t.bpp}});return t.flip?sharp(await s.flip().png({compressionLevel:1}).toBuffer()):s};
