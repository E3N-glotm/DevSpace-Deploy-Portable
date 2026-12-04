import {createHash,randomUUID} from "node:crypto";
import {mkdirSync,openSync,closeSync,writeSync,readSync,fstatSync,statSync,renameSync,writeFileSync,readFileSync,readdirSync,rmSync} from "node:fs";
import {resolve} from "node:path";
const MAX_LOG_BYTES=2*1024*1024*1024;
const MAX_COMPLETED_BYTES=4*1024*1024*1024;
const RETENTION_MS=7*24*60*60*1000;
const hash=(workspace,handle)=>createHash("sha256").update(JSON.stringify([workspace,handle])).digest("hex");
export class ProcessOutputStore{
    constructor(stateDir){this.dir=resolve(stateDir,"process-output-v1");mkdirSync(this.dir,{recursive:true});this.active=new Map();this.lastSweep=0;this.sweep();}
    paths(workspace,handle){const k=hash(workspace,handle);return {log:resolve(this.dir,k+".log"),meta:resolve(this.dir,k+".json")};}
    save(r){const temp=r.meta+"."+randomUUID()+".partial";try{writeFileSync(temp,JSON.stringify({workspaceId:r.workspaceId,processHandle:r.processHandle,startedAt:r.startedAt,bytes:r.bytes,complete:r.complete,error:r.error}),{mode:0o600});renameSync(temp,r.meta);}finally{rmSync(temp,{force:true});}}
    open(workspaceId,processHandle){
        const {log,meta}=this.paths(workspaceId,processHandle);
        const r={workspaceId,processHandle,log,meta,startedAt:new Date().toISOString(),bytes:0,complete:false,error:null,fd:undefined};
        // Reusing a stable completed handle selects the newest run.
        if(this.active.has(log))throw Error("Process log already active");
        r.fd=openSync(log,"w",0o600);
        this.active.set(log,r);try{this.save(r);}catch(error){this.active.delete(log);closeSync(r.fd);throw error;}return r;
    }
    append(r,value){
        if(!r||r.fd===undefined||r.error)return;
        try{
            const bytes=Buffer.isBuffer(value)?value:Buffer.from(String(value),"utf8");
            const remaining=MAX_LOG_BYTES-r.bytes;
            const chunk=bytes.subarray(0,Math.max(0,remaining));
            let written=0;while(written<chunk.length){const n=writeSync(r.fd,chunk,written,chunk.length-written);if(!n)throw Error("Zero-byte process log write");written+=n;}
            r.bytes+=written;
            if(chunk.length<bytes.length){r.error="Process log reached its 2 GiB safety quota; use explicit command output redirection for larger logs.";this.save(r);}
        }catch{r.error="Process output log write failed (disk or permission error).";try{this.save(r);}catch{}}
    }
    finish(r,complete=true){
        if(!r)return;
        if(r.fd!==undefined){try{closeSync(r.fd);}catch{}r.fd=undefined;}
        r.complete=Boolean(complete&&!r.error);this.active.delete(r.log);
        try{this.save(r);this.sweep();}catch{}
    }
    read(workspaceId,processHandle,{offset=0,maxBytes=65536,encoding="text"}={}){
        const paths=this.paths(workspaceId,processHandle);
        const r=this.active.get(paths.log)||JSON.parse(readFileSync(paths.meta,"utf8"));
        if(r.workspaceId!==workspaceId||r.processHandle!==processHandle)throw Error("Process log ownership mismatch");
        const fd=openSync(paths.log,"r");
        try{
            const totalBytes=fstatSync(fd).size;
            if(!Number.isSafeInteger(offset)||offset<0||offset>totalBytes)throw Error("Invalid process log offset");
            const buffer=Buffer.alloc(Math.min(65536,Math.max(1,maxBytes),totalBytes-offset));
            let n=readSync(fd,buffer,0,buffer.length,offset);
            if(encoding==="text"&&n&&offset+n<totalBytes){
                let pos=n-1;while(pos>=0&&(buffer[pos]&0xc0)===0x80)pos--;
                if(pos>=0){const lead=buffer[pos],width=lead<0x80?1:lead>=0xf0?4:lead>=0xe0?3:lead>=0xc0?2:1;if(n-pos<width&&pos>0)n=pos;}
            }
            const data=buffer.subarray(0,n);
            return {processHandle,offset,nextOffset:offset+n,totalBytes,eof:offset+n>=totalBytes,
                active:this.active.has(paths.log),complete:r.complete===true,error:r.error||undefined,
                encoding,data:encoding==="base64"?data.toString("base64"):data.toString("utf8")};
        }finally{closeSync(fd);}
    }
    sweep(){
        if(Date.now()-this.lastSweep<60000)return;this.lastSweep=Date.now();
        const records=[];
        for(const name of readdirSync(this.dir)){
            if(!/^[0-9a-f]{64}\.json$/.test(name))continue;
            const meta=resolve(this.dir,name),log=resolve(this.dir,name.replace(/\.json$/,".log"));
            if(this.active.has(log))continue;
            try{const info=statSync(log);records.push({meta,log,bytes:info.size,mtime:info.mtimeMs});}catch{}
        }
        let total=records.reduce((n,r)=>n+r.bytes,0);
        for(const r of records.sort((a,b)=>a.mtime-b.mtime)){
            if(Date.now()-r.mtime<=RETENTION_MS&&total<=MAX_COMPLETED_BYTES)break;
            try{rmSync(r.log,{force:true});rmSync(r.meta,{force:true});total-=r.bytes;}catch{}
        }
    }
}
