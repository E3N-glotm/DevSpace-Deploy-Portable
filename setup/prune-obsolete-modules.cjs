"use strict";

// Run from the installed updater and from the incoming launcher (an older
// updater can still be the one applying this release). No npm imports here:
// the package tree must be repaired before Node resolves any app modules.
const fs = require("node:fs");
const path = require("node:path");

// Exact difference of the shipped 1.2.0/1.2.1 and 1.2.2 installation locks.
// A failed 1.2.2 already has the new lock and no deletedFiles left to replay.
const agentModules = "node_modules/@earendil-works/pi-coding-agent/node_modules/";
const historical = [
  "cross-spawn", "isexe", "long", "path-key", "protobufjs", "shebang-command",
  "shebang-regex", "undici-types", "which", "@types/node",
  ...["aspromise", "base64", "codegen", "eventemitter", "fetch", "float", "path", "pool", "utf8"]
    .map(name => "@protobufjs/" + name),
].map(name => agentModules + name);

function canonical(p) {
  const full = path.resolve(p);
  return process.platform === "win32" ? full.toLowerCase() : full;
}

function directory(dir) {
  const stat = fs.lstatSync(dir, { throwIfNoEntry: false });
  if (!stat) return false;
  // Do not descend through junctions, symlinks, or other path redirects.
  if (!stat.isDirectory() || stat.isSymbolicLink() ||
      canonical(fs.realpathSync.native(dir)) !== canonical(dir)) {
    throw new Error("Unsafe or redirected dependency directory: " + dir);
  }
  return true;
}

function descend(root, segments) {
  let dir = root;
  for (const part of segments) {
    dir = path.join(dir, part);
    if (!directory(dir)) return null;
  }
  return dir;
}

function validatePackageKey(key) {
  // Only literal npm package boundaries are valid. Never turn arbitrary
  // lock entries (workspace links, dot paths, drive names, ADS) into paths.
  const names = key.split("/");
  function valid(name) {
    return /^[a-z0-9_~-][a-z0-9._~-]*$/i.test(name || "") && !name.endsWith(".") &&
      !/^(?:aux|con|prn|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(name);
  }
  let i = 0;
  while (i < names.length) {
    if (names[i++] !== "node_modules") throw new Error("Invalid npm lock path");
    if (names[i]?.startsWith("@") && !valid(names[i++].slice(1))) throw new Error("Invalid npm scope");
    if (!valid(names[i++])) throw new Error("Invalid npm package path");
  }
}

function readLock(root, optional = false) {
  const modules = descend(root, ["app", "node_modules"]);
  const file = modules && path.join(modules, ".package-lock.json");
  const stat = file && fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat && optional) return new Set();
  if (!stat?.isFile() || stat.isSymbolicLink()) throw new Error("Missing or unsafe installed npm lock");
  const { packages } = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!packages || typeof packages !== "object" || Array.isArray(packages)) throw new Error("Invalid installed npm lock");
  const keys = new Set();
  for (const name of Object.keys(packages)) {
    if (!name) continue;
    const key = name.toLowerCase();
    validatePackageKey(key);
    if (keys.has(key)) throw new Error("Duplicate installed package path");
    keys.add(key);
  }
  if (!keys.size) throw new Error("Empty installed npm lock");
  return keys;
}

// First prove the entire stale tree contains only directories. A local edit,
// dotfile, or link prevents removal of even the empty children of that tree.
function collectEmptyTree(dir, out) {
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    const child = path.join(dir, item.name);
    if (item.isSymbolicLink() || !item.isDirectory()) return false;
    if (directory(child) && !collectEmptyTree(child, out)) return false;
  }
  out.push(dir);
  return true;
}

function removeEmpty(dir, optional = false) {
  if (!directory(dir)) return false;
  try {
    // Non-recursive rmdir is the last check, not a recursive delete.
    fs.rmdirSync(dir);
    return true;
  } catch (e) {
    if (e.code === "ENOENT" || (optional && ["ENOTEMPTY", "EEXIST"].includes(e.code))) return false;
    throw e;
  }
}

function hasHigherCopy(key, target) {
  const name = key.slice(key.lastIndexOf("node_modules/") + "node_modules/".length);
  let parent = key;
  while (parent.includes("/node_modules/")) {
    parent = parent.slice(0, parent.lastIndexOf("/node_modules/"));
    if (target.has(parent.slice(0, parent.lastIndexOf("node_modules/")) + "node_modules/" + name)) return true;
  }
  return false;
}

function pruneObsoleteModules(portableRoot, backup) {
  if (!portableRoot) throw new Error("A portable installation root is required");
  const inputRoot = path.resolve(portableRoot);
  const stat = fs.lstatSync(inputRoot);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("Unsafe portable root");
  const root = fs.realpathSync.native(inputRoot);
  const target = readLock(root);
  const obsolete = new Set(historical.filter(key => hasHigherCopy(key, target)));
  if (backup) {
    const dir = path.resolve(backup);
    if (canonical(path.dirname(dir)) !== canonical(inputRoot) ||
        !/^\.update-backup-\d+\.\d+\.\d+-[0-9a-f]{32}$/i.test(path.basename(dir))) {
      throw new Error("Invalid update backup path");
    }
    const previous = descend(root, [path.basename(dir)]);
    if (!previous) throw new Error("Missing update backup");
    // Future upgrades: the previous lock is moved here by Apply if it
    // changed. Only packages actually removed from this release qualify.
    for (const key of readLock(previous, true)) obsolete.add(key);
  }

  let checked = 0, removed = 0, preserved = 0;
  const wrappers = new Set();
  const expectedParents = new Set();
  for (const key of target) {
    let pos = key.lastIndexOf("/node_modules/");
    while (pos !== -1) {
      expectedParents.add(key.slice(0, pos));
      pos = key.lastIndexOf("/node_modules/", pos - 1);
    }
  }
  for (const key of [...obsolete].sort((a, b) => a.length - b.length)) {
    if (target.has(key) || expectedParents.has(key)) continue;
    checked++;
    const pkg = descend(root, ["app", ...key.split("/")]);
    if (!pkg) continue;
    const empty = [];
    if (!collectEmptyTree(pkg, empty)) {
      if (hasHigherCopy(key, target)) throw new Error("DEVSPACE_DEPENDENCY_SHADOW: nonempty obsolete app/" + key);
      preserved++;
      continue;
    }
    for (const dir of empty) if (removeEmpty(dir)) removed++;
    let parent = path.dirname(pkg);
    if (path.basename(parent).startsWith("@")) {
      wrappers.add(parent);
      parent = path.dirname(parent);
    }
    if (key.includes("/node_modules/")) wrappers.add(parent);
  }
  // Scopes and nested node_modules are structural, not packages themselves.
  for (const dir of [...wrappers].sort((a, b) => b.length - a.length)) {
    if (removeEmpty(dir, true)) removed++;
  }
  return { checked, removed, preserved };
}

module.exports = { pruneObsoleteModules };
if (require.main === module) {
  try {
    if (process.argv.length < 3 || process.argv.length > 4) throw new Error("Usage: prune-obsolete-modules.cjs <portable-root> [transaction-backup]");
    console.log(JSON.stringify(pruneObsoleteModules(process.argv[2], process.argv[3])));
  } catch (e) {
    process.stderr.write("Dependency cleanup failed: " + e.message + "\n");
    process.exitCode = 1;
  }
}
