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
// Work limits depend only on filtered input bytes, never elapsed execution time.
const CHAIN_LIMIT=64;
const BLOCK_SIZE=131072;
// Streams above 1 MiB get one fixed-block DP pass; smaller streams get three.
// One additional adaptive-block pass visits at most 2 MiB per stream.
const FULL_REFINEMENT_BYTES=1048576;
const LARGE_REFINEMENT_BYTES=0;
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
  return function compressC(raw,chain,passes,blockSize,adaptiveBudget,split){
    const ptr=ex.malloc(raw.length);if(!ptr)throw Error('WASM allocation failed');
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
    // The two adaptive heuristics use exactly the same five residual rows.
    // Share their calculation while retaining the original candidate/tie order.
    let adaptive=null,hybrid=null,formBest=null;
    for(const choice of choices){
      if(choice==='minsum'){adaptive=makeFiltered(f,w,h,'adaptive');hybrid=adaptive[2];}
      const raw=choice==='minsum'?adaptive[0]:choice==='pairs'?adaptive[1]:makeFiltered(f,w,h,choice);
      for(const opts of DEFLATE_OPTS){
        const z=deflateSync(raw,opts);
        const size=z.length+(f.plte?f.plte.length+12:0)+(f.trns?f.trns.length+12:0);
        if(!formBest||size<formBest.size)formBest={
          size,z,raw,form:f,choice,opt:opts,ct:f.ct
        }
        ;
      }
    }
    formBest.adaptiveRaw=hybrid;
    if(!best||formBest.size<best.size)best=formBest;
  }
  const raw=best.raw;
  if(!inflateSync(best.z).equals(Buffer.from(raw)))throw Error('zlib round-trip failed');
  return {raw,z:best.z,ct:best.form.ct,plte:best.form.plte,trns:best.form.trns,adaptiveRaw:best.adaptiveRaw,w,h};
}
// RFC 1951 tables. All bit codes are emitted least significant bit first.
const LEN_BASE=[3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258];
const LEN_EXTRA=[0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0];
const DIST_BASE=[1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577];
const DIST_EXTRA=[0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13];
const DC=new Uint8Array(32769);
// Literal/length symbol needs nine bits.
const LS=new Uint16Array(259);
for(let l=3;l<=258;l++){let c=0;while(c<28&&l>=LEN_BASE[c+1])c++;LS[l]=257+c;}
for(let c=0;c<30;c++)for(let d=DIST_BASE[c];d<(c===29?32769:DIST_BASE[c+1]);d++)DC[d]=c;
function huffman(freq,limit){
  const live=[];
  for(let s=0;s<freq.length;s++)if(freq[s])live.push(s);
  if(!live.length)live.push(0);
  if(live.length===1)live.push(live[0]===0?1:0);
  const nodes=live.map(s=>({f:freq[s]||1,s,left:null,right:null}));
  const queue=nodes.slice();
  while(queue.length>1){
    queue.sort((a,b)=>a.f-b.f||a.s-b.s);
    const a=queue.shift(),b=queue.shift();
    queue.push({f:a.f+b.f,s:Math.min(a.s,b.s),left:a,right:b});
  }
  const counts=new Int32Array(limit+1);
  function visit(n,d){if(n.left){visit(n.left,d+1);visit(n.right,d+1);}else counts[Math.min(limit,d)]++;}
  visit(queue[0],0);
  let slots=0;
  for(let l=1;l<=limit;l++)slots+=counts[l]*(1<<(limit-l));
  while(slots>(1<<limit)){
    let l=limit-1;while(!counts[l])l--;
    counts[l]--;counts[l+1]+=2;counts[limit]--;slots--;
  }
  live.sort((a,b)=>(freq[a]||1)-(freq[b]||1)||a-b);
  const lengths=new Uint8Array(freq.length);
  let k=0;
  for(let l=limit;l>=1;l--)for(let j=0;j<counts[l];j++)lengths[live[k++]]=l;
  return lengths;
}
function codes(lengths){
  const count=new Uint16Array(16),next=new Uint16Array(16),out=new Uint16Array(lengths.length);
  for(const l of lengths)if(l)count[l]++;
  let n=0;
  for(let l=1;l<=15;l++){n=(n+count[l-1])<<1;next[l]=n;}
  for(let s=0;s<lengths.length;s++){
    const l=lengths[s];let x=next[l]++,r=0;
    for(let j=0;j<l;j++){r=(r<<1)|(x&1);x>>>=1;}out[s]=r;
  }
  return out;
}
function codeLengthRuns(ll,dd){
  let nl=ll.length;while(nl>257&&!ll[nl-1])nl--;
  let nd=dd.length;while(nd>1&&!dd[nd-1])nd--;
  const seq=[...ll.subarray(0,nl),...dd.subarray(0,nd)],runs=[],freq=new Uint32Array(19);
  function add(s,v=0,n=0){runs.push([s,v,n]);freq[s]++;}
  for(let i=0;i<seq.length;){
    const v=seq[i];let n=1;while(i+n<seq.length&&seq[i+n]===v)n++;i+=n;
    if(v===0){
      while(n>=11){const k=Math.min(n,138);add(18,k-11,7);n-=k;}
      if(n>=3){add(17,n-3,3);n=0;}while(n-->0)add(0);
    }else{
      add(v);n--;while(n>=3){const k=Math.min(n,6);add(16,k-3,2);n-=k;}while(n-->0)add(v);
    }
  }
  const cl=huffman(freq,7),order=[16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15];
  let nc=19;while(nc>4&&!cl[order[nc-1]])nc--;
  let bits=14+3*nc;for(const [s,v,n] of runs)bits+=cl[s]+n;
  return {nl,nd,nc,runs,cl,order,bits};
}
class BitWriter {
  out; at=0; hold=0; n=0;
  constructor(cap){this.out=new Uint8Array(cap);}
  put(v,n){this.hold|=v<<this.n;this.n+=n;while(this.n>=8){this.out[this.at++]=this.hold&255;this.hold>>>=8;this.n-=8;}}
  align(){if(this.n)this.put(0,8-this.n);}
}
function tokenStats(raw,start,end,lens,dists){
  const lf=new Uint32Array(286),df=new Uint32Array(30);lf[256]=1;
  for(let p=start;p<end;){const l=lens[p];if(l>=3){lf[LS[l]]++;df[DC[dists[p]]]++;p+=l;}else{lf[raw[p]]++;p++;}}
  return {lf,df};
}
function emitBlock(w,raw,start,end,lens,dists,final){
  const {lf,df}=tokenStats(raw,start,end,lens,dists),ll=huffman(lf,15),dd=huffman(df,15),hdr=codeLengthRuns(ll,dd);
  const fl=new Uint8Array(288);for(let s=0;s<288;s++)fl[s]=s<144?8:s<256?9:s<280?7:8;
  const fd=new Uint8Array(32).fill(5);
  let dynamic=3+hdr.bits,fixed=3;
  for(let s=0;s<286;s++){dynamic+=lf[s]*ll[s];fixed+=lf[s]*fl[s];if(s>=257){dynamic+=lf[s]*LEN_EXTRA[s-257];fixed+=lf[s]*LEN_EXTRA[s-257];}}
  for(let s=0;s<30;s++){dynamic+=df[s]*(dd[s]+DIST_EXTRA[s]);fixed+=df[s]*(5+DIST_EXTRA[s]);}
  const stored=(end-start)*8+40*Math.ceil((end-start)/65535)+7;
  if(end>start&&stored<Math.min(dynamic,fixed)){
    for(let p=start;p<end;){const n=Math.min(65535,end-p);w.put(final&&p+n===end?1:0,3);w.align();w.put(n,16);w.put(n^65535,16);for(let i=0;i<n;i++)w.put(raw[p+i],8);p+=n;}return;
  }
  const useFixed=fixed<dynamic,lit=useFixed?fl:ll,dist=useFixed?fd:dd,lc=codes(lit),dc=codes(dist);
  w.put((final?1:0)|(useFixed?2:4),3);
  if(!useFixed){
    w.put(hdr.nl-257,5);w.put(hdr.nd-1,5);w.put(hdr.nc-4,4);
    for(let i=0;i<hdr.nc;i++)w.put(hdr.cl[hdr.order[i]],3);
    const cc=codes(hdr.cl);for(const [s,v,n] of hdr.runs){w.put(cc[s],hdr.cl[s]);if(n)w.put(v,n);}
  }
  for(let p=start;p<end;){const l=lens[p];if(l>=3){
    const c=LS[l],d=dists[p],ds=DC[d];w.put(lc[c],lit[c]);w.put(l-LEN_BASE[c-257],LEN_EXTRA[c-257]);w.put(dc[ds],dist[ds]);w.put(d-DIST_BASE[ds],DIST_EXTRA[ds]);p+=l;
  }else{w.put(lc[raw[p]],lit[raw[p]]);p++;}}
  w.put(lc[256],lit[256]);
}
// Keep progressively longer matches: the nearest match remains available to the parser.
function findMatches(raw,chainLimit=CHAIN_LIMIT){
  const n=raw.length,K=4,ml=new Uint16Array(n*K),md=new Uint16Array(n*K),prev=new Int32Array(n),head=new Int32Array(65536).fill(-1);
  let oldLen=0,oldDist=0,nearLen=0,nearDist=0;
  for(let p=0;p<n-2;p++){
    const hash=((raw[p]*251+raw[p+1])*251+raw[p+2])&65535;
    let q=head[hash];prev[p]=q;head[hash]=p;
    const max=Math.min(258,n-p),min=Math.max(0,p-32768);let best=2,k=0;
    // A match at p-1 also guarantees a match one byte shorter at p.
    if(oldLen>3&&oldDist<=p){best=oldLen-1;while(best<max&&raw[p+best]===raw[p-oldDist+best])best++;ml[p*K]=best;md[p*K]=oldDist;k=1;}
    for(let tries=0;q>=min&&q>=0&&tries<chainLimit&&best<max;tries++,q=prev[q]){
      if(raw[q+best]!==raw[p+best]||raw[q]!==raw[p]||raw[q+1]!==raw[p+1]||raw[q+2]!==raw[p+2])continue;
      let l=3;while(l<max&&raw[q+l]===raw[p+l])l++;
      if(l>best){best=l;const slot=p*K+Math.min(k,K-1);ml[slot]=l;md[slot]=p-q;k++;}
    }
    // Also preserve the nearest short match if a propagated long match skipped it.
    q=prev[p];
    if(k&&q>=min&&q>=0&&p-q<md[p*K]&&raw[q]===raw[p]&&raw[q+1]===raw[p+1]&&raw[q+2]===raw[p+2]){
      let l=nearDist===p-q?Math.max(3,nearLen-1):3;while(l<max&&raw[q+l]===raw[p+l])l++;
      nearLen=l;nearDist=p-q;
      const slot=p*K+(k<K?k:K-2);ml[slot]=l;md[slot]=p-q;
    }else nearLen=0;
    if(best>=3){oldLen=best;let slot=p*K;for(let j=1;j<K;j++)if(ml[p*K+j]>ml[slot])slot=p*K+j;oldDist=md[slot];oldLen=ml[slot];}else oldLen=0;
  }
  return {ml,md};
}
const PARSE_LENGTHS=[];
for(let l=3;l<=258;l++)if(l<=18||l===258||LS[l]!==LS[l+1])PARSE_LENGTHS.push(l);
function optimalParse(raw,matches,blockSize=BLOCK_SIZE,refinementBytes=raw.length<=FULL_REFINEMENT_BYTES?raw.length:LARGE_REFINEMENT_BYTES,onParse=null,passes=raw.length<=FULL_REFINEMENT_BYTES?3:1,extraBytes=2097152){
  const n=raw.length,lens=new Uint16Array(n),dists=new Uint16Array(n),cost=new Float64Array(n+1),{ml,md}=matches,blocks=[];
  // Seed the model with a longest-match parse, including all literal symbols with pseudocounts.
  for(let p=0;p<n;){let l=0,d=0;for(let k=0;k<4;k++)if(ml[p*4+k]>l){l=ml[p*4+k];d=md[p*4+k];}lens[p]=l;dists[p]=d;p+=l||1;}
  for(let start=0;start<n;){let end=Math.min(n,start+blockSize); // Do not cut a seed match at the boundary.
    let p=start;while(p<end)p+=lens[p]||1;end=Math.min(p,n);blocks.push([start,end]);start=end;
  }
  if(!blocks.length)blocks.push([0,0]);
  const cuts=entropyCuts(raw,lens,dists);
  function parseBlock(start,end){
      const {lf,df}=tokenStats(raw,start,end,lens,dists),lc=new Float64Array(286),dc=new Float64Array(30),lengthCost=new Float64Array(259);
      let lt=0,dt=0;for(const f of lf)lt+=f;for(const f of df)dt+=f;
      for(let s=0;s<286;s++)lc[s]=Math.log2(lt+286)-Math.log2(lf[s]+1);
      for(let s=0;s<30;s++)dc[s]=Math.log2(dt+30)-Math.log2(df[s]+1)+DIST_EXTRA[s];
      for(let l=3;l<=258;l++)lengthCost[l]=lc[LS[l]]+LEN_EXTRA[LS[l]-257];
      cost[end]=0;
      for(let p=end-1;p>=start;p--){
        let best=cost[p+1]+lc[raw[p]],bl=0,bd=0;
        for(let k=0;k<4;k++){
          const at=p*4+k,max=Math.min(ml[at],end-p);if(max<3)continue;
          const d=md[at],base=dc[DC[d]];
          // Equal maximum lengths expose identical edges. Evaluate only the cheapest
          // distance; preserve the first candidate when costs tie.
          let dominated=false;
          for(let j=0;j<4;j++)if(j!==k&&Math.min(ml[p*4+j],end-p)===max){
            const other=dc[DC[md[p*4+j]]];
            if(other<base||(other===base&&j<k)){dominated=true;break;}
          }
          if(dominated)continue;
          // At most 145 edges/position: one literal plus four times
          // (33 fixed lengths + three match-end lengths), including duplicates.
          for(let j=0;j<PARSE_LENGTHS.length;j++){
            const l=PARSE_LENGTHS[j];if(l>=max)break;
            const v=cost[p+l]+lengthCost[l]+base;if(v<best){best=v;bl=l;bd=d;}
          }
          for(let l=Math.max(3,max-2);l<=max;l++){
            const v=cost[p+l]+lengthCost[l]+base;if(v<best){best=v;bl=l;bd=d;}
          }
        }
        cost[p]=best;lens[p]=bl;dists[p]=bd;
      }
  }
  // Fixed-block passes preserve the banked first and second candidates.
  // Only complete adaptive blocks fitting the remaining work budget are refined.
  for(let it=0;it<passes;it++){
    if(it>=1&&blocks[0][1]>refinementBytes)break;
    for(const [start,end] of blocks){
      if(it>=1&&end>Math.min(n,refinementBytes))break;
      parseBlock(start,end);
    }
    if(onParse)onParse({lens,dists,blocks,cuts});
  }
  if(extraBytes){
    const adaptive=reblock(raw,{lens,dists,blocks},cuts);
    let remaining=extraBytes;
    for(const [start,end] of adaptive.blocks)if(end-start<=remaining){parseBlock(start,end);remaining-=end-start;}
    if(onParse)onParse({...adaptive,cuts});
    return adaptive;
  }
  return {lens,dists,blocks};
}
function writeParsed(raw,parsed){
  const w=new BitWriter(raw.length+65536);w.put(0x78,8);w.put(0xda,8);
  for(let i=0;i<parsed.blocks.length;i++){const [s,e]=parsed.blocks[i];emitBlock(w,raw,s,e,parsed.lens,parsed.dists,i===parsed.blocks.length-1);}
  w.align();let a=1,b=0;
  for(let p=0;p<raw.length;){const end=Math.min(raw.length,p+5552);for(;p<end;p++){a+=raw[p];b+=a;}a%=65521;b%=65521;}
  w.put(b>>>8,8);w.put(b&255,8);w.put(a>>>8,8);w.put(a&255,8);
  const z=w.out.slice(0,w.at),check=inflateSync(z);
  if(!Buffer.from(raw.buffer,raw.byteOffset,raw.byteLength).equals(check))throw Error('custom deflate round-trip failed');
  return z;
}
function customDeflate(raw,blockSize=BLOCK_SIZE,chain=CHAIN_LIMIT,refinementBytes=raw.length<=FULL_REFINEMENT_BYTES?raw.length:LARGE_REFINEMENT_BYTES,onBest=null){
  const matches=findMatches(raw,chain);
  let best=null;
  optimalParse(raw,matches,blockSize,refinementBytes,parsed=>{
    const z=writeParsed(raw,parsed);if(!best||z.length<best.length){best=z;if(onBest)onBest(best);}
    const split=writeParsed(raw,reblock(raw,parsed,parsed.cuts));
    if(split.length<best.length){best=split;if(onBest)onBest(best);}
  });
  return best;
}

// Find at most eight entropy shifts in the greedy seed token stream.
function entropyCuts(raw,lens,dists){
  const step=16384,points=[0],hist=[new Uint32Array(316)];
  let freq=new Uint32Array(316),next=step;
  for(let p=0;p<raw.length;){
    const l=lens[p];if(l>=3){freq[LS[l]]++;freq[286+DC[dists[p]]]++;p+=l;}else{freq[raw[p]]++;p++;}
    if(p>=next&&p<raw.length){points.push(p);hist.push(freq.slice());next=p+step;}
  }
  points.push(raw.length);hist.push(freq.slice());
  function entropy(a,b){let l=0,d=0,sum=0;for(let s=0;s<316;s++){const f=hist[b][s]-hist[a][s];if(f){sum-=f*Math.log2(f);if(s<286)l+=f;else d+=f;}}return sum+(l?l*Math.log2(l):0)+(d?d*Math.log2(d):0);}
  const segments=[{a:0,b:points.length-1}],cuts=[];
  for(let k=0;k<8;k++){
    let gain=400,chosen=null;
    for(const seg of segments){
      if(seg.checked)continue;
      const before=entropy(seg.a,seg.b);let local=400,at=-1;
      for(let j=seg.a+1;j<seg.b;j++)if(points[j]-points[seg.a]>=32768&&points[seg.b]-points[j]>=32768){const g=before-entropy(seg.a,j)-entropy(j,seg.b);if(g>local){local=g;at=j;}}
      seg.checked=true;seg.gain=local;seg.at=at;
    }
    for(const seg of segments)if(seg.at>=0&&seg.gain>gain){gain=seg.gain;chosen=seg;}
    if(!chosen)break;
    cuts.push(points[chosen.at]);segments.splice(segments.indexOf(chosen),1,{a:chosen.a,b:chosen.at},{a:chosen.at,b:chosen.b});
  }
  return cuts.sort((a,b)=>a-b);
}
function reblock(raw,parsed,cuts){
  const blocks=[];let start=0,p=0;
  for(const target of cuts){while(p<target)p+=parsed.lens[p]||1;if(p-start>=32768&&raw.length-p>=32768){blocks.push([start,p]);start=p;}}
  blocks.push([start,raw.length]);return {...parsed,blocks};
}

// Finish and write every round-1 answer before custom work.
const candidates=[];
for(const id of readdirSync(I).sort()){
  const src=readFileSync(join(I,id,'image.png'));
  let output=src;
  try{
    const im=decode(new Uint8Array(src.buffer,src.byteOffset,src.byteLength));
    const c=encode(im.rgba,im.width,im.height);
    candidates.push({id,...c});
    output=makePng(c.w,c.h,c.ct,c.z,c.plte,c.trns);
  }catch(err){
    // Preserve the supplied valid PNG if the baseline encoder cannot handle this input.
  }
  mkdirSync(join(O,id),{recursive:true});
  writeFileSync(join(O,id,'image.png'),output);
}
// RGB/RGBA images first, largest existing streams first within each group.
candidates.sort((a,b)=>Number(b.ct===2||b.ct===6)-Number(a.ct===2||a.ct===6)||b.z.length-a.z.length||(a.id<b.id?-1:a.id>b.id?1:0));
for(const c of candidates){
  let bestSize=c.z.length;
  try{
    customDeflate(c.raw,BLOCK_SIZE,CHAIN_LIMIT,c.raw.length<=FULL_REFINEMENT_BYTES?c.raw.length:LARGE_REFINEMENT_BYTES,z=>{
      // Publish only complete, inflate-verified strict improvements. Later work
      // cannot discard an already completed banked or round-5 candidate.
      if(z.length<bestSize){
        const png=makePng(c.w,c.h,c.ct,z,c.plte,c.trns);
        writeFileSync(join(O,c.id,'image.png'),png);
        bestSize=z.length;
      }
    });
  }catch(err){
    // Retain the smallest complete answer already published for this image.
  }finally{
    c.floorSize=bestSize;
  }
}

// Compare the retained TS winner and a per-row blend of signed residual
// magnitude with adjacent-pair diversity. Small streams get deeper C search.
const compressC=await createCEngine();
for(const c of candidates){
  try{
    const overhead=(c.plte?c.plte.length+12:0)+(c.trns?c.trns.length+12:0);
    let bestSize=(c.floorSize??c.z.length)+overhead,bestPng=null;
    const small=c.raw.length<=1048576;
    const adaptiveRaw=c.adaptiveRaw;if(!adaptiveRaw)throw Error('adaptive filter candidate missing');
    const probes=[
      {raw:c.raw,chain:small?256:0,passes:1,block:131072,budget:small?2097152:0,split:small?1:0},
      {raw:adaptiveRaw,chain:0,passes:1,block:262144,budget:0,split:0}
    ];
    for(const q of probes){
      const z=compressC(q.raw,q.chain,q.passes,q.block,q.budget,q.split);
      const size=z.length+overhead;
      if(size<bestSize){bestSize=size;bestPng=makePng(c.w,c.h,c.ct,z,c.plte,c.trns);}
    }
    if(bestPng)writeFileSync(join(O,c.id,'image.png'),bestPng);
  }catch(err){
    // An incomplete or invalid C candidate leaves the verified TS floor intact.
  }
}
