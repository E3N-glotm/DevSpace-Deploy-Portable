"use strict";
const fs=require("node:fs");
const path=require("node:path");
// Never let an ambient protocol option override the owner's explicit policy.
function cloudflareArgs(args,protocol){
  if(!["http2","quic"].includes(protocol))throw Error("Invalid Cloudflare protocol");
  const out=[];
  for(let i=0;i<args.length;i++){
    if(args[i]==="--protocol"){i++;continue;}
    if(args[i].startsWith("--protocol="))continue;
    out.push(args[i]);
  }
  const i=out.indexOf("tunnel");
  if(i<0)throw Error("Cloudflare tunnel command required");
  out.splice(i+1,0,"--protocol",protocol);
  return out;
}
function classifyLine(line){
  const lower=String(line).toLowerCase();
  if(lower.includes("failed to refresh dns local resolver"))return "dns";
  if(lower.includes("registered tunnel connection"))return "registered";
  if(/stream \d+ canceled by remote/.test(lower))return "cancelled";
  if(lower.includes("failed to dial a quic connection")||lower.includes("failed to dial to edge with quic"))return "quicDial";
  if(lower.includes("connection terminated"))return "terminated";
  if(lower.includes("serve tunnel error")||lower.includes("failed to serve tunnel connection"))return "transport";
  if(lower.includes("no recent network activity"))return "transport";
  return null;
}
class TunnelReliability {
  constructor({logFile,now=Date.now,windowMs=300000}={}){
    this.logFile=logFile;this.now=now;this.windowMs=windowMs;this.offset=0;
    this.partial="";this.events=[];this.sinceStart={};this.quicFallback=false;
    this.requestedQuic=false;this.lastPolicy=undefined;this.startedAt=0;
  }
  setPolicy(enabled){
    const changed=this.lastPolicy!==Boolean(enabled);
    if(changed){this.lastPolicy=Boolean(enabled);this.requestedQuic=Boolean(enabled);this.quicFallback=false;this.events=[];}
    return changed;
  }
  get protocol(){return this.requestedQuic&&!this.quicFallback?"quic":"http2";}
  start(){
    // Only observe new output of this owned child, not historical log lines.
    this.offset=0;try{this.offset=fs.statSync(this.logFile).size;}catch{}
    this.partial="";this.events=[];this.startedAt=this.now();
  }
  ingest(line){
    const kind=classifyLine(line);if(!kind)return;
    const now=this.now();
    this.sinceStart[kind]=(this.sinceStart[kind]||0)+1;
    // Multiple Cloudflared log lines can describe one incident. Bucket
    // termination/dial by connection index and 15 s for fallback decisions.
    const match=String(line).match(/\bconnIndex=(\d+)/);
    this.events.push({kind,at:now,connection:match?match[1]:"?"});
    this.prune();
  }
  prune(){const cutoff=this.now()-this.windowMs;this.events=this.events.filter(e=>e.at>=cutoff).slice(-4096);}
  poll(){
    if(!this.logFile)return;
    let fd;
    try{
      fd=fs.openSync(this.logFile,"r");const size=fs.fstatSync(fd).size;
      if(size<this.offset){this.offset=0;this.partial="";}
      const length=Math.min(size-this.offset,256*1024);
      if(length>0){
        const buf=Buffer.alloc(length);const n=fs.readSync(fd,buf,0,length,this.offset);this.offset+=n;
        const lines=(this.partial+buf.subarray(0,n).toString("utf8")).split(/\r?\n/);
        this.partial=(lines.pop()||"").slice(-4096);for(const line of lines)this.ingest(line);
      }
    }catch{}finally{if(fd!==undefined)fs.closeSync(fd);}
    this.prune();
  }
  snapshot(){
    this.prune();const recent={};
    for(const e of this.events)recent[e.kind]=(recent[e.kind]||0)+1;
    const incidents=new Set(this.events.filter(e=>["quicDial","terminated","transport"].includes(e.kind))
      .map(e=>Math.floor(e.at/15000)+":"+e.connection)).size;
    const dnsDegraded=(recent.dns||0)>=1;
    return {requestedProtocol:this.requestedQuic?"quic":"http2",effectiveProtocol:this.protocol,
      quicFallback:this.quicFallback,windowMs:this.windowMs,recent,total:{...this.sinceStart},
      incidents,dnsDegraded,degraded:incidents>=3||dnsDegraded};
  }
  shouldFallback(){
    const s=this.snapshot();
    // A user-enabled QUIC preference is not an obligation to keep a broken
    // UDP tunnel. No fallback solely on client cancellation or DNS warning.
    return this.protocol==="quic"&&this.now()-this.startedAt>=20000&&
      s.incidents>=3&&(s.recent.quicDial>=1||s.recent.terminated>=2);
  }
  fallback(){if(this.protocol!=="quic")return false;this.quicFallback=true;return true;}
}
module.exports={cloudflareArgs,classifyLine,TunnelReliability};
