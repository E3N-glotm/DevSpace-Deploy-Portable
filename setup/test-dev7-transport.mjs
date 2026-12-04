import assert from "node:assert/strict";
import {mkdirSync,mkdtempSync,writeFileSync,readFileSync,rmSync,existsSync} from "node:fs";
import {join,resolve} from "node:path";
import {createRequire} from "node:module";
import {randomBytes} from "node:crypto";
import {createServer} from "../app/node_modules/@waishnav/devspace/dist/server.js";
import {loadConfig} from "../app/node_modules/@waishnav/devspace/dist/config.js";
import {SingleUserOAuthProvider} from "../app/node_modules/@waishnav/devspace/dist/oauth-provider.js";
import {ToolResultJournal,ReplayPool,compactToolResult,WIRE_BYTES,wireBytes} from "../app/node_modules/@waishnav/devspace/dist/transport-reliability.js";
import {McpSessionRegistry} from "../app/node_modules/@waishnav/devspace/dist/mcp-sessions.js";
const require=createRequire(import.meta.url);
const {cloudflareArgs,classifyLine,TunnelReliability}=require("./tunnel-reliability.cjs");
const ROOT=resolve(""),cache=join(ROOT,".test-cache");
mkdirSync(cache,{recursive:true});const temp=mkdtempSync(join(cache,"dev7-transport-"));
const savedEnv={...process.env};
let service,http,provider;
function setenv(k,v){process.env[k]=v;}
try{
  assert.deepEqual(cloudflareArgs(["tunnel","--protocol","quic","run","--token-file","test"],"http2"),
    ["tunnel","--protocol","http2","run","--token-file","test"]);
  assert.equal(classifyLine("ERR error=\"stream 9 canceled by remote\""),"cancelled");
  let now=0;const t=new TunnelReliability({now:()=>now});
  t.setPolicy(false);assert.equal(t.protocol,"http2");t.setPolicy(true);assert.equal(t.protocol,"quic");t.start();
  now=30000;for(let i=0;i<100;i++)t.ingest("ERR stream 9 canceled by remote");assert.equal(t.shouldFallback(),false);
  t.ingest("ERR Failed to refresh DNS local resolver");assert.equal(t.shouldFallback(),false);
  for(let i=0;i<3;i++){now+=16000;t.ingest("ERR Failed to dial a quic connection connIndex=0");}
  assert.equal(t.shouldFallback(),true);assert.equal(t.fallback(),true);assert.equal(t.protocol,"http2");
  t.setPolicy(true);assert.equal(t.protocol,"http2");t.setPolicy(false);t.setPolicy(true);assert.equal(t.protocol,"quic");
  let sessionTime=0,evictions=[];
  const registry=new McpSessionRegistry({maxSessions:2,hardMaxSessions:6,minRetentionMs:1000,now:()=>sessionTime,onEvict:(r,why)=>evictions.push([r.sessionId,why])});
  for(let i=0;i<5;i++)registry.register("s"+i,{close:async()=>{}},{authClientId:"owner"});
  assert.ok(registry.targetSessions()>2);assert.equal(registry.acquire("s1","other"),undefined);
  const held=registry.acquire("s1","owner");assert.ok(held);sessionTime=2000;await registry.trimTo(2);assert.ok(registry.get("s1"));held.release();assert.ok(evictions.length);
  const pool=new ReplayPool({maxBytes:2000000,maxEvents:10});
  const a=pool.session(),b=pool.session();const cursor=await a.storeEvent("stream",{});const item={jsonrpc:"2.0",id:1,result:{ok:true}};
  await a.storeEvent("stream",item);assert.equal(await b.getStreamIdForEventId(cursor),undefined);
  const replay=[];await a.replayEventsAfter(cursor,{send:async(id,m)=>replay.push(m)});assert.deepEqual(replay,[item]);
  const j=new ToolResultJournal(join(temp,"journal"));
  const args={workspaceId:"w",x:"test"};
  const first=await j.begin({owner:"o",sessionId:"s",rpcId:1,tool:"write",args,requestId:"r"});
  assert.equal((await j.begin({owner:"o",sessionId:"s",rpcId:1,tool:"write",args})).retry,true);
  const big="中文🚀\0".repeat(70000),original={content:[{type:"text",text:big}],structuredContent:{result:big,processHandle:"p",running:false,exitCode:0},
    _meta:{devspaceContinuationSender:{secret:"hidden-capability"},card:{payload:{content:[{type:"text",text:big}]}}}};
  await j.complete(first.receipt,original);
  const compact=compactToolResult({jsonrpc:"2.0",id:1,result:original},first.receipt);
  assert.ok(wireBytes(compact)<WIRE_BYTES);assert.equal(compact.result.structuredContent.processHandle,"p");
  let full="",offset=0;while(offset!==null){const page=await j.page("o",first.receipt.id,{offset,maxChars:60000});full+=page.text;offset=page.nextOffset;}assert.equal(full,big);
  const restarted=new ToolResultJournal(join(temp,"journal"));assert.equal((await restarted.status("o",first.receipt.id)).status,"completed");
  await assert.rejects(restarted.status("other",first.receipt.id),/not authorized/);
  const jsPage=await restarted.page("o",first.receipt.id,{view:"json",maxChars:60000});assert.ok(!jsPage.text.includes("hidden-capability"));
  const pending=await restarted.begin({owner:"o",sessionId:"s",rpcId:2,tool:"edit",args});const reopened=new ToolResultJournal(join(temp,"journal"));
  assert.equal((await reopened.status("o",pending.receipt.id)).status,"outcome-unknown");
  // Exercise the actual Windows HTTP/SSE server with its own OAuth database.
  const configDir=join(temp,"config"),stateDir=join(temp,"state"),runDir=join(temp,"run"),workspace=join(temp,"workspace");
  for(const dir of [configDir,stateDir,runDir,workspace,join(temp,"data","config")])mkdirSync(dir,{recursive:true});
  setenv("DEVSPACE_PORTABLE_ROOT",temp);setenv("DEVSPACE_PORTABLE_RUN_DIR",runDir);setenv("DEVSPACE_PLUGIN_ROOT",join(temp,"plugins"));
  writeFileSync(join(temp,"data","config","model-workflow.json"),JSON.stringify({formatVersion:1,enabled:false,updatedAt:"test"}));
  writeFileSync(join(configDir,"config.json"),JSON.stringify({host:"127.0.0.1",port:17676,publicBaseUrl:"http://127.0.0.1:17676",allowedRoots:[workspace],stateDir,subagents:false,features:{continuationGuard:false}}));
  writeFileSync(join(configDir,"auth.json"),JSON.stringify({ownerToken:"isolated-dev7-test-owner-token"}));
  const config=loadConfig({...process.env,DEVSPACE_CONFIG_DIR:configDir,DEVSPACE_STATE_DIR:stateDir,DEVSPACE_TOOL_MODE:"codex",DEVSPACE_WIDGETS:"off",
      DEVSPACE_SUBAGENTS:"0",DEVSPACE_LOG_REQUESTS:"0",DEVSPACE_LOG_TOOL_CALLS:"0",DEVSPACE_CONTINUATION_GUARD:"0",
      DEVSPACE_PERMISSION_PROFILE:"custom",DEVSPACE_ALLOW_ARBITRARY_COMMANDS:"1",DEVSPACE_ALLOW_SHELL_MUTATION:"1"});
  service=createServer(config);http=service.app.listen(0,"127.0.0.1");
  await new Promise((r,e)=>{http.once("listening",r);http.once("error",e);});
  provider=new SingleUserOAuthProvider(config.oauth,new URL("/mcp",config.publicBaseUrl),stateDir);
  const makeToken=name=>{const c=provider.oauthStore.registerClient({client_name:name,redirect_uris:["http://127.0.0.1/callback"]},["127.0.0.1"]);return provider.issueTokens(c.client_id,config.oauth.scopes,new URL("/mcp",config.publicBaseUrl)).access_token;};
  const token=makeToken("dev7-wire"),other=makeToken("dev7-other");
  const url="http://127.0.0.1:"+http.address().port+"/mcp";
  const headers=(auth,sid)=>({"Authorization":"Bearer "+auth,"Accept":"application/json, text/event-stream","Content-Type":"application/json",
    ...(sid?{"Mcp-Session-Id":sid,"MCP-Protocol-Version":"2025-11-25"}:{})});
  async function post(auth,sid,id,method,params={},signal){
    const body={jsonrpc:"2.0",...(id!==undefined?{id}:{}),method,params};
    return fetch(url,{method:"POST",headers:headers(auth,sid),body:JSON.stringify(body),signal:signal||AbortSignal.timeout(20000)});
  }
  function parse(body){
    const events=body.split(/\r?\n\r?\n/);const output=[];
    for(const e of events){const data=e.split(/\r?\n/).filter(l=>l.startsWith("data:")).map(l=>l.slice(5).trimStart()).join("\n");
      if(data.trim()){assert.ok(Buffer.byteLength(data)<1048576,"SSE event exceeded host limit");output.push(JSON.parse(data));}}
    if(!output.length&&body.trim().startsWith("{"))output.push(JSON.parse(body));
    return output;
  }
  async function init(auth,id){
    const response=await post(auth,null,id,"initialize",{protocolVersion:"2025-11-25",capabilities:{},clientInfo:{name:"dev7-wire",version:"1"}});
    assert.equal(response.status,200);const sid=response.headers.get("mcp-session-id");assert.ok(sid);parse(await response.text());
    const n=await post(auth,sid,undefined,"notifications/initialized");assert.equal(n.status,202);await n.text();return sid;
  }
  const sid=await init(token,0);
  async function call(id,name,arguments_,auth=token,session=sid){
    const response=await post(auth,session,id,"tools/call",{name,arguments:arguments_});
    assert.equal(response.status,200,await (response.status===200?Promise.resolve(""):response.text()));
    const body=await response.text();const message=parse(body).find(m=>m.id===id);
    assert.ok(message,"response missing for "+name);assert.ok(!message.error,JSON.stringify(message.error));
    return message.result;
  }
  const opened=await call(1,"open_workspace",{path:workspace});
  assert.ok(!opened.isError,JSON.stringify(opened));const workspaceId=opened.structuredContent?.workspaceId;assert.ok(workspaceId);
  const exe=join(ROOT,"runtime","node","node.exe"),marker=join(workspace,"effect.txt");
  const command={workspaceId,argv:[exe,"-e","require('fs').appendFileSync(process.argv[1],'x'); process.stdout.write('Z'.repeat(650000))",marker],yieldTimeMs:10000,maxOutputTokens:100000};
  const result=await call(2,"exec_command",command);
  assert.ok(!result.isError,JSON.stringify(result).slice(0,400));
  const receiptId=result._meta?.devspaceResultReceipt?.receiptId;
  assert.ok(receiptId,"oversized response must provide a receipt");
  assert.equal(result.structuredContent?.exitCode,0);
  assert.equal(readFileSync(marker,"utf8"),"x");
  const retry=await call(2,"exec_command",command);assert.ok(!retry.isError);assert.equal(readFileSync(marker,"utf8"),"x");
  const sid2=await init(token,3);
  const listed=await call(4,"tool_result_list",{tool:"exec_command"},token,sid2);assert.ok(listed.structuredContent.records.some(r=>r.receiptId===receiptId));
  const page=await call(5,"tool_result_read",{receiptId,view:"text",maxChars:60000},token,sid2);assert.equal(page.structuredContent.result.length,60000);assert.equal(page.structuredContent.nextOffset,60000);
  let raw="",pos=0;
  while(true){const p=await call(100+pos,"process_log_read",{workspaceId,processHandle:result.structuredContent.processHandle,offset:pos,maxBytes:65536},token,sid2);
    assert.ok(!p.isError,JSON.stringify(p).slice(0,400));raw+=p.structuredContent.result;const data=p.structuredContent.page;
    pos=data.nextOffset;if(data.eof)break;}
  assert.equal(raw.length,650000);assert.match(raw,/^Z+$/);
  const badSession=await post(other,sid,6,"ping");assert.equal(badSession.status,404);await badSession.text();
  const otherSid=await init(other,7);
  const denied=await call(8,"tool_result_status",{receiptId},other,otherSid);assert.equal(denied.isError,true);
  // Body above the former hidden 100 KiB Express limit must be parsed.
  const larger=await post(token,sid2,9,"ping",{_meta:{pad:"a".repeat(150000)}});assert.equal(larger.status,200);parse(await larger.text());
  const tooLarge=await post(token,sid2,10,"ping",{_meta:{pad:"a".repeat(4*1024*1024+10)}});assert.equal(tooLarge.status,413);await tooLarge.text();
  // Native attachment crosses the raw-size ceiling but remains recoverable.
  const bytes=randomBytes(900000);writeFileSync(join(workspace,"large.pdf"),bytes);
  const attachment=await call(11,"read_attachment",{workspaceId,path:"large.pdf"},token,sid2);
  const attachmentReceipt=attachment._meta?.devspaceResultReceipt?.receiptId;assert.ok(attachmentReceipt);
  const binaryPage=await call(12,"tool_result_read",{receiptId:attachmentReceipt,view:"attachment",maxChars:60000},token,sid2);
  assert.equal(binaryPage.structuredContent.result,bytes.toString("base64").slice(0,60000));
  // Disconnect a real HTTP response after the SDK's priming SSE event,
  // then resume that exact stream using Last-Event-ID. The effect is executed
  // once even though the original TCP response was abandoned.
  const streamMarker=join(workspace,"sse-effect.txt"),ctrl=new AbortController();
  const interrupted=await post(token,sid2,13,"tools/call",{name:"exec_command",arguments:{
      workspaceId,argv:[exe,"-e","require('fs').appendFileSync(process.argv[1],'once');setTimeout(()=>console.log('recovered-stream-result'),900)",streamMarker],
      yieldTimeMs:10000,maxOutputTokens:1000}},ctrl.signal);
  assert.equal(interrupted.status,200);
  const reader=interrupted.body.getReader(),decoder=new TextDecoder();let priming="",cursorId;
  for(let i=0;i<8&&!cursorId;i++){
      const chunk=await reader.read();if(chunk.done)break;
      priming+=decoder.decode(chunk.value,{stream:true});
      cursorId=priming.match(/(?:^|\n)id: ([^\r\n]+)/)?.[1];
  }
  assert.ok(cursorId,"real SSE priming event is required for replay");
  ctrl.abort();await reader.cancel().catch(()=>{});
  let replayResponse;
  for(let attempt=0;attempt<6;attempt++){
    await new Promise(r=>setTimeout(r,150));
    replayResponse=await fetch(url,{method:"GET",headers:{...headers(token,sid2),"Last-Event-ID":cursorId},signal:AbortSignal.timeout(10000)});
    if(replayResponse.status===200)break;
    const detail=await replayResponse.text();console.log("replay HTTP",replayResponse.status,detail.slice(0,300));
    if(replayResponse.status!==409)break;
  }
  assert.equal(replayResponse.status,200,"resume GET must accept the cursor");
  const resumedReader=replayResponse.body.getReader();let resumed="",replayedResult=null;
  try{
      while(!replayedResult){
          const chunk=await resumedReader.read();if(chunk.done)break;
          resumed+=decoder.decode(chunk.value,{stream:true});
          const events=resumed.split(/\r?\n\r?\n/);resumed=events.pop()||"";
          for(const event of events){
              const data=event.split(/\r?\n/).find(l=>l.startsWith("data:"));
              if(data?.slice(5).trim()){const message=JSON.parse(data.slice(5));if(message.id===13)replayedResult=message.result;}
          }
      }
  }finally{await resumedReader.cancel().catch(()=>{});}
  assert.ok(replayedResult,"SDK replay must deliver the original response");
  assert.match(JSON.stringify(replayedResult),/recovered-stream-result/);
  assert.equal(readFileSync(streamMarker,"utf8"),"once");
  console.log(JSON.stringify({realInterruptedSseReplay:true,quicDefaultOff:true,explicitQuicFallback:true,dnsAndCancellationNotRestart:true,adaptiveSessions:true,oauthSessionFence:true,
      replayPoolIsolation:true,durableReceipt:true,exactRetryNotRepeated:true,receiptPagination:true,realHttpSseWireBudget:true,
      freshSessionReceiptRecovery:true,fullProcessLog:true,requestBody4MiB:true,largeAttachmentPreserved:true,receiptOwnerIsolation:true}));
}finally{
  if(service){await new Promise(r=>setTimeout(r,1200));await service.close().catch(()=>{});}
  if(http)await new Promise(r=>http.close(r));
  try{provider?.oauthStore?.close?.();}catch{}
  for(const k of Object.keys(process.env))if(!(k in savedEnv))delete process.env[k];Object.assign(process.env,savedEnv);
  rmSync(temp,{recursive:true,force:true});
}
