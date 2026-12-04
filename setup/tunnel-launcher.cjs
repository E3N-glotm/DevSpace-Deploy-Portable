"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const childProcess = require("child_process");
const {cloudflareArgs,TunnelReliability}=require("./tunnel-reliability.cjs");

const root = path.resolve(__dirname, "..");
const configDir = process.env.DEVSPACE_PORTABLE_CONFIG_DIR
  ? path.resolve(process.env.DEVSPACE_PORTABLE_CONFIG_DIR)
  : path.join(root, "data", "config");
const runDir = process.env.DEVSPACE_PORTABLE_RUN_DIR
  ? path.resolve(process.env.DEVSPACE_PORTABLE_RUN_DIR)
  : path.join(root, "data", "run");
const deploymentFile = path.join(configDir, "deployment.json");
const ngrokConfigFile = path.join(configDir, "ngrok.yml");
const curlExe = path.join(root, "runtime", "git", "mingw64", "bin", "curl.exe");
const pidFile = process.env.TUNNEL_PID_FILE || path.join(runDir, "tunnel.pid");
const supervisorPidFile = path.join(runDir, "tunnel-supervisor.pid");
const networkStateFile = path.join(runDir, "tunnel-network.json");
const stopFile = path.join(runDir, "tunnel.stop");
const powershellExe = path.join(
  process.env.SystemRoot || "C:\\Windows",
  "System32",
  "WindowsPowerShell",
  "v1.0",
  "powershell.exe",
);
const requestedExecutable = path.resolve(String(process.argv[2] || ""));
const allowedExecutables = new Set([
  path.join(root, "runtime", "ngrok", "ngrok.exe").toLowerCase(),
  path.join(root, "runtime", "cloudflared", "cloudflared.exe").toLowerCase(),
]);
const isNetworkSelfTest = process.argv.includes("--network-self-test");
const isPublicHealthSelfTest = process.argv.includes("--public-health-self-test");
const requestedProvider = (isNetworkSelfTest || isPublicHealthSelfTest)
  ? (String(process.env.DEVSPACE_TEST_TUNNEL_PROVIDER || "ngrok").toLowerCase() === "cloudflare" ? "cloudflare" : "ngrok")
  : requestedExecutable.toLowerCase().endsWith("cloudflared.exe") ? "cloudflare" : "ngrok";
const NETWORK_POLL_MS = 5_000;
const PUBLIC_HEALTH_POLL_MS = 30_000;
const PUBLIC_HEALTH_FAILURE_THRESHOLD = 3;
const PUBLIC_HEALTH_AGENT_MISMATCH_THRESHOLD = 3;
// Cloudflared has no ngrok-style authenticated agent API. Require sustained
// public transport failures with a healthy local MCP and an owned tunnel child.
const PUBLIC_HEALTH_CLOUDFLARE_FAILURE_THRESHOLD = 12;
const PUBLIC_HEALTH_RESTART_COOLDOWN_MS = 5 * 60_000;
const PUBLIC_HEALTH_CLOUDFLARE_MAX_COOLDOWN_MS = 30 * 60_000;
const reliability=new TunnelReliability({logFile:path.join(root,"logs","cloudflared.log")});
let child = null;
let stopping = false;
let restartTimer = null;
let pollTimer = null;
let lastConfigurationSignature = "";
let lastObservedPathSignature = "";
let reconnectCount = 0;
let lastReconnectAt = "";
let lastPublicHealthProbeAt = 0;
let publicHealthFailureCount = 0;
let publicHealthAgentMismatchCount = 0;
let lastPublicHealthRestartAt = 0;
let cloudflareRecoveryCooldownMs = PUBLIC_HEALTH_RESTART_COOLDOWN_MS;
let lastPublicHealth = {
  checkedAt: null,
  healthy: null,
  actionable: false,
  localStatus: 0,
  publicStatus: 0,
  publicCurlExitCode: null,
  publicErrorKind: "not-checked",
  publicErrorDetail: "",
  agentReachable: null,
  agentMatchingTunnel: null,
  recoveryEligible: false,
  error: "not-checked",
};

function readJson(file, fallback = {}) {
  try { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); } catch { return fallback; }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  fs.renameSync(temporary, file);
}

function writePid(file, pid) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${pid}\n`, "ascii");
}

function removeOwnPidFile(file, pid) {
  try {
    if (fs.readFileSync(file, "ascii").trim() === String(pid)) fs.rmSync(file, { force: true });
  } catch {}
}

function commandOutput(executable, args, timeout = 3_000) {
  const result = childProcess.spawnSync(executable, args, {
    encoding: "utf8",
    windowsHide: true,
    timeout,
    maxBuffer: 2 * 1024 * 1024,
  });
  return result.status === 0 ? String(result.stdout || "") : "";
}

function deploymentRuntime() {
  const deployment = readJson(deploymentFile, {});
  return {
    publicBaseUrl: String(deployment.publicBaseUrl || "").replace(/\/$/, ""),
    cloudflareQuicEnabled: deployment.cloudflareQuicEnabled===true,
    port: Number(deployment.port || 7676),
  };
}

function curlErrorKind(exitCode, stderr) {
  const detail = String(stderr || "");
  if (exitCode === 6 || /could not resolve host|no such host/i.test(detail)) return "dns";
  if (exitCode === 7 || /failed to connect|connection refused/i.test(detail)) return "connect";
  if (exitCode === 28 || /timed out|timeout/i.test(detail)) return "timeout";
  if ([35, 51, 53, 58, 59, 60, 77, 80, 82, 83, 90, 91].includes(Number(exitCode)) || /ssl|tls|certificate/i.test(detail)) return "tls";
  return exitCode === 0 ? "" : "curl";
}

function curlHttpObservation(url, network, timeoutMs = 4_000) {
  // Fixture inputs are accepted only through the dedicated self-test entry.
  // Normal tunnel operation must always use a real health observation.
  const forced = isPublicHealthSelfTest
    ? String(process.env.DEVSPACE_TEST_PUBLIC_HEALTH || "").trim().toLowerCase()
    : "";
  const local = /^http:\/\/(?:127\.0\.0\.1|localhost|\[?::1\]?)(?::|\/)/i.test(String(url));
  if (forced === "healthy") return { status: 401, exitCode: 0, errorKind: "", errorDetail: "" };
  if (forced === "local-failing") return { status: 0, exitCode: 7, errorKind: "connect", errorDetail: "test local failure" };
  const forcedPublicFailure = ["failing", "dns-failing", "connect-failing", "timeout-failing", "tls-failing"].includes(forced);
  // A simulated PUBLIC failure must not probe a real loopback MCP listener.
  // Such a listener exists on developer machines but not on GitHub runners,
  // making the old fixture host-dependent and masking the missing test stub.
  if (local && forcedPublicFailure) return { status: 401, exitCode: 0, errorKind: "", errorDetail: "" };
  if (!local && forcedPublicFailure) {
    const map = {
      failing: [28, "timeout"],
      "dns-failing": [6, "dns"],
      "connect-failing": [7, "connect"],
      "timeout-failing": [28, "timeout"],
      "tls-failing": [60, "tls"],
    };
    const [exitCode, errorKind] = map[forced];
    return { status: 0, exitCode, errorKind, errorDetail: `test ${errorKind} failure` };
  }
  if (!fs.existsSync(curlExe)) return { status: 0, exitCode: null, errorKind: "curl-missing", errorDetail: "bundled curl.exe missing" };
  const timeoutSeconds = Math.max(2, Math.ceil(timeoutMs / 1000));
  const args = [
    "--silent",
    "--show-error",
    "--location",
    "--connect-timeout", String(Math.min(3, timeoutSeconds)),
    "--max-time", String(timeoutSeconds),
    "--output", "NUL",
    "--write-out", "%{http_code}",
  ];
  if (!local && network?.proxyUrl) args.push("--proxy", network.proxyUrl);
  else args.push("--proxy", "", "--noproxy", "*");
  args.push(String(url));
  const result = childProcess.spawnSync(curlExe, args, {
    cwd: root,
    encoding: "utf8",
    windowsHide: true,
    timeout: timeoutMs + 1_500,
    maxBuffer: 256 * 1024,
    env: {
      ...process.env,
      HTTP_PROXY: "",
      HTTPS_PROXY: "",
      ALL_PROXY: "",
      http_proxy: "",
      https_proxy: "",
      all_proxy: "",
    },
  });
  const exitCode = Number.isInteger(result.status) ? Number(result.status) : null;
  const errorDetail = String(result.stderr || "").trim().replace(/\s+/g, " ").slice(0, 500);
  if (exitCode !== 0) return { status: 0, exitCode, errorKind: curlErrorKind(exitCode, errorDetail), errorDetail };
  const status = Number(String(result.stdout || "").trim());
  return { status: Number.isInteger(status) ? status : 0, exitCode: 0, errorKind: "", errorDetail: "" };
}

function ownedChildLoopbackPorts() {
  const pid = Number(child?.pid || 0);
  if (!Number.isInteger(pid) || pid <= 0) return [];
  const output = commandOutput("netstat.exe", ["-ano", "-p", "TCP"]);
  const ports = new Set();
  for (const line of String(output || "").split(/\r?\n/)) {
    const match = line.match(/^\s*TCP\s+(\S+)\s+\S+\s+LISTENING\s+(\d+)\s*$/i);
    if (!match || Number(match[2]) !== pid) continue;
    const endpoint = match[1];
    const port = Number(endpoint.slice(endpoint.lastIndexOf(":") + 1));
    if (Number.isInteger(port) && port > 0 && port <= 65535) ports.add(port);
  }
  return [...ports];
}

function probeOwnedNgrokAgent(expectedPublicUrl) {
  const forced = String(process.env.DEVSPACE_TEST_NGROK_AGENT_HEALTH || "").trim().toLowerCase();
  if (forced === "matching") return { reachable: true, matchingTunnel: true };
  if (forced === "missing") return { reachable: true, matchingTunnel: false };
  if (forced === "unreachable") return { reachable: false, matchingTunnel: null };
  if (requestedProvider !== "ngrok" || !child?.pid) return { reachable: null, matchingTunnel: null };
  for (const port of ownedChildLoopbackPorts()) {
    const result = childProcess.spawnSync(curlExe, [
      "--silent", "--show-error", "--connect-timeout", "1", "--max-time", "1",
      "--proxy", "", "--noproxy", "*", `http://127.0.0.1:${port}/api/tunnels`,
    ], { cwd: root, encoding: "utf8", windowsHide: true, timeout: 2_000, maxBuffer: 512 * 1024 });
    if (result.status !== 0) continue;
    let body;
    try { body = JSON.parse(String(result.stdout || "{}")); } catch { continue; }
    if (!Array.isArray(body?.tunnels)) continue;
    const expected = String(expectedPublicUrl || "").replace(/\/$/, "").toLowerCase();
    const matchingTunnel = body.tunnels.some((item) => String(item?.public_url || "").replace(/\/$/, "").toLowerCase() === expected);
    return { reachable: true, matchingTunnel };
  }
  return { reachable: false, matchingTunnel: null };
}

function probePublicEndpointHealth(network) {
  const runtime = deploymentRuntime();
  if (!runtime.publicBaseUrl || !Number.isInteger(runtime.port) || runtime.port <= 0) {
    return {
      checkedAt: new Date().toISOString(),
      healthy: null,
      actionable: false,
      localStatus: 0,
      publicStatus: 0,
      error: "public-runtime-not-configured",
    };
  }
  const local = curlHttpObservation(`http://127.0.0.1:${runtime.port}/mcp`, { proxyUrl: "" });
  if (local.status !== 401) {
    return {
      checkedAt: new Date().toISOString(),
      healthy: null,
      actionable: false,
      localStatus: local.status,
      publicStatus: 0,
      publicCurlExitCode: null,
      publicErrorKind: "not-checked",
      publicErrorDetail: "",
      agentReachable: null,
      agentMatchingTunnel: null,
      recoveryEligible: false,
      error: `local-mcp-status-${local.status || "unreachable"}`,
    };
  }
  const publicObservation = curlHttpObservation(`${runtime.publicBaseUrl}/mcp`, network);
  const healthy = publicObservation.status === 401;
  const agent = healthy ? { reachable: null, matchingTunnel: null } : probeOwnedNgrokAgent(runtime.publicBaseUrl);
  const ownedCloudflare = requestedProvider === "cloudflare" &&
    (Boolean(child?.pid) ||
      (isPublicHealthSelfTest && process.env.DEVSPACE_TEST_CLOUDFLARE_OWNED === "1"));
  const cloudflareTransportFailure = ownedCloudflare && network.pathAvailable !== false &&
    ["connect", "timeout"].includes(publicObservation.errorKind) &&
    publicObservation.status === 0;
  const recoveryEligible =
    (requestedProvider === "ngrok" && agent.reachable === true && agent.matchingTunnel === false) ||
    cloudflareTransportFailure;
  return {
    checkedAt: new Date().toISOString(),
    healthy,
    actionable: true,
    localStatus: local.status,
    publicStatus: publicObservation.status,
    publicCurlExitCode: publicObservation.exitCode,
    publicErrorKind: publicObservation.errorKind,
    publicErrorDetail: publicObservation.errorDetail,
    agentReachable: agent.reachable,
    agentMatchingTunnel: agent.matchingTunnel,
    recoveryEligible,
    error: healthy ? "" : `public-mcp-${publicObservation.errorKind || `status-${publicObservation.status || "unreachable"}`}`,
  };
}

function maybeRecoverPublicEndpoint(network) {
  if (!child || network.paused) return false;
  const now = Date.now();
  if (now - lastPublicHealthProbeAt < PUBLIC_HEALTH_POLL_MS) return false;
  lastPublicHealthProbeAt = now;
  lastPublicHealth = probePublicEndpointHealth(network);
  if (!lastPublicHealth.actionable) {
    publicHealthFailureCount = 0;
    publicHealthAgentMismatchCount = 0;
    return false;
  }
  if (lastPublicHealth.healthy) {
    publicHealthFailureCount = 0;
    publicHealthAgentMismatchCount = 0;
    cloudflareRecoveryCooldownMs = PUBLIC_HEALTH_RESTART_COOLDOWN_MS;
    return false;
  }
  publicHealthFailureCount += 1;
  publicHealthAgentMismatchCount = lastPublicHealth.recoveryEligible ? publicHealthAgentMismatchCount + 1 : 0;
  if (publicHealthFailureCount < PUBLIC_HEALTH_FAILURE_THRESHOLD) return false;
  const evidenceThreshold = requestedProvider === "cloudflare"
    ? PUBLIC_HEALTH_CLOUDFLARE_FAILURE_THRESHOLD
    : PUBLIC_HEALTH_AGENT_MISMATCH_THRESHOLD;
  if (publicHealthAgentMismatchCount < evidenceThreshold) return false;
  const currentCooldown = requestedProvider === "cloudflare"
    ? cloudflareRecoveryCooldownMs : PUBLIC_HEALTH_RESTART_COOLDOWN_MS;
  if (now - lastPublicHealthRestartAt < currentCooldown) return false;

  lastPublicHealthRestartAt = now;
  if (requestedProvider === "cloudflare") {
    cloudflareRecoveryCooldownMs = Math.min(
      PUBLIC_HEALTH_CLOUDFLARE_MAX_COOLDOWN_MS,
      cloudflareRecoveryCooldownMs * 2,
    );
  }
  publicHealthFailureCount = 0;
  publicHealthAgentMismatchCount = 0;
  reconnectCount += 1;
  lastReconnectAt = new Date(now).toISOString();
  if (requestedProvider === "cloudflare") {
    terminateChild("owned-cloudflared-sustained-public-transport-failure");
  } else {
    terminateChild("owned-ngrok-agent-missing-expected-tunnel");
  }
  writeNetworkState(network, {
    status: "recovering",
    transition: requestedProvider === "cloudflare"
      ? "owned-cloudflared-transport-reconnect"
      : "owned-agent-mismatch-reconnect",
    appliedPathSignature: lastObservedPathSignature || network.pathSignature || null,
    publicEndpointHealthy: false,
    publicHealthFailureCount,
    publicHealthLastProbeAt: lastPublicHealth.checkedAt,
    publicHealthLocalStatus: lastPublicHealth.localStatus,
    publicHealthPublicStatus: lastPublicHealth.publicStatus,
    publicHealthCurlExitCode: lastPublicHealth.publicCurlExitCode,
    publicHealthErrorKind: lastPublicHealth.publicErrorKind,
    publicHealthErrorDetail: lastPublicHealth.publicErrorDetail,
    publicHealthAgentReachable: lastPublicHealth.agentReachable,
    publicHealthAgentMatchingTunnel: lastPublicHealth.agentMatchingTunnel,
    publicHealthRecoveryEligible: lastPublicHealth.recoveryEligible,
    publicHealthRecoveryCooldownMs: cloudflareRecoveryCooldownMs,
    publicHealthError: lastPublicHealth.error,
  });
  scheduleReconcile(1_500);
  return true;
}

function normalizeProxyUrl(value) {
  let raw = String(value || "").trim();
  if (!raw) return "";
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) raw = `http://${raw}`;
  try {
    const url = new URL(raw);
    if (!["http:", "https:", "socks5:"].includes(url.protocol)) return "";
    if (!url.hostname || !url.port || url.username || url.password) return "";
    return url.href.replace(/\/$/, "");
  } catch {
    return "";
  }
}

function configuredNgrokProxy() {
  try {
    const text = fs.readFileSync(ngrokConfigFile, "utf8");
    const match = text.match(/^\s*proxy_url:\s*["']?([^"'\r\n]+)["']?\s*$/m);
    return match ? normalizeProxyUrl(match[1]) : "";
  } catch {
    return "";
  }
}

function localProxyHealthy(proxyUrl) {
  if (!proxyUrl) return false;
  if (process.env.DEVSPACE_TEST_PROXY_HEALTHY === "1") return true;
  if (process.env.DEVSPACE_TEST_PROXY_HEALTHY === "0") return false;
  let parsed;
  try { parsed = new URL(proxyUrl); } catch { return false; }
  const host = parsed.hostname.toLowerCase();
  if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(host)) return true;
  const port = Number(parsed.port);
  if (!Number.isInteger(port) || port <= 0) return false;
  const output = commandOutput("netstat.exe", ["-ano", "-p", "TCP"]);
  const escaped = String(port).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:127\\.0\\.0\\.1|0\\.0\\.0\\.0|\\[::\\]|\\[::1\\]|::):${escaped}\\s+\\S+\\s+LISTENING`, "i").test(output);
}

function compatibilityEnabled() {
  const deployment = readJson(deploymentFile, {});
  return deployment.tunnelNetworkCompatibility !== false;
}

function activeNetworkPath() {
  const testSignature = String(process.env.DEVSPACE_TEST_ROUTE_SIGNATURE || "").trim();
  if (testSignature) {
    return {
      available: true,
      signature: testSignature,
      source: "test",
      defaultRoutes: [],
      defaultRouteCount: Number(process.env.DEVSPACE_TEST_DEFAULT_ROUTE_COUNT || 1),
      connectedInterfaceCount: Number(process.env.DEVSPACE_TEST_INTERFACE_COUNT || 1),
      addressCount: Number(process.env.DEVSPACE_TEST_ADDRESS_COUNT || 1),
      routeCount: Number(process.env.DEVSPACE_TEST_ROUTE_COUNT || 1),
    };
  }
  const script = [
    "$ErrorActionPreference='Stop'",
    "[Console]::OutputEncoding=(New-Object System.Text.UTF8Encoding($false))",
    "$OutputEncoding=[Console]::OutputEncoding",
    "$interfaces=@(Get-NetIPInterface -AddressFamily IPv4 -PolicyStore ActiveStore | Where-Object {$_.ConnectionState -eq 'Connected'} | ForEach-Object {[pscustomobject]@{ifIndex=[int]$_.InterfaceIndex;interfaceAlias=[string]$_.InterfaceAlias;interfaceMetric=[int]$_.InterfaceMetric;dhcp=[string]$_.Dhcp}} | Sort-Object ifIndex,interfaceAlias)",
    "$connected=@{}",
    "foreach($item in $interfaces){$connected[[int]$item.ifIndex]=$item}",
    "$addresses=@(Get-NetIPAddress -AddressFamily IPv4 -PolicyStore ActiveStore | Where-Object {$connected.ContainsKey([int]$_.InterfaceIndex)} | ForEach-Object {[pscustomobject]@{ifIndex=[int]$_.InterfaceIndex;ipAddress=[string]$_.IPAddress;prefixLength=[int]$_.PrefixLength;addressState=[string]$_.AddressState;prefixOrigin=[string]$_.PrefixOrigin;suffixOrigin=[string]$_.SuffixOrigin}} | Sort-Object ifIndex,ipAddress,prefixLength)",
    "$routes=@(Get-NetRoute -AddressFamily IPv4 -PolicyStore ActiveStore | Where-Object {$connected.ContainsKey([int]$_.ifIndex)} | ForEach-Object {[pscustomobject]@{ifIndex=[int]$_.ifIndex;destinationPrefix=[string]$_.DestinationPrefix;nextHop=[string]$_.NextHop;routeMetric=[int]$_.RouteMetric;interfaceMetric=[int]$connected[[int]$_.ifIndex].interfaceMetric;protocol=[string]$_.Protocol}} | Sort-Object ifIndex,destinationPrefix,nextHop,routeMetric)",
    "$defaults=@($routes | Where-Object {$_.destinationPrefix -eq '0.0.0.0/0'} | ForEach-Object {[pscustomobject]@{ifIndex=[int]$_.ifIndex;interfaceAlias=[string]$connected[[int]$_.ifIndex].interfaceAlias;nextHop=[string]$_.nextHop;routeMetric=[int]$_.routeMetric;interfaceMetric=[int]$_.interfaceMetric}} | Sort-Object routeMetric,interfaceMetric,ifIndex,nextHop)",
    "[pscustomobject]@{interfaces=$interfaces;addresses=$addresses;routes=$routes;defaultRoutes=$defaults;source='windows-active-ipv4-topology'} | ConvertTo-Json -Compress -Depth 6",
  ].join(";");
  const output = commandOutput(powershellExe, [
    "-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script,
  ], 4_000).trim();
  try {
    const parsed = JSON.parse(output || "{}");
    const values = Array.isArray(parsed.defaultRoutes) ? parsed.defaultRoutes : parsed.defaultRoutes ? [parsed.defaultRoutes] : [];
    const defaultRoutes = values.map((route) => ({
      ifIndex: Number(route.ifIndex || 0),
      interfaceAlias: String(route.interfaceAlias || ""),
      nextHop: String(route.nextHop || ""),
      routeMetric: Number(route.routeMetric || 0),
      interfaceMetric: Number(route.interfaceMetric || 0),
    }));
    const interfaces = Array.isArray(parsed.interfaces) ? parsed.interfaces : parsed.interfaces ? [parsed.interfaces] : [];
    const addresses = Array.isArray(parsed.addresses) ? parsed.addresses : parsed.addresses ? [parsed.addresses] : [];
    const routes = Array.isArray(parsed.routes) ? parsed.routes : parsed.routes ? [parsed.routes] : [];
    const topology = { interfaces, addresses, routes };
    const signature = crypto.createHash("sha256").update(JSON.stringify(topology)).digest("hex").slice(0, 16);
    return {
      available: true,
      signature,
      source: String(parsed.source || "windows-active-ipv4-topology"),
      defaultRoutes,
      defaultRouteCount: defaultRoutes.length,
      connectedInterfaceCount: interfaces.length,
      addressCount: addresses.length,
      routeCount: routes.length,
    };
  } catch {
    return {
      available: false,
      signature: "",
      source: "route-state-unavailable",
      defaultRoutes: [],
      defaultRouteCount: 0,
      connectedInterfaceCount: 0,
      addressCount: 0,
      routeCount: 0,
    };
  }
}

function resolveNetworkState() {
  const compatibility = compatibilityEnabled();
  const manualProxy = requestedProvider === "ngrok" ? configuredNgrokProxy() : "";
  const networkPath = compatibility ? activeNetworkPath() : {
    available: false,
    signature: "",
    source: "adaptation-disabled",
    defaultRoutes: [],
    defaultRouteCount: 0,
    connectedInterfaceCount: 0,
    addressCount: 0,
    routeCount: 0,
  };
  const common = {
    compatibility,
    adaptation: compatibility,
    pathAvailable: networkPath.available,
    pathSignature: networkPath.signature,
    pathSource: networkPath.source,
    defaultRoutes: networkPath.defaultRoutes,
    defaultRouteCount: networkPath.defaultRouteCount,
    multipleDefaultRoutes: networkPath.defaultRouteCount > 1,
    connectedInterfaceCount: networkPath.connectedInterfaceCount,
    addressCount: networkPath.addressCount,
    routeCount: networkPath.routeCount,
    egressPolicy: manualProxy ? "explicit-proxy" : "windows-system-route",
    crossPathFallback: false,
  };

  if (!compatibility) {
    return {
      ...common,
      paused: false,
      mode: requestedProvider === "ngrok" ? (manualProxy ? "manual-proxy" : "system-routed") : "provider-managed",
      proxyUrl: manualProxy,
      proxySource: manualProxy ? "ngrok-config" : "none",
      reason: "network-adaptation-disabled",
    };
  }
  if (requestedProvider !== "ngrok") {
    return {
      ...common,
      paused: false,
      mode: "provider-managed",
      proxyUrl: "",
      proxySource: "none",
      reason: "network-path-stable",
    };
  }
  if (manualProxy) {
    return localProxyHealthy(manualProxy)
      ? {
          ...common,
          paused: false,
          mode: "manual-proxy",
          proxyUrl: manualProxy,
          proxySource: "ngrok-config",
          reason: "network-path-stable",
        }
      : {
          ...common,
          paused: true,
          mode: "paused",
          proxyUrl: manualProxy,
          proxySource: "ngrok-config",
          reason: "explicit-local-proxy-unavailable",
      };
  }
  return {
    ...common,
    paused: false,
    mode: "system-routed",
    proxyUrl: "",
    proxySource: "none",
    reason: "network-path-stable",
  };
}

function childEnvironment(network) {
  const env = { ...process.env };
  for (const name of ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy", "NGROK_PROXY"]) delete env[name];
  if (network.proxyUrl) {
    env.HTTP_PROXY = network.proxyUrl;
    env.HTTPS_PROXY = network.proxyUrl;
    env.http_proxy = network.proxyUrl;
    env.https_proxy = network.proxyUrl;
    if (network.proxyUrl.toLowerCase().startsWith("socks5://")) {
      env.ALL_PROXY = network.proxyUrl;
      env.all_proxy = network.proxyUrl;
    }
  }
  return env;
}

function writeNetworkState(network, extra = {}) {
  const mcpHealth=readJson(path.join(runDir,"mcp-stream-health.json"),null);
  const heartbeatAgeMs=mcpHealth?.updatedAt?Math.max(0,Date.now()-Date.parse(mcpHealth.updatedAt)):null;
  const mcpLoadHealth={heartbeatAgeMs,stale:heartbeatAgeMs!==null&&heartbeatAgeMs>20000,
    eventLoopLagMs:mcpHealth?.load?.lagMaxMs??null,queued:mcpHealth?.load?.queued??null,
    databaseWaiting:mcpHealth?.databaseReadiness?.waiting===true};

  writeJson(networkStateFile, {
    formatVersion: 4,
    provider: requestedProvider,
    supervisorPid: process.pid,
    childPid: child?.pid || null,
    policy: "non-invasive",
    reconnectCount,
    lastReconnectAt: lastReconnectAt || null,
    ...network,
    ...(requestedProvider==="cloudflare"?{cloudflareReliability:reliability.snapshot()}:{}),
    mcpStreamHealth:mcpHealth,mcpLoadHealth,
    ...extra,
    updatedAt: new Date().toISOString(),
  });
}

function terminateChild(reason = "network-transition") {
  if (!child?.pid) return;
  const ownedChild = child;
  const pid = ownedChild.pid;
  child = null;
  try { ownedChild.kill(); } catch {}
  removeOwnPidFile(pidFile, pid);
  process.stderr.write(`Tunnel child ${pid} stopped for ${reason}.\n`);
}

function launchChild(network, extra = {}) {
  if (stopping || network.paused || fs.existsSync(stopFile)) return;
  const args=requestedProvider==="cloudflare"
    ?cloudflareArgs(process.argv.slice(3),reliability.protocol):process.argv.slice(3);
  const env=childEnvironment(network);
  if(requestedProvider==="cloudflare"){
    // CLI flag is authoritative; discard an inherited override.
    delete env.TUNNEL_TRANSPORT_PROTOCOL;
    reliability.start();
  }
  child = childProcess.spawn(requestedExecutable, args, {
    cwd: root,
    stdio: "inherit",
    windowsHide: true,
    env,
  });
  writePid(pidFile, child.pid);
  writeNetworkState(network, { ...extra, childPid: child.pid, status: "running" });
  const ownChild = child;
  ownChild.once("error", (error) => {
    removeOwnPidFile(pidFile, ownChild.pid);
    if (child === ownChild) child = null;
    process.stderr.write(`${error.stack || error}\n`);
    scheduleReconcile();
  });
  ownChild.once("exit", (code, signal) => {
    removeOwnPidFile(pidFile, ownChild.pid);
    if (child === ownChild) child = null;
    if (!stopping) {
      process.stderr.write(`Tunnel child exited code=${code ?? "none"} signal=${signal || "none"}; re-evaluating network path.\n`);
      scheduleReconcile();
    }
  });
}

function scheduleReconcile(delay = 1_500) {
  if (stopping || restartTimer) return;
  restartTimer = setTimeout(() => {
    restartTimer = null;
    reconcile();
  }, delay);
}

function networkConfigurationSignature(network) {
  return JSON.stringify({
    paused: Boolean(network.paused),
    mode: network.mode,
    proxyUrl: network.proxyUrl,
    reason: network.reason,
    compatibility: network.compatibility,
    ...(requestedProvider==="cloudflare"?{quic:reliability.requestedQuic}:{}),
  });
}

function reconcile() {
  if (stopping) return;
  if (fs.existsSync(stopFile)) {
    terminateChild("stop-request");
    writeNetworkState({
      compatibility: compatibilityEnabled(),
      paused: true,
      mode: "paused",
      proxyUrl: "",
      proxySource: "none",
      adaptation: compatibilityEnabled(),
      pathAvailable: false,
      pathSignature: "",
      pathSource: "stop-request",
      defaultRoutes: [],
      defaultRouteCount: 0,
      multipleDefaultRoutes: false,
      connectedInterfaceCount: 0,
      addressCount: 0,
      routeCount: 0,
      egressPolicy: "none",
      crossPathFallback: false,
      reason: "stop-request",
    }, { status: "stopped" });
    shutdown();
    return;
  }
  const network = resolveNetworkState();
  if(requestedProvider==="cloudflare")reliability.setPolicy(deploymentRuntime().cloudflareQuicEnabled);
  const configurationSignature = networkConfigurationSignature(network);
  if (!lastConfigurationSignature) {
    lastConfigurationSignature = configurationSignature;
  } else if (configurationSignature !== lastConfigurationSignature) {
    if (child) terminateChild(`network-configuration:${network.reason}`);
    lastConfigurationSignature = configurationSignature;
  }
  if (network.paused) {
    if (child) terminateChild(`network-configuration:${network.reason}`);
    writeNetworkState(network, {
      status: "paused",
      transition: "waiting-for-explicit-proxy",
      appliedPathSignature: lastObservedPathSignature || network.pathSignature || null,
    });
    return;
  }
  const currentPathSignature = network.pathAvailable ? network.pathSignature : "";
  const pathChanged = Boolean(lastObservedPathSignature && currentPathSignature && currentPathSignature !== lastObservedPathSignature);
  const previousPathSignature = lastObservedPathSignature;
  if (currentPathSignature) lastObservedPathSignature = currentPathSignature;
  if (!child) {
    launchChild(network, {
      transition: pathChanged ? "topology-changed-provider-recovered" : "stable",
      previousPathSignature: pathChanged ? previousPathSignature : undefined,
      appliedPathSignature: lastObservedPathSignature || network.pathSignature || null,
    });
    return;
  }
  if(requestedProvider==="cloudflare"){
    reliability.poll();
    if(reliability.shouldFallback()){
      reliability.fallback();reconnectCount++;lastReconnectAt=new Date().toISOString();
      terminateChild("quic-transport-degraded-fallback-http2");
      writeNetworkState(network,{status:"recovering",transition:"quic-fallback-http2"});
      scheduleReconcile(1500);return;
    }
  }
  if (maybeRecoverPublicEndpoint(network)) return;
  writeNetworkState(network, {
    childPid: child.pid,
    status: "running",
    transition: pathChanged ? "topology-changed-no-restart" : "stable",
    previousPathSignature: pathChanged ? previousPathSignature : undefined,
    appliedPathSignature: lastObservedPathSignature || network.pathSignature || null,
    publicProbesSuppressed: false,
    publicEndpointHealthy: lastPublicHealth.healthy,
    publicHealthFailureCount,
    publicHealthAgentMismatchCount,
    publicHealthLastProbeAt: lastPublicHealth.checkedAt,
    publicHealthLocalStatus: lastPublicHealth.localStatus,
    publicHealthPublicStatus: lastPublicHealth.publicStatus,
    publicHealthCurlExitCode: lastPublicHealth.publicCurlExitCode,
    publicHealthErrorKind: lastPublicHealth.publicErrorKind,
    publicHealthErrorDetail: lastPublicHealth.publicErrorDetail,
    publicHealthAgentReachable: lastPublicHealth.agentReachable,
    publicHealthAgentMatchingTunnel: lastPublicHealth.agentMatchingTunnel,
    publicHealthRecoveryEligible: lastPublicHealth.recoveryEligible,
    publicHealthError: lastPublicHealth.error,
  });
}

function shutdown() {
  if (stopping) return;
  stopping = true;
  if (restartTimer) clearTimeout(restartTimer);
  if (pollTimer) clearInterval(pollTimer);
  terminateChild("supervisor-shutdown");
  removeOwnPidFile(supervisorPidFile, process.pid);
  process.exitCode = 0;
}

if (isNetworkSelfTest) {
  process.stdout.write(`${JSON.stringify(resolveNetworkState())}\n`);
  process.exit(0);
}

if (isPublicHealthSelfTest) {
  process.stdout.write(`${JSON.stringify(probePublicEndpointHealth(resolveNetworkState()))}\n`);
  process.exit(0);
}

if (!allowedExecutables.has(requestedExecutable.toLowerCase())) throw new Error(`Refusing unapproved tunnel executable: ${requestedExecutable}`);
if (!fs.existsSync(requestedExecutable)) throw new Error(`Tunnel executable is missing: ${requestedExecutable}`);

fs.mkdirSync(runDir, { recursive: true });
writePid(supervisorPidFile, process.pid);
reconcile();
pollTimer = setInterval(reconcile, NETWORK_POLL_MS);

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
process.on("exit", () => {
  removeOwnPidFile(supervisorPidFile, process.pid);
  if (child?.pid) removeOwnPidFile(pidFile, child.pid);
});
