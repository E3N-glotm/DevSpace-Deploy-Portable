import { createServer } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { isIP } from "node:net";
import { networkInterfaces } from "node:os";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";

// Not a second public MCP listener. Expose Agent WebSocket and static
// installer assets only, on an explicitly enabled LAN interface.
export function readLanGatewayConfig(config) {
  const state=resolve(config.stateDir);
  const base=process.env.DEVSPACE_CONFIG_DIR ||
    process.env.DEVSPACE_PORTABLE_CONFIG_DIR || join(state,"..","config");
  let input;
  try {input=JSON.parse(readFileSync(join(base,"agent-network.json"),"utf8"));}
  catch(error){if(error.code==="ENOENT")return {enabled:false};throw error;}
  if(input.enabled!==true)return {enabled:false};
  const port=Number(input.port);
  const rawHosts=input.bindHosts===undefined
    ?[input.bindHost||"0.0.0.0"]:input.bindHosts;
  if(!Array.isArray(rawHosts)||rawHosts.length<1||rawHosts.length>8)
    throw new Error("Invalid Agent LAN gateway binding list.");
  const hosts=rawHosts.map(value=>typeof value==="string"?value.trim():"");
  const privateIpv4=host=>{
    if(isIP(host)!==4)return false;
    const [a,b]=host.split(".").map(Number);
    return a===10||(a===172&&b>=16&&b<=31)||(a===192&&b===168);
  };
  if(!Number.isInteger(port)||port<1024||port>65535
    ||hosts.some(host=>host!=="0.0.0.0"&&!privateIpv4(host))
    ||new Set(hosts).size!==hosts.length
    ||(hosts.length>1&&hosts.includes("0.0.0.0")))
    throw new Error("Invalid Agent LAN gateway configuration.");
  return {enabled:true,port,host:hosts[0],hosts};
}
export async function startAgentLanGateway(config,remoteAgents,{retryMs=5000}={}) {
  let lan={enabled:false};
  try{lan=readLanGatewayConfig(config);}catch(error){console.warn("Agent LAN configuration unavailable:",error.code||"invalid configuration");}
  // SSH reverse forwarding is local to this machine. An Agent-only
  // loopback listener lets existing configured tunnels survive NIC changes
  // without binding any newly discovered external address.

  const dir=fileURLToPath(new URL("./linux-agent/",import.meta.url));
  const handleRequest=(req,res)=>{
    const paths=new Map([
      ["/agent/v1/devspace-agent.py",["devspace-agent.py","text/x-python; charset=utf-8"]],
      ["/agent/v1/install.sh",["install.sh","text/x-shellscript; charset=utf-8"]],
    ]);
    const match=paths.get(req.url);
    if(req.method!=="GET"||!match){res.writeHead(404,{"Cache-Control":"no-store"});res.end();return;}
    const data=readFileSync(join(dir,match[0]));
    res.writeHead(200,{"Content-Type":match[1],"Content-Length":data.length,
      "Cache-Control":"no-store","X-Content-SHA256":createHash("sha256").update(data).digest("hex")});
    res.end(data);
  };
  const servers=new Map(), reported=new Map();
  let closed=false, inFlight=null, recoveryChild=null, lastRecovery=0;
  const closeServer=server=>new Promise((resolve,reject)=>{
    if(!server.listening){resolve();return;}
    server.close(error=>error?reject(error):resolve());
  });
  // Retire only the obsolete listener and its own sockets. The main MCP
  // listener and all other Agent connections remain untouched.
  const retire=(host,entry)=>{
    servers.delete(host);
    if(remoteAgents.httpServers?.has(entry.server)){
      entry.server.off("upgrade",remoteAgents.httpServers.get(entry.server));
      remoteAgents.httpServers.delete(entry.server);
    }
    for(const socket of entry.sockets)socket.destroy();
    return closeServer(entry.server).catch(()=>{});
  };
  const portableRoot=resolve(config.stateDir,"..","..");
  const manager=join(portableRoot,"setup","portable-manager.cjs");
  const recover=()=>{
    if(closed||process.platform!=="win32"||recoveryChild||
      !existsSync(manager)||!existsSync(join(portableRoot,"data","remote-agent-ssh-profiles.json"))||
      Date.now()-lastRecovery<30000)return;
    lastRecovery=Date.now();
    // Runs in a separate process so SSH timeouts never block MCP requests.
    const child=spawn(process.execPath,[manager,"remote-ssh-auto-recover"],{
      cwd:portableRoot,windowsHide:true,stdio:["ignore","ignore","ignore"],env:process.env
    });
    recoveryChild=child;
    child.once("error",()=>{if(recoveryChild===child)recoveryChild=null;});
    child.once("exit",()=>{if(recoveryChild===child)recoveryChild=null;});
  };
  const reconcile=()=>{
    if(closed)return Promise.resolve();
    if(inFlight)return inFlight;
    inFlight=(async()=>{
      // The atomic settings file is the desired state, not a startup-only
      // snapshot. On malformed/transient reads keep the last known-good state.
      try{
        const next=readLanGatewayConfig(config);
        if(next.enabled&&Number(config.port)===next.port)throw new Error("Agent gateway port conflicts with MCP");
        lan=next;
      }catch(error){
        console.warn("Agent LAN config reload failed:",error.code||"invalid configuration");return;
      }
      const bindHosts=!lan.enabled?[]:lan.hosts.includes("0.0.0.0")?lan.hosts:[...lan.hosts,"127.0.0.1"];
      const localIps=new Set(Object.values(networkInterfaces()).flat().filter(i=>i?.family==="IPv4").map(i=>i.address));
      const available=host=>host==="0.0.0.0"||host==="127.0.0.1"||localIps.has(host);
      for(const [host,entry] of servers){
        if(!bindHosts.includes(host)||entry.port!==lan.port||!available(host))await retire(host,entry);
      }
      for(const host of reported.keys())if(!bindHosts.includes(host))reported.delete(host);
      for(const host of bindHosts){
        if(closed||servers.has(host))continue;
        if(!available(host)){
          if(reported.get(host)!=="EADDRNOTAVAIL")
            console.warn("Agent LAN interface unavailable (retrying): "+host+":"+lan.port+" (EADDRNOTAVAIL)");
          reported.set(host,"EADDRNOTAVAIL");
          continue;
        }
        const server=createServer(handleRequest),sockets=new Set();
        server.on("connection",socket=>{sockets.add(socket);socket.once("close",()=>sockets.delete(socket));});
        try{
          await new Promise((resolve,reject)=>{
            server.once("error",reject);
            server.listen(lan.port,host,()=>{server.off("error",reject);resolve();});
          });
          remoteAgents.attachHttpServer(server,{lan:true});
          server.on("error",error=>console.warn("Agent LAN listener error:",host,error.code||"error"));
          servers.set(host,{server,sockets,port:lan.port});
          reported.delete(host);
          console.log("Agent-only LAN gateway listening on "+host+":"+lan.port);
        }catch(error){
          await closeServer(server).catch(()=>{});
          const reason=error?.code||"error";
          if(reported.get(host)!==reason){
            console.warn("Agent LAN interface unavailable (retrying): "+host+":"+lan.port+" ("+reason+")");
            reported.set(host,reason);
          }
        }
      }
      try{recover();}catch(error){console.warn("Agent recovery launch failed:",error.code||"error");}
    })().finally(()=>{inFlight=null;});
    return inFlight;
  };
  await reconcile();
  const timer=setInterval(()=>void reconcile().catch(error=>console.warn("Agent LAN reconciliation failed:",error.code||"error")),retryMs);
  timer.unref?.();
  return {
    status:()=>({configured:lan.hosts||[],active:[...servers.keys()],unavailable:[...reported.keys()]}),
    reconcile,
    close(callback){
      closed=true;clearInterval(timer);
      void Promise.resolve(inFlight).then(()=>Promise.all([...servers.values()].map(entry=>closeServer(entry.server))))
        .then(()=>callback?.(),error=>callback?.(error));
    }
  };
}
