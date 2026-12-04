import { Worker } from "node:worker_threads";
import { monitorEventLoopDelay, performance } from "node:perf_hooks";
import { mkdir, writeFile, rename } from "node:fs/promises";
import { dirname } from "node:path";
const HEAVY=/^(initialize|open_workspace|session_resume|doctor|grep|glob|find_files|grep_files|read_attachment|show_changes|session_changes|plugin_refresh|computer_snapshot|computer_action|apply_patch)$/;
const CONTROL=/^(continuation_task|continuation_sender|continuation_anchor|tool_result_(list|status|read)|process_list|model_task_status|agent_task_status|agent_task_events|health|capabilities)$/;
export class LoadGovernor{
    constructor({normal=32,heavy=8,maxQueue=128,waitMs=15000}={}){
        this.normal=normal;this.heavy=heavy;this.maxQueue=maxQueue;this.waitMs=waitMs;
        this.active=0;this.heavyActive=0;this.queue=[];this.admitted=0;this.rejected=0;
        this.hist=monitorEventLoopDelay({resolution:10});this.hist.enable();
        this.lastELU=performance.eventLoopUtilization();this.pressure={lagMaxMs:0,lagP99Ms:0,elu:0};
        this.timer=setInterval(()=>this.sample(),5000);this.timer.unref();
    }
    sample(){
        const e=performance.eventLoopUtilization(this.lastELU);this.lastELU=performance.eventLoopUtilization();
        this.pressure={lagMaxMs:Math.round(this.hist.max/1e6),lagP99Ms:Math.round(this.hist.percentile(99)/1e6),elu:e.utilization};
        this.hist.reset();this.drain();
    }
    snapshot(){return {...this.pressure,active:this.active,heavyActive:this.heavyActive,queued:this.queue.length,admitted:this.admitted,rejected:this.rejected,rssBytes:process.memoryUsage.rss()};}
    canStart(heavy){return this.active<this.normal&&(!heavy||this.heavyActive<(this.pressure.lagP99Ms>100||this.pressure.elu>.9?Math.max(2,this.heavy>>1):this.heavy));}
    take(heavy){
        this.active++;if(heavy)this.heavyActive++;this.admitted++;
        let released=false;
        return ()=>{if(released)return;released=true;this.active--;if(heavy)this.heavyActive--;this.drain();};
    }
    acquire(name,signal){
        // Lightweight control/receipt retrieval has reserved access.
        if(this.closed)return Promise.reject(Error("MCP_GOVERNOR_CLOSED"));
        if(CONTROL.test(name))return Promise.resolve(()=>{});
        const heavy=HEAVY.test(name);
        if(signal?.aborted)return Promise.reject(Error("MCP_REQUEST_CANCELLED_BEFORE_EXECUTION"));
        if(!this.queue.length&&this.canStart(heavy))return Promise.resolve(this.take(heavy));
        if(this.queue.length>=this.maxQueue){this.rejected++;return Promise.reject(Error("MCP_OVERLOADED_BEFORE_EXECUTION"));}
        return new Promise((resolve,reject)=>{
            const item={heavy,resolve,reject,signal,done:false};
            item.cancel=()=>{
                if(item.done)return;item.done=true;
                clearTimeout(item.timer);signal?.removeEventListener("abort",item.cancel);
                const i=this.queue.indexOf(item);if(i>=0)this.queue.splice(i,1);
                this.rejected++;reject(Error(signal?.aborted?"MCP_REQUEST_CANCELLED_BEFORE_EXECUTION":"MCP_OVERLOADED_BEFORE_EXECUTION"));
                this.drain();
            };
            item.timer=setTimeout(item.cancel,this.waitMs);
            signal?.addEventListener("abort",item.cancel,{once:true});
            this.queue.push(item);this.drain();
        });
    }
    drain(){
        if(this.closed)return;
        for(let i=0;i<this.queue.length;){
            const x=this.queue[i];if(!this.canStart(x.heavy)){i++;continue;}
            this.queue.splice(i,1);x.done=true;clearTimeout(x.timer);
            x.signal?.removeEventListener("abort",x.cancel);x.resolve(this.take(x.heavy));
        }
    }
    close(){this.closed=true;clearInterval(this.timer);this.hist.disable();for(const x of [...this.queue])x.cancel();}
}
// A dedicated SQLite connection in a worker performs potentially blocking
// lock readiness waits. No production operation is replayed after execution.
export class DbReadiness{
    constructor(file){
        this.file=file;this.pending=null;this.closed=false;this.failures=0;this.waitedMs=0;
        this.seq=0;this.lastFailureAt=0;this.spawnWorker();
    }
    spawnWorker(){
        const worker=new Worker(new URL("./db-readiness-worker.js",import.meta.url),{workerData:{file:this.file}});
        this.worker=worker;worker.unref();
        worker.on("message",m=>{
            if(this.worker!==worker)return;
            const pending=this.pending;if(!pending||m.id!==pending.id)return;
            this.pending=null;clearTimeout(pending.timer);
            this.waitedMs+=m.ms||0;
            if(m.ok)pending.resolve();else{this.failures++;pending.reject(Error("MCP_DB_BUSY_BEFORE_EXECUTION"));}
        });
        const fail=()=>{
            if(this.worker!==worker)return;
            this.worker=null;this.lastFailureAt=Date.now();
            if(this.pending){const p=this.pending;this.pending=null;clearTimeout(p.timer);this.failures++;p.reject(Error("MCP_DB_READINESS_UNAVAILABLE"));}
        };
        worker.on("error",fail);worker.on("exit",fail);
    }
    ready(){
        if(this.closed)return Promise.reject(Error("MCP_DB_READINESS_CLOSED"));
        if(!this.worker){
            if(Date.now()-this.lastFailureAt<1000)return Promise.reject(Error("MCP_DB_READINESS_UNAVAILABLE"));
            try{this.spawnWorker();}catch{this.lastFailureAt=Date.now();return Promise.reject(Error("MCP_DB_READINESS_UNAVAILABLE"));}
        }
        if(this.pending)return this.pending.promise;
        const id=++this.seq;let resolve,reject;
        const promise=new Promise((a,b)=>{resolve=a;reject=b;});
        const timer=setTimeout(()=>{
            if(this.pending?.id!==id)return;
            this.pending=null;this.failures++;reject(Error("MCP_DB_BUSY_BEFORE_EXECUTION"));
            const worker=this.worker;this.worker=null;this.lastFailureAt=Date.now();
            void worker?.terminate().catch(()=>{});
        },6500);
        this.pending={id,promise,resolve,reject,timer};
        try{this.worker.postMessage({id});}catch{
            clearTimeout(timer);this.pending=null;this.failures++;reject(Error("MCP_DB_READINESS_UNAVAILABLE"));
        }
        return promise;
    }
    snapshot(){return {waiting:!!this.pending,failures:this.failures,waitedMs:this.waitedMs,workerAvailable:!!this.worker&&!this.closed};}
    async close(){
        this.closed=true;
        if(this.pending){clearTimeout(this.pending.timer);this.pending.reject(Error("MCP_DB_READINESS_CLOSED"));this.pending=null;}
        const worker=this.worker;this.worker=null;await worker?.terminate().catch(()=>{});
    }
}
export async function writeHealth(file,value){
    await mkdir(dirname(file),{recursive:true});
    const tmp=file+".tmp-"+process.pid;await writeFile(tmp,JSON.stringify(value));await rename(tmp,file);
}
