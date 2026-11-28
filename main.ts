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
import { ENGINE_WASM_BASE64 } from './engine-wasm.ts';
// Deterministic work is bounded by the filtered byte count.
const BLOCK_SIZE=131072;
const FULL_REFINEMENT_BYTES=1048576;
const ADAPTIVE_BUDGET=2097152;
const SMALL_CHAIN=512,SMALL_PASSES=4,SMALL_SPLIT=400;
const LARGE_PASSES=1;
const REGION_PASSES=13;
const SMALL_MATCH_PASSES=3;
const VITERBI_GRID=2,VITERBI_PASSES=3;
const SMALL_LAYOUT=0,LARGE_LAYOUT=0;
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
// Palette hubs retain complete RGBA tuples. The adjacency walk starts with the
// most frequent colour, then keeps strongly connected colours next to it.
function paletteHubs(rgba,w,h){
  const a=analyse(rgba);
  if(!a.colours)return [];
  const cols=a.colours.map((c,i)=>({...c,order:i})),n=cols.length;
  const map=new Map(cols.map((c,i)=>[c.key,i])),indices=new Uint8Array(w*h);
  for(let p=0,d=0;p<indices.length;p++,d+=4)indices[p]=map.get(pixelKey(rgba[d],rgba[d+1],rgba[d+2],rgba[d+3]));
  const edges=new Uint32Array(n*n);
  for(let p=0;p<indices.length;p++){
    const x=indices[p];
    if(p%w){const y=indices[p-1];if(x!==y){edges[x*n+y]++;edges[y*n+x]++;}}
    if(p>=w){const y=indices[p-w];if(x!==y){edges[x*n+y]++;edges[y*n+x]++;}}
  }
  let start=0;
  for(let i=1;i<n;i++)if(cols[i].count>cols[start].count)start=i;
  const used=new Uint8Array(n),order=[start];used[start]=1;
  while(order.length<n){
    const last=order[order.length-1];let best=-1,gain=-1,distance=Infinity;
    for(let i=0;i<n;i++)if(!used[i]){
      const x=cols[last],y=cols[i],g=edges[last*n+i];
      const d=(x.r-y.r)**2+(x.g-y.g)**2+(x.b-y.b)**2+2*(x.a-y.a)**2;
      if(g>gain||g===gain&&d<distance){best=i;gain=g;distance=d;}
    }
    used[best]=1;order.push(best);
  }
  const rank=new Int32Array(n);order.forEach((c,i)=>rank[c]=i);
  const hubs=[makeForm(rgba,w,h,3,cols,'first'),makeForm(rgba,w,h,3,cols,'count'),
    makeForm(rgba,w,h,3,cols.map((c,i)=>({...c,order:rank[i]})),'first')];
  for(let i=0;i<hubs.length;i++)hubs[i].hub=['first','count','adjacency'][i];
  // Compact truecolor remains a measured candidate alongside indexed PNGs.
  if(!a.grey){hubs.push(makeForm(rgba,w,h,a.opaque?2:6));if(a.opaque)hubs.push(makeForm(rgba,w,h,6));}
  return hubs;
}
// Build the PNG scanlines for a fixed filter, or choose a filter on each row
// using either signed residual magnitude or the number of distinct byte pairs.
function makeFiltered(form,w,h,choice){
  const {samples,bpp}=form,stride=w*bpp,raw=new Uint8Array(h*(stride+1));
  const adaptive=choice==='adaptive',paired=adaptive?new Uint8Array(raw.length):null,hybrid=adaptive?new Uint8Array(raw.length):null;
  const tmp=Array.from({length:5},()=>new Uint8Array(stride));
  const pairSeen=new Uint32Array(65536);
  let prev=null,stamp=0;
  for(let y=0;y<h;y++){
    const cur=samples.subarray(y*stride,(y+1)*stride),off=y*(stride+1);
    if(adaptive||choice==='minsum'||choice==='pairs'){
      let best=Infinity,bestPair=Infinity,bestHybrid=Infinity,type=0,pairType=0,hybridType=0;
      for(let t=0;t<5;t++){
        const out=tmp[t];
        for(let i=0;i<stride;i++){
          const l=i>=bpp?cur[i-bpp]:0,u=prev?prev[i]:0,ul=prev&&i>=bpp?prev[i-bpp]:0;
          const pred=t===0?0:t===1?l:t===2?u:t===3?((l+u)>>1):paeth(l,u,ul);
          out[i]=(cur[i]-pred)&255;
        }
        let sum=0,pairs=0;
        if(adaptive||choice==='minsum'){
          for(let i=0;i<stride;i++){const v=out[i];sum+=v<128?v:256-v;}
        }
        if(adaptive||choice==='pairs'){
          const stampValue=++stamp;
          for(let i=1;i<stride;i++){
            const pair=(out[i-1]<<8)|out[i];
            if(pairSeen[pair]!==stampValue){pairSeen[pair]=stampValue;pairs++;}
          }
        }
        const cost=choice==='pairs'?pairs:sum;
        if(cost<best){best=cost;type=t;}
        if(adaptive&&pairs<bestPair){bestPair=pairs;pairType=t;}
        if(adaptive&&sum+16*pairs<bestHybrid){bestHybrid=sum+16*pairs;hybridType=t;}
      }
      raw[off]=type;raw.set(tmp[type],off+1);
      if(adaptive){paired[off]=pairType;paired.set(tmp[pairType],off+1);hybrid[off]=hybridType;hybrid.set(tmp[hybridType],off+1);}
    }else{
      const type=choice,out=raw.subarray(off+1,off+1+stride);
      for(let i=0;i<stride;i++){
        const l=i>=bpp?cur[i-bpp]:0,u=prev?prev[i]:0,ul=prev&&i>=bpp?prev[i-bpp]:0;
        const pred=type===0?0:type===1?l:type===2?u:type===3?((l+u)>>1):paeth(l,u,ul);
        out[i]=(cur[i]-pred)&255;
      }
      raw[off]=type;
    }
    prev=cur;
  }
  return adaptive?[raw,paired,hybrid]:raw;
}
async function createCEngine(){
  const wasi={};
  for(const name of ['fd_write','fd_read','fd_close','fd_seek','fd_fdstat_get','path_open','environ_get','environ_sizes_get','args_get','args_sizes_get','random_get','sched_yield','poll_oneoff','fd_prestat_get','fd_prestat_dir_name'])wasi[name]=()=>0;
  wasi.proc_exit=code=>{throw Error(`WASI exit ${code}`);};
  const {instance}=await WebAssembly.instantiate(Buffer.from(ENGINE_WASM_BASE64,'base64'),{wasi_snapshot_preview1:wasi});
  const ex=instance.exports;ex._initialize?.();
  return function compressC(raw,chain,passes,blockSize,adaptiveBudget,split,legacy=false,floorPasses=0,layoutThreshold=0,adaptiveOrder=0,adaptivePasses=1,matchRefinement=0,viterbi=0,viterbiPasses=0,scanlineStride=0){
    ex.ce_set_scanline_stride(scanlineStride);
    ex.ce_set_viterbi(viterbi);
    ex.ce_set_viterbi_passes(viterbiPasses);
    ex.ce_set_match_refinement(matchRefinement);
    ex.ce_set_adaptive_order(adaptiveOrder);
    ex.ce_set_adaptive_passes(adaptivePasses);
    ex.ce_set_legacy_mode(legacy?1:0);
    ex.ce_set_floor_passes(floorPasses);
    ex.ce_set_layout_threshold(layoutThreshold);
    const ptr=ex.malloc(Math.max(1,raw.length));if(!ptr)throw Error('WASM allocation failed');
    try{
      new Uint8Array(ex.memory.buffer).set(raw,ptr);
      const n=ex.ce_compress(ptr,raw.length,chain,passes,blockSize,adaptiveBudget,split);
      if(n<0)throw Error('WASM compression failed');
      const at=ex.ce_out_ptr(),z=Buffer.from(new Uint8Array(ex.memory.buffer).subarray(at,at+n));
      if(!inflateSync(z).equals(Buffer.from(raw)))throw Error('WASM round-trip failed');
      return z;
    }finally{ex.ce_reset();ex.free(ptr);}
  };
}
// A bounded zlib seed search leaves most of the work for C. Complete PNG size,
// including palette and transparency chunks, decides each retained winner.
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
function sameBytes(a,b){
  return a===b||!!a&&!!b&&a.length===b.length&&Buffer.from(a.buffer,a.byteOffset,a.byteLength).equals(Buffer.from(b.buffer,b.byteOffset,b.byteLength));
}
function encode(rgba,w,h){
  let best=null;const seenForms=[],sampleCaches=[];
  for(const f of formsFor(rgba,w,h)){
    // Later byte-identical forms cannot win a strict tie.
    if(seenForms.some(old=>old.ct===f.ct&&old.bpp===f.bpp&&sameBytes(old.samples,f.samples)&&sameBytes(old.plte,f.plte)&&sameBytes(old.trns,f.trns)))continue;
    seenForms.push(f);
    // Equal sample bytes and byte width produce equal filters/zlib bytes even
    // when PNG colour type or palette overhead differs. Keep judging each form.
    let cache=sampleCaches.find(old=>old.bpp===f.bpp&&sameBytes(old.samples,f.samples));
    if(!cache){cache={bpp:f.bpp,samples:f.samples,adaptive:null,choices:new Map()};sampleCaches.push(cache);}
    const choices=f.ct===3?[0]:[0,'minsum','pairs'];
    let formBest=null;
    for(const choice of choices){
      let memo=cache.choices.get(choice);
      if(!memo){
        if(choice==='minsum')cache.adaptive=makeFiltered(f,w,h,'adaptive');
        const raw=choice==='minsum'?cache.adaptive[0]:choice==='pairs'?cache.adaptive[1]:makeFiltered(f,w,h,choice);
        memo={raw,zs:DEFLATE_OPTS.map((opts,k)=>k===2||k===(choice===0?0:1)?deflateSync(raw,opts):null)};cache.choices.set(choice,memo);
      }
      for(let k=0;k<DEFLATE_OPTS.length;k++){
        const raw=memo.raw,z=memo.zs[k],opts=DEFLATE_OPTS[k];
        if(!z)continue;
        const size=z.length+(f.plte?f.plte.length+12:0)+(f.trns?f.trns.length+12:0);
        if(!formBest||size<formBest.size)formBest={size,z,raw,form:f,choice,opt:opts,ct:f.ct};
      }
    }
    formBest.adaptiveRaw=cache.adaptive?cache.adaptive[2]:formBest.raw;
    if(!best||formBest.size<best.size)best=formBest;
  }
  const raw=best.raw;
  if(!inflateSync(best.z).equals(Buffer.from(raw)))throw Error('zlib round-trip failed');
  return {raw,unfiltered:best.choice===0,z:best.z,ct:best.form.ct,plte:best.form.plte,trns:best.form.trns,adaptiveRaw:best.adaptiveRaw,w,h};
}
// Finish and write every zlib seed answer before custom work.
const candidates=[];
for(const id of readdirSync(I).sort()){
  const src=readFileSync(join(I,id,'image.png'));
  let output=src;
  try{
    const im=decode(new Uint8Array(src.buffer,src.byteOffset,src.byteLength));
    const c=encode(im.rgba,im.width,im.height);
    const alternatives=[];
    for(const f of paletteHubs(im.rgba,im.width,im.height)){
      const raw=makeFiltered(f,im.width,im.height,0);
      if(c.ct===f.ct&&sameBytes(c.raw,raw)&&sameBytes(c.plte,f.plte)&&sameBytes(c.trns,f.trns))continue;
      if(alternatives.some(old=>old.ct===f.ct&&sameBytes(old.raw,raw)&&sameBytes(old.plte,f.plte)&&sameBytes(old.trns,f.trns)))continue;
      alternatives.push({raw,ct:f.ct,plte:f.plte,trns:f.trns,hub:f.hub});
    }
    candidates.push({id,...c,alternatives});
    output=makePng(c.w,c.h,c.ct,c.z,c.plte,c.trns);
  }catch(err){
    // Preserve the supplied valid PNG if the baseline encoder cannot handle this input.
  }
  mkdirSync(join(O,id),{recursive:true});
  writeFileSync(join(O,id,'image.png'),output);
}
// RGB/RGBA images first, largest existing streams first within each group.
candidates.sort((a,b)=>Number(b.ct===2||b.ct===6)-Number(a.ct===2||a.ct===6)||b.z.length-a.z.length||(a.id<b.id?-1:a.id>b.id?1:0));
// Complete the banked C path before the Viterbi and alternate-form trials.
const compressC=await createCEngine();
function overhead(c){return 57+(c.plte?c.plte.length+12:0)+(c.trns?c.trns.length+12:0);}
function publish(c,z,form=c){
  if(z.length+overhead(form)<c.bestSize){
    const png=makePng(c.w,c.h,form.ct,z,form.plte,form.trns);
    writeFileSync(join(O,c.id,'image.png'),png);
    c.bestSize=png.length;
  }
}
for(const c of candidates){
  c.bestSize=c.z.length+overhead(c);
  const small=c.raw.length<=FULL_REFINEMENT_BYTES;
  const probes=small?[]:[
    {raw:c.raw,chain:64,passes:small?3:c.unfiltered?2:LARGE_PASSES,block:BLOCK_SIZE,budget:ADAPTIVE_BUDGET,split:400,legacy:false,floor:small?0:1,layout:small?SMALL_LAYOUT:LARGE_LAYOUT},
    {raw:c.raw,chain:small?256:0,passes:1,block:BLOCK_SIZE,budget:small?ADAPTIVE_BUDGET:0,split:small?400:0,legacy:small,floor:0,layout:0},
    {raw:c.adaptiveRaw,chain:0,passes:1,block:262144,budget:0,split:0,legacy:false,floor:0,layout:0}
  ];
  for(const q of probes){
    // Literal-only Deflate spends at least one bit per input byte, plus zlib's
    // six wrapper bytes. This bound also covers stored blocks.
    if(q.chain<=0&&Math.ceil(q.raw.length/8)+6+overhead(c)>=c.bestSize)continue;
    try{publish(c,compressC(q.raw,q.chain,q.passes,q.block,q.budget,q.split,q.legacy,q.floor,q.layout,2,c.unfiltered?1:REGION_PASSES,0,c.ct===3||c.ct===6?4:VITERBI_GRID,VITERBI_PASSES,q.raw.length/c.h));}
    catch(err){/* Retain the smallest complete, verified candidate already written. */}
  }
}
for(const c of candidates){
  if(c.raw.length>FULL_REFINEMENT_BYTES)continue;
  try{publish(c,compressC(c.raw,SMALL_CHAIN,SMALL_PASSES,BLOCK_SIZE,ADAPTIVE_BUDGET,SMALL_SPLIT,false,0,0,0,1,SMALL_MATCH_PASSES,c.ct===3||c.ct===6?4:VITERBI_GRID,VITERBI_PASSES,c.raw.length/c.h));}
  catch(err){/* Keep the smallest verified candidate already published. */}
}
for(const c of candidates)for(const f of c.alternatives){
  try{
    publish(c,compressC(f.raw,32,1,BLOCK_SIZE,0,400),f);
    if(c.ct===3&&f.hub==='first'&&f.raw.length<=FULL_REFINEMENT_BYTES)publish(c,compressC(f.raw,SMALL_CHAIN,SMALL_PASSES,BLOCK_SIZE,ADAPTIVE_BUDGET,SMALL_SPLIT,false,0,0,0,1,SMALL_MATCH_PASSES,4,1,f.raw.length/c.h),f);
  }catch(err){/* Preserve the complete winner, including its colour-model overhead. */}
}
