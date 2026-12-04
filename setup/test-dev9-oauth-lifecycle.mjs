import assert from "node:assert/strict";
import {mkdirSync,mkdtempSync,writeFileSync,rmSync} from "node:fs";
import {join,resolve} from "node:path";
import {createServer} from "../app/node_modules/@waishnav/devspace/dist/server.js";
import {loadConfig} from "../app/node_modules/@waishnav/devspace/dist/config.js";
import {SingleUserOAuthProvider} from "../app/node_modules/@waishnav/devspace/dist/oauth-provider.js";
import {SqliteOAuthStore} from "../app/node_modules/@waishnav/devspace/dist/oauth-store.js";
import {createHash} from "node:crypto";
const ROOT=resolve(""),cache=join(ROOT,".test-cache");
mkdirSync(cache,{recursive:true});const temp=mkdtempSync(join(cache,"dev9-oauth-"));
let service,http,provider,store;
const savedEnv={...process.env};
const hash=t=>createHash("sha256").update(t).digest("base64url");
try{
  const configDir=join(temp,"config"),stateDir=join(temp,"state"),runDir=join(temp,"run"),workspace=join(temp,"workspace");
  for(const dir of [configDir,stateDir,runDir,workspace,join(temp,"data","config")])mkdirSync(dir,{recursive:true});
  Object.assign(process.env,{DEVSPACE_PORTABLE_ROOT:temp,DEVSPACE_PORTABLE_RUN_DIR:runDir,DEVSPACE_PLUGIN_ROOT:join(temp,"plugins")});
  writeFileSync(join(temp,"data","config","model-workflow.json"),JSON.stringify({formatVersion:1,enabled:false,updatedAt:"test"}));
  writeFileSync(join(configDir,"config.json"),JSON.stringify({host:"127.0.0.1",port:17676,publicBaseUrl:"http://127.0.0.1:17676",allowedRoots:[workspace],stateDir,subagents:false,features:{continuationGuard:false}}));
  writeFileSync(join(configDir,"auth.json"),JSON.stringify({ownerToken:"isolated-dev9-test-owner-token"}));
  const config=loadConfig({...process.env,DEVSPACE_CONFIG_DIR:configDir,DEVSPACE_STATE_DIR:stateDir,DEVSPACE_TOOL_MODE:"codex",DEVSPACE_WIDGETS:"off",
      DEVSPACE_SUBAGENTS:"0",DEVSPACE_LOG_REQUESTS:"0",DEVSPACE_LOG_TOOL_CALLS:"0",DEVSPACE_CONTINUATION_GUARD:"0"});
  const resource=new URL("/mcp",config.publicBaseUrl);
  provider=new SingleUserOAuthProvider(config.oauth,resource,stateDir);
  store=provider.oauthStore;
  const now=Math.floor(Date.now()/1000),ttl=30*86400,issued=now-ttl-120;
  const makeLegacy=(label,{callback="http://127.0.0.1:3000/oauth/clients/mcp:devspace/callback",active=true,custom=false}={})=>{
    let c=store.registerClient({client_name:"Open WebUI",redirect_uris:[callback],client_secret:"test-secret-"+label,token_endpoint_auth_method:"client_secret_post",grant_types:["authorization_code","refresh_token"]},[]);
    c={...c,client_id_issued_at:issued,client_secret_expires_at:issued+(custom?ttl-60:ttl)};
    store.database.sqlite.prepare("update oauth_clients set client_json=?,issued_at=? where client_id=?").run(JSON.stringify(c),issued,c.client_id);
    const tokens=provider.issueTokens(c.client_id,config.oauth.scopes,resource);
    if(!active)store.deleteRefreshToken(hash(tokens.refresh_token));
    return {c,tokens};
  };
  const valid=makeLegacy("valid"),revoked=makeLegacy("revoked",{active:false}),
        custom=makeLegacy("custom",{custom:true}),external=makeLegacy("external",{callback:"https://other.example/oauth/callback"});
  // A genuinely expired grant must not qualify, even if the old row remains.
  const expired=makeLegacy("expired");
  store.database.sqlite.prepare("update oauth_refresh_tokens set expires_at=? where client_id=?").run(now-1,expired.c.client_id);
  provider.close();provider=null;store=null;
  service=createServer(config);http=service.app.listen(0,"127.0.0.1");
  await new Promise((r,e)=>{http.once("listening",r);http.once("error",e);});
  const base="http://127.0.0.1:"+http.address().port;
  store=new SqliteOAuthStore(stateDir);
  assert.equal(store.getClient(valid.c.client_id).client_secret_expires_at,0);
  assert.equal(store.getClient(valid.c.client_id).client_secret,valid.c.client_secret);
  for(const [label,x] of Object.entries({revoked,custom,external,expired})){const actual=store.getClient(x.c.client_id).client_secret_expires_at;console.log("migration",label,actual,x.c.client_secret_expires_at);assert.equal(actual,x.c.client_secret_expires_at,label);}
  assert.equal(store.migrateLegacyLocalClients(),0,"migration is idempotent");
  const reg=await fetch(base+"/register",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({
    client_name:"New confidential integration",redirect_uris:["https://example.test/callback"],token_endpoint_auth_method:"client_secret_post",
    grant_types:["authorization_code","refresh_token"],response_types:["code"]})});
  assert.equal(reg.status,201,await (reg.status===201?Promise.resolve(""):reg.text()));
  const registered=await reg.json();assert.equal(registered.client_secret_expires_at,0);
  assert.ok(registered.client_secret);
  async function refresh(c,token,secret=c.client_secret,scope){
    const body=new URLSearchParams({grant_type:"refresh_token",client_id:c.client_id,client_secret:secret,refresh_token:token,resource:resource.href});
    if(scope)body.set("scope",scope);
    const r=await fetch(base+"/token",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body});
    return {status:r.status,data:await r.json()};
  }
  const wrong=await refresh(valid.c,valid.tokens.refresh_token,"wrong");
  assert.equal(wrong.status,400);assert.equal(wrong.data.error,"invalid_client");
  const badScope=await refresh(valid.c,valid.tokens.refresh_token,valid.c.client_secret,"unauthorized_scope");
  assert.equal(badScope.status,400);
  const success=await refresh(valid.c,valid.tokens.refresh_token);
  assert.equal(success.status,200,JSON.stringify({status:success.status,error:success.data.error}));
  assert.ok(success.data.access_token);assert.notEqual(success.data.refresh_token,valid.tokens.refresh_token);
  const replay=await refresh(valid.c,valid.tokens.refresh_token);assert.equal(replay.status,400);assert.equal(replay.data.error,"invalid_grant");
  for(const x of [custom,external,expired,revoked]){
    const bad=await refresh(x.c,x.tokens.refresh_token);
    assert.equal(bad.status,400);
  }
  const noGrant=await refresh(registered,"fake-grant");
  assert.equal(noGrant.status,400);assert.equal(noGrant.data.error,"invalid_grant");
  // The server still enforces refresh rotation during simultaneous requests.
  const concurrent=await Promise.all([refresh(valid.c,success.data.refresh_token),refresh(valid.c,success.data.refresh_token)]);
  assert.deepEqual(concurrent.map(x=>x.status).sort(),[200,400]);
  console.log(JSON.stringify({legacyLocalMigrated:true,secretUnchanged:true,revokedNotMigrated:true,expiredGrantNotMigrated:true,
    customExpiryPreserved:true,externalNotMigrated:true,idempotent:true,realRegistrationNoScheduledExpiry:true,
    wrongSecretRejected:true,scopeEscalationRejected:true,realRefreshSucceeded:true,refreshReplayRejected:true,
    registrationDoesNotGrantAccess:true,concurrentRotationSingleWinner:true}));
}finally{
  if(provider)provider.close();
  else if(store)store.close();
  if(service)await service.close().catch(()=>{});
  if(http)await new Promise(r=>http.close(r));
  for(const k of Object.keys(process.env))if(!(k in savedEnv))delete process.env[k];
  Object.assign(process.env,savedEnv);
  rmSync(temp,{recursive:true,force:true});
}
