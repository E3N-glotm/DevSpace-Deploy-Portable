"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const childProcess = require("child_process");
const {remoteSshAdminFactory} = require("./remote-ssh-admin.cjs");
const reverseTunnel = require("./ssh-reverse-tunnel.cjs");
const {validateAgentUrl,validateLanSettings,agentNetworkPath,readAgentNetwork,
  prepareLanBindings,reconcileLanBindings,resolveRecoveryLanAddress,lanAgentEndpointEnabled,resolveLanControllerAddress} = require("./agent-network.cjs");
const os = require("os");
const http = require("http");
const dns = require("dns").promises;
const { pathToFileURL } = require("url");

const ROOT = path.resolve(__dirname, "..");
const DATA_DIR = path.join(ROOT, "data");
const CONFIG_DIR = process.env.DEVSPACE_PORTABLE_CONFIG_DIR
  ? path.resolve(process.env.DEVSPACE_PORTABLE_CONFIG_DIR)
  : path.join(DATA_DIR, "config");
const CONFIG_FILE = path.join(CONFIG_DIR, "config.json");
// User-owned setting, deliberately separate from deployment and Computer Use.
const AUTO_CONTINUATION_FILE = path.join(CONFIG_DIR, "auto-continuation.json");
const MODEL_WORKFLOW_FILE = path.join(CONFIG_DIR, "model-workflow.json");
const MODEL_PROVIDERS_FILE = path.join(CONFIG_DIR, "model-providers.json");
const HOST_CUTOFF_ESTIMATE_FILE = path.join(CONFIG_DIR, "host-cutoff-estimate.json");
const AUTH_FILE = path.join(CONFIG_DIR, "auth.json");
const NGROK_CONFIG = path.join(CONFIG_DIR, "ngrok.yml");
const CLOUDFLARE_TOKEN_FILE = path.join(CONFIG_DIR, "cloudflare.token");
const DEPLOYMENT_FILE = path.join(CONFIG_DIR, "deployment.json");
const SSH_PROFILES_FILE = path.join(DATA_DIR, "remote-agent-ssh-profiles.json");
const STATE_DIR = process.env.DEVSPACE_PORTABLE_STATE_DIR
  ? path.resolve(process.env.DEVSPACE_PORTABLE_STATE_DIR)
  : path.join(DATA_DIR, "state");
const RUN_DIR = process.env.DEVSPACE_PORTABLE_RUN_DIR
  ? path.resolve(process.env.DEVSPACE_PORTABLE_RUN_DIR)
  : path.join(DATA_DIR, "run");
const MCP_PID_FILE = path.join(RUN_DIR, "devspace.pid");
const TUNNEL_PID_FILE = path.join(RUN_DIR, "tunnel.pid");
const NGROK_PID_FILE = path.join(RUN_DIR, "ngrok.pid");
const TUNNEL_SUPERVISOR_PID_FILE = path.join(RUN_DIR, "tunnel-supervisor.pid");
const TUNNEL_NETWORK_STATE_FILE = path.join(RUN_DIR, "tunnel-network.json");
const TUNNEL_STOP_FILE = path.join(RUN_DIR, "tunnel.stop");
const DASHBOARD_PUBLIC_PROBE_FILE = path.join(RUN_DIR, "dashboard-public-probe.json");
const LOCAL_RESTART_STATE_FILE = path.join(RUN_DIR, "local-restart-controller.json");
const PROXY_REPAIR_BACKUP_FILE = path.join(STATE_DIR, "network-proxy-repair-backup.json");
const UI_LEASE_FILE = path.join(RUN_DIR, "ui-session.json");
const COMPUTER_USE_DIR = path.join(RUN_DIR, "computer-use");
const COMPUTER_USE_REQUESTS = path.join(COMPUTER_USE_DIR, "requests");
const COMPUTER_USE_RESPONSES = path.join(COMPUTER_USE_DIR, "responses");
const COMPUTER_USE_BROKER_FILE = path.join(COMPUTER_USE_DIR, "broker.json");
const COMPUTER_USE_BROKER_SCRIPT = path.join(ROOT, "setup", "computer-use-broker.cjs");
const COMPUTER_USE_HELPER = path.join(ROOT, "app", "node_modules", "@waishnav", "devspace", "dist", "helpers", "computer-use.ps1");
const COMPUTER_USE_CAPTURE = path.join(ROOT, "app", "node_modules", "@waishnav", "devspace", "dist", "helpers", "computer-use-capture.exe");
const COMPUTER_USE_INPUT = path.join(ROOT, "app", "node_modules", "@waishnav", "devspace", "dist", "helpers", "computer-use-input.exe");
const POWERSHELL_EXE = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
const SSH_ASKPASS_EXE = path.join(ROOT, "DevSpace-SshAskPass.exe");
const BUNDLED_SSH_EXE = path.join(ROOT, "runtime", "git", "usr", "bin", "ssh.exe");
const WINDOWS_SSH_EXE = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "OpenSSH", "ssh.exe");
const REPORTS_DIR = path.join(ROOT, "reports");
const CHECKSUM_FILE = path.join(ROOT, "SHA256SUMS.txt");
const NODE_EXE = path.join(ROOT, "runtime", "node", "node.exe");
const BASH_EXE = path.join(ROOT, "runtime", "git", "bin", "bash.exe");
const CURL_EXE = path.join(ROOT, "runtime", "git", "mingw64", "bin", "curl.exe");
const NGROK_EXE = path.join(ROOT, "runtime", "ngrok", "ngrok.exe");
const CLOUDFLARED_EXE = path.join(ROOT, "runtime", "cloudflared", "cloudflared.exe");
const CLOUDFLARED_VERSION = "2026.12.0";
const CLOUDFLARED_DOWNLOAD_URL = `https://github.com/cloudflare/cloudflared/releases/download/${CLOUDFLARED_VERSION}/cloudflared-windows-amd64.exe`;
const CLOUDFLARED_SHA256 = "d0e5ea55d46d0d28e5b55029f5a960b08751594634eb75e43652aeeb0082bcba";
const CLI_FILE = path.join(ROOT, "app", "node_modules", "@waishnav", "devspace", "dist", "cli.js");
const PLUGIN_ADMIN_FILE = path.join(ROOT, "app", "plugin-admin.mjs");
const REVIEW_MANAGER_FILE = path.join(ROOT, "app", "node_modules", "@waishnav", "devspace", "dist", "review-checkpoints.js");
const DATABASE_CLIENT_FILE = path.join(ROOT, "app", "node_modules", "@waishnav", "devspace", "dist", "db", "client.js");
const RUNTIME_STATE_FILE = path.join(ROOT, "app", "node_modules", "@waishnav", "devspace", "dist", "runtime-state.js");
const MEMORY_STORE_FILE = path.join(ROOT, "app", "node_modules", "@waishnav", "devspace", "dist", "memory-store.js");
const REMOTE_AGENT_STORE_FILE = path.join(ROOT, "app", "node_modules", "@waishnav", "devspace", "dist", "remote-agent-store.js");
const PORTABLE_UPDATER_FILE = path.join(ROOT, "setup", "portable-updater.ps1");
const UPDATE_STAGING_ROOT = path.join(ROOT, ".update-staging");
const UPDATE_REPOSITORY = "E3N-glotm/DevSpace-Deploy-Portable";
const BUNDLED_PLUGIN_ROOT = path.join(ROOT, "setup", "bundled-plugins");
const INSTALLED_PLUGIN_ROOT = path.join(DATA_DIR, "plugins", "installed");
const TASK_MCP = "DevSpace Portable MCP Server";
const TASK_TUNNEL = "DevSpace Portable Tunnel";
const LEGACY_TASK_NGROK = "DevSpace Portable ngrok Tunnel";
const LOCAL_RESTART_TASK_PREFIX = "DevSpace Portable Local Restart ";
const PORTABLE_VERSION = "1.2.4";
const PORTABLE_DEV_ITERATION = "dev3";
const PORTABLE_DISPLAY_VERSION = PORTABLE_DEV_ITERATION
  ? `${PORTABLE_VERSION} ${PORTABLE_DEV_ITERATION}`
  : PORTABLE_VERSION;
const UI_LEASE_TTL_MS = 90_000;
const LOCAL_SERVICE_START_TIMEOUT_MS = 45_000;
const TUNNEL_START_TIMEOUT_MS = 45_000;
const SERVICE_START_ATTEMPTS = 3;
const PORTABLE_STOP_TIMEOUT_MS = 20_000;
const LOCAL_PORT_DRAIN_TIMEOUT_MS = 30_000;
const DASHBOARD_PUBLIC_PROBE_SUCCESS_TTL_MS = 15_000;
const DASHBOARD_PUBLIC_PROBE_FAILURE_TTL_MS = 2_000;
const COMPUTER_USE_STALE_MS = 5 * 60_000;
const COMPUTER_USE_CLEANUP_INTERVAL_MS = 30_000;
let lastComputerUseCleanupAt = 0;

function argumentValue(name) {
  const index = process.argv.indexOf(name);
  if (index < 0 || index + 1 >= process.argv.length) return "";
  return String(process.argv[index + 1] || "");
}

const REQUEST_FILE = argumentValue("--input-file");
const RESPONSE_FILE = argumentValue("--output-file");
const ERROR_FILE = argumentValue("--error-file");
const FILE_ENCODING = argumentValue("--file-encoding") || "utf16le";

for (const file of [RESPONSE_FILE, ERROR_FILE]) {
  if (file) fs.rmSync(file, { force: true });
}

function writeOutput(text) {
  const value = String(text ?? "");
  if (RESPONSE_FILE) {
    fs.mkdirSync(path.dirname(RESPONSE_FILE), { recursive: true });
    fs.appendFileSync(RESPONSE_FILE, value, { encoding: FILE_ENCODING });
    return;
  }
  process.stdout.write(value);
}

function writeError(text) {
  const value = String(text ?? "");
  if (ERROR_FILE) {
    fs.mkdirSync(path.dirname(ERROR_FILE), { recursive: true });
    fs.appendFileSync(ERROR_FILE, value, { encoding: FILE_ENCODING });
    return;
  }
  process.stderr.write(value);
}

function fail(message, code = 1) {
  writeError(String(message).trim() + "\n");
  process.exit(code);
}

function normalizeTunnelProvider(value) {
  const provider = String(value || "ngrok").trim().toLowerCase();
  if (!new Set(["ngrok", "cloudflare"]).has(provider)) {
    throw new Error(`Unsupported tunnel provider: ${provider}`);
  }
  return provider;
}

function normalizeToolMode(value) {
  const mode = String(value || "codex").trim().toLowerCase();
  if (!new Set(["minimal", "full", "codex"]).has(mode)) {
    throw new Error(`Unsupported DevSpace tool mode: ${mode}`);
  }
  return mode;
}

function normalizeAccessProfile(value) {
  const profile = String(value || "workspace").trim().toLowerCase();
  if (!new Set(["workspace", "full-access", "custom"]).has(profile)) {
    throw new Error(`Unsupported DevSpace access profile: ${profile}`);
  }
  return profile;
}

function normalizePermissionSettings(value, fallback = {}) {
  const input = value && typeof value === "object" ? value : {};
  const prior = fallback && typeof fallback === "object" ? fallback : {};
  const profile = normalizeAccessProfile(input.profile || prior.profile || "workspace");
  const custom = {
    profile,
    allowExternalPaths: Boolean(input.allowExternalPaths ?? prior.allowExternalPaths),
    allowArbitraryCommands: Boolean(input.allowArbitraryCommands ?? prior.allowArbitraryCommands),
    allowShellMutation: Boolean(input.allowShellMutation ?? prior.allowShellMutation),
    allowNetworkAccess: Boolean(input.allowNetworkAccess ?? prior.allowNetworkAccess ?? true),
    allowCredentialAccess: Boolean(input.allowCredentialAccess ?? prior.allowCredentialAccess),
    allowComputerUse: Boolean(input.allowComputerUse ?? prior.allowComputerUse),
    allowInteractiveProcesses: Boolean(input.allowInteractiveProcesses ?? prior.allowInteractiveProcesses ?? true),
    allowPersistentProcesses: Boolean(input.allowPersistentProcesses ?? prior.allowPersistentProcesses ?? true),
  };
  if (profile === "full-access") {
    return {
      profile,
      allowExternalPaths: true,
      allowArbitraryCommands: true,
      allowShellMutation: true,
      allowNetworkAccess: true,
      allowCredentialAccess: true,
      allowComputerUse: true,
      allowInteractiveProcesses: true,
      allowPersistentProcesses: true,
    };
  }
  if (profile === "workspace") {
    return {
      profile,
      allowExternalPaths: false,
      allowArbitraryCommands: false,
      allowShellMutation: false,
      allowNetworkAccess: true,
      allowCredentialAccess: false,
      allowComputerUse: false,
      allowInteractiveProcesses: true,
      allowPersistentProcesses: true,
    };
  }
  return custom;
}

function normalizeFeatureSettings(value, fallback = {}) {
  const input = value && typeof value === "object" ? value : {};
  const prior = fallback && typeof fallback === "object" ? fallback : {};
  return {
    computerUse: Boolean(input.computerUse ?? prior.computerUse ?? false),
    memories: Boolean(input.memories ?? prior.memories ?? true),
    hooks: Boolean(input.hooks ?? prior.hooks ?? true),
    uiSessionReview: Boolean(input.uiSessionReview ?? prior.uiSessionReview ?? true),
  };
}

function selectedTunnelProvider() {
  return normalizeTunnelProvider(readJson(DEPLOYMENT_FILE, {}).tunnelProvider || "ngrok");
}

function selectedToolMode() {
  return normalizeToolMode(readJson(DEPLOYMENT_FILE, {}).toolMode || "codex");
}

function selectedPermissions() {
  const deployment = readJson(DEPLOYMENT_FILE, {});
  const config = readJson(CONFIG_FILE, {});
  return normalizePermissionSettings(deployment.permissions || config.permissions || { profile: "workspace" });
}

function selectedFeatures() {
  const deployment = readJson(DEPLOYMENT_FILE, {});
  const config = readJson(CONFIG_FILE, {});
  return normalizeFeatureSettings(deployment.features || config.features || {});
}

function computerUseRuntimeEnabled() {
  const permissions = selectedPermissions();
  const features = selectedFeatures();
  return Boolean(features.computerUse && permissions.allowComputerUse);
}

function ensureRuntime(provider = selectedTunnelProvider()) {
  const requirements = [
    ["Node", NODE_EXE],
    ["Git Bash", BASH_EXE],
    ["DevSpace CLI", CLI_FILE],
    ...(provider === "ngrok" ? [["ngrok", NGROK_EXE]] : [["cloudflared", CLOUDFLARED_EXE]]),
  ];
  for (const [label, file] of requirements) {
    if (!fs.existsSync(file)) fail(`${label} is missing: ${file}`);
  }
}

function ensureLocalRuntime() {
  const requirements = [
    ["Node", NODE_EXE],
    ["Git Bash", BASH_EXE],
    ["DevSpace CLI", CLI_FILE],
  ];
  for (const [label, file] of requirements) {
    if (!fs.existsSync(file)) fail(`${label} is missing: ${file}`);
  }
}

function seedBundledPlugins() {
  const seeded = [];
  const preserved = [];
  if (!fs.existsSync(BUNDLED_PLUGIN_ROOT)) return { seeded, preserved };
  fs.mkdirSync(INSTALLED_PLUGIN_ROOT, { recursive: true });
  for (const pluginEntry of fs.readdirSync(BUNDLED_PLUGIN_ROOT, { withFileTypes: true })) {
    if (!pluginEntry.isDirectory()) continue;
    const pluginSource = path.join(BUNDLED_PLUGIN_ROOT, pluginEntry.name);
    for (const versionEntry of fs.readdirSync(pluginSource, { withFileTypes: true })) {
      if (!versionEntry.isDirectory()) continue;
      const source = path.join(pluginSource, versionEntry.name);
      const manifest = path.join(source, "manifest.json");
      if (!fs.existsSync(manifest)) continue;
      const destination = path.join(INSTALLED_PLUGIN_ROOT, pluginEntry.name, versionEntry.name);
      if (fs.existsSync(destination)) {
        preserved.push(`${pluginEntry.name}@${versionEntry.name}`);
        continue;
      }
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      const incoming = `${destination}.incoming-${process.pid}`;
      fs.rmSync(incoming, { recursive: true, force: true });
      fs.cpSync(source, incoming, { recursive: true, force: false, errorOnExist: false, verbatimSymlinks: true });
      fs.renameSync(incoming, destination);
      seeded.push(`${pluginEntry.name}@${versionEntry.name}`);
    }
  }
  return { seeded, preserved };
}

function sha256Buffer(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

async function ensureCloudflaredRuntime() {
  if (fs.existsSync(CLOUDFLARED_EXE)) {
    const existing = fs.readFileSync(CLOUDFLARED_EXE);
    if (sha256Buffer(existing) === CLOUDFLARED_SHA256) return false;
    throw new Error(
      `Existing cloudflared binary failed the pinned SHA-256 check: ${CLOUDFLARED_EXE}. ` +
      `Expected ${CLOUDFLARED_SHA256}. Remove or replace it before continuing.`,
    );
  }

  let buffer = null;
  let fetchFailure = "";
  try {
    const response = await fetch(CLOUDFLARED_DOWNLOAD_URL, {
      redirect: "follow",
      signal: AbortSignal.timeout(120000),
      headers: { "user-agent": `DevSpacePortable/${PORTABLE_VERSION}` },
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    buffer = Buffer.from(await response.arrayBuffer());
  } catch (error) {
    fetchFailure = error?.cause?.message || error?.message || String(error);
  }

  if (!buffer) {
    const curlExe = path.join(ROOT, "runtime", "git", "mingw64", "bin", "curl.exe");
    const temporary = `${CLOUDFLARED_EXE}.download-${process.pid}`;
    if (fs.existsSync(curlExe)) {
      fs.mkdirSync(path.dirname(CLOUDFLARED_EXE), { recursive: true });
      const curl = runProgram(curlExe, [
        "--fail", "--location", "--silent", "--show-error",
        "--connect-timeout", "20", "--max-time", "180",
        "--output", temporary,
        CLOUDFLARED_DOWNLOAD_URL,
      ], { ignoreExitCode: true, outputEncoding: "utf-8", timeout: 190000 });
      if (curl.status === 0 && fs.existsSync(temporary)) buffer = fs.readFileSync(temporary);
      else fetchFailure = `${fetchFailure}; bundled curl failed (${curl.status}): ${curl.output}`;
      fs.rmSync(temporary, { force: true });
    }
  }

  if (!buffer) {
    throw new Error(
      `Unable to download cloudflared ${CLOUDFLARED_VERSION}: ${fetchFailure || "unknown network error"}. ` +
      `Download ${CLOUDFLARED_DOWNLOAD_URL} manually to ${CLOUDFLARED_EXE}.`,
    );
  }
  const actual = sha256Buffer(buffer);
  if (actual !== CLOUDFLARED_SHA256) {
    throw new Error(`cloudflared SHA-256 mismatch: expected ${CLOUDFLARED_SHA256}, received ${actual}`);
  }
  fs.mkdirSync(path.dirname(CLOUDFLARED_EXE), { recursive: true });
  writeAtomic(CLOUDFLARED_EXE, buffer);
  const versionCheck = runProgram(CLOUDFLARED_EXE, ["--version"], { ignoreExitCode: true, outputEncoding: "utf-8" });
  if (versionCheck.status !== 0 || !versionCheck.output.includes(CLOUDFLARED_VERSION)) {
    fs.rmSync(CLOUDFLARED_EXE, { force: true });
    throw new Error(`Downloaded cloudflared failed its version check: ${versionCheck.output || "no output"}`);
  }
  return true;
}

function readJson(file, fallback = null) {
  const recoverable = [UI_LEASE_FILE, COMPUTER_USE_BROKER_FILE, TUNNEL_NETWORK_STATE_FILE,
    DASHBOARD_PUBLIC_PROBE_FILE, LOCAL_RESTART_STATE_FILE].some(item => path.resolve(item) === path.resolve(file));
  if (recoverable) return require("./runtime-json.cjs").readRuntimeJson(file, fallback);
  try { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
  catch (error) { if (error.code === "ENOENT") return fallback; throw error; }
}

function writeAtomic(file, content, encoding = "utf8") {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(temporary, content, encoding);
  fs.renameSync(temporary, file);
}

function writeJson(file, value) {
  // Explicit scope: the Agent gateway's persistent network configuration.
  if (path.resolve(file)===path.resolve(agentNetworkPath(ROOT))) {
    const {writeCriticalJson}=require("./critical-config-json.cjs");
    const {validCriticalNetwork}=require("./agent-network.cjs");
    return writeCriticalJson(file,value,validCriticalNetwork);
  }
  writeAtomic(file, JSON.stringify(value, null, 2) + "\n");
}

function timestamp() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

function backupFiles(files) {
  const existing = files.filter((file) => fs.existsSync(file));
  if (existing.length === 0) return null;
  const backupDir = path.join(path.dirname(CONFIG_DIR), "backup", timestamp());
  fs.mkdirSync(backupDir, { recursive: true });
  for (const file of existing) {
    fs.copyFileSync(file, path.join(backupDir, path.basename(file)));
  }
  restrictAcl(backupDir);
  return backupDir;
}

function currentWindowsUser() {
  const domain = String(process.env.USERDOMAIN || "").trim();
  const user = String(process.env.USERNAME || "").trim();
  return domain && user ? `${domain}\\${user}` : user || currentUserSid();
}

function restrictAcl(target) {
  if (!fs.existsSync(target)) return;
  const userSid = currentUserSid();
  const isDirectory = fs.statSync(target).isDirectory();
  const permission = isDirectory ? "(OI)(CI)(F)" : "(F)";
  const args = [
    target,
    "/inheritance:r",
    "/grant:r",
    `*${userSid}:${permission}`,
    `*S-1-5-18:${permission}`,
    `*S-1-5-32-544:${permission}`,
  ];
  const result = runProgram("icacls.exe", args, { ignoreExitCode: true });
  if (result.status !== 0) {
    throw new Error(`Unable to restrict ACL for ${target}: ${result.output}`);
  }
}

function normalizePublicBaseUrl(value) {
  let raw = String(value || "").trim();
  if (!raw) throw new Error("Public domain is required.");
  if (!/^https?:\/\//i.test(raw)) raw = `https://${raw}`;
  const url = new URL(raw);
  if (url.protocol !== "https:") throw new Error("Public URL must use HTTPS.");
  if (url.username || url.password || url.search || url.hash) {
    throw new Error("Public URL must not contain credentials, query text, or fragments.");
  }
  if (url.pathname !== "/" && url.pathname !== "") {
    throw new Error("Public URL must be the origin only, without /mcp or another path.");
  }
  return url.origin;
}

function normalizeRoots(values) {
  const roots = [];
  for (const item of Array.isArray(values) ? values : []) {
    const value = String(item || "").trim();
    if (!value) continue;
    const resolved = path.resolve(value);
    if (!fs.existsSync(resolved)) throw new Error(`Allowed root does not exist: ${resolved}`);
    if (!fs.statSync(resolved).isDirectory()) throw new Error(`Allowed root is not a directory: ${resolved}`);
    if (!roots.some((root) => root.toLowerCase() === resolved.toLowerCase())) roots.push(resolved);
  }
  if (roots.length === 0) throw new Error("Enter at least one existing allowed root.");
  return roots;
}

function validateNgrokToken(value) {
  const token = String(value || "").trim();
  if (!token) return "";
  if (!/^[A-Za-z0-9_.-]{10,}$/.test(token)) {
    throw new Error("ngrok Authtoken contains unexpected characters or is too short.");
  }
  return token;
}

function existingNgrokToken() {
  if (!fs.existsSync(NGROK_CONFIG)) return "";
  const text = fs.readFileSync(NGROK_CONFIG, "utf8");
  const match = text.match(/^\s*authtoken:\s*["']?([^"'\r\n]+)["']?\s*$/m);
  return match ? match[1].trim() : "";
}

function validateCloudflareToken(value) {
  const token = String(value || "").trim();
  if (!token) return "";
  if (token.length < 40 || /\s/.test(token)) {
    throw new Error("Cloudflare Tunnel Token is too short or contains whitespace.");
  }
  return token;
}

function existingCloudflareToken() {
  if (!fs.existsSync(CLOUDFLARE_TOKEN_FILE)) return "";
  return fs.readFileSync(CLOUDFLARE_TOKEN_FILE, "utf8").trim();
}

function existingNgrokNetworkOptions() {
  if (!fs.existsSync(NGROK_CONFIG)) return { proxyUrl: "", connectCasHost: false };
  const text = fs.readFileSync(NGROK_CONFIG, "utf8");
  const proxyMatch = text.match(/^\s*proxy_url:\s*["']?([^"'\r\n]+)["']?\s*$/m);
  const casMatch = text.match(/^\s*connect_cas:\s*["']?([^"'\r\n]+)["']?\s*$/m);
  return {
    proxyUrl: proxyMatch ? proxyMatch[1].trim() : "",
    connectCasHost: Boolean(casMatch && casMatch[1].trim().toLowerCase() === "host"),
  };
}

function normalizeNgrokProxyUrl(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  const url = new URL(raw);
  if (!["http:", "https:", "socks5:"].includes(url.protocol)) {
    throw new Error("ngrok proxy must use http://, https://, or socks5://.");
  }
  if (!url.hostname) throw new Error("ngrok proxy URL must include a host.");
  if (url.username || url.password) {
    throw new Error("Do not embed proxy credentials in the URL; use a trusted local proxy without URL credentials.");
  }
  if (url.search || url.hash) throw new Error("ngrok proxy URL must not contain query text or fragments.");
  return url.href.replace(/\/$/, "");
}

async function readStdinJson() {
  if (REQUEST_FILE) {
    if (!fs.existsSync(REQUEST_FILE)) return {};
    const text = fs.readFileSync(REQUEST_FILE, FILE_ENCODING).replace(/^\uFEFF/, "");
    if (!text.trim()) return {};
    return JSON.parse(text);
  }
  let text = "";
  for await (const chunk of process.stdin) text += chunk;
  if (!text.trim()) return {};
  return JSON.parse(text);
}

async function configure(input) {
  const priorDeployment = readJson(DEPLOYMENT_FILE, {});
  const localOnly = input.localOnly === true;
  const priorProvider = normalizeTunnelProvider(priorDeployment.tunnelProvider || "ngrok");
  const tunnelProvider = normalizeTunnelProvider(input.tunnelProvider || priorProvider);
  if(input.cloudflareQuicEnabled!==undefined&&typeof input.cloudflareQuicEnabled!=="boolean")
    throw new Error("Invalid Cloudflare QUIC setting; expected boolean.");
  const cloudflareQuicEnabled = input.cloudflareQuicEnabled===undefined ? priorDeployment.cloudflareQuicEnabled===true : input.cloudflareQuicEnabled===true;
  const priorToolMode = normalizeToolMode(priorDeployment.toolMode || "codex");
  const toolMode = normalizeToolMode(input.toolMode || priorToolMode);
  const requestedScope = input.fileScopeMode;
  if (requestedScope !== undefined && !["selected","all"].includes(requestedScope)) {
    throw new Error("Invalid file access scope; choose selected directories or all accessible directories.");
  }
  const operationMode = input.operationMode;
  if (requestedScope !== undefined && !["standard", "full", "custom"].includes(operationMode)) {
    throw new Error("Invalid operation rights preset; choose standard, full or custom.");
  }
  const normalizedPermissions = requestedScope !== undefined && operationMode === "standard"
    ? normalizePermissionSettings({ profile: "workspace" })
    : requestedScope !== undefined && operationMode === "full"
      ? normalizePermissionSettings({ profile: "full-access" })
      : normalizePermissionSettings(input.permissions, priorDeployment.permissions);
  // Dev5 UI separates file access scope from operation rights. Do not let
  // workspace/full-access presets silently override the chosen directory
  // boundary. Older clients without fileScopeMode keep their old behavior.
  const permissions = requestedScope === undefined ? normalizedPermissions : {
    ...normalizedPermissions,
    profile: "custom",
    allowExternalPaths: requestedScope === "all",
  };
  const features = normalizeFeatureSettings(input.features, priorDeployment.features);
  // MCP OAuth needs a syntactically valid issuer even when no public tunnel
  // exists. Use the actual loopback origin for first-run local-only setups;
  // an empty origin would make mcpAuthRouter(new URL(...)) fail at startup.
  const requestedPort = Number(input.port || 7676);
  const publicBaseUrl = localOnly ? `http://127.0.0.1:${requestedPort}` : normalizePublicBaseUrl(input.publicBaseUrl);
  const providerUrls = {
    ngrok: String(priorDeployment.providerUrls?.ngrok || "").trim(),
    cloudflare: String(priorDeployment.providerUrls?.cloudflare || "").trim(),
  };
  if (!providerUrls[priorProvider] && priorDeployment.publicBaseUrl) {
    providerUrls[priorProvider] = String(priorDeployment.publicBaseUrl).trim();
  }
  if (!localOnly) providerUrls[tunnelProvider] = publicBaseUrl;
  const port = Number(input.port || 7676);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error("Port must be an integer from 1024 to 65535.");
  }
  const allDirectories = requestedScope === undefined
    ? input.allowAllFixedDrives === true : requestedScope === "all";
  const permissionMode = allDirectories ? "all-drive-roots" : "selected-roots";
  const previousSelectedRoots = Array.isArray(priorDeployment.selectedRoots)
    ? priorDeployment.selectedRoots
    : priorDeployment.permissionMode === "all-drive-roots" ? []
    : readJson(CONFIG_FILE, {}).allowedRoots || [];
  // Explicit selections are remembered even while all-directory mode is
  // active, so switching back restores the actual projects, not C:\, D:\...
  const selectedRoots = Array.isArray(input.allowedRoots)
    ? input.allowedRoots : previousSelectedRoots;
  if (!allDirectories && !selectedRoots.length) {
    throw new Error("Select at least one existing working directory or choose all directories.");
  }
  // All-directory mode must not be blocked by an unplugged/offline project
  // volume in the remembered list. Validate its existence only when the
  // user explicitly switches back to selected-directory scope.
  const verifiedSelectedRoots = allDirectories
    ? [...new Set(selectedRoots.map((item) => String(item || "").trim())
      .filter((item) => item && path.isAbsolute(item)).map((item) => path.resolve(item)))]
    : normalizeRoots(selectedRoots);
  const allowedRoots = normalizeRoots(permissionMode === "all-drive-roots" ? fixedDrives() : verifiedSelectedRoots);
  const priorAuth = readJson(AUTH_FILE, {});
  let ownerToken = String(input.ownerToken || "").trim();
  let generatedOwnerToken = false;
  if (!ownerToken) ownerToken = String(priorAuth.ownerToken || "").trim();
  if (!ownerToken) {
    ownerToken = crypto.randomBytes(32).toString("base64url");
    generatedOwnerToken = true;
  }
  if (ownerToken.length < 16) throw new Error("Owner Password must contain at least 16 characters.");

  let ngrokToken = validateNgrokToken(input.ngrokToken);
  if (!ngrokToken) ngrokToken = existingNgrokToken();
  const ngrokProxyUrl = normalizeNgrokProxyUrl(input.ngrokProxyUrl);
  const ngrokConnectCasHost = Boolean(input.ngrokConnectCasHost);
  const tunnelNetworkCompatibility = input.tunnelNetworkCompatibility !== false;
  if (!localOnly && tunnelProvider === "ngrok" && !ngrokToken) {
    throw new Error("Enter an ngrok Authtoken for the first ngrok deployment.");
  }

  let cloudflareToken = validateCloudflareToken(input.cloudflareToken);
  if (!cloudflareToken) cloudflareToken = existingCloudflareToken();
  if (!localOnly && tunnelProvider === "cloudflare" && !cloudflareToken) {
    throw new Error("Enter a Cloudflare named Tunnel Token for the first Cloudflare deployment.");
  }

  if (!localOnly && tunnelProvider === "cloudflare") await ensureCloudflaredRuntime();
  if (localOnly) ensureLocalRuntime(); else ensureRuntime(tunnelProvider);
  const bundledPlugins = seedBundledPlugins();

  backupFiles([CONFIG_FILE, AUTH_FILE, NGROK_CONFIG, CLOUDFLARE_TOKEN_FILE, DEPLOYMENT_FILE]);
  fs.mkdirSync(STATE_DIR, { recursive: true });
  fs.mkdirSync(RUN_DIR, { recursive: true });
  fs.mkdirSync(path.join(ROOT, "logs"), { recursive: true });
  fs.mkdirSync(REPORTS_DIR, { recursive: true });

  writeJson(CONFIG_FILE, {
    host: "127.0.0.1",
    port,
    allowedRoots,
    publicBaseUrl,
    stateDir: STATE_DIR,
    subagents: false,
    permissions,
    features,
  });
  writeJson(AUTH_FILE, { ownerToken });
  if (ngrokToken) {
    const ngrokAgentLines = [
      `  authtoken: ${JSON.stringify(ngrokToken)}`,
      ...(ngrokProxyUrl ? [`  proxy_url: ${JSON.stringify(ngrokProxyUrl)}`] : []),
      ...(ngrokConnectCasHost ? ["  connect_cas: host"] : []),
    ];
    writeAtomic(NGROK_CONFIG, `version: "3"\nagent:\n${ngrokAgentLines.join("\n")}\n`);
  }
  if (cloudflareToken) writeAtomic(CLOUDFLARE_TOKEN_FILE, `${cloudflareToken}\n`);
  writeJson(DEPLOYMENT_FILE, {
    formatVersion: 5,
    localOnly,
    tunnelProvider,
    cloudflareQuicEnabled,
    toolMode,
    permissions,
    features,
    providerUrls,
    publicBaseUrl,
    port,
    permissionMode,
    selectedRoots: verifiedSelectedRoots,
    operationMode: requestedScope !== undefined ? operationMode : undefined,
    ngrokProxyConfigured: Boolean(ngrokProxyUrl),
    tunnelNetworkCompatibility,
    ngrokConnectCasHost,
    cloudflaredVersion: tunnelProvider === "cloudflare" ? CLOUDFLARED_VERSION : null,
    taskNames: { mcp: TASK_MCP, tunnel: TASK_TUNNEL },
    configuredAt: new Date().toISOString(),
  });
  for (const item of [CONFIG_DIR, AUTH_FILE, NGROK_CONFIG, CLOUDFLARE_TOKEN_FILE, STATE_DIR, RUN_DIR]) restrictAcl(item);

  return {
    ok: true,
    tunnelProvider,
    cloudflareQuicEnabled,
    toolMode,
    permissions,
    features,
    bundledPlugins,
    providerUrls,
    publicBaseUrl,
    mcpUrl: localOnly ? `http://127.0.0.1:${port}/mcp` : `${publicBaseUrl}/mcp`,
    port,
    allowedRoots,
    permissionMode,
    selectedRoots: verifiedSelectedRoots,
    ngrokProxyUrl,
    tunnelNetworkCompatibility,
    ngrokConnectCasHost,
    cloudflaredVersion: tunnelProvider === "cloudflare" ? CLOUDFLARED_VERSION : null,
    configDir: CONFIG_DIR,
    authFile: AUTH_FILE,
    generatedOwnerToken,
    ownerToken: generatedOwnerToken ? ownerToken : null,
    preservedOAuthState: fs.existsSync(path.join(STATE_DIR, "devspace.sqlite")),
  };
}

function autoContinuationEnabled() {
  try { return readJson(AUTO_CONTINUATION_FILE, { enabled: false }).enabled === true; }
  catch { return false; }
}

function setAutoContinuation(input) {
  if (typeof input?.enabled !== "boolean")
    throw new Error("set-auto-continuation requires boolean enabled.");
  writeJson(AUTO_CONTINUATION_FILE, {
    formatVersion: 1,
    enabled: input.enabled,
    updatedAt: new Date().toISOString(),
  });
  return { ok: true, enabled: autoContinuationEnabled(), requiresRestart: false };
}
function forcedModelWorkflowEnabled() {
  const policy=readJson(MODEL_WORKFLOW_FILE,{formatVersion:1,enabled:false});
  if(policy.formatVersion!==1||typeof policy.enabled!=='boolean')
    throw new Error("Model workflow settings are corrupt; refusing implicit fallback.");
  return policy.enabled;
}
function setModelWorkflow(input){
  if(typeof input?.enabled!=='boolean')
    throw new Error("set-model-workflow requires boolean enabled.");
  if(input.enabled){
    const profiles=readJson(MODEL_PROVIDERS_FILE,{version:1,models:[]});
    if(profiles.version!==1||!Array.isArray(profiles.models))
      throw new Error("Model provider configuration is invalid.");
    const available=profiles.models.some(model=>
      model.allowCalls!==false && ['worker','planner','reviewer'].includes(model.role) && model.api==='chat'
      && typeof model.model==='string' && model.model.trim()
      && (!model.encryptedKey||model.workerEncryptedKey) && typeof model.baseUrl==='string');
    if(!available)
      throw new Error("无法开启强制模型工作流：请在模型提供商中启用至少一个可调用的 Chat Completions Worker 或 Agent。");
  }
  writeJson(MODEL_WORKFLOW_FILE,{
    formatVersion:1,enabled:input.enabled,updatedAt:new Date().toISOString(),
  });
  return {ok:true,enabled:forcedModelWorkflowEnabled(),requiresRestart:false};
}

function setComputerUse(input) {
  const enabled = Boolean(input?.enabled);
  const deployment = readJson(DEPLOYMENT_FILE, {});
  const config = readJson(CONFIG_FILE, null);
  const permissions = normalizePermissionSettings(
    deployment.permissions || config?.permissions || { profile: "workspace" },
  );
  if (enabled && !permissions.allowComputerUse) {
    throw new Error("Computer Use requires full-access or a custom profile that allows desktop control.");
  }
  const features = normalizeFeatureSettings(
    { ...(deployment.features || config?.features || {}), computerUse: enabled },
    deployment.features || config?.features || {},
  );

  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  backupFiles([DEPLOYMENT_FILE, ...(config ? [CONFIG_FILE] : [])]);
  writeJson(DEPLOYMENT_FILE, { ...deployment, features });
  if (config) writeJson(CONFIG_FILE, { ...config, features });

  const currentLease = readJson(UI_LEASE_FILE, null);
  if (currentLease?.leaseId) {
    const updatedLease = { ...currentLease, computerUseEnabled: enabled };
    writeJson(UI_LEASE_FILE, updatedLease);
    restrictAcl(UI_LEASE_FILE);
  }
  let broker;
  if (!enabled) {
    cancelComputerUseRequests(currentLease?.leaseId || null, "Computer Use is disabled in the local DevSpace Portable UI.");
    broker = { ...stopComputerUseBroker(), ready: false, running: false, disabled: true, reason: "disabled" };
  } else if (currentLease?.leaseId && Date.parse(String(currentLease.expiresAt || "")) > Date.now()) {
    broker = ensureComputerUseBroker(currentLease);
  } else {
    broker = { ready: false, running: false, reason: "no-active-ui" };
  }
  return { ok: true, enabled, computerUseEnabled: enabled, features, broker };
}

function uiLeaseValue(existing = {}) {
  const now = new Date();
  const uiPid = Number(process.env.DEVSPACE_NATIVE_UI_PID || existing.uiPid || 0);
  const nativeQueueWorker = process.env.DEVSPACE_NATIVE_UI_QUEUE_WORKER === "1"
    || Boolean(existing.nativeQueueWorker);
  return {
    formatVersion: 1,
    leaseId: existing.leaseId || crypto.randomUUID(),
    uiPid: Number.isInteger(uiPid) && uiPid > 0 ? uiPid : null,
    nativeQueueWorker,
    openedAt: existing.openedAt || now.toISOString(),
    lastHeartbeatAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + UI_LEASE_TTL_MS).toISOString(),
    portableVersion: PORTABLE_VERSION,
    portableDisplayVersion: PORTABLE_DISPLAY_VERSION,
    computerUseEnabled: computerUseRuntimeEnabled(),
  };
}

function openUiLease() {
  fs.mkdirSync(RUN_DIR, { recursive: true });
  fs.mkdirSync(COMPUTER_USE_REQUESTS, { recursive: true });
  fs.mkdirSync(COMPUTER_USE_RESPONSES, { recursive: true });
  const current = readJson(UI_LEASE_FILE, null);
  const callerPid = Number(process.env.DEVSPACE_NATIVE_UI_PID || 0);
  const currentActive = Boolean(current?.leaseId && Date.parse(String(current.expiresAt || "")) > Date.now());
  const sameUi = currentActive && Number(current?.uiPid || 0) === callerPid && callerPid > 0;
  if (!sameUi && current?.leaseId) {
    cancelComputerUseRequests(current.leaseId);
    stopComputerUseBroker(current.leaseId);
  }
  const lease = uiLeaseValue(sameUi ? current : {});
  writeJson(UI_LEASE_FILE, lease);
  restrictAcl(UI_LEASE_FILE);
  restrictAcl(COMPUTER_USE_DIR);
  if (!computerUseRuntimeEnabled()) {
    stopComputerUseBroker();
    return {
      ...lease,
      computerUseEnabled: false,
      broker: { ready: false, running: false, disabled: true, reason: "disabled" },
    };
  }
  return { ...lease, computerUseEnabled: true, broker: ensureComputerUseBroker(lease) };
}

function brokerErrorText(value) {
  return String(value || "")
    .replace(/\bBearer\s+[A-Za-z0-9._~+\/-]+=*/gi, "Bearer <redacted>")
    .replace(/((?:password|passwd|pwd|token|secret|authorization|api[_-]?key)\s*[:=]\s*)[^\s,;]+/gi, "$1<redacted>")
    .slice(-8_000);
}

function cleanupComputerUseBroker() {
  const now = Date.now();
  if (now - lastComputerUseCleanupAt < COMPUTER_USE_CLEANUP_INTERVAL_MS) return;
  lastComputerUseCleanupAt = now;
  for (const directory of [COMPUTER_USE_REQUESTS, COMPUTER_USE_RESPONSES]) {
    if (!fs.existsSync(directory)) continue;
    for (const name of fs.readdirSync(directory)) {
      const file = path.join(directory, name);
      try {
        if (now - fs.statSync(file).mtimeMs > COMPUTER_USE_STALE_MS) fs.rmSync(file, { recursive: true, force: true });
      } catch {}
    }
  }
}

function writeComputerUseResponse(requestId, value) {
  writeJson(path.join(COMPUTER_USE_RESPONSES, `${requestId}.json`), {
    formatVersion: 1,
    requestId,
    completedAt: new Date().toISOString(),
    ...value,
  });
}

function parseLastJsonLine(output, label) {
  const line = String(output || "").trim().split(/\r?\n/).filter(Boolean).at(-1);
  if (!line) return {};
  try {
    return JSON.parse(line);
  } catch (error) {
    throw new Error(`${label} returned invalid JSON: ${brokerErrorText(line)}`);
  }
}

function runComputerInput(request, inputFile, outputFile) {
  const actionPayload = {
    ...request,
    payload: {
      ...(request.payload || {}),
      screenshotAfter: false,
    },
  };
  if (fs.existsSync(COMPUTER_USE_INPUT)) {
    const payload = actionPayload.payload;
    const args = ["--action", String(payload.action || "")];
    if (Number.isInteger(payload.x)) args.push("--x", String(payload.x));
    if (Number.isInteger(payload.y)) args.push("--y", String(payload.y));
    if (Number.isInteger(payload.delta)) args.push("--delta", String(payload.delta));
    if (payload.expectedDesktop) {
      const bounds = payload.expectedDesktop;
      args.push("--desktop-bounds", ...["left", "top", "width", "height"].map(key => String(bounds[key])));
    }
    if (Number.isInteger(payload.delayMs)) args.push("--delay", String(payload.delayMs));
    for (const key of Array.isArray(payload.keys) ? payload.keys : []) {
      args.push("--key", String(key));
    }
    const textFile = `${inputFile}.text-utf8`;
    if (String(payload.action || "") === "type_text") {
      fs.writeFileSync(textFile, String(payload.text || ""), { encoding: "utf8", mode: 0o600 });
      args.push("--text-file", textFile);
    }
    try {
      const result = childProcess.spawnSync(COMPUTER_USE_INPUT, args, {
        encoding: "utf8",
        windowsHide: true,
        timeout: 10_000,
        maxBuffer: 1024 * 1024,
      });
      if (result.status !== 0 || result.error) {
        throw new Error(brokerErrorText(result.error?.message || result.stderr || `Computer Use native input helper exited with ${result.status}`));
      }
      return {
        metadata: parseLastJsonLine(result.stdout, "Computer Use native input helper"),
        stderr: brokerErrorText(result.stderr),
      };
    } finally {
      fs.rmSync(textFile, { force: true });
    }
  }
  writeJson(inputFile, actionPayload);
  const result = childProcess.spawnSync(POWERSHELL_EXE, [
    "-NoLogo",
    "-NoProfile",
    "-NonInteractive",
    "-ExecutionPolicy",
    "Bypass",
    "-File",
    COMPUTER_USE_HELPER,
    "-InputFile",
    inputFile,
    "-OutputFile",
    outputFile,
  ], {
    encoding: "utf8",
    windowsHide: true,
    timeout: 20_000,
    maxBuffer: 1024 * 1024,
  });
  if (result.status !== 0 || result.error) {
    throw new Error(brokerErrorText(result.error?.message || result.stderr || `Computer Use input helper exited with ${result.status}`));
  }
  return {
    metadata: parseLastJsonLine(result.stdout, "Computer Use input helper"),
    stderr: brokerErrorText(result.stderr),
  };
}

function requireLiveComputerUseRequest(request) {
  const current = readJson(UI_LEASE_FILE, null);
  if (current?.leaseId !== request.leaseId || current?.computerUseEnabled !== true
      || !(Date.parse(current.expiresAt) > Date.now()) || !computerUseRuntimeEnabled()) {
    throw new Error("The active Computer Use lease was closed, disabled or expired.");
  }
  if (request.expiresAt && !(Date.parse(request.expiresAt) > Date.now())) {
    throw new Error("The Computer Use request expired.");
  }
}

function runComputerSequence(request, inputFile, outputFile) {
  const { steps } = request.payload;
  const supported = new Set(["move", "click", "double_click", "right_click", "scroll", "keypress", "type_text"]);
  if (!Array.isArray(steps) || !steps.length || steps.length > 50
      || steps.some(step => !supported.has(step?.action))) {
    throw new Error("Computer Use sequence requires 1 to 50 supported input actions.");
  }
  const actions = [];
  const diagnostics = [];
  let metadata = {};
  for (const step of steps) {
    try {
      requireLiveComputerUseRequest(request);
      const result = runComputerInput({ ...request, payload: { ...step, expectedDesktop: request.payload.expectedDesktop } }, inputFile, outputFile);
      metadata = result.metadata;
      if (result.stderr) diagnostics.push(result.stderr);
      actions.push(step.action);
    } catch (error) {
      throw new Error(`Computer Use sequence stopped at step ${actions.length + 1} (${step.action}); ${actions.length}/${steps.length} steps confirmed. Take a new snapshot before retrying any input. ${error.message}`);
    }
  }
  return { metadata: { ...metadata, steps: actions.length, actions }, stderr: diagnostics.join("\n") };
}

function captureComputerScreen(imageFile) {
  if (!fs.existsSync(COMPUTER_USE_CAPTURE)) {
    throw new Error(`Desktop capture helper is missing: ${COMPUTER_USE_CAPTURE}`);
  }
  fs.rmSync(imageFile, { force: true });
  const result = childProcess.spawnSync(COMPUTER_USE_CAPTURE, [imageFile], {
    encoding: "utf8",
    windowsHide: true,
    timeout: 20_000,
    maxBuffer: 1024 * 1024,
  });
  if (result.status !== 0 || result.error || !fs.existsSync(imageFile)) {
    fs.rmSync(imageFile, { force: true });
    throw new Error(brokerErrorText(result.error?.message || result.stderr || `Desktop capture helper exited with ${result.status}`));
  }
  return {
    metadata: parseLastJsonLine(result.stdout, "Desktop capture helper"),
    stderr: brokerErrorText(result.stderr),
  };
}

let lastComputerInput;
const computerSettleSleep = new Int32Array(new SharedArrayBuffer(4));
function computerInputSettleMs(payload) {
  const steps = payload.action === "sequence" ? payload.steps : [payload];
  return Math.max(0, ...steps.map(step => {
    if (step.action === "move" || step.action === "broker_probe") return 0;
    if (step.action === "keypress" && step.keys?.some(key => /^(F5|CTRL\+R)$/i.test(key))) return 600;
    return step.action === "scroll" ? 300 : 240;
  }));
}

function captureAfterRender(request, imageFile, capture = captureComputerScreen) {
  const now = Date.now();
  const recent = lastComputerInput?.leaseId === request.leaseId && now-lastComputerInput.at<1200;
  const minimum = request.payload.settleMs ?? (recent ? lastComputerInput.minimum : 0);
  if (!Number.isInteger(minimum) || minimum < 0 || minimum > 5000)
    throw new Error("settleMs must be an integer between 0 and 5000.");
  if (minimum <= 0) return capture(imageFile);
  const waitUntil = request.payload.settleMs === undefined ? lastComputerInput.at+minimum : now+minimum;
  function checkFrame() {
    requireLiveComputerUseRequest(request);
    return capture(imageFile);
  }
  Atomics.wait(computerSettleSleep, 0, 0, Math.max(0, waitUntil-Date.now()));
  let result = checkFrame();
  let previous = fs.readFileSync(imageFile);
  const confirmationDeadline = Date.now()+850;
  let settled = false;
  for(let samples=1; samples<4 && Date.now()<confirmationDeadline; samples++){
    Atomics.wait(computerSettleSleep, 0, 0, 125);
    result = checkFrame();
    const frame = fs.readFileSync(imageFile);
    if (frame.equals(previous)) { settled = true; break; }
    previous = frame;
  }
  return { ...result, metadata: { ...result.metadata, screenshotSettled: settled, observationWaitMs: Date.now()-now } };
}

function processComputerUseRequests(lease, { onActivity } = {}) {
  cleanupComputerUseBroker();
  if (!lease?.computerUseEnabled || !computerUseRuntimeEnabled()) {
    return { processed: 0, failed: 0, disabled: true, error: "computer-use-disabled" };
  }
  if (!fs.existsSync(COMPUTER_USE_INPUT) && !fs.existsSync(COMPUTER_USE_HELPER))
    return { processed: 0, failed: 0, error: "input helper missing" };
  fs.mkdirSync(COMPUTER_USE_REQUESTS, { recursive: true });
  fs.mkdirSync(COMPUTER_USE_RESPONSES, { recursive: true });
  let processed = 0;
  let failed = 0;
  const requests = fs.readdirSync(COMPUTER_USE_REQUESTS)
    .filter((name) => /^[0-9a-f-]{36}\.json$/i.test(name))
    .sort()
    .slice(0, 4);
  for (const name of requests) {
    const requestId = name.slice(0, -5);
    const source = path.join(COMPUTER_USE_REQUESTS, name);
    const working = path.join(COMPUTER_USE_REQUESTS, `${name}.working-${process.pid}`);
    try {
      fs.renameSync(source, working);
    } catch {
      continue;
    }
    let authorizedActivity = false;
    try {
      const request = readJson(working, {});
      if (request.requestId !== requestId || request.leaseId !== lease.leaseId) {
        writeComputerUseResponse(requestId, { success: false, error: "Computer Use request does not match the active local UI lease." });
        failed += 1;
        continue;
      }
      requireLiveComputerUseRequest(request);
      // Only a live, lease-authorized request may pulse the visible desktop
      // control indicator. The broker owns the signal, not arbitrary callers.
      authorizedActivity = true;
      try { onActivity?.("started"); } catch {}
      const imageFile = path.join(COMPUTER_USE_RESPONSES, `${requestId}.png`);
      const actionInputFile = path.join(COMPUTER_USE_REQUESTS, `${requestId}.action-${process.pid}.json`);
      const action = String(request.payload?.action || "");
      let metadata = { action, screenshot: false };
      let stderr = "";
      try {
        if (action !== "snapshot") {
          const inputResult = action === "sequence"
            ? runComputerSequence(request, actionInputFile, imageFile)
            : runComputerInput(request, actionInputFile, imageFile);
          metadata = { ...metadata, ...inputResult.metadata, action };
          stderr = inputResult.stderr;
          lastComputerInput = {leaseId:request.leaseId,at:Date.now(),minimum:computerInputSettleMs(request.payload)};
        }
        if (request.payload?.screenshotAfter !== false) {
          try {
            requireLiveComputerUseRequest(request);
            const captureResult = captureAfterRender(request, imageFile);
            metadata = { ...metadata, ...captureResult.metadata, action, screenshot: true };
            stderr = [stderr, captureResult.stderr].filter(Boolean).join("\n");
          } catch (error) {
            if (action === "snapshot") throw error;
            metadata.screenshotError = brokerErrorText(error?.message || error);
            metadata.recovery = "Request a new screenshot; do not repeat the preceding input.";
          }
        }
      } finally {
        fs.rmSync(actionInputFile, { force: true });
      }
      writeComputerUseResponse(requestId, {
        success: true,
        metadata,
        stderr,
      });
      processed += 1;
    } catch (error) {
      writeComputerUseResponse(requestId, { success: false, error: brokerErrorText(error?.message || error) });
      failed += 1;
    } finally {
      if (authorizedActivity) {
        try { onActivity?.("completed"); } catch {}
      }
      fs.rmSync(working, { force: true });
    }
  }
  return { processed, failed };
}

function cancelComputerUseRequests(leaseId = null, reason = "The local DevSpace Portable UI was closed.") {
  if (!fs.existsSync(COMPUTER_USE_REQUESTS)) return 0;
  let cancelled = 0;
  for (const name of fs.readdirSync(COMPUTER_USE_REQUESTS).filter((entry) => entry.endsWith(".json"))) {
    const file = path.join(COMPUTER_USE_REQUESTS, name);
    try {
      const request = readJson(file, {});
      if (leaseId && request.leaseId !== leaseId) continue;
      writeComputerUseResponse(request.requestId, { success: false, error: reason });
      fs.rmSync(file, { force: true });
      cancelled += 1;
    } catch {}
  }
  return cancelled;
}

function processExists(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
}

function processCreationTicks(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return 0;
  const script = [
    "$ErrorActionPreference='Stop'",
    `$p=$null;try{$p=Get-CimInstance Win32_Process -Filter "ProcessId=${pid}" -ErrorAction Stop}catch{try{$p=Get-WmiObject Win32_Process -Filter "ProcessId=${pid}" -ErrorAction Stop}catch{exit 4}}`,
    "if($null -eq $p){exit 3}",
    "$ticks=try{if($p.CreationDate -is [datetime]){$p.CreationDate.ToUniversalTime().Ticks}else{[Management.ManagementDateTimeConverter]::ToDateTime([string]$p.CreationDate).ToUniversalTime().Ticks}}catch{0}",
    "[Console]::Out.Write([string]$ticks)",
  ].join(";");
  const result = childProcess.spawnSync(POWERSHELL_EXE, [
    "-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script,
  ], {
    encoding: "utf8",
    windowsHide: true,
    timeout: 10_000,
  });
  if (result.status !== 0) return 0;
  const ticks = Number(String(result.stdout || "").trim());
  return Number.isFinite(ticks) && ticks > 0 ? ticks : 0;
}

function computerUseBrokerStatus(leaseId = null) {
  const state = readJson(COMPUTER_USE_BROKER_FILE, null);
  if (!state || !Number.isInteger(Number(state.pid))) {
    return { ready: false, running: false, reason: "not-started" };
  }
  const pid = Number(state.pid);
  const running = processExists(pid);
  const matchesLease = !leaseId || state.leaseId === leaseId;
  const initialized = state.status === "running";
  return {
    ...state,
    pid,
    running,
    ready: running && matchesLease && initialized,
    reason: !running
      ? "process-exited"
      : !matchesLease
        ? "lease-mismatch"
        : initialized
          ? null
          : "starting",
  };
}

function sleepSync(milliseconds) {
  const signal = new Int32Array(new SharedArrayBuffer(4));
  Atomics.wait(signal, 0, 0, milliseconds);
}

function recordedComputerUseBrokerProcess(state) {
  const pid = Number(state?.pid);
  if (!Number.isInteger(pid) || pid <= 0) return null;
  let processInfo = null;
  try {
    processInfo = portableProcessSnapshot().find((item) => item.pid === pid) || null;
  } catch {
    return null;
  }
  if (!processInfo) return null;
  const normalizedExecutable = String(processInfo.executablePath || "").replace(/\\/g, "/").toLowerCase();
  const normalizedNode = NODE_EXE.replace(/\\/g, "/").toLowerCase();
  const normalizedCommand = String(processInfo.commandLine || "").replace(/\\/g, "/").toLowerCase();
  const normalizedBrokerScript = COMPUTER_USE_BROKER_SCRIPT.replace(/\\/g, "/").toLowerCase();
  const leaseId = String(state?.leaseId || "").trim().toLowerCase();
  if (normalizedExecutable !== normalizedNode) return null;
  if (!normalizedCommand.includes(normalizedBrokerScript)) return null;
  if (leaseId && !normalizedCommand.includes(leaseId)) return null;
  return processInfo;
}

function stopComputerUseBroker(leaseId = null) {
  const state = readJson(COMPUTER_USE_BROKER_FILE, null);
  if (!state || (leaseId && state.leaseId !== leaseId)) {
    return { stopped: false, reason: state ? "lease-mismatch" : "not-started" };
  }
  const pid = Number(state.pid);
  const brokerProcess = processExists(pid) ? recordedComputerUseBrokerProcess(state) : null;
  if (brokerProcess) {
    childProcess.spawnSync("taskkill.exe", ["/PID", String(pid), "/F"], {
      encoding: "utf8",
      windowsHide: true,
      timeout: 10_000,
    });
  }
  fs.rmSync(COMPUTER_USE_BROKER_FILE, { force: true });
  if (!brokerProcess && processExists(pid)) {
    return {
      stopped: false,
      pid: Number.isInteger(pid) ? pid : null,
      staleRecordRemoved: true,
      reason: "pid-identity-mismatch",
    };
  }
  return { stopped: true, pid: Number.isInteger(pid) ? pid : null };
}

function startComputerUseBroker(lease) {
  if (!fs.existsSync(COMPUTER_USE_BROKER_SCRIPT)) {
    return { ready: false, running: false, reason: "broker-script-missing" };
  }
  if ((!fs.existsSync(COMPUTER_USE_INPUT) && !fs.existsSync(COMPUTER_USE_HELPER))
      || !fs.existsSync(COMPUTER_USE_CAPTURE)) {
    return { ready: false, running: false, reason: "computer-use-helper-missing" };
  }
  const existing = computerUseBrokerStatus(lease.leaseId);
  if (existing.ready) return existing;
  stopComputerUseBroker();
  fs.mkdirSync(COMPUTER_USE_DIR, { recursive: true });
  const child = childProcess.spawn(NODE_EXE, [COMPUTER_USE_BROKER_SCRIPT, lease.leaseId], {
    cwd: ROOT,
    detached: true,
    windowsHide: true,
    stdio: "ignore",
    env: {
      ...process.env,
      DEVSPACE_PORTABLE_ROOT: ROOT,
      DEVSPACE_COMPUTER_USE_LEASE_ID: lease.leaseId,
    },
  });
  child.unref();
  // The broker is the sole writer of its readiness record. The record
  // inherits the restricted Computer Use directory ACL set by openUiLease.
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const status = computerUseBrokerStatus(lease.leaseId);
    if (status.ready && status.pid === child.pid) return status;
    if (!processExists(child.pid)) {
      return {ready:false, running:false, pid:child.pid, reason:"process-exited"};
    }
    sleepSync(25);
  }
  const status = computerUseBrokerStatus(lease.leaseId);
  return status.pid === child.pid
    ? status : {ready:false, running:processExists(child.pid), pid:child.pid, reason:"starting"};
}

function ensureComputerUseBroker(lease) {
  if (lease?.nativeQueueWorker && processExists(Number(lease.uiPid))) {
    stopComputerUseBroker();
    return {
      ready: true,
      running: true,
      status: "running",
      pid: Number(lease.uiPid),
      leaseId: lease.leaseId,
      transport: "native-ui-file-queue",
      reason: null,
    };
  }
  const status = computerUseBrokerStatus(lease.leaseId);
  return status.ready ? status : startComputerUseBroker(lease);
}

function heartbeatUiLease(input) {
  const current = readJson(UI_LEASE_FILE, null);
  if (!current || !current.leaseId || current.leaseId !== String(input.leaseId || "")) {
    const recovered = openUiLease();
    return { ...recovered, recovered: true };
  }
  const lease = uiLeaseValue(current);
  writeJson(UI_LEASE_FILE, lease);
  if (!computerUseRuntimeEnabled()) {
    stopComputerUseBroker();
    return {
      ...lease,
      computerUseEnabled: false,
      broker: { ready: false, running: false, disabled: true, reason: "disabled" },
    };
  }
  return { ...lease, computerUseEnabled: true, broker: ensureComputerUseBroker(lease) };
}

function closeUiLease(input) {
  const current = readJson(UI_LEASE_FILE, null);
  if (current && current.leaseId === String(input.leaseId || "")) {
    const cancelledComputerUse = cancelComputerUseRequests(current.leaseId);
    const broker = stopComputerUseBroker(current.leaseId);
    fs.rmSync(UI_LEASE_FILE, { force: true });
    return { closed: true, leaseId: current.leaseId, cancelledComputerUse, broker };
  }
  return { closed: false, leaseId: input.leaseId || null };
}

function uiLeaseStatus() {
  const current = readJson(UI_LEASE_FILE, null);
  if (!current) return { active: false, reason: "closed" };
  const active = Date.parse(String(current.expiresAt || "")) > Date.now();
  return {
    ...current,
    active,
    reason: active ? null : "heartbeat expired",
    computerUseEnabled: computerUseRuntimeEnabled() && current.computerUseEnabled === true,
    broker: computerUseRuntimeEnabled() && current.computerUseEnabled === true
      ? computerUseBrokerStatus(current.leaseId)
      : { ready: false, running: false, disabled: true, reason: "disabled" },
  };
}

async function uiRuntimePoll(input = {}) {
  const lease = heartbeatUiLease({ leaseId: input.leaseId });
  const value = { lease };
  if (input.dashboard === true) value.dashboard = await dashboardStatus();
  if (input.continuations === true) {
    value.continuations = await runContinuationAdmin("list", {
      includeTerminal: input.includeTerminal === true,
      includeProvisional: input.includeProvisional === true,
      limit: input.limit || 300,
    });
  }
  return value;
}

function xmlEscape(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function currentUserSid() {
  const whoamiExe = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "whoami.exe");
  const output = runProgram(whoamiExe, ["/user", "/fo", "csv", "/nh"]).output.trim();
  const quoted = Array.from(output.matchAll(/"([^"]*)"/g), (match) => match[1]);
  const sid = quoted[quoted.length - 1];
  if (!/^S-1-/.test(sid || "")) throw new Error(`Unable to resolve current user SID: ${output}`);
  return sid;
}

function taskXml(description, commandFile, delay) {
  const sid = currentUserSid();
  const launcher = path.join(ROOT, "scripts", "hidden-launch.vbs");
  const argumentsText = `//B //NoLogo "${launcher}" "${commandFile}"`;
  const delayXml = delay ? `\n      <Delay>${delay}</Delay>` : "";
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.4" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Author>${xmlEscape(currentWindowsUser())}</Author><Description>${xmlEscape(description)}</Description></RegistrationInfo>
  <Triggers><LogonTrigger><Enabled>true</Enabled><UserId>${xmlEscape(sid)}</UserId>${delayXml}</LogonTrigger></Triggers>
  <Principals><Principal id="Author"><UserId>${xmlEscape(sid)}</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <IdleSettings><StopOnIdleEnd>false</StopOnIdleEnd><RestartOnIdle>false</RestartOnIdle></IdleSettings>
    <AllowStartOnDemand>true</AllowStartOnDemand><Enabled>true</Enabled><Hidden>false</Hidden>
    <RunOnlyIfIdle>false</RunOnlyIfIdle><WakeToRun>false</WakeToRun><ExecutionTimeLimit>PT0S</ExecutionTimeLimit><Priority>7</Priority>
    <RestartOnFailure><Interval>PT1M</Interval><Count>3</Count></RestartOnFailure>
  </Settings>
  <Actions Context="Author"><Exec><Command>wscript.exe</Command><Arguments>${xmlEscape(argumentsText)}</Arguments><WorkingDirectory>${xmlEscape(ROOT)}</WorkingDirectory></Exec></Actions>
</Task>
`;
}

let cachedWindowsTextEncoding = null;

function windowsTextEncoding() {
  if (cachedWindowsTextEncoding) return cachedWindowsTextEncoding;
  const configured = String(process.env.DEVSPACE_WINDOWS_TEXT_ENCODING || "").trim().toLowerCase();
  if (configured) {
    cachedWindowsTextEncoding = configured;
    return cachedWindowsTextEncoding;
  }
  const result = childProcess.spawnSync("cmd.exe", ["/d", "/c", "chcp"], {
    cwd: ROOT,
    encoding: null,
    windowsHide: true,
    timeout: 3000,
  });
  const digits = Buffer.concat([result.stdout || Buffer.alloc(0), result.stderr || Buffer.alloc(0)])
    .toString("latin1")
    .match(/\b(\d{3,5})\b/);
  const labels = {
    65001: "utf-8",
    936: "gbk",
    950: "big5",
    932: "shift_jis",
    949: "euc-kr",
    1252: "windows-1252",
  };
  cachedWindowsTextEncoding = labels[digits?.[1]] || "utf-8";
  return cachedWindowsTextEncoding;
}

function decodeProgramOutput(value, requestedEncoding = "windows") {
  if (!value) return "";
  if (typeof value === "string") return value;
  const buffer = Buffer.from(value);
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) return buffer.subarray(2).toString("utf16le");
  const sampleLength = Math.min(buffer.length, 200);
  let oddNulls = 0;
  for (let index = 1; index < sampleLength; index += 2) if (buffer[index] === 0) oddNulls += 1;
  if (sampleLength >= 8 && oddNulls > sampleLength / 6) return buffer.toString("utf16le").replace(/^\uFEFF/, "");
  const encoding = requestedEncoding === "windows" ? windowsTextEncoding() : requestedEncoding;
  try {
    return new TextDecoder(encoding).decode(buffer);
  } catch {
    return buffer.toString("utf8");
  }
}

function runProgram(file, args, options = {}) {
  const { ignoreExitCode = false, outputEncoding = "windows", ...spawnOptions } = options;
  const result = childProcess.spawnSync(file, args, {
    cwd: ROOT,
    encoding: null,
    windowsHide: true,
    ...spawnOptions,
  });
  const output = `${decodeProgramOutput(result.stdout, outputEncoding)}${decodeProgramOutput(result.stderr, outputEncoding)}`.trim();
  if (!ignoreExitCode && result.status !== 0) {
    throw new Error(`${path.basename(file)} ${args.join(" ")} failed (${result.status}): ${output}`);
  }
  return { status: result.status, output };
}

function runPortableUpdater(action, extraArguments = []) {
  if (!fs.existsSync(PORTABLE_UPDATER_FILE)) {
    throw new Error(`Portable updater is missing: ${PORTABLE_UPDATER_FILE}`);
  }
  const result = runProgram(POWERSHELL_EXE, [
    "-NoLogo",
    "-NoProfile",
    "-NonInteractive",
    "-ExecutionPolicy", "Bypass",
    "-File", PORTABLE_UPDATER_FILE,
    "-Action", action,
    "-Root", ROOT,
    "-Repository", UPDATE_REPOSITORY,
    "-CurrentVersion", PORTABLE_VERSION,
    ...extraArguments,
  ], {
    outputEncoding: "utf-8",
    timeout: action === "Stage" ? 3_900_000 : 120_000,
    maxBuffer: 16 * 1024 * 1024,
  });
  const lines = String(result.output || "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const jsonLine = [...lines].reverse().find((line) => line.startsWith("{") && line.endsWith("}"));
  if (!jsonLine) throw new Error(`Portable updater returned invalid output: ${result.output}`);
  try {
    return JSON.parse(jsonLine);
  } catch {
    throw new Error(`Portable updater returned invalid JSON: ${jsonLine}`);
  }
}

function launchPortableUpdate(input = {}) {
  const stagingPath = path.resolve(String(input.stagingPath || ""));
  const allowedPrefix = `${path.resolve(UPDATE_STAGING_ROOT)}${path.sep}`;
  if (!stagingPath.startsWith(allowedPrefix)) {
    throw new Error("stagingPath is outside the Portable update staging directory.");
  }
  const stagedUpdater = path.join(stagingPath, "portable-updater.ps1");
  const stageInfo = path.join(stagingPath, "stage-info.json");
  if (!fs.existsSync(stagedUpdater) || !fs.existsSync(stageInfo)) {
    throw new Error("The staged updater or stage metadata is missing.");
  }
  const uiPid = Number(input.uiPid || 0);
  if (!Number.isInteger(uiPid) || uiPid <= 0) throw new Error("uiPid must be a positive integer.");
  const ackFile = path.join(stagingPath, "apply-launch-ack.json");
  fs.rmSync(ackFile, { force: true });
  const updateTaskName = `DevSpace Portable Update ${crypto.randomBytes(16).toString("hex")}`;
  const taskXmlFile = path.join(stagingPath, "apply-task.xml");
  const taskArgs = [
    "-NoLogo",
    "-NoProfile",
    "-NonInteractive",
    "-ExecutionPolicy", "Bypass",
    "-File", stagedUpdater,
    "-Action", "Apply",
    "-Root", ROOT,
    "-Repository", UPDATE_REPOSITORY,
    "-CurrentVersion", PORTABLE_VERSION,
    "-StagingPath", stagingPath,
    "-UiPid", String(uiPid),
    "-LaunchAckPath", ackFile,
    "-UpdateTaskName", updateTaskName,
  ];
  const quoteArgument = (value) => `"${String(value).replace(/"/g, '\\"')}"`;
  const taskArgumentText = taskArgs.map(quoteArgument).join(" ");
  const sid = currentUserSid();
  const taskXmlContent = `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.4" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Author>${xmlEscape(currentWindowsUser())}</Author><Description>One-shot DevSpace Portable transactional update controller.</Description></RegistrationInfo>
  <Triggers />
  <Principals><Principal id="Author"><UserId>${xmlEscape(sid)}</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <IdleSettings><StopOnIdleEnd>false</StopOnIdleEnd><RestartOnIdle>false</RestartOnIdle></IdleSettings>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <Hidden>true</Hidden>
    <RunOnlyIfIdle>false</RunOnlyIfIdle>
    <WakeToRun>false</WakeToRun>
    <ExecutionTimeLimit>PT1H</ExecutionTimeLimit>
    <Priority>6</Priority>
  </Settings>
  <Actions Context="Author"><Exec><Command>${xmlEscape(POWERSHELL_EXE)}</Command><Arguments>${xmlEscape(taskArgumentText)}</Arguments><WorkingDirectory>${xmlEscape(ROOT)}</WorkingDirectory></Exec></Actions>
</Task>`;
  writeAtomic(taskXmlFile, `\uFEFF${taskXmlContent}`, "utf16le");
  runProgram("schtasks.exe", ["/create", "/tn", updateTaskName, "/xml", taskXmlFile, "/f"]);
  try {
    runProgram("schtasks.exe", ["/run", "/tn", updateTaskName]);
  } catch (error) {
    runProgram("schtasks.exe", ["/delete", "/tn", updateTaskName, "/f"], { ignoreExitCode: true });
    throw error;
  }
  const deadline = Date.now() + 12_000;
  let acknowledgement = null;
  while (Date.now() < deadline) {
    acknowledgement = readJson(ackFile, null);
    if (acknowledgement?.acknowledged && Number(acknowledgement.updaterPid) > 0) break;
    sleepSync(100);
  }
  if (!acknowledgement?.acknowledged || Number(acknowledgement.updaterPid) <= 0) {
    runProgram("schtasks.exe", ["/end", "/tn", updateTaskName], { ignoreExitCode: true });
    const taskStatus = runProgram("schtasks.exe", ["/query", "/tn", updateTaskName, "/v", "/fo", "list"], { ignoreExitCode: true }).output;
    runProgram("schtasks.exe", ["/delete", "/tn", updateTaskName, "/f"], { ignoreExitCode: true });
    const updateLogTail = safeLogTail(path.join(ROOT, "logs", "update.log"), 20);
    const launchError = [
      taskStatus ? `Task Scheduler state:\n${taskStatus}` : "",
      updateLogTail ? `Recent updater log:\n${updateLogTail}` : "",
    ].filter(Boolean).join("\n\n") || "No updater acknowledgement was written.";
    throw new Error(`Detached updater failed to acknowledge launch. The control center remains open and the staged update was not applied.\n${launchError}`);
  }
  return {
    launched: true,
    updaterPid: Number(acknowledgement.updaterPid),
    stagingPath,
    uiPid,
    acknowledged: true,
    acknowledgement,
    updateTaskName,
  };
}

function runPluginAdmin(command, payload = {}) {
  if (!fs.existsSync(PLUGIN_ADMIN_FILE)) {
    throw new Error(`Plugin admin runtime is missing: ${PLUGIN_ADMIN_FILE}`);
  }
  const result = runProgram(NODE_EXE, [PLUGIN_ADMIN_FILE, command], {
    input: JSON.stringify(payload),
    outputEncoding: "utf-8",
    maxBuffer: 64 * 1024 * 1024,
  });
  try {
    return JSON.parse(result.output || "{}");
  } catch {
    throw new Error(`Plugin admin returned invalid JSON: ${result.output}`);
  }
}

async function runReviewAdmin(action, payload = {}) {
  if (!fs.existsSync(REVIEW_MANAGER_FILE)) {
    throw new Error(`Review-session runtime is missing: ${REVIEW_MANAGER_FILE}`);
  }
  const moduleUrl = `${pathToFileURL(REVIEW_MANAGER_FILE).href}?mtime=${fs.statSync(REVIEW_MANAGER_FILE).mtimeMs}`;
  const reviewModule = await import(moduleUrl);
  return reviewModule.reviewAdmin({ stateDir: STATE_DIR, action, payload });
}

async function runMemoryAdmin(action, payload = {}) {
  const {validateMemoryWorkspaceRoot} = require("./memory-workspace-path.cjs");
  if (!fs.existsSync(DATABASE_CLIENT_FILE) || !fs.existsSync(MEMORY_STORE_FILE)) {
    throw new Error("Memory runtime is missing from the bundled DevSpace package.");
  }
  const databaseModule = await import(`${pathToFileURL(DATABASE_CLIENT_FILE).href}?mtime=${fs.statSync(DATABASE_CLIENT_FILE).mtimeMs}`);
  const memoryModule = await import(`${pathToFileURL(MEMORY_STORE_FILE).href}?mtime=${fs.statSync(MEMORY_STORE_FILE).mtimeMs}`);
  const database = databaseModule.openDatabase(STATE_DIR);
  try {
    const store = new memoryModule.MemoryStore(database.sqlite);
    if (action === "list") {
      return {
        memories: store.list({
          workspaceRoot: payload.workspaceRoot || undefined,
          includeGlobal: payload.includeGlobal !== false,
          query: payload.query || undefined,
          limit: payload.limit || 200,
        }),
      };
    }
    if (action === "upsert") {
      const scope = payload.scope === "global" ? "global" : "workspace";
      let workspaceRoot;
      if (scope === "workspace") {
        const config = readJson(CONFIG_FILE, {});
        workspaceRoot = validateMemoryWorkspaceRoot(payload.workspaceRoot, config.allowedRoots);
      }
      return {
        memory: store.upsert({
          id: payload.id || undefined,
          scope,
          workspaceRoot,
          title: payload.title,
          content: payload.content,
          tags: Array.isArray(payload.tags) ? payload.tags : [],
          allowSensitive: false,
        }),
      };
    }
    if (action === "delete") {
      return { memory: store.delete(String(payload.id || "")) };
    }
    throw new Error(`Unsupported memory admin action: ${action}`);
  } finally {
    database.close();
  }
}

async function runContinuationAdmin(action, payload = {}) {
  if (!fs.existsSync(DATABASE_CLIENT_FILE)) {
    throw new Error("Continuation runtime is missing from the bundled DevSpace package.");
  }
  const databaseModule = await import(`${pathToFileURL(DATABASE_CLIENT_FILE).href}?mtime=${fs.statSync(DATABASE_CLIENT_FILE).mtimeMs}`);
  const database = databaseModule.openDatabase(STATE_DIR);
  const parse = (value, fallback) => {
    try { return JSON.parse(String(value || "")); } catch { return fallback; }
  };
  // A shared ChatGPT Host estimate is informational: neither this preference
  // nor its lock modifies the Host's actual timeout or the sender's existing
  // learned-cutoff authorization. Exclude unrelated smoke-test Host profiles.
  const observedHostCutoff = () => {
    const profiles = database.sqlite.prepare(`
      select id, cutoff_samples_json, confirmed_turn_limit_ms,
        confirmed_turn_limit_at, last_timeout_at, timeout_samples
      from continuation_host_profiles where id like 'chatgpt@%'
      order by coalesce(last_timeout_at,confirmed_turn_limit_at,'') desc limit 32
    `).all();
    const observations = profiles.map((profile) => {
      const samples = parse(profile.cutoff_samples_json, []).map(Number)
        .filter((ms) => Number.isFinite(ms) && ms >= 60_000 && ms <= 240 * 60_000).sort((a, b) => a - b);
      const confirmed = Number(profile.confirmed_turn_limit_ms || 0);
      if (!samples.length && !(confirmed >= 60_000 && confirmed <= 240 * 60_000)) return null;
      const middle = Math.floor(samples.length / 2);
      const observedMs = samples.length
        ? (samples.length % 2 ? samples[middle] : (samples[middle - 1] + samples[middle]) / 2)
        : confirmed;
      const observedAt = [profile.last_timeout_at, profile.confirmed_turn_limit_at]
        .map((value) => String(value || '')).sort().pop() || '';
      return { minutes: Math.round(observedMs / 6000) / 10,
        fingerprint: `${profile.id}:${observedAt}:${samples.join(',')}:${confirmed}`,
        observedAt, sampleCount: samples.length || Number(profile.timeout_samples || 0),
        source: Number(profile.timeout_samples || 0) > 0 && profile.last_timeout_at === observedAt
          ? 'Host 超时观测' : '任务历史样本（未独立核实）' };
    }).filter(Boolean).sort((a, b) => b.observedAt.localeCompare(a.observedAt));
    return observations[0] || null;
  };
  const cutoffPreference = () => {
    let saved = {};
    try { saved = readJson(HOST_CUTOFF_ESTIMATE_FILE, {}) || {}; }
    catch { saved = {}; }
    const observed = observedHostCutoff();
    const manualMinutes = Number(saved.manualMinutes);
    const hasManual = saved.manualMinutes != null && Number.isFinite(manualMinutes)
      && manualMinutes >= 1 && manualMinutes <= 240;
    const locked = saved.locked === true && hasManual;
    const manuallyEditedThisObservation = hasManual
      && String(saved.observedFingerprint || '') === String(observed?.fingerprint || '');
    const minutes = locked || manuallyEditedThisObservation || (!observed && hasManual)
      ? manualMinutes : observed?.minutes ?? null;
    return {
      minutes, locked, hasEstimate: minutes !== null,
      source: locked ? '人工锁定' : manuallyEditedThisObservation || (!observed && hasManual)
        ? '人工参考值（未锁定）' : observed?.source || '暂无可用观测',
      observedMinutes: observed?.minutes ?? null,
      observedAt: observed?.observedAt || null,
      sampleCount: observed?.sampleCount || 0,
      // Do not expose internal signature or allow the client to forge it.
      informationalOnly: true,
    };
  };
  const taskFromRow = (row) => {
    const required = parse(row.required_milestones_json, []);
    const completed = parse(row.completed_milestones_json, []);
    const rawMode = String(row.continuation_mode || "compat").toLowerCase();
    const continuationMode = rawMode === "resident" ? "resident"
      : rawMode === "completion-driven" ? "completion-driven"
      : (rawMode === "timeout-recovery" || rawMode === "explicit-long") ? "timeout-recovery"
        : "compat";
    return {
      id: row.id,
      conversationScopeId: row.conversation_scope_id || "",
      workspaceId: row.workspace_id || "",
      objective: row.objective,
      state: row.state,
      continuationMode,
      requiredMilestones: required,
      completedMilestones: completed,
      evidence: parse(row.evidence_json, {}),
      continuationCount: Number(row.continuation_count || 0),
      maxContinuations: Number(row.max_continuations || 0),
      noProgressCount: Number(row.no_progress_count || 0),
      maxNoProgress: Number(row.max_no_progress || 0),
      continuationPending: [1, 3, 4, 5].includes(Number(row.continuation_pending || 0)),
      continuationWakePending: [2, 3, 4].includes(Number(row.continuation_pending || 0)),
      continuationDeliveryAwaitingAck: [4, 5].includes(Number(row.continuation_pending || 0)),
      ownerLocked: Boolean(row.owner_locked),
      ownerLockedAt: row.owner_locked_at || "",
      ownerControlNote: row.owner_control_note || "",
      waitingReason: row.waiting_reason || "",
      terminalReason: row.terminal_reason || "",
      deadlineAt: row.deadline_at || "",
      turnStartedAt: row.turn_started_at || "",
      lastModelActivityAt: row.last_model_activity_at || "",
      observedTurnBudgetMs: Number(row.observed_turn_budget_ms || 0),
      recommendedContinueAfterMs: Number(row.recommended_continue_after_ms || 0),
      hostTimeoutSamples: Number(row.host_timeout_samples || 0),
      confirmedTurnLimitMs: Number(row.confirmed_turn_limit_ms || 0),
      confirmedTurnLimitAt: row.confirmed_turn_limit_at || "",
      confirmedTurnLimitSource: row.confirmed_turn_limit_source || "",
      cutoffSamples: parse(row.cutoff_samples_json, []),
      cutoffEpoch: Number(row.cutoff_epoch || 0),
      cutoffRegimeChangedAt: row.cutoff_regime_changed_at || "",
      lastHostSignal: row.last_host_signal || "",
      lastActivityAt: row.last_activity_at || row.updated_at,
      lastContinuationAt: row.last_continuation_at || "",
      lastSendAttemptAt: row.last_send_attempt_at || "",
      lastSendResult: parse(row.last_send_result, {}),
      deliveryAckStartedAt: row.delivery_ack_started_at || "",
      deliveryAckRetryCount: Number(row.delivery_ack_retry_count || 0),
      deliveryAckRetryAfterAt: row.delivery_ack_retry_after_at || "",
      watchProcessHandles: parse(row.watch_process_handles_json, []),
      taskSource: row.task_source || "legacy",
      sourceTool: row.source_tool || "",
      contractVersion: Number(row.contract_version || 0),
      autoCreated: Boolean(row.auto_created),
      substantiveActivityCount: Number(row.substantive_activity_count || 0),
      turnLeaseId: row.turn_lease_id || "",
      turnLeaseExpiresAt: row.turn_lease_expires_at || "",
      stallState: row.stall_state || "ACTIVE",
      stallSuspectedAt: row.stall_suspected_at || "",
      stallProbeCount: Number(row.stall_probe_count || 0),
      stallLastProbeAt: row.stall_last_probe_at || "",
      stallArmedAt: row.stall_armed_at || "",
      stallEvidence: row.stall_evidence || "",
      lastAnchorMountedAt: row.last_anchor_mounted_at || "",
      anchorLeaseExpiresAt: row.anchor_lease_expires_at || "",
      unlimitedContinuations: Number(row.max_continuations || 0) <= 0,
      unlimitedWallClock: !row.deadline_at,
      progressCompleted: completed.length,
      progressRequired: required.length,
      progressPercent: required.length ? Math.min(100, Math.round(completed.length * 100 / required.length)) : 0,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  };
  try {
    if (action === 'cutoff-estimate-get') return { cutoffEstimate: cutoffPreference() };
    if (action === 'cutoff-estimate-set') {
      const old = cutoffPreference();
      const minutes = payload.minutes === undefined ? old.minutes : Number(payload.minutes);
      if (!Number.isFinite(minutes) || minutes < 1 || minutes > 240
          || Math.abs(minutes * 10 - Math.round(minutes * 10)) > 1e-7)
        throw new Error('Estimated Host cutoff must be 1.0 to 240.0 minutes in 0.1-minute steps.');
      if (typeof payload.locked !== 'boolean') throw new Error('Cutoff estimate lock must be a boolean.');
      const observed = observedHostCutoff();
      writeJson(HOST_CUTOFF_ESTIMATE_FILE, {
        formatVersion: 1, manualMinutes: minutes, locked: payload.locked,
        observedFingerprint: observed?.fingerprint || '', updatedAt: new Date().toISOString(),
      });
      return { ok: true, cutoffEstimate: cutoffPreference() };
    }
    if (action === "list") {
      const automaticOnly = payload.automaticOnly === true && payload.includeTerminal !== true;
      const automaticEnabled = autoContinuationEnabled();
      if (automaticOnly && !automaticEnabled) {
        return { tasks: [], cutoffEstimate: cutoffPreference(), activeCount: 0, autoContinuationEnabled: false };
      }
      const abandonedCutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      const abandonedAt = new Date().toISOString();
      database.sqlite.prepare(`
        update continuation_tasks
        set state='ABANDONED_AUTO_TASK', terminal_reason='stale-auto-task', continuation_pending=0,
          watch_process_handles_json='[]', owner_control_note='Auto-created task contract expired without substantive activity.', updated_at=?
        where auto_created=1 and task_source='legacy-auto' and owner_locked=0 and state='RUNNING' and continuation_pending=0
          and coalesce(watch_process_handles_json,'[]')='[]'
          and coalesce(last_activity_at,updated_at,created_at) < ?
      `).run(abandonedAt, abandonedCutoff);
      database.sqlite.prepare(`
        update continuation_tasks
        set state='ABANDONED_AUTO_TASK', terminal_reason='stale-provisional-auto-task', continuation_pending=0,
          watch_process_handles_json='[]', waiting_reason=null,
          owner_control_note='Provisional compatibility Task Contract expired without any visible anchor or substantive work.', updated_at=?
        where auto_created=1 and task_source='auto-conversation' and owner_locked=0 and state='RUNNING'
          and continuation_pending=0 and continuation_count=0 and coalesce(watch_process_handles_json,'[]')='[]'
          and coalesce(last_anchor_mounted_at,'')=''
          and coalesce(completed_milestones_json,'[]')='[]'
          and coalesce(evidence_json,'{}')='{}'
          and coalesce(substantive_activity_count,0)=0
          and coalesce(source_tool,'') in ('compatibility-fallback','open_workspace')
          and coalesce(last_activity_at,updated_at,created_at) < ?
      `).run(abandonedAt, abandonedCutoff);
      const limit = Math.max(1, Math.min(Number(payload.limit || 200), 1000));
      const includeTerminal = payload.includeTerminal === true;
      const includeProvisional = payload.includeProvisional === true;
      const clauses = [];
      if (!includeTerminal) {
        clauses.push("state not in ('SUCCEEDED','FAILED_TERMINAL','CANCELLED_BY_USER','ABORTED_NO_PROGRESS','BUDGET_EXHAUSTED','ABANDONED_AUTO_TASK')");
      }
      if (!includeProvisional) {
        clauses.push("not (auto_created=1 and task_source='auto-conversation' and coalesce(last_anchor_mounted_at,'')='' and coalesce(completed_milestones_json,'[]')='[]' and coalesce(evidence_json,'{}')='{}' and continuation_count=0 and coalesce(watch_process_handles_json,'[]')='[]' and coalesce(substantive_activity_count,0)=0)");
      }
      if (automaticOnly) {
        clauses.push("continuation_mode in ('completion-driven','resident','timeout-recovery','explicit-long')");
        clauses.push("(coalesce(anchor_mount_requested_at,'')<>'' or coalesce(last_anchor_mounted_at,'')<>'' or continuation_count>0 or continuation_pending>0)");
        clauses.push(`exists (
          select 1 from json_each(case when json_valid(required_milestones_json) then required_milestones_json else '[]' end) required
          where not exists (
            select 1 from json_each(case when json_valid(completed_milestones_json) then completed_milestones_json else '[]' end) completed
            where completed.value=required.value
          )
        )`);
      }
      const where = clauses.length ? `where ${clauses.join(" and ")}` : "";
      const rows = database.sqlite.prepare(`select * from continuation_tasks ${where} order by updated_at desc limit ?`).all(limit);
      return {
        tasks: rows.map(taskFromRow),
        autoContinuationEnabled: automaticEnabled,
        cutoffEstimate: cutoffPreference(),
        activeCount: rows.filter((row) => !new Set(['SUCCEEDED','FAILED_TERMINAL','CANCELLED_BY_USER','ABORTED_NO_PROGRESS','BUDGET_EXHAUSTED','ABANDONED_AUTO_TASK']).has(row.state)).length,
      };
    }
    const requestedIds = Array.isArray(payload.taskIds) ? payload.taskIds : [payload.taskId];
    const taskIds = [...new Set(requestedIds.map((value) => String(value || "").trim()).filter(Boolean))].slice(0, 300);
    if (!taskIds.length) throw new Error("taskId or taskIds is required.");
    const rows = taskIds.map((taskId) => database.sqlite.prepare("select * from continuation_tasks where id=?").get(taskId));
    const missing = taskIds.filter((taskId, index) => !rows[index]);
    if (missing.length) throw new Error(`Continuation task not found: ${missing.join(", ")}`);
    const now = new Date().toISOString();
    const terminalStates = new Set(["SUCCEEDED", "FAILED_TERMINAL", "CANCELLED_BY_USER", "ABORTED_NO_PROGRESS", "BUDGET_EXHAUSTED", "ABANDONED_AUTO_TASK"]);
    const resumableStates = new Set(["PAUSED_BY_USER", "WAITING_EXTERNAL", "WAITING_SUPERVISOR", "FAILED_RETRYABLE"]);
    const skipped = [];
    const deletedIds = [];
    const transaction = database.sqlite.transaction(() => {
      for (let index = 0; index < taskIds.length; index += 1) {
        const taskId = taskIds[index];
        const row = rows[index];
        if (action === "lock" || action === "unlock") {
          const locked = action === "lock" ? 1 : 0;
          database.sqlite.prepare(`
            update continuation_tasks set owner_locked=?, owner_locked_at=?, owner_control_note=?, updated_at=? where id=?
          `).run(locked, locked ? now : null, locked ? "Locked by Portable owner UI." : "Unlocked by Portable owner UI.", now, taskId);
        }
        else if (action === "pause") {
          if (terminalStates.has(row.state) || row.state === "PAUSED_BY_USER") {
            skipped.push({ taskId, reason: terminalStates.has(row.state) ? "task-terminal" : "already-paused" });
            continue;
          }
          database.sqlite.prepare(`
            update continuation_tasks set state='PAUSED_BY_USER', waiting_reason='Paused by Portable owner UI.',
              continuation_pending=0, superseded_delivery_token=coalesce(delivery_token,superseded_delivery_token),
              delivery_token=null, delivery_owner=null, delivery_owner_expires_at=null,
              delivery_ack_started_at=null, delivery_ack_retry_count=0, delivery_ack_retry_after_at=null,
              turn_lease_expires_at=null,
              owner_control_note='Paused explicitly by Portable owner UI.', updated_at=? where id=?
          `).run(now, taskId);
        }
        else if (action === "stop") {
          if (terminalStates.has(row.state)) {
            skipped.push({ taskId, reason: "task-terminal" });
            continue;
          }
          database.sqlite.prepare(`
            update continuation_tasks set state='CANCELLED_BY_USER', terminal_reason='owner-stopped',
              continuation_pending=0, watch_process_handles_json='[]', waiting_reason=null,
              superseded_delivery_token=coalesce(delivery_token,superseded_delivery_token),
              delivery_token=null, delivery_owner=null, delivery_owner_expires_at=null,
              delivery_ack_started_at=null, delivery_ack_retry_count=0, delivery_ack_retry_after_at=null,
              turn_lease_expires_at=null, anchor_lease_expires_at=null,
              owner_control_note='Stopped explicitly by Portable owner UI.', updated_at=? where id=?
          `).run(now, taskId);
        }
        else if (action === "resume") {
          if (!resumableStates.has(row.state)) {
            skipped.push({ taskId, reason: terminalStates.has(row.state) ? "task-terminal" : "task-not-resumable" });
            continue;
          }
          const turnLeaseExpiresAt = String(row.continuation_mode || "").toLowerCase() === "completion-driven"
            ? new Date(Date.now() + 3 * 60_000).toISOString()
            : row.turn_lease_expires_at;
          database.sqlite.prepare(`
            update continuation_tasks set state='RUNNING', terminal_reason=null, waiting_reason=null,
              continuation_pending=0, delivery_generation=coalesce(delivery_generation,0)+1,
              superseded_delivery_token=coalesce(delivery_token,superseded_delivery_token),
              delivery_token=null, delivery_owner='manual', delivery_owner_expires_at=null,
              delivery_ack_started_at=null, delivery_ack_retry_count=0, delivery_ack_retry_after_at=null,
              delivery_work_baseline_count=0, manual_takeover_at=?,
              turn_started_at=?, last_model_activity_at=?, turn_lease_expires_at=?,
              stall_state='ACTIVE', stall_suspected_at=null, stall_probe_count=0,
              stall_last_probe_at=null, stall_armed_at=null, stall_evidence=null,
              owner_control_note='Resumed explicitly by Portable owner UI.', updated_at=? where id=?
          `).run(now, now, now, turnLeaseExpiresAt, now, taskId);
        }
        else if (action === "delete") {
          database.sqlite.prepare("delete from continuation_tasks where id=?").run(taskId);
          deletedIds.push(taskId);
        }
        else {
          throw new Error(`Unsupported continuation admin action: ${action}`);
        }
      }
    });
    transaction();
    if (action !== "delete") {
      if (!fs.existsSync(RUNTIME_STATE_FILE)) {
        throw new Error("Continuation architecture runtime is missing from the bundled DevSpace package.");
      }
      const runtimeModule = await import(`${pathToFileURL(RUNTIME_STATE_FILE).href}?mtime=${fs.statSync(RUNTIME_STATE_FILE).mtimeMs}`);
      const runtimeState = new runtimeModule.StructuredRuntimeState(STATE_DIR);
      try {
        for (const taskId of taskIds) {
          if (skipped.some((entry) => entry.taskId === taskId)) continue;
          runtimeState.syncContinuationArchitectureForLegacyTask(taskId);
        }
      } finally {
        runtimeState.close?.();
      }
    }
    const tasks = taskIds
      .filter((taskId) => !deletedIds.includes(taskId))
      .map((taskId) => database.sqlite.prepare("select * from continuation_tasks where id=?").get(taskId))
      .filter(Boolean)
      .map(taskFromRow);
    return {
      task: tasks.length === 1 ? tasks[0] : undefined,
      tasks,
      deletedIds,
      skipped,
      affected: taskIds.length - skipped.length,
      accepted: true,
    };
  } finally {
    database.close();
  }
}

function normalizeOAuthRedirectUris(value) {
  const input = Array.isArray(value) ? value : [value];
  const result = [];
  const seen = new Set();
  for (const item of input) {
    const text = String(item || "").trim();
    if (!text) continue;
    let parsed;
    try {
      parsed = new URL(text);
    } catch {
      throw new Error(`Invalid OAuth redirect URI: ${text}`);
    }
    if (parsed.hash || parsed.username || parsed.password) {
      throw new Error(`OAuth redirect URI may not contain credentials or a fragment: ${text}`);
    }
    const loopback = new Set(["localhost", "127.0.0.1", "[::1]"]).has(parsed.hostname);
    if (loopback) {
      if (!new Set(["http:", "https:"]).has(parsed.protocol)) {
        throw new Error(`Loopback OAuth redirect URI must use HTTP or HTTPS: ${text}`);
      }
    } else if (parsed.protocol !== "https:") {
      const scheme = parsed.protocol.replace(/:$/, "").toLowerCase();
      const unsafeSchemes = new Set(["http", "file", "data", "javascript", "vbscript", "ftp"]);
      if (unsafeSchemes.has(scheme) || !scheme.includes(".") || !/^[a-z][a-z0-9+.-]*$/.test(scheme)) {
        throw new Error(`Remote OAuth redirect URI must use HTTPS or a reverse-domain private URI scheme: ${text}`);
      }
    }
    const normalized = parsed.href;
    if (!seen.has(normalized)) {
      seen.add(normalized);
      result.push(normalized);
    }
  }
  if (result.length < 1) throw new Error("At least one OAuth redirect URI is required.");
  if (result.length > 16) throw new Error("At most 16 OAuth redirect URIs may be registered for one client.");
  return result;
}

function safeOAuthClientRecord(client, issuedAt) {
  const clientId = String(client?.client_id || "");
  return {
    clientId,
    clientName: String(client?.client_name || clientId || "Unnamed MCP client"),
    redirectUris: Array.isArray(client?.redirect_uris) ? client.redirect_uris.map((value) => String(value)) : [],
    tokenEndpointAuthMethod: String(client?.token_endpoint_auth_method || "none"),
    grantTypes: Array.isArray(client?.grant_types) ? client.grant_types.map((value) => String(value)) : [],
    responseTypes: Array.isArray(client?.response_types) ? client.response_types.map((value) => String(value)) : [],
    issuedAt: Number(client?.client_id_issued_at || issuedAt || 0),
    secretPresent: Boolean(client?.client_secret),
    manual: clientId.startsWith("devspace-manual-"),
  };
}

async function runOAuthClientAdmin(action, payload = {}) {
  if (!fs.existsSync(DATABASE_CLIENT_FILE)) {
    throw new Error("OAuth client database runtime is missing from the bundled DevSpace package.");
  }
  const databaseModule = await import(`${pathToFileURL(DATABASE_CLIENT_FILE).href}?mtime=${fs.statSync(DATABASE_CLIENT_FILE).mtimeMs}`);
  const database = databaseModule.openDatabase(STATE_DIR);
  try {
    if (action === "list") {
      const rows = database.sqlite
        .prepare("select client_id, client_json, issued_at from oauth_clients order by issued_at desc limit 500")
        .all();
      return {
        clients: rows.map((row) => {
          let client;
          try { client = JSON.parse(String(row.client_json || "{}")); }
          catch { client = { client_id: row.client_id, client_name: "Invalid OAuth client record" }; }
          return safeOAuthClientRecord(client, row.issued_at);
        }),
      };
    }
    if (action === "create") {
      const clientName = String(payload.clientName || "External MCP client").trim();
      if (!clientName || clientName.length > 120) throw new Error("OAuth client name must contain 1-120 characters.");
      const redirectUris = normalizeOAuthRedirectUris(payload.redirectUris || payload.redirectUri);
      const now = Math.floor(Date.now() / 1000);
      const clientSecret = crypto.randomBytes(32).toString("base64url");
      const client = {
        client_id: `devspace-manual-${crypto.randomUUID()}`,
        client_secret: clientSecret,
        client_id_issued_at: now,
        client_secret_expires_at: 0,
        client_name: clientName,
        redirect_uris: redirectUris,
        token_endpoint_auth_method: "client_secret_post",
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
      };
      database.sqlite
        .prepare("insert into oauth_clients (client_id, client_json, issued_at) values (?, ?, ?)")
        .run(client.client_id, JSON.stringify(client), now);
      return {
        client: safeOAuthClientRecord(client, now),
        clientSecret,
        secretShownOnce: true,
      };
    }
    if (action === "rotate-secret") {
      const clientId = String(payload.clientId || "").trim();
      if (!clientId.startsWith("devspace-manual-")) {
        throw new Error("Only manually managed OAuth clients may rotate their secret from the Portable UI.");
      }
      const row = database.sqlite
        .prepare("select client_json, issued_at from oauth_clients where client_id = ?")
        .get(clientId);
      if (!row) throw new Error("OAuth client was not found.");
      const client = JSON.parse(String(row.client_json || "{}"));
      const clientSecret = crypto.randomBytes(32).toString("base64url");
      client.client_secret = clientSecret;
      client.client_secret_expires_at = 0;
      client.token_endpoint_auth_method = "client_secret_post";
      const rotate = database.sqlite.transaction(() => {
        database.sqlite.prepare("update oauth_clients set client_json = ? where client_id = ?").run(JSON.stringify(client), clientId);
        database.sqlite.prepare("delete from oauth_access_tokens where client_id = ?").run(clientId);
        database.sqlite.prepare("delete from oauth_refresh_tokens where client_id = ?").run(clientId);
      });
      rotate.immediate();
      return {
        client: safeOAuthClientRecord(client, row.issued_at),
        clientSecret,
        secretShownOnce: true,
        tokensRevoked: true,
      };
    }
    if (action === "delete") {
      const clientId = String(payload.clientId || "").trim();
      if (!clientId) throw new Error("OAuth client ID is required.");
      const result = database.sqlite.prepare("delete from oauth_clients where client_id = ?").run(clientId);
      if (result.changes !== 1) throw new Error("OAuth client was not found.");
      return { deleted: true, clientId, tokensRevoked: true };
    }
    throw new Error(`Unsupported OAuth client admin action: ${action}`);
  } finally {
    database.close();
  }
}

async function runRemoteAgentAdmin(action, payload = {}) {
  if (!fs.existsSync(REMOTE_AGENT_STORE_FILE)) {
    throw new Error("Remote Workspace Agent runtime is missing from the bundled DevSpace package.");
  }
  const moduleUrl = `${pathToFileURL(REMOTE_AGENT_STORE_FILE).href}?mtime=${fs.statSync(REMOTE_AGENT_STORE_FILE).mtimeMs}`;
  const remoteModule = await import(moduleUrl);
  const config = readJson(CONFIG_FILE, {});
  if(action==="create-enrollment"){
    const mode=["lan","ssh-reverse"].includes(payload.connectionMode)
      ?payload.connectionMode:"internet";
    const setting=readAgentNetwork(ROOT);
    const url=mode!=="internet" ? validateAgentUrl(payload.serverUrl,mode)
      : validateAgentUrl(payload.serverUrl||config.publicBaseUrl,"internet");
    if(mode==="lan" && !lanAgentEndpointEnabled(setting,url))
      throw new Error("Enable the matching LAN Agent gateway interface and port, then restart local MCP before enrolling a LAN Agent.");
    payload={...payload,connectionMode:mode,serverUrl:url};
  }
  return remoteModule.remoteAgentAdmin({
    stateDir: STATE_DIR,
    action,
    payload,
    publicBaseUrl: String(config.publicBaseUrl || ""),
  });
}

async function runRemoteSshAdmin(action, payload = {}) {
  const key=action==="auto-recover"?"__devspace_network_auto_recover__":String(payload.key||"");
  if(!key||!["tunnel-start","tunnel-stop","recover","switch-network","deploy","auto-recover"].includes(action))
    return runRemoteSshAdminInner(action,payload);
  const lock=path.join(RUN_DIR,"ssh-reverse",reverseTunnel.keyId(key)+".transaction");
  fs.mkdirSync(path.dirname(lock),{recursive:true});
  let fd;
  try{
    try{fd=fs.openSync(lock,"wx",0o600);}
    catch(error){
      if(error.code!=="EEXIST")throw error;
      const before=fs.statSync(lock,{throwIfNoEntry:false});
      if(!before)throw new Error("SSH_RECOVERY_IN_PROGRESS: Retry after the current transaction exits.");
      const old=Number(fs.readFileSync(lock,"utf8"));
      let alive=true;
      if(!Number.isInteger(old)||old<=0)alive=Date.now()-before.mtimeMs<30000;
      else try{process.kill(old,0);}catch(e){alive=e.code!=="ESRCH";}
      const after=fs.statSync(lock,{throwIfNoEntry:false});
      if(alive||!after||before.ino!==after.ino||before.mtimeMs!==after.mtimeMs)
        throw new Error("SSH_RECOVERY_IN_PROGRESS: Existing recovery transaction is still running.");
      fs.rmSync(lock,{force:true});fd=fs.openSync(lock,"wx",0o600);
    }
    fs.writeFileSync(fd,String(process.pid));
    return await runRemoteSshAdminInner(action,payload);
  }finally{
    if(fd!==undefined){fs.closeSync(fd);fs.rmSync(lock,{force:true});}
  }
}
async function runRemoteSshAdminInner(action, payload = {}) {
  const service=remoteSshAdminFactory({
    root: ROOT, readJson, writeJson, restrictAcl, remoteAdmin: runRemoteAgentAdmin,
  });
  if(action==="tunnel-status"){
    return reverseTunnel.status(ROOT,String(payload.key||""));
  }
  if(action==="tunnel-stop"){
    return reverseTunnel.stopTunnel(ROOT,String(payload.key||""),{disable:true});
  }
  if(action==="tunnel-reconcile")return reverseTunnel.reconcile(ROOT);
  if(action==="auto-recover"){
    const profiles=(await service.handle("list",{})).profiles||[];
    const agents=(await runRemoteAgentAdmin("list",{})).agents||[];
    const file=path.join(RUN_DIR,"agent-network-recovery.json");
    const interfaces=os.networkInterfaces();
    const eligibleProfiles=profiles.filter(p=>p.autoRecover&&agents.some(a=>a.status!=="revoked"&&(p.key===a.id||p.key==="name:"+a.name)));
    const routes=await Promise.all(eligibleProfiles.slice(0,32).sort((a,b)=>a.key.localeCompare(b.key)).map(async p=>{
      let address="";
      try{address=await resolveRecoveryLanAddress(p.host,p.port,interfaces);}catch{}
      return [p.key,address,p.networkInterface||""];
    }));
    const network=JSON.stringify({interfaces:Object.entries(interfaces).sort(([a],[b])=>a.localeCompare(b))
      .map(([name,entries])=>[name,entries.filter(x=>x.family==="IPv4").map(x=>x.address+"/"+(x.netmask||"")).sort()]),
      routes});
    let previous={};
    try{previous=readJson(file,{})||{};}catch{}
    const state=previous.network===network?previous:{network,attempts:{}};
    state.attempts||={};
    const eligible=agents.filter(a=>a.status==="offline"&&profiles.some(p=>p.autoRecover&&(p.key===a.id||p.key==="name:"+a.name)))
      .sort((a,b)=>(state.attempts[a.id]?.at||0)-(state.attempts[b.id]?.at||0));
    const agent=eligible.find(a=>Date.now()-(state.attempts[a.id]?.at||0)>=120000);
    if(!agent)return {ok:true,attempted:0};
    const profile=profiles.find(p=>p.autoRecover&&(p.key===agent.id||p.key==="name:"+agent.name));
    state.attempts[agent.id]={at:Date.now(),status:"recovering"};
    writeJson(file,state);
    try{
      const result=await runRemoteSshAdmin("recover",{key:profile.key,agentId:agent.id,
        installRoot:agent.installRoot||"",writableRoots:agent.writableRoots||agent.allowedRoots||[]});
      state.attempts[agent.id]={at:Date.now(),status:result?.ok?"online":"pending"};
    }catch(error){
      state.attempts[agent.id]={at:Date.now(),status:"retry",
        code:require("./ssh-error-codes.cjs").sshFailureCode(error)};
    }
    writeJson(file,state);
    return {ok:true,attempted:1,status:state.attempts[agent.id].status};
  }
  if(action==="tunnel-start"){
    const key=String(payload.key||"");
    const config=readAgentNetwork(ROOT);
    const loopback=payload.localServerUrl===("http://127.0.0.1:"+config.port);
    const local=loopback?payload.localServerUrl:validateAgentUrl(payload.localServerUrl,"lan");
    if(!config.enabled||(!loopback&&!lanAgentEndpointEnabled(config,local)))
      throw new Error("SSH reverse tunnel requires an enabled, matching Windows Agent-only LAN gateway.");
    const destination=new URL(local);
    await service.prepareRoute?.(key);
    const profile=(await service.handle("list",{}))?.profiles?.find(p=>p.key===key);
    const existing=reverseTunnel.entries(ROOT).tunnels[key];
    const recoveryFile=path.join(RUN_DIR,"ssh-reverse",reverseTunnel.keyId(key)+".recovery.json");
    const pending=readJson(recoveryFile,null);
    const original=pending?.previous?.key===key?pending.previous:existing;
    let spec=reverseTunnel.validateSpec({key,remotePort:existing?.remotePort||service.pickReversePort(key),
      // The actual SSH target has always been loopback. Avoid restarting an
      // existing tunnel solely because its informational private IP changed.
      localHost:existing?.localPort===Number(destination.port)?existing.localHost:destination.hostname,
      localPort:Number(destination.port),enabled:true,...(profile?.networkInterface!==undefined?{networkInterface:profile.networkInterface}:{})});
    const verify=async()=>{
      let probes=0;
      for(let i=0;i<12;i++){
        await new Promise(resolve=>setTimeout(resolve,1000));
        try{
          const current=reverseTunnel.status(ROOT,key);
          if(!current.active||current.phase!=="running"||!current.sshPid)continue;
          if(++probes>2)break;
          service.verifyReverseLoopback(key,spec.remotePort);
          service.probeReverseUrl(key,spec.serverUrl);
          return {ok:true,connectionMode:"ssh-reverse",serverUrl:spec.serverUrl,
            remotePort:spec.remotePort,tunnel:reverseTunnel.status(ROOT,key),
            ...(original&&original.remotePort!==spec.remotePort?{previousServerUrl:original.serverUrl,portRecovered:true}:{})};
        }catch(error){
          const message=String(error?.message||"");
          if(!/SSH_REVERSE_NO_LISTENER|远程 Linux 无法连接 Agent 服务入口|DEVSPACE_AGENT_WS_NOT_UPGRADED/.test(message))throw error;
        }
      }
      return null;
    };
    const install=async(next)=>{
      if(reverseTunnel.state(ROOT,key).active&&
        JSON.stringify(reverseTunnel.entries(ROOT).tunnels[key])!==JSON.stringify(next))
        await reverseTunnel.stopTunnel(ROOT,key);
      spec=reverseTunnel.writeEntry(ROOT,next);
      reverseTunnel.spawnSupervisor(ROOT,key);
      return verify();
    };
    try{
      let ready=await install(spec);
      if(ready)return ready;
      // Recreate our own session once on the original port. Only rotate if
      // the remote bind test proves the port cannot be reused; never kill
      // an unrelated remote listener, even if it happens to use our old port.
      await reverseTunnel.stopTunnel(ROOT,key);
      const tried=[spec.remotePort];
      let reusable=false;
      try{service.pickReversePort(key,spec.remotePort);reusable=true;}
      catch(error){if(!String(error?.message||"").includes("SSH_REVERSE_PORT_BUSY"))throw error;}
      if(reusable){
        ready=await install(spec);
        if(ready)return ready;
        await reverseTunnel.stopTunnel(ROOT,key);
      }
      // An online Agent must not have its working endpoint replaced merely
      // because an SSH probe was transiently slow.
      const agents=(await runRemoteAgentAdmin("list",{})).agents||[];
      const matching=agents.filter(a=>a.id===key||a.name===key.replace(/^name:/,""));
      if(matching.length>1||matching.some(a=>["online","online-recent","revoked"].includes(String(a.status))))
        throw new Error("Existing Agent remains online; refusing an unverified port rotation.");
      for(let attempt=0;attempt<2;attempt++){
        const freshPort=service.pickReversePort(key,0,tried);
        tried.push(freshPort);
        const next=reverseTunnel.validateSpec({...spec,remotePort:freshPort});
        if(original)writeJson(recoveryFile,{previous:original,nextPort:freshPort});
        ready=await install(next);
        if(ready)return ready;
        await reverseTunnel.stopTunnel(ROOT,key);
      }
      throw new Error("No verified replacement SSH tunnel.");
    }catch(error){
      await reverseTunnel.stopTunnel(ROOT,key);
      if(String(error?.message||"").includes("SSH_REVERSE_FORWARD_UNSAFE_BINDING")){
        // A server with GatewayPorts forcing a public bind must not be
        // restarted automatically on this or any other port.
        await reverseTunnel.stopTunnel(ROOT,key,{disable:true});
        throw error;
      }
      // An interrupted previous migration may already have updated the Agent.
      // Preserve its chosen route and journal; the next recovery re-reads the
      // remote config. For a fresh failed migration, restore the prior entry.
      const restore=pending?.previous?.key===key?existing:original;
      if(restore?.enabled){
        reverseTunnel.writeEntry(ROOT,restore);
        reverseTunnel.spawnSupervisor(ROOT,key);
        if(!pending)fs.rmSync(recoveryFile,{force:true});
        else writeJson(recoveryFile,pending);
      }else await reverseTunnel.stopTunnel(ROOT,key,{disable:true});
      const message=String(error?.message||error);
      if(/SSH_REVERSE_FORWARD_UNSAFE_BINDING|SSH transport failed|SSH execution timed out/.test(message))throw error;
      throw new Error("SSH_REVERSE_FORWARD_UNAVAILABLE: "+message);
    }
  }
  if(action==="recover"){
    const key=String(payload.key||"");
    const agentId=String(payload.agentId||"");
    const agents=(await runRemoteAgentAdmin("list",{})).agents||[];
    const agent=agents.find(a=>a.id===agentId);
    if(!agent||agent.status==="revoked")throw new Error("Cannot recover an unknown or revoked Agent identity.");
    const connections=readJson(path.join(CONFIG_DIR,"agent-connections.json"),{});
    const preference=connections[agentId]||agent.metadata||{};
    const existing=reverseTunnel.entries(ROOT).tunnels[key];
    payload={...payload,installRoot:payload.installRoot||agent.installRoot||"",
      writableRoots:payload.writableRoots||agent.writableRoots||agent.allowedRoots||[]};
    const actual=await service.handle("inspect-network",payload);
    let mode=payload.connectionMode||actual.connectionMode||preference.connectionMode||"internet";
    let desired=payload.serverUrl||(mode===actual.connectionMode?actual.serverUrl:
      mode===preference.connectionMode?preference.serverUrl:"")||"";
    if(!desired&&mode==="internet")desired=String(readJson(CONFIG_FILE,{}).publicBaseUrl||"");
    const prepareReverse=async()=>{
      const gateway=readAgentNetwork(ROOT);
      if(!gateway.enabled)throw new Error("No approved Agent-only gateway for SSH reverse recovery.");
      const tunnel=await runRemoteSshAdminInner("tunnel-start",{key,localServerUrl:"http://127.0.0.1:"+gateway.port});
      mode="ssh-reverse";desired=tunnel.serverUrl;
    };
    const recoverable=error=>/远程 Linux 无法连接 Agent 服务入口|DEVSPACE_AGENT_WS_NOT_UPGRADED|SSH_CONTROLLER_UNREACHABLE/.test(String(error?.message||""));
    const probe=async(url,kind)=>{
      await service.handle("probe",{...payload,connectionMode:kind,serverUrl:url});
      return true;
    };
    const preferredMode=payload.connectionMode||preference.preferredMode||actual.connectionMode||mode;
    const tryLan=async()=>{
      const gateway=readAgentNetwork(ROOT);
      if(!gateway.enabled)return false;
      const interfaces=os.networkInterfaces();
      const active=new Set(Object.values(interfaces).flat().filter(x=>x?.family==="IPv4"&&!x.internal).map(x=>x.address));
      // Never send an Agent back to a stale address now owned by another PC.
      let currentLan="";
      if(desired&&mode==="lan")try{currentLan=validateAgentUrl(desired,"lan");}catch{}
      const route=service.prepareRoute?await service.prepareRoute(key):null;
      if(currentLan&&(!route||new URL(currentLan).hostname===route.address)&&active.has(new URL(currentLan).hostname)&&lanAgentEndpointEnabled(gateway,currentLan)){
        try{await probe(currentLan,"lan");desired=currentLan;return true;}catch(error){if(!recoverable(error))throw error;}
      }
      const profiles=(await service.handle("list",{})).profiles||[];
      const profile=profiles.find(p=>p.key===key);
      if(!profile||profile.autoRecover!==true)return false;
      let address;
      try{address=service.prepareRoute?(await service.prepareRoute(key)).address:await resolveRecoveryLanAddress(profile.host,profile.port,interfaces);}
      catch{return false;}
      const latestGateway=readAgentNetwork(ROOT);
      if(!latestGateway.enabled||latestGateway.port!==gateway.port)return false;
      const plan=reconcileLanBindings(latestGateway,address,os.networkInterfaces());
      if(plan.changed){
        writeJson(agentNetworkPath(ROOT),plan.settings);
        restrictAcl(agentNetworkPath(ROOT));
      }
      const candidate=validateAgentUrl("http://"+address+":"+gateway.port,"lan");
      // The live gateway watches the atomic configuration. Verify the actual
      // remote WebSocket route after the new bind has had time to appear.
      let reached=false;
      try{
        for(let attempt=0;attempt<3;attempt++){
          try{await probe(candidate,"lan");mode="lan";desired=candidate;reached=true;return true;}
          catch(error){if(!recoverable(error))throw error;}
          await new Promise(resolve=>setTimeout(resolve,2500));
        }
        return false;
      }finally{
        if(!reached&&plan.changed&&JSON.stringify(readAgentNetwork(ROOT))===JSON.stringify(plan.settings)){
          writeJson(agentNetworkPath(ROOT),latestGateway);
          restrictAcl(agentNetworkPath(ROOT));
        }
      }
    };
    const tryPublic=async()=>{
      const publicUrl=String(readJson(CONFIG_FILE,{}).publicBaseUrl||"");
      let candidate;
      try{candidate=validateAgentUrl(publicUrl,"internet");}catch{return false;}
      try{await probe(candidate,"internet");mode="internet";desired=candidate;return true;}
      catch(error){if(!recoverable(error))throw error;return false;}
    };
    const reverseOrPublic=async()=>{
      try{await prepareReverse();}
      catch(error){
        // Do not bypass host-key/authentication/identity or unsafe-bind
        // failures. A verified controller route is the only fallback.
        if(!/SSH_REVERSE_FORWARD_UNAVAILABLE|No approved Agent-only gateway/.test(String(error?.message||"")))throw error;
        if(!await tryPublic())throw error;
      }
    };
    if(mode==="lan"||(!payload.connectionMode&&preferredMode==="lan")){
      if(!await tryLan())await reverseOrPublic();
    }else if(mode==="internet"||(!payload.connectionMode&&preferredMode==="internet")){
      let restored=false;
      if(mode==="internet"&&desired){
        try{await probe(desired,"internet");restored=true;}
        catch(error){if(!recoverable(error))throw error;}
      }
      if(!restored&&!await tryPublic())await prepareReverse();
    }else await reverseOrPublic();
    const recoveryFile=path.join(RUN_DIR,"ssh-reverse",reverseTunnel.keyId(key)+".recovery.json");
    const pending=mode==="ssh-reverse"?readJson(recoveryFile,null):null;
    let result;
    try{
      result=await service.handle("recover",{...payload,connectionMode:mode,...(desired?{serverUrl:desired}:{})});
    }catch(error){
      // The original route was already broken. Keep the verified replacement
      // and durable journal instead of reverting to a known-broken tunnel.
      // The remote admin rolls back the config on a failed restart; the next
      // recovery reads that actual config and can retry the same endpoint.
      throw error;
    }
    if(result?.ok&&desired){
      const latest=readJson(path.join(CONFIG_DIR,"agent-connections.json"),{});
      latest[agentId]={connectionMode:mode,serverUrl:desired,preferredMode};
      writeJson(path.join(CONFIG_DIR,"agent-connections.json"),latest);
      restrictAcl(path.join(CONFIG_DIR,"agent-connections.json"));
      if(pending)fs.rmSync(recoveryFile,{force:true});
    }
    return result;
  }
  if(action==="switch-network"){
    const mode=payload.connectionMode;
    const cfg=readJson(CONFIG_FILE,{});
    const desired=mode==="internet"?validateAgentUrl(payload.serverUrl||cfg.publicBaseUrl,"internet")
      :validateAgentUrl(payload.serverUrl,mode);
    if(mode==="lan"){
      const lan=readAgentNetwork(ROOT);
      if(!lanAgentEndpointEnabled(lan,desired))
        throw new Error("LAN Agent listener is disabled or the requested URL is not on a configured interface/port.");
    }
    const key=String(payload.key||"");
    const recoveryFile=key?path.join(RUN_DIR,"ssh-reverse",reverseTunnel.keyId(key)+".recovery.json"):null;
    const pending=recoveryFile&&mode==="ssh-reverse"?readJson(recoveryFile,null):null;
    const rollback=pending?.previous?.key===key&&
      desired===`http://127.0.0.1:${pending.nextPort}` ? pending.previous:null;
    let result;
    try{result=await service.handle(action,{...payload,serverUrl:desired});}
    catch(error){
      if(rollback&&!String(error?.message||"").includes("SSH_AGENT_CONFIG_ROLLBACK_FAILED")){
        await reverseTunnel.stopTunnel(ROOT,key);
        reverseTunnel.writeEntry(ROOT,rollback);
        reverseTunnel.spawnSupervisor(ROOT,key);
        fs.rmSync(recoveryFile,{force:true});
      }
      throw error;
    }
    if(result?.ok&&rollback)fs.rmSync(recoveryFile,{force:true});
    if(result?.ok){
      const store=readJson(path.join(CONFIG_DIR,"agent-connections.json"),{});
      store[String(payload.agentId)]={connectionMode:mode,serverUrl:desired,preferredMode:mode};
      writeJson(path.join(CONFIG_DIR,"agent-connections.json"),store);
      restrictAcl(path.join(CONFIG_DIR,"agent-connections.json"));
    }
    return result;
  }
  const result=await service.handle(action,payload);
  if(action==="deploy" && result?.ok && payload.connectionMode==="ssh-reverse" && result.agent?.id){
    const store=readJson(path.join(CONFIG_DIR,"agent-connections.json"),{});
    store[String(result.agent.id)]={connectionMode:"ssh-reverse",serverUrl:payload.serverUrl,preferredMode:"ssh-reverse"};
    writeJson(path.join(CONFIG_DIR,"agent-connections.json"),store);
    restrictAcl(path.join(CONFIG_DIR,"agent-connections.json"));
  }
  return result;
}
function agentNetworkGet(){
  const settings=readAgentNetwork(ROOT);
  const addresses=Object.values(os.networkInterfaces()).flat().filter(x=>
    x&&x.family==="IPv4"&&!x.internal&&/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(x.address))
    .map(x=>x.address);
  return {settings,addresses:[...new Set(addresses)],interfaces:require("./ssh-network-route.cjs").adapters(),
    internetDefaultUrl:String(readJson(CONFIG_FILE,{}).publicBaseUrl||""),
    connections:readJson(path.join(CONFIG_DIR,"agent-connections.json"),{})};
}
function agentNetworkSet(payload){
  const settings=validateLanSettings(payload);
  if(settings.enabled && settings.port===Number(readJson(CONFIG_FILE,{}).port||7676))
    throw new Error("Agent LAN port must differ from the local MCP listener port.");
  if(settings.enabled&&!settings.bindHosts.includes("0.0.0.0")){
    const active=Object.values(os.networkInterfaces()).flat().filter(x=>
      x?.family==="IPv4"&&!x.internal).map(x=>x.address);
    if(settings.bindHosts.some(host=>!active.includes(host)))
      throw new Error("局域网 Agent 监听地址不属于当前 Windows 网卡；请核对网卡 IP 后重试。");
  }
  fs.mkdirSync(CONFIG_DIR,{recursive:true});
  writeJson(agentNetworkPath(ROOT),settings);
  restrictAcl(agentNetworkPath(ROOT));
  return {ok:true,settings,restartRequired:false,hotReloadRequired:true,
    notice:"The running Agent-only gateway reloads its bindings automatically. The public MCP listener stays on 127.0.0.1."};
}
async function agentNetworkPrepare(payload){
  const sshHost=String(payload.host||"").trim();
  if(!sshHost||!/^[A-Za-z0-9.:-]+$/.test(sshHost))
    throw new Error("请先填写有效的服务器 SSH IP 或主机名。");
  const previous=readAgentNetwork(ROOT);
  const preferred=previous.bindHost==="0.0.0.0"?"":previous.bindHost;
  const portNumber=Number(payload.port||22);
  if(!Number.isInteger(portNumber)||portNumber<1||portNumber>65535)
    throw new Error("SSH 端口无效。");
  const address=payload.networkInterface!==undefined
    ?(await require("./ssh-network-route.cjs").selectSshRoute({host:sshHost,port:portNumber,networkInterface:payload.networkInterface})).address
    :await resolveLanControllerAddress(sshHost,portNumber,os.networkInterfaces(),preferred);
  const port=previous.port;
  const serverUrl=validateAgentUrl(`http://${address}:${port}`,"lan");
  const {settings:requested,changed:bindingChanged}=previous.enabled
    ?reconcileLanBindings(previous,address,os.networkInterfaces())
    :{settings:prepareLanBindings(previous,address).settings,changed:true};
  const restartRequired=false;
  if(requested.port===Number(readJson(CONFIG_FILE,{}).port||7676))
    throw new Error("局域网 Agent 端口不能与 MCP 端口相同。");
  if(bindingChanged){
    fs.mkdirSync(CONFIG_DIR,{recursive:true});
    writeJson(agentNetworkPath(ROOT),requested);
    restrictAcl(agentNetworkPath(ROOT));
  }
  if(bindingChanged){
    // Wait for the running gateway to apply the new bind. This avoids racing
    // immediate onboarding against the five-second gateway reload loop.
    const deadline=Date.now()+12000;
    let ready=false;
    do{
      ready=await new Promise(resolve=>{
        const req=http.get(serverUrl+"/agent/v1/install.sh",res=>{res.resume();resolve(res.statusCode===200);});
        req.setTimeout(1200,()=>req.destroy());
        req.on("error",()=>resolve(false));
      });
      if(!ready)await new Promise(resolve=>setTimeout(resolve,400));
    }while(!ready&&Date.now()<deadline);
    if(!ready)throw new Error("Agent-only gateway hot reload did not establish the requested listener.");
  }
  return {ok:true,serverUrl,restartRequired,hotReloadRequired:bindingChanged,port,
    bindHost:requested.bindHost,bindHosts:requested.bindHosts};
}
async function agentNetworkSuggest(payload){
  const host=String(payload.host||"").trim(),port=Number(payload.port||22);
  if(!host||!/^[A-Za-z0-9.:-]+$/.test(host)||!Number.isInteger(port)||port<1||port>65535)
    throw new Error("Invalid SSH destination for Agent network suggestion.");
  const previous=readAgentNetwork(ROOT);
  const preferred=previous.bindHost==="0.0.0.0"?"":previous.bindHost;
  const address=payload.networkInterface!==undefined
    ?(await require("./ssh-network-route.cjs").selectSshRoute({host,port,networkInterface:payload.networkInterface})).address
    :await resolveLanControllerAddress(host,port,os.networkInterfaces(),preferred);
  return {ok:true,serverUrl:validateAgentUrl(`http://${address}:${previous.port}`,"lan"),
    listenerConfigured:lanAgentEndpointEnabled(previous,`http://${address}:${previous.port}`)};
}

function installTasks() {
  const provider = selectedTunnelProvider();
  ensureLocalRuntime();
  if (!fs.existsSync(CONFIG_FILE) || !fs.existsSync(AUTH_FILE)) {
    throw new Error("Save configuration before installing tasks.");
  }
  fs.mkdirSync(REPORTS_DIR, { recursive: true });
  const preserveTunnelEnabled = taskOwnedByRoot(TASK_TUNNEL)
    ? taskEnabled(TASK_TUNNEL)
    : false;
  const mcpXml = path.join(REPORTS_DIR, "portable-mcp-task.xml");
  const tunnelXml = path.join(REPORTS_DIR, "portable-tunnel-task.xml");
  writeAtomic(mcpXml, `\uFEFF${taskXml("Portable DevSpace MCP server through bundled Git Bash.", path.join(ROOT, "scripts", "start-devspace.cmd"), "")}`, "utf16le");
  writeAtomic(tunnelXml, `\uFEFF${taskXml("Portable selected tunnel provider for DevSpace MCP.", path.join(ROOT, "scripts", "start-tunnel.cmd"), "PT15S")}`, "utf16le");
  stopServices({ leaveDisabled: true });
  runProgram("schtasks.exe", ["/delete", "/tn", LEGACY_TASK_NGROK, "/f"], { ignoreExitCode: true });
  runProgram("schtasks.exe", ["/create", "/tn", TASK_MCP, "/xml", mcpXml, "/f"]);
  runProgram("schtasks.exe", ["/create", "/tn", TASK_TUNNEL, "/xml", tunnelXml, "/f"]);
  // Fresh installs keep the tunnel opt-in. Task repair/update preserves an
  // existing tunnel-disabled choice instead of silently turning it back on.
  setOwnedTaskEnabled(TASK_TUNNEL, preserveTunnelEnabled);
  return `Portable user-level tasks were installed. Local MCP is available; the ${provider} tunnel task is ${preserveTunnelEnabled ? "enabled as before" : "disabled until explicitly started"}.`;
}

function taskCommand(action, task, ignoreExitCode = false) {
  return runProgram("schtasks.exe", [`/${action}`, "/tn", task], { ignoreExitCode });
}

function taskDefinition(task) {
  const result = runProgram("schtasks.exe", ["/query", "/tn", task, "/xml"], { ignoreExitCode: true });
  return result.status === 0 ? String(result.output || "") : "";
}

function taskOwnedByRoot(task) {
  const definition = taskDefinition(task);
  if (!definition) return false;
  const normalizedRoot = ROOT.replace(/\\/g, "/").replace(/\/$/, "").toLowerCase();
  const normalizedDefinition = definition.replace(/\\/g, "/").toLowerCase();
  return normalizedDefinition.includes(normalizedRoot + "/scripts/")
    || normalizedDefinition.includes(normalizedRoot + "/devspace-portable.cmd")
    || normalizedDefinition.includes(normalizedRoot + "/devspace-portable.exe");
}

function requireOwnedTask(task) {
  if (!taskExists(task)) throw new Error(`Portable scheduled task is not installed: ${task}`);
  if (!taskOwnedByRoot(task)) {
    throw new Error(`Refusing to operate scheduled task ${task}: its action does not belong to ${ROOT}.`);
  }
}

function endOwnedTask(task) {
  if (taskOwnedByRoot(task)) taskCommand("end", task, true);
}

function taskEnabled(task) {
  const definition = taskDefinition(task);
  if (!definition) return false;
  const match = definition.match(/<Settings>[\s\S]*?<Enabled>\s*(true|false)\s*<\/Enabled>[\s\S]*?<\/Settings>/i);
  return !match || match[1].toLowerCase() === "true";
}

function setOwnedTaskEnabled(task, enabled) {
  if (!taskOwnedByRoot(task)) return false;
  runProgram("schtasks.exe", ["/change", "/tn", task, enabled ? "/enable" : "/disable"], { ignoreExitCode: false });
  return true;
}

function processImageName(pid) {
  const result = childProcess.spawnSync("tasklist.exe", ["/fi", `PID eq ${pid}`, "/fo", "csv", "/nh"], {
    encoding: "utf8",
    windowsHide: true,
  });
  const firstLine = String(result.stdout || "").trim().split(/\r?\n/, 1)[0] || "";
  const match = firstLine.match(/^"([^"]+)"/);
  return match ? match[1].toLowerCase() : "";
}

function listenerPids(port) {
  const result = childProcess.spawnSync("netstat.exe", ["-ano", "-p", "TCP"], {
    encoding: "utf8",
    windowsHide: true,
  });
  const pattern = new RegExp(`^\\s*TCP\\s+127\\.0\\.0\\.1:${port}\\s+\\S+\\s+LISTENING\\s+(\\d+)\\s*$`, "i");
  return String(result.stdout || "")
    .split(/\r?\n/)
    .map((line) => line.match(pattern))
    .filter(Boolean)
    .map((match) => Number(match[1]));
}

function localTcpPortBindable(port) {
  const probe = [
    "const net=require('net');",
    "const s=net.createServer();",
    "const done=(code)=>{try{s.close(()=>process.exit(code));}catch{process.exit(code)}};",
    "s.once('error',()=>process.exit(2));",
    "s.listen(" + Number(port) + ",'127.0.0.1',()=>done(0));",
    "setTimeout(()=>process.exit(3),3000).unref();",
  ].join("");
  const result = childProcess.spawnSync(process.execPath, ["-e", probe], {
    encoding: "utf8",
    windowsHide: true,
    timeout: 5_000,
  });
  return result.status === 0;
}

function provenPortableRuntimeListener(pid) {
  // Some hosted Windows CIM enumerations omit a process from the root-scoped
  // snapshot when the same TEMP directory is presented under 8.3 and long
  // path aliases. A matching port alone is NOT ownership evidence. Instead,
  // independently compare the kernel file identities of the process image and
  // this installation's bundled runtime/node/node.exe. Hard-fail closed if
  // either image cannot be queried or its file identity cannot be established.
  if (!Number.isInteger(pid) || pid <= 0) return null;
  const installedNode = path.join(ROOT, "runtime", "node", "node.exe");
  let installed;
  try { installed = fs.statSync(installedNode, { bigint: true }); } catch { return null; }
  if (!installed.ino || !installed.dev) return null;
  const script = [
    "$ErrorActionPreference='Stop'",
    `$p=$null;try{$p=Get-CimInstance Win32_Process -Filter "ProcessId=${pid}" -ErrorAction Stop}catch{try{$p=Get-WmiObject Win32_Process -Filter "ProcessId=${pid}" -ErrorAction Stop}catch{exit 4}}`,
    "if($null -eq $p){exit 3}",
    "$p | Select-Object Name,ExecutablePath,@{n='CreationTicks';e={try{if($_.CreationDate -is [datetime]){$_.CreationDate.ToUniversalTime().Ticks}else{[Management.ManagementDateTimeConverter]::ToDateTime([string]$_.CreationDate).ToUniversalTime().Ticks}}catch{0}}} | ConvertTo-Json -Compress",
  ].join(";");
  const observed = childProcess.spawnSync(POWERSHELL_EXE, [
    "-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script,
  ], { encoding: "utf8", windowsHide: true, timeout: 10_000 });
  if (observed.status !== 0) return null;
  let processInfo;
  try { processInfo = JSON.parse(String(observed.stdout || "")); } catch { return null; }
  if (String(processInfo.Name || "").toLowerCase() !== "node.exe" || !processInfo.ExecutablePath) return null;
  let image;
  try { image = fs.statSync(processInfo.ExecutablePath, { bigint: true }); } catch { return null; }
  if (installed.ino !== image.ino || installed.dev !== image.dev) return null;
  const creationTicks = Number(processInfo.CreationTicks);
  if (!Number.isFinite(creationTicks) || creationTicks <= 0) return null;
  return { pid, parentPid: 0, name: "node.exe", executablePath: processInfo.ExecutablePath,
    commandLine: "", creationTicks };
}

function stopRecordedProcess(pidFile, expectedImage, requiredListenerPort = null) {
  if (!fs.existsSync(pidFile)) return;
  const pid = Number(fs.readFileSync(pidFile, "utf8").trim());
  if (!Number.isInteger(pid) || pid <= 0) {
    fs.rmSync(pidFile, { force: true });
    return;
  }
  const image = processImageName(pid);
  if (!image) {
    fs.rmSync(pidFile, { force: true });
    return;
  }
  const owned = portableProcessSnapshot().some((item) => item.pid === pid);
  const expectedImageMatches = image === expectedImage.toLowerCase();
  const listenerMatches = requiredListenerPort === null || listenerPids(requiredListenerPort).includes(pid);
  // PID files can survive crashes and Windows can later reuse the numeric PID.
  // Never terminate a merely same-named process unless it is still directly
  // attributable to this Portable root.
  if (!owned || !expectedImageMatches || !listenerMatches) {
    fs.rmSync(pidFile, { force: true });
    return;
  }
  runProgram("taskkill.exe", ["/pid", String(pid), "/f"], { ignoreExitCode: true });
  fs.rmSync(pidFile, { force: true });
}

function tunnelProcessSpec(provider = selectedTunnelProvider()) {
  return provider === "cloudflare"
    ? { provider, image: "cloudflared.exe", executable: CLOUDFLARED_EXE, logFile: path.join(ROOT, "logs", "cloudflared.log") }
    : { provider, image: "ngrok.exe", executable: NGROK_EXE, logFile: path.join(ROOT, "logs", "ngrok.log") };
}

function stopRecordedTunnelProcess() {
  for (const pidFile of [TUNNEL_PID_FILE, NGROK_PID_FILE]) {
    if (!fs.existsSync(pidFile)) continue;
    const pid = Number(fs.readFileSync(pidFile, "utf8").trim());
    if (!Number.isInteger(pid) || pid <= 0) {
      fs.rmSync(pidFile, { force: true });
      continue;
    }
    const image = processImageName(pid);
    if (!image) {
      fs.rmSync(pidFile, { force: true });
      continue;
    }
    const owned = portableProcessSnapshot().some((item) => item.pid === pid);
    if (!owned || !new Set(["ngrok.exe", "cloudflared.exe"]).has(image)) {
      fs.rmSync(pidFile, { force: true });
      continue;
    }
    runProgram("taskkill.exe", ["/pid", String(pid), "/f"], { ignoreExitCode: true });
    fs.rmSync(pidFile, { force: true });
  }
}

function isLocalMcpServiceProcess(item) {
  const command = String(item?.commandLine || "").replace(/\\/g, "/").toLowerCase();
  if (!command) return false;
  const root = ROOT.replace(/\\/g, "/").replace(/\/$/, "").toLowerCase();
  const startCmd = `${root}/scripts/start-devspace.cmd`;
  const startSh = `${root}/scripts/start-devspace.sh`;
  const loggedLauncher = `${root}/setup/logged-launcher.cjs`;
  const devspaceLog = `${root}/logs/devspace.log`;
  const cli = `${root}/app/node_modules/@waishnav/devspace/dist/cli.js`;
  return command.includes(startCmd)
    || command.includes(startSh)
    || (command.includes(loggedLauncher) && command.includes(devspaceLog))
    || (command.includes(cli) && /(?:^|[\s"'])serve(?:[\s"']|$)/i.test(command));
}

function stopLocalMcpServiceProcesses(port) {
  const killed = [];
  const killedPids = new Map();
  const terminationDiagnostics = [];
  const terminateExactServiceInstance = (pid, expectedCreationTicks = 0, freshOwnershipProof = false) => {
    // The caller has already established ownership by Portable root and/or
    // exact listener identity. Never kill an unproven listener on this port.
    const observed = processCreationTicks(pid);
    if (expectedCreationTicks && observed && observed !== expectedCreationTicks) return;
    // A fresh owned-root snapshot still permits a direct kill if Get-Process
    // briefly cannot return StartTime; a *stored* PID identity does not.
    if (expectedCreationTicks && !observed && !freshOwnershipProof) return;
    const result = runProgram("taskkill.exe", ["/pid", String(pid), "/f"], { ignoreExitCode: true });
    if (result.status !== 0) {
      terminationDiagnostics.push(`${pid} taskkill exit=${result.status}: ${result.output.slice(0, 280)}`);
    }
  };
  // A listener on the configured MCP port is also safely attributable to this
  // Portable root when the same PID appears in portableProcessSnapshot().
  // This is deliberately stronger than "PID owns port": the snapshot already
  // proves the executable/command belongs to ROOT. Hosted Windows can blank or
  // mutate CommandLine during process teardown, so isLocalMcpServiceProcess()
  // alone can lose sight of the real listener before the socket is released.
  // Keep the exact creation identity once this conjunction is observed and
  // only ever re-kill that same process instance.
  const provenListenerPids = new Map();
  const deadline = Date.now() + PORTABLE_STOP_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const snapshot = portableProcessSnapshot();
    const serviceProcesses = snapshot.filter(isLocalMcpServiceProcess);
    const listeners = listenerPids(port);
    if (!serviceProcesses.length && !listeners.length) break;

    const byPid = new Map(snapshot.map((item) => [item.pid, item]));
    for (const pid of listeners) {
      // The fallback is only consulted for the already-observed listener PID.
      // It cannot expand the stop scope to arbitrary node.exe processes.
      if (!byPid.has(pid)) {
        const verified = provenPortableRuntimeListener(pid);
        if (verified) byPid.set(pid, verified);
      }
      const item = byPid.get(pid);
      if (!item) continue;
      const creationTicks = item.creationTicks || processCreationTicks(pid) || 0;
      if (creationTicks > 0 && !provenListenerPids.has(pid)) {
        provenListenerPids.set(pid, creationTicks);
      }
    }
    const depth = (item) => {
      let value = 0;
      let current = item;
      const visited = new Set();
      while (current && byPid.has(current.parentPid) && !visited.has(current.pid)) {
        visited.add(current.pid);
        value += 1;
        current = byPid.get(current.parentPid);
      }
      return value;
    };
    const candidateMap = new Map(serviceProcesses.map((item) => [item.pid, item]));
    for (const pid of listeners) {
      const item = byPid.get(pid);
      if (item && provenListenerPids.has(pid)) candidateMap.set(pid, item);
    }
    const candidates = [...candidateMap.values()].sort((left, right) => depth(right) - depth(left));
    if (!candidates.length) {
      // taskkill can remove the owning process from CIM before netstat stops
      // reporting its LISTENING row. A successful stop-local contract requires
      // both identities to disappear, so do not convert that short Windows
      // teardown lag into an immediate failure merely because there is nothing
      // left to kill. Reuse the existing bounded stop deadline and wait for the
      // listener view to converge. A genuinely unrelated listener will remain
      // visible until the deadline and still fail closed below.
      // If netstat still reports a PID that we already proved belonged to this
      // exact service instance, retry the direct kill while that PID's creation
      // identity still matches. Hosted Windows can leave the process alive
      // after the first taskkill even after its command line stops satisfying
      // the ownership snapshot. Never kill a recycled/unknown listener PID.
      for (const pid of listeners) {
        const expectedCreationTicks = killedPids.get(pid) || provenListenerPids.get(pid) || 0;
        if (!expectedCreationTicks) continue;
        const currentCreationTicks = processCreationTicks(pid);
        if (currentCreationTicks && currentCreationTicks === expectedCreationTicks) {
          terminateExactServiceInstance(pid, expectedCreationTicks);
        }
      }
      sleepSync(Math.min(100, Math.max(1, deadline - Date.now())));
      continue;
    }
    for (const item of candidates) {
      // Never use /T here. The MCP server may have user-launched descendants
      // that do not belong to the Portable service chain. Kill only processes
      // whose own command line identifies them as start-devspace wrappers,
      // logged-launcher, or the cli.js serve listener.
      terminateExactServiceInstance(item.pid, item.creationTicks || provenListenerPids.get(item.pid) || 0, true);
      killed.push({ pid: item.pid, name: item.name, executablePath: item.executablePath });
      const creationTicks = item.creationTicks || provenListenerPids.get(item.pid) || processCreationTicks(item.pid) || 0;
      killedPids.set(item.pid, creationTicks);
    }
    sleepSync(300);
  }

  // Windows can briefly keep a just-terminated PID observable after its
  // command line/listener have disappeared. Do not report stop-local success
  // until every PID that we explicitly terminated has actually left the
  // process table. Reuse the same overall stop deadline rather than adding a
  // second fixed grace period: the stop contract stays bounded while avoiding
  // a false-success race that can otherwise leak into an immediate restart.
  const sameProcessStillExists = (pid, expectedCreationTicks) => {
    const currentCreationTicks = processCreationTicks(pid);
    if (!currentCreationTicks) return false;
    // A numeric PID can be recycled immediately on hosted Windows runners.
    // Treat it as the same terminated service only when its process identity
    // still matches the instance we explicitly killed.
    if (expectedCreationTicks) {
      return currentCreationTicks === expectedCreationTicks;
    }
    return true;
  };
  let remainingKilledPids = [...killedPids.entries()]
    .filter(([pid, creationTicks]) => sameProcessStillExists(pid, creationTicks))
    .map(([pid]) => pid);
  while (remainingKilledPids.length && Date.now() < deadline) {
    sleepSync(Math.min(100, Math.max(1, deadline - Date.now())));
    remainingKilledPids = remainingKilledPids.filter((pid) =>
      sameProcessStillExists(pid, killedPids.get(pid) || 0));
  }
  const remainingProcesses = portableProcessSnapshot().filter(isLocalMcpServiceProcess);
  let remainingListeners = listenerPids(port);
  // Hosted Windows can retain a stale LISTENING row in netstat briefly after
  // the owning process is already gone. The restart contract is that the local
  // bind is actually available, not that every diagnostic view has converged.
  // If no Portable MCP process remains and an immediate kernel-level bind probe
  // succeeds, treat the stale netstat row as drained. A real unrelated listener
  // still causes bind() to fail and therefore remains fail-closed.
  if (!remainingProcesses.length && remainingListeners.length) {
    const portDrainDeadline = Date.now() + LOCAL_PORT_DRAIN_TIMEOUT_MS;
    while (remainingListeners.length && Date.now() < portDrainDeadline) {
      if (localTcpPortBindable(port)) {
        remainingListeners = [];
        break;
      }
      // If the socket is still held by the exact Portable-owned process we
      // proved above, keep terminating that identity throughout the kernel
      // drain window. This covers hosted runners where CIM stops returning the
      // original command line long before the process/socket is actually gone.
      for (const pid of remainingListeners) {
        const expectedCreationTicks = killedPids.get(pid) || provenListenerPids.get(pid) || 0;
        if (!expectedCreationTicks) continue;
        const currentCreationTicks = processCreationTicks(pid);
        if (currentCreationTicks > 0 && currentCreationTicks === expectedCreationTicks) {
          terminateExactServiceInstance(pid, expectedCreationTicks);
        }
      }
      sleepSync(Math.min(250, Math.max(1, portDrainDeadline - Date.now())));
      remainingListeners = listenerPids(port);
    }
    // One final kernel-level check wins over a lagging diagnostic snapshot.
    // If a real process still owns the socket this stays false and stop-local
    // continues to fail closed.
    if (remainingListeners.length && localTcpPortBindable(port)) remainingListeners = [];
  }
  return { killed, remainingProcesses, remainingListeners, remainingKilledPids, terminationDiagnostics };
}

function powershellLiteral(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function portableProcessSnapshot() {
  // A Windows runner may launch the Portable manager under an 8.3 path such
  // as RUNNER~1 while Win32_Process reports the same executable's long path.
  // Resolve both root aliases from the *existing root itself*; never match a
  // generic cli.js basename or claim an unrelated node.exe by its port.
  let canonicalRoot = ROOT;
  try { canonicalRoot = fs.realpathSync.native(ROOT); } catch {}
  const script = [
    "$ErrorActionPreference='Stop'",
    // Preserve the exact root spelling supplied by Node. On hosted Windows,
    // GetFullPath() can add an extended-path prefix (three extra characters)
    // to an already absolute root; a CIM ExecutablePath/CommandLine that uses
    // the ordinary spelling then fails every rooted StartsWith/IndexOf check.
    // Include normalized spellings as additional aliases, never as replacements.
    `$root=(${powershellLiteral(ROOT)}).TrimEnd('\\')`,
    `$canonicalRoot=(${powershellLiteral(canonicalRoot)}).TrimEnd('\\')`,
    // Older Windows/Powershell installations may reject CIM enumeration even
    // while classic WMI still works. Keep strict ownership predicates exactly
    // the same on both transports; if both fail, abort before killing anything.
    "$records=@();$cimError='';try{$records=@(Get-CimInstance Win32_Process -ErrorAction Stop)}catch{$cimError=$_.Exception.Message;try{$records=@(Get-WmiObject Win32_Process -ErrorAction Stop)}catch{throw ('CIM and WMI process enumeration both failed; no processes stopped. CIM: '+$cimError+'; WMI: '+$_.Exception.Message)}}",
    "$all=@($records | Select-Object ProcessId,ParentProcessId,Name,ExecutablePath,CommandLine,@{n='CreationTicks';e={try{if($_.CreationDate -is [datetime]){$_.CreationDate.ToUniversalTime().Ticks}else{[Management.ManagementDateTimeConverter]::ToDateTime([string]$_.CreationDate).ToUniversalTime().Ticks}}catch{0}}})",
    "$wrappers=@('cmd.exe','wscript.exe','cscript.exe','powershell.exe','pwsh.exe','bash.exe','sh.exe')",
    // Exclude the snapshot PowerShell itself. Its -Command text necessarily
    // contains $root, so the wrapper heuristic would otherwise classify the
    // enumerator as Portable-owned and every retry would discover a brand-new
    // powershell.exe that only exists to perform the next snapshot.
    // Hosted Windows sometimes expands an 8.3 TEMP root (RUNNER~1) in CIM
    // ExecutablePath while preserving the short Portable cli.js path in the
    // service argv. Trust only the exact root-scoped CLI path, not an arbitrary
    // node.exe merely listening on the configured port or mentioning DevSpace.
    "$roots=@($root,$canonicalRoot,[IO.Path]::GetFullPath($root),[IO.Path]::GetFullPath($canonicalRoot)) | Select-Object -Unique",
    "$cliPaths=@($roots | ForEach-Object { ($_+'\\app\\node_modules\\@waishnav\\devspace\\dist\\cli.js').Replace('\\','/') })",
    // A Windows runner can report the long executable path even when ROOT
    // and realpathSync.native(ROOT) still contain an 8.3 directory alias.
    // Only admit such node.exe candidates for a *second*, exact file-identity
    // check in Node below; a matching basename or command line is insufficient.
    "$owned=@($all | Where-Object {$exe=[string]$_.ExecutablePath;$cmd=[string]$_.CommandLine;$name=([string]$_.Name).ToLowerInvariant();$processId=[int]$_.ProcessId;$normalizedCmd=$cmd.Replace('\\','/');$exactCli=($name -eq 'node.exe' -and $cmd -and @($cliPaths | Where-Object {$normalizedCmd.IndexOf($_,[StringComparison]::OrdinalIgnoreCase) -ge 0}).Count -gt 0);$ownedExe=($exe -and @($roots | Where-Object {$exe.StartsWith(($_+'\\'),[StringComparison]::OrdinalIgnoreCase)}).Count -gt 0);$ownedWrapper=(($wrappers -contains $name) -and $cmd -and @($roots | Where-Object {$cmd.IndexOf(($_+'\\'),[StringComparison]::OrdinalIgnoreCase) -ge 0}).Count -gt 0);$nodeAliasCandidate=($name -eq 'node.exe' -and $exe -and $exe.EndsWith('\\runtime\\node\\node.exe',[StringComparison]::OrdinalIgnoreCase) -and $cmd -and @($roots | Where-Object {$cmd.IndexOf(($_+'\\'),[StringComparison]::OrdinalIgnoreCase) -ge 0}).Count -gt 0);$processId -ne $PID -and ($ownedExe -or $ownedWrapper -or $exactCli -or $nodeAliasCandidate)})",
    "$owned | Select-Object ProcessId,ParentProcessId,Name,ExecutablePath,CommandLine,CreationTicks | ConvertTo-Json -Compress",
  ].join(";");
  const result = childProcess.spawnSync(POWERSHELL_EXE, [
    "-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script,
  ], {
    encoding: "utf8",
    windowsHide: true,
    timeout: 20_000,
    maxBuffer: 8 * 1024 * 1024,
  });
  if (result.status !== 0) {
    throw new Error(`Unable to enumerate Portable-owned processes: ${String(result.stderr || result.stdout || "unknown error").trim()}`);
  }
  const text = String(result.stdout || "").trim();
  if (!text) return [];
  const parsed = JSON.parse(text);
  const roots = [ROOT, canonicalRoot].map((item) => item.toLowerCase().replace(/\\/g, "/"));
  const expectedNodeIdentity = (() => {
    try { return fs.statSync(NODE_EXE, { bigint: true }); } catch { return null; }
  })();
  return (Array.isArray(parsed) ? parsed : [parsed]).map((item) => ({
    pid: Number(item.ProcessId),
    parentPid: Number(item.ParentProcessId),
    creationTicks: Number(item.CreationTicks || 0),
    name: String(item.Name || ""),
    executablePath: String(item.ExecutablePath || ""),
    commandLine: String(item.CommandLine || ""),
  })).filter((item) => {
    if (!Number.isInteger(item.pid) || item.pid <= 0) return false;
    // Preserve every process already proven owned by the original path/CLI
    // predicate. The extra Windows 8.3 candidate must resolve to the exact
    // bundled runtime file on the same volume (NTFS dev + file ID), and its
    // command line must still refer to this Portable root. This never claims
    // another node.exe merely for sharing a basename, image, or port.
    if (item.name.toLowerCase() !== "node.exe"
      || !item.executablePath.toLowerCase().replace(/\\/g, "/").endsWith("/runtime/node/node.exe")) return true;
    const exe = item.executablePath.toLowerCase().replace(/\\/g, "/");
    const cmd = item.commandLine.toLowerCase().replace(/\\/g, "/");
    if (roots.some((root) => exe.startsWith(`${root}/`)
      || cmd.includes(`${root}/app/node_modules/@waishnav/devspace/dist/cli.js`))) return true;
    if (!expectedNodeIdentity || expectedNodeIdentity.ino === 0n
      || !roots.some((root) => cmd.includes(`${root}/`))) return false;
    try {
      const actual = fs.statSync(item.executablePath, { bigint: true });
      return actual.ino !== 0n && actual.dev === expectedNodeIdentity.dev
        && actual.ino === expectedNodeIdentity.ino;
    } catch { return false; }
  });
}

function invokedFromLocalMcpServiceTree() {
  const processes = portableProcessSnapshot();
  const byPid = new Map(processes.map((item) => [item.pid, item]));
  let pid = process.pid;
  const visited = new Set();
  while (Number.isInteger(pid) && pid > 0 && !visited.has(pid)) {
    visited.add(pid);
    const item = byPid.get(pid);
    if (!item) break;
    if (pid !== process.pid && isLocalMcpServiceProcess(item)) return true;
    pid = Number(item.parentPid || 0);
  }
  return false;
}

function validLocalRestartTaskName(value) {
  return String(value || "").startsWith(LOCAL_RESTART_TASK_PREFIX)
    && /^[0-9a-f]{32}$/i.test(String(value || "").slice(LOCAL_RESTART_TASK_PREFIX.length));
}

function cleanupLocalRestartController(state) {
  const taskName = String(state?.taskName || "");
  const taskXmlFile = path.resolve(String(state?.taskXmlFile || path.join(RUN_DIR, "invalid")));
  const runPrefix = `${path.resolve(RUN_DIR)}${path.sep}`.toLowerCase();
  if (validLocalRestartTaskName(taskName)) {
    runProgram("schtasks.exe", ["/end", "/tn", taskName], { ignoreExitCode: true });
    runProgram("schtasks.exe", ["/delete", "/tn", taskName, "/f"], { ignoreExitCode: true });
  }
  if (taskXmlFile.toLowerCase().startsWith(runPrefix)) fs.rmSync(taskXmlFile, { force: true });
}

function localRestartControllerXml(taskName, requestId, taskXmlFile) {
  const manager = path.join(ROOT, "setup", "portable-manager.cjs");
  const args = [
    manager,
    "restart-local-worker",
    "--request-id", requestId,
    "--restart-task-name", taskName,
    "--restart-task-xml", taskXmlFile,
  ];
  const quoteArgument = (value) => `"${String(value).replace(/"/g, '\\"')}"`;
  const argumentText = args.map(quoteArgument).join(" ");
  const sid = currentUserSid();
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.4" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Author>${xmlEscape(currentWindowsUser())}</Author><Description>One-shot DevSpace Portable local MCP restart controller.</Description></RegistrationInfo>
  <Triggers />
  <Principals><Principal id="Author"><UserId>${xmlEscape(sid)}</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <IdleSettings><StopOnIdleEnd>false</StopOnIdleEnd><RestartOnIdle>false</RestartOnIdle></IdleSettings>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <Hidden>true</Hidden>
    <RunOnlyIfIdle>false</RunOnlyIfIdle>
    <WakeToRun>false</WakeToRun>
    <ExecutionTimeLimit>PT5M</ExecutionTimeLimit>
    <Priority>6</Priority>
  </Settings>
  <Actions Context="Author"><Exec><Command>${xmlEscape(NODE_EXE)}</Command><Arguments>${xmlEscape(argumentText)}</Arguments><WorkingDirectory>${xmlEscape(ROOT)}</WorkingDirectory></Exec></Actions>
</Task>`;
}

function scheduleLocalRestartController() {
  ensureLocalRuntime();
  requireOwnedTask(TASK_MCP);
  fs.mkdirSync(RUN_DIR, { recursive: true });

  const existing = readJson(LOCAL_RESTART_STATE_FILE, null);
  const existingAgeMs = existing?.createdAt ? Date.now() - Date.parse(existing.createdAt) : Number.POSITIVE_INFINITY;
  if (existing && new Set(["scheduled", "acknowledged", "restarting"]).has(existing.status)
      && existingAgeMs >= 0 && existingAgeMs < 120_000
      && validLocalRestartTaskName(existing.taskName) && taskExists(existing.taskName)) {
    return `Local MCP restart is already delegated to independent controller PID ${Number(existing.workerPid || 0) || "pending"}. Public tunnel will not be touched.`;
  }
  if (existing) cleanupLocalRestartController(existing);

  const requestId = crypto.randomUUID();
  const taskName = `${LOCAL_RESTART_TASK_PREFIX}${crypto.randomBytes(16).toString("hex")}`;
  const taskXmlFile = path.join(RUN_DIR, `local-restart-${requestId}.xml`);
  writeAtomic(taskXmlFile, `\uFEFF${localRestartControllerXml(taskName, requestId, taskXmlFile)}`, "utf16le");
  writeJson(LOCAL_RESTART_STATE_FILE, {
    requestId,
    taskName,
    taskXmlFile,
    requesterPid: process.pid,
    status: "scheduled",
    createdAt: new Date().toISOString(),
    publicTunnelTouched: false,
  });
  try {
    runProgram("schtasks.exe", ["/create", "/tn", taskName, "/xml", taskXmlFile, "/f"]);
    runProgram("schtasks.exe", ["/run", "/tn", taskName]);
  } catch (error) {
    cleanupLocalRestartController({ taskName, taskXmlFile });
    writeJson(LOCAL_RESTART_STATE_FILE, {
      requestId, taskName, taskXmlFile, status: "failed", failedAt: new Date().toISOString(),
      error: String(error?.message || error), publicTunnelTouched: false,
    });
    throw error;
  }

  const deadline = Date.now() + 10_000;
  let acknowledgement = null;
  while (Date.now() < deadline) {
    const state = readJson(LOCAL_RESTART_STATE_FILE, null);
    if (state?.requestId === requestId
        && new Set(["acknowledged", "restarting", "completed"]).has(state.status)
        && Number(state.workerPid) > 0) {
      acknowledgement = state;
      break;
    }
    sleepSync(100);
  }
  if (!acknowledgement) {
    cleanupLocalRestartController({ taskName, taskXmlFile });
    writeJson(LOCAL_RESTART_STATE_FILE, {
      requestId, taskName, taskXmlFile, status: "failed", failedAt: new Date().toISOString(),
      error: "one-shot local restart controller did not acknowledge launch", publicTunnelTouched: false,
    });
    throw new Error("Detached local MCP restart controller failed to acknowledge launch; current MCP was left running and the public tunnel was not touched.");
  }
  return `Local MCP restart delegated to independent one-shot controller PID ${acknowledgement.workerPid}. The current MCP request may disconnect briefly after acknowledgement; public tunnel will not be touched.`;
}

async function runLocalRestartWorker() {
  const requestId = argumentValue("--request-id");
  const taskName = argumentValue("--restart-task-name");
  const taskXmlFile = path.resolve(argumentValue("--restart-task-xml") || path.join(RUN_DIR, "invalid"));
  const state = readJson(LOCAL_RESTART_STATE_FILE, null);
  if (!requestId || state?.requestId !== requestId || state?.taskName !== taskName || !validLocalRestartTaskName(taskName)) {
    throw new Error("Local restart worker capability does not match the active controller state.");
  }
  writeJson(LOCAL_RESTART_STATE_FILE, {
    ...state,
    status: "acknowledged",
    workerPid: process.pid,
    acknowledgedAt: new Date().toISOString(),
    publicTunnelTouched: false,
  });

  // Give the original MCP tool response enough time to flush before ending the
  // Scheduled Task that owns its process tree. This worker is in a different
  // one-shot Task Scheduler job and therefore survives that /End operation.
  sleepSync(3_000);
  try {
    const current = readJson(LOCAL_RESTART_STATE_FILE, state);
    writeJson(LOCAL_RESTART_STATE_FILE, {
      ...current,
      status: "restarting",
      restartingAt: new Date().toISOString(),
      publicTunnelTouched: false,
    });
    const stopped = stopLocalServiceOnly();
    const started = await startLocalOnly();
    writeJson(LOCAL_RESTART_STATE_FILE, {
      ...readJson(LOCAL_RESTART_STATE_FILE, current),
      status: "completed",
      completedAt: new Date().toISOString(),
      stopped,
      started,
      publicTunnelTouched: false,
    });
  } catch (error) {
    try {
      if (taskOwnedByRoot(TASK_MCP) && !taskEnabled(TASK_MCP)) setOwnedTaskEnabled(TASK_MCP, true);
    } catch {}
    writeJson(LOCAL_RESTART_STATE_FILE, {
      ...readJson(LOCAL_RESTART_STATE_FILE, state),
      status: "failed",
      failedAt: new Date().toISOString(),
      error: String(error?.stack || error),
      publicTunnelTouched: false,
    });
    throw error;
  } finally {
    const runPrefix = `${path.resolve(RUN_DIR)}${path.sep}`.toLowerCase();
    if (taskXmlFile.toLowerCase().startsWith(runPrefix)) fs.rmSync(taskXmlFile, { force: true });
    runProgram("schtasks.exe", ["/delete", "/tn", taskName, "/f"], { ignoreExitCode: true });
  }
}

function cleanupRunState() {
  for (const file of [
    MCP_PID_FILE,
    TUNNEL_PID_FILE,
    NGROK_PID_FILE,
    TUNNEL_SUPERVISOR_PID_FILE,
    TUNNEL_NETWORK_STATE_FILE,
    TUNNEL_STOP_FILE,
    DASHBOARD_PUBLIC_PROBE_FILE,
    UI_LEASE_FILE,
    COMPUTER_USE_BROKER_FILE,
  ]) {
    fs.rmSync(file, { force: true });
  }
  fs.rmSync(COMPUTER_USE_REQUESTS, { recursive: true, force: true });
  fs.rmSync(COMPUTER_USE_RESPONSES, { recursive: true, force: true });
}

function stopPortableOwnedProcesses(excludePids = []) {
  const environmentExcludePids = String(process.env.DEVSPACE_STOP_EXCLUDE_PID || "")
    .split(/[;,\s]+/)
    .map((value) => Number(value))
    .filter((pid) => Number.isInteger(pid) && pid > 0);
  const excluded = new Set([
    process.pid,
    process.ppid,
    Number(process.env.DEVSPACE_NATIVE_UI_PID || 0),
    ...environmentExcludePids,
    ...excludePids,
  ].map(Number).filter((pid) => Number.isInteger(pid) && pid > 0));
  const killed = [];
  const killedIdentities = new Map();
  const validParent = (child, parent) => {
    if (!parent) return false;
    if (!Number.isFinite(child?.creationTicks) || child.creationTicks <= 0) return true;
    if (!Number.isFinite(parent?.creationTicks) || parent.creationTicks <= 0) return true;
    // Windows keeps the creator PID after a parent exits. If that PID is later
    // reused, a snapshot can otherwise invent a false ancestry edge and exempt
    // an owned orphan merely because the new process happens to have the same
    // numeric PID. A real parent must have existed no later than its child.
    return parent.creationTicks <= child.creationTicks;
  };
  const eligible = (processes) => {
    const byPid = new Map(processes.map((item) => [item.pid, item]));
    const expandedExcluded = new Set(excluded);
    for (const pid of [...excluded]) {
      let current = byPid.get(pid);
      const visited = new Set();
      while (current && !visited.has(current.pid)) {
        visited.add(current.pid);
        expandedExcluded.add(current.pid);
        if (Number.isInteger(current.parentPid) && current.parentPid > 0) expandedExcluded.add(current.parentPid);
        const parent = byPid.get(current.parentPid);
        current = validParent(current, parent) ? parent : null;
      }
    }
    return processes.filter((item) => {
      let current = item;
      const visited = new Set();
      while (current && !visited.has(current.pid)) {
        if (expandedExcluded.has(current.pid)) return false;
        visited.add(current.pid);
        const parent = byPid.get(current.parentPid);
        current = validParent(current, parent) ? parent : null;
      }
      return true;
    });
  };
  const deadline = Date.now() + PORTABLE_STOP_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const snapshot = portableProcessSnapshot();
    const byPid = new Map(snapshot.map((item) => [item.pid, item]));
    const depth = (item) => {
      let value = 0;
      let current = item;
      const visited = new Set();
      while (current && byPid.has(current.parentPid) && !visited.has(current.pid)) {
        visited.add(current.pid);
        const parent = byPid.get(current.parentPid);
        if (!validParent(current, parent)) break;
        value += 1;
        current = parent;
      }
      return value;
    };
    const processes = eligible(snapshot)
      .sort((left, right) => depth(right) - depth(left));
    if (!processes.length) {
      // taskkill /F may return before the exact process object has fully
      // disappeared on hosted Windows. During that exit window CIM can also
      // transiently omit the command line/executable path that made the process
      // Portable-owned, so a fresh ownership snapshot alone is not a sufficient
      // success condition. Once a PID has been proven owned and selected for
      // termination, retain its immutable creation identity until it is gone.
      // This does not broaden the kill surface: a recycled PID is ignored when
      // its CreationTicks differ, and unrelated descendants were never inserted
      // into killedIdentities in the first place.
      const lingeringOwnedPids = [...killedIdentities.entries()]
        .filter(([pid, creationTicks]) => {
          const currentCreationTicks = processCreationTicks(pid);
          return currentCreationTicks > 0
            && creationTicks > 0 && currentCreationTicks === creationTicks;
        })
        .map(([pid]) => pid);
      if (!lingeringOwnedPids.length) break;
      for (const pid of lingeringOwnedPids) {
        runProgram("taskkill.exe", ["/pid", String(pid), "/f"], { ignoreExitCode: true });
      }
      sleepSync(Math.min(200, Math.max(1, deadline - Date.now())));
      continue;
    }
    for (const item of processes) {
      // Do not use taskkill /T here. DevSpace can launch arbitrary user tools
      // as children of the MCP server; recursively killing the process tree can
      // terminate unrelated applications such as VPN/proxy clients. Every
      // Portable wrapper/runtime process is identified by its own executable or
      // command line referencing ROOT, so terminate those owned PIDs directly
      // and leave unrelated descendants alone.
      runProgram("taskkill.exe", ["/pid", String(item.pid), "/f"], { ignoreExitCode: true });
      killed.push({ pid: item.pid, name: item.name, executablePath: item.executablePath });
      if (!killedIdentities.has(item.pid)) {
        killedIdentities.set(item.pid, item.creationTicks || 0);
      }
    }
    sleepSync(400);
  }
  const remaining = eligible(portableProcessSnapshot());
  const remainingKilledPids = [...killedIdentities.entries()]
    .filter(([pid, creationTicks]) => {
      const currentCreationTicks = processCreationTicks(pid);
      return currentCreationTicks > 0
        && (!creationTicks || currentCreationTicks === creationTicks);
    })
    .map(([pid]) => pid);
  return { killed, remaining, remainingKilledPids, excluded: [...excluded] };
}

function stopOrphanedComputerUseBrokers() {
  const stopped = [];
  for (const item of portableProcessSnapshot()) {
    if (!/computer-use-broker\.cjs/i.test(item.commandLine)) continue;
    if (item.pid === process.pid || item.pid === process.ppid) continue;
    runProgram("taskkill.exe", ["/pid", String(item.pid), "/f"], { ignoreExitCode: true });
    stopped.push(item.pid);
  }
  return stopped;
}

function stopServices(options = {}) {
  const deployment = readJson(DEPLOYMENT_FILE, { port: 7676 });
  fs.mkdirSync(RUN_DIR, { recursive: true });
  // Full shutdown stops Portable-owned SSH supervisors; restart-local does not.
  reverseTunnel.requestStopAll(ROOT);
  sleepSync(1500);
  writeAtomic(TUNNEL_STOP_FILE, "stop\n");
  const managedTasks = [TASK_TUNNEL, TASK_MCP].filter((task) => taskOwnedByRoot(task));
  const enabledBeforeStop = new Map(managedTasks.map((task) => [task, taskEnabled(task)]));
  for (const task of managedTasks) setOwnedTaskEnabled(task, false);
  for (const task of [TASK_TUNNEL, LEGACY_TASK_NGROK, TASK_MCP]) endOwnedTask(task);
  const lease = readJson(UI_LEASE_FILE, null);
  stopComputerUseBroker();
  stopOrphanedComputerUseBrokers();
  cancelComputerUseRequests(lease?.leaseId || null);
  stopRecordedTunnelProcess();
  stopRecordedProcess(MCP_PID_FILE, "node.exe", Number(deployment.port || 7676));
  const processResult = stopPortableOwnedProcesses(options.excludePids || []);
  cleanupRunState();
  const remainingPids = new Set(processResult.remaining.map((item) => item.pid));
  const listenerRemaining = listenerPids(Number(deployment.port || 7676)).filter((pid) => remainingPids.has(pid));
  if (processResult.remaining.length || processResult.remainingKilledPids.length || listenerRemaining.length) {
    const details = [
      ...processResult.remaining.map((item) => `${item.pid} ${item.name} ${item.executablePath}`),
      ...processResult.remainingKilledPids.map((pid) =>
        `${pid} was proven Portable-owned and terminated but remains the same process instance`),
      ...listenerRemaining.map((pid) => `${pid} still listens on 127.0.0.1:${deployment.port || 7676}`),
    ];
    throw new Error(`Portable stop could not terminate these owned processes within ${PORTABLE_STOP_TIMEOUT_MS / 1000} seconds:\n${details.join("\n")}`);
  }
  if (!options.leaveDisabled) {
    for (const [task, wasEnabled] of enabledBeforeStop.entries()) {
      if (wasEnabled) setOwnedTaskEnabled(task, true);
    }
  }
  return `Portable DevSpace, tunnel, Computer Use Broker, and ${processResult.killed.length} Portable-owned process(es) were stopped. No background service PID remains.`;
}

function stopLocalServiceOnly(options = {}) {
  const deployment = readJson(DEPLOYMENT_FILE, { port: 7676 });
  const port = Number(deployment.port || 7676);
  const owned = taskOwnedByRoot(TASK_MCP);
  const wasEnabled = owned && taskEnabled(TASK_MCP);
  if (owned) setOwnedTaskEnabled(TASK_MCP, false);
  endOwnedTask(TASK_MCP);
  stopRecordedProcess(MCP_PID_FILE, "node.exe", port);
  const serviceStop = stopLocalMcpServiceProcesses(port);
  fs.rmSync(MCP_PID_FILE, { force: true });
  if (serviceStop.remainingProcesses.length || serviceStop.remainingListeners.length || serviceStop.remainingKilledPids.length) {
    // Failure-only evidence makes hosted Windows CI regressions actionable
    // without exposing command lines, credentials or expanding kill scope.
    const finalOwnedPids = new Set(portableProcessSnapshot().map((item) => item.pid));
    const details = [
      ...serviceStop.remainingProcesses.map((item) => `${item.pid} ${item.name} ${item.commandLine}`),
      ...serviceStop.remainingListeners.map((pid) => `${pid} still listens on 127.0.0.1:${port}; ownedSnapshot=${finalOwnedPids.has(pid)}; previouslyKilled=${serviceStop.killed.some((item) => item.pid === pid)}; image=${processImageName(pid)}; creationTicksAvailable=${processCreationTicks(pid) > 0}`),
      ...serviceStop.remainingKilledPids.map((pid) => `${pid} was terminated by stop-local but remains observable in the process table`),
      ...serviceStop.terminationDiagnostics,
    ];
    throw new Error(`Local MCP stop did not fully release 127.0.0.1:${port} within ${(PORTABLE_STOP_TIMEOUT_MS + LOCAL_PORT_DRAIN_TIMEOUT_MS) / 1000} seconds:\n${details.join("\n")}`);
  }
  if (!options.leaveDisabled && owned && wasEnabled) setOwnedTaskEnabled(TASK_MCP, true);
  return `Local MCP service stopped. Public tunnel state was left unchanged.`;
}

function cleanupTunnelRunStateOnly() {
  for (const file of [
    TUNNEL_PID_FILE,
    NGROK_PID_FILE,
    TUNNEL_SUPERVISOR_PID_FILE,
    TUNNEL_NETWORK_STATE_FILE,
    DASHBOARD_PUBLIC_PROBE_FILE,
  ]) {
    try { fs.rmSync(file, { force: true }); } catch {}
  }
}

function stopPublicTunnelOnly(options = {}) {
  fs.mkdirSync(RUN_DIR, { recursive: true });
  writeAtomic(TUNNEL_STOP_FILE, "stop\n");
  const owned = taskOwnedByRoot(TASK_TUNNEL);
  const wasEnabled = owned && taskEnabled(TASK_TUNNEL);
  if (owned) setOwnedTaskEnabled(TASK_TUNNEL, false);
  endOwnedTask(TASK_TUNNEL);
  stopRecordedTunnelProcess();
  stopRecordedProcess(TUNNEL_SUPERVISOR_PID_FILE, "node.exe");
  cleanupTunnelRunStateOnly();
  if (!options.leaveDisabled && owned && wasEnabled) setOwnedTaskEnabled(TASK_TUNNEL, true);
  return `Public tunnel stopped. Local MCP service was left unchanged.`;
}

function shutdownServices() {
  // "Stop all and exit" is a terminal user action. Keep any existing tasks
  // disabled so they cannot race the UI shutdown or immediately recreate
  // background processes while the user is trying to remove the Portable
  // directory. Unlike disableServices(), this also works after tasks were
  // already uninstalled.
  const message = stopServices({ leaveDisabled: true });
  for (const task of [TASK_TUNNEL, TASK_MCP]) {
    if (taskOwnedByRoot(task)) setOwnedTaskEnabled(task, false);
  }
  return `${message}\nPortable scheduled tasks, when present, remain disabled after the control center exits.`;
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function validateLocalStartConfiguration(deployment, config) {
  const configuredPort = Number(config.port || deployment.port || 7676);
  if (!Number.isInteger(configuredPort) || configuredPort < 1024 || configuredPort > 65535) {
    throw new Error("Saved local port is invalid. Save the configuration again.");
  }
  if (!fs.existsSync(AUTH_FILE) || String(readJson(AUTH_FILE, {}).ownerToken || "").length < 16) {
    throw new Error("Owner Password is missing or invalid. Save the configuration again.");
  }
  return { port: configuredPort };
}

function validateTunnelStartConfiguration(provider, deployment, config) {
  const local = validateLocalStartConfiguration(deployment, config);
  const publicBaseUrl = normalizePublicBaseUrl(config.publicBaseUrl || deployment.publicBaseUrl);
  if (provider === "ngrok" && !existingNgrokToken()) {
    throw new Error("ngrok Authtoken is missing. Save a real token before starting.");
  }
  if (provider === "cloudflare" && !existingCloudflareToken()) {
    throw new Error("Cloudflare Tunnel Token is missing. Save a real token before starting.");
  }
  return { publicBaseUrl, port: local.port };
}

function validateStartConfiguration(provider, deployment, config) {
  return validateTunnelStartConfiguration(provider, deployment, config);
}

async function localServiceReady(port) {
  const metadata = await probeUrl(`http://127.0.0.1:${port}/.well-known/oauth-protected-resource/mcp`, 2500);
  const authorization = await probeUrl(`http://127.0.0.1:${port}/.well-known/oauth-authorization-server`, 2500);
  return metadata.status === 200 && authorization.status === 200;
}

async function publicServiceReady(publicBaseUrl) {
  const metadata = await probeUrl(`${publicBaseUrl}/.well-known/oauth-protected-resource/mcp`, 5000);
  const authorization = await probeUrl(`${publicBaseUrl}/.well-known/oauth-authorization-server`, 5000);
  return metadata.status === 200 && authorization.status === 200;
}

async function waitForCondition(timeoutMs, condition, intervalMs = 500) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    last = await condition();
    if (last?.ready) return last;
    await delay(intervalMs);
  }
  return last ?? { ready: false, reason: "not-checked" };
}

async function startLocalService(port) {
  let lastReason = "not attempted";
  for (let attempt = 1; attempt <= SERVICE_START_ATTEMPTS; attempt += 1) {
    endOwnedTask(TASK_MCP);
    stopRecordedProcess(MCP_PID_FILE, "node.exe", port);
    const beforeStart = stopLocalMcpServiceProcesses(port);
    if (beforeStart.remainingProcesses.length || beforeStart.remainingListeners.length || beforeStart.remainingKilledPids.length) {
      const listeners = beforeStart.remainingListeners.join(", ") || "none";
      const exiting = beforeStart.remainingKilledPids.join(", ") || "none";
      throw new Error(`DevSpace local service cannot start because cleanup is incomplete after ${PORTABLE_STOP_TIMEOUT_MS / 1000} seconds (listener PID(s): ${listeners}; terminated-but-still-observable PID(s): ${exiting}).`);
    }
    taskCommand("run", TASK_MCP);
    const result = await waitForCondition(LOCAL_SERVICE_START_TIMEOUT_MS, async () => ({
      ready: await localServiceReady(port),
      attempt,
    }));
    if (result.ready) return result;
    lastReason = `attempt ${attempt} did not expose both local OAuth metadata endpoints`;
    endOwnedTask(TASK_MCP);
    stopRecordedProcess(MCP_PID_FILE, "node.exe", port);
    stopLocalMcpServiceProcesses(port);
    await delay(750);
  }
  throw new Error(`DevSpace local service failed after ${SERVICE_START_ATTEMPTS} attempts: ${lastReason}. Check logs\\devspace.log.`);
}

async function startPublicTunnel(provider, publicBaseUrl, port) {
  const spec = tunnelProcessSpec(provider);
  endOwnedTask(TASK_TUNNEL);
  stopRecordedTunnelProcess();
  fs.rmSync(TUNNEL_STOP_FILE, { force: true });
  taskCommand("run", TASK_TUNNEL);
  const last = await waitForCondition(TUNNEL_START_TIMEOUT_MS, async () => {
    const network = readJson(TUNNEL_NETWORK_STATE_FILE, null);
    if (provider === "ngrok") {
      const agent = await ngrokAgentState(publicBaseUrl);
      const publicReady = agent.matchingTunnel ? await publicServiceReady(publicBaseUrl) : false;
      return {
        ready: Boolean(agent.matchingTunnel && publicReady),
        agentReachable: agent.reachable,
        matchingTunnel: agent.matchingTunnel,
        publicReady,
        networkMode: network?.mode || "unknown",
        networkReason: network?.reason || "unknown",
        proxySource: network?.proxySource || "none",
      };
    }
    const childStatus = recordedProcessStatus(TUNNEL_PID_FILE, spec.image);
    const publicReady = childStatus.running && network?.paused !== true
      ? await publicServiceReady(publicBaseUrl)
      : false;
    return {
      ready: Boolean(childStatus.running && network?.paused !== true && publicReady),
      childRunning: childStatus.running,
      publicReady,
      networkMode: network?.mode || "unknown",
      networkReason: network?.reason || "unknown",
    };
  }, 1000);
  if (last.ready) return last;
  const supervisor = recordedProcessStatus(TUNNEL_SUPERVISOR_PID_FILE, "node.exe");
  if (supervisor.running) {
    return {
      ...last,
      deferred: true,
      supervisorPid: supervisor.pid,
      reason: "public-tunnel-recovering-on-current-network-path",
    };
  }
  endOwnedTask(TASK_TUNNEL);
  stopRecordedTunnelProcess();
  const providerHint = provider === "cloudflare"
    ? `Verify that ${publicBaseUrl} routes to http://127.0.0.1:${port}.`
    : "Verify that the configured domain belongs to the same ngrok account as the Authtoken.";
  const logTail = safeLogTail(spec.logFile, 30);
  throw new Error(
    `${provider} could not start its tunnel supervisor for ${publicBaseUrl}.\n` +
    `${providerHint}\nLast readiness: ${JSON.stringify(last)}\n\n` +
    `Recent ${provider} log:\n${logTail || `(no ${provider} log output)`}`,
  );
}

async function startLocalOnly() {
  ensureLocalRuntime();
  seedBundledPlugins();
  if (!taskExists(TASK_MCP)) {
    throw new Error("Portable MCP scheduled task is not installed. Save the configuration and install tasks first.");
  }
  requireOwnedTask(TASK_MCP);
  if (!taskEnabled(TASK_MCP)) setOwnedTaskEnabled(TASK_MCP, true);
  const deployment = readJson(DEPLOYMENT_FILE, { port: 7676 });
  const config = readJson(CONFIG_FILE, {});
  const expected = validateLocalStartConfiguration(deployment, config);
  if (await localServiceReady(expected.port)) {
    return `Local MCP service is already healthy on 127.0.0.1:${expected.port}. Public tunnel was not touched.`;
  }
  await startLocalService(expected.port);
  return `Local MCP service started successfully on 127.0.0.1:${expected.port}. Public tunnel was not touched.`;
}

async function startTunnelOnly() {
  const provider = selectedTunnelProvider();
  ensureRuntime(provider);
  if (!taskExists(TASK_TUNNEL)) {
    throw new Error("Portable tunnel scheduled task is not installed. Save the configuration and install tasks first.");
  }
  requireOwnedTask(TASK_TUNNEL);
  if (!taskEnabled(TASK_TUNNEL)) setOwnedTaskEnabled(TASK_TUNNEL, true);
  const deployment = readJson(DEPLOYMENT_FILE, { port: 7676 });
  const config = readJson(CONFIG_FILE, {});
  const expected = validateTunnelStartConfiguration(provider, deployment, config);
  if (!(await localServiceReady(expected.port))) {
    throw new Error(`Local MCP is not healthy on 127.0.0.1:${expected.port}. Start the local MCP service first.`);
  }
  if (provider === "ngrok") {
    const currentAgent = await ngrokAgentState(expected.publicBaseUrl);
    if (currentAgent.matchingTunnel && await publicServiceReady(expected.publicBaseUrl)) {
      return `Public ngrok tunnel is already active. Local MCP was not restarted.`;
    }
  } else {
    const current = recordedProcessStatus(TUNNEL_PID_FILE, tunnelProcessSpec(provider).image);
    if (current.running && await publicServiceReady(expected.publicBaseUrl)) {
      return `Public ${provider} tunnel is already running. Local MCP was not restarted.`;
    }
  }
  const started = await startPublicTunnel(provider, expected.publicBaseUrl, expected.port);
  if (started?.deferred) {
    return `Public ${provider} tunnel supervisor started and will recover on the current Windows network path. Local MCP remained online.`;
  }
  return `Public ${provider} tunnel started without restarting the local MCP service.`;
}

async function startServices() {
  if (readJson(DEPLOYMENT_FILE, {}).localOnly === true) {
    return startLocalOnly();
  }
  const provider = selectedTunnelProvider();
  ensureLocalRuntime();
  seedBundledPlugins();
  const missingTasks = [TASK_MCP, TASK_TUNNEL].filter((task) => !taskExists(task));
  if (missingTasks.length) {
    throw new Error(
      `Portable scheduled tasks are not installed: ${missingTasks.join(", ")}. ` +
      "Save the configuration and install the tasks before starting services.",
    );
  }
  requireOwnedTask(TASK_MCP);
  requireOwnedTask(TASK_TUNNEL);
  if (!taskEnabled(TASK_MCP)) setOwnedTaskEnabled(TASK_MCP, true);
  const tunnelEnabled = taskEnabled(TASK_TUNNEL);
  const deployment = readJson(DEPLOYMENT_FILE, { port: 7676 });
  const config = readJson(CONFIG_FILE, {});
  const localExpected = validateLocalStartConfiguration(deployment, config);
  const existingLocal = await localServiceReady(localExpected.port);
  if (!tunnelEnabled) {
    if (!existingLocal) await startLocalService(localExpected.port);
    return `Portable DevSpace local MCP is healthy. Public ${provider} tunnel remains disabled by user/task state and was not started.\nOwner Password file (auth.json): ${AUTH_FILE}`;
  }
  ensureRuntime(provider);
  const expected = validateTunnelStartConfiguration(provider, deployment, config);
  const existingTunnelProcess = provider === "ngrok"
    ? (await ngrokAgentState(expected.publicBaseUrl)).matchingTunnel
    : recordedProcessStatus(TUNNEL_PID_FILE, tunnelProcessSpec(provider).image).running;
  const existingTunnel = Boolean(existingTunnelProcess && await publicServiceReady(expected.publicBaseUrl));
  if (existingLocal && existingTunnel) {
    return `Portable DevSpace and ${provider} are already healthy; no restart was required.\nOwner Password file (auth.json): ${AUTH_FILE}`;
  }
  try {
    if (!existingLocal) await startLocalService(localExpected.port);
    const tunnelStart = existingTunnel ? { ready: true } : await startPublicTunnel(provider, expected.publicBaseUrl, expected.port);
    if (tunnelStart?.deferred) {
      return `Portable DevSpace local MCP started successfully. Public ${provider} tunnel remains enabled and will retry through the current Windows network path. If the active VPN, firewall, or network policy blocks ${provider}, allow that provider or configure an independent outbound proxy.\n` +
        `Owner Password file (auth.json): ${AUTH_FILE}`;
    }
    return `Portable DevSpace local MCP and ${provider} tunnel started successfully; local OAuth endpoints are healthy and the tunnel agent is active.\n` +
      `Owner Password file (auth.json): ${AUTH_FILE}`;
  } catch (error) {
    throw error;
  }
}

async function enableServices() {
  requireOwnedTask(TASK_MCP);
  requireOwnedTask(TASK_TUNNEL);
  runProgram("schtasks.exe", ["/change", "/tn", TASK_MCP, "/enable"]);
  runProgram("schtasks.exe", ["/change", "/tn", TASK_TUNNEL, "/enable"]);
  return await startServices();
}

function disableServices() {
  requireOwnedTask(TASK_MCP);
  requireOwnedTask(TASK_TUNNEL);
  stopServices({ leaveDisabled: true });
  setOwnedTaskEnabled(TASK_TUNNEL, false);
  setOwnedTaskEnabled(TASK_MCP, false);
  return "Portable tasks were stopped and disabled for future logins.";
}

function uninstallTasks() {
  stopServices({ leaveDisabled: true });
  for (const task of [TASK_TUNNEL, LEGACY_TASK_NGROK, TASK_MCP]) {
    if (taskOwnedByRoot(task)) {
      runProgram("schtasks.exe", ["/delete", "/tn", task, "/f"], { ignoreExitCode: true });
    }
  }
  // A task host may outlive schtasks /delete briefly. Run one more direct-PID
  // cleanup pass after deletion and fail closed if a Portable-owned process is
  // still alive. This guarantees that, after the UI/manager processes exit,
  // the installation directory is not held open by a hidden launcher chain.
  sleepSync(300);
  const finalProcesses = stopPortableOwnedProcesses();
  cleanupRunState();
  if (finalProcesses.remaining.length) {
    const details = finalProcesses.remaining.map((item) => `${item.pid} ${item.name} ${item.executablePath}`);
    throw new Error(`Portable scheduled tasks were deleted but background processes remain:\n${details.join("\n")}`);
  }
  return "Portable scheduled tasks were removed. No Portable background process remains; configuration and OAuth data were preserved.";
}

function taskExists(task) {
  return runProgram("schtasks.exe", ["/query", "/tn", task], { ignoreExitCode: true }).status === 0;
}

function readRecordedPid(pidFile) {
  if (!fs.existsSync(pidFile)) return null;
  const pid = Number(fs.readFileSync(pidFile, "utf8").trim());
  return Number.isInteger(pid) && pid > 0 ? pid : null;
}

function recordedProcessStatus(pidFile, expectedImage, requiredListenerPort = null) {
  const pid = readRecordedPid(pidFile);
  if (!pid) return { pid: null, image: "", running: false, listenerMatch: false };
  const image = processImageName(pid);
  const running = image === expectedImage.toLowerCase();
  const listenerMatch = running && requiredListenerPort !== null ? listenerPids(requiredListenerPort).includes(pid) : running;
  return { pid, image, running, listenerMatch };
}

function redactSecrets(text) {
  let safe = String(text || "");
  for (const secret of [existingNgrokToken(), existingCloudflareToken(), readJson(AUTH_FILE, {}).ownerToken]) {
    if (secret && String(secret).length >= 8) safe = safe.split(String(secret)).join("[REDACTED]");
  }
  return safe
    .replace(/(authtoken\s*[:=]\s*)\S+/gi, "$1[REDACTED]")
    .replace(/(tunnel[_ -]?token\s*[:=]\s*)\S+/gi, "$1[REDACTED]");
}

function safeLogTail(file, count) {
  if (!fs.existsSync(file)) return "";
  const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
  return redactSecrets(lines.slice(-count).join("\n")).trim();
}

function normalizeOutboundProxyUrl(value) {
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

function localProxyHealthy(proxyUrl) {
  if (!proxyUrl) return false;
  let parsed;
  try { parsed = new URL(proxyUrl); } catch { return false; }
  const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!["127.0.0.1", "localhost", "::1"].includes(host)) return true;
  const port = Number(parsed.port || 0);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) return false;
  const result = runProgram("netstat.exe", ["-ano", "-p", "TCP"], { ignoreExitCode: true, outputEncoding: "utf-8" });
  if (result.status !== 0) return false;
  const escaped = String(port).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:127\\.0\\.0\\.1|0\\.0\\.0\\.0|\\[::\\]|\\[::1\\]|::):${escaped}\\s+\\S+\\s+LISTENING`, "i").test(String(result.output || ""));
}

function windowsInternetProxyState() {
  const key = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings";
  const query = runProgram("reg.exe", ["query", key], { ignoreExitCode: true, outputEncoding: "utf-8" });
  const text = String(query.output || "");
  const enableMatch = text.match(/ProxyEnable\s+REG_DWORD\s+0x([0-9a-f]+)/i);
  const serverMatch = text.match(/ProxyServer\s+REG_SZ\s+([^\r\n]+)/i);
  const enabled = Boolean(enableMatch && Number.parseInt(enableMatch[1], 16) !== 0);
  const rawServer = serverMatch ? serverMatch[1].trim() : "";
  let candidate = "";
  if (rawServer && !rawServer.includes("=") && !rawServer.includes(";")) {
    candidate = normalizeOutboundProxyUrl(rawServer);
  } else if (rawServer) {
    const entries = new Map();
    for (const item of rawServer.split(";")) {
      const [rawKey, ...rest] = item.split("=");
      if (!rawKey || !rest.length) continue;
      entries.set(rawKey.trim().toLowerCase(), rest.join("=").trim());
    }
    for (const protocol of ["https", "http", "socks", "socks5"]) {
      if (!entries.has(protocol)) continue;
      candidate = normalizeOutboundProxyUrl(`${protocol.startsWith("socks") ? "socks5" : "http"}://${entries.get(protocol)}`);
      if (candidate) break;
    }
  }
  let loopback = false;
  let localHealthy = true;
  let host = "";
  let port = 0;
  if (candidate) {
    try {
      const parsed = new URL(candidate);
      host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
      port = Number(parsed.port || 0);
      loopback = ["127.0.0.1", "localhost", "::1"].includes(host);
      localHealthy = !loopback || localProxyHealthy(candidate);
    } catch {}
  }
  return {
    enabled,
    rawServer,
    candidate,
    loopback,
    localHealthy,
    staleLoopback: Boolean(enabled && candidate && loopback && !localHealthy),
    host,
    port,
    source: "wininet-read-only",
  };
}

function notifyInternetSettingsChanged() {
  const script = [
    "$sig='[DllImport(\"wininet.dll\", SetLastError=true)] public static extern bool InternetSetOption(IntPtr hInternet, int dwOption, IntPtr lpBuffer, int dwBufferLength);'",
    "$t=Add-Type -MemberDefinition $sig -Name NativeInternetSettings -Namespace DevSpacePortable -PassThru",
    "$null=$t::InternetSetOption([IntPtr]::Zero,39,[IntPtr]::Zero,0)",
    "$null=$t::InternetSetOption([IntPtr]::Zero,37,[IntPtr]::Zero,0)",
  ].join(";");
  runProgram(POWERSHELL_EXE, ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script], { ignoreExitCode: true });
}

function repairStaleLoopbackSystemProxy() {
  const state = windowsInternetProxyState();
  if (!state.staleLoopback) {
    throw new Error("Windows system proxy is not an enabled stale loopback proxy. No setting was changed.");
  }
  if (fs.existsSync(PROXY_REPAIR_BACKUP_FILE)) {
    throw new Error(`A previous system-proxy repair backup already exists: ${PROXY_REPAIR_BACKUP_FILE}. Restore it before creating another repair.`);
  }
  writeJson(PROXY_REPAIR_BACKUP_FILE, {
    formatVersion: 1,
    createdAt: new Date().toISOString(),
    proxyEnable: state.enabled ? 1 : 0,
    proxyServer: state.rawServer,
  });
  const key = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings";
  const result = runProgram("reg.exe", ["add", key, "/v", "ProxyEnable", "/t", "REG_DWORD", "/d", "0", "/f"], { ignoreExitCode: true, outputEncoding: "utf-8" });
  if (result.status !== 0) {
    try { fs.rmSync(PROXY_REPAIR_BACKUP_FILE, { force: true }); } catch {}
    throw new Error(`Failed to disable stale Windows system proxy: ${result.output || `exit ${result.status}`}`);
  }
  notifyInternetSettingsChanged();
  const after = windowsInternetProxyState();
  if (after.enabled) throw new Error("Windows system proxy still reports enabled after repair. The backup was preserved for manual recovery.");
  return {
    repaired: true,
    previousProxyServer: state.rawServer,
    backupFile: PROXY_REPAIR_BACKUP_FILE,
    message: "Disabled an enabled loopback Windows system proxy whose local listener was unavailable. No VPN, route, adapter, or third-party process was modified.",
  };
}

function restoreSystemProxyRepair() {
  const backup = readJson(PROXY_REPAIR_BACKUP_FILE, null);
  if (!backup || backup.formatVersion !== 1) throw new Error("No DevSpace system-proxy repair backup exists.");
  const key = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings";
  const server = String(backup.proxyServer || "");
  if (server) {
    const serverResult = runProgram("reg.exe", ["add", key, "/v", "ProxyServer", "/t", "REG_SZ", "/d", server, "/f"], { ignoreExitCode: true, outputEncoding: "utf-8" });
    if (serverResult.status !== 0) throw new Error(`Failed to restore ProxyServer: ${serverResult.output || `exit ${serverResult.status}`}`);
  }
  const enableResult = runProgram("reg.exe", ["add", key, "/v", "ProxyEnable", "/t", "REG_DWORD", "/d", String(Number(backup.proxyEnable || 0)), "/f"], { ignoreExitCode: true, outputEncoding: "utf-8" });
  if (enableResult.status !== 0) throw new Error(`Failed to restore ProxyEnable: ${enableResult.output || `exit ${enableResult.status}`}`);
  notifyInternetSettingsChanged();
  fs.rmSync(PROXY_REPAIR_BACKUP_FILE, { force: true });
  return {
    restored: true,
    message: "Restored the Windows system proxy settings saved by the previous DevSpace repair action.",
  };
}

function outboundProbeCandidates() {
  const tunnelNetwork = currentTunnelNetworkState();
  const configured = existingNgrokNetworkOptions().proxyUrl;
  if (configured) {
    return [{ url: normalizeOutboundProxyUrl(configured), source: "ngrok-config" }];
  }
  const explicitProxy = normalizeOutboundProxyUrl(tunnelNetwork?.proxyUrl);
  if (explicitProxy) {
    return [{ url: explicitProxy, source: String(tunnelNetwork?.proxySource || "tunnel-network") }];
  }
  if (tunnelNetwork) {
    // Dashboard verification follows the exact egress selected by the tunnel
    // supervisor. It never hops between an explicit proxy and the system path.
    return [{ url: "", source: "system-routed" }];
  }
  return [{ url: "", source: "direct" }];
}

function publicProbeSuppressionState(state = currentTunnelNetworkState()) {
  const updatedAtMs = Date.parse(String(state?.updatedAt || ""));
  const fresh = Boolean(process.env.DEVSPACE_TEST_TUNNEL_NETWORK_STATE)
    || (Number.isFinite(updatedAtMs) && Date.now() - updatedAtMs >= 0 && Date.now() - updatedAtMs < 30_000);
  const settling = String(state?.transition || "") === "network-path-quiescing"
    || String(state?.reason || "") === "network-path-settling";
  return {
    suppressed: fresh && settling && state?.publicProbesSuppressed === true,
    reason: "network path is settling; public probes are temporarily suppressed",
  };
}

function parseCurlProbeResult(stdout, stderr, status, candidate) {
  const marker = stdout.match(/__DEVSPACE_HTTP__(\d{3})\|([^\r\n]*)/);
  if (status !== 0 || !marker) {
    return {
      status: 0,
      error: stderr || `curl exit ${status ?? "unknown"}`,
      contentType: "",
      server: "",
      ngrokErrorCode: "",
      transport: candidate?.source || "direct",
    };
  }
  const headerBlocks = stdout.split(/\r?\n\r?\n/).filter((block) => /^HTTP\//i.test(block.trim()));
  const headers = headerBlocks.length ? headerBlocks[headerBlocks.length - 1] : "";
  const header = (name) => {
    const match = headers.match(new RegExp(`^${name}:\\s*(.+)$`, "im"));
    return match ? match[1].trim() : "";
  };
  return {
    status: Number(marker[1]),
    error: "",
    contentType: marker[2] || header("content-type"),
    server: header("server"),
    ngrokErrorCode: header("ngrok-error-code"),
    transport: candidate?.source || "direct",
  };
}

function curlProbe(url, timeoutMs, candidate) {
  if (process.env.DEVSPACE_TEST_CURL_UNAVAILABLE === "1" || !fs.existsSync(CURL_EXE)) return null;
  const timeoutSeconds = Math.max(2, Math.ceil(timeoutMs / 1000));
  const args = [
    "--silent",
    "--show-error",
    "--location",
    "--connect-timeout", String(Math.min(6, timeoutSeconds)),
    "--max-time", String(timeoutSeconds),
    "--dump-header", "-",
    "--output", "NUL",
    "--write-out", "\n__DEVSPACE_HTTP__%{http_code}|%{content_type}\n",
  ];
  if (candidate?.url) args.push("--proxy", candidate.url);
  else args.push("--proxy", "", "--noproxy", "*");
  args.push(url);
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let settled = false;
    let timedOut = false;
    let suppressed = false;
    let timer = null;
    let suppressionTimer = null;
    const finish = (status, error = "") => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearInterval(suppressionTimer);
      if (suppressed) {
        const gate = publicProbeSuppressionState();
        resolve({
          status: 0,
          error: gate.reason,
          contentType: "",
          server: "",
          ngrokErrorCode: "",
          transport: "suppressed",
        });
        return;
      }
      const errorText = timedOut
        ? `curl exceeded ${timeoutMs + 1_500} ms`
        : [stderr.trim(), error].filter(Boolean).join("; ");
      resolve(parseCurlProbeResult(stdout, errorText, status, candidate));
    };
    let child;
    try {
      child = childProcess.spawn(CURL_EXE, args, {
        cwd: ROOT,
        windowsHide: true,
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
    } catch (error) {
      resolve(parseCurlProbeResult("", error?.message || String(error), null, candidate));
      return;
    }
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => { if (stdout.length < 2 * 1024 * 1024) stdout += chunk; });
    child.stderr.on("data", (chunk) => { if (stderr.length < 2 * 1024 * 1024) stderr += chunk; });
    child.once("error", (error) => finish(null, error?.message || String(error)));
    child.once("close", (code) => finish(code));
    suppressionTimer = setInterval(() => {
      if (!publicProbeSuppressionState().suppressed) return;
      suppressed = true;
      try { child.kill(); } catch {}
    }, 250);
    timer = setTimeout(() => {
      timedOut = true;
      try { child.kill(); } catch {}
    }, timeoutMs + 1_500);
  });
}

function loopbackProbe(parsed, timeoutMs) {
  return new Promise((resolve) => {
    const result = (status, error = "", headers = {}) => resolve({
      status,
      error,
      contentType: headers["content-type"] || "",
      server: headers.server || "",
      ngrokErrorCode: headers["ngrok-error-code"] || "",
      transport: "loopback",
    });
    if (parsed.protocol !== "http:") {
      result(0, `unsupported loopback protocol: ${parsed.protocol}`);
      return;
    }
    const request = http.request({
      protocol: "http:",
      hostname: parsed.hostname.replace(/^\[|\]$/g, ""),
      port: parsed.port || 80,
      path: `${parsed.pathname}${parsed.search}`,
      method: "GET",
      agent: false,
      headers: { Connection: "close", "User-Agent": `DevSpace-Portable/${PORTABLE_VERSION}` },
    }, (response) => {
      const headers = response.headers || {};
      response.resume();
      result(Number(response.statusCode || 0), "", headers);
    });
    request.setTimeout(timeoutMs, () => request.destroy(Object.assign(new Error("loopback request timed out"), { code: "ETIMEDOUT" })));
    request.once("error", (error) => result(0, `${error?.code || "HTTP_ERROR"}: ${error?.message || error}`));
    request.end();
  });
}

async function probeUrl(url, timeoutMs = 20000) {
  let parsed;
  try { parsed = new URL(url); } catch { return { status: 0, error: "invalid URL", contentType: "", server: "", ngrokErrorCode: "", transport: "none" }; }
  const local = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]).has(parsed.hostname.toLowerCase());
  if (local) {
    return loopbackProbe(parsed, timeoutMs);
  }
  const probeGate = publicProbeSuppressionState();
  if (probeGate.suppressed) {
    return {
      status: 0,
      error: probeGate.reason,
      contentType: "",
      server: "",
      ngrokErrorCode: "",
      transport: "suppressed",
    };
  }
  const errors = [];
  let curlAvailable = false;
  const candidates = outboundProbeCandidates();
  for (const candidate of candidates) {
    const pending = curlProbe(url, timeoutMs, candidate);
    if (pending) curlAvailable = true;
    const result = pending ? await pending : null;
    if (!result) break;
    if (result.status > 0) return result;
    if (result.transport === "suppressed") return result;
    errors.push(`${candidate.source}: ${result.error}`);
  }
  if (curlAvailable) {
    return { status: 0, error: errors.join("; "), contentType: "", server: "", ngrokErrorCode: "", transport: "failed" };
  }
  const explicitProxy = candidates.find((candidate) => candidate?.url);
  if (explicitProxy) {
    return {
      status: 0,
      error: `${explicitProxy.source}: bundled curl unavailable; explicit proxy path was not bypassed`,
      contentType: "",
      server: "",
      ngrokErrorCode: "",
      transport: "failed",
    };
  }
  const controller = new AbortController();
  let fetchSuppressed = false;
  const fetchTimeout = setTimeout(() => controller.abort(), timeoutMs);
  const suppressionTimer = setInterval(() => {
    if (!publicProbeSuppressionState().suppressed) return;
    fetchSuppressed = true;
    controller.abort();
  }, 250);
  try {
    const response = await fetch(url, { redirect: "manual", signal: controller.signal });
    if (response.body) await response.body.cancel();
    return {
      status: response.status,
      error: "",
      contentType: response.headers.get("content-type") || "",
      server: response.headers.get("server") || "",
      ngrokErrorCode: response.headers.get("ngrok-error-code") || "",
      transport: "node-direct-fallback",
    };
  } catch (error) {
    if (fetchSuppressed) {
      const gate = publicProbeSuppressionState();
      return { status: 0, error: gate.reason, contentType: "", server: "", ngrokErrorCode: "", transport: "suppressed" };
    }
    const cause = error?.cause;
    const code = cause?.code || error?.code || error?.name || "FETCH_ERROR";
    const message = cause?.message || error?.message || String(error);
    errors.push(`node-direct: ${code}: ${message}`);
    return { status: 0, error: errors.join("; "), contentType: "", server: "", ngrokErrorCode: "", transport: "failed" };
  } finally {
    clearTimeout(fetchTimeout);
    clearInterval(suppressionTimer);
  }
}

function dashboardPublicProbeFingerprint(publicUrl, provider, tunnel, tunnelSupervisor, tunnelNetwork) {
  return JSON.stringify({
    portableVersion: PORTABLE_VERSION,
    portableDisplayVersion: PORTABLE_DISPLAY_VERSION,
    publicUrl,
    provider,
    tunnelPid: tunnel?.pid || null,
    supervisorPid: tunnelSupervisor?.pid || null,
    mode: tunnelNetwork?.mode || "unknown",
    proxyUrl: tunnelNetwork?.proxyUrl || "",
    status: tunnelNetwork?.status || "unknown",
    transition: tunnelNetwork?.transition || "unknown",
    appliedPathSignature: tunnelNetwork?.appliedPathSignature || "",
    reconnectCount: Number(tunnelNetwork?.reconnectCount || 0),
  });
}

async function dashboardPublicProbes(publicUrl, fingerprint, options = {}) {
  const empty = { status: 0, error: "public URL not configured", contentType: "", server: "", ngrokErrorCode: "", transport: "none" };
  if (!publicUrl) return { metadata: empty, mcp: empty, checkedAt: null, cached: false, ageMs: 0 };
  if (options.suppress === true) {
    const suppressed = {
      status: 0,
      error: String(options.reason || "network path is settling"),
      contentType: "",
      server: "",
      ngrokErrorCode: "",
      transport: "suppressed",
    };
    return { metadata: suppressed, mcp: suppressed, checkedAt: null, cached: false, suppressed: true, ageMs: 0 };
  }
  const now = Date.now();
  const cached = readJson(DASHBOARD_PUBLIC_PROBE_FILE, null);
  const checkedAtMs = Date.parse(String(cached?.checkedAt || ""));
  const cachedSuccess = cached?.metadata?.status === 200 && cached?.mcp?.status === 401;
  const cacheTtlMs = cachedSuccess
    ? DASHBOARD_PUBLIC_PROBE_SUCCESS_TTL_MS
    : DASHBOARD_PUBLIC_PROBE_FAILURE_TTL_MS;
  if (cached?.formatVersion === 1
      && cached.fingerprint === fingerprint
      && Number.isFinite(checkedAtMs)
      && now - checkedAtMs >= 0
      && now - checkedAtMs < cacheTtlMs
      && cached.metadata
      && cached.mcp) {
    return { metadata: cached.metadata, mcp: cached.mcp, checkedAt: cached.checkedAt, cached: true, ageMs: now - checkedAtMs };
  }
  const [metadata, mcp] = await Promise.all([
    probeUrl(`${publicUrl}/.well-known/oauth-protected-resource/mcp`, 4500),
    probeUrl(`${publicUrl}/mcp`, 4500),
  ]);
  const checkedAt = new Date().toISOString();
  const suppressed = metadata.transport === "suppressed" || mcp.transport === "suppressed";
  if (!suppressed) writeJson(DASHBOARD_PUBLIC_PROBE_FILE, { formatVersion: 1, fingerprint, checkedAt, metadata, mcp });
  return { metadata, mcp, checkedAt, cached: false, suppressed, ageMs: 0 };
}

function formatProbe(probe) {
  const details = [];
  if (probe.error) details.push(`error=${probe.error}`);
  if (probe.contentType) details.push(`content-type=${probe.contentType}`);
  if (probe.server) details.push(`server=${probe.server}`);
  if (probe.ngrokErrorCode) details.push(`ngrok-error=${probe.ngrokErrorCode}`);
  if (probe.transport) details.push(`transport=${probe.transport}`);
  return `HTTP ${probe.status}${details.length ? ` (${details.join(", ")})` : ""}`;
}

function normalizeOwnedPath(value) {
  if (!value) return "";
  try {
    return path.resolve(String(value)).replace(/\\/g, "/").replace(/\/$/, "").toLowerCase();
  } catch {
    return String(value).replace(/\\/g, "/").replace(/\/$/, "").toLowerCase();
  }
}

function runningNgrokProcesses() {
  const script = [
    "$ErrorActionPreference='Stop'",
    "[Console]::OutputEncoding=(New-Object System.Text.UTF8Encoding($false))",
    "$OutputEncoding=[Console]::OutputEncoding",
    "$items=@(Get-CimInstance Win32_Process -Filter \"Name='ngrok.exe'\" | Select-Object ProcessId,Name,ExecutablePath,CommandLine)",
    "$items | ConvertTo-Json -Compress",
  ].join(";");
  const result = childProcess.spawnSync(POWERSHELL_EXE, [
    "-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script,
  ], {
    encoding: "utf8",
    windowsHide: true,
    timeout: 6_000,
    maxBuffer: 1024 * 1024,
  });
  if (result.status !== 0) return [];
  const text = String(result.stdout || "").trim();
  if (!text) return [];
  try {
    const parsed = JSON.parse(text);
    return (Array.isArray(parsed) ? parsed : [parsed]).map((item) => ({
      pid: Number(item.ProcessId),
      name: String(item.Name || ""),
      executablePath: String(item.ExecutablePath || ""),
      commandLine: String(item.CommandLine || ""),
    })).filter((item) => Number.isInteger(item.pid) && item.pid > 0);
  } catch {
    return [];
  }
}

function verifiedOwnedNgrokProcesses() {
  const expectedExecutable = normalizeOwnedPath(NGROK_EXE);
  const expectedConfig = normalizeOwnedPath(NGROK_CONFIG);
  const recordedPids = new Set([
    readRecordedPid(TUNNEL_PID_FILE),
    readRecordedPid(NGROK_PID_FILE),
  ].filter((pid) => Number.isInteger(pid) && pid > 0));
  return runningNgrokProcesses().filter((item) => {
    if (item.name.toLowerCase() !== "ngrok.exe") return false;
    if (normalizeOwnedPath(item.executablePath) !== expectedExecutable) return false;
    const commandLine = String(item.commandLine || "").replace(/\\/g, "/").toLowerCase();
    const configOwned = expectedConfig && commandLine.includes(expectedConfig);
    return recordedPids.has(item.pid) || configOwned;
  });
}

function ownedLoopbackListenerPorts(processes) {
  const allowedPids = new Set(processes.map((item) => item.pid));
  if (!allowedPids.size) return [];
  const result = runProgram("netstat.exe", ["-ano", "-p", "TCP"], { ignoreExitCode: true, outputEncoding: "utf-8" });
  if (result.status !== 0) return [];
  const ports = new Set();
  for (const line of String(result.output || "").split(/\r?\n/)) {
    const match = line.match(/^\s*TCP\s+(\S+)\s+\S+\s+LISTENING\s+(\d+)\s*$/i);
    if (!match) continue;
    const pid = Number(match[2]);
    if (!allowedPids.has(pid)) continue;
    const endpoint = match[1];
    let host = "";
    let rawPort = "";
    if (endpoint.startsWith("[")) {
      const closing = endpoint.lastIndexOf("]:");
      if (closing < 0) continue;
      host = endpoint.slice(1, closing).toLowerCase();
      rawPort = endpoint.slice(closing + 2);
    } else {
      const separator = endpoint.lastIndexOf(":");
      if (separator < 0) continue;
      host = endpoint.slice(0, separator).toLowerCase();
      rawPort = endpoint.slice(separator + 1);
    }
    if (!["127.0.0.1", "0.0.0.0", "::1", "::"].includes(host)) continue;
    const port = Number(rawPort);
    if (Number.isInteger(port) && port > 0 && port <= 65535) ports.add(port);
  }
  return [...ports].sort((left, right) => left - right);
}

async function ngrokAgentState(expectedPublicUrl) {
  const tunnels = [];
  const apiPorts = [];
  const errors = [];
  const ownedProcesses = verifiedOwnedNgrokProcesses();
  const candidatePorts = ownedLoopbackListenerPorts(ownedProcesses);
  if (!ownedProcesses.length) {
    return {
      reachable: false,
      matchingTunnel: false,
      tunnels: [],
      apiPorts: [],
      errors: [],
      ownershipVerified: false,
      reason: "no-verified-devspace-ngrok-process",
    };
  }
  if (!candidatePorts.length) {
    return {
      reachable: false,
      matchingTunnel: false,
      tunnels: [],
      apiPorts: [],
      errors: [],
      ownershipVerified: true,
      ownedPids: ownedProcesses.map((item) => item.pid),
      reason: "verified-ngrok-has-no-loopback-listener",
    };
  }
  const observations = await Promise.all(candidatePorts.map(async (port) => {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/tunnels`, { signal: AbortSignal.timeout(750) });
      if (response.status !== 200) return { port, reachable: false, tunnels: [] };
      const body = await response.json();
      return {
        port,
        reachable: true,
        tunnels: Array.isArray(body.tunnels) ? body.tunnels.map((item) => ({
          publicUrl: String(item.public_url || "").replace(/\/$/, ""),
          target: String(item.config?.addr || ""),
          protocol: String(item.proto || ""),
          apiPort: port,
        })) : [],
      };
    } catch (error) {
      return { port, reachable: false, tunnels: [], error: error?.message || String(error) };
    }
  }));
  for (const observation of observations) {
    if (observation.reachable) apiPorts.push(observation.port);
    else if (observation.error && !/fetch failed|aborted|timeout/i.test(observation.error)) {
      errors.push(`${observation.port}: ${observation.error}`);
    }
    tunnels.push(...observation.tunnels);
  }
  return {
    reachable: apiPorts.length > 0,
    matchingTunnel: tunnels.some((item) => item.publicUrl.toLowerCase() === String(expectedPublicUrl).toLowerCase()),
    tunnels,
    apiPorts,
    errors,
    ownershipVerified: true,
    ownedPids: ownedProcesses.map((item) => item.pid),
    reason: apiPorts.length ? null : "verified-ngrok-agent-api-unreachable",
  };
}

async function statusText() {
  const lines = [];
  const deployment = readJson(DEPLOYMENT_FILE, { port: 7676, tunnelProvider: "ngrok" });
  const config = readJson(CONFIG_FILE, {});
  const provider = normalizeTunnelProvider(deployment.tunnelProvider || "ngrok");
  const toolMode = normalizeToolMode(deployment.toolMode || "codex");
  const permissions = normalizePermissionSettings(deployment.permissions || config.permissions || { profile: "workspace" });
  const spec = tunnelProcessSpec(provider);
  const port = Number(deployment.port || config.port || 7676);
  const mcp = recordedProcessStatus(MCP_PID_FILE, "node.exe", port);
  let tunnel = recordedProcessStatus(TUNNEL_PID_FILE, spec.image);
  if (!tunnel.pid && provider === "ngrok") tunnel = recordedProcessStatus(NGROK_PID_FILE, spec.image);
  const tunnelNetwork = currentTunnelNetworkState();
  const publicUrl = String(config.publicBaseUrl || "").replace(/\/$/, "");
  const publicProbeCache = readJson(DASHBOARD_PUBLIC_PROBE_FILE, null);
  const publicProbe = publicProbeCache?.metadata || {
    status: 0,
    error: "not actively probed by background status",
    transport: "passive",
  };
  lines.push(
    `=== DevSpace Portable MCP Server ===\n` +
    `Tool mode: ${toolMode}\n` +
    `Access profile: ${permissions.profile}\n` +
    `External paths: ${permissions.allowExternalPaths ? "allowed" : "workspace only"}\n` +
    `Arbitrary commands: ${permissions.allowArbitraryCommands ? "allowed" : "coding workflow"}\n` +
    `Interactive/persistent processes: ${permissions.allowInteractiveProcesses ? "yes" : "no"}/${permissions.allowPersistentProcesses ? "yes" : "no"}\n` +
    `Task installed: ${taskExists(TASK_MCP) ? "yes" : "no"}\n` +
    `Recorded PID: ${mcp.pid ?? "none"}\n` +
    `Process running: ${mcp.running ? "yes" : "no"}\n` +
    `Own listener 127.0.0.1:${port}: ${mcp.listenerMatch ? "yes" : "no"}\n` +
    `Owner Password file (auth.json): ${AUTH_FILE}`,
  );
  let tunnelDetails =
    `=== DevSpace Portable Tunnel ===\n` +
    `Provider: ${provider}\n` +
    `Task installed: ${taskExists(TASK_TUNNEL) ? "yes" : "no"}\n` +
    `Recorded PID: ${tunnel.pid ?? "none"}\n` +
    `Process running: ${tunnel.running ? "yes" : "no"}\n` +
    `Last explicit public OAuth metadata: ${formatProbe(publicProbe)}`;
  if (provider === "ngrok") {
    const agent = await ngrokAgentState(publicUrl);
    tunnelDetails +=
      `\nAgent API: ${agent.reachable ? `verified DevSpace-owned listener on ${agent.apiPorts.join(", ")}` : `unavailable (${agent.reason || "no verified owned listener"})`}` +
      `\nConfigured public tunnel active: ${agent.matchingTunnel ? "yes" : "no"}` +
      `\nObserved tunnels: ${agent.tunnels.length ? agent.tunnels.map((item) => `${item.publicUrl} -> ${item.target}`).join("; ") : "none"}`;
  } else {
    tunnelDetails += `\nPinned cloudflared: ${CLOUDFLARED_VERSION}`;
    const reliability=tunnelNetwork?.cloudflareReliability;
    tunnelDetails+="\nQUIC preference: "+(deployment.cloudflareQuicEnabled===true?"enabled":"disabled")+
      "\nEffective edge protocol: "+(reliability?.effectiveProtocol||"not observed")+
      "\nRecent edge incidents: "+Number(reliability?.incidents||0)+
      "\nCloudflare DNS degraded: "+(reliability?.dnsDegraded===true?"yes":"no")+
      "\nMCP premature response closes: "+Number(tunnelNetwork?.mcpStreamHealth?.premature||0)+
      "\nMCP replay/retry requests: "+Number(tunnelNetwork?.mcpStreamHealth?.replayed||0)+
      "\nMCP heartbeat stale: "+(tunnelNetwork?.mcpLoadHealth?.stale===true?"yes":"no")+
      "\nMCP event loop max lag (ms): "+String(tunnelNetwork?.mcpLoadHealth?.eventLoopLagMs??"unavailable")+
      "\nMCP queued requests: "+String(tunnelNetwork?.mcpLoadHealth?.queued??"unavailable");
  }
  if (tunnelNetwork) {
    tunnelDetails +=
      `\nNetwork policy: ${tunnelNetwork.policy || "non-invasive"}` +
      `\nNetwork compatibility: ${tunnelNetwork.compatibility === false ? "disabled" : "enabled"}` +
      `\nNetwork mode: ${tunnelNetwork.mode || "unknown"}` +
      `\nNetwork reason: ${tunnelNetwork.reason || "unknown"}` +
      `\nProxy source: ${tunnelNetwork.proxySource || "none"}` +
      `\nEgress policy: ${tunnelNetwork.egressPolicy || "system-route"}` +
      `\nCross-path fallback: ${tunnelNetwork.proxyUrl ? "disabled" : "not applicable (system-routed)"}` +
      `\nNetwork path source: ${tunnelNetwork.pathSource || "unknown"}` +
      `\nNetwork path signature: ${tunnelNetwork.pathSignature || "unavailable"}` +
      `\nApplied path signature: ${tunnelNetwork.appliedPathSignature || "unavailable"}` +
      `\nPath transition: ${tunnelNetwork.transition || "unknown"}` +
      `\nTopology counts (interfaces/addresses/routes): ${Number(tunnelNetwork.connectedInterfaceCount || 0)}/${Number(tunnelNetwork.addressCount || 0)}/${Number(tunnelNetwork.routeCount || 0)}` +
      `\nPublic probes suppressed: ${tunnelNetwork.publicProbesSuppressed === true ? "yes" : "no"}` +
      `\nOwned tunnel reconnects: ${Number(tunnelNetwork.reconnectCount || 0)}` +
      `\nTunnel supervisor PID: ${tunnelNetwork.supervisorPid || "none"}`;
  }
  const networkPath = networkPathState();
  const internetProxy = windowsInternetProxyState();
  tunnelDetails +=
    `\nActive IPv4 default routes: ${networkPath.defaultRouteCount}` +
    `\nRoute interfaces: ${networkPath.routes.length ? networkPath.routes.map((route) => `${route.interfaceAlias || route.ifIndex} (metric ${route.routeMetric + route.interfaceMetric})`).join(", ") : "unavailable"}` +
    `\nWindows system proxy: ${internetProxy.enabled ? internetProxy.rawServer || "enabled" : "disabled"}` +
    `\nStale loopback proxy: ${internetProxy.staleLoopback ? `yes (${internetProxy.host}:${internetProxy.port} is not listening)` : "no"}` +
    `\nVendor or process detection: none` +
    `\nThird-party mutation: never`;
  lines.push(tunnelDetails);
  const allListeners = listenerPids(port);
  lines.push(`=== TCP :${port} ===\nListener PIDs: ${allListeners.length ? allListeners.join(", ") : "none"}`);
  return lines.join("\n\n");
}

function cachedDashboardPublicProbes(publicUrl, fingerprint) {
  const empty = {
    status: 0,
    error: "not actively probed by homepage",
    contentType: "",
    server: "",
    ngrokErrorCode: "",
    transport: "passive",
  };
  if (!publicUrl) return { metadata: empty, mcp: empty, checkedAt: null, cached: false, passive: true, ageMs: 0 };
  const cached = readJson(DASHBOARD_PUBLIC_PROBE_FILE, null);
  if (cached?.formatVersion !== 1 || cached.fingerprint !== fingerprint || !cached.metadata || !cached.mcp) {
    return { metadata: empty, mcp: empty, checkedAt: null, cached: false, passive: true, ageMs: 0 };
  }
  const checkedAtMs = Date.parse(String(cached.checkedAt || ""));
  return {
    metadata: cached.metadata,
    mcp: cached.mcp,
    checkedAt: cached.checkedAt || null,
    cached: true,
    passive: true,
    ageMs: Number.isFinite(checkedAtMs) ? Math.max(0, Date.now() - checkedAtMs) : 0,
  };
}

function dashboardIndicator(state, title, detail, extra = {}) {
  return { state, title, detail, ...extra };
}

function currentTunnelNetworkState() {
  if (process.env.DEVSPACE_TEST_TUNNEL_NETWORK_STATE) {
    try { return JSON.parse(process.env.DEVSPACE_TEST_TUNNEL_NETWORK_STATE); } catch {}
  }
  return readJson(TUNNEL_NETWORK_STATE_FILE, null);
}

function networkPathState() {
  if (process.env.DEVSPACE_TEST_NETWORK_PATH) {
    try { return JSON.parse(process.env.DEVSPACE_TEST_NETWORK_PATH); } catch {}
  }
  const script = [
    "$ErrorActionPreference='Stop'",
    "[Console]::OutputEncoding=(New-Object System.Text.UTF8Encoding($false))",
    "$OutputEncoding=[Console]::OutputEncoding",
    "$interfaces=@(Get-NetIPInterface -AddressFamily IPv4 | Where-Object {$_.ConnectionState -eq 'Connected'})",
    "$connected=@{}",
    "foreach($item in $interfaces){$connected[[int]$item.InterfaceIndex]=$item}",
    "$routes=@(Get-NetRoute -AddressFamily IPv4 -DestinationPrefix '0.0.0.0/0' -PolicyStore ActiveStore | Where-Object {$connected.ContainsKey([int]$_.ifIndex)} | ForEach-Object {$iface=$connected[[int]$_.ifIndex];[pscustomobject]@{ifIndex=[int]$_.ifIndex;interfaceAlias=[string]$_.InterfaceAlias;nextHop=[string]$_.NextHop;routeMetric=[int]$_.RouteMetric;interfaceMetric=[int]$iface.InterfaceMetric}})",
    "$ordered=@($routes | Sort-Object routeMetric,interfaceMetric,ifIndex,nextHop)",
    "[pscustomobject]@{defaultRouteCount=$ordered.Count;multipleDefaultRoutes=($ordered.Count -gt 1);routes=$ordered;source='read-only-active-default-routes'} | ConvertTo-Json -Compress -Depth 4",
  ].join(";");
  const result = childProcess.spawnSync(POWERSHELL_EXE, [
    "-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script,
  ], {
    encoding: "utf8",
    windowsHide: true,
    timeout: 6_000,
    maxBuffer: 1024 * 1024,
  });
  if (result.status !== 0) return { defaultRouteCount: 0, multipleDefaultRoutes: false, routes: [], source: "unavailable" };
  try {
    const parsed = JSON.parse(String(result.stdout || "{}").trim() || "{}");
    const values = Array.isArray(parsed.routes) ? parsed.routes : parsed.routes ? [parsed.routes] : [];
    const routes = values.map((route) => ({
      ifIndex: Number(route.ifIndex || 0),
      interfaceAlias: String(route.interfaceAlias || ""),
      nextHop: String(route.nextHop || ""),
      routeMetric: Number(route.routeMetric || 0),
      interfaceMetric: Number(route.interfaceMetric || 0),
    }));
    return {
      defaultRouteCount: Number(parsed.defaultRouteCount ?? routes.length),
      multipleDefaultRoutes: Boolean(parsed.multipleDefaultRoutes ?? routes.length > 1),
      routes,
      source: String(parsed.source || "read-only-active-default-routes"),
    };
  } catch {
    return { defaultRouteCount: 0, multipleDefaultRoutes: false, routes: [], source: "unreadable" };
  }
}

async function dashboardStatus() {
  const deployment = readJson(DEPLOYMENT_FILE, { port: 7676, tunnelProvider: "ngrok" });
  const config = readJson(CONFIG_FILE, {});
  const provider = normalizeTunnelProvider(deployment.tunnelProvider || "ngrok");
  const port = Number(deployment.port || config.port || 7676);
  const publicUrl = String(config.publicBaseUrl || "").replace(/\/$/, "");
  const spec = tunnelProcessSpec(provider);
  const mcp = recordedProcessStatus(MCP_PID_FILE, "node.exe", port);
  let tunnel = recordedProcessStatus(TUNNEL_PID_FILE, spec.image);
  if (!tunnel.pid && provider === "ngrok") tunnel = recordedProcessStatus(NGROK_PID_FILE, spec.image);
  const tunnelSupervisor = recordedProcessStatus(TUNNEL_SUPERVISOR_PID_FILE, "node.exe");
  const tunnelNetwork = currentTunnelNetworkState();
  const networkPath = networkPathState();
  const internetProxy = windowsInternetProxyState();
  const publicProbeGate = publicProbeSuppressionState(tunnelNetwork);
  const networkPathQuiescing = publicProbeGate.suppressed;
  const publicFingerprint = dashboardPublicProbeFingerprint(publicUrl, provider, tunnel, tunnelSupervisor, tunnelNetwork);
  const [localResults, agent] = await Promise.all([
    Promise.all([
      probeUrl(`http://127.0.0.1:${port}/.well-known/oauth-protected-resource/mcp`, 2500),
      probeUrl(`http://127.0.0.1:${port}/mcp`, 2500),
    ]),
    provider === "ngrok" ? ngrokAgentState(publicUrl) : Promise.resolve({ reachable: false, matchingTunnel: false, tunnels: [], apiPorts: [], errors: [] }),
  ]);
  const [localMetadata, localMcp] = localResults;
  const publicResults = cachedDashboardPublicProbes(publicUrl, publicFingerprint);
  const { metadata: publicMetadata, mcp: publicMcp } = publicResults;

  const mcpTaskInstalled = taskExists(TASK_MCP);
  const mcpTaskEnabled = mcpTaskInstalled && taskEnabled(TASK_MCP);
  const tunnelTaskInstalled = taskExists(TASK_TUNNEL);
  const tunnelTaskEnabled = tunnelTaskInstalled && taskEnabled(TASK_TUNNEL);
  const tunnelIntentionallyOff = tunnelTaskInstalled && !tunnelTaskEnabled && !tunnel.running && !tunnelSupervisor.running;
  const serviceReady = mcp.running && mcp.listenerMatch && localMetadata.status === 200 && localMcp.status === 401;
  const tunnelReady = tunnel.running && (provider !== "ngrok" || agent.matchingTunnel);
  const criticalFiles = [
    "DevSpace-Portable.exe",
    "VERSION-MANIFEST.json",
    "SHA256SUMS.txt",
    "runtime\\node\\node.exe",
    "setup\\portable-manager.cjs",
    "setup\\portable-updater.ps1",
  ];
  const missingFiles = criticalFiles.filter((relative) => !fs.existsSync(path.join(ROOT, relative)));
  let installedVersion = "unknown";
  try { installedVersion = String(readJson(path.join(ROOT, "VERSION-MANIFEST.json"), {}).runtime?.devspacePortable || "unknown"); } catch {}
  const filesReady = missingFiles.length === 0 && installedVersion === PORTABLE_VERSION;

  const localProbeUncertain = mcp.running && mcp.listenerMatch
    && (localMetadata.status === 0 || localMcp.status === 0);
  const serviceState = serviceReady ? (mcpTaskEnabled ? "ready" : "warning") : (mcp.running ? "warning" : "stopped");
  const serviceTitle = serviceReady
    ? (mcpTaskEnabled ? "服务已就绪" : "服务已运行，计划任务未启用")
    : localProbeUncertain ? "服务正在复核" : (mcp.running ? "服务正在恢复" : "服务未运行");
  const proxyUnavailable = tunnelNetwork?.paused === true
    && String(tunnelNetwork?.reason || "") === "explicit-local-proxy-unavailable";
  const tunnelState = tunnelIntentionallyOff
    ? "idle"
    : proxyUnavailable || networkPathQuiescing ? "warning" : tunnelReady ? (tunnelTaskEnabled ? "ready" : "warning") : (tunnel.running || tunnelSupervisor.running ? "warning" : "stopped");
  const tunnelTitle = tunnelIntentionallyOff
    ? "公网隧道已按需关闭"
    : proxyUnavailable
    ? "公网隧道正在等待显式代理"
    : networkPathQuiescing
      ? "网络路径变化，公网隧道短暂静默"
      : tunnelReady ? (tunnelTaskEnabled ? "公网隧道已就绪" : "隧道已运行，计划任务未启用") : (tunnel.running || tunnelSupervisor.running ? "公网隧道正在恢复" : "公网隧道未运行");
  const localHttpReady = localMetadata.status === 200 && localMcp.status === 401;
  const cachedPublicVerified = publicMetadata.status === 200 && publicMcp.status === 401;
  const httpState = localHttpReady ? (tunnelReady || tunnelIntentionallyOff || networkPathQuiescing ? "ready" : "warning") : localProbeUncertain ? "warning" : "error";
  const httpTitle = localHttpReady
    ? (cachedPublicVerified ? "HTTP / OAuth 正常，公网曾验证" : "本地 HTTP / OAuth 正常")
    : localProbeUncertain ? "本地 HTTP 正在复核" : "本地 HTTP 验证异常";
  const networkMode = String(tunnelNetwork?.mode || "unknown");
  const networkSource = String(tunnelNetwork?.proxySource || "none");
  const publicPathBlocked = serviceReady && (tunnel.running || tunnelSupervisor.running) && !tunnelReady && !networkPathQuiescing;
  const routeStateAvailable = networkPath.defaultRouteCount > 0
    && !["unavailable", "unreadable"].includes(String(networkPath.source || ""));
  const networkState = internetProxy.staleLoopback || proxyUnavailable || networkPathQuiescing || publicPathBlocked
    ? "warning"
    : tunnelIntentionallyOff || tunnelNetwork || routeStateAvailable ? "ready" : "warning";
  const networkTitle = internetProxy.staleLoopback
    ? "检测到失效的本地系统代理"
    : proxyUnavailable
    ? "显式出站代理不可用"
    : networkPathQuiescing
      ? "检测到网络路径变化，正在等待稳定"
      : publicPathBlocked
        ? "公网隧道不可达，可能受当前网络策略限制"
        : tunnelIntentionallyOff ? "网络隔离状态正常" : tunnelNetwork ? "网络路径自适应正常" : routeStateAvailable ? "网络路径已读取，等待隧道运行" : "正在读取网络路径状态";
  const routeDetail = networkPath.multipleDefaultRoutes
    ? `检测到 ${networkPath.defaultRouteCount} 条活动默认路由；按 Windows 当前选路运行，不按软件名称干预`
    : `活动默认路由=${networkPath.defaultRouteCount}`;
  const networkDetail = internetProxy.staleLoopback
    ? `Windows 系统代理仍指向 ${internetProxy.host}:${internetProxy.port}，但该端口没有监听；关闭代理程序后，依赖系统代理的登录页可能无法联网。可在“详细信息”中显式修复并保留回滚备份。`
    : proxyUnavailable
    ? `ngrok 显式代理当前不可用；不会自动改走系统或 VPN 路径`
    : networkPathQuiescing
      ? `公网探测与 DevSpace 自有隧道已暂停，本地 MCP 保持运行；网络拓扑连续稳定 15 秒后恢复 · ${routeDetail}`
      : publicPathBlocked
        ? `当前 VPN、TUN、防火墙或企业网络策略可能阻止 ${provider}；请允许该服务，或为 ngrok 配置独立出站代理`
        : tunnelIntentionallyOff
          ? `公网隧道当前按需关闭；本地 MCP 独立运行，不产生 tunnel 公网连接 · ${routeDetail}`
        : !tunnelNetwork && routeStateAvailable
          ? `只读网络路径已就绪；启动公网隧道后将监测网卡、地址与路由变化并仅管理自有子进程 · ${routeDetail}`
          : `非侵入式自适应 · mode=${networkMode} · proxy=${networkSource} · ${routeDetail}`;

  const indicators = {
    service: dashboardIndicator(
      serviceState,
      serviceTitle,
      serviceReady ? `MCP 监听 127.0.0.1:${port} · PID ${mcp.pid ?? "-"}` : localProbeUncertain ? `监听=yes · 本地 HTTP 正在复核` : `监听=${mcp.listenerMatch ? "yes" : "no"} · 本地 OAuth=${localMetadata.status || 0}`,
      { pid: mcp.pid, listener: mcp.listenerMatch, taskInstalled: mcpTaskInstalled, taskEnabled: mcpTaskEnabled },
    ),
    tunnel: dashboardIndicator(
      tunnelState,
      tunnelTitle,
      tunnelIntentionallyOff
        ? `${provider} · 已禁用自动启动 · 本地 MCP 不受影响`
        : tunnelReady ? `${provider} · tunnel agent active · PID ${tunnel.pid ?? "-"}` : `${provider} · 子进程=${tunnel.running ? "running" : "stopped"} · supervisor=${tunnelSupervisor.running ? tunnelSupervisor.pid : "stopped"}`,
      { pid: tunnel.pid, supervisorPid: tunnelSupervisor.pid, taskInstalled: tunnelTaskInstalled, taskEnabled: tunnelTaskEnabled, provider },
    ),
    http: dashboardIndicator(
      httpState,
      httpTitle,
      cachedPublicVerified
        ? `本地 ${localMetadata.status}/${localMcp.status} · 最近主动公网验证 ${publicMetadata.status}/${publicMcp.status} · ${Math.ceil(publicResults.ageMs / 1000)}s 前`
        : `本地 ${localMetadata.status}/${localMcp.status} · 主页不主动访问公网；需要时在“详细信息”执行公网验证`,
      { localMetadata, localMcp, publicMetadata, publicMcp, publicVerification: { checkedAt: publicResults.checkedAt, cached: publicResults.cached, passive: true, ageMs: publicResults.ageMs } },
    ),
    files: dashboardIndicator(
      filesReady ? "ready" : "error",
      filesReady ? "核心文件与版本正常" : "核心文件或版本需要检查",
      filesReady ? `DevSpace Portable ${installedVersion} · 关键文件齐全` : `版本=${installedVersion} · 缺失=${missingFiles.length ? missingFiles.join(", ") : "none"}`,
      { installedVersion, missingFiles },
    ),
    network: dashboardIndicator(
      networkState,
      networkTitle,
      networkDetail,
      {
        mode: networkMode,
        proxySource: networkSource,
        egressPolicy: tunnelNetwork?.egressPolicy || "system-route",
        crossPathFallback: tunnelNetwork?.crossPathFallback === false ? "disabled" : "not-applicable",
        policy: tunnelNetwork?.policy || "non-invasive",
        reason: tunnelNetwork?.reason || "unknown",
        transition: tunnelNetwork?.transition || "unknown",
        reconnectCount: Number(tunnelNetwork?.reconnectCount || 0),
        networkPath,
        internetProxy,
      },
    ),
  };
  const values = Object.values(indicators);
  const overallState = values.some((item) => item.state === "error")
    ? "error"
    : values.some((item) => item.state === "stopped")
      ? "stopped"
      : values.some((item) => item.state === "warning")
        ? "warning"
        : "ready";
  return {
    portableVersion: PORTABLE_VERSION,
    portableDisplayVersion: PORTABLE_DISPLAY_VERSION,
    protocolVersion: "1.5",
    refreshedAt: new Date().toISOString(),
    overall: dashboardIndicator(
      overallState,
      overallState === "ready" ? "DevSpace 已就绪" : overallState === "warning" ? "DevSpace 可用，但存在需要关注的状态" : overallState === "stopped" ? "DevSpace 部分服务未运行" : "DevSpace 状态异常",
      overallState === "ready"
        ? (tunnelIntentionallyOff
            ? "本地 MCP、HTTP/OAuth 与核心文件均正常；公网隧道按需关闭，不产生额外公网连接。"
            : "本地 MCP、公网隧道、HTTP/OAuth 与核心文件均通过轻量检查。")
        : "打开“详细信息”查看验证、隧道、文件和日志。",
    ),
    indicators,
  };
}

async function testEndpoints() {
  const config = readJson(CONFIG_FILE);
  if (!config) throw new Error("Portable configuration does not exist.");
  const local = `http://127.0.0.1:${config.port}`;
  const checks = [
    [200, `${local}/.well-known/oauth-protected-resource/mcp`],
    [200, `${local}/.well-known/oauth-authorization-server`],
    [401, `${local}/mcp`],
    [200, `${config.publicBaseUrl}/.well-known/oauth-protected-resource/mcp`],
    [200, `${config.publicBaseUrl}/.well-known/oauth-authorization-server`],
    [401, `${config.publicBaseUrl}/mcp`],
  ];
  const results = [];
  let failures = 0;
  for (const [expected, url] of checks) {
    const probe = await probeUrl(url);
    const ok = probe.status === expected;
    if (!ok) failures += 1;
    results.push(
      `${ok ? "PASS" : "FAIL"} expected=${expected} actual=${probe.status} ${url}` +
      `${probe.error ? ` error=${probe.error}` : ""}` +
      `${probe.ngrokErrorCode ? ` ngrok-error=${probe.ngrokErrorCode}` : ""}`,
    );
  }
  const provider = selectedTunnelProvider();
  const logName = provider === "cloudflare" ? "cloudflared.log" : "ngrok.log";
  const report = `${results.join("\n")}\nfailures=${failures}${failures ? `\nRun 'diagnose' and inspect logs\\${logName}.` : ""}\n`;
  fs.mkdirSync(REPORTS_DIR, { recursive: true });
  fs.writeFileSync(path.join(REPORTS_DIR, "latest-http-test.txt"), report, "utf8");
  writeOutput(report);
  if (failures) process.exitCode = 1;
}

async function diagnoseText() {
  const config = readJson(CONFIG_FILE);
  if (!config) throw new Error("Portable configuration does not exist.");
  const publicUrl = String(config.publicBaseUrl || "").replace(/\/$/, "");
  const hostname = new URL(publicUrl).hostname;
  const lines = [await statusText(), "", "=== DNS ==="];
  try {
    const addresses = await dns.lookup(hostname, { all: true });
    lines.push(`${hostname}: ${addresses.map((item) => item.address).join(", ") || "no addresses"}`);
  } catch (error) {
    lines.push(`${hostname}: FAILED ${error.code || error.name}: ${error.message}`);
  }
  lines.push("", "=== HTTP probes ===");
  for (const url of [
    `http://127.0.0.1:${config.port}/.well-known/oauth-protected-resource/mcp`,
    `${publicUrl}/.well-known/oauth-protected-resource/mcp`,
    `${publicUrl}/.well-known/oauth-authorization-server`,
    `${publicUrl}/mcp`,
  ]) {
    lines.push(`${url}\n  ${formatProbe(await probeUrl(url))}`);
  }
  const provider = selectedTunnelProvider();
  if (provider === "ngrok") {
    const configCheck = runProgram(NGROK_EXE, ["config", "check", "--config", NGROK_CONFIG], { ignoreExitCode: true });
    lines.push("", "=== ngrok config check ===", `Exit code: ${configCheck.status}`, redactSecrets(configCheck.output || "(no output)"));
    lines.push("", "=== Recent ngrok log ===", safeLogTail(path.join(ROOT, "logs", "ngrok.log"), 50) || "(no ngrok log output)");
  } else {
    const versionCheck = runProgram(CLOUDFLARED_EXE, ["--version"], { ignoreExitCode: true, outputEncoding: "utf-8" });
    lines.push("", "=== cloudflared runtime ===", `Exit code: ${versionCheck.status}`, versionCheck.output || "(no output)");
    lines.push("", "=== Cloudflare route requirement ===", `${publicUrl} must be a published application route to http://127.0.0.1:${config.port}.`);
    lines.push("", "=== Recent cloudflared log ===", safeLogTail(path.join(ROOT, "logs", "cloudflared.log"), 50) || "(no cloudflared log output)");
  }
  return lines.join("\n");
}

async function sha256File(file, size = null) {
  const fileSize = Number.isFinite(size) ? Number(size) : fs.statSync(file).size;
  if (fileSize <= 8 * 1024 * 1024) {
    const content = await fs.promises.readFile(file);
    return crypto.createHash("sha256").update(content).digest("hex");
  }
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const stream = fs.createReadStream(file);
    stream.on("error", reject);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

async function verifyFiles() {
  if (!fs.existsSync(CHECKSUM_FILE)) throw new Error("SHA256SUMS.txt is missing.");
  const entries = fs.readFileSync(CHECKSUM_FILE, "utf8")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const match = line.match(/^([0-9a-fA-F]{64})  (.+)$/);
      if (!match) throw new Error(`Invalid checksum line: ${line}`);
      return { expected: match[1].toLowerCase(), relative: match[2] };
    });
  const failures = [];
  let nextIndex = 0;
  const workerCount = Math.min(16, entries.length);
  async function verifyWorker() {
    while (true) {
      const index = nextIndex;
      nextIndex += 1;
      if (index >= entries.length) return;
      const entry = entries[index];
      const file = path.resolve(ROOT, entry.relative.replaceAll("/", path.sep));
      if (file !== ROOT && !file.startsWith(`${ROOT}${path.sep}`)) {
        failures.push(`${entry.relative}: path escapes the portable root`);
        continue;
      }
      if (!fs.existsSync(file)) {
        failures.push(`${entry.relative}: missing`);
        continue;
      }
      const stat = fs.statSync(file);
      if (!stat.isFile()) {
        failures.push(`${entry.relative}: missing`);
        continue;
      }
      try {
        const actual = await sha256File(file, stat.size);
        if (actual !== entry.expected) failures.push(`${entry.relative}: checksum mismatch`);
      } catch (error) {
        failures.push(`${entry.relative}: ${String(error?.message || error)}`);
      }
    }
  }
  await Promise.all(Array.from({ length: workerCount }, () => verifyWorker()));
  failures.sort();
  if (failures.length) {
    throw new Error(`Checksum verification failed (${failures.length}):\n${failures.slice(0, 20).join("\n")}`);
  }
  return `Checksum verification passed: ${entries.length} files.`;
}

function showConfig() {
  const config = readJson(CONFIG_FILE, {});
  const deployment = readJson(DEPLOYMENT_FILE, {});
  const ngrokNetwork = existingNgrokNetworkOptions();
  const tunnelProvider = normalizeTunnelProvider(deployment.tunnelProvider || "ngrok");
  const providerUrls = {
    ngrok: String(deployment.providerUrls?.ngrok || "").trim(),
    cloudflare: String(deployment.providerUrls?.cloudflare || "").trim(),
  };
  if (!providerUrls[tunnelProvider] && config.publicBaseUrl) providerUrls[tunnelProvider] = config.publicBaseUrl;
  return {
    autoContinuationEnabled: autoContinuationEnabled(),
    forceModelWorkflowEnabled: forcedModelWorkflowEnabled(),
    configured: fs.existsSync(CONFIG_FILE) && fs.existsSync(AUTH_FILE),
    localOnly: deployment.localOnly === true,
    tunnelProvider,
    cloudflareQuicEnabled: deployment.cloudflareQuicEnabled===true,
    toolMode: normalizeToolMode(deployment.toolMode || "codex"),
    permissions: normalizePermissionSettings(deployment.permissions || config.permissions || { profile: "workspace" }),
    features: normalizeFeatureSettings(deployment.features || config.features || {}),
    portableVersion: PORTABLE_VERSION,
    portableDisplayVersion: PORTABLE_DISPLAY_VERSION,
    protocolVersion: "1.5",
    uiLease: uiLeaseStatus(),
    providerUrls,
    publicBaseUrl: deployment.localOnly === true ? "" : config.publicBaseUrl || "",
    port: config.port || 7676,
    allowedRoots: config.allowedRoots || [],
    selectedRoots: Array.isArray(deployment.selectedRoots)
      ? deployment.selectedRoots
      : deployment.permissionMode === "all-drive-roots" ? [] : config.allowedRoots || [],
    operationMode: ["standard","full","custom"].includes(deployment.operationMode)
      ? deployment.operationMode : undefined,
    permissionMode: deployment.permissionMode || "selected-roots",
    hasOwnerToken: Boolean(readJson(AUTH_FILE, {}).ownerToken),
    hasNgrokToken: Boolean(existingNgrokToken()),
    hasCloudflareToken: Boolean(existingCloudflareToken()),
    ngrokProxyUrl: ngrokNetwork.proxyUrl,
    tunnelNetworkCompatibility: deployment.tunnelNetworkCompatibility !== false,
    ngrokConnectCasHost: ngrokNetwork.connectCasHost,
    cloudflaredInstalled: fs.existsSync(CLOUDFLARED_EXE),
    cloudflaredVersion: CLOUDFLARED_VERSION,
    configDir: CONFIG_DIR,
    authFile: AUTH_FILE,
    stateDir: config.stateDir || STATE_DIR,
    pluginRoot: path.join(DATA_DIR, "plugins", "installed"),
    mcpUrl: deployment.localOnly === true ? `http://127.0.0.1:${config.port || 7676}/mcp` : config.publicBaseUrl ? `${config.publicBaseUrl}/mcp` : "",
  };
}

function fixedDrives() {
  const drives = [];
  for (let code = 67; code <= 90; code += 1) {
    const root = `${String.fromCharCode(code)}:\\`;
    try {
      if (fs.existsSync(root) && fs.statSync(root).isDirectory()) drives.push(root);
    } catch {}
  }
  return drives;
}

function getValue(name) {
  const config = readJson(CONFIG_FILE, {});
  if (name === "publicBaseUrl") return config.publicBaseUrl || "";
  if (name === "port") return String(config.port || 7676);
  if (name === "tunnelProvider") return selectedTunnelProvider();
  if (name === "toolMode") return selectedToolMode();
  if (name === "accessProfile") return selectedPermissions().profile;
  if (name === "computerUse") return String(selectedFeatures().computerUse);
  if (name === "ngrokConfigFile") return NGROK_CONFIG;
  if (name === "cloudflareTokenFile") return CLOUDFLARE_TOKEN_FILE;
  if (name === "tunnelPidFile") return TUNNEL_PID_FILE;
  throw new Error(`Unknown value: ${name}`);
}

function stdoutJson(value) {
  let output = JSON.stringify(value);
  if (process.argv.includes("--ascii-json")) {
    output = output.replace(/[\u007f-\uffff]/g, (character) =>
      `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`,
    );
  }
  writeOutput(output);
}

async function main() {
  const command = process.argv[2] || "help";
  try {
    if (command === "configure") {
      stdoutJson(await configure(await readStdinJson()));
    } else if (command === "set-computer-use") {
      stdoutJson(setComputerUse(await readStdinJson()));
    } else if (command === "set-auto-continuation") {
      stdoutJson(setAutoContinuation(await readStdinJson()));
    } else if (command === "set-model-workflow") {
      stdoutJson(setModelWorkflow(await readStdinJson()));
    } else if (command === "show-config") {
      stdoutJson(showConfig());
    } else if (command === "ui-open") {
      stdoutJson(openUiLease());
    } else if (command === "ui-heartbeat") {
      stdoutJson(heartbeatUiLease(await readStdinJson()));
    } else if (command === "ui-runtime-poll") {
      stdoutJson(await uiRuntimePoll(await readStdinJson()));
    } else if (command === "ui-close") {
      stdoutJson(closeUiLease(await readStdinJson()));
    } else if (command === "ui-status") {
      stdoutJson(uiLeaseStatus());
    } else if (command === "list-drives") {
      stdoutJson(fixedDrives());
    } else if (command === "install-tasks") {
      writeOutput(installTasks() + "\n");
    } else if (command === "start") {
      writeOutput(`${await startServices()}\n`);
    } else if (command === "start-local") {
      writeOutput(`${await startLocalOnly()}\n`);
    } else if (command === "start-tunnel") {
      writeOutput(`${await startTunnelOnly()}\n`);
    } else if (command === "stop") {
      writeOutput(stopServices() + "\n");
    } else if (command === "stop-local") {
      writeOutput(stopLocalServiceOnly({ leaveDisabled: true }) + "\n");
    } else if (command === "stop-tunnel") {
      writeOutput(stopPublicTunnelOnly({ leaveDisabled: true }) + "\n");
    } else if (command === "shutdown") {
      writeOutput(shutdownServices() + "\n");
    } else if (command === "restart") {
      stopServices();
      writeOutput(`${await startServices()}\n`);
    } else if (command === "restart-local") {
      if (invokedFromLocalMcpServiceTree()) {
        writeOutput(scheduleLocalRestartController() + "\n");
      } else {
        stopLocalServiceOnly();
        writeOutput(`${await startLocalOnly()}\n`);
      }
    } else if (command === "restart-local-worker") {
      await runLocalRestartWorker();
    } else if (command === "restart-tunnel") {
      stopPublicTunnelOnly();
      writeOutput(`${await startTunnelOnly()}\n`);
    } else if (command === "enable") {
      writeOutput(`${await enableServices()}\n`);
    } else if (command === "disable") {
      writeOutput(disableServices() + "\n");
    } else if (command === "uninstall-tasks") {
      writeOutput(uninstallTasks() + "\n");
    } else if (command === "status") {
      writeOutput(`${await statusText()}\n`);
    } else if (command === "dashboard-status") {
      stdoutJson(await dashboardStatus());
    } else if (command === "network-proxy-state") {
      stdoutJson({ ...windowsInternetProxyState(), repairBackupExists: fs.existsSync(PROXY_REPAIR_BACKUP_FILE), repairBackupFile: PROXY_REPAIR_BACKUP_FILE });
    } else if (command === "repair-stale-proxy") {
      stdoutJson(repairStaleLoopbackSystemProxy());
    } else if (command === "restore-proxy-repair") {
      stdoutJson(restoreSystemProxyRepair());
    } else if (command === "test") {
      await testEndpoints();
    } else if (command === "diagnose") {
      writeOutput(`${await diagnoseText()}\n`);
    } else if (command === "verify-files") {
      writeOutput(`${await verifyFiles()}\n`);
    } else if (command === "update-check") {
      stdoutJson(runPortableUpdater("Check"));
    } else if (command === "update-stage") {
      stdoutJson(runPortableUpdater("Stage"));
    } else if (command === "update-stage-force-full") {
      // Used only by the legacy-upgrade bootstrap installed by an old updater.
      // The hardened updater deliberately permits a same-version ForceFull
      // stage so the shallow compatibility delta can be replaced by the full
      // current release without requiring a second user click.
      stdoutJson(runPortableUpdater("Stage", ["-ForceFull"]));
    } else if (command === "update-launch") {
      stdoutJson(launchPortableUpdate(await readStdinJson()));
    } else if (command === "install-cloudflared") {
      const installed = await ensureCloudflaredRuntime();
      writeOutput(`${installed ? "Installed" : "Verified"} cloudflared ${CLOUDFLARED_VERSION}.\n`);
    } else if (command === "plugin-list") {
      stdoutJson(runPluginAdmin("list"));
    } else if (command === "plugin-refresh") {
      stdoutJson({ bundledPlugins: seedBundledPlugins(), ...runPluginAdmin("refresh") });
    } else if (command === "seed-bundled-plugins") {
      stdoutJson(seedBundledPlugins());
    } else if (command === "plugin-install") {
      stdoutJson(runPluginAdmin("install", await readStdinJson()));
    } else if (command === "plugin-export") {
      stdoutJson(runPluginAdmin("export", await readStdinJson()));
    } else if (command === "plugin-enable") {
      stdoutJson(runPluginAdmin("enable", await readStdinJson()));
    } else if (command === "plugin-disable") {
      stdoutJson(runPluginAdmin("disable", await readStdinJson()));
    } else if (command === "plugin-uninstall") {
      stdoutJson(runPluginAdmin("uninstall", await readStdinJson()));
    } else if (command === "plugin-slot-bind") {
      stdoutJson(runPluginAdmin("bind-slot", await readStdinJson()));
    } else if (command === "plugin-slot-unbind") {
      stdoutJson(runPluginAdmin("unbind-slot", await readStdinJson()));
    } else if (command === "continuation-list") {
      stdoutJson(await runContinuationAdmin("list", await readStdinJson()));
    } else if (command === "continuation-cutoff-estimate-get") {
      stdoutJson(await runContinuationAdmin("cutoff-estimate-get"));
    } else if (command === "continuation-cutoff-estimate-set") {
      stdoutJson(await runContinuationAdmin("cutoff-estimate-set", await readStdinJson()));
    } else if (command === "continuation-lock") {
      stdoutJson(await runContinuationAdmin("lock", await readStdinJson()));
    } else if (command === "continuation-unlock") {
      stdoutJson(await runContinuationAdmin("unlock", await readStdinJson()));
    } else if (command === "continuation-pause") {
      stdoutJson(await runContinuationAdmin("pause", await readStdinJson()));
    } else if (command === "continuation-stop") {
      stdoutJson(await runContinuationAdmin("stop", await readStdinJson()));
    } else if (command === "continuation-resume") {
      stdoutJson(await runContinuationAdmin("resume", await readStdinJson()));
    } else if (command === "continuation-delete") {
      stdoutJson(await runContinuationAdmin("delete", await readStdinJson()));
    } else if (command === "review-list") {
      stdoutJson(await runReviewAdmin("list", await readStdinJson()));
    } else if (command === "review-details") {
      stdoutJson(await runReviewAdmin("details", await readStdinJson()));
    } else if (command === "review-update") {
      stdoutJson(await runReviewAdmin("update", await readStdinJson()));
    } else if (command === "review-rollback") {
      stdoutJson(await runReviewAdmin("rollback", await readStdinJson()));
    } else if (command === "review-restore-safety") {
      stdoutJson(await runReviewAdmin("restore-safety", await readStdinJson()));
    } else if (command === "memory-list") {
      stdoutJson(await runMemoryAdmin("list", await readStdinJson()));
    } else if (command === "memory-upsert") {
      stdoutJson(await runMemoryAdmin("upsert", await readStdinJson()));
    } else if (command === "memory-delete") {
      stdoutJson(await runMemoryAdmin("delete", await readStdinJson()));
    } else if (command === "oauth-client-list") {
      stdoutJson(await runOAuthClientAdmin("list", await readStdinJson()));
    } else if (command === "oauth-client-create") {
      stdoutJson(await runOAuthClientAdmin("create", await readStdinJson()));
    } else if (command === "oauth-client-rotate-secret") {
      stdoutJson(await runOAuthClientAdmin("rotate-secret", await readStdinJson()));
    } else if (command === "oauth-client-delete") {
      stdoutJson(await runOAuthClientAdmin("delete", await readStdinJson()));
    } else if (command === "remote-agent-list") {
      stdoutJson(await runRemoteAgentAdmin("list", await readStdinJson()));
    } else if (command === "agent-network-get") {
      stdoutJson(agentNetworkGet());
    } else if (command === "agent-network-set") {
      stdoutJson(agentNetworkSet(await readStdinJson()));
    } else if (command === "agent-network-prepare") {
      stdoutJson(await agentNetworkPrepare(await readStdinJson()));
    } else if (command === "agent-network-suggest") {
      stdoutJson(await agentNetworkSuggest(await readStdinJson()));
    } else if (command === "remote-agent-create-enrollment") {
      stdoutJson(await runRemoteAgentAdmin("create-enrollment", await readStdinJson()));
    } else if (command === "remote-agent-revoke") {
      stdoutJson(await runRemoteAgentAdmin("revoke", await readStdinJson()));
    } else if (command === "remote-agent-delete") {
      stdoutJson(await runRemoteAgentAdmin("delete", await readStdinJson()));
    } else if (command.startsWith("remote-ssh-") &&
      new Set(["list", "save", "test", "probe", "deploy", "recover", "switch-network", "delete",
        "tunnel-start","tunnel-stop","tunnel-status","tunnel-reconcile","connectivity","auto-recover",
        "hostkey-inspect", "hostkey-approve"]).has(command.slice("remote-ssh-".length))) {
      try {
        stdoutJson(await runRemoteSshAdmin(command.slice("remote-ssh-".length), await readStdinJson()));
      } catch (error) {
        // This is deliberately the only error detail forwarded to the UI.
        // The full SSH stderr can contain untrusted remote text or secrets.
        const {sshFailureCode} = require("./ssh-error-codes.cjs");
        throw new Error("DEVSPACE_SSH_SAFE_CODE="+sshFailureCode(error));
      }
    } else if (command === "log-paths") {
      const provider = selectedTunnelProvider();
      stdoutJson({
        devspace: path.join(ROOT, "logs", "devspace.log"),
        tunnel: path.join(ROOT, "logs", provider === "cloudflare" ? "cloudflared.log" : "ngrok.log"),
        directory: path.join(ROOT, "logs"),
      });
    } else if (command === "portable-processes") {
      stdoutJson({ processes: portableProcessSnapshot() });
    } else if (command === "get") {
      writeOutput(getValue(process.argv[3]) + "\n");
    } else {
      writeOutput("Commands: configure set-computer-use show-config ui-open ui-heartbeat ui-runtime-poll ui-close ui-status list-drives install-tasks start start-local start-tunnel stop stop-local stop-tunnel shutdown restart restart-local restart-tunnel enable disable uninstall-tasks status dashboard-status network-proxy-state repair-stale-proxy restore-proxy-repair test diagnose verify-files update-check update-stage update-stage-force-full update-launch install-cloudflared plugin-list plugin-refresh seed-bundled-plugins plugin-install plugin-export plugin-enable plugin-disable plugin-uninstall plugin-slot-bind plugin-slot-unbind review-list review-details review-update review-rollback review-restore-safety memory-list memory-upsert memory-delete oauth-client-list oauth-client-create oauth-client-rotate-secret oauth-client-delete remote-agent-list remote-agent-create-enrollment remote-agent-revoke remote-agent-delete log-paths portable-processes get\n");
    }
  } catch (error) {
    if(command==="agent-network-prepare"){
      // Electron is intentionally forbidden to receive raw stderr, which can
      // contain untrusted host names and secrets. Emit only a fixed safe code.
      const message=String(error?.message||"");
      const code=message.includes("服务器 SSH IP")?"INVALID_SSH_HOST":
        message.includes("SSH 端口无效")?"INVALID_SSH_PORT":
        message.includes("多个局域网网卡")?"AMBIGUOUS_INTERFACE":
        message.includes("无法自动确定")?"NO_LOCAL_ROUTE":
        message.includes("must contain 1-8")?"BINDING_LIMIT":
        message.includes("端口不能与 MCP")?"PORT_CONFLICT":
        error?.code==="EACCES"||error?.code==="EPERM"?"CONFIG_PERMISSION":
        "UNKNOWN";
      process.stderr.write("DEVSPACE_AGENT_NETWORK_SAFE_CODE="+code+"\n");
    }
    fail(error && error.stack ? error.stack : error);
  }
}

module.exports = {
  COMPUTER_USE_BROKER_FILE,
  UI_LEASE_FILE,
  computerUseRuntimeEnabled,
  processComputerUseRequests,
  captureAfterRender,
  readJson,
  uiLeaseStatus,
  writeJson,
};

if (require.main === module) {
  void main();
}
