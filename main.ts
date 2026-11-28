// Lossless PNG re-encoder for make.fun's generated screenshots (Node 22, built-ins only).
// It decodes to RGBA, tests compact PNG colour models and deterministic row filters, and
// keeps the smallest valid zlib stream. Transparent RGB values are always retained exactly.
import {
  mkdirSync, readdirSync, readFileSync, writeFileSync
}
from 'node:fs';
import {
  join
}
from 'node:path';
import {
  deflateSync, inflateSync, constants as Z
}
from 'node:zlib';
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const SIG = Uint8Array.of(137,80,78,71,13,10,26,10);
const CRC_TABLE = new Uint32Array(256);
for (let n=0;n<256;n++){
  let c=n;
  for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;
  CRC_TABLE[n]=c>>>0;
}
function crc32(a,start=0,end=a.length){
  let c=0xffffffff;
  for(let i=start;i<end;i++)c=CRC_TABLE[(c^a[i])&255]^(c>>>8);
  return (c^0xffffffff)>>>0;
}
function paeth(a,b,c){
  const p=a+b-c, x=Math.abs(p-a),y=Math.abs(p-b),z=Math.abs(p-c);
  return x<=y&&x<=z?a:y<=z?b:c;
}
// Read PNG samples and reconstruct the original RGBA bytes. The input contract is RGBA,
// but support all accepted 8-bit input colour types to keep failures recoverable.
function decode(bytes){
  for(let i=0;i<8;i++)if(bytes[i]!==SIG[i])throw Error('bad PNG signature');
  const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  let at=8,w=0,h=0,ct=6,plte=null,trns=null,ids=[],ended=false;
  while(at<bytes.length){
    if(at+12>bytes.length)throw Error('truncated PNG');
    const len=v.getUint32(at),type=String.fromCharCode(...bytes.subarray(at+4,at+8));
    const d=bytes.subarray(at+8,at+8+len);
    if(at+12+len>bytes.length)throw Error('truncated PNG');
    if(type==='IHDR'){
      w=v.getUint32(at+8);
      h=v.getUint32(at+12);
      if(d[8]!==8||d[12]!==0)throw Error('unsupported PNG');
      ct=d[9];
    }
    else if(type==='PLTE')plte=d;
    else if(type==='tRNS')trns=d;
    else if(type==='IDAT')ids.push(d);
    else if(type==='IEND'){
      ended=true;
      break;
    }
    at+=12+len;
  }
  if(!ended||!w||!h)throw Error('incomplete PNG');
  const ch = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 })[ct];
  if(!ch)throw Error('unsupported colour type');
  const packed=Buffer.concat(ids.map(x=>Buffer.from(x))),raw=inflateSync(packed),stride=w*ch;
  if(raw.length!==h*(stride+1))throw Error('bad image data');
  const samples=new Uint8Array(h*stride);
  for(let y=0;y<h;y++){
    const ro=y*(stride+1),dst=y*stride,f=raw[ro];
    for(let x=0;x<stride;x++){
      const a=x>=ch?samples[dst+x-ch]:0,b=y?samples[dst-stride+x]:0,c=y&&x>=ch?samples[dst-stride+x-ch]:0;
      let q=raw[ro+1+x];
      if(f===1)q+=a;
      else if(f===2)q+=b;
      else if(f===3)q+=((a+b)>>1);
      else if(f===4)q+=paeth(a,b,c);
      else if(f!==0)throw Error('bad filter');
      samples[dst+x]=q&255;
    }
  }
  const rgba=new Uint8Array(w*h*4);
  for(let p=0;p<w*h;p++){
    const s=p*ch,d=p*4;
    if(ct===6){
      rgba[d]=samples[s];
      rgba[d+1]=samples[s+1];
      rgba[d+2]=samples[s+2];
      rgba[d+3]=samples[s+3];
    }
    else if(ct===4){
      rgba[d]=rgba[d+1]=rgba[d+2]=samples[s];
      rgba[d+3]=samples[s+1];
    }
    else if(ct===2){
      rgba[d]=samples[s];
      rgba[d+1]=samples[s+1];
      rgba[d+2]=samples[s+2];
      rgba[d+3]=trns && samples[s]===trns[1] && samples[s+1]===trns[3] && samples[s+2]===trns[5] ? 0 : 255;
    }
    else if(ct===0){
      rgba[d]=rgba[d+1]=rgba[d+2]=samples[s];
      rgba[d+3]=trns&&samples[s]===trns[1]?0:255;
    }
    else {
      const ix=samples[s],r=plte[ix*3],g=plte[ix*3+1],b=plte[ix*3+2];
      rgba[d]=r;
      rgba[d+1]=g;
      rgba[d+2]=b;
      rgba[d+3]=trns&&ix<trns.length?trns[ix]:255;
    }
  }
  return {
    rgba,width:w,height:h
  }
  ;
}
function chunk(type,data){
  const out=new Uint8Array(data.length+12),v=new DataView(out.buffer);
  v.setUint32(0,data.length);
  for(let j=0;j<4;j++)out[4+j]=type.charCodeAt(j);
  out.set(data,8);
  v.setUint32(8+data.length,crc32(out,4,8+data.length));
  return out;
}
function makePng(w,h,ct,compressed,plte=null,trns=null){
  const parts=[SIG];
  const hd=new Uint8Array(13),v=new DataView(hd.buffer);
  v.setUint32(0,w);
  v.setUint32(4,h);
  hd[8]=8;
  hd[9]=ct;
  parts.push(chunk('IHDR',hd));
  if(plte)parts.push(chunk('PLTE',plte));
  if(trns)parts.push(chunk('tRNS',trns));
  parts.push(chunk('IDAT',compressed),chunk('IEND',new Uint8Array(0)));
  let n=0;
  for(const p of parts)n+=p.length;
  const out=new Uint8Array(n);
  let x=0;
  for(const p of parts){
    out.set(p,x);
    x+=p.length;
  }
  return out;
}
// Track opacity, greyscale, and exact colours. Stop retaining colours after 256
// entries because a palette can no longer represent the image.
function analyse(rgba){
  let opaque=true,grey=true;
  const counts=new Map(),first=[];
  let many=false;
  for(let i=0;i<rgba.length;i+=4){
    const r=rgba[i],g=rgba[i+1],b=rgba[i+2],a=rgba[i+3];
    if(a!==255)opaque=false;
    if(r!==g||r!==b)grey=false;
    const key=(((r<<8)|g)<<8|b)*256+a;
    if(!many){
      const old=counts.get(key);
      if(old===undefined){
        if(counts.size>=256)many=true;
        else{
          const item={
            key,r,g,b,a,count:1
          }
          ;
          counts.set(key,item);
          first.push(item);
        }
      }
      else old.count++;
    }
  }
  return {
    opaque,grey,colours:many?null:first
  }
  ;
}
function pixelKey(r,g,b,a){
  return (((r<<8)|g)<<8|b)*256+a;
}
// Materialize one PNG colour model as a byte-per-sample row buffer. Palette
// colours are kept as whole RGBA tuples so transparent RGB is never discarded.
function makeForm(rgba,w,h,ct,colourInfo=null,order='count'){
  const n=w*h;
  let bpp=ct===0?1:ct===2?3:ct===4?2:ct===6?4:1, samples;
  let plte=null,trns=null;
  if(ct===3){
    const cols=colourInfo.slice();
    const lum=c=>299*c.r+587*c.g+114*c.b;
    cols.sort((a,b)=>{
      const ta=a.a===255?1:0,tb=b.a===255?1:0;if(ta!==tb)return ta-tb;if(!ta&&a.a!==b.a)return a.a-b.a;
      if(order==='luma')return lum(a)-lum(b)||a.key-b.key;if(order==='rgb')return a.r-b.r||a.g-b.g||a.b-b.b||a.a-b.a;
      if(order==='first')return a.order-b.order;return b.count-a.count||a.key-b.key;
    }
    );
    const map=new Map();
    plte=new Uint8Array(cols.length*3);
    let end=0;
    for(let i=0;i<cols.length;i++){
      const c=cols[i];
      map.set(c.key,i);
      plte[i*3]=c.r;
      plte[i*3+1]=c.g;
      plte[i*3+2]=c.b;
      if(c.a!==255)end=i+1;
    }
    if(end)trns=Uint8Array.from(cols.slice(0,end),c=>c.a);
    samples=new Uint8Array(n);
    for(let p=0,d=0;p<n;p++,d+=4)samples[p]=map.get(pixelKey(rgba[d],rgba[d+1],rgba[d+2],rgba[d+3]));
  }
  else {
    samples=new Uint8Array(n*bpp);
    let out=0;
    for(let d=0;d<rgba.length;d+=4){
      if(ct===0)samples[out++]=rgba[d];
      else if(ct===2){
        samples[out++]=rgba[d];
        samples[out++]=rgba[d+1];
        samples[out++]=rgba[d+2];
      }
      else if(ct===4){
        samples[out++]=rgba[d];
        samples[out++]=rgba[d+3];
      }
      else{
        samples[out++]=rgba[d];
        samples[out++]=rgba[d+1];
        samples[out++]=rgba[d+2];
        samples[out++]=rgba[d+3];
      }
    }
  }
  return {
    ct,bpp,samples,plte,trns
  }
  ;
}
// A single fully transparent sample can use tRNS instead of an alpha channel
// only when its colour is not also used by an opaque pixel.
function transparentKey(rgba,grey){
  let key=-1;
  for(let d=0;d<rgba.length;d+=4){
    const a=rgba[d+3];
    if(a===255)continue;
    if(a!==0)return null;
    const v=grey?rgba[d]:(rgba[d]<<16)|(rgba[d+1]<<8)|rgba[d+2];
    if(key<0)key=v;
    else if(key!==v)return null;
  }
  if(key<0)return null;
  for(let d=0;d<rgba.length;d+=4)if(rgba[d+3]===255&&(grey?rgba[d]:(rgba[d]<<16)|(rgba[d+1]<<8)|rgba[d+2])===key)return null;
  return key;
}
function formsFor(rgba,w,h){
  const a=analyse(rgba),forms=[];
  if(a.colours){
    for(const o of ['count','luma','rgb','first'])forms.push(makeForm(rgba,w,h,3,a.colours.map((c,i)=>({
      ...c,order:i
    }
    )),o));
    if(!a.grey)return forms;
  }
  const key=a.opaque?null:transparentKey(rgba,a.grey);
  let ct,trns=null;
  if(a.grey){
    ct=a.opaque||key!==null?0:4;
    if(key!==null)trns=Uint8Array.of(0,key);
  }
  else{
    ct=a.opaque||key!==null?2:6;
    if(key!==null)trns=Uint8Array.of(0,key>>>16,0,(key>>>8)&255,0,key&255);
  }
  const form=makeForm(rgba,w,h,ct);
  form.trns=trns;
  forms.push(form);
  return forms;
}
// Build the PNG scanlines for a fixed filter, or choose a filter on each row
// using either signed residual magnitude or the number of distinct byte pairs.
function makeFiltered(form,w,h,choice){
  const {
    samples,bpp
  }
  =form,stride=w*bpp,raw=new Uint8Array(h*(stride+1)),tmp=Array.from({
    length:5
  }
  ,()=>new Uint8Array(stride));
  let prev=null;
  const pairSeen=new Uint32Array(65536);
  let stamp=0;
  for(let y=0;y<h;y++){
    const cur=samples.subarray(y*stride,(y+1)*stride),off=y*(stride+1);
    let type=choice;
    if(choice==='minsum'||choice==='pairs'){
      let best=Infinity;
      for(let t=0;t<5;t++){
        const out=tmp[t];
        for(let i=0;i<stride;i++){
          const l=i>=bpp?cur[i-bpp]:0,u=prev?prev[i]:0,ul=prev&&i>=bpp?prev[i-bpp]:0;
          let pred=t===0?0:t===1?l:t===2?u:t===3?((l+u)>>1):paeth(l,u,ul);
          out[i]=(cur[i]-pred)&255;
        }
        let cost=0;
        if(choice==='minsum'){
          for(let i=0;i<stride;i++){
            const v=out[i];
            cost+=v<128?v:256-v;
          }
        }
        else{
          const s=++stamp;
          for(let i=1;i<stride;i++){
            const p=(out[i-1]<<8)|out[i];
            if(pairSeen[p]!==s){
              pairSeen[p]=s;
              cost++;
            }
          }
        }
        if(cost<best){
          best=cost;
          type=t;
        }
      }
      raw[off]=type;
      raw.set(tmp[type],off+1);
    }
    else{
      type=choice;
      const out=raw.subarray(off+1,off+1+stride);
      for(let i=0;i<stride;i++){
        const l=i>=bpp?cur[i-bpp]:0,u=prev?prev[i]:0,ul=prev&&i>=bpp?prev[i-bpp]:0;
        const pred=type===0?0:type===1?l:type===2?u:type===3?((l+u)>>1):paeth(l,u,ul);
        out[i]=(cur[i]-pred)&255;
      }
      raw[off]=type;
    }
    prev=cur;
  }
  return raw;
}
// Candidate zlib encoders. Actual compressed length, including palette chunks,
// decides the winner rather than a proxy estimate.
const DEFLATE_OPTS=[{
  level:9,memLevel:8,strategy:Z.Z_DEFAULT_STRATEGY
}
,{
  level:9,memLevel:8,strategy:Z.Z_FILTERED
}
,{
  level:9,memLevel:8,strategy:Z.Z_RLE
}
];
function encode(rgba,w,h){
  let best=null;
  for(const f of formsFor(rgba,w,h)){
    const choices=f.ct===3?[0,'minsum','pairs']:[0,1,2,4,'minsum','pairs'];
    for(const choice of choices){
      const raw=makeFiltered(f,w,h,choice);
      for(const opts of DEFLATE_OPTS){
        const z=deflateSync(raw,opts);
        const size=z.length+(f.plte?f.plte.length+12:0)+(f.trns?f.trns.length+12:0);
        if(!best||size<best.size)best={
          size,z,form:f,choice,opt:opts,ct:f.ct
        }
        ;
      }
    }
  }
  return makePng(w,h,best.form.ct,best.z,best.form.plte,best.form.trns);
}
for(const id of readdirSync(I).sort()){
  const src=readFileSync(join(I,id,'image.png'));
  let output;
  try{
    const im=decode(new Uint8Array(src.buffer,src.byteOffset,src.byteLength));
    output=encode(im.rgba,im.width,im.height);
  }
  catch(err){
    // If optimization fails, the supplied file is itself a valid lossless PNG.
    output=new Uint8Array(src.buffer,src.byteOffset,src.byteLength);
  }
  mkdirSync(join(O,id),{
    recursive:true
  }
  );
  writeFileSync(join(O,id,'image.png'),output);
}
