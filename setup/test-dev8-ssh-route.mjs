import assert from "node:assert/strict";
import {createRequire} from "node:module";
import net from "node:net";
const require=createRequire(import.meta.url);
const {adapters,selectSshRoute,probeSsh}=require("./ssh-network-route.cjs");
const interfaces={"Ethernet":[{family:"IPv4",address:"192.168.219.14",internal:false}],"WLAN 2":[{family:"IPv4",address:"192.168.221.238",internal:false}],"Loopback":[{family:"IPv4",address:"127.0.0.1",internal:true}]};
const calls=[];
const probe=async(host,port,ip)=>{calls.push(ip);return ip==="192.168.221.238"?{address:ip}:null;};
const base={host:"100.200.199.25",port:32891};
const auto=await selectSshRoute(base,{interfaces,probe});
assert.equal(auto.mode,"auto-fallback");assert.equal(auto.interfaceId,"WLAN 2");assert.equal(auto.bindAddress,"192.168.221.238");assert.equal(calls[0],"");
calls.length=0;
const fixed=await selectSshRoute({...base,networkInterface:"WLAN 2"},{interfaces,probe});
assert.equal(fixed.mode,"manual");assert.deepEqual(calls,["192.168.221.238"]);
await assert.rejects(selectSshRoute({...base,networkInterface:"Ethernet"},{interfaces,probe}),/SSH_NETWORK_ROUTE_UNREACHABLE/);
await assert.rejects(selectSshRoute({...base,networkInterface:"absent"},{interfaces,probe}),/SSH_NETWORK_INTERFACE_UNAVAILABLE/);
const changed={...interfaces,"WLAN 2":[{family:"IPv4",address:"192.168.221.99",internal:false}]};
const dhcp=await selectSshRoute({...base,networkInterface:"WLAN 2"},{interfaces:changed,probe:async(h,p,ip)=>({address:ip})});assert.equal(dhcp.bindAddress,"192.168.221.99");
const osDefault=await selectSshRoute(base,{interfaces,probe:async()=>({address:"192.168.219.14"})});
assert.equal(osDefault.mode,"auto");assert.equal(osDefault.bindAddress,"192.168.219.14");
assert.equal(adapters(interfaces).length,2);
// Actual source-bound TCP socket, independent of production credentials.
const listener=net.createServer(socket=>{socket.on("error",()=>{});socket.end("SSH-test");});
await new Promise((r,e)=>{listener.once("error",e);listener.listen(0,"127.0.0.1",r);});
try{
 const result=await probeSsh("127.0.0.1",listener.address().port,"127.0.0.1");
 assert.equal(result.address,"127.0.0.1");
}finally{await new Promise(r=>listener.close(r));}
console.log(JSON.stringify({autoFallback:true,explicitAdapter:true,noSilentFallback:true,missingAdapter:true,dhcpRebind:true,defaultRoutePinned:true,realSourceBoundTcp:true}));
