import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { pruneObsoleteModules } from "./prune-obsolete-modules.cjs";

const script = fileURLToPath(new URL("./prune-obsolete-modules.cjs", import.meta.url));
const cache = path.resolve(path.dirname(script), "..", ".test-cache");
const agent = "node_modules/@earendil-works/pi-coding-agent";
const nested = agent + "/node_modules/";
const previous = [
  "cross-spawn", "protobufjs", "isexe", "long", "shebang-command", "shebang-regex",
  "which", "undici-types", "path-key", "@types/node", "@protobufjs/aspromise",
  "@protobufjs/base64", "@protobufjs/codegen", "@protobufjs/eventemitter",
  "@protobufjs/fetch", "@protobufjs/float", "@protobufjs/path", "@protobufjs/pool", "@protobufjs/utf8",
];
const hoisted = previous.map(name => "node_modules/" + name);
const backupName = ".update-backup-1.2.3-0123456789abcdef0123456789abcdef";
const mkdir = dir => fs.mkdirSync(dir, { recursive: true });
function write(file, content) {
  mkdir(path.dirname(file));
  fs.writeFileSync(file, content);
}
function lock(root, packages) {
  write(path.join(root, "app/node_modules/.package-lock.json"),
    JSON.stringify({ lockfileVersion: 3, packages: Object.fromEntries(packages.map(key => [key, {}])) }));
}
function fixture(t) {
  mkdir(cache);
  const dir = fs.mkdtempSync(path.join(cache, "module-repair-"));
  t.after(() => fs.rmSync(dir, { force: true, recursive: true }));
  const root = path.join(dir, "Portable installation");
  const pkg = name => path.join(root, "app", name);
  lock(root, [agent, ...hoisted]);
  return { root, pkg, dir, backup: path.join(root, backupName) };
}
function node(...args) {
  const result = spawnSync(process.execPath, args, { encoding: "utf8", timeout: 15000 });
  if (result.error) throw result.error;
  return result;
}

test("1.2.2 already installed: real ESM resolution, all 19 stale roots, idempotent CLI", t => {
  const { root, pkg } = fixture(t);
  const importer = pkg(agent + "/dist/utils/child-process.mjs");
  write(importer, 'import child from "cross-spawn"; console.log(child);');
  write(pkg("node_modules/cross-spawn/package.json"), '{"name":"cross-spawn","version":"7.1.2","main":"index.js"}');
  write(pkg("node_modules/cross-spawn/index.js"), 'module.exports = "outer 7.1.2";');
  for (const name of previous) mkdir(pkg(nested + name + "/lib/child"));
  const keep = [pkg(nested + "undici/empty"), pkg(nested + "custom/empty"),
    pkg(agent + "/dist/empty"), path.join(root, "data/node_modules/cross-spawn")];
  keep.forEach(mkdir);
  const broken = node(importer);
  assert.equal(broken.status, 1);
  assert.match(broken.stderr, /ERR_MODULE_NOT_FOUND/);
  assert.match(broken.stderr.replaceAll("\\", "/"), /pi-coding-agent\/node_modules\/cross-spawn\/index\.js/);
  const first = node(script, root);
  assert.equal(first.status, 0, first.stderr);
  assert.deepEqual(JSON.parse(first.stdout), { checked: 19, removed: 59, preserved: 0 });
  for (const name of previous) assert.equal(fs.existsSync(pkg(nested + name)), false, name);
  for (const name of keep) assert.ok(fs.existsSync(name), name);
  assert.equal(node(importer).stdout.trim(), "outer 7.1.2");
  assert.equal(pruneObsoleteModules(root).removed, 0);
});

test("existing declared nested dependencies are not pruned, including mixed case", t => {
  const { root, pkg } = fixture(t);
  lock(root, [agent, ...hoisted, ...previous.map(name => nested + name.toUpperCase())]);
  for (const name of previous) mkdir(pkg(nested + name + "/lib"));
  assert.equal(pruneObsoleteModules(root).checked, 0);
  assert.ok(fs.existsSync(pkg(nested + "cross-spawn/lib")));
});

test("future Apply uses only this transaction's prior lock and retains local files", t => {
  const { root, pkg, backup } = fixture(t);
  const child = nested + "other/node_modules/";
  const stale = child + "@old/unused";
  const dirty = child + "retired";
  const live = child + "keep";
  const custom = child + "@custom/unknown";
  lock(root, [agent, nested + "other", live]);
  lock(backup, [agent, nested + "other", stale, live, dirty]);
  for (const name of [stale, dirty, live, custom]) mkdir(pkg(name + "/lib/empty"));
  write(pkg(dirty + "/.local"), "preserve this");
  const cleaned = node(script, root, backup);
  assert.equal(cleaned.status, 0, cleaned.stderr);
  assert.equal(JSON.parse(cleaned.stdout).preserved, 1);
  assert.ok(!fs.existsSync(pkg(child + "@old")));
  for (const name of [live, dirty, custom]) assert.ok(fs.existsSync(pkg(name + "/lib/empty")));
  assert.equal(fs.readFileSync(pkg(dirty + "/.local"), "utf8"), "preserve this");
  assert.throws(() => pruneObsoleteModules(root, path.join(root, "data")), /Invalid update backup/);
});

test("diagnose nonempty shadow of promoted dependency without deleting local contents", t => {
  const { root, pkg } = fixture(t);
  const target = pkg(nested + "cross-spawn");
  mkdir(path.join(target, "lib/empty"));
  write(path.join(target, ".local"), "user");
  const result = node(script, root);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /DEVSPACE_DEPENDENCY_SHADOW.*cross-spawn/);
  assert.ok(fs.existsSync(path.join(target, "lib/empty")));
  assert.equal(fs.readFileSync(path.join(target, ".local"), "utf8"), "user");
});

test("no junction traversal at ancestor, scope, package or descendant", t => {
  const { root, pkg, dir } = fixture(t);
  const external = path.join(dir, "sentinel");
  mkdir(path.join(external, "cross-spawn/lib"));
  mkdir(path.join(external, "base64/empty"));
  const paths = [pkg(nested.slice(0, -1)), pkg(nested + "@protobufjs"),
    pkg(nested + "cross-spawn"), pkg(nested + "cross-spawn/sub")];
  for (const link of paths) {
    mkdir(path.dirname(link));
    fs.symlinkSync(external, link, process.platform === "win32" ? "junction" : "dir");
    assert.throws(() => pruneObsoleteModules(root), /redirected|DEPENDENCY_SHADOW/);
    assert.ok(fs.lstatSync(link).isSymbolicLink());
    assert.ok(fs.existsSync(path.join(external, "cross-spawn/lib")));
    assert.ok(fs.existsSync(path.join(external, "base64/empty")));
    fs.unlinkSync(link);
  }
});

test("untrusted previous lock paths and missing target lock fail before mutation", t => {
  const { root, pkg, backup } = fixture(t);
  const stale = pkg(nested + "cross-spawn");
  mkdir(stale);
  lock(backup, ["node_modules/../../data"]);
  assert.throws(() => pruneObsoleteModules(root, backup), /Invalid npm/);
  assert.ok(fs.existsSync(stale));
  fs.unlinkSync(pkg("node_modules/.package-lock.json"));
  assert.throws(() => pruneObsoleteModules(root), /installed npm lock/);
  assert.ok(fs.existsSync(stale));
});

test("case-insensitive NTFS lookup also removes differently cased residue",
  { skip: process.platform !== "win32" }, t => {
    const { root, pkg } = fixture(t);
    const stale = pkg(nested + "Cross-SpAwN");
    mkdir(path.join(stale, "Lib"));
    assert.ok(pruneObsoleteModules(root).removed > 0);
    assert.ok(!fs.existsSync(stale));
  });
