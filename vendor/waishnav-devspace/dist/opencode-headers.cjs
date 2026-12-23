'use strict';

const {createHash,randomUUID}=require('node:crypto');

// A session identifies an inference conversation, not a model or an API key.
// Never add a provider-specific header to arbitrary user-supplied hosts.
function isOpenCodeInference(baseUrl){
  try{
    const url=new URL(baseUrl);
    return url.protocol==='https:' && url.hostname==='opencode.ai' &&
      !url.username && !url.password && !url.search && !url.hash &&
      /^\/inference\/(?:go\/)?openai\/v1\/?$/.test(url.pathname);
  }catch{return false;}
}

function newSession(){return 'ses_'+randomUUID().replace(/-/g,'');}

function sessionForTask(taskId){
  if(typeof taskId!=='string' || !taskId || taskId.length>256)return newSession();
  return 'ses_'+createHash('sha256').update('devspace-agent-task:'+taskId).digest('hex').slice(0,32);
}

function openCodeHeaders(baseUrl,sessionId){
  if(!isOpenCodeInference(baseUrl))return {};
  if(typeof sessionId!=='string'|| !/^ses_[A-Za-z0-9_-]{8,128}$/.test(sessionId))
    throw Error('OPENCODE_SESSION_ID_REQUIRED');
  return {'x-opencode-session':sessionId,'User-Agent':'DevSpacePortable/1.2.4'};
}

module.exports={isOpenCodeInference,newSession,sessionForTask,openCodeHeaders};
