"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),crypto=require("node:crypto");
const {loadCriticalJson,writeCriticalJson}=require("./critical-config-json.cjs");
const reverse=require("./ssh-reverse-tunnel.cjs");
const {readAgentNetwork,validCriticalNetwork}=require("./agent-network.cjs");
const {remoteSshAdminFactory}=require("./remote-ssh-admin.cjs");
const {sshFailureCode}=require("./ssh-error-codes.cjs");
const base=path.join(__dirname,"..","..","test-fixtures");
fs.mkdirSync(base,{recursive:true});
function fixture(){
 const root=fs.mkdtempSync(path.join(base,"config-"));
 fs.mkdirSync(path.join(root,"data","config"),{recursive:true});
 return {root,config:path.join(root,"data","config","ssh-reverse-tunnels.json"),
   done(){fs.rmSync(root,{recursive:true,force:true});}};
}
function cfg(root,key="name:55301",remotePort=18965){
 return reverse.validateSpec({key,remotePort,localHost:"127.0.0.1",localPort:7677,enabled:true});
}
test("legacy valid tunnel config is snapshotted and zero-byte-content recovered",()=>{
 const f=fixture();try{
  const key="name:55301",original={formatVersion:1,tunnels:{[key]:cfg(f.root,key)}};
  fs.writeFileSync(f.config,JSON.stringify(original));
  assert.deepEqual(reverse.entries(f.root),original);
  for(const side of [".last-good-a",".last-good-b"])
   assert.equal(fs.existsSync(f.config+side),true);
  const size=fs.statSync(f.config).size;
  fs.writeFileSync(f.config,Buffer.alloc(size));
  assert.deepEqual(reverse.entries(f.root),original);
  const h=crypto.createHash("sha256").update(Buffer.alloc(size)).digest("hex");
  assert.deepEqual(fs.readFileSync(f.config+".corrupt-"+h),Buffer.alloc(size));
  assert.equal(sshFailureCode(new Error("SSH_CONFIG_CORRUPT")),"CONFIG_CORRUPT");
 }finally{f.done();}
});
test("two generations preserve last valid config after second edit",()=>{
 const f=fixture();try{
  reverse.writeEntry(f.root,cfg(f.root));
  reverse.writeEntry(f.root,cfg(f.root,"name:H200",19389));
  const before=reverse.entries(f.root);
  assert.equal(Object.keys(before.tunnels).length,2);
  fs.writeFileSync(f.config,Buffer.alloc(fs.statSync(f.config).size));
  const recovered=reverse.entries(f.root);
  assert.equal(Object.keys(recovered.tunnels).length,2);
  assert.equal(recovered.tunnels["name:H200"].remotePort,19389);
 }finally{f.done();}
});
test("both snapshots invalid: no silent reset and no overwrite",()=>{
 const f=fixture();try{
  reverse.writeEntry(f.root,cfg(f.root));
  for(const side of [".last-good-a",".last-good-b"])
   fs.writeFileSync(f.config+side,Buffer.alloc(128));
  fs.writeFileSync(f.config,Buffer.alloc(500));
  const before=fs.readFileSync(f.config);
  assert.throws(()=>reverse.entries(f.root),{code:"SSH_CONFIG_CORRUPT"});
  assert.deepEqual(fs.readFileSync(f.config),before);
 }finally{f.done();}
});
test("unfinished atomic temp file does not replace good configuration",()=>{
 const f=fixture();try{
  reverse.writeEntry(f.root,cfg(f.root));
  const before=fs.readFileSync(f.config);
  fs.writeFileSync(f.config+".tmp-crash",Buffer.alloc(512));
  assert.deepEqual(fs.readFileSync(f.config),before);
  assert.equal(reverse.entries(f.root).tunnels["name:55301"].remotePort,18965);
 }finally{f.done();}
});
test("a competing write during atomic replacement is detected without override",()=>{
 const f=fixture();const originalSync=fs.fsyncSync;
 try{
  const validator=x=>x&&Number.isInteger(x.counter);
  const q=path.join(f.root,"counter.json");
  writeCriticalJson(q,{counter:1},validator);
  let injected=false;
  fs.fsyncSync=function(fd){
   if(!injected){injected=true;fs.writeFileSync(q,JSON.stringify({counter:9}));}
   return originalSync(fd);
  };
  assert.throws(()=>writeCriticalJson(q,{counter:2},validator),{code:"SSH_CONFIG_CONCURRENT_CHANGE"});
  assert.equal(JSON.parse(fs.readFileSync(q)).counter,9);
 }finally{fs.fsyncSync=originalSync;f.done();}
});
test("Agent gateway critical JSON recovers exact ports, never widens to wildcard",()=>{
 const f=fixture();try{
  const q=path.join(f.root,"data","config","agent-network.json");
  const network={formatVersion:1,enabled:true,port:7677,bindHost:"192.168.100.9",
    bindHosts:["192.168.100.9"]};
  writeCriticalJson(q,network,validCriticalNetwork);
  fs.writeFileSync(q,Buffer.alloc(100));
  const value=readAgentNetwork(f.root);
  assert.equal(value.enabled,true);
  assert.deepEqual(value.bindHosts,["192.168.100.9"]);
  assert.equal(value.port,7677);
 }finally{f.done();}
});
test("SSH profile store preserves encrypted string exactly after corruption",async()=>{
 const f=fixture();try{
  const q=path.join(f.root,"data","remote-agent-ssh-profiles.json");
  const secret="FAKE-ENCRYPTED-TEST-ONLY-BYTES";
  fs.writeFileSync(q,JSON.stringify({Profiles:[{Key:"name:H200",Host:"192.168.0.2",
    Port:22,UserName:"ubuntu",ProtectedPassword:secret,AutoRecover:true}]}));
  const svc=remoteSshAdminFactory({root:f.root,readJson(){return null;},
    writeJson(){throw Error("unexpected legacy write");},restrictAcl(){},
    remoteAdmin:async()=>({agents:[]})});
  const first=await svc.handle("list",{});assert.equal(first.profiles.length,1);
  fs.writeFileSync(q,Buffer.alloc(fs.statSync(q).size));
  const restored=await svc.handle("list",{});
  assert.equal(restored.profiles[0].hasPassword,true);
  assert.equal(JSON.parse(fs.readFileSync(q)).Profiles[0].ProtectedPassword,secret);
 }finally{f.done();}
});
test("malformed tunnel schema never restored even when checksum matches",()=>{
 const f=fixture();try{
  const q=f.config;
  const corrupt={formatVersion:1,tunnels:{"name:fake":{key:"name:fake",
    remotePort:1,localPort:7677,localHost:"0.0.0.0",enabled:true}}};
  const raw=Buffer.from(JSON.stringify(corrupt));
  const hash=crypto.createHash("sha256").update(raw).digest("hex");
  fs.writeFileSync(q+".last-good-a",JSON.stringify({
   format:1,name:path.basename(q),sha256:hash,content:raw.toString("base64")}));
  fs.writeFileSync(q,Buffer.alloc(123));
  assert.throws(()=>reverse.entries(f.root),{code:"SSH_CONFIG_CORRUPT"});
  assert.deepEqual(fs.readFileSync(q),Buffer.alloc(123));
 }finally{f.done();}
});
