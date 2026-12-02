import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import {createRequire} from "node:module";
const require=createRequire(import.meta.url);
const {validateAgentUrl,lanAgentEndpointEnabled}=require("./agent-network.cjs");
const {keyId,validateSpec}=require("./ssh-reverse-tunnel.cjs");
const manager=fs.readFileSync("setup/portable-manager.cjs","utf8");
const source=manager.slice(manager.indexOf("async function runRemoteSshAdmin(action"),manager.indexOf("function agentNetworkGet()"));
const scratch=fs.mkdtempSync(path.resolve("reports/.tmp-dev5-ssh-"));
const key="agent_99df5e215d", agentId=key;
const oldUrl="http://127.0.0.1:19390", newUrl="http://127.0.0.1:19389";
const gateway={enabled:true,port:7677,bindHost:"192.168.221.238",bindHosts:["192.168.221.238"]};
const spec=(port)=>validateSpec({key,remotePort:port,localHost:gateway.bindHost,localPort:gateway.port,enabled:true});
const readJson=(p,d)=>fs.existsSync(p)?JSON.parse(fs.readFileSync(p,"utf8")):d;
const writeJson=(p,v)=>{fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,JSON.stringify(v));};
function fixture(name,{entry=spec(19390),actualUrl=oldUrl,actualMode="ssh-reverse",pending=false,badPorts=[],occupied=[],unsafe=false,probeError="",recoverError="",revoked=false}={}){
  const root=path.join(scratch,name),RUN_DIR=path.join(root,"run"),CONFIG_DIR=path.join(root,"config");
  const journal=path.join(RUN_DIR,"ssh-reverse",keyId(key)+".recovery.json");
  let selected=entry,active=Boolean(entry),remote={serverUrl:actualUrl,connectionMode:actualMode};
  let choices=0,stops=0,attempts=0,recoverFailure=recoverError;
  const trace=[];
  if(pending)writeJson(journal,{previous:spec(19390),nextPort:19389});
  const agent={id:agentId,name:"H200",status:revoked?"revoked":"offline",installRoot:"/workspace",metadata:{serverUrl:oldUrl,connectionMode:"ssh-reverse"}};
  const reverseTunnel={
    keyId,validateSpec,entries:()=>({tunnels:selected?{[key]:selected}:{}}),
    state:()=>({active}),status:()=>({active,phase:active?"running":"stopped",sshPid:active?55:0}),
    writeEntry:(_root,next)=>{selected=next;trace.push(["write-tunnel",next.remotePort]);return next;},
    spawnSupervisor:()=>{active=true;trace.push(["spawn",selected.remotePort]);},
    stopTunnel:async(_root,_key,options={})=>{active=false;stops++;if(options.disable&&selected)selected={...selected,enabled:false};},
  };
  const service={
    pickReversePort:(_key,port=0,excluded=[])=>{
      if(port){if(occupied.includes(port))throw Error("SSH_REVERSE_PORT_BUSY");return port;}
      choices++;
      return [19389,19388,19387].find(p=>!excluded.includes(p)&&!occupied.includes(p));
    },
    verifyReverseLoopback:(_key,port)=>{
      if(unsafe)throw Error("SSH_REVERSE_FORWARD_UNSAFE_BINDING");
      if(badPorts.includes(port))throw Error("SSH_REVERSE_NO_LISTENER");
    },
    probeReverseUrl:(_key,url)=>{
      if(badPorts.includes(Number(new URL(url).port)))throw Error("DEVSPACE_AGENT_WS_NOT_UPGRADED");
    },
    handle:async(action,payload)=>{
      trace.push([action,payload.serverUrl]);
      if(action==="inspect-network")return {...remote};
      if(action==="list")return {profiles:[]};
      if(action==="probe"){
        if(probeError)throw Error(probeError);
        return {ok:true};
      }
      if(action==="recover"){
        attempts++;
        assert.equal(payload.agentId,agentId);
        if(recoverFailure)throw Error(recoverFailure);
        remote={serverUrl:payload.serverUrl,connectionMode:payload.connectionMode};
        return {ok:true,agentId,agent:{...agent,status:"online"}};
      }
      throw Error("Unexpected action "+action);
    }
  };
  const context={fs,path,process,ROOT:root,RUN_DIR,CONFIG_DIR,CONFIG_FILE:path.join(CONFIG_DIR,"config.json"),
    readJson,writeJson,restrictAcl:()=>{},remoteSshAdminFactory:()=>service,
    runRemoteAgentAdmin:async()=>({agents:[agent]}),reverseTunnel,
    readAgentNetwork:()=>gateway,validateAgentUrl,lanAgentEndpointEnabled,URL,
    os:{networkInterfaces:()=>({test:[{family:"IPv4",internal:false,address:gateway.bindHost}]})},
    setTimeout:fn=>{queueMicrotask(fn);return 0;},
  };
  vm.createContext(context);
  vm.runInContext(source,context);
  return {recover:(extra={})=>context.runRemoteSshAdmin("recover",{key,agentId,...extra}),
    journal,trace,get selected(){return selected;},get choices(){return choices;},get attempts(){return attempts;},
    get stops(){return stops;},get remote(){return remote;},clearFailure(){recoverFailure="";},
    connection:()=>readJson(path.join(CONFIG_DIR,"agent-connections.json"),{})[agentId],
    lock:path.join(RUN_DIR,"ssh-reverse",keyId(key)+".transaction")};
}
try{
  const pending=fixture("pending",{entry:spec(19389),pending:true});
  await pending.recover();
  assert.equal(pending.remote.serverUrl,newUrl);
  assert.equal(pending.connection().serverUrl,newUrl);
  assert.equal(pending.choices,0);
  assert.equal(fs.existsSync(pending.journal),false);
  const busy=fixture("occupied",{badPorts:[19390],occupied:[19390]});
  await busy.recover();
  assert.equal(busy.remote.serverUrl,newUrl);
  assert.equal(busy.choices,1);
  assert.equal(fs.existsSync(busy.journal),false);
  const retry=fixture("failed-heartbeat",{entry:spec(19389),pending:true,recoverError:"heartbeat missing"});
  await assert.rejects(retry.recover(),/heartbeat missing/);
  assert.equal(retry.selected.remotePort,19389);
  assert.equal(fs.existsSync(retry.journal),true);
  retry.clearFailure();
  await retry.recover();
  assert.equal(retry.choices,0);
  assert.equal(retry.remote.serverUrl,newUrl);
  assert.equal(fs.existsSync(retry.journal),false);
  const same=fixture("same-port");
  await same.recover();
  assert.equal(same.remote.serverUrl,oldUrl);
  assert.equal(same.choices,0);
  assert.equal(same.stops,0);
  const insecure=fixture("non-loopback",{unsafe:true});
  await assert.rejects(insecure.recover(),/UNSAFE_BINDING/);
  assert.equal(insecure.attempts,0);
  assert.equal(insecure.choices,0);
  assert.equal(insecure.selected.enabled,false);
  const direct=fixture("direct-fallback",{entry:null,actualMode:"lan",actualUrl:"http://192.168.221.238:7677",probeError:"DEVSPACE_AGENT_WS_NOT_UPGRADED"});
  await direct.recover();
  assert.equal(direct.remote.connectionMode,"ssh-reverse");
  assert.equal(direct.remote.serverUrl,newUrl);
  const auth=fixture("authentication",{entry:null,actualMode:"lan",actualUrl:"http://192.168.221.238:7677",probeError:"SSH transport failed: Permission denied"});
  await assert.rejects(auth.recover(),/Permission denied/);
  assert.equal(auth.choices,0);
  assert.equal(auth.attempts,0);
  const revoked=fixture("revoked",{revoked:true});
  await assert.rejects(revoked.recover(),/revoked/);
  assert.equal(revoked.attempts,0);
  const concurrent=fixture("concurrent");
  fs.mkdirSync(path.dirname(concurrent.lock),{recursive:true});
  fs.writeFileSync(concurrent.lock,String(process.pid));
  await assert.rejects(concurrent.recover(),/SSH_RECOVERY_IN_PROGRESS/);
  assert.equal(concurrent.attempts,0);
  console.log(JSON.stringify({pendingPortMigration:true,occupiedPortRotation:true,heartbeatFailureJournalRetry:true,
    samePortNoRotation:true,unsafeBindingRejected:true,directToVerifiedReverseFallback:true,authenticationFailsClosed:true,
    revokedIdentityRejected:true,concurrentRecoveryFenced:true}));
}finally{fs.rmSync(scratch,{recursive:true,force:true});}
