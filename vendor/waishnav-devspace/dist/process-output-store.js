import {createHash,randomUUID} from "node:crypto";
import {mkdir,open,stat,rename,writeFile,readFile,readdir,rm} from "node:fs/promises";
import {resolve} from "node:path";
const MAX_LOG_BYTES=2*1024*1024*1024;
const MAX_COMPLETED_BYTES=4*1024*1024*1024;
const RETENTION_MS=7*24*60*60*1000;
const hash=(workspace,handle)=>createHash("sha256").update(JSON.stringify([workspace,handle])).digest("hex");
export class ProcessOutputStore{
    constructor(stateDir){this.dir=resolve(stateDir,"process-output-v1");this.active=new Map();this.lastSweep=0;this.ready=mkdir(this.dir,{recursive:true});this.ready.then(()=>this.sweep()).catch(()=>{});}
    paths(workspace,handle){const k=hash(workspace,handle);return {log:resolve(this.dir,k+".log"),meta:resolve(this.dir,k+".json")};}
    async save(r){
        const temp=r.meta+"."+randomUUID()+".partial";
        try{await writeFile(temp,JSON.stringify({workspaceId:r.workspaceId,processHandle:r.processHandle,startedAt:r.startedAt,bytes:r.bytes,complete:r.complete,error:r.error}),{mode:0o600});await rename(temp,r.meta);}
        finally{await rm(temp,{force:true}).catch(()=>{});}
    }
    async open(workspaceId,processHandle){
        await this.ready;
        const {log,meta}=this.paths(workspaceId,processHandle);
        const r={workspaceId,processHandle,log,meta,startedAt:new Date().toISOString(),bytes:0,complete:false,error:null,fd:undefined,tail:Promise.resolve(),pendingBytes:0,closing:false};
        if(this.active.has(log))throw Error("Process log already active");
        this.active.set(log,r);
        try{r.fd=await open(log,"w",0o600);await this.save(r);return r;}
        catch(error){this.active.delete(log);await r.fd?.close().catch(()=>{});throw error;}
    }
    append(r,value){
        if(!r||!r.fd||r.error||r.closing)return Promise.resolve();
        const bytes=Buffer.isBuffer(value)?value:Buffer.from(String(value),"utf8");
        r.pendingBytes+=bytes.length;
        const task=r.tail.then(async()=>{
            if(r.error)return;
            const remaining=MAX_LOG_BYTES-r.bytes;
            const chunk=bytes.subarray(0,Math.max(0,remaining));
            let written=0;
            while(written<chunk.length){
                const {bytesWritten}=await r.fd.write(chunk,written,chunk.length-written,null);
                if(!bytesWritten)throw Error("Zero-byte process log write");
                written+=bytesWritten;r.bytes+=bytesWritten;
            }
            if(chunk.length<bytes.length){
                r.error="Process log reached its 2 GiB safety quota; use explicit command output redirection for larger logs.";
                await this.save(r);
            }
        }).catch(async()=>{r.error="Process output log write failed (disk or permission error).";await this.save(r).catch(()=>{});})
          .finally(()=>{r.pendingBytes-=bytes.length;});
        r.tail=task;return task;
    }
    finish(r,complete=true){
        if(!r)return Promise.resolve();
        if(r.finishing)return r.finishing;
        r.closing=true;
        r.finishing=(async()=>{
            await r.tail;
            if(r.fd){await r.fd.close().catch(()=>{r.error="Process output log close failed.";});r.fd=undefined;}
            r.complete=Boolean(complete&&!r.error);
            await this.save(r).catch(()=>{});this.active.delete(r.log);await this.sweep().catch(()=>{});
        })();
        return r.finishing;
    }
    async read(workspaceId,processHandle,{offset=0,maxBytes=65536,encoding="text"}={}){
        const paths=this.paths(workspaceId,processHandle);
        const r=this.active.get(paths.log)||JSON.parse(await readFile(paths.meta,"utf8"));
        if(r.tail)await r.tail;
        if(r.workspaceId!==workspaceId||r.processHandle!==processHandle)throw Error("Process log ownership mismatch");
        const fd=await open(paths.log,"r");
        try{
            const totalBytes=(await fd.stat()).size;
            if(!Number.isSafeInteger(offset)||offset<0||offset>totalBytes)throw Error("Invalid process log offset");
            const buffer=Buffer.alloc(Math.min(65536,Math.max(1,maxBytes),totalBytes-offset));
            let n=(await fd.read(buffer,0,buffer.length,offset)).bytesRead;
            if(encoding==="text"&&n&&offset+n<totalBytes){
                let pos=n-1;while(pos>=0&&(buffer[pos]&0xc0)===0x80)pos--;
                if(pos>=0){const lead=buffer[pos],width=lead<0x80?1:lead>=0xf0?4:lead>=0xe0?3:lead>=0xc0?2:1;if(n-pos<width&&pos>0)n=pos;}
            }
            const data=buffer.subarray(0,n);
            return {processHandle,offset,nextOffset:offset+n,totalBytes,eof:offset+n>=totalBytes,
                active:this.active.has(paths.log),complete:r.complete===true,error:r.error||undefined,
                encoding,data:encoding==="base64"?data.toString("base64"):data.toString("utf8")};
        }finally{await fd.close();}
    }
    async sweep(){
        if(Date.now()-this.lastSweep<60000)return;this.lastSweep=Date.now();
        const records=[];
        for(const name of await readdir(this.dir)){
            if(!/^[0-9a-f]{64}\.json$/.test(name))continue;
            const meta=resolve(this.dir,name),log=resolve(this.dir,name.replace(/\.json$/,".log"));
            if(this.active.has(log))continue;
            try{const info=await stat(log);records.push({meta,log,bytes:info.size,mtime:info.mtimeMs});}catch{}
        }
        let total=records.reduce((n,r)=>n+r.bytes,0);
        for(const r of records.sort((a,b)=>a.mtime-b.mtime)){
            if(Date.now()-r.mtime<=RETENTION_MS&&total<=MAX_COMPLETED_BYTES)break;
            try{if(this.active.has(r.log))continue;const current=await stat(r.log);if(this.active.has(r.log)||current.mtimeMs!==r.mtime||current.size!==r.bytes)continue;await rm(r.log,{force:true});await rm(r.meta,{force:true});total-=r.bytes;}catch{}
        }
    }
}
