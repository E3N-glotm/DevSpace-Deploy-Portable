"use strict";
// Durable two-generation snapshots for critical, non-ephemeral Portable JSON.
// Snapshots are never treated as new configuration; only a previously validated
// and checksummed value can be restored. No logs contain JSON or credentials.
const fs=require("node:fs");
const path=require("node:path");
const crypto=require("node:crypto");
const MAX_BYTES=2*1024*1024;
const SHA=b=>crypto.createHash("sha256").update(b).digest("hex");
const copies=file=>[file+".last-good-a",file+".last-good-b"];
function failure(code,cause){
 const e=new Error(code+(cause?" ("+cause+")":""));e.code=code;return e;
}
function parse(data,validate){
 if(!Buffer.isBuffer(data)||data.length===0||data.length>MAX_BYTES||
    !data.some(b=>b!==0))throw failure("SSH_CONFIG_CORRUPT");
 let value;
 try{value=JSON.parse(data.toString("utf8").replace(/^\uFEFF/,""));}
 catch{throw failure("SSH_CONFIG_CORRUPT");}
 try{if(validate(value)!==true)throw Error("schema");}
 catch{throw failure("SSH_CONFIG_CORRUPT");}
 return value;
}
function syncDirectory(file){
 if(process.platform==="win32")return; // Win32 flushes file data; directory handles are not portable.
 let fd;
 try{fd=fs.openSync(path.dirname(file),"r");fs.fsyncSync(fd);}
 finally{if(fd!==undefined)fs.closeSync(fd);}
}
function atomicBytes(file,body,{before=null,restrict=null}={}){
 fs.mkdirSync(path.dirname(file),{recursive:true});
 const tmp=file+".tmp-"+process.pid+"-"+crypto.randomBytes(8).toString("hex");
 let fd;
 try{
  fd=fs.openSync(tmp,"wx",0o600);
  let offset=0;
  while(offset<body.length)offset+=fs.writeSync(fd,body,offset,body.length-offset);
  fs.fsyncSync(fd);fs.closeSync(fd);fd=undefined;
  if(before!==null){
   let current;
   try{current=fs.readFileSync(file);}catch(e){if(e.code!=="ENOENT")throw e;}
   if((current||null)?.equals(before)!==true)throw failure("SSH_CONFIG_CONCURRENT_CHANGE");
  }
  fs.renameSync(tmp,file);
  syncDirectory(file);
  if(restrict)restrict(file);
 }finally{
  if(fd!==undefined)fs.closeSync(fd);
  try{fs.unlinkSync(tmp);}catch(e){if(e.code!=="ENOENT")throw e;}
 }
}
function loadCopy(file,validate){
 try{
  const stat=fs.lstatSync(file);
  if(!stat.isFile()||stat.isSymbolicLink())return null;
  const raw=fs.readFileSync(file);
  const record=JSON.parse(raw.toString("utf8"));
  if(record?.format!==1||record.name!==path.basename(file).replace(/\.last-good-[ab]$/,"")||
     !/^[0-9a-f]{64}$/.test(record.sha256)||
     typeof record.content!=="string"||record.content.length>MAX_BYTES*1.5)
     return null;
  const bytes=Buffer.from(record.content,"base64");
  if(SHA(bytes)!==record.sha256)return null;
  return {bytes,value:parse(bytes,validate),mtime:fs.statSync(file).mtimeMs};
 }catch{return null;}
}
function snapshots(file,validate){
 return copies(file).map(p=>({file:p,s:loadCopy(p,validate)})).filter(x=>x.s);
}
function maintainCopy(file,body,validate,restrict){
 const slots=copies(file),available=snapshots(file,validate);
 if(available.length===2 && available.some(x=>x.s.bytes.equals(body)))return;
 const missing=slots.filter(p=>!available.some(x=>x.file===p));
 const target=missing[0]||available.sort((a,b)=>a.s.mtime-b.s.mtime)[0].file;
 const record=Buffer.from(JSON.stringify({
  format:1,name:path.basename(file),sha256:SHA(body),content:body.toString("base64")
 })+"\n");
 atomicBytes(target,record,{restrict});
}
function ensureCopies(file,body,validate,restrict){
 maintainCopy(file,body,validate,restrict);
 maintainCopy(file,body,validate,restrict);
}
function preservedCorrupt(file,old){
 const target=file+".corrupt-"+SHA(old);
 try{
  const fd=fs.openSync(target,"wx",0o600);
  try{
   let pos=0;
   while(pos<old.length)pos+=fs.writeSync(fd,old,pos,old.length-pos);
   fs.fsyncSync(fd);
  }finally{fs.closeSync(fd);}
 }catch(e){if(e.code!=="EEXIST")throw e;}
 return target;
}
function rejectLink(file){
  try{
    const stat=fs.lstatSync(file);
    if(!stat.isFile()||stat.isSymbolicLink())
      throw failure("SSH_CONFIG_CORRUPT");
  }catch(e){if(e.code!=="ENOENT")throw e;}
}
function loadCriticalJson(file,validate,fallback,{restrict=null}={}){
 rejectLink(file);
 let current;
 try{current=fs.readFileSync(file);}
 catch(e){if(e.code!=="ENOENT")throw e;}
 if(current){
  try{
   const parsed=parse(current,validate);
   try{ensureCopies(file,current,validate,restrict);}
   catch(e){console.warn("SSH_CONFIG_BACKUP_WARNING "+path.basename(file)+" "+(e.code||"I/O"));}
   return parsed;
  }catch(e){if(e.code!=="SSH_CONFIG_CORRUPT")throw e;}
 }
 const viable=snapshots(file,validate).sort((a,b)=>b.s.mtime-a.s.mtime);
 if(!viable.length){
  if(!current&&fallback!==undefined)return fallback;
  throw failure("SSH_CONFIG_CORRUPT");
 }
 // Read twice before restoring: a concurrent writer may have repaired it.
 let latest;
 try{latest=fs.readFileSync(file);}
 catch(e){if(e.code!=="ENOENT")throw e;}
 if(!((current===undefined&&latest===undefined)||current?.equals(latest)))
   throw failure("SSH_CONFIG_CONCURRENT_CHANGE");
 if(current)preservedCorrupt(file,current);
 const winner=viable[0].s;
 atomicBytes(file,winner.bytes,{before:current||null,restrict});
 console.warn("SSH_CONFIG_RECOVERED "+path.basename(file)+" snapshot");
 return winner.value;
}
function writeCriticalJson(file,value,validate,{restrict=null}={}){
 rejectLink(file);
 const bytes=Buffer.from(JSON.stringify(value,null,2)+"\n");
 parse(bytes,validate);
 let old;
 try{old=fs.readFileSync(file);}catch(e){if(e.code!=="ENOENT")throw e;}
 if(old){
  try{parse(old,validate);}catch(e){
   if(e.code==="SSH_CONFIG_CORRUPT"){
    loadCriticalJson(file,validate,undefined,{restrict});
    old=fs.readFileSync(file);
   }else throw e;
  }
  // Fail the write if the old value cannot be protected before replacing it.
  ensureCopies(file,old,validate,restrict);
 }
 // The independent sidecar remains valid if power is lost during replacement.
 atomicBytes(file,bytes,{before:old||null,restrict});
 try{ensureCopies(file,bytes,validate,restrict);}
 catch(e){console.warn("SSH_CONFIG_BACKUP_WARNING "+path.basename(file)+" "+(e.code||"I/O"));}
 return value;
}
module.exports={loadCriticalJson,writeCriticalJson};
