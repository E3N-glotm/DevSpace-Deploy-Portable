import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Checkbox, Field, Input, Switch, Textarea } from '@fluentui/react-components';

type Item = Record<string,any>;
type ApiAction = (action:string,payload?:Record<string,unknown>,confirm?:boolean)=>Promise<any>;
const asItems = (data:any, ...keys:string[]):Item[] => {
  for (const key of keys) if(Array.isArray(data?.[key])) return data[key];
  if(Array.isArray(data)) return data;
  return [];
};
const value = (item:Item|null,key:string) => String(item?.[key] ?? '');
const explain = (error:unknown) => error instanceof Error ? error.message : String(error);
const simple = (data:any) => <pre className="operation-output">{JSON.stringify(data,null,2)}</pre>;
const titleFor = (item:Item, ...keys:string[]) => keys.map(k=>String(item?.[k]??'')).find(Boolean)||'未命名';

function useBackend(listAction:string,payload:Record<string,unknown>={}) {
  const [data,setData]=useState<any>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [result,setResult]=useState<any>(null);
  const inFlight=useRef(false);
  const fetchData=useCallback(async(silent=false)=>{
    if(inFlight.current)return;
    inFlight.current=true;
    if(!silent){setBusy(true);setError('');}
    try{setData(await window.devspace.admin(listAction,payload));setError('');}
    catch(e){if(!silent)setError(explain(e));}
    finally{if(!silent)setBusy(false);inFlight.current=false;}
  },[listAction,JSON.stringify(payload)]);
  const load=useCallback(()=>fetchData(false),[fetchData]);
  const refresh=useCallback(()=>fetchData(true),[fetchData]);
  useEffect(()=>{void load();},[load]);
  const call:ApiAction=useCallback(async(action,p={},confirm=false)=>{
    setError('');setNotice('');
    if(confirm&&!window.confirm('请确认执行此操作。此操作可能修改现有数据、撤销凭据或终止正在运行的任务。'))return null;
    setBusy(true);
    try{
      const data=await window.devspace.admin(action,p,confirm);
      setResult(data);
      setNotice('操作已完成。');
      if(action!==listAction)await load();
      return data;
    }catch(e){setError(explain(e));return null;}
    finally{setBusy(false);}
  },[listAction,load]);
  return {data,busy,error,notice,result,load,refresh,call};
}
function Message({error,notice}:{error:string;notice:string}) {
  return <>{error&&<div role="alert" className="op-message op-error">{error}</div>}
    {notice&&<div role="status" className="op-message op-success">{notice}</div>}</>;
}
function Panel({title,caption,children}:{title:string;caption?:string;children:React.ReactNode}) {
  return <section className="panel operations-panel"><div className="section-heading"><div><h2>{title}</h2>{caption&&<p>{caption}</p>}</div></div>{children}</section>;
}
function Selection({items,selected,onSelect,getId,describe}:{
  items:Item[];selected:string;onSelect:(id:string)=>void;getId:(i:Item)=>string;describe:(i:Item)=>React.ReactNode;
}) {
  return <div className="op-list" role="listbox" aria-label="选择记录">
    {items.length===0&&<div className="op-empty">暂无记录</div>}
    {items.map((item,index)=>{
      const id=getId(item)||String(index);
      return <button type="button" role="option" aria-selected={selected===id}
        key={id} className={'op-item '+(selected===id?'selected':'')}
        onClick={()=>onSelect(id)}>{describe(item)}</button>;
    })}
  </div>;
}
function TextControl({label,value,onChange,placeholder,required=false}:{
  label:string;value:string;onChange:(v:string)=>void;placeholder?:string;required?:boolean;
}) {
  return <Field label={label} required={required}><Input value={value} placeholder={placeholder}
    onChange={(_e,d)=>onChange(d.value)} /></Field>;
}
function ActionRow({children}:{children:React.ReactNode}) {
  return <div className="op-actions">{children}</div>;
}

function parseLinuxRoots(text:string):string[] {
  return [...new Set(text.split(/[\r\n]+/).map(s=>s.trim()).filter(Boolean))];
}
function validLinuxRoots(roots:string[]):boolean {
  return roots.length>0 && roots.length<=32 && roots.every(root=>
    root.startsWith('/') && root.length<=1024 && !/[\x00-\x1f]/.test(root) &&
    !root.split('/').some(part=>part==='.'||part==='..'));
}

export function AgentsPage() {
  const b=useBackend('remote-agent-list');
  const ssh=useBackend('remote-ssh-list');
  const net=useBackend('agent-network-get');
  const agents=asItems(b.data,'agents');
  const profiles=asItems(ssh.data,'profiles');
  useEffect(()=>{
    const refresh=()=>{if(document.visibilityState==='visible')void b.refresh();};
    const timer=window.setInterval(refresh,5_000);
    document.addEventListener('visibilitychange',refresh);
    return ()=>{window.clearInterval(timer);document.removeEventListener('visibilitychange',refresh);};
  },[b.refresh]);
  const [selected,setSelected]=useState('');
  const agent=agents.find(x=>String(x.id)===selected)||null;
  const [name,setName]=useState('');
  const [installRoot,setInstallRoot]=useState('');
  const [full,setFull]=useState(false);
  const [connectionMode,setConnectionMode]=useState<'internet'|'lan'|'ssh-reverse'>('internet');
  const [networkInterface,setNetworkInterface]=useState('');
  const [reverseState,setReverseState]=useState('');
  const [connectionDiagnosis,setConnectionDiagnosis]=useState('');
  const [sshHost,setSshHost]=useState('');
  const [sshPort,setSshPort]=useState('22');
  const [sshUser,setSshUser]=useState('ubuntu');
  const [credential,setCredential]=useState('');
  const [originalRoots,setOriginalRoots]=useState<string[]>([]);
  const [rootText,setRootText]=useState('');
  const [formBusy,setFormBusy]=useState(false);
  const [formError,setFormError]=useState('');
  const [formNotice,setFormNotice]=useState('');
  const [hostKeyReview,setHostKeyReview]=useState<any>(null);
  const [command,setCommand]=useState('');
  const findProfile=(id:string,item:Item|null)=>profiles.find(p=>String(p.key||'').toLowerCase()===id.toLowerCase())||
    profiles.find(p=>String(p.key||'').toLowerCase()===('name:'+value(item,'name')).toLowerCase())||null;
  const activeProfile=findProfile(selected,agent);
  const key=String(activeProfile?.key || (selected || 'name:'+name.trim()));
  const existingMode=net.data?.connections?.[selected]?.connectionMode||agent?.metadata?.connectionMode||'internet';
  const existingUrl=String(net.data?.connections?.[selected]?.serverUrl||agent?.metadata?.serverUrl||'');
  const validPort=Number.isInteger(Number(sshPort))&&Number(sshPort)>=1&&Number(sshPort)<=65535;
  const scopedRoots=parseLinuxRoots(rootText);
  const rootsValid=full||validLinuxRoots(scopedRoots);
  const ready=Boolean(name.trim()&&installRoot.trim()&&sshHost.trim()&&sshUser.trim()&&validPort&&rootsValid);
  const updateInstallRoot=(next:string)=>{
    if(!full&&(!rootText.trim()||rootText.trim()===installRoot.trim()))setRootText(next);
    setInstallRoot(next);
  };
  const prepare=(id:string)=>{
    const item=agents.find(x=>String(x.id)===id);
    const saved=findProfile(id,item||null);
    setSelected(id);setName(value(item||null,'name'));setInstallRoot(value(item||null,'installRoot'));
    setOriginalRoots(Array.isArray(item?.writableRoots)?item.writableRoots.map(String):[]);
    setRootText(Array.isArray(item?.writableRoots)&&item.writableRoots.length
      ?item.writableRoots.map(String).join('\n'):value(item||null,'installRoot'));
    setFull(item?.accessMode==='full-access');setCommand('');setFormError('');setFormNotice('');setHostKeyReview(null);
    const pref=net.data?.connections?.[id] || item?.metadata || {};
    setConnectionMode(pref.connectionMode==='lan'||pref.connectionMode==='ssh-reverse'
      ?pref.connectionMode:'internet');
    setReverseState('');setConnectionDiagnosis('');
    setNetworkInterface(String(saved?.networkInterface||''));
    setSshHost(String(saved?.host||''));setSshPort(String(saved?.port||22));
    setSshUser(String(saved?.userName||'ubuntu'));
    setCredential(String(saved?.privateKeyPath||''));
  };
  async function saveSsh(){
    const secret=credential.trim();
    if(secret.startsWith('-----BEGIN '))throw new Error('请填写 SSH 私钥文件路径，不要直接粘贴私钥内容。');
    const isKeyPath=/^[a-z]:[\\/]/i.test(secret)||secret.startsWith('\\\\');
    const password=secret&&!isKeyPath?secret:undefined;
    await window.devspace.admin('remote-ssh-save',{
      key,host:sshHost.trim(),port:Number(sshPort),userName:sshUser.trim(),
      autoRecover:activeProfile?.autoRecover!==false,
      networkInterface,
      ...(isKeyPath?{privateKeyPath:secret}:password?{password,privateKeyPath:''}
        :activeProfile?.privateKeyPath?{privateKeyPath:''}:{}),
    });
    // Never keep a submitted password in the renderer's state.
    if(password)setCredential('');
    return Boolean(secret);
  }
  async function handleSshFailure(error:unknown,retry:'save'|'recover'|'reenroll'){
    const message=explain(error);
    setFormError(message);
    setHostKeyReview(null);
    if(message.includes('SSH_HOST_KEY_CHANGED')){
      try {
        const review=await window.devspace.admin('remote-ssh-hostkey-inspect',{key});
        setHostKeyReview({...review,retry});
      } catch (inspectionError) {
        setFormError(message+' 主机指纹读取失败：'+explain(inspectionError));
      }
    }
  }
  async function prepareConnectionEndpoint(mode:'internet'|'lan'|'ssh-reverse'){
    if(mode==='internet')return String(net.data?.internetDefaultUrl||'');
    const network=mode==='ssh-reverse'&&net.data?.settings?.enabled===true
      ?{serverUrl:'http://127.0.0.1:'+String(net.data.settings.port||7677),restartRequired:false}
      :await window.devspace.admin('agent-network-prepare',{
        host:sshHost.trim(),port:Number(sshPort),networkInterface,
      },true);
    if(network.restartRequired)await window.devspace.runAction('restart-local');
    const localServerUrl=String(network.serverUrl||'');
    if(mode==='lan')return localServerUrl;
    setReverseState('正在验证 SSH 反向隧道…');
    const tunnel=await window.devspace.admin('remote-ssh-tunnel-start',{
      key,localServerUrl,
    },true);
    setReverseState('SSH 反向隧道已连接');
    return String(tunnel.serverUrl||'');
  }
  async function detectConnection(){
    if(!sshHost.trim()||!validPort||!sshUser.trim()||formBusy)return;
    setFormBusy(true);setFormError('');setConnectionDiagnosis('');
    try{
      await saveSsh();
      await window.devspace.admin('remote-ssh-test',{key});
      const suggestion=await window.devspace.admin('agent-network-suggest',{
        host:sshHost.trim(),port:Number(sshPort),networkInterface,
      });
      const probe=await window.devspace.admin('remote-ssh-connectivity',{
        key,lanUrl:suggestion.serverUrl,
        internetUrl:String(net.data?.internetDefaultUrl||''),
      });
      const recommended=probe.recommendation as 'internet'|'lan'|'ssh-reverse';
      setConnectionMode(recommended);
      setConnectionDiagnosis(recommended==='lan'
        ?'已验证 Linux 可直连局域网 Agent 入口。'
        :recommended==='internet'
          ?'已验证 Linux 可直连公网 Agent 入口。'
          :'局域网和公网 Agent 入口均未通过远端回连测试，建议尝试 SSH 反向隧道；是否允许 -R 将在启动时验证。');
    }catch(error){await handleSshFailure(error,'save');}
    finally{setFormBusy(false);}
  }
  async function attemptConnect(){
      const mode=connectionMode;
      const sshUpdated=await saveSsh();
      const roots=full?[]:scopedRoots;
      const changed=Boolean(!selected||name.trim()!==agent?.name||installRoot.trim()!==agent?.installRoot
        ||full!==(agent?.accessMode==='full-access') ||
        (!full&&JSON.stringify([...roots].sort())!==JSON.stringify([...originalRoots].sort())));
      if(selected&&!changed&&mode==='ssh-reverse'&&existingMode==='ssh-reverse'&&agent?.status!=='revoked'){
        await window.devspace.admin('remote-ssh-test',{key});
        await window.devspace.admin('remote-ssh-recover',{
          key,agentId:selected,installRoot:installRoot.trim(),writableRoots:roots,connectionMode:mode,
        },true);
        setFormNotice('SSH 隧道与原 Agent 已验证并恢复连接。');
        await Promise.all([b.load(),ssh.load(),net.load()]);
        return;
      }
      const serverUrl=await prepareConnectionEndpoint(mode);
      const networkChanged=mode!==existingMode || Boolean(existingUrl&&serverUrl&&existingUrl!==serverUrl);
      if(selected&&!changed&&!networkChanged){
        const remoteStatus=String(agent?.status||'').toLowerCase();
        const offline=remoteStatus==='offline';
        if(remoteStatus==='revoked'){
          // Revoked Agent credentials cannot be resurrected by an SSH restart.
          // Never silently create a new identity on a password-only save.
          await window.devspace.admin('remote-ssh-test',{key});
          setFormNotice('新 SSH 凭据已保存并验证，但此 Agent 凭据已撤销。请明确确认“重新登记为新 Agent”以生成新身份。');
        }else if(offline){
          // Saving new credentials must also verify them and restore an
          // existing offline Agent, without allocating a new enrollment.
          await window.devspace.admin('remote-ssh-test',{key});
          await window.devspace.admin('remote-ssh-recover',{
            key,agentId:selected,installRoot:installRoot.trim(),writableRoots:full?[]:scopedRoots,connectionMode:mode,serverUrl,
          },true);
          setFormNotice('新 SSH 凭据已验证，离线 Agent 已恢复连接。');
        }else if(sshUpdated){
          await window.devspace.admin('remote-ssh-test',{key});
          setFormNotice('SSH 凭据已保存并通过验证；在线 Agent 无需重启。');
        }else setFormNotice('SSH 连接信息已保存，在线 Agent 保持运行。');
      }else if(selected&&!changed&&networkChanged){
        await window.devspace.admin('remote-ssh-switch-network',{
          key,agentId:selected,installRoot:installRoot.trim(),
          connectionMode:mode,serverUrl,
        },true);
        if(existingMode==='ssh-reverse'&&mode!=='ssh-reverse')
          await window.devspace.admin('remote-ssh-tunnel-stop',{key},true);
        setFormNotice('已更新连接方式，Agent 已重新上线。');
      }else{
        const result=await window.devspace.admin('remote-ssh-deploy',{
          key,agentId:selected,name:name.trim(),installRoot:installRoot.trim(),
          accessMode:full?'full-access':'scoped',writableRoots:roots,
          connectionMode:mode,...(mode!=='internet'?{serverUrl}:{}),
        },true);
        if(result?.agent?.id)setSelected(String(result.agent.id));
        setFormNotice(selected?'服务器已更新并连接。':'服务器已添加并连接。');
      }
      await Promise.all([b.load(),ssh.load(),net.load()]);
  }
  async function connectServer(){
    if(!ready||formBusy)return;
    setFormBusy(true);setFormError('');setFormNotice('');setHostKeyReview(null);setCommand('');
    try{await attemptConnect();}
    catch(e){await handleSshFailure(e,'save');}
    finally{setFormBusy(false);}
  }
  async function attemptRecover(){
      await saveSsh();
      await window.devspace.admin('remote-ssh-test',{key});
      // The manager reconciles the real remote config, tunnel and identity
      // in one recovery transaction (also used by background auto-recovery).
      await window.devspace.admin('remote-ssh-recover',{
        key,agentId:selected,installRoot:installRoot.trim(),writableRoots:full?[]:scopedRoots,
        connectionMode,
      },true);
      setFormNotice('Agent 已重新连接。');
      await Promise.all([b.load(),ssh.load(),net.load()]);
  }
  async function recover(){
    if(!selected||formBusy)return;
    setFormBusy(true);setFormError('');setFormNotice('');setHostKeyReview(null);
    try{
      if(agent?.status==='revoked'){
        await saveSsh();
        setFormError('该 Agent 凭据已撤销，SSH 重启无法重新激活旧身份。请使用“重新登记为新 Agent”。');
      }else await attemptRecover();
    }
    catch(e){await handleSshFailure(e,'recover');}
    finally{setFormBusy(false);}
  }
  async function attemptReEnroll(){
      await saveSsh();
      await window.devspace.admin('remote-ssh-test',{key});
    const serverUrl=await prepareConnectionEndpoint(connectionMode);
    const result=await window.devspace.admin('remote-ssh-deploy',{
      key,agentId:'',name:name.trim(),installRoot:installRoot.trim(),
      accessMode:full?'full-access':'scoped',writableRoots:full?[]:scopedRoots,
      connectionMode,...(connectionMode!=='internet'?{serverUrl}:{}),
    },true);
    if(result?.agent?.id)setSelected(String(result.agent.id));
    setFormNotice('新 Agent 已登记并上线；旧的已撤销凭据保持撤销状态。');
    await Promise.all([b.load(),ssh.load(),net.load()]);
  }
  async function reEnrollRevoked(){
    if(!selected||agent?.status!=='revoked'||formBusy)return;
    const approved=window.confirm('当前 Agent 凭据已撤销，不能恢复旧身份。\n确认使用本服务器创建一个新的 Agent ID 并保持旧身份撤销？不会删除旧记录。');
    if(!approved)return;
    setFormBusy(true);setFormError('');setFormNotice('');setHostKeyReview(null);
    try{await attemptReEnroll();}
    catch(e){await handleSshFailure(e,'reenroll');}
    finally{setFormBusy(false);}
  }
  async function trustHostKeyAndRetry(){
    if(!hostKeyReview||formBusy)return;
    const newKeys=(hostKeyReview.fingerprints||[]).map((entry:any)=>entry.type+' '+entry.fingerprint).join('\n');
    const oldKeys=(hostKeyReview.previouslyTrusted||[]).map((entry:any)=>entry.type+' '+entry.fingerprint).join('\n');
    const approved=window.confirm('远程 SSH 主机身份发生变化。请先通过可信渠道核实服务器指纹，可能涉及重装或主机被替换。\n\n目标：'
      +hostKeyReview.host+':'+hostKeyReview.port+'\n原信任指纹：\n'+(oldKeys||'无')
      +'\n\n本次服务器指纹：\n'+newKeys+'\n\n确认两者变化属实并信任当前主机吗？');
    if(!approved)return;
    const retry=hostKeyReview.retry;
    setFormBusy(true);setFormError('');setFormNotice('');
    try{
      await window.devspace.admin('remote-ssh-hostkey-approve',{
        key,scanId:hostKeyReview.scanId,confirmed:true,
      },true);
      setHostKeyReview(null);
      if(retry==='recover')await attemptRecover();
      else if(retry==='reenroll')await attemptReEnroll();
      else await attemptConnect();
    }catch(e){await handleSshFailure(e,retry);}
    finally{setFormBusy(false);}
  }
  async function manualCommand(){
    setFormError('');
    try{
      await saveSsh();
      const serverUrl=await prepareConnectionEndpoint(connectionMode);
      const response=await window.devspace.admin('remote-agent-create-enrollment',{
        agentId:selected,name:name.trim(),installRoot:installRoot.trim(),
        accessMode:full?'full-access':'scoped',
        writableRoots:full?[]:scopedRoots,
        connectionMode,...(connectionMode!=='internet'?{serverUrl}:{}),
      });
      setCommand(String(response?.installCommand||''));
    }catch(e){setFormError(explain(e));}
  }
  const statusMeta=(status:unknown)=>{
    const raw=String(status||'').toLowerCase();
    if(raw==='online'||raw==='online-recent')return {tone:'healthy',label:'服务正常'};
    if(raw==='revoked')return {tone:'revoked',label:'凭据已撤销'};
    return {tone:'error',label:raw==='offline'?'服务离线':'服务异常'};
  };
  return <Panel title="远程服务器" caption="填写服务器 SSH 信息，一键连接 Agent；状态每 5 秒自动刷新。">
    <ActionRow><Button appearance="primary" onClick={()=>prepare('')} disabled={formBusy}>添加服务器</Button>
      <Button onClick={b.load} disabled={b.busy}>刷新状态</Button></ActionRow>
    <Message error={formError||b.error} notice={formNotice}/>
    {hostKeyReview&&<div className="op-message op-warning">
      SSH 主机指纹已变化（{hostKeyReview.host}:{hostKeyReview.port}）。请通过可信渠道核对以下 SHA-256 指纹后再确认信任。
      {(hostKeyReview.fingerprints||[]).map((entry:any)=><div key={entry.type}>{entry.type}：{entry.fingerprint}</div>)}
      <Button disabled={formBusy} onClick={trustHostKeyAndRetry}>确认主机指纹并重新连接</Button>
    </div>}
    <div className="op-columns">
      <Selection items={agents} selected={selected} onSelect={id=>{if(!formBusy)prepare(id);}} getId={a=>String(a.id||'')}
        describe={a=>{const state=statusMeta(a.status);return <><span className="agent-title-row">
          <span className={'agent-status-dot '+state.tone} title={state.label} aria-label={state.label}/>
          <strong>{titleFor(a,'name','hostname','id')}</strong></span>
          <small>{state.label} · {(() => {
            const mode=net.data?.connections?.[a.id]?.connectionMode||a.metadata?.connectionMode;
            return mode==='ssh-reverse'?'SSH 反向隧道':mode==='lan'?'局域网':'公网';
          })()} · {a.hostname||a.id}</small></>}}/>
      <div className="op-editor">
        <h3>{selected?'编辑服务器':'添加服务器'}</h3>
        <div className="op-form">
          <TextControl label="名称" value={name} onChange={setName} required/>
          <Field label="权限"><select className="op-select" value={full?'full':'scoped'} onChange={e=>setFull(e.target.value==='full')}>
            <option value="scoped">受限权限</option><option value="full">完全访问</option>
          </select></Field>
          <TextControl label="安装目录" value={installRoot} onChange={updateInstallRoot} placeholder="/home/ubuntu/workspace" required/>
          {!full&&<Field label="允许访问的 Linux 目录" required>
            <Textarea rows={3} className="op-path-textarea" value={rootText}
              placeholder={'/home/ubuntu/workspace\n/home/ubuntu/datasets'}
              onChange={(_e,d)=>setRootText(d.value)}/>
          </Field>}
          {!full&&<p className="op-path-help">每行一个绝对路径，支持多个目录；安装目录和可访问目录可以不同。修改已有服务器的授权路径后需重新部署 Agent。</p>}
          {!full&&rootText.trim()&&!rootsValid&&<div className="op-message op-error">至少填写一个合法的 Linux 绝对路径（不能包含 . 或 .. 路径段）。</div>}
          <div className="form-grid">
            <TextControl label="服务器 IP" value={sshHost} onChange={setSshHost} placeholder="192.168.1.20" required/>
            <TextControl label="SSH 端口" value={sshPort} onChange={setSshPort} placeholder="22" required/>
            <TextControl label="用户名" value={sshUser} onChange={setSshUser} required/>
            <Field label="密码 / SSH 私钥路径"><Input type="password" autoComplete="new-password" value={credential}
              onChange={(_e,d)=>setCredential(d.value)}
              placeholder={activeProfile?.hasPassword?'已保存（留空保留）':'密码、私钥路径或留空用默认密钥'}/></Field>
          </div>
        <Field label="Agent 连接方式"><select className="op-select" value={connectionMode}
          onChange={event=>{setConnectionMode(event.target.value as 'internet'|'lan'|'ssh-reverse');setReverseState('');setConnectionDiagnosis('');}}>
          <option value="internet">公网连接</option>
          <option value="lan">局域网直连</option>
          <option value="ssh-reverse">SSH 反向隧道</option>
        </select></Field>
        <Field label="本地网卡"><select className="op-select" value={networkInterface} onChange={event=>{setNetworkInterface(event.target.value);setConnectionDiagnosis('');}}>
          <option value="">自动（系统路由失败后探测其他网卡）</option>
          {networkInterface&&(!Array.isArray(net.data?.interfaces)||!net.data.interfaces.some((n:Item)=>String(n.id)===networkInterface))&&<option value={networkInterface}>{networkInterface}（已保存）</option>}
          {Array.isArray(net.data?.interfaces)&&net.data.interfaces.map((n:Item)=><option key={String(n.id)} value={String(n.id)}>{String(n.name)} - {Array.isArray(n.addresses)?n.addresses.join(' / '):''}</option>)}
        </select></Field>
        <p className="op-path-help">每台服务器单独保存网卡；SSH 与反向隧道使用选中网卡，不修改 Windows 全局路由。</p>
        <ActionRow><Button onClick={detectConnection} disabled={!sshHost.trim()||!validPort||!sshUser.trim()||formBusy}>
          检测并推荐连接方式
        </Button></ActionRow>
        {connectionDiagnosis&&<p className="op-path-help">{connectionDiagnosis}</p>}
        {connectionMode==='lan'&&<p className="op-path-help">
          Agent 网关端口：{net.data?.settings?.port||7677}；已配置监听地址：
          {Array.isArray(net.data?.settings?.bindHosts)&&net.data.settings.bindHosts.length
            ?net.data.settings.bindHosts.join('、')
            :String(net.data?.settings?.bindHost||'尚未配置')}。
          新服务器将按 Windows 实际路由自动选择和追加网卡 IP，保留现有地址；监听地址热更新，无需重启本地 MCP。
        </p>}
        {connectionMode==='ssh-reverse'&&<p className="op-path-help">
          Windows 将使用已保存的 SSH 凭据建立并自动恢复反向隧道；远端 Agent 仅连接 Linux 本机
          127.0.0.1 的自动分配端口，不需要从远端直接访问 Windows IP。首次连接会验证 SSH
          端口转发权限及 Agent WebSocket 回连。{reverseState}
        </p>}
          <ActionRow><Button appearance="primary" disabled={!ready||formBusy} onClick={connectServer}>
            {formBusy?'正在连接…':selected?'保存并更新':'添加并连接'}</Button>
            {selected&&<Button disabled={formBusy||!sshHost.trim()} onClick={recover}>SSH 恢复离线 Agent</Button>}</ActionRow>
          {selected&&agent?.status==='revoked'&&<div className="op-message op-warning">
            当前 Agent 凭据已撤销，无法通过修改 SSH 密码或重启恢复。重新登记会生成新的 Agent ID，旧身份保持撤销。
            <Button disabled={!ready||formBusy} onClick={reEnrollRevoked}>重新登记为新 Agent</Button>
          </div>}
          <details className="op-subtle"><summary>其他操作</summary>
            <ActionRow><Button disabled={!ready||formBusy} onClick={manualCommand}>生成手动安装命令</Button>
              {selected&&<Button disabled={formBusy} onClick={async()=>{await b.call('remote-agent-revoke',{agentId:selected},true);}}>撤销凭据</Button>}
              {selected&&<Button disabled={formBusy} onClick={async()=>{if(await b.call('remote-agent-delete',{agentId:selected},true))prepare('');}}>删除记录</Button>}</ActionRow>
            {command&&<div className="op-command"><code>{command}</code>
              <Button onClick={()=>window.devspace.copyValue(command)}>复制命令</Button></div>}
          </details>
        </div>
      </div>
    </div>
  </Panel>;
}

export function PluginsPage() {
  const b=useBackend('plugin-list');
  const plugins=asItems(b.data,'plugins');
  const slots=asItems(b.data,'slots');
  const [selected,setSelected]=useState('');
  const [version,setVersion]=useState('');
  const [slot,setSlot]=useState('1');
  const [tool,setTool]=useState('');
  const item=plugins.find(p=>String(p.id)===selected)||null;
  const versions=asItems(item,'versions');
  const tools=asItems(item,'dispatchTools');
  const act=async(action:string,payload:Record<string,unknown>,confirm=false)=>{await b.call(action,payload,confirm);};
  return <Panel title="插件与工具槽位" caption="插件安装、启停、导出、卸载以及工具槽位绑定均在新版窗口中完成。">
    <ActionRow><Button appearance="primary" disabled={b.busy} onClick={async()=>{
      const sourcePath=await window.devspace.pickPlugin();
      if(sourcePath)await act('plugin-install',{sourcePath,replace:false});
    }}>安装插件</Button><Button onClick={()=>b.call('plugin-refresh')} disabled={b.busy}>刷新插件目录</Button>
      <Button onClick={b.load} disabled={b.busy}>刷新列表</Button></ActionRow>
    <Message error={b.error} notice={b.notice}/>
    <div className="op-columns">
      <Selection items={plugins} selected={selected} getId={p=>String(p.id||'')}
        onSelect={id=>{setSelected(id);setVersion('');setTool('');}}
        describe={p=><><strong>{titleFor(p,'name','id')}</strong>
          <small>{p.enabled?'已启用':'已禁用'} · {p.selectedVersion||'无版本'} · {p.dependencyStatus?.status||''}</small>
          <span className="op-subtle">{p.id}</span></>}/>
      <div className="op-editor">
        {item?<><h3>{titleFor(item,'name','id')}</h3>
          <div className="op-form"><Field label="插件版本"><select className="op-select" value={version||item.selectedVersion||''} onChange={e=>setVersion(e.target.value)}>
            {versions.map(v=><option key={String(v.version)} value={String(v.version)}>{String(v.version)}</option>)}</select></Field>
            <ActionRow><Button disabled={b.busy} appearance="primary" onClick={()=>act('plugin-enable',{pluginId:selected,version:version||item.selectedVersion})}>启用</Button>
              <Button disabled={b.busy} onClick={()=>act('plugin-disable',{pluginId:selected})}>禁用</Button>
              <Button disabled={b.busy} onClick={async()=>{
                const destinationPath=await window.devspace.pickExport(selected+'-'+(version||item.selectedVersion)+'.zip');
                if(destinationPath)await act('plugin-export',{pluginId:selected,version:version||item.selectedVersion,destinationPath});
              }}>导出 ZIP</Button>
              <Button disabled={b.busy} onClick={()=>act('plugin-uninstall',{pluginId:selected,version:version||item.selectedVersion},true)}>卸载此版本</Button>
              <Button disabled={b.busy} onClick={()=>act('plugin-uninstall',{pluginId:selected},true)}>卸载全部版本</Button></ActionRow>
            <h3>工具槽位绑定</h3>
            <Field label="槽位"><select className="op-select" value={slot} onChange={e=>setSlot(e.target.value)}>
              {slots.map(s=><option key={String(s.slot)} value={String(s.slot)}>{s.slot} · {s.name||'未命名'}</option>)}</select></Field>
            <Field label="插件工具"><select className="op-select" value={tool} onChange={e=>setTool(e.target.value)}>
              <option value="">请选择工具</option>{tools.map(t=><option key={String(t.name)} value={String(t.name)}>{t.name}</option>)}</select></Field>
            <ActionRow><Button disabled={b.busy||!tool} onClick={()=>act('plugin-slot-bind',{slot:Number(slot),pluginId:selected,toolName:tool})}>绑定工具</Button>
              <Button disabled={b.busy} onClick={()=>act('plugin-slot-unbind',{slot:Number(slot)})}>解除绑定</Button></ActionRow>
          </div></>:<div className="op-empty">选择左侧插件以查看版本与管理操作。</div>}
      </div>
    </div>
    <div className="op-subsection"><h3>当前槽位</h3><div className="op-cards">
      {slots.map(s=><div className="op-tile" key={String(s.slot)}><strong>{s.slot} · {s.name}</strong>
        <small>{s.bound?s.pluginId+' / '+s.toolName:'未绑定'} · {s.status||''}</small></div>)}</div></div>
  </Panel>;
}

export function ContinuationsPage() {
  const [showHistory,setShowHistory]=useState(false);
  const request=useMemo(()=>({automaticOnly:true,includeTerminal:showHistory,includeProvisional:showHistory,limit:300}),[showHistory]);
  const b=useBackend('continuation-list',request);
  const tasks=asItems(b.data,'tasks');
  const automaticDisabled=b.data?.autoContinuationEnabled===false;
  const [selected,setSelected]=useState<string[]>([]);
  const [minutes,setMinutes]=useState('');
  const [locked,setLocked]=useState(false);
  const [estimating,setEstimating]=useState(false);
  const [estimate,setEstimate]=useState<any>(null);
  const toggle=(id:string,checked:boolean)=>setSelected(old=>checked?[...new Set([...old,id])]:old.filter(x=>x!==id));
  const run=async(action:string,confirm=false)=>{
    if(!selected.length)return;
    const result=await b.call(action,{taskIds:selected},confirm);
    if(result&&action==='continuation-delete')setSelected([]);
  };
  return <Panel title="自动续轮任务" caption="默认显示仍需续轮的任务">
    <ActionRow><Button onClick={b.load} disabled={b.busy}>刷新任务</Button>
      <Checkbox checked={showHistory} onChange={(_e,d)=>{setSelected([]);setShowHistory(Boolean(d.checked));}} label="查看历史记录"/>
      <Button disabled={!tasks.length} onClick={()=>setSelected(tasks.map(t=>String(t.id)))}>全选当前结果</Button>
      <span className="op-subtle">已选 {selected.length} 项</span></ActionRow>
    <Message error={b.error} notice={b.notice}/>
    {automaticDisabled&&<p className="op-subtle" role="status">自动续轮已关闭。已有任务记录可在历史中查看。</p>}
    <div className="op-task-actions">
      <Button disabled={b.busy||!selected.length} onClick={()=>run('continuation-pause')}>暂停</Button>
      <Button disabled={automaticDisabled||b.busy||!selected.length} onClick={()=>run('continuation-resume')}>恢复</Button>
      <Button disabled={b.busy||!selected.length} onClick={()=>run('continuation-lock')}>锁定</Button>
      <Button disabled={b.busy||!selected.length} onClick={()=>run('continuation-unlock')}>解锁</Button>
      <Button disabled={b.busy||!selected.length} onClick={()=>run('continuation-stop',true)}>手动结束</Button>
      <Button disabled={b.busy||!selected.length} onClick={()=>run('continuation-delete',true)}>删除记录</Button>
    </div>
    <div className="op-tasks">{tasks.map(t=>{
      const id=String(t.id||'');
      const required=Array.isArray(t.requiredMilestones)?t.requiredMilestones:[];
      const done=new Set(Array.isArray(t.completedMilestones)?t.completedMilestones:[]);
      const milestonesDone=required.length>0&&required.every(milestone=>done.has(milestone));
      const state=t.state==='SUCCEEDED'?'已结束':t.state==='RUNNING'&&milestonesDone?'里程碑已完成':
        t.state==='RUNNING'&&automaticDisabled?'自动续轮已关闭':t.state||'未知状态';
      return <label className="op-task" key={id}><input type="checkbox" checked={selected.includes(id)}
        onChange={e=>toggle(id,e.target.checked)}/>
        <div><strong>{t.objective||t.title||id}</strong>
          <small>{state} · {t.progressCompleted??0}/{t.progressRequired??0} 里程碑 · 续轮 {t.continuationCount??0}/{t.unlimitedContinuations?'不限':t.maxContinuations??'—'} · {t.updatedAt||''}</small></div></label>;
    })}{!tasks.length&&<div className="op-empty">{showHistory?'暂无历史记录':'暂无需要续轮的任务'}</div>}</div>
    <div className="op-subsection"><h3>Host 截断时间预估</h3>
      <p className="help">该设置仅供界面展示，不控制 ChatGPT 实际时长，也不会改动自动续轮阈值。</p>
      <ActionRow><Button disabled={estimating} onClick={async()=>{setEstimating(true);try{setEstimate(await window.devspace.admin('continuation-cutoff-estimate-get',{}));}finally{setEstimating(false);}}}>读取历史预估</Button>
        <Input type="number" value={minutes} onChange={(_e,d)=>setMinutes(d.value)} placeholder="分钟"/>
        <Checkbox checked={locked} label="锁定预估值" onChange={(_e,d)=>setLocked(Boolean(d.checked))}/>
        <Button disabled={!minutes||b.busy} onClick={()=>b.call('continuation-cutoff-estimate-set',{minutes:Number(minutes),locked})}>保存预估</Button></ActionRow>
      {estimate&&simple(estimate)}
    </div>
  </Panel>;
}

export function SessionsPage() {
  const [query,setQuery]=useState('');
  const [includeHidden,setIncludeHidden]=useState(false);
  const [includeArchived,setIncludeArchived]=useState(false);
  const b=useBackend('review-list',{limit:200,includeHidden,includeArchived});
  const sessions=asItems(b.data,'sessions','reviews');
  const filtered=sessions.filter(s=>JSON.stringify([s.title,s.sessionId,s.workspaceRoot,s.status]).toLowerCase().includes(query.toLowerCase()));
  const [selected,setSelected]=useState('');
  const [details,setDetails]=useState<any>(null);
  const [rename,setRename]=useState('');
  const [confirmation,setConfirmation]=useState('');
  const [snapshot,setSnapshot]=useState('');
  const [filePath,setFilePath]=useState('');
  const current=sessions.find(s=>String(s.sessionId||s.id)===selected)||null;
  const choose=async(id:string)=>{
    setSelected(id);setDetails(null);setConfirmation('');setSnapshot('');setFilePath('');
    const item=sessions.find(s=>String(s.sessionId||s.id)===id);
    setRename(value(item||null,'title'));
    try{
      const response=await window.devspace.admin('review-details',{sessionId:id});
      setDetails(response);
      setFilePath(String(response?.files?.[0]?.path||''));
      setSnapshot(String(response?.safetySnapshots?.[0]?.id||''));
    }
    catch(e){setDetails({error:explain(e)});}
  };
  const update=(p:Record<string,unknown>)=>b.call('review-update',{sessionId:selected,...p});
  return <Panel title="会话与改动审阅" caption="查看文件差异、重命名与归档；回退采用服务端已有的安全快照机制。">
    <ActionRow><Input value={query} onChange={(_e,d)=>setQuery(d.value)} placeholder="搜索会话或工作目录"/>
      <Checkbox checked={includeHidden} label="显示隐藏" onChange={(_e,d)=>setIncludeHidden(Boolean(d.checked))}/>
      <Checkbox checked={includeArchived} label="显示归档" onChange={(_e,d)=>setIncludeArchived(Boolean(d.checked))}/>
      <Button disabled={b.busy} onClick={b.load}>刷新</Button></ActionRow>
    <Message error={b.error} notice={b.notice}/>
    <div className="op-columns">
      <Selection items={filtered} selected={selected} onSelect={choose} getId={s=>String(s.sessionId||s.id||'')}
        describe={s=><><strong>{titleFor(s,'title','sessionId','id')}</strong>
          <small>{s.status||''} · {s.updatedAt||s.createdAt||''}</small>
          <span className="op-subtle">{s.workspaceRoot||''}</span></>}/>
      <div className="op-editor">
        {current?<><h3>会话管理</h3><TextControl label="会话标题" value={rename} onChange={setRename}/>
          <ActionRow><Button disabled={b.busy} onClick={()=>update({title:rename.trim()})}>保存标题</Button>
            <Button disabled={b.busy} onClick={()=>update({pinned:!current.pinned})}>{current.pinned?'取消置顶':'置顶'}</Button>
            <Button disabled={b.busy} onClick={()=>update({hidden:!current.hidden})}>{current.hidden?'显示':'隐藏'}</Button>
            <Button disabled={b.busy} onClick={()=>update({status:current.status==='archived'?'active':'archived'})}>{current.status==='archived'?'恢复归档':'归档'}</Button></ActionRow>
          <div className="op-subsection"><h3>本轮修改与差异</h3>
            {details?.error?<div role="alert" className="op-error">{details.error}</div>:<>
              <p className="op-subtle">文件 {details?.summary?.files??0} 个 · 新增 {details?.summary?.additions??0} 行 · 删除 {details?.summary?.removals??0} 行 · {details?.canRollback?'支持安全回退':'当前不可回退'}</p>
              <div className="op-files">{asItems(details,'files').map(f=><button key={String(f.path)}
                className={'op-file '+(filePath===String(f.path)?'active':'')} onClick={()=>setFilePath(String(f.path))}>
                <span>{f.path}</span><small>+{f.additions??0} −{f.removals??0}</small></button>)}</div>
              <FilePatch patch={String(details?.patch||'')} filePath={filePath}/>
            </>}
            <ActionRow><Button onClick={()=>choose(selected)}>刷新详情</Button></ActionRow>
          </div>
          <div className="op-danger"><h3>回退与恢复</h3>
            <p>回退会修改项目文件，执行前服务端会保留安全快照。远程 Agent 会话应通过已认证的在线 MCP 回退，本地管理界面不会绕过 Agent 身份验证。</p>
            <TextControl label="输入 ROLLBACK 确认回退" value={confirmation} onChange={setConfirmation} placeholder="ROLLBACK"/>
            <ActionRow><Button disabled={b.busy||confirmation!=='ROLLBACK'||!details?.canRollback||
              details?.session?.executionBackend==='remote-agent'} onClick={async()=>{
              const r=await b.call('review-rollback',{sessionId:selected,confirmation:details?.confirmationToken},true);
              if(r)await choose(selected);
            }}>回退此次修改</Button></ActionRow>
            <Field label="回退前安全快照"><select className="op-select" value={snapshot} onChange={e=>setSnapshot(e.target.value)}>
              <option value="">选择快照</option>{asItems(details,'safetySnapshots').map(s=>
                <option key={String(s.id)} value={String(s.id)}>{s.id} · {s.createdAt||''}</option>)}</select></Field>
            <Button disabled={b.busy||!snapshot||details?.session?.executionBackend==='remote-agent'} onClick={async()=>{
              const r=await b.call('review-restore-safety',{
              sessionId:selected,snapshotId:snapshot,confirmation:'RESTORE '+snapshot,
            },true);if(r)await choose(selected);
            }}>恢复回退前快照</Button>
          </div>
        </>:<div className="op-empty">选择会话查看文件改动和可用的回退操作。</div>}
      </div>
    </div>
  </Panel>;
}

function FilePatch({patch,filePath}:{patch:string;filePath:string}) {
  const text=useMemo(()=>{
    if(!filePath)return '';
    const normalized=filePath.replace(/\\/g,'/').replace(/^\/+/, '');
    const lines=patch.replace(/\r\n?/g,'\n').split('\n');
    const start=lines.findIndex((line,i)=>line.trim()==='--- a/'+normalized&&lines[i+1]?.trim()==='+++ b/'+normalized);
    if(start<0)return patch.includes('[Binary, large, or unsupported path changed: '+normalized+']')
      ? '二进制文件或超大文件：已检测到修改，无法展示文本差异。':'此文件没有可展示的文本差异。';
    let from=start;
    if(from>0&&lines[from-1].startsWith('diff --git '))from--;
    let to=lines.length;
    for(let i=start+2;i<lines.length;i++){
      if(lines[i].startsWith('diff --git ')){to=i;break;}
    }
    return lines.slice(from,to).join('\n');
  },[patch,filePath]);
  return <div className="op-diff" role="region" aria-label={filePath||'文件差异'}>
    {text.split('\n').map((line,i)=><div key={i} className={
      line.startsWith('+')&&!line.startsWith('+++')?'op-diff-add':
        line.startsWith('-')&&!line.startsWith('---')?'op-diff-del':
          line.startsWith('@@')?'op-diff-hunk':'op-diff-neutral'}><code>{line||' '}</code></div>)}
  </div>;
}

export function MemoriesPage({workspaceRoots}:{workspaceRoots:string[]}) {
  const b=useBackend('memory-list',{limit:200,includeGlobal:true});
  const memories=asItems(b.data,'memories');
  const [selected,setSelected]=useState('');
  const [scope,setScope]=useState<'global'|'workspace'>('workspace');
  const [root,setRoot]=useState(workspaceRoots[0]||'');
  const [title,setTitle]=useState('');
  const [content,setContent]=useState('');
  const [tags,setTags]=useState('');
  const begin=(id:string)=>{
    const m=memories.find(x=>String(x.id)===id);
    setSelected(id);setScope(m?.scope==='global'?'global':'workspace');
    setRoot(String(m?.workspaceRoot||workspaceRoots[0]||''));
    setTitle(value(m||null,'title'));setContent(value(m||null,'content'));
    setTags(Array.isArray(m?.tags)?m.tags.join(', '):'');
  };
  return <Panel title="显式 Memories" caption="只管理用户明确维护的记忆；不从终端输出、浏览历史或其他私人数据自动推断。">
    <ActionRow><Button appearance="primary" onClick={()=>begin('')}>新建 Memory</Button>
      <Button disabled={b.busy} onClick={b.load}>刷新</Button></ActionRow>
    <Message error={b.error} notice={b.notice}/>
    <div className="op-columns">
      <Selection items={memories} selected={selected} onSelect={begin} getId={m=>String(m.id||'')}
        describe={m=><><strong>{titleFor(m,'title','id')}</strong><small>{m.scope||'workspace'} · {m.workspaceRoot||'全局'} · {m.updatedAt||''}</small></>}/>
      <div className="op-editor"><h3>{selected?'编辑 Memory':'创建 Memory'}</h3>
        <div className="op-form"><TextControl label="标题" value={title} onChange={setTitle} required/>
          <Field label="作用域"><select className="op-select" value={scope} onChange={e=>setScope(e.target.value as 'global'|'workspace')}>
            <option value="workspace">工作区</option><option value="global">全局</option></select></Field>
          {scope==='workspace'&&<>
            <Field label="选择授权根目录"><select className="op-select"
              value={workspaceRoots.some(p=>p.toLowerCase()===root.toLowerCase())?root:''}
              onChange={e=>{if(e.target.value)setRoot(e.target.value);}}>
              <option value="">选择根目录或直接输入子目录</option>
              {workspaceRoots.map(p=><option key={p} value={p}>{p}</option>)}</select></Field>
            <Field label="绑定工作目录" required><div className="op-path-row">
              <Input value={root} placeholder="例如 E:\\program\\Python\\my-project"
                onChange={(_e,d)=>setRoot(d.value)}/>
              <Button onClick={async()=>{
                try{const directory=await window.devspace.chooseFolder();if(directory)setRoot(directory);}
                catch(e){window.alert(explain(e));}
              }}>浏览文件夹</Button>
            </div></Field>
            <p className="op-path-help">可选择已授权根目录下的具体子目录；此操作不会扩大 DevSpace 的文件访问权限。</p>
          </>}
          <TextControl label="标签（用逗号分隔）" value={tags} onChange={setTags}/>
          <Field label="正文" required><Textarea rows={11} value={content} onChange={(_e,d)=>setContent(d.value)}/></Field>
          <ActionRow><Button appearance="primary" disabled={b.busy||!title.trim()||!content.trim()||(scope==='workspace'&&!root)}
            onClick={()=>b.call('memory-upsert',{id:selected||undefined,scope,workspaceRoot:scope==='workspace'?root:undefined,
              title,content,tags:tags.split(',').map(s=>s.trim()).filter(Boolean)})}>保存 Memory</Button>
            <Button disabled={b.busy||!selected} onClick={async()=>{if(await b.call('memory-delete',{id:selected},true))begin('');}}>删除此 Memory</Button></ActionRow>
        </div>
      </div>
    </div>
  </Panel>;
}

export function OAuthPage() {
  const b=useBackend('oauth-client-list');
  const clients=asItems(b.data,'clients','oauthClients');
  const [selected,setSelected]=useState('');
  const [name,setName]=useState('');
  const [redirect,setRedirect]=useState('');
  const [createdId,setCreatedId]=useState('');
  const active=clients.find(c=>String(c.clientId||c.id)===selected)||null;
  async function create(){
    const redirectUris=redirect.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
    if(!redirectUris.length)return;
    const response=await b.call('oauth-client-create',{clientName:name.trim(),redirectUris});
    if(response?.client?.clientId)setCreatedId(String(response.client.clientId));
  }
  return <Panel title="OAuth 客户端" caption="管理手动注册的 MCP/OAuth 客户端；动态注册客户端由对应 AI 应用管理。">
    <ActionRow><Button onClick={b.load} disabled={b.busy}>刷新客户端</Button></ActionRow>
    <Message error={b.error} notice={b.notice}/>
    <div className="op-columns">
      <Selection items={clients} selected={selected} onSelect={setSelected} getId={c=>String(c.clientId||c.id||'')}
        describe={c=><><strong>{titleFor(c,'clientName','name','clientId')}</strong>
          <small>{c.manual?'手动注册':'动态注册'} · {c.tokenEndpointAuthMethod||''}</small>
          <span className="op-subtle">{c.clientId||c.id}</span></>}/>
      <div className="op-editor"><h3>创建手动客户端</h3>
        <div className="op-form">
          <TextControl label="客户端名称" value={name} onChange={setName} required/>
          <Field label="Redirect URI（每行一个）" required><Textarea rows={3} value={redirect} onChange={(_e,d)=>setRedirect(d.value)}
            placeholder="https://your-client.example/oauth/callback"/></Field>
          <Button appearance="primary" disabled={b.busy||!name.trim()||!redirect.trim()} onClick={create}>创建客户端</Button>
          {createdId&&<div className="op-message op-success">客户端已创建：{createdId}。新 Secret 已复制到系统剪贴板，请立即保存到密码管理器。
            <Button appearance="subtle" onClick={()=>window.devspace.copyValue(createdId)}>复制 Client ID</Button></div>}
          {active&&<div className="op-subsection"><h3>所选客户端</h3>
            <p className="op-subtle">{active.clientId||active.id}</p>
            <ActionRow><Button onClick={()=>window.devspace.copyValue(String(active.clientId||active.id))}>复制 Client ID</Button>
              <Button disabled={b.busy||!active.manual} onClick={()=>b.call('oauth-client-rotate-secret',
                {clientId:active.clientId||active.id},true)}>轮换 Secret 并撤销旧凭据</Button>
              <Button disabled={b.busy||!active.manual} onClick={async()=>{
                if(await b.call('oauth-client-delete',{clientId:active.clientId||active.id},true))setSelected('');
              }}>删除客户端及 Token</Button></ActionRow>
          </div>}
        </div>
      </div>
    </div>
  </Panel>;
}

type ServiceProps = { config:any; onConfigChange:()=>Promise<void> };
export function ServicePage({config,onConfigChange}:ServiceProps) {
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [output,setOutput]=useState<any>(null);
  const [auto,setAuto]=useState(Boolean(config?.autoContinuationEnabled));
  const [forcedModel,setForcedModel]=useState(Boolean(config?.forceModelWorkflowEnabled));
  const [computer,setComputer]=useState(Boolean(config?.features?.computerUse));
  useEffect(()=>{
    setAuto(Boolean(config?.autoContinuationEnabled));
    setForcedModel(Boolean(config?.forceModelWorkflowEnabled));
    setComputer(Boolean(config?.features?.computerUse));
  },[config]);
  const act=async(action:string,payload:Record<string,unknown>={},danger=false)=>{
    if(danger&&!window.confirm('将修改当前服务或任务。确定继续？'))return;
    setBusy(true);setError('');setNotice('');
    try{
      const r=await window.devspace.admin(action,payload,danger);
      setOutput(r);setNotice('操作已完成。');
      await onConfigChange();
      return r;
    }catch(e){setError(explain(e));}
    finally{setBusy(false);}
  };
  const actions:[string,string,boolean?][]=[
    ['start-local','启动本地 MCP'],['stop-local','停止本地 MCP'],
    ['restart-local','重启本地 MCP'],['start-tunnel','启动公网隧道'],
    ['stop-tunnel','停止公网隧道'],['restart-tunnel','重启公网隧道'],
    ['enable','恢复并启动服务'],['disable','停止并禁用服务',true],
    ['install-tasks','注册或修复计划任务'],['uninstall-tasks','卸载计划任务',true],
  ];
  const everyday=new Set(['start-local','restart-local','start-tunnel','restart-tunnel']);
  const serviceButton=([name,title,danger]:[string,string,boolean?])=><Button key={name}
    disabled={busy||(config?.localOnly&&name.includes('tunnel'))}
    onClick={()=>act(name,{},Boolean(danger)||name.startsWith('restart-')||name.startsWith('stop-'))}>{title}</Button>;
  return <Panel title="服务与运行权限" caption="本地 MCP、隧道、计划任务、自动续轮和 Computer Use 的操作均在新版控制中心完成。">
    <Message error={error} notice={notice}/>
    <div className="op-form">
      <div className="op-toggle"><div><strong>自动续轮</strong><small>默认关闭。关闭时不自动建立续轮锚点；打开后，后续 DevSpace 工作轮会强制建立锚点并允许自动续接。</small></div>
        <Switch checked={auto} disabled={busy} onChange={async(_e,d)=>{
          const next=d.checked;const r=await act('set-auto-continuation',{enabled:next});
          if(r?.enabled===next)setAuto(next);
        }}/></div>
      <div className="op-toggle"><div><strong>强制模型工作流</strong>
        <small>关闭时由上游模型决定是否委派。开启后，本地和远程工作区的受控操作需要先委派给已启用的 Worker、Agent 或模型组。委派运行期间可以并行读取。委派具备写入能力时，须等待执行结束并检查结果后再由上游写入。设置立即生效，无需重启 MCP。</small></div>
        <Switch checked={forcedModel} disabled={busy} onChange={async(_e,d)=>{
          const next=d.checked;const r=await act('set-model-workflow',{enabled:next});
          if(r?.enabled===next)setForcedModel(next);
        }}/></div>
      <div className="op-toggle"><div><strong>Computer Use 桌面控制</strong>
        <small>启用前必须应用包含桌面控制许可的权限设置。使用现有文件队列 Broker，不启动旧 WinForms。</small></div>
        <Switch checked={computer} disabled={busy} onChange={async(_e,d)=>{
          const next=d.checked;
          const r=await act('set-computer-use',{enabled:next});
          if(r?.enabled===next)setComputer(next);
        }}/></div>
    </div>
    <div className="op-subsection"><h3>常用服务控制</h3>
      <p className="help">启动与重启操作一步直达；重启可能短暂中断当前 MCP 连接。</p>
      <div className="op-task-actions">{actions.filter(action=>everyday.has(action[0])).map(serviceButton)}</div>
      <details className="op-advanced"><summary>高级服务维护与停用</summary>
        <p className="help">停止、卸载或重新注册任务可能中断当前会话；相关危险操作继续要求确认。</p>
        <div className="op-task-actions">{actions.filter(action=>!everyday.has(action[0])).map(serviceButton)}</div>
      </details>
      {output&&simple(output)}
    </div>
  </Panel>;
}

export function DiagnosticsPage() {
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [result,setResult]=useState<any>(null);
  const [logs,setLogs]=useState<any>(null);
  const action=async(name:string,payload:Record<string,unknown>={},danger=false)=>{
    if(danger&&!window.confirm('此操作可能修改系统网络代理设置或替换当前程序。确认继续？'))return;
    setBusy(true);setError('');
    try{const data=await window.devspace.admin(name,payload,danger);
      setResult(data);return data;}
    catch(e){setError(explain(e));}
    finally{setBusy(false);}
  };
  return <Panel title="日志、诊断与网络代理" caption="仅在你明确点击按钮时检查或修复服务及系统代理。软件更新请前往设置页面。">
    {error&&<div role="alert" className="op-message op-error">{error}</div>}
    <div className="op-subsection"><h3>日志与诊断</h3>
      <ActionRow><Button disabled={busy} onClick={()=>action('dashboard-status')}>服务状态</Button>
        <Button disabled={busy} onClick={async()=>{try{setLogs(await window.devspace.admin('log-paths',{}));}catch(e){setError(explain(e));}}}>日志路径</Button>
        <Button disabled={busy} onClick={()=>action('network-proxy-state')}>系统代理状态</Button></ActionRow>
      {logs&&simple(logs)}
    </div>
    <details className="op-advanced"><summary>代理连接修复与恢复</summary>
      <p className="help">仅在诊断确认 Windows 代理残留时使用。修复与恢复均需要额外确认。</p>
      <ActionRow><Button disabled={busy} onClick={()=>action('repair-stale-proxy',{},true)}>修复过期代理</Button>
        <Button disabled={busy} onClick={()=>action('restore-proxy-repair',{},true)}>恢复代理备份</Button></ActionRow>
    </details>
    {result&&simple(result)}
  </Panel>;
}

export function UpdatesPage({quickCheck=false,onQuickCheckConsumed}: {
  quickCheck?:boolean;onQuickCheckConsumed?:()=>void;
}={}) {
  const [running,setRunning]=useState<''|'check'|'stage'|'install'>('');
  const [error,setError]=useState('');
  const [checkResult,setCheckResult]=useState<any>(null);
  const [progress,setProgress]=useState<import('./api').UpdateProgress|null>(null);
  const [lastInstall,setLastInstall]=useState<import('./api').UpdateState['lastInstall']>(null);
  const [elapsed,setElapsed]=useState(0);
  const [stagedPath,setStagedPath]=useState('');
  const startedAt=useRef(0);
  const busy=Boolean(running);
  const check=async()=>{
    if(busy)return;
    setRunning('check');setError('');setCheckResult(null);setStagedPath('');setProgress(null);
    startedAt.current=Date.now();setElapsed(0);
    try{setCheckResult(await window.devspace.runAction('update-check'));}
    catch{setError('检查更新失败。请检查互联网或系统代理连接，稍后重试。当前程序不会受到影响。');}
    finally{setRunning('');}
  };
  const stage=async()=>{
    if(busy||!checkResult?.updateAvailable)return;
    setRunning('stage');setError('');setProgress(null);setStagedPath('');
    startedAt.current=Date.now();setElapsed(0);
    try{
      let prepared=await window.devspace.admin('update-stage',{});
      if(prepared?.requiresFullConfirmation){
        const reason=String(prepared.fallbackReason||'');
        if(!window.confirm('差分更新未完成，可重试并复用已校验数据块。\n'+reason+'\n是否改用完整包（'+Math.ceil(Number(prepared.fullAssetSize||0)/1048576)+' MiB）？')){
          setError('差分更新未完成，未下载完整包：'+reason);return;
        }
        prepared=await window.devspace.admin('update-stage-force-full',{});
      }
      if(typeof prepared?.stagingPath==='string'&&prepared.stagingPath){
        setStagedPath(prepared.stagingPath);
        setProgress({phase:'staged',title:'更新已准备就绪',description:'已完成下载和完整性校验',
          bytesReceived:0,bytesTotal:0,percent:null,speedBytesPerSecond:0,etaSeconds:null,updatedAt:Date.now()});
      }else if(prepared?.updateAvailable===false){
        setError('当前没有需要下载的新版本，请重新检查更新。');
      }else{setError('未能完成更新准备。请重试，现有程序尚未更改。');}
    }catch{
      setError('下载或校验未完成。请检查网络或磁盘空间，再尝试下载；当前版本不受影响。');
    }finally{setRunning('');}
  };
  const install=async()=>{
    if(busy||!stagedPath)return;
    if(!window.confirm('安装将关闭控制中心并暂时中断 MCP 连接和正在运行的任务。请确认已保存工作并安排维护时间。现在安装吗？'))return;
    setRunning('install');setError('');startedAt.current=Date.now();setElapsed(0);
    try{
      const ack=await window.devspace.startUpdateInstaller(stagedPath);
      if(ack?.started){setStagedPath('');
        setProgress({phase:'apply-started',title:'正在启动安装程序',
          description:'将打开独立安装窗口，继续显示安装进度和恢复状态',
          bytesReceived:0,bytesTotal:0,percent:null,speedBytesPerSecond:0,etaSeconds:null,updatedAt:Date.now()});
      }else{setError('未收到安装程序的启动确认，文件尚未开始替换，请重试。');}
    }catch{setError('安装程序未能启动。可稍后重试，已下载的更新文件不会主动删除。');}
    finally{setRunning('');}
  };
  useEffect(()=>{
    if(!quickCheck)return;
    onQuickCheckConsumed?.();
    void check();
  },[quickCheck]);
  useEffect(()=>{
    let live=true,waiting=false;
    const refresh=async()=>{
      if(waiting)return;
      waiting=true;
      try{
        const state=await window.devspace.getUpdateState(running==='stage'?startedAt.current-1000:0);
        if(live){setLastInstall(state.lastInstall);
          if(running==='stage'&&state.progress)setProgress(state.progress);}
      }catch{}finally{waiting=false;}
    };
    void refresh();
    const timer=window.setInterval(refresh,running==='stage'?700:10_000);
    return ()=>{live=false;window.clearInterval(timer);};
  },[running]);
  useEffect(()=>{
    if(!running)return;
    const timer=window.setInterval(()=>setElapsed(Math.floor((Date.now()-startedAt.current)/1000)),1000);
    return ()=>window.clearInterval(timer);
  },[running]);
  const percent=progress?.percent;
  const progressLabel=progress?.phase==='analyzing'?'本地分析进度'
    :progress?.phase==='reconstructing'?'变化文件准备进度'
    :progress?.phase==='blockmap-header'?'差分索引下载进度'
    :progress?.phase==='downloading'?'下载进度':'当前文件进度';
  const networkProgress=progress?.phase==='downloading'||progress?.phase==='blockmap-header';
  const formatBytes=(bytes:number)=>bytes>=1024*1024*1024?(bytes/(1024**3)).toFixed(2)+' GB'
    :bytes>=1024*1024?(bytes/(1024**2)).toFixed(1)+' MB'
      :bytes>=1024?(bytes/1024).toFixed(0)+' KB':bytes+' B';
  const duration=(seconds:number)=>seconds>=60?Math.floor(seconds/60)+' 分 '+seconds%60+' 秒':seconds+' 秒';
  const modeName=(mode:string)=>mode==='blockmap'?'智能差分（只下载缺少的部分）'
    :mode==='incremental'||mode==='incremental-chain'?'增量更新（节省流量）':'完整更新';
  const versionParts=(v:string)=>/^\d+\.\d+\.\d+$/.test(v)?v.split('.').map(Number):[0,0,0];
  const installedAhead=Boolean(checkResult&&versionParts(String(checkResult.currentVersion||''))
    .some((n,i,all)=>n!==versionParts(String(checkResult.latestVersion||''))[i]
      && all.slice(0,i).every((p,j)=>p===versionParts(String(checkResult.latestVersion||''))[j])
      && n>versionParts(String(checkResult.latestVersion||''))[i]));
  return <Panel title="软件更新" caption="简单三步：检查新版、下载并校验、确认安装。">
    {error&&<div role="alert" className="op-message op-error">{error}</div>}
    <div className="update-steps" aria-label="更新步骤">
      <span className={running==='check'||checkResult?'current':''}>1 检查版本</span>
      <span className={running==='stage'||stagedPath?'current':''}>2 下载校验</span>
      <span className={running==='install'?'current':''}>3 安装重启</span>
    </div>
    <div className="update-overview" role="status" aria-live="polite">
      <strong>{running==='check'?'正在检查是否有新版本…'
        :running==='stage'?progress?.title||'正在连接下载服务…'
        :running==='install'?progress?.title||'正在启动安装程序…'
        :stagedPath?'更新已准备就绪，等待你确认安装'
        :checkResult?.updateAvailable?'发现新版本 '+checkResult.latestVersion
        :checkResult?.sourceCheckout?'源码目录无法在线覆盖更新'
        :installedAhead?'当前版本比最新正式版更新'
        :checkResult?'当前已是最新正式版':'点击“检查更新”开始'}</strong>
      {running==='check'?<p>正在连接官方发布服务，请稍候（已等待 {duration(elapsed)}）。</p>
        :running==='stage'?<p>{progress?.description||'正在获取更新文件，期间仍可正常使用软件'} · 已用时 {duration(elapsed)}</p>
        :checkResult?<p>当前版本 {checkResult.currentVersion||'未知'} · 最新正式版 {checkResult.latestVersion||'未知'}
          {checkResult.sourceCheckout?' · 请使用发布的安装包更新'
            :checkResult.updateAvailable?' · '+modeName(String(checkResult.preferredMode||'')):' · 无需下载更新'}</p>
          :<p>检查和下载不会替换现有文件，也不会停止服务。</p>}
      {running==='stage'&&progress&&<>
        {progress.bytesTotal>0&&<div className="update-progress">
          <div className="update-progress-label"><span>{progressLabel}</span><strong>{percent===null?'计算中…':percent+'%'}</strong></div>
          <progress max={100} value={percent??0} aria-label="更新文件传输进度"/>
          <div className="update-progress-meta"><span>{formatBytes(progress.bytesReceived)} / {formatBytes(progress.bytesTotal)}</span>
            {networkProgress&&progress.speedBytesPerSecond>0&&
              <span>{formatBytes(progress.speedBytesPerSecond)}/秒
                {progress.etaSeconds!==null?' · 约剩 '+duration(progress.etaSeconds):''}</span>}</div>
        </div>}
        <small className="op-subtle">状态每秒左右刷新；下载到 100% 后还会继续校验与准备文件。</small>
      </>}
    </div>
    <ActionRow><Button disabled={busy} onClick={check}>{running==='check'?'检查中…':'检查更新'}</Button>
      <Button disabled={busy||!checkResult?.updateAvailable||checkResult?.sourceCheckout} onClick={stage}>{running==='stage'?'正在下载…':'下载并校验'}</Button>
      <Button appearance="primary" disabled={busy||!stagedPath} onClick={install}>安装更新</Button></ActionRow>
    {stagedPath&&<div className="op-message op-success">更新文件已经完整校验。点击“安装更新”后会先向你确认，不会自动重启。</div>}
    {lastInstall&&<div className={'op-message '+(lastInstall.success?'op-success':'op-error')}>
      {lastInstall.success
        ?'最近一次更新已安装 '+lastInstall.version+(lastInstall.servicesRecovered?'，服务已恢复。':'，但服务需要检查，请到“服务与桌面控制”查看。')
        :'上次安装没有完成。如系统已回退，可在维护窗口重试。'}
    </div>}
    <p className="op-subtle">安装阶段会暂时中断 MCP 连接和正在执行的任务，请在合适的时间操作。</p>
    {checkResult&&<details className="op-advanced"><summary>版本与下载详情（高级）</summary>
      <div className="review"><div>当前版本<strong>{checkResult.currentVersion}</strong></div>
        <div>最新版本<strong>{checkResult.latestVersion}</strong></div>
        <div>预计更新方式<strong>{modeName(String(checkResult.preferredMode||''))}</strong></div>
        {Number(checkResult.incrementalAssetSize)>0&&<div>增量包大小<strong>{formatBytes(Number(checkResult.incrementalAssetSize))}</strong></div>}
        <div>完整包大小<strong>{formatBytes(Number(checkResult.fullAssetSize||checkResult.assetSize||0))}</strong></div>
      </div></details>}
  </Panel>;
}
