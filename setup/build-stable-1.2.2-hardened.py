"""Reproduce the hardened DevSpace Portable 1.2.2 Windows ZIP from the audited app install."""
from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
import stat
import tarfile
import zipfile
from datetime import datetime
from pathlib import Path

ZIP_NAME = "DevSpacePortable-Windows-x64-1.2.2.zip"
BASE_SHA256 = "c95905b9d026462833afdb515bd7e98a65a1f691fa92cf57f54ba0b21b5c7ab5"
PORTABLE = "DevSpacePortable/"
MODULES = "app/node_modules/"
CORE = MODULES + "@waishnav/devspace/"
VENDOR = "vendor/waishnav-devspace/"
TGZ = "packages/waishnav-devspace-1.0.7.tgz"
UNCOPIED = "VERSION-MANIFEST.json"
SCRIPT = "setup/build-stable-1.2.2-hardened.py"
APP_LOCK = "app/package-lock.json"
HIDDEN_LOCK = MODULES + ".package-lock.json"
CONPTY = MODULES + "node-pty/build/Release/conpty/"
OVERLAY = {
    "app/package.json", APP_LOCK, TGZ, VENDOR + "package.json",
    "CHANGELOG.md", "docs/releases/HOTFIX-1.2.2.md",
    "package.json", "ui-next/package.json", "README.md",
    "scripts/prepare-ci-runtime.ps1", "scripts/test-source.ps1", "scripts/start-devspace.sh",
    "setup/build-stable-1.2.2.py", "setup/portable-manager.cjs",
    "setup/test-media-receipt-isolated.mjs", "setup/test-mcp-http-lifecycle.mjs",
    "setup/test-native-attachment-wire-receipt.mjs", "setup/test-online-updater-contract.mjs",
    "setup/test-updater-full-consent.ps1", "setup/harden-nested-dependencies.mjs",
    *(VENDOR + name for name in (
        "dist/capabilities.js", "dist/mcp-http-lifecycle.js", "dist/server.js",
        "dist/transport-reliability.js", "dist/ui/assets/runtime-enhancements.js",
    )),
}

def require(condition, label):
    if not condition:
        raise RuntimeError(label)

def sha(data):
    return hashlib.sha256(data).hexdigest()

def file_sha(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()

def strict_path(name):
    require(
        name and "/" not in name[:1] and "\\" not in name and ":" not in name and
        not any(seg in ("", ".", "..") or seg[-1:] in (" ", ".") for seg in name.split("/")),
        f"Unsafe release member: {name}"
    )

def inventory(archive):
    names = []
    for info in archive.infolist():
        if info.is_dir():
            continue
        require(info.filename.startswith(PORTABLE), f"Outside archive root: {info.filename}")
        name = info.filename[len(PORTABLE):]
        strict_path(name)
        names.append(name)
    checks = dict(
        reversed(line.split("  ", 1)) for line in archive.read(PORTABLE + "SHA256SUMS.txt").decode().splitlines()
    )
    require(len(names) == len(set(p.casefold() for p in names)), "Archive contains duplicate casefold paths")
    require(set(names) == set(checks) | {"SHA256SUMS.txt"}, "Archive checksums incomplete")
    return checks

def collect_modules(source):
    root = source / "app/node_modules"
    require(root.is_dir(), "Fresh Windows app/node_modules required")
    out = {}
    for current, dirs, files in os.walk(root, followlinks=False):
        for name in dirs + files:
            p = Path(current) / name
            attr = p.lstat()
            require(not getattr(attr, "st_file_attributes", 0) & 0x400 and not p.is_symlink(),
                    f"Unexpected junction/symlink in stage: {p.relative_to(source)}")
            if name in dirs:
                continue
            if p.suffix.lower() in {".zip", ".pyc", ".pyo"}:
                continue
            rel = p.relative_to(source).as_posix()
            strict_path(rel)
            require(stat.S_ISREG(attr.st_mode) and p.name.lower() not in ("auth.json", ".npmrc") and
                    p.suffix.lower() not in (".sqlite", ".sqlite3"), f"Forbidden runtime state: {rel}")
            out[rel] = p
    for name in ("conpty.dll", "OpenConsole.exe"):
        require(CONPTY + name in out, "Missing native ConPTY file: " + name)
    require(MODULES + "node-pty/prebuilds/win32-x64/pty.node" in out, "Missing Windows x64 PTY addon")
    return out

def pkg_metadata(installed_path):
    return json.loads(installed_path.read_bytes())

def verify_install(source, modules, audit):
    require(audit["metadata"]["vulnerabilities"]["total"] == 0 and not audit.get("error"),
            "Post-install production audit has findings")
    full = pkg_metadata(source / APP_LOCK)["packages"]
    installed = pkg_metadata(modules[HIDDEN_LOCK])["packages"]
    devspace = full["node_modules/@waishnav/devspace"]
    raw = (source / TGZ).read_bytes()
    integrity = "sha512-" + base64.b64encode(hashlib.sha512(raw).digest()).decode()
    require(devspace["integrity"] == integrity, "App lock points to a different core TGZ")
    require(devspace["resolved"] == "file:../" + TGZ, "App lock is not portable")
    seen = set()
    for rel, info in installed.items():
        if not rel:
            continue
        metadata = modules["app/" + rel + "/package.json"]
        name = pkg_metadata(metadata)["name"]
        expected = full[rel]
        require(info["version"] == expected["version"] == pkg_metadata(metadata)["version"],
                f"Installed package version differs from lock: {rel}")
        require(info.get("integrity") == expected.get("integrity"), f"Installed lock integrity: {rel}")
        require(not info.get("dev") and not expected.get("dev") and not info.get("link") and not expected.get("link"),
                f"Unexpected development package or link: {rel}")
        if info.get("resolved", "").startswith("file:"):
            require(rel == "node_modules/@waishnav/devspace", "Unapproved local dependency: " + name)
        seen.add(rel)
    require("node_modules/@waishnav/devspace" in seen, "Portable core missing from hidden lock")
    expected_undici = full["node_modules/undici"]["version"]
    agent = MODULES + "@earendil-works/pi-coding-agent/"
    plain = pkg_metadata(modules[MODULES + "undici/package.json"])
    nested = pkg_metadata(modules[agent + "node_modules/undici/package.json"])
    agent_package = pkg_metadata(modules[agent + "package.json"])
    shrink = pkg_metadata(modules[agent + "npm-shrinkwrap.json"])["packages"]
    require(plain["version"] == nested["version"] == shrink["node_modules/undici"]["version"]
            == agent_package["dependencies"]["undici"] == shrink[""]["dependencies"]["undici"]
            == expected_undici, "Inconsistent agent HTTP dependency hardening")
    with tarfile.open(source / TGZ, "r:gz") as tgz:
        tarfiles = 0
        for item in tgz:
            if item.isdir():
                continue
            require(item.isfile() and item.name.startswith("package/"), "Unexpected core TGZ member")
            name = item.name[len("package/"):]
            strict_path(name)
            data = tgz.extractfile(item).read()
            require(data == modules[CORE + name].read_bytes()
                    == (source / VENDOR / name).read_bytes(), "Core content drift: " + name)
            tarfiles += 1
    print(f"Audited app: {len(seen)} npm lock paths, {len(modules)} payload files, {tarfiles} core files checked.")

def json_bytes(obj):
    return (json.dumps(obj, ensure_ascii=False, indent=2) + "\n").encode()

def main():
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("--source", type=Path, required=True)
    args.add_argument("--base", type=Path, required=True)
    args.add_argument("--audit", type=Path, required=True)
    args.add_argument("--output", type=Path, required=True)
    opt = args.parse_args()
    src, base, out = opt.source.resolve(), opt.base.resolve(), opt.output.resolve()
    require(out.name == ZIP_NAME and out != base and not out.exists(), "Invalid or existing output")
    require(file_sha(base) == BASE_SHA256, "Input differs from pinned public 1.2.1 ZIP")
    modules = collect_modules(src)
    verify_install(src, modules, json.loads(opt.audit.read_bytes()))
    changed = {n: (src / n).read_bytes() for n in OVERLAY}
    changed[SCRIPT] = Path(__file__).read_bytes()
    manifest = pkg_metadata(src / UNCOPIED)
    require(manifest["displayVersion"] == manifest["runtime"]["devspacePortable"] == "1.2.2"
            and "development" not in manifest and manifest["release"] == out.stem
            and manifest["releaseMetadata"]["stablePromotionBase"] == "1.2.1"
            and not manifest["releaseMetadata"]["updaterRepairAsset"], "Bad stable release metadata")
    date = datetime.fromisoformat(manifest["builtAt"]).timetuple()[:6]
    out.parent.mkdir(parents=True, exist_ok=True)
    partial = out.with_suffix(".zip.partial")
    require(not partial.exists(), "Stale partial ZIP")
    try:
        with zipfile.ZipFile(base) as arc:
            checks = inventory(arc)
            base_modules = {n for n in checks if n.startswith(MODULES)}
            checks = {n: d for n, d in checks.items() if n not in base_modules}
            checks.update({n: file_sha(f) for n, f in modules.items()})
            checks.update({n: sha(d) for n, d in changed.items()})
            keys = manifest["keyFiles"]
            for token in list(keys):
                name = token.removesuffix(".sha256")
                strict_path(name)
                if name != UNCOPIED and name in checks:
                    keys[token] = checks[name]
                elif name != UNCOPIED and not name.startswith(MODULES) and (src / name).is_file():
                    keys[token] = file_sha(src / name)
                else:
                    del keys[token]
            for n in changed.keys() | {HIDDEN_LOCK}:
                keys[n + ".sha256"] = checks[n]
            changed[UNCOPIED] = json_bytes(manifest)
            checks[UNCOPIED] = sha(changed[UNCOPIED])
            require(len(checks) == len({n.casefold() for n in checks}), "ZIP casefold collision")
            with zipfile.ZipFile(partial, "x", compression=zipfile.ZIP_DEFLATED, compresslevel=3) as target:
                for index, (n, d) in enumerate(sorted(checks.items()), 1):
                    if n in modules:
                        data = modules[n].read_bytes()
                    elif n in changed:
                        data = changed[n]
                    else:
                        data = arc.read(PORTABLE + n)
                    require(sha(data) == d, "Input drift: " + n)
                    target.writestr(zipfile.ZipInfo(PORTABLE + n, date), data,
                                    compress_type=zipfile.ZIP_DEFLATED, compresslevel=3)
                    if index % 10000 == 0:
                        print(f"Pack {index}/{len(checks)}")
                target.writestr(zipfile.ZipInfo(PORTABLE + "SHA256SUMS.txt", date), "".join(
                    f"{d}  {n}\n" for n, d in sorted(checks.items())), compress_type=zipfile.ZIP_DEFLATED)
        with zipfile.ZipFile(partial) as final:
            require(inventory(final) == checks, "ZIP inventory mismatch")
            for n, d in checks.items():
                with final.open(PORTABLE + n) as entry:
                    require(hashlib.file_digest(entry, "sha256").hexdigest() == d, "ZIP checksum: " + n)
        partial.rename(out)
        (out.parent / UNCOPIED).write_bytes(changed[UNCOPIED])
        print(json.dumps({"zip": str(out), "bytes": out.stat().st_size, "sha256": file_sha(out),
                          "verifiedFiles": len(checks), "stalePathsRemoved": len(base_modules - modules.keys()),
                          "appInstalledFiles": len(modules), "coreTgzSha256": file_sha(src / TGZ)}))
    except BaseException:
        partial.unlink(missing_ok=True)
        raise

if __name__ == "__main__":
    main()
