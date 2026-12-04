import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {createRequire} from "node:module";
const require=createRequire(import.meta.url);
const cp=require("node:child_process");
const {remoteSshAdminFactory}=require("./remote-ssh-admin.cjs");
const {sshFailureCode}=require("./ssh-error-codes.cjs");
const root=fs.mkdtempSync(path.resolve("reports/.tmp-dev5-migrate-"));
const state="/workspace/.devspace-agent/enroll-verified";
const id="agent_99df5e215d";
const previous="http://127.0.0.1:19390",next="http://127.0.0.1:19389";
const fakeSsh=path.join(root,"runtime","git","usr","bin","ssh.exe");
fs.mkdirSync(path.dirname(fakeSsh),{recursive:true});
fs.writeFileSync(fakeSsh,"mock");
fs.mkdirSync(path.join(root,"data"),{recursive:true});
fs.writeFileSync(path.join(root,"data","remote-agent-ssh-profiles.json"),JSON.stringify({
  Profiles:[{Key:id,Host:"gpu.example.test",Port:22,UserName:"ubuntu",AutoRecover:true}]
}));
let actual=previous, backup=previous, stops=0,restarts=0,changes=0,rollbacks=0,failHeartbeat=false,failedProbe=false;
const saved=cp.spawnSync;
const service=remoteSshAdminFactory({
    resolveRoute:async()=>({address:"192.168.1.10",bindAddress:"192.168.1.10",mode:"auto",interfaceId:"fixture"}),
  root,readJson:(p,d)=>fs.existsSync(p)?JSON.parse(fs.readFileSync(p,"utf8")):d,
  writeJson:(p,v)=>fs.writeFileSync(p,JSON.stringify(v)),restrictAcl:()=>{},
  remoteAdmin:async(action)=>{
    assert.equal(action,"list");
    if(failHeartbeat)throw Error("injected heartbeat failure");
    const seen=new Date().toISOString();
    return {agents:[{id,status:"online-recent",connectedAt:seen,lastSeenAt:seen,metadata:{serverUrl:actual}}]};
  },
});
const ok=(stdout)=>({status:0,stdout,stderr:""});
try{
  cp.spawnSync=(file,args,opts)=>{
    if(String(file)!==fakeSsh)return saved(file,args,opts);
    const script=String(opts.input||"");
    const bash=saved(path.resolve("runtime/git/bin/bash.exe"),["-n"],{input:script,encoding:"utf8",timeout:10000,windowsHide:true});
    assert.equal(bash.status,0,String(bash.stderr||""));
    if(script.includes("DEVSPACE_AGENT_STATE_NOT_FOUND"))
      return ok("DEVSPACE_AGENT_STATE="+state+"\n");
    if(script.includes("DEVSPACE_AGENT_NETWORK="))
      return ok("DEVSPACE_AGENT_NETWORK="+JSON.stringify({serverUrl:actual,connectionMode:"ssh-reverse"})+"\n");
    if(script.includes("DEVSPACE_AGENT_WS_STATUS")){
      assert.ok(script.includes("if not chunk:break"),"a closed socket must not spin until SSH timeout");
      if(failedProbe)return {status:1,stdout:"DEVSPACE_AGENT_WS_NOT_UPGRADED",stderr:""};
      assert.ok(script.includes("override='"+next+"'")||script.includes("override='"+actual+"'"));
      return ok("DEVSPACE_AGENT_WS_STATUS=HTTP/1.1 101 Switching Protocols\n");
    }
    if(script.includes("DEVSPACE_AGENT_CONFIG_WRITTEN")){
      if(script.includes("restore=1")){actual=backup;rollbacks++;}
      else {backup=actual;actual=script.match(/server='([^']+)'/)[1];changes++;}
      return ok("DEVSPACE_AGENT_CONFIG_WRITTEN\n");
    }
    if(script.includes("DEVSPACE_AGENT_STATE_STOPPED=")){stops++;return ok("DEVSPACE_AGENT_STATE_STOPPED="+state+"\n");}
    if(script.includes("DEVSPACE_AGENT_ALREADY_RUNNING")&&script.includes("DEVSPACE_AGENT_STARTED")){
      restarts++;return ok("DEVSPACE_AGENT_STARTED\n");
    }
    throw Error("Unexpected SSH script");
  };
  const payload={key:id,agentId:id,installRoot:"/workspace",connectionMode:"ssh-reverse",serverUrl:next};
  const result=await service.handle("recover",payload);
  assert.equal(result.ok,true);assert.equal(actual,next);assert.equal(changes,1);
  assert.equal(stops,1);assert.equal(restarts,1);
  const healthy=await service.handle("recover",payload);
  assert.equal(healthy.restart,"not-needed");assert.equal(stops,1);assert.equal(changes,1);
  actual=previous;failHeartbeat=true;
  await assert.rejects(service.handle("recover",payload),/injected heartbeat failure/);
  assert.equal(actual,previous);assert.equal(rollbacks,1);
  assert.equal(stops,3);assert.equal(restarts,3);
  failHeartbeat=false;failedProbe=true;
  await assert.rejects(service.handle("recover",payload),/Agent 服务入口/);
  assert.equal(changes,2);assert.equal(stops,3,"no restart before verified replacement endpoint");
  assert.equal(sshFailureCode(Error("SSH_RECOVERY_IN_PROGRESS")),"RECOVERY_IN_PROGRESS");
  assert.equal(sshFailureCode(Error("SSH_AGENT_CONFIG_ROLLBACK_FAILED: heartbeat")),"AGENT_CONFIG_ROLLBACK_FAILED");
  console.log(JSON.stringify({identityFencedMigration:true,newHeartbeatRequired:true,healthyAgentNotRestarted:true,
    configRollbackOnHeartbeatFailure:true,unverifiedEndpointNoRestart:true,bashSyntaxChecked:true,safeDiagnostics:true}));
}finally{cp.spawnSync=saved;fs.rmSync(root,{recursive:true,force:true});}
