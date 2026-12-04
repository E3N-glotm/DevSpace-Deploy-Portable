"use strict";
const net=require("node:net"),os=require("node:os");
function adapters(interfaces=os.networkInterfaces()){
  return Object.entries(interfaces).flatMap(([name,items])=>{
    const addresses=[...new Set((items||[]).filter(x=>x?.family==="IPv4"&&!x.internal&&net.isIPv4(x.address)&&!x.address.startsWith("169.254.")&&x.address!=="0.0.0.0").map(x=>x.address))];
    return addresses.length?[{id:name,name,addresses}]:[];
  });
}
function normalizePreference(value){
  const s=String(value??"").trim();
  if(s.length>256||/[\x00-\x1f]/.test(s))throw Error("Invalid local network adapter selection.");
  return s;
}
// No credentials, no route changes, no retries of authenticated operations.
// TCP reachability is merely route evidence; SSH still verifies host keys.
function probeSsh(host,port,address,timeoutMs=2200){
  return new Promise(resolve=>{
    let socket,done=false;
    const finish=result=>{if(done)return;done=true;clearTimeout(timer);socket?.destroy();resolve(result);};
    const timer=setTimeout(()=>finish(null),timeoutMs);
    try{
      socket=net.createConnection({host:String(host).replace(/^\[|\]$/g,""),port,
        ...(address?{localAddress:address,family:4}:{}),autoSelectFamily:false});
      socket.once("error",()=>finish(null));
      socket.once("connect",()=>finish({address:socket.localAddress||address||"",family:socket.localFamily}));
    }catch{finish(null);}
  });
}
async function selectSshRoute(profile,{interfaces=os.networkInterfaces(),probe=probeSsh,timeoutMs=2200}={}){
  const selected=normalizePreference(profile.networkInterface);
  const list=adapters(interfaces);
  const host=profile.host,port=Number(profile.port||22);
  if(selected&&!list.some(x=>x.id===selected))throw Error("SSH_NETWORK_INTERFACE_UNAVAILABLE: Selected Windows adapter is not currently available: "+selected);
  const candidates=selected?list.filter(x=>x.id===selected):list;
  // Automatic mode first honors the OS. If that route times out, use
  // bounded parallel source-bound TCP probes. No blind auth fallbacks.
  if(!selected){
    const direct=await probe(host,port,"",timeoutMs);
    if(direct)return {address:direct.address,interfaceId:list.find(x=>x.addresses.includes(direct.address))?.id||"",mode:"auto",bindAddress:net.isIPv4(direct.address)?direct.address:""};
  }
  const addresses=candidates.flatMap(n=>n.addresses.map(address=>({address,interfaceId:n.id})));
  // Cap per wave, not total adapters. Deterministic address order among
  // successful probes; avoid opening arbitrarily many sockets at once.
  for(let start=0;start<addresses.length;start+=8){
    const wave=addresses.slice(start,start+8);
    const results=await Promise.all(wave.map(async x=>({x,result:await probe(host,port,x.address,timeoutMs)})));
    const winner=results.find(x=>x.result);
    if(winner)return {...winner.x,mode:selected?"manual":"auto-fallback",bindAddress:winner.x.address};
  }
  throw Error("SSH_NETWORK_ROUTE_UNREACHABLE: No reachable SSH route on "+(selected?"selected adapter "+selected:"automatic or available IPv4 adapters")+".");
}
module.exports={adapters,normalizePreference,probeSsh,selectSshRoute};
