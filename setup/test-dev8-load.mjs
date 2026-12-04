import assert from "node:assert/strict";
import {mkdirSync,mkdtempSync,writeFileSync,readFileSync,rmSync,existsSync} from "node:fs";
import {join,resolve} from "node:path";
import {createRequire} from "node:module";
import {randomBytes} from "node:crypto";
import {spawn,spawnSync} from "node:child_process";
import {monitorEventLoopDelay,performance} from "node:perf_hooks";
import {LoadGovernor} from "../app/node_modules/@waishnav/devspace/dist/load-governor.js";
import {createServer} from "../app/node_modules/@waishnav/devspace/dist/server.js";
import {loadConfig} from "../app/node_modules/@waishnav/devspace/dist/config.js";
import {SingleUserOAuthProvider} from "../app/node_modules/@waishnav/devspace/dist/oauth-provider.js";
import {ToolResultJournal,ReplayPool,compactToolResult,WIRE_BYTES,wireBytes} from "../app/node_modules/@waishnav/devspace/dist/transport-reliability.js";
import {McpSessionRegistry} from "../app/node_modules/@waishnav/devspace/dist/mcp-sessions.js";
const require=createRequire(import.meta.url);
const {cloudflareArgs,classifyLine,TunnelReliability}=require("./tunnel-reliability.cjs");
const ROOT=resolve(""),cache=join(ROOT,".test-cache");
mkdirSync(cache,{recursive:true});const temp=mkdtempSync(join(cache,"dev8-load-"));
const savedEnv={...process.env};
let service,http,provider;
function setenv(k,v){process.env[k]=v;}
try{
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

  const exe=join(ROOT,"runtime","node","node.exe");
  const git=(...args)=>{const r=spawnSync("git",["-C",workspace,...args],{encoding:"utf8",windowsHide:true,timeout:5000});if(r.status!==0)throw Error(r.stderr||String(r.error));};
  git("init","-q");git("config","user.name","DevSpace isolated test");git("config","user.email","load-test@example.invalid");
  writeFileSync(join(workspace,"fixture.txt"),"test\n");git("add","fixture.txt");git("commit","-qm","fixture");
  let seq=100;const wait=ms=>new Promise(r=>setTimeout(r,ms));
  const stats=values=>{const s=[...values].sort((a,b)=>a-b);const q=n=>Math.round(s[Math.floor((s.length-1)*n)]||0);return {n:s.length,p50:q(.5),p95:q(.95),max:q(1)};};
  const checked=async(id,name,args)=>{const t=performance.now();const result=await call(id,name,args);if(result.isError)throw Error("tool error "+name+" "+JSON.stringify(result.content).slice(0,200));return {result,ms:performance.now()-t};};
  const first=await checked(seq++,"open_workspace",{path:workspace});
  const workspaceId=first.result.structuredContent.workspaceId;
  // Independent process clock; no Cloudflare or production service involved.
  const probeCode=[
    "let active=true;let times=[];let errors=0;",
    "process.stdin.on('data',()=>{active=false;});",
    "const wait=ms=>new Promise(r=>setTimeout(r,ms));",
    "(async()=>{console.log('READY');while(active){let t=performance.now();try{const r=await fetch(process.argv[1],{signal:AbortSignal.timeout(7000)});await r.text();times.push(performance.now()-t);if(r.status!==200)errors++;}catch{errors++;times.push(performance.now()-t);}await wait(65);}console.log(JSON.stringify({times,errors}));process.exit(0);})();"
  ].join("\n");
  const measurements=[];
  async function phase(name,work){
    const p=spawn(exe,["-e",probeCode,url.replace(/\/mcp$/,"/.well-known/oauth-authorization-server")],{stdio:["pipe","pipe","pipe"],windowsHide:true});
    let out="",err="";p.stdout.on("data",b=>out+=b);p.stderr.on("data",b=>err+=b);
    const done=new Promise((r,e)=>{p.once("error",e);p.once("exit",(code)=>r(code));});
    const start=Date.now();while(!out.includes("READY")&&Date.now()-start<4000)await wait(20);assert.ok(out.includes("READY"),err);
    await wait(300);
    const lag=monitorEventLoopDelay({resolution:10});lag.enable();await wait(50);
    let elapsed,results;
    try{const t=performance.now();results=await work();elapsed=Math.round(performance.now()-t);await wait(120);}
    finally{lag.disable();p.stdin.write("stop\n");p.stdin.end();await done;}
    const probes=JSON.parse(out.trim().split(/\r?\n/).at(-1));
    const m={name,elapsed,toolMs:stats(results.map(x=>x.ms)),probeMs:stats(probes.times),probeErrors:probes.errors,eventLoopDelayMaxMs:Math.round(lag.max/1e6),eventLoopDelayP99Ms:Math.round(lag.percentile(99)/1e6)};
    measurements.push(m);console.log("PHASE",JSON.stringify(m));assert.equal(probes.errors,0);
    return m;
  }
  await phase("baseline",async()=>{await wait(900);return [await checked(seq++,"open_workspace",{path:workspace})];});
  for(const n of [4,12,24,48]){
    const m=await phase("parallel_open_"+n,()=>Promise.all(Array.from({length:n},()=>checked(seq++,"open_workspace",{path:workspace}))));
    assert.ok(m.eventLoopDelayMaxMs<1000,"concurrent workspace open must not block the event loop for one second");
  }
  await phase("parallel_async_exec_8",()=>Promise.all(Array.from({length:8},()=>checked(seq++,"exec_command",{workspaceId,argv:[exe,"-e","setTimeout(()=>console.log('ok'),900)"],yieldTimeMs:5000,maxOutputTokens:100}))));
  const outputTest=await phase("parallel_log_output_8",async()=>{
    const results=await Promise.all(Array.from({length:8},()=>checked(seq++,"exec_command",{workspaceId,argv:[exe,"-e","process.stdout.write('Z'.repeat(2*1024*1024))"],yieldTimeMs:10000,maxOutputTokens:100})));
    for(const x of results){
      const handle=x.result.structuredContent.processHandle;
      const page=await checked(seq++,"process_log_read",{workspaceId,processHandle:handle,offset:0,maxBytes:65536});
      assert.equal(page.result.structuredContent.page.totalBytes,2*1024*1024);
    }
    return results;
  });
  assert.ok(outputTest.eventLoopDelayMaxMs<1000);
  const lockTest=await phase("sqlite_write_lock_2200ms",async()=>{
    const lockCode="const DB=require(process.argv[1]);const db=new DB(process.argv[2]);db.exec('BEGIN IMMEDIATE');console.log('LOCKED');setTimeout(()=>{db.exec('ROLLBACK');db.close();},2200);";
    const modulePath=require.resolve("../app/node_modules/better-sqlite3");
    const locker=spawn(exe,["-e",lockCode,modulePath,join(stateDir,"devspace.sqlite")],{stdio:["ignore","pipe","pipe"],windowsHide:true});
    let stdout="",stderr="";locker.stderr.on("data",d=>stderr+=d);locker.stdout.on("data",d=>stdout+=d);
    const closed=new Promise(r=>locker.once("exit",r));
    try{const t=Date.now();while(!stdout.includes("LOCKED")&&Date.now()-t<3000)await wait(20);assert.ok(stdout.includes("LOCKED"),stderr);
      return [await checked(seq++,"open_workspace",{path:workspace})];}
    finally{await closed;}
  });
  assert.ok(lockTest.toolMs.max>=1500,"must actually wait for externally held lock");
  assert.ok(lockTest.eventLoopDelayMaxMs<600,"external SQLite lock wait must run outside event loop");
  assert.ok(lockTest.probeMs.max<1000,"health endpoint must remain responsive during SQLite writer wait");
  const governor=new LoadGovernor({normal:2,heavy:1,maxQueue:1,waitMs:100});
  try{
    const release=await governor.acquire("open_workspace");
    const queued=governor.acquire("open_workspace");
    await assert.rejects(governor.acquire("open_workspace"),/MCP_OVERLOADED_BEFORE_EXECUTION/);
    const control=await governor.acquire("tool_result_list");control();
    await assert.rejects(queued,/MCP_OVERLOADED_BEFORE_EXECUTION/);release();
    assert.equal(governor.snapshot().active,0);
  }finally{governor.close();}
  console.log("PASS_DEV8_LOAD",JSON.stringify({measurements,overloadBeforeExecution:true,controlReserved:true}));
}finally{
  if(service){await new Promise(r=>setTimeout(r,1200));await service.close().catch(()=>{});}
  if(http)await new Promise(r=>http.close(r));
  try{provider?.oauthStore?.close?.();}catch{}
  for(const k of Object.keys(process.env))if(!(k in savedEnv))delete process.env[k];Object.assign(process.env,savedEnv);
  rmSync(temp,{recursive:true,force:true});
}
