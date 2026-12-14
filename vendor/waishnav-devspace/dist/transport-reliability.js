import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile, rename, readdir, stat, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { AsyncLocalStorage } from "node:async_hooks";

// Budget the complete JSON-RPC envelope, not source bytes or token estimates.
// Leave headroom for SDK SSE framing, event IDs, UTF-8 and intermediary headers.
export const WIRE_BYTES = 960 * 1024;
// A separate conservative DevSpace policy for native image/PDF/SVG blocks.
// It is not a claim about a universal client's maximum. Budget the escaped
// JSON-RPC envelope and reserve room for the SDK's SSE event/id framing.
export const NATIVE_ATTACHMENT_WIRE_BYTES = 512 * 1024;
const NATIVE_ATTACHMENT_SSE_RESERVE = 1024;
const MAX_ARCHIVE_BYTES = 64 * 1024 * 1024;
const MAX_STORE_BYTES = 1024 * 1024 * 1024;
const MAX_STORE_RECORDS = 12000;
const RETAIN_MS = 48 * 60 * 60 * 1000;
const PAGE_MAX_CHARS = 60000;
const hash=v=>createHash("sha256").update(String(v)).digest("hex");
const json=v=>JSON.stringify(v);
export const wireBytes=v=>Buffer.byteLength(json(v),"utf8");
const nowIso=()=>new Date().toISOString();
const validId=id=>typeof id==="string"&&/^[a-f0-9-]{36}$/.test(id);
const boundedText=(text,n)=>String(text??"").slice(0,n);
export const toolDeliveryScope=new AsyncLocalStorage();
const RECOVERY_TOOLS=new Set(["tool_result_list","tool_result_read","tool_result_status"]);
export function deliveryOwner(auth,scope){
    // Scope the journal to the authenticated OAuth client and the verified
    // conversation identity when supplied. Never persist tokens or raw IDs.
    if(!auth?.clientId)return null;
    return hash("client:"+auth.clientId+"\0"+(scope||""));
}
function exactCallKey(sessionId,rpcId,tool,args){
    if(!sessionId||rpcId===undefined||rpcId===null)return null;
    return hash(json([sessionId,rpcId,tool,args]));
}
function safeRecord(r){
    return {receiptId:r.id,tool:r.tool,workspaceId:r.workspaceId||undefined,
        requestId:r.requestId,startedAt:r.startedAt,completedAt:r.completedAt,
        status:r.status,bytes:r.bytes||0,hasResult:r.hasResult===true,
        delivery:r.delivery||"unknown",error:r.error||undefined};
}
async function atomic(file,data){
    const tmp=file+"."+randomUUID()+".partial";
    try{await writeFile(tmp,data,{encoding:"utf8",mode:0o600});await rename(tmp,file);}
    finally{await rm(tmp,{force:true}).catch(()=>{});}
}
function takePage(text,offset,count){
    let end=Math.min(text.length,offset+count);
    // Never split a UTF-16 surrogate pair (including non-BMP Chinese text).
    if(end<text.length&&end>offset&&/[\uD800-\uDBFF]/.test(text[end-1]))end--;
    if(end===offset&&offset<text.length)end=Math.min(text.length,offset+2);
    return {text:text.slice(offset,end),offset,nextOffset:end<text.length?end:null,totalChars:text.length};
}
export class ToolResultJournal {
    constructor(stateDir,{retentionMs=RETAIN_MS,maxStoreBytes=MAX_STORE_BYTES,maxRecords=MAX_STORE_RECORDS,clock=Date.now}={}){
        this.dir=resolve(stateDir,"tool-results-v1");this.retentionMs=retentionMs;
        this.maxStoreBytes=maxStoreBytes;this.maxRecords=maxRecords;this.clock=clock;
        this.records=new Map();this.keys=new Map();this.ready=null;this.sweeping=false;
        this.totalBytes=0;this.lastSweep=0;
    }
    meta(id){return resolve(this.dir,id+".meta.json");}
    data(id){return resolve(this.dir,id+".result.json");}
    init(){
        if(!this.ready)this.ready=(async()=>{
            await mkdir(this.dir,{recursive:true,mode:0o700});
            for(const name of await readdir(this.dir)){
                if(!/^[a-f0-9-]{36}\.meta\.json$/.test(name))continue;
                try{
                    const r=JSON.parse(await readFile(resolve(this.dir,name),"utf8"));
                    if(!validId(r.id)||name!==r.id+".meta.json"||typeof r.owner!=="string")continue;
                    if(r.status==="executing"){r.status="outcome-unknown";r.error="MCP service restarted before a completion receipt was recorded.";await atomic(this.meta(r.id),json(r));}
                    if(r.hasResult){
                        try{r.bytes=(await stat(this.data(r.id))).size;}
                        catch{r.hasResult=false;r.bytes=0;r.error="Archived payload unavailable";}
                    }
                    this.records.set(r.id,r);this.totalBytes+=Number(r.bytes)||0;
                    if(r.key)this.keys.set(r.key,r.id);
                }catch{}
            }
            await this.sweep(true);
        })();
        return this.ready;
    }
    async sweep(force=false){
        if(this.sweeping||(!force&&this.clock()-this.lastSweep<60000&&this.totalBytes<=this.maxStoreBytes&&this.records.size<=this.maxRecords))return;
        this.sweeping=true;
        try{
            this.lastSweep=this.clock();
            const sorted=[...this.records.values()].sort((a,b)=>Date.parse(a.startedAt)-Date.parse(b.startedAt));
            for(const r of sorted){
                if(r.status==="executing")continue;
                if(this.clock()-Date.parse(r.startedAt)<=this.retentionMs&&this.totalBytes<=this.maxStoreBytes&&this.records.size<=this.maxRecords)break;
                this.records.delete(r.id);
                if(r.key&&this.keys.get(r.key)===r.id)this.keys.delete(r.key);
                this.totalBytes-=r.bytes||0;
                await Promise.all([rm(this.meta(r.id),{force:true}),rm(this.data(r.id),{force:true})]).catch(()=>{});
            }
        }finally{this.sweeping=false;}
    }
    async begin({owner,sessionId,rpcId,tool,args,requestId}){
        if(!owner||RECOVERY_TOOLS.has(tool))return {receipt:null};
        await this.init();
        const key=exactCallKey(sessionId,rpcId,tool,args);
        const old=key?this.records.get(this.keys.get(key)):null;
        if(old&&old.owner===owner&&this.clock()-Date.parse(old.startedAt)<10*60_000){
            // Same session + same JSON-RPC ID + identical arguments identifies
            // an exact retry, never deduplicate unrelated later commands.
            return {receipt:old,retry:true};
        }
        await this.sweep();
        if(this.records.size>=this.maxRecords&&[...this.records.values()].every(r=>r.status==="executing"))
            throw Error("Execution receipt capacity is busy; retry after an active tool completes.");
        const concurrent=key?this.records.get(this.keys.get(key)):null;
        if(concurrent&&concurrent.owner===owner&&this.clock()-Date.parse(concurrent.startedAt)<10*60_000)
            return {receipt:concurrent,retry:true};
        const r={id:randomUUID(),owner,key,tool:boundedText(tool,200),
            workspaceId:typeof args?.workspaceId==="string"?boundedText(args.workspaceId,200):"",
            requestId:boundedText(requestId,100),startedAt:nowIso(),status:"executing",delivery:"unknown",
            hasResult:false,bytes:0};
        if(key)this.keys.set(key,r.id);
        this.records.set(r.id,r);
        try{await atomic(this.meta(r.id),json(r));}
        catch(e){this.records.delete(r.id);if(key&&this.keys.get(key)===r.id)this.keys.delete(key);throw e;}
        return {receipt:r,retry:false};
    }
    async complete(r,result){
        if(!r||r.status!=="executing")return r;
        // One writer per receipt. Do not let send() race handler completion.
        if(r._pending)return r._pending;
        const promise=(async()=>{
            const payload=json(result);const bytes=Buffer.byteLength(payload);
            r.completedAt=nowIso();
            if(bytes<=MAX_ARCHIVE_BYTES){
                try{
                    await atomic(this.data(r.id),payload);
                    r.bytes=bytes;r.hasResult=true;this.totalBytes+=bytes;
                }catch{r.error="Result archive write failed; operation outcome may still be known from the live result.";}
            }else r.error="Result exceeds the 64 MiB per-receipt archive budget.";
            r.status=result?.isError===true?"tool-error":"completed";
            await atomic(this.meta(r.id),json(r)).catch(()=>{});
            await this.sweep();
            return r;
        })();
        Object.defineProperty(r,"_pending",{value:promise,configurable:true,enumerable:false});
        try{return await promise;}finally{delete r._pending;}
    }
    async mark(r,delivery){
        if(!r)return;r.delivery=delivery;
        // A receipt must remain executable until the actual handler returns.
        // Only a close/abort marks uncertain delivery, not failure of effects.
        if(r.status!=="executing")await atomic(this.meta(r.id),json(r)).catch(()=>{});
    }
    async fail(r){
        if(!r||r.status!=="executing")return;
        r.status="outcome-unknown";r.completedAt=nowIso();
        r.error="Tool returned no verifiable result. Inspect existing effects before retrying.";
        await atomic(this.meta(r.id),json(r)).catch(()=>{});
    }
    async get(owner,id){
        await this.init();
        const r=validId(id)?this.records.get(id):null;
        if(!owner||!r||r.owner!==owner)throw Error("Receipt not found or not authorized.");
        return r;
    }
    async result(r){if(!r.hasResult)return null;return JSON.parse(await readFile(this.data(r.id),"utf8"));}
    async list(owner,{tool,workspaceId,limit=20}={}){
        await this.init();if(!owner)throw Error("Authenticated receipt scope required.");
        return [...this.records.values()].sort((a,b)=>Date.parse(b.startedAt)-Date.parse(a.startedAt)).filter(r=>r.owner===owner&&(!tool||r.tool===tool)&&(!workspaceId||r.workspaceId===workspaceId))
            .slice(0,Math.max(1,Math.min(50,Number(limit)||20))).map(safeRecord);
    }
    async status(owner,id){return safeRecord(await this.get(owner,id));}
    async page(owner,id,{view="text",offset=0,maxChars=PAGE_MAX_CHARS,blockIndex=0}={}){
        const r=await this.get(owner,id);const result=await this.result(r);
        if(result===null)throw Error("No completed result payload is available. Check receipt status before repeating the operation.");
        let text;
        if(view==="json"){
            // App-only capability metadata is not model-readable.
            const {_meta,...visible}=result;
            const card=_meta?.card;
            if(card?.payload){
                const payload={};
                for(const k of ["content","patch","previews","runtime","files"])if(card.payload[k]!==undefined)payload[k]=card.payload[k];
                visible.cardPayload=payload;
            }
            text=json(visible);
        }
        else if(view==="attachment"){
            const blocks=Array.isArray(result?.content)?result.content.filter(b=>b?.type==="image"||b?.type==="resource"):[];
            const b=blocks[blockIndex];if(!b)throw Error("Attachment block index not found.");
            const data=b.type==="image"?b.data:b.resource?.blob;
            if(typeof data!=="string")throw Error("Attachment is not a binary block.");
            text=data;
        }else{
            const s=result?.structuredContent?.result;
            text=typeof s==="string"?s:(Array.isArray(result?.content)?result.content.filter(b=>b.type==="text").map(b=>b.text).join("\n"):json(result));
        }
        if(!Number.isSafeInteger(offset)||offset<0||offset>text.length)throw Error("Invalid receipt page offset.");
        return {receiptId:id,view,blockIndex,...takePage(text,offset,Math.max(2,Math.min(PAGE_MAX_CHARS,Number(maxChars)||PAGE_MAX_CHARS)))};
    }
    async replay(r){
        const saved=await this.result(r);
        if(saved!==null)return saved;
        return {isError:true,content:[{type:"text",text:"Exact request retry was not re-executed. Receipt "+r.id+" status="+r.status+". Use tool_result_status or tool_result_list to verify outcome before retrying."}]};
    }
}
// Only results explicitly identified as native attachments by read or
// read_attachment use this lower ceiling. Plain results keep WIRE_BYTES.
export function nativeAttachmentBudget(message) {
    const result = message?.result;
    const kind = result?.structuredContent?.attachmentKind;
    if ((kind !== "image" && kind !== "resource") || !Array.isArray(result?.content)) return false;
    const jsonBudget = NATIVE_ATTACHMENT_WIRE_BYTES - NATIVE_ATTACHMENT_SSE_RESERVE;
    let b64Chars = 0;
    for (const block of result.content) {
        const data = kind === "image" && block?.type === "image" ? block.data
            : kind === "resource" && block?.type === "resource" ? block.resource?.blob
            : undefined;
        if (typeof data !== "string") continue;
        b64Chars += data.length;
        // Base64 alone already exceeds the budget; avoid reserializing a
        // known large payload just to decide not to send it.
        if (b64Chars >= jsonBudget) return true;
    }
    return b64Chars > 0 && wireBytes(message) > jsonBudget;
}

export function compactNativeAttachmentResult(message, receipt) {
    const result = message.result;
    const s = result.structuredContent ?? {};
    const receiptId = validId(receipt?.id) ? receipt.id : undefined;
    const archived = Boolean(receiptId && receipt?.hasResult === true);
    const attachmentDelivery = {
        mode: archived ? "archived" : "unavailable",
        ...(receiptId ? { receiptId } : {}),
        ...(archived ? { view: "attachment", blockIndex: 0 } : {}),
    };
    const displayPath = boundedText(s.path, 2048);
    const displayMime = boundedText(s.mimeType, 256);
    const size = Number.isSafeInteger(s.size) && s.size >= 0 ? s.size : undefined;
    const note = archived
        ? `Native attachment not sent inline: ${displayPath} (${displayMime}, ${size ?? "unknown"} bytes) exceeded the safe native MCP response budget. Full original attachment is preserved. Receipt ${receiptId}; use tool_result_read with view=attachment, blockIndex=0, and follow nextOffset. Do not repeat the original read.`
        : `Native attachment not sent inline: ${displayPath} exceeded the safe native MCP response budget, and no recoverable attachment archive is available.`;
    const structuredContent = {
        result: note, path: displayPath, mimeType: displayMime, size,
        attachmentKind: s.attachmentKind, attachmentDelivery,
    };
    for (const key of ["devspacePreFinalBarrier", "anchorToolCallRequired"]) {
        if (s[key] !== undefined && wireBytes(s[key]) <= 24000) structuredContent[key] = s[key];
    }
    return {
        jsonrpc: "2.0", id: message.id,
        result: {
            ...(result.isError === true || !archived ? { isError: true } : {}),
            content: [{ type: "text", text: note }],
            structuredContent,
            _meta: { devspaceResultReceipt: { receiptId, archived, status: receipt?.status } },
        },
    };
}

// Large tool results retain the original bytes in the journal. Return a small
// model-readable receipt rather than an SSE event that the client cannot parse.
export function compactToolResult(message,receipt){
    // Exact-request replay calls this same policy, never emitting base64 the
    // initial live delivery intentionally omitted.
    if(nativeAttachmentBudget(message))return compactNativeAttachmentResult(message,receipt);
    if(wireBytes(message)<=WIRE_BYTES)return message;
    if(!message?.result||typeof message.result!=="object"){
        return {jsonrpc:"2.0",id:message?.id??null,error:{code:-32000,message:"MCP response exceeds the safe wire budget.",data:{receiptId:receipt?.id}}};
    }
    const original=message.result;
    if(!Array.isArray(original.content)){
        return {jsonrpc:"2.0",id:message.id,error:{code:-32000,message:"MCP response exceeds the safe wire budget; use tool_result_read to recover the archived result.",data:{receiptId:receipt?.id}}};
    }
    const s=original.structuredContent||{};
    const text=typeof s.result==="string"?s.result:(original.content||[]).filter(b=>b?.type==="text").map(b=>b.text).join("\n");
    const receiptText=receipt?.hasResult
        ? "Full result preserved. Receipt "+receipt.id+". Use tool_result_read with view=text, json, or attachment and nextOffset; do not repeat the original tool."
        : "Full result could not be archived. Check existing operation effects before retrying.";
    const note="DEVSPACE_WIRE_BUDGET: response exceeded "+WIRE_BYTES+" bytes. "+receiptText;
    const result={...original,content:[]};
    // Keep identifiers and critical status/continuation metadata, but not huge
    // nested duplicates. Full original structured schema is in the receipt.
    const structured={};
    for(const [key,value] of Object.entries(s)){
        if(key==="result")continue;
        if(value===null||typeof value==="boolean"||typeof value==="number"||typeof value==="string"&&value.length<=2048)structured[key]=value;
        else if(["devspacePreFinalBarrier","requiredBeforeFinal","taskContract"].includes(key)&&wireBytes(value)<24000)structured[key]=value;
    }
    structured.result=note+"\n"+boundedText(text,20000);
    result.structuredContent=structured;
    result.content=[{type:"text",text:structured.result}];
    result._meta={...(original._meta?.ui?{ui:original._meta.ui}:{}),
        devspaceResultReceipt:{receiptId:receipt?.id,archived:receipt?.hasResult===true,originalBytes:wireBytes(message),status:receipt?.status}};
    const intact={...message,result:{...original,_meta:result._meta}};
    if(wireBytes(intact)<=WIRE_BYTES){
        intact.result.content=[...original.content,{type:"text",text:note}];
        if(wireBytes(intact)<=WIRE_BYTES)return intact;
    }
    const next={...message,result};
    if(wireBytes(next)<=WIRE_BYTES)return next;
    return {jsonrpc:"2.0",id:message.id,result:{isError:original.isError===true,content:[{type:"text",text:note}]}};
}
// SDK EventStore: a bounded per-session view over a shared byte budget. No
// event from one OAuth/MCP session can be replayed by another session.
export class ReplayPool {
    constructor({maxBytes=64*1024*1024,maxEvents=12000,ttlMs=30*60_000,clock=Date.now}={}){
        this.maxBytes=maxBytes;this.maxEvents=maxEvents;this.ttlMs=ttlMs;this.clock=clock;
        this.events=new Map();this.bytes=0;this.seq=0;
    }
    prune(){
        const cutoff=this.clock()-this.ttlMs;
        for(const [id,e] of this.events){
            if(e.at>=cutoff&&this.bytes<=this.maxBytes&&this.events.size<=this.maxEvents)break;
            this.events.delete(id);this.bytes-=e.bytes;
        }
    }
    session(){
        const owner=randomUUID(),pool=this;
        return {
            async storeEvent(streamId,message){
                const id=randomUUID(),bytes=wireBytes(message);
                pool.events.set(id,{owner,streamId,message,at:pool.clock(),seq:++pool.seq,bytes});
                pool.bytes+=bytes;pool.prune();return id;
            },
            async getStreamIdForEventId(id){pool.prune();const e=pool.events.get(id);return e?.owner===owner?e.streamId:undefined;},
            async replayEventsAfter(id,{send}){
                pool.prune();const anchor=pool.events.get(id);if(!anchor||anchor.owner!==owner)return "";
                for(const [eventId,e] of [...pool.events]){
                    if(e.owner===owner&&e.streamId===anchor.streamId&&e.seq>anchor.seq)await send(eventId,e.message);
                }
                return anchor.streamId;
            },
        };
    }
}
