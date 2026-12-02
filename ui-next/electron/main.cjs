'use strict';
// DevSpace Portable Next: the renderer never receives Node, a shell, file IO,
// OAuth credentials, or a generic command runner. Only the main process can
// access the existing manager and the Windows clipboard.
const { app, BrowserWindow, ipcMain, clipboard, dialog, shell, session, net, Tray, Menu, screen, nativeImage, safeStorage } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const {createClosePolicy} = require('./close-policy.cjs');
const {createPublicHealthMonitor, publicStatusFields} = require('./public-health.cjs');
const {readUpdateState} = require('./update-status.cjs');
const {createComputerUseIndicator} = require('./computer-use-indicator.cjs');
const {createModelProviderService} = require('./model-providers.cjs');
const {createAgentGroupService} = require('./agent-groups.cjs');
const {requestAgentRuntime} = require('./agent-runtime-client.cjs');

const ROOT = path.resolve(process.env.DEVSPACE_PORTABLE_ROOT || path.join(__dirname, '../..'));
const HERE = path.resolve(__dirname, '..');
// A single checked-in brand resource is shared by the taskbar, window and tray.
// Never extract an incidental icon from the legacy compatibility launcher.
const BRAND_ICON_PNG = path.join(ROOT, 'setup', 'assets', 'devspace-portable.png');
const BRAND_ICON_ICO = path.join(ROOT, 'setup', 'assets', 'devspace-portable.ico');
const MANAGER = path.join(ROOT, 'setup', 'portable-manager.cjs');
const NODE = path.join(ROOT, 'runtime', 'node', 'node.exe');
const CONFIG = path.join(ROOT, 'data', 'config');
const APPLY_PENDING = path.join(ROOT, 'data', 'run', 'ui-next-pending-apply.json');
// Match WinForms' per-user preference location, including its documented
// configuration-directory override; use only an E-drive isolated override in
// UI smoke tests. The root configuration and background services stay intact.
const closePolicy = createClosePolicy(process.env.DEVSPACE_PORTABLE_CONFIG_DIR
  ? path.resolve(process.env.DEVSPACE_PORTABLE_CONFIG_DIR) : CONFIG);
const HEALTH_TIMEOUT_MS = 2000;
const ACTIONS = new Set([
  'diagnose', 'restart-local', 'restart-tunnel', 'plugin-list',
  'continuation-list', 'memory-list', 'review-list', 'oauth-client-list', 'update-check',
]);
// Explicitly enumerate existing manager commands. The renderer can neither
// choose an arbitrary command nor access Node, shell, or a filesystem API.
const ADMIN_READ = new Set([
  'remote-agent-list','remote-ssh-list','remote-ssh-probe','remote-ssh-hostkey-inspect','remote-ssh-tunnel-status','remote-ssh-connectivity','agent-network-get','agent-network-suggest','plugin-list','continuation-list','review-list',
  'review-details','memory-list','oauth-client-list',
  'continuation-cutoff-estimate-get','log-paths','network-proxy-state',
  'dashboard-status','update-check',
]);
const ADMIN_WRITE = new Set([
  'remote-agent-create-enrollment','remote-agent-revoke','remote-agent-delete',
  'remote-ssh-save','remote-ssh-test','remote-ssh-deploy','remote-ssh-recover','remote-ssh-switch-network','remote-ssh-delete','remote-ssh-hostkey-approve','agent-network-set','agent-network-prepare',
  'remote-ssh-tunnel-start','remote-ssh-tunnel-stop',
  'plugin-install','plugin-export','plugin-enable','plugin-disable',
  'plugin-uninstall','plugin-slot-bind','plugin-slot-unbind','plugin-refresh',
  'continuation-lock','continuation-unlock','continuation-pause',
  'continuation-resume','continuation-stop','continuation-delete',
  'continuation-cutoff-estimate-set',
  'review-update','review-rollback','review-restore-safety',
  'memory-upsert','memory-delete',
  'oauth-client-create','oauth-client-rotate-secret','oauth-client-delete',
  'set-auto-continuation','set-computer-use','set-model-workflow',
  'repair-stale-proxy','restore-proxy-repair',
  'start-local','stop-local','restart-local','start-tunnel','stop-tunnel',
  'restart-tunnel','enable','disable','uninstall-tasks','install-tasks',
  'update-stage','update-launch',
]);
const ADMIN_DESTRUCTIVE = new Set([
  'remote-agent-revoke','remote-agent-delete','plugin-uninstall',
  'remote-ssh-deploy','remote-ssh-recover','remote-ssh-switch-network','remote-ssh-delete','remote-ssh-hostkey-approve','agent-network-set','agent-network-prepare',
  'remote-ssh-tunnel-start','remote-ssh-tunnel-stop',
  'continuation-stop','continuation-delete','review-rollback',
  'review-restore-safety','memory-delete','oauth-client-rotate-secret',
  'oauth-client-delete','uninstall-tasks','disable','update-launch',
  'repair-stale-proxy','restore-proxy-repair',
]);
const ADMIN_FOREIGN_SERVICE = new Set([
  'start-local','stop-local','restart-local','start-tunnel','stop-tunnel',
  'restart-tunnel','enable','disable','uninstall-tasks','install-tasks',
  'update-launch',
]);
const SECRETS = Object.freeze({
  owner: 'auth.json', ngrok: 'ngrok.yml', cloudflare: 'cloudflare.token',
});
let windowRef;
let activeOperation = false;
let currentStatus = {};
// Node's global fetch bypasses the Windows system proxy / PAC that Chromium
// and PowerShell use. On proxy-routed hosts this produced 8-second false
// "public connection uncertain" states despite healthy live MCP sessions.
// Electron net.fetch uses the active Chromium session's proxy resolver.
const publicMonitor = createPublicHealthMonitor({
  request: (url, options) => net.fetch(url, options),
});
let watchers = [];
let refreshHandle = null;
let publicRefreshHandle = null;
let closing = false;
let computerUseLeaseId = '';
let computerUseHeartbeat;
let computerUseIndicatorTimer;
let computerUseIndicator;
let shutdownStarted = false;
let selectedPluginSource = '';
let selectedPluginExport = '';
let remoteAutoRecoverTimer;
let remoteAutoRecoverBusy = false;
let trayIcon = null;
let trayTransition = false;
let closePromptOpen = false;
let allowWindowClose = false;
let trayNoticeShown = false;
const remoteLastAttempt = new Map();
const navigationSmokeMode = process.argv.includes('--devspace-ui-navigation-smoke');
const closeSmokeMode = process.argv.includes('--devspace-ui-close-smoke');
const smokeMode = process.argv.includes('--devspace-ui-smoke') || navigationSmokeMode || closeSmokeMode;
if (smokeMode) app.disableHardwareAcceleration();

function ensureRoot() {
  if (!fs.existsSync(MANAGER) || !fs.existsSync(NODE)) {
    throw new Error('无法识别完整的 DevSpace Portable 目录，未对系统执行任何操作。');
  }
}
function assertNoForeignServiceOwnership() {
  // DevSpace's Windows scheduled-task names are machine-wide. A Next UI
  // preview started from E: must never replace an active D-live installation.
  for (const task of ['DevSpace Portable MCP Server', 'DevSpace Portable Tunnel']) {
    const result = spawnSync('schtasks.exe', ['/query', '/tn', task, '/xml'], {
      windowsHide: true, encoding: 'utf8', timeout: 8000, maxBuffer: 256 * 1024,
    });
    if (result.error) throw new Error('无法核实计划任务归属，已阻止可能影响其他 DevSpace 实例的部署。');
    if (result.status !== 0) continue; // No existing task.
    const definition = String(result.stdout || '').replace(/\\/g, '/').toLowerCase();
    const sourceScripts = ROOT.replace(/\\/g, '/').replace(/\/$/, '').toLowerCase() + '/scripts/';
    if (!definition.includes(sourceScripts)) {
      throw new Error('检测到另一目录的 DevSpace 服务已安装。本开发界面不会覆盖现有计划任务；请从已部署的 Portable 目录打开 Next。');
    }
  }
}
function readJson(file, fallback = {}) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { if (e.code === 'ENOENT') return fallback; throw e; }
}
function assertCaller(event) {
  if (!windowRef || windowRef.isDestroyed() || event.sender !== windowRef.webContents)
    throw new Error('Invalid IPC sender');
  const expected = path.normalize(path.join(HERE, 'dist', 'index.html'));
  const actual = event.senderFrame?.url || '';
  if (!actual.startsWith('file:') || !actual.includes('index.html')
    || path.normalize(decodeURIComponent(new URL(actual).pathname.replace(/^\/(\w:)/, '$1'))) !== expected) {
    throw new Error('UI origin rejected');
  }
}
function register(channel, fn) {
  ipcMain.handle('ds:' + channel, async (event, ...args) => {
    assertCaller(event);
    return fn(...args);
  });
}
function runManager(action, payload, timeoutMs = 90_000) {
  ensureRoot();
  // Every write is explicit, serialized and awaited. Status updates do not
  // launch this CLI, unlike the former 1–3 second WinForms polling loop.
  return new Promise((resolve, reject) => {
    const child = spawn(NODE, [MANAGER, action], {
      cwd: ROOT, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
      env: {
        ...process.env,
        DEVSPACE_PORTABLE_ROOT: ROOT,
        DEVSPACE_NATIVE_UI_PID: String(process.pid),
        // Avoid claiming the old WinForms computer-use broker/queue lease.
        DEVSPACE_NATIVE_UI_QUEUE_WORKER: '0',
      },
    });
    let stdout = '', stderr = '';
    const limit = 5 * 1024 * 1024;
    let settled = false;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      // Report a timeout distinctly from a child process' own non-zero exit.
      // During first-run initialization a scheduled task may still be starting.
      child.kill();
    }, timeoutMs);
    child.stdout.on('data', b => {
      if (stdout.length + b.length > limit) { child.kill(); return; }
      stdout += b.toString('utf8');
    });
    child.stderr.on('data', b => {
      if (stderr.length + b.length > limit) { child.kill(); return; }
      stderr += b.toString('utf8');
    });
    child.on('error', e => { if (!settled) { settled = true; clearTimeout(timer); reject(e); } });
    child.on('close', code => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (timedOut) {
        reject(new Error(`管理操作 ${action} 等待超过 ${Math.ceil(timeoutMs / 1000)} 秒。可能仍有计划任务正在启动，请到“服务与桌面控制”和“日志与诊断”检查状态，再决定是否重试；不会自动覆盖现有实例。`));
        return;
      }
      if (code !== 0) {
        // Never pass potentially credential-bearing stdout/stderr to the renderer.
        if(action==='agent-network-prepare'){
          const reason=stderr.match(/DEVSPACE_AGENT_NETWORK_SAFE_CODE=([A-Z_]+)/)?.[1]||'UNKNOWN';
          const hints={
            INVALID_SSH_HOST:'服务器地址无效，请填写正确的 SSH IP 或主机名。',
            INVALID_SSH_PORT:'SSH 端口无效，请填写 1–65535。',
            AMBIGUOUS_INTERFACE:'有多张网卡匹配服务器路由，无法唯一确定 Agent 入口地址。',
            NO_LOCAL_ROUTE:'无法确定服务器可访问的本机局域网 IP，请检查网卡及路由。',
            BINDING_LIMIT:'最多支持同时监听 8 个明确指定的局域网地址，请检查旧地址配置。',
            PORT_CONFLICT:'局域网 Agent 端口与本地 MCP 端口冲突，请调整配置。',
            CONFIG_PERMISSION:'写入局域网 Agent 配置被 Windows 权限拒绝。',
            UNKNOWN:'局域网 Agent 入口准备失败，请查看 DevSpace 诊断日志。',
          };
          reject(new Error('AGENT_NETWORK_'+reason+': '+(hints[reason]||hints.UNKNOWN)));
          return;
        }
        if(action.startsWith('remote-ssh-')){
          const match=stderr.match(/DEVSPACE_SSH_SAFE_CODE=([A-Z_]+)/);
          const reason=match?.[1]||'UNKNOWN';
          const hints={
            HOST_KEY_CHANGED:'远程 SSH 主机指纹与原记录不同。请核验新指纹并明确确认信任后重试；仅修改密码无法绕过主机身份校验。',
            AUTH_FAILED:'SSH 登录认证失败。请核对新密码、用户名或私钥；保存 SSH 凭据不等于验证成功。',
            SSH_TIMEOUT:'SSH 连接超时。请检查服务器地址、端口、VPN 与网络。',
            SSH_REFUSED:'SSH 连接被拒绝或无法访问。请检查远端 SSH 服务、端口映射与防火墙。',
            PASSWORD_HELPER:'SSH 密码辅助程序或 Windows 加密凭据不可用。',
            SSH_KEY_INVALID:'SSH 私钥路径无效或文件不存在，请选择有效的 Windows 私钥文件。',
            INSTALL_ROOT_INVALID:'SSH 登录已建立，但远端 Agent 安装目录不存在、不可写或不适合当前账号。请检查安装目录；H200 的 ht_qh_1 账号不能直接使用 /home/ubuntu/workspace。',
            STATE_NOT_FOUND:'已能执行 SSH，但没有找到与此 Agent ID 相符的状态目录。不会覆盖其他 Agent，请核对安装目录。',
            RECOVERY_IN_PROGRESS:'当前 Agent 已有恢复事务运行，请勿重复启动；后台将继续完成已开始的恢复。',
            AGENT_CONFIG_ROLLBACK_FAILED:'远端配置回退未能核验；已保留迁移记录和替代隧道。下次恢复将重新核验真实 Agent 配置，不会重新登记。',
            CONTROLLER_UNREACHABLE:'远端 Agent WebSocket 路由未通过验证。已有 Agent 的恢复操作会尝试已授权 SSH 回连路径；仍无法连接时不会盲目重装。请核对 Agent 网关或 SSH 转发权限。',
            INSTALL_FAILED:'SSH 登录正常，但远端 Agent 安装程序执行失败。请检查安装目录权限、依赖及远端安装日志。',
            REVERSE_FORWARD_UNAVAILABLE:'SSH 登录可能正常，但远端端口转发未建立。请检查 sshd 的 AllowTcpForwarding、GatewayPorts 与远端端口占用；隧道必须仅监听 127.0.0.1。',
            HEARTBEAT_MISSING:'SSH 操作完成，但新 Agent 尚未向控制端报告有效心跳。请检查远端运行日志。',
            REMOTE_RESTART_FAILED:'已匹配 Agent 身份，但无法安全完成进程重启。请检查远端权限与状态日志。',
            UNKNOWN:'SSH 管理操作未完成。请检查本机诊断日志，或先使用 SSH 连接测试。',
          };
          reject(new Error('SSH_'+reason+': '+(hints[reason]||hints.UNKNOWN)));
          return;
        }
        reject(new Error(`管理操作 ${action} 失败（退出码 ${code}），请到诊断页查看安全日志。`));
        return;
      }
      try { resolve(JSON.parse(stdout)); }
      catch { resolve({ ok: true, message: stdout.trim().slice(0, 2000) }); }
    });
    child.stdin.end(payload === undefined ? '' : JSON.stringify(payload));
  });
}
async function operation(fn) {
  if (activeOperation) throw new Error('另一项配置或部署任务尚未结束。');
  activeOperation = true;
  try { return await fn(); } finally { activeOperation = false; }
}
async function publicConnectivity(publicUrl, provider, verifyPublic = false) {
  return publicMonitor.check(publicUrl, provider, verifyPublic);
}
async function lightweightStatus({verifyPublic = false} = {}) {
  const configuration = readJson(path.join(CONFIG, 'config.json'));
  const deployment = readJson(path.join(CONFIG, 'deployment.json'));
  const port = Number(configuration.port || 7676);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS);
  let localHealthy = false;
  // An unrelated Portable checkout can use the same loopback port. A 200
  // response alone must not paint *this* installation green.
  let ownerPid = 0;
  try {
    ownerPid = Number(fs.readFileSync(path.join(ROOT, 'data', 'run', 'devspace.pid'), 'utf8').trim());
    if (!Number.isSafeInteger(ownerPid) || ownerPid <= 0) ownerPid = 0;
    if (ownerPid) process.kill(ownerPid, 0);
  } catch { ownerPid = 0; }
  try {
    const response = await fetch(`http://127.0.0.1:${port}/.well-known/oauth-authorization-server`, {
      signal: controller.signal, cache: 'no-store',
    });
    localHealthy = ownerPid > 0 && response.status === 200;
  } catch {} finally { clearTimeout(timer); }
  const provider = deployment.localOnly ? 'local' : deployment.tunnelProvider || 'local';
  const publicUrl = deployment.localOnly ? '' : configuration.publicBaseUrl || '';
  const publicState = await publicConnectivity(publicUrl, provider, verifyPublic);
  return {
    localHealthy, port, localUrl: `http://127.0.0.1:${port}/mcp`,
    provider, publicUrl,
    ...publicStatusFields(publicState),
    configured: fs.existsSync(path.join(CONFIG, 'auth.json')) && fs.existsSync(path.join(CONFIG, 'config.json')),
    checkedAt: Date.now(),
  };
}
async function publishStatus(verifyPublic = false) {
  if (closing) return;
  const next = await lightweightStatus({verifyPublic});
  // Local-only refreshes and window-driven public checks may finish out of
  // order. Always publish the monitor's LATEST evidence for this exact URL.
  const live = publicMonitor.snapshot();
  const fingerprint = next.provider === 'local' ? ''
    : `${next.provider}|${String(next.publicUrl).replace(/\/$/, '')}`;
  if (live.fingerprint === fingerprint) Object.assign(next, publicStatusFields(live));
  // A configuration change while an old probe was awaiting the network must
  // not re-publish the previous provider/hostname.
  const deployment = readJson(path.join(CONFIG, 'deployment.json'));
  const configuration = readJson(path.join(CONFIG, 'config.json'));
  const activeProvider = deployment.localOnly ? 'local' : deployment.tunnelProvider || 'local';
  const activeUrl = deployment.localOnly ? '' : configuration.publicBaseUrl || '';
  if (next.provider !== activeProvider || next.publicUrl !== activeUrl) return currentStatus;
  currentStatus = next;
  if (!windowRef?.isDestroyed()) windowRef.webContents.send('ds:status', currentStatus);
  return currentStatus;
}
function broadcastProgress(phase, message, step, total) {
  if (!windowRef?.isDestroyed()) windowRef.webContents.send('ds:progress', {phase, message, step, total});
}
function validateSettings(input) {
  if (!input || typeof input !== 'object') throw new Error('Invalid configuration');
  if (!['local', 'ngrok', 'cloudflare'].includes(input.provider)) throw new Error('Unknown connection mode');
  const port = Number(input.port);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('端口必须介于 1024 和 65535。');
  const fileScopeMode = input.fileScopeMode === undefined
    ? (input.allowAllFixedDrives === true ? 'all' : 'selected') : input.fileScopeMode;
  if (!['selected','all'].includes(fileScopeMode)) throw new Error('请选择有效的文件访问范围。');
  if (!Array.isArray(input.allowedRoots) || (fileScopeMode === 'selected' && !input.allowedRoots.length)
    || input.allowedRoots.length > 24
    || input.allowedRoots.some(p => typeof p !== 'string' || !path.isAbsolute(p) || p.length > 1024)) {
    throw new Error('仅限工作目录模式必须选择至少一个有效目录。');
  }
  if (!input.permissions || !['workspace','full-access','custom'].includes(input.permissions.profile)) {
    throw new Error('访问权限预设无效。');
  }
  if (input.provider !== 'local') {
    const url = new URL(String(input.publicBaseUrl || ''));
    if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
      throw new Error('公网地址必须是 HTTPS 域名的根地址（不要填写 /mcp）。');
    }
  }
  const operationMode = ['standard','full','custom'].includes(input.operationMode)
    ? input.operationMode : 'custom';
  const operationKeys = [
    'allowArbitraryCommands','allowShellMutation','allowNetworkAccess',
    'allowCredentialAccess','allowComputerUse','allowInteractiveProcesses',
    'allowPersistentProcesses',
  ];
  const standardized = {
    allowArbitraryCommands:false,allowShellMutation:false,allowNetworkAccess:true,
    allowCredentialAccess:false,allowComputerUse:false,
    allowInteractiveProcesses:true,allowPersistentProcesses:true,
  };
  const operationFlags = Object.fromEntries(operationKeys.map(key=>[
    key,operationMode==='standard'?standardized[key]:
      operationMode==='full'?true:input.permissions[key]===true,
  ]));
  return {
    localOnly: input.provider === 'local',
    tunnelProvider: input.provider === 'local' ? 'ngrok' : input.provider,
    publicBaseUrl: input.provider === 'local' ? '' : input.publicBaseUrl,
    allowedRoots: input.allowedRoots, port, toolMode: input.toolMode || 'codex',
    fileScopeMode,
    operationMode,
    allowAllFixedDrives: fileScopeMode === 'all',
    // Save a *single* effective policy. Never allow the Manager's legacy
    // full-access/workspace presets to silently change the file scope.
    permissions: {
      ...operationFlags,
      profile:'custom',
      allowExternalPaths:fileScopeMode === 'all',
    },
    ...(['ownerToken','ngrokToken','cloudflareToken'].reduce((out, key) => {
      if (typeof input[key] === 'string' && input[key].trim()) out[key] = input[key].trim();
      return out;
    }, {})),
    ngrokProxyUrl: input.ngrokProxyUrl || '',
  };
}
function secret(kind) {
  if (!Object.hasOwn(SECRETS, kind)) throw new Error('Unknown secret type');
  const file = path.join(CONFIG, SECRETS[kind]);
  if (kind === 'owner') return String(readJson(file).ownerToken || '');
  if (kind === 'cloudflare') return fs.readFileSync(file, 'utf8').trim();
  const match = fs.readFileSync(file, 'utf8').match(/^\s*authtoken:\s*(["']?)([^"'\r\n]+)\1\s*$/m);
  return match ? match[2].trim() : '';
}
function installHandlers() {
  // Model credentials remain in Electron's main process, encrypted with
  // Windows DPAPI via safeStorage. Never expose decrypted keys to the UI.
  const modelProviders = createModelProviderService({
    root:ROOT,cryptoService:safeStorage,
    // Cloud provider requests must follow the same Windows proxy/PAC behavior
    // as the existing public MCP health checker.
    fetchImpl:(url,options)=>net.fetch(url,options),
  });
  register('modelProvidersList',()=>modelProviders.list());
  register('modelProvidersSave',payload=>operation(()=>modelProviders.save(payload)));
  register('modelProvidersSetAllowed',(id,enabled)=>operation(()=>modelProviders.setAllowed(id,enabled)));
  register('modelProvidersDelete',id=>operation(()=>modelProviders.remove(id)));
  register('modelProvidersDiscover',id=>modelProviders.discover(id));
  register('modelProvidersProbe',(id,tools,reasoning)=>modelProviders.probe(id,{tools:tools===true,reasoning:reasoning===true&&tools!==true}));
  register('modelProvidersStats',id=>modelProviders.stats(id));
  register('modelProvidersClearStats',(id,model)=>modelProviders.clearStats(id,model));
  const groups=createAgentGroupService(ROOT,()=>modelProviders.list());
  register('agentGroupsList',()=>groups.list());
  register('agentGroupsSave',input=>operation(()=>groups.save(input)));
  register('agentGroupsDelete',id=>operation(()=>groups.remove(id)));
  register('agentRuntime',async(action,payload={})=>{
    // Navigation smoke runs without a live Portable service or credentials.
    if (navigationSmokeMode) {
      if (action === 'list') return [];
      if (action === 'routing-settings') return {mode:'auto', defaultWorkerId:null};
      throw new Error('Unexpected Agent Runtime navigation smoke action: ' + action);
    }
    const config=readJson(path.join(CONFIG,'config.json'));
    return requestAgentRuntime({root:ROOT,config,fetch:(url,init)=>net.fetch(url,init),action,payload});
  });
  register('initialize', async () => ({
    config: await runManager('show-config'), status: await publishStatus(),
    root: ROOT, applyPending: fs.existsSync(APPLY_PENDING),
  }));
  register('getConfig', () => runManager('show-config'));
  // Explicit renderer refreshes verify the public MCP endpoint. The frequent
  // 20-second status pushes stay local; a separate 60-second main-process
  // background verification keeps evidence fresh while the window is hidden.
  register('getStatus', () => publishStatus(true));
  // Pollable while runManager('update-stage') is busy. The updater already
  // persists progress; do not start any extra background downloads.
  register('getUpdateState', since => readUpdateState(ROOT, since));
  register('startUpdateInstaller', stagingPath => operation(async () => {
    assertNoForeignServiceOwnership();
    if (typeof stagingPath !== 'string' || !stagingPath) throw new Error('没有已校验的更新文件。');
    const stage = path.resolve(stagingPath);
    const prefix = path.resolve(ROOT, '.update-staging') + path.sep;
    if (!stage.toLowerCase().startsWith(prefix.toLowerCase()) ||
      !fs.existsSync(path.join(stage,'stage-info.json')) ||
      !fs.existsSync(path.join(stage,'portable-updater.ps1')))
      throw new Error('更新文件不存在或校验记录已失效，请重新下载。');
    const exe = path.join(ROOT,'Update.exe');
    if (!fs.existsSync(exe)) throw new Error('独立更新程序缺失，请重新安装完整发行版。');
    await new Promise((resolve,reject) => {
      const child = spawn(exe,['--resume-staged',stage,'--parent-ui',String(process.pid)],{
        cwd:ROOT,windowsHide:false,detached:true,stdio:'ignore',
      });
      child.once('error',reject);
      child.once('spawn',()=>{child.unref();resolve();});
    });
    setTimeout(()=>app.quit(),1600);
    return {started:true};
  }));
  register('getClosePreference', () => Promise.resolve(closePolicy.get()));
  register('setClosePreference', value => {
    if (!['','minimize-tray','exit-ui'].includes(value)) {
      throw new Error('不支持的关闭窗口行为。');
    }
    return {choice:closePolicy.save(value)};
  });
  register('resetClosePreference', () => {
    closePolicy.save('');
    return {remembered:false};
  });
  register('chooseClose', async (choice, remember = false) => {
    if (!closePromptOpen || !['minimize-tray','exit-ui','cancel'].includes(choice)) {
      throw new Error('没有待确认的关闭窗口操作。');
    }
    closePromptOpen = false;
    if (choice === 'cancel') return {action:'cancel'};
    if (remember === true) closePolicy.save(choice);
    if (choice === 'minimize-tray') {
      await minimizeToTray();
      return {action:'minimize-tray'};
    }
    requestUiExit();
    return {action:'exit-ui'};
  });
  register('save', input => operation(async () => {
    const checked = validateSettings(input);
    broadcastProgress('save', '正在检查并保存配置', 1, 4);
    const outcome = await runManager('configure', checked, 300_000);
    // Keep the save-versus-apply state across window restarts. Only the
    // existing manager can apply configuration to the running service.
    fs.mkdirSync(path.dirname(APPLY_PENDING), {recursive:true});
    fs.writeFileSync(APPLY_PENDING, JSON.stringify({version:1, savedAt:Date.now()}), {flag:'w',mode:0o600});
    await publishStatus();
    // configure may return a newly generated Owner Token; it MUST NOT be
    // forwarded to the renderer. The main process alone can copy it later.
    return {mcpUrl: outcome.mcpUrl, generatedOwnerToken: Boolean(outcome.generatedOwnerToken)};
  }));
  register('deploy', provider => operation(async () => {
    if (!['local', 'ngrok', 'cloudflare'].includes(provider)) throw new Error('Invalid provider');
    assertNoForeignServiceOwnership();
    broadcastProgress('tasks', '注册本地 MCP 服务', 2, 4);
    await runManager('install-tasks', undefined, 240_000);
    if (provider === 'local') {
      broadcastProgress('local', '仅启动本地 MCP，不启动公网隧道', 3, 4);
      await runManager('stop-tunnel', undefined, 90_000);
      // A mere start-local would leave a healthy *old* process running with
      // stale permissions or OAuth settings after configuration changes.
      await runManager('restart-local', undefined, 300_000);
    } else {
      broadcastProgress('start', '启动 MCP 与公网隧道', 3, 4);
      await runManager('restart-local', undefined, 300_000);
      await runManager('restart-tunnel', undefined, 180_000);
    }
    const result = await publishStatus();
    if (!result.localHealthy) throw new Error('服务已启动，但本地 OAuth 健康检查未通过。');
    try { fs.unlinkSync(APPLY_PENDING); } catch(e) { if(e.code!=='ENOENT') throw e; }
    broadcastProgress('complete', '部署成功，本地服务可用', 4, 4);
  }));
  register('copySecret', kind => {
    const value = secret(kind);
    if (!value) throw new Error('此 Token 尚未配置。');
    clipboard.writeText(value);
    return {copied: true};
  });
  register('copyUrl', kind => {
    if (kind !== 'local' && kind !== 'public') throw new Error('Unknown MCP URL kind');
    const cfg = readJson(path.join(CONFIG, 'config.json'));
    const d = readJson(path.join(CONFIG, 'deployment.json'));
    const port = Number(cfg.port || 7676);
    const value = kind === 'local' ? `http://127.0.0.1:${port}/mcp`
      : !d.localOnly && cfg.publicBaseUrl ? String(cfg.publicBaseUrl).replace(/\/$/, '') + '/mcp' : '';
    if (!value) throw new Error('公网地址尚未配置。');
    clipboard.writeText(value);
    return {copied: true};
  });
  register('pickPlugin', async () => {
    const result = await dialog.showOpenDialog(windowRef, {
      title: '选择 DevSpace 插件包',properties:['openFile'],
      filters:[{name:'插件 ZIP 或 manifest.json',extensions:['zip','json']}],
    });
    selectedPluginSource=result.canceled?'':String(result.filePaths[0]||'');
    return selectedPluginSource||null;
  });
  register('pickExport', async suggestedName => {
    const safe = String(suggestedName || 'devspace-plugin.zip')
      .replace(/[^a-zA-Z0-9._-]/g,'_').slice(0,120);
    const result = await dialog.showSaveDialog(windowRef, {
      title:'导出插件包',defaultPath:safe,filters:[{name:'ZIP',extensions:['zip']}],
    });
    selectedPluginExport=result.canceled?'':String(result.filePath||'');
    return selectedPluginExport||null;
  });
  register('copyValue', value => {
    if (typeof value !== 'string' || value.length > 20_000) throw new Error('无效的复制内容。');
    clipboard.writeText(value);
    return {copied:true};
  });
  register('admin', async (action, payload, confirmed = false) => {
    if (!ADMIN_READ.has(action) && !ADMIN_WRITE.has(action)) throw new Error('此管理操作不在授权列表内。');
    if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new Error('无效的管理操作参数。');
    }
    const serializedPayload = JSON.stringify(payload);
    if (!serializedPayload || serializedPayload.length > 64 * 1024) throw new Error('管理操作参数过大。');
    if (ADMIN_DESTRUCTIVE.has(action) && confirmed !== true) throw new Error('此操作需要明确确认。');
    if (ADMIN_FOREIGN_SERVICE.has(action)) assertNoForeignServiceOwnership();
    if (action === 'set-computer-use' && payload.enabled === true) {
      const deployment = readJson(path.join(CONFIG, 'deployment.json'));
      if (!deployment.permissions?.allowComputerUse) {
        throw new Error('请先在权限页允许 Computer Use 并应用设置。');
      }
    }
    if (action === 'plugin-install') {
      if (!selectedPluginSource || payload.sourcePath !== selectedPluginSource
        || !fs.existsSync(payload.sourcePath)
        || !['.zip','.json'].includes(path.extname(payload.sourcePath).toLowerCase())) {
        throw new Error('请选择有效的插件包。');
      }
      selectedPluginSource='';
    }
    if (action === 'plugin-export') {
      if (!selectedPluginExport || payload.destinationPath !== selectedPluginExport ||
        path.extname(payload.destinationPath).toLowerCase() !== '.zip') {
        throw new Error('请选择有效的 ZIP 导出目标。');
      }
      selectedPluginExport='';
    }
    if (action === 'update-launch') {
      if (typeof payload.stagingPath !== 'string') throw new Error('必须选择已校验的更新暂存目录。');
      payload = {stagingPath: payload.stagingPath, uiPid: process.pid};
    }
    const exec = async () => {
      const response = await runManager(action, payload,
        action === 'update-stage' ? 4_200_000 : ['remote-ssh-recover','remote-ssh-tunnel-start','remote-ssh-switch-network'].includes(action) ? 420_000 : ADMIN_WRITE.has(action) ? 180_000 : 60_000);
      if (action === 'oauth-client-create' || action === 'oauth-client-rotate-secret') {
        // Newly issued secrets are visible only once; copy in Main and never
        // serialize the plaintext into React state or renderer DevTools.
        const secret = String(response?.clientSecret || '');
        if (secret) clipboard.writeText(secret);
        return {...response,clientSecret:undefined,secretCopied:Boolean(secret)};
      }
      if (action === 'set-computer-use') {
        if (payload.enabled===true) await ensureComputerUseLease();
        else { computerUseLeaseId=''; computerUseIndicator?.hide(); }
      }
      if (action === 'update-launch' && response?.acknowledged === true) {
        // The detached updater owns the transaction after its launch ACK.
        // Give the renderer one second to display the handoff message, then
        // release the UI executable so Windows can replace program files.
        setTimeout(() => app.quit(), 1200);
      }
      return response;
    };
    if (ADMIN_WRITE.has(action)) return operation(exec);
    return exec();
  });
  register('chooseFolder', async () => {
    const result = await dialog.showOpenDialog(windowRef, {properties: ['openDirectory'], title: '选择允许 DevSpace 访问的工作目录'});
    return result.canceled ? null : result.filePaths[0] || null;
  });
  register('runAction', action => {
    if (!ACTIONS.has(action)) throw new Error('Action not allowed');
    if (action === 'restart-local' || action === 'restart-tunnel') assertNoForeignServiceOwnership();
    if (action === 'restart-tunnel' && readJson(path.join(CONFIG, 'deployment.json')).localOnly) {
      throw new Error('当前为仅本机模式，需先配置公网连接。');
    }
    return action === 'restart-local' || action === 'restart-tunnel'
      ? operation(() => runManager(action, undefined, 180_000))
      : runManager(action, undefined, 35_000);
  });
}
async function ensureComputerUseLease() {
  if (computerUseLeaseId) {
    const lease = await runManager('ui-heartbeat',{leaseId:computerUseLeaseId},20_000);
    computerUseLeaseId=String(lease.leaseId||computerUseLeaseId);
    return lease;
  }
  const lease=await runManager('ui-open',undefined,20_000);
  computerUseLeaseId=String(lease.leaseId||'');
  if(!computerUseLeaseId)throw new Error('本地桌面控制服务未返回有效租约。');
  return lease;
}
async function recoverOfflineAgents() {
  // Former WinForms performed this while its window was running. The new UI
  // preserves the opt-in per-profile policy, but only for this installation's
  // healthy service; an E-drive preview cannot act on D-live Agents.
  if (smokeMode || closing || remoteAutoRecoverBusy || activeOperation
    || currentStatus.localHealthy !== true
    || !fs.existsSync(path.join(ROOT,"data","remote-agent-ssh-profiles.json"))) return;
  try { assertNoForeignServiceOwnership(); } catch { return; }
  remoteAutoRecoverBusy = true;
  try {
    // If the UI was closed or the machine rebooted, relaunch configured SSH
    // supervisors before attempting to restart an existing remote Agent.
    await runManager('remote-ssh-tunnel-reconcile',{},20_000).catch(()=>{});
    const stored = await runManager('remote-ssh-list', {}, 20_000);
    const profiles = Array.isArray(stored.profiles) ? stored.profiles : [];
    if (!profiles.some(p=>p.autoRecover)) return;
    const status = await runManager('remote-agent-list', {}, 30_000);
    for (const agent of status.agents || []) {
      if (closing || activeOperation) break;
      if (String(agent.status||'').toLowerCase() !== 'offline' || !agent.id) continue;
      const profile=profiles.find(p=>p.autoRecover && (
        p.key===agent.id || p.key===('name:'+String(agent.name||''))));
      if (!profile) continue;
      const now=Date.now(), last=remoteLastAttempt.get(agent.id)||0;
      if (now-last < 120_000) continue;
      remoteLastAttempt.set(agent.id,now);
      // Recover an existing verified state only. Never auto-enroll a new
      // identity or kill other users' Python/Agent processes in the background.
      try {
        await runManager('remote-ssh-recover',{
          key:profile.key,agentId:agent.id,
          installRoot:agent.installRoot||'',
          writableRoots:agent.writableRoots||agent.allowedRoots||[],
        },420_000);
      } catch {
        // Manual SSH management exposes the failed state; automatic recovery
        // must neither silently reinstall nor leak SSH diagnostics to React.
      }
    }
  } catch {} finally { remoteAutoRecoverBusy = false; }
}
function createWindow() {
  const main = new BrowserWindow({
    width: 1220, height: 820, minWidth: 860, minHeight: 640,
    backgroundColor: '#f7f8fb', title: 'DevSpace Portable Next',
    show: false, autoHideMenuBar: true,
    icon: BRAND_ICON_ICO,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false, contextIsolation: true, sandbox: true,
      webSecurity: true, webviewTag: false, spellcheck: false,
    },
  });
  windowRef = main;
  main.on('close', event => {
    if (allowWindowClose || closing || shutdownStarted || (smokeMode && !closeSmokeMode)) return;
    event.preventDefault();
    if (closePromptOpen || trayTransition) return;
    const choice = closePolicy.get();
    if (choice === 'minimize-tray') {
      minimizeToTray().catch(error => dialog.showErrorBox('无法最小化到托盘', error.message));
    } else if (choice === 'exit-ui') {
      requestUiExit();
    } else {
      closePromptOpen = true;
      main.webContents.send('ds:requestCloseChoice');
    }
  });
  if (!smokeMode) main.once('ready-to-show', () => main.show());
  main.webContents.setWindowOpenHandler(() => ({action: 'deny'}));
  main.webContents.on('will-navigate', e => e.preventDefault());
  main.loadFile(path.join(HERE, 'dist', 'index.html'));
  return main;
}
function requestUiExit() {
  allowWindowClose = true;
  app.quit(); // Existing before-quit handler releases only this UI lease.
}
function restoreFromTray() {
  if (!windowRef || windowRef.isDestroyed() || closing) return;
  windowRef.show();
  if (windowRef.isMinimized()) windowRef.restore();
  windowRef.focus();
  if (trayIcon) trayIcon.setToolTip('DevSpace Portable');
}
async function minimizeToTray() {
  if (trayTransition || closing || !windowRef || windowRef.isDestroyed()) return;
  trayTransition = true;
  try {
    if (!trayIcon) {
      // Keep the multi-resolution brand icon instead of Windows' small
      // generic launcher bitmap (which was visibly blurry at 16x16).
      let icon = nativeImage.createFromPath(BRAND_ICON_ICO);
      if (icon.isEmpty()) icon = nativeImage.createFromPath(BRAND_ICON_PNG);
      if (icon.isEmpty()) throw new Error('无法加载托盘图标。');
      trayIcon = new Tray(icon);
      trayIcon.setToolTip('DevSpace Portable');
      trayIcon.on('double-click', restoreFromTray);
      trayIcon.on('click', restoreFromTray);
      trayIcon.setContextMenu(Menu.buildFromTemplate([
        {label:'打开控制中心',click:restoreFromTray},
        {label:'下次关闭时询问',click:()=>{
          try { closePolicy.save(''); }
          catch(error) { dialog.showErrorBox('无法重置关闭偏好',error.message); }
        }},
        {type:'separator'},
        {label:'退出控制中心',click:requestUiExit},
      ]));
    }
    // Do not tear down the Electron main process or its UI/Computer Use lease
    // when just hiding the window. MCP and public tunnel are unchanged.
    windowRef.hide();
    if (!trayNoticeShown) {
      trayNoticeShown = true;
      try {
        trayIcon.displayBalloon?.({
          iconType:'info',title:'DevSpace Portable',
          content:'控制中心已最小化到系统托盘，后台服务和本地桌面租约保持运行。',
          noSound:true,
        });
      } catch {} // Notification policies must not turn successful tray hiding into an error.
    }
  } finally {
    trayTransition = false;
  }
}
app.whenReady().then(() => {
  try {
    ensureRoot();
    app.on('web-contents-created', (_e, contents) => {
      contents.session.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
    });
    installHandlers();
    const activeWindow = createWindow();
    if (smokeMode) {
      const watchdog = setTimeout(() => {
        process.stdout.write(JSON.stringify({smoke: false, reason: 'renderer did not load in time'}) + '\n');
        app.exit(2);
      }, navigationSmokeMode ? 75_000 : 20_000);
      activeWindow.webContents.once('did-finish-load', async () => {
        try {
          // Wait for the initial read-only configuration IPC to complete.
          // Otherwise quitting the test window races an in-flight handler.
          for (let attempt = 0; attempt < 35; attempt++) {
            const ready = await activeWindow.webContents.executeJavaScript(
              '!!document.querySelector(".desktop") || !!document.querySelector(".alert.error")',
            );
            if (ready) break;
            await new Promise(resolve => setTimeout(resolve, 200));
          }
          const view = await activeWindow.webContents.executeJavaScript(
            '({ title: document.title, bridge: !!window.devspace, hasRoot: !!document.querySelector(".desktop"), mainText: document.body.innerText.slice(0, 150) })',
          );
          if (closeSmokeMode && view.bridge && view.hasRoot) {
            if (closePolicy.get() !== '') throw new Error('Close smoke requires an isolated unconfigured preference.');
            activeWindow.close();
            await new Promise(resolve => setTimeout(resolve, 170));
            const closeDialog = await activeWindow.webContents.executeJavaScript(
              '!!document.querySelector("[role=dialog].close-dialog")');
            await activeWindow.webContents.executeJavaScript(
              'document.querySelector(".close-dialog-footer button")?.click()');
            await new Promise(resolve => setTimeout(resolve, 120));
            const cancelKeptWindow = !activeWindow.isDestroyed()
              && !await activeWindow.webContents.executeJavaScript('!!document.querySelector(".close-dialog")');
            activeWindow.close();
            await new Promise(resolve => setTimeout(resolve, 150));
            await activeWindow.webContents.executeJavaScript(
              'document.querySelector(".close-dialog input[type=checkbox]")?.click()');
            await new Promise(resolve => setTimeout(resolve, 90));
            await activeWindow.webContents.executeJavaScript(
              'document.querySelector(".close-dialog .close-to-tray")?.click()');
            for (let i=0; i<35 && (!trayIcon || trayTransition); i++) {
              await new Promise(resolve => setTimeout(resolve, 180));
            }
            const result = {smoke:Boolean(closeDialog && cancelKeptWindow && trayIcon
              && !activeWindow.isDestroyed() && !activeWindow.isVisible()
              && closePolicy.get()==='minimize-tray'),
              closeDialog,cancelKeptWindow,minimizedToTray:Boolean(trayIcon
                && !activeWindow.isDestroyed() && !activeWindow.isVisible()),
              remembered:closePolicy.get()==='minimize-tray'};
            if (trayIcon) {trayIcon.destroy(); trayIcon=null;}
            clearTimeout(watchdog);
            process.stdout.write(JSON.stringify(result)+'\n');
            app.exit(result.smoke ? 0 : 6);
            return;
          }
          if (navigationSmokeMode && view.bridge && view.hasRoot) {
            const coverage = [];
            const pageIds = ['home','agents','models','agent-runtime','extensions','tasks',
              'sessions','memories','oauth','services','diagnose','settings'];
            for (const pageId of pageIds) {
              const clicked = await activeWindow.webContents.executeJavaScript(`(() => {
                const button = [...document.querySelectorAll('.sidebar .nav')]
                  .find(item => item.getAttribute('data-page') === ${JSON.stringify(pageId)});
                if (!button) return false;
                button.click(); return true;
              })()`);
              await new Promise(resolve => setTimeout(resolve, 150));
              const rendered = await activeWindow.webContents.executeJavaScript(
                `({ heading: document.querySelector('.topbar h1')?.textContent || '',
                    hasPanel: !!document.querySelector('.page-body .panel, .page-body .hero'),
                    hasUpdateCheck: !![...document.querySelectorAll('.page-body button')]
                      .find(x => x.textContent.trim() === '检查更新'),
                    hasClosePreferenceReset: !![...document.querySelectorAll('.page-body button')]
                      .find(x => x.textContent.trim() === '恢复每次关闭时询问'),
                    legacyLaunch: !![...document.querySelectorAll('button')].find(x => /打开旧版|旧版控制中心/.test(x.textContent)),
                    error: document.querySelector('.alert.error')?.textContent || '' })`,
              );
              if (pageId==='models'||pageId==='agent-runtime') {
                const label=pageId==='models'?'创建 / 管理模型组':'新建任务';
                const title=pageId==='models'?'模型组管理':'新建 Agent 任务';
                const before=await activeWindow.webContents.executeJavaScript(`(() => {
                  const visible=e=>e&&e.getBoundingClientRect().width>0&&e.getBoundingClientRect().height>0;
                  if([...document.querySelectorAll('[role=dialog]')].some(visible))return {ok:false,reason:'dialog already visible'};
                  const root=document.querySelector('.page-body');
                  if(!root||root.textContent.includes(${JSON.stringify(title)}))return {ok:false,reason:'inline editor'};
                  const btn=[...root.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(label)});
                  if(!btn)return {ok:false,reason:'missing trigger'};
                  if(btn.disabled)return {ok:false,reason:'disabled trigger'};
                  btn.click();return {ok:true};
                })()`);
                await new Promise(resolve=>setTimeout(resolve,350));
                const opened=before.ok&&await activeWindow.webContents.executeJavaScript(`(() => {
                  const dialog=[...document.querySelectorAll('[role=dialog]')].find(e=>e.getBoundingClientRect().width>0&&e.getBoundingClientRect().height>0&&e.textContent.includes(${JSON.stringify(title)}));
                  if(!dialog)return {ok:false,reason:'missing visible dialog'};
                  const btn=[...dialog.querySelectorAll('button')].find(b=>['返回','取消'].includes(b.textContent.trim()));
                  if(!btn)return {ok:false,reason:'missing close'};btn.click();return {ok:true};
                })()`);
                await new Promise(resolve=>setTimeout(resolve,350));
                const closed=await activeWindow.webContents.executeJavaScript(`![...document.querySelectorAll('[role=dialog]')].some(e=>e.getBoundingClientRect().width>0&&e.getBoundingClientRect().height>0&&e.textContent.includes(${JSON.stringify(title)}))`);
                rendered.dialogFlow=Boolean(before.ok&&opened?.ok&&closed);
                if(!rendered.dialogFlow)rendered.dialogDiagnostic={before,opened,closed};
              }
              coverage.push({page:pageId, clicked, ...rendered});
            }
            // The overview is deliberately read-only: no second set of service
            // or configuration actions should be rendered on the home page.
            await activeWindow.webContents.executeJavaScript(
              'document.querySelector(\x27.sidebar [data-page="home"]\x27)?.click()',
            );
            await new Promise(resolve => setTimeout(resolve, 130));
            const homeHasNoDuplicateActions = await activeWindow.webContents.executeJavaScript(`(() => {
              const names=[...document.querySelectorAll('.page-body button')]
                .map(button=>button.textContent.trim());
              return !names.some(name=>['保存配置','应用并重启','重启本地 MCP',
                '重启公网隧道','检查更新','添加工作目录','服务管理'].includes(name))
                && !document.querySelector('.quick-grid,.home-actions,.home-access');
            })()`);
            await activeWindow.webContents.executeJavaScript(
              'document.querySelector(\x27.sidebar [data-page="settings"]\x27)?.click()',
            );
            await new Promise(resolve => setTimeout(resolve, 150));
            const subpages = {};
            for (const section of ['basic','files','operations','updates']) {
              subpages[section] = await activeWindow.webContents.executeJavaScript(`(() => {
                const button=document.querySelector('[data-settings-section="${section}"]');
                if(!button)return false;
                button.click();return true;
              })()`);
              await new Promise(resolve => setTimeout(resolve, 130));
              subpages[section] = subpages[section] && await activeWindow.webContents.executeJavaScript(`(() => {
                const button=document.querySelector('[data-settings-section="${section}"]');
                return button?.getAttribute('aria-current')==='page'
                  && !!document.querySelector('.page-body .panel');
              })()`);
            }
            await activeWindow.webContents.executeJavaScript(
              'document.querySelector(\x27[data-settings-section="files"]\x27)?.click()');
            await new Promise(resolve => setTimeout(resolve, 100));
            const selected = await activeWindow.webContents.executeJavaScript(`(() => {
              const scopes=[...document.querySelectorAll('.access-choices .choice')];
              const all=scopes.find(x=>x.textContent.includes('全部可访问目录'));
              if(!all)return {found:false};
              all.click();
              return {found:true};
            })()`);
            await new Promise(resolve => setTimeout(resolve, 130));
            await activeWindow.webContents.executeJavaScript(
              'document.querySelector(\x27[data-settings-section="operations"]\x27)?.click()');
            await new Promise(resolve => setTimeout(resolve, 100));
            const independent = await activeWindow.webContents.executeJavaScript(`(() => {
              const ops=[...document.querySelectorAll('.permission-choices .choice')];
              const full=ops.find(x=>x.textContent.includes('全部操作'));
              if(!full)return {found:false};
              full.click();return {found:true};
            })()`);
            await new Promise(resolve => setTimeout(resolve, 120));
            await activeWindow.webContents.executeJavaScript(
              'document.querySelector(\x27[data-settings-section="files"]\x27)?.click()');
            await new Promise(resolve => setTimeout(resolve, 100));
            const current = await activeWindow.webContents.executeJavaScript(`(() => ({
              allChosen:!![...document.querySelectorAll('.access-choices .choice.chosen')]
                .find(x=>x.textContent.includes('全部可访问目录')),
            }))()`);
            await activeWindow.webContents.executeJavaScript(
              'document.querySelector(\x27[data-settings-section="operations"]\x27)?.click()');
            await new Promise(resolve => setTimeout(resolve, 100));
            current.fullChosen = await activeWindow.webContents.executeJavaScript(`!![...document.querySelectorAll('.permission-choices .choice.chosen')]
              .find(x=>x.textContent.includes('全部操作'))`);
            await activeWindow.webContents.executeJavaScript(
              'document.querySelector(\x27[data-settings-section="updates"]\x27)?.click()');
            await new Promise(resolve => setTimeout(resolve, 100));
            const updateInSettingsOnly=await activeWindow.webContents.executeJavaScript(
              '!![...document.querySelectorAll(".page-body button")].find(x => x.textContent.trim() === "检查更新")')
              && coverage.find(x=>x.page==='diagnose')?.hasUpdateCheck===false;
            await activeWindow.webContents.executeJavaScript(
              'document.querySelector(\x27[data-settings-section="basic"]\x27)?.click()');
            await new Promise(resolve => setTimeout(resolve, 100));
            const closePreferenceVisible=await activeWindow.webContents.executeJavaScript(`(() => {
              const choices=[...document.querySelectorAll('.close-preferences .choice')];
              return choices.length===3 && choices.some(x=>x.textContent.includes('每次关闭时询问'))
                && ![...document.querySelectorAll('.page-body button')]
                  .some(x=>x.textContent.trim()==='恢复每次关闭时询问');
            })()`);
            const valid = coverage.every(x => x.clicked && x.hasPanel && !x.legacyLaunch)
              && coverage.filter(x=>['models','agent-runtime'].includes(x.page)).every(x=>x.dialogFlow===true)
              && homeHasNoDuplicateActions
              && Object.values(subpages).every(Boolean)
              && selected.found && independent.found && current.allChosen && current.fullChosen
              && updateInSettingsOnly && closePreferenceVisible;
            clearTimeout(watchdog);
            process.stdout.write(JSON.stringify({smoke:valid, navigation:coverage,
              homeHasNoDuplicateActions, subpages, scopeOperationsIndependent:current.allChosen&&current.fullChosen,
              updateInSettingsOnly, closePreferenceVisible}) + '\n');
            app.exit(valid ? 0 : 5);
            return;
          }
          clearTimeout(watchdog);
          process.stdout.write(JSON.stringify({smoke: true, ...view}) + '\n');
          app.exit(view.bridge && view.hasRoot ? 0 : 3);
        } catch {
          clearTimeout(watchdog);
          process.stdout.write(JSON.stringify({smoke: false, reason: 'renderer execution failed'}) + '\n');
          app.exit(4);
        }
      });
    }
    // One persistent main process pushes state. There is no spawned Node
    // manager process per timer tick; filesystem changes can trigger an
    // additional cheap health probe between the 20-second intervals.
    const debounced = (() => {
      let t;
      return () => { clearTimeout(t); t = setTimeout(() => publishStatus().catch(() => {}), 300); };
    })();
    for (const directory of [CONFIG, path.join(ROOT, 'data', 'run')]) {
      try { watchers.push(fs.watch(directory, debounced)); } catch {}
    }
    refreshHandle = setInterval(() => publishStatus().catch(() => {}), 20_000);
    // Unlike cheap local status pushes, this low-frequency background probe
    // refreshes positive HTTPS evidence even when the renderer is throttled,
    // minimized or hidden in the tray. Concurrent foreground probes coalesce
    // in createPublicHealthMonitor; no new manager/service process is spawned.
    if (!smokeMode) publicRefreshHandle = setInterval(() => {
      if (!closing) publishStatus(true).catch(() => {});
    }, 60_000);
    // The existing lightweight Node fallback broker handles input/capture
    // requests after explicitly enabled permissions. It does not launch the
    // WinForms frontend; its lease expires if this window is terminated.
    computerUseHeartbeat=setInterval(async()=>{
      if(closing)return;
      const deployment=readJson(path.join(CONFIG,'deployment.json'));
      if(deployment.features?.computerUse!==true || deployment.permissions?.allowComputerUse!==true){
        computerUseLeaseId='';
        computerUseIndicator?.hide();
        return;
      }
      // A one-off broker/lease heartbeat failure must not permanently stop
      // computer control until the owner manually toggles it again. As long
      // as the explicit owner policy still permits CU, retry the lease at the
      // next tick, even when the previous lease ID has been discarded.
      try { await ensureComputerUseLease(); }
      catch { computerUseLeaseId=''; computerUseIndicator?.hide(); }
    },30_000);
    // Separate short-lived, capture-excluded gold border for actual desktop
    // activity. Broker pulse is lease-scoped and never depends on Host turn
    // timing, automatic continuation, or the control-center window being shown.
    if (!smokeMode) {
      computerUseIndicator=createComputerUseIndicator({BrowserWindow,screen});
      computerUseIndicatorTimer=setInterval(()=>{
        const lease = readJson(path.join(ROOT,'data','run','ui-session.json'),null);
        const broker = readJson(path.join(ROOT,'data','run','computer-use','broker.json'),null);
        computerUseIndicator.update({
          leaseId:computerUseLeaseId,
          enabled:Boolean(computerUseLeaseId && lease?.leaseId===computerUseLeaseId
            && lease.computerUseEnabled===true && Date.parse(lease.expiresAt)>Date.now()),
          broker,
        });
      },500);
    }
    remoteAutoRecoverTimer=setInterval(()=>recoverOfflineAgents().catch(()=>{}),120_000);
    if(readJson(path.join(CONFIG,'deployment.json')).features?.computerUse){
      ensureComputerUseLease().catch(()=>{ computerUseLeaseId=''; });
    }
    publishStatus().catch(() => {});
  } catch (e) {
    dialog.showErrorBox('DevSpace Next 无法启动', e.message);
    app.quit();
  }
});
app.on('before-quit', (event) => {
  if (shutdownStarted) return;
  shutdownStarted = true;
  closing = true;
  closePromptOpen = false;
  allowWindowClose = true;
  if (refreshHandle) clearInterval(refreshHandle);
  if (publicRefreshHandle) clearInterval(publicRefreshHandle);
  if (computerUseHeartbeat) clearInterval(computerUseHeartbeat);
  if (computerUseIndicatorTimer) clearInterval(computerUseIndicatorTimer);
  computerUseIndicator?.dispose();
  if (remoteAutoRecoverTimer) clearInterval(remoteAutoRecoverTimer);
  for (const watcher of watchers) watcher.close();
  if (trayIcon) { trayIcon.destroy(); trayIcon = null; }
  // The native file-queue broker must not retain input privileges after the
  // owner closes the Electron window. Expire this exact UI lease before exit.
  if (computerUseLeaseId) {
    event.preventDefault();
    const leaseId = computerUseLeaseId;
    computerUseLeaseId = '';
    runManager('ui-close', {leaseId}, 8_000)
      .catch(() => {})
      .finally(() => app.quit());
  }
});
app.on('window-all-closed', () => app.quit());
