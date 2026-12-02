import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import {networkInterfaces} from "node:os";
import {createServer,connect} from "node:net";
import {createRequire} from "node:module";
import {pathToFileURL} from "node:url";
const require=createRequire(import.meta.url);
const {validateAgentUrl,validateLanSettings,lanAgentEndpointEnabled,reconcileLanBindings,resolveRecoveryLanAddress}=require("./agent-network.cjs");
const {keyId,validateSpec}=require("./ssh-reverse-tunnel.cjs");
const {startAgentLanGateway}=await import(pathToFileURL(path.resolve("app/node_modules/@waishnav/devspace/dist/agent-lan-gateway.js")));
const temp=fs.mkdtempSync(path.resolve("reports/.tmp-dev6-network-"));
const oldIp="192.168.221.238",newIp="192.168.221.100",vpnIp="10.10.2.8",otherIp="192.168.5.20";
const iface=(address)=>({address,family:"IPv4",internal:false,netmask:"255.255.255.0"});
const interfaces={vpn:[iface(newIp)],other:[iface(otherIp)]};
const old=validateLanSettings({enabled:true,port:7677,bindHosts:[oldIp,otherIp]});
assert.deepEqual(reconcileLanBindings(old,newIp,interfaces).settings.bindHosts,[otherIp,newIp]);
assert.equal(reconcileLanBindings({enabled:true,port:7677,bindHost:"0.0.0.0"},newIp,interfaces).changed,false);
assert.throws(()=>reconcileLanBindings({...old,enabled:false},newIp,interfaces),/disabled/);
assert.throws(()=>reconcileLanBindings(old,vpnIp,interfaces),/not an active/);
assert.equal(await resolveRecoveryLanAddress("gpu.example",22,interfaces,async()=>newIp),newIp);
await assert.rejects(resolveRecoveryLanAddress("gpu.example",22,interfaces,async()=>oldIp),/no active/);
await assert.rejects(resolveRecoveryLanAddress("gpu.example",22,interfaces,async()=>"8.8.8.8"),/no active/);
const sourceText=fs.readFileSync("setup/portable-manager.cjs","utf8");
const source=sourceText.slice(sourceText.indexOf("async function runRemoteSshAdmin(action"),sourceText.indexOf("function agentNetworkGet()"));
const key="name:gpu",agentId="agent_dev6test";
const readJson=(p,d)=>fs.existsSync(p)?JSON.parse(fs.readFileSync(p,"utf8")):d;
const writeJson=(p,v)=>{fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,JSON.stringify(v));};
function fixture(name,{mode="lan",initial=oldIp,enabled=true,route=newIp,allowAuto=true,failLan=false,status="offline",failAuth=false,pref=null,publicUrl="",failPublic=false,failReverse=false}={}){
  const root=path.join(temp,name),RUN_DIR=path.join(root,"run"),CONFIG_DIR=path.join(root,"config");
  const configPath=path.join(CONFIG_DIR,"agent-network.json"),prefs=path.join(CONFIG_DIR,"agent-connections.json");
  writeJson(configPath,{...old,enabled});
  if(publicUrl)writeJson(path.join(CONFIG_DIR,"config.json"),{publicBaseUrl:publicUrl});
  if(pref)writeJson(prefs,{[agentId]:pref});
  let actual={connectionMode:mode,serverUrl:mode==="lan"?"http://"+initial+":7677":mode==="internet"?"https://old.example":"http://127.0.0.1:19390"};
  let selected=mode==="ssh-reverse"?validateSpec({key,localHost:oldIp,localPort:7677,remotePort:19390,enabled:true}):null;
  let active=!!selected,stops=0,choices=0,changes=0;
  const trace=[];
  const agent={id:agentId,name:"gpu",status,installRoot:"/workspace",metadata:{...actual}};
  const reverseTunnel={keyId,validateSpec,entries:()=>({tunnels:selected?{[key]:selected}:{}}),
    status:()=>({active,phase:active?"running":"stopped",sshPid:active?123:0}),state:()=>({active}),
    writeEntry:(_r,s)=>{selected=s;return s;},spawnSupervisor:()=>{active=true;},stopTunnel:async()=>{active=false;stops++;}};
  const service={
    handle:async(action,payload)=>{
      trace.push([action,payload.serverUrl]);
      if(action==="list")return {profiles:[{key,autoRecover:allowAuto,host:"gpu.example",port:22}]};
      if(action==="inspect-network")return {...actual};
      if(action==="probe"){
        if(failAuth)throw Error("SSH transport failed: Permission denied");
        assert.notEqual(payload.serverUrl,"http://"+oldIp+":7677","never probe an obsolete controller IP");
        if(failPublic&&payload.connectionMode==="internet")throw Error("DEVSPACE_AGENT_WS_NOT_UPGRADED");
        if(failLan&&payload.connectionMode==="lan")throw Error("DEVSPACE_AGENT_WS_NOT_UPGRADED");
        if(payload.connectionMode==="lan")assert.ok(lanAgentEndpointEnabled(readJson(configPath,{}),payload.serverUrl));
        return {ok:true};
      }
      if(action==="recover"){
        assert.equal(payload.agentId,agentId);changes++;
        actual={connectionMode:payload.connectionMode,serverUrl:payload.serverUrl};agent.status="online";
        return {ok:true,agentId,agent};
      }
      throw Error("Unexpected "+action);
    },
    pickReversePort:()=>{choices++;return 19389;},
    verifyReverseLoopback:()=>true,probeReverseUrl:()=>{if(failReverse)throw Error("DEVSPACE_AGENT_WS_NOT_UPGRADED");return true;},
  };
  const context={fs,path,process,ROOT:root,RUN_DIR,CONFIG_DIR,CONFIG_FILE:path.join(CONFIG_DIR,"config.json"),
    readJson,writeJson,restrictAcl:()=>{},remoteSshAdminFactory:()=>service,
    runRemoteAgentAdmin:async()=>({agents:[agent]}),reverseTunnel,
    readAgentNetwork:()=>validateLanSettings(readJson(configPath,{})),agentNetworkPath:()=>configPath,
    validateAgentUrl,lanAgentEndpointEnabled,reconcileLanBindings,
    resolveRecoveryLanAddress:async()=>{if(!route)throw Error("no route");return route;},
    URL,os:{networkInterfaces:()=>interfaces},setTimeout:fn=>{queueMicrotask(fn);return 0;},require};
  vm.createContext(context);vm.runInContext(source,context);
  return {recover:()=>context.runRemoteSshAdmin("recover",{key,agentId}),
    auto:()=>context.runRemoteSshAdmin("auto-recover",{}),
    get actual(){return actual;},get changes(){return changes;},get stops(){return stops;},get choices(){return choices;},
    config:()=>readJson(configPath,{}),pref:()=>readJson(prefs,{})[agentId],trace};
}
let gateway,sock;
const previousConfig=process.env.DEVSPACE_CONFIG_DIR,previousPortable=process.env.DEVSPACE_PORTABLE_CONFIG_DIR;
delete process.env.DEVSPACE_CONFIG_DIR;delete process.env.DEVSPACE_PORTABLE_CONFIG_DIR;
try{
 const direct=fixture("dhcp");
 await direct.recover();
 assert.equal(direct.actual.serverUrl,"http://"+newIp+":7677");
 assert.deepEqual(direct.config().bindHosts,[otherIp,newIp]);
 assert.equal(direct.pref().preferredMode,"lan");
 assert.equal(direct.choices,0);
 const fallback=fixture("vpn-fallback",{failLan:true});
 await fallback.recover();
 assert.equal(fallback.actual.connectionMode,"ssh-reverse");
 assert.equal(fallback.pref().preferredMode,"lan");
 assert.deepEqual(fallback.config().bindHosts,[oldIp,otherIp]);
 const reverse=fixture("reverse-no-nic",{mode:"ssh-reverse",route:null});
 await reverse.recover();
 assert.equal(reverse.actual.serverUrl,"http://127.0.0.1:19390");
 assert.equal(reverse.choices,0);assert.equal(reverse.stops,0);
 const returnLan=fixture("preferred-lan",{mode:"ssh-reverse",pref:{connectionMode:"ssh-reverse",serverUrl:"http://127.0.0.1:19390",preferredMode:"lan"}});
 await returnLan.recover();assert.equal(returnLan.actual.connectionMode,"lan");
 const publicFallback=fixture("public-fallback",{enabled:false,publicUrl:"https://new.example"});
 await publicFallback.recover();
 assert.equal(publicFallback.actual.serverUrl,"https://new.example");
 assert.equal(publicFallback.pref().preferredMode,"lan");
 const preferPublic=fixture("preferred-internet",{mode:"ssh-reverse",publicUrl:"https://new.example",pref:{connectionMode:"ssh-reverse",serverUrl:"http://127.0.0.1:19390",preferredMode:"internet"}});
 await preferPublic.recover();assert.equal(preferPublic.actual.connectionMode,"internet");
 const disabled=fixture("disabled",{enabled:false});
 await assert.rejects(disabled.recover(),/No approved/);assert.equal(disabled.changes,0);
 const auth=fixture("bad-auth",{failAuth:true});
 await assert.rejects(auth.recover(),/Permission denied/);assert.equal(auth.choices,0);
 const auto=fixture("headless");
 assert.equal((await auto.auto()).attempted,1);assert.equal(auto.actual.serverUrl,"http://"+newIp+":7677");
 assert.equal((await auto.auto()).attempted,0);
 const manual=fixture("opt-out",{allowAuto:false});
 assert.equal((await manual.auto()).attempted,0);assert.equal(manual.changes,0);
 const healthy=fixture("healthy",{status:"online"});
 assert.equal((await healthy.auto()).attempted,0);assert.equal(healthy.changes,0);
 // Real Windows sockets: hot bind from absent address to actual NIC without
 // stopping a loopback TCP connection or restarting the gateway.
 const configDir=path.join(temp,"live","data","config"),stateDir=path.join(temp,"live","data","state");
 fs.mkdirSync(configDir,{recursive:true});
 const file=path.join(configDir,"agent-network.json");
 const portProbe=createServer();
 await new Promise(resolve=>portProbe.listen(0,"127.0.0.1",resolve));
 const port=portProbe.address().port;await new Promise(resolve=>portProbe.close(resolve));
 const nics=Object.values(networkInterfaces()).flat().filter(i=>i?.family==="IPv4"&&!i.internal&&/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(i.address));
 assert.ok(nics.length,"real NIC required for hot rebind test");
 const activeIp=nics[0].address;
 const missing=Array.from({length:254},(_,i)=>"192.168.254."+(i+1)).find(ip=>!nics.some(i=>i.address===ip));
 const save=(v)=>writeJson(file,v);
 save({enabled:false,port,bindHosts:[missing]});
 gateway=await startAgentLanGateway({stateDir,port:port+1},{attachHttpServer(){}},{retryMs:100000});
 assert.deepEqual(gateway.status().active,[]);
 save({enabled:true,port,bindHosts:[missing]});await gateway.reconcile();
 assert.deepEqual(gateway.status().active,["127.0.0.1"]);
 sock=connect(port,"127.0.0.1");await new Promise((resolve,reject)=>{sock.once("connect",resolve);sock.once("error",reject);});
 save({enabled:true,port,bindHosts:[activeIp]});await gateway.reconcile();
 assert.ok(gateway.status().active.includes(activeIp));
 assert.ok(gateway.status().active.includes("127.0.0.1"));
 assert.equal(sock.destroyed,false);
 assert.equal((await fetch("http://"+activeIp+":"+port+"/agent/v1/install.sh")).status,200);
 assert.equal((await fetch("http://"+activeIp+":"+port+"/mcp")).status,404);
 save({enabled:true,port,bindHosts:[missing]});await gateway.reconcile();
 assert.ok(!gateway.status().active.includes(activeIp));assert.equal(sock.destroyed,false);
 sock.destroy();sock=null;
 save({enabled:false,port,bindHosts:[missing]});await gateway.reconcile();assert.deepEqual(gateway.status().active,[]);
 // Verify the headless scheduler really launches an independent manager
 // child, not only the mocked manager action. Never contact the live service.
 const headlessRoot=path.join(temp,"headless-process");
 fs.mkdirSync(path.join(headlessRoot,"setup"),{recursive:true});
 fs.mkdirSync(path.join(headlessRoot,"data"),{recursive:true});
 fs.writeFileSync(path.join(headlessRoot,"data","remote-agent-ssh-profiles.json"),"{}");
 fs.writeFileSync(path.join(headlessRoot,"setup","portable-manager.cjs"),
   'require("fs").appendFileSync(require("path").join(__dirname,"calls.txt"),process.argv[2]+"\\n")');
 const isolated=await startAgentLanGateway({stateDir:path.join(headlessRoot,"data","state")},{attachHttpServer(){}},{retryMs:100000});
 try{
   const marker=path.join(headlessRoot,"setup","calls.txt");
   const deadline=Date.now()+5000;
   while(!fs.existsSync(marker)&&Date.now()<deadline)await new Promise(r=>setTimeout(r,50));
   assert.equal(fs.readFileSync(marker,"utf8").trim(),"remote-ssh-auto-recover");
   await isolated.reconcile();await isolated.reconcile();
   assert.equal(fs.readFileSync(marker,"utf8").trim().split("\n").length,1);
 }finally{await new Promise(resolve=>isolated.close(resolve));}
 console.log(JSON.stringify({dhcpMigration:true,strictPrivateRoute:true,lanToReverseFallback:true,reverseIndependentOfNic:true,
   returnPreferredLanOnRecovery:true,verifiedPublicFallback:true,returnPreferredInternet:true,disabledGatewayPreserved:true,authFailureNotBypassed:true,headlessRecovery:true,
   autoRecoverOptOut:true,healthyAgentUntouched:true,realHotBind:true,loopbackPreserved:true,mainMcpNotExposed:true,hotDisable:true,realHeadlessManagerSpawn:true}));
}finally{
 if(sock)sock.destroy();
 if(gateway)await new Promise(resolve=>gateway.close(resolve));
 if(previousConfig===undefined)delete process.env.DEVSPACE_CONFIG_DIR;else process.env.DEVSPACE_CONFIG_DIR=previousConfig;
 if(previousPortable===undefined)delete process.env.DEVSPACE_PORTABLE_CONFIG_DIR;else process.env.DEVSPACE_PORTABLE_CONFIG_DIR=previousPortable;
 fs.rmSync(temp,{recursive:true,force:true});
}
