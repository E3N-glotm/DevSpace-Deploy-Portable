"""Reproduce 1.2.3 from a clean checkout and the pinned Windows 1.2.2 release.

Run npm run core:pack, npm ci --prefix app, node setup/harden-nested-dependencies.mjs,
and npm audit --prefix app --omit=dev before invoking this packer. Keep the
audited 1.2.2 dependencies byte-identical; only the Portable core changes.
"""
from __future__ import annotations

import argparse
import base64
from datetime import datetime
import hashlib
import io
import json
import tarfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BASE_SHA256 = "dbb2a9833a911b3a3b67fe958c98618bbed67b71a800e631f9801090a75a0fbf"
PREFIX = "DevSpacePortable/"
CORE = "app/node_modules/@waishnav/devspace/"
VENDOR = "vendor/waishnav-devspace/"
PACKAGE = "packages/waishnav-devspace-1.0.7.tgz"
CORE_FILES = ("dist/capabilities.js", "dist/ui/assets/runtime-enhancements.js")
FILES = (
    "package.json", "ui-next/package.json", "README.md", "CHANGELOG.md",
    "docs/releases/HOTFIX-1.2.3.md", "setup/build-stable-1.2.3.py",
    "scripts/test-source.ps1", "scripts/start-devspace.sh",
    "setup/portable-manager.cjs", "setup/logged-launcher.cjs",
    "setup/portable-updater.ps1", "setup/prune-obsolete-modules.cjs",
    "setup/build-updater-repair.py", "setup/repair-updater.ps1",
    "setup/create-update-manifest.py", "setup/test-update-manifest-graph.py",
    "setup/test-updater-apply-recovery.mjs", "setup/test-updater-repair-123.py",
    "setup/test-prune-obsolete-modules.mjs",
)
LOCKS = ("app/package-lock.json", "app/node_modules/.package-lock.json")


def require(ok, message):
    if not ok:
        raise ValueError(message)


def sha(b):
    return hashlib.sha256(b).hexdigest()


def file_sha(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def as_json(obj):
    return (json.dumps(obj, ensure_ascii=False, indent=2) + "\n").encode()


def inventory(z):
    hashes = {p: h for h, p in (
        line.split("  ", 1) for line in z.read(PREFIX + "SHA256SUMS.txt").decode().splitlines()
    )}
    paths = [x.filename.removeprefix(PREFIX) for x in z.infolist() if not x.is_dir()]
    require(len(paths) == len(set(p.casefold() for p in paths)), "Duplicate archive member")
    require(set(paths) == set(hashes) | {"SHA256SUMS.txt"}, "Incomplete SHA-256 coverage")
    for p in paths:
        require(p and "\\" not in p and ":" not in p and not {".", "..", ""}.intersection(p.split("/")), p)
        require(not p.startswith(("logs/", "reports/", "data/")) or
                p.startswith("data/plugins/installed/codex-runtime-bridge/"), "Persistent state: " + p)
    return hashes


def verify_core(base, core, changes):
    previous = {n[len(PREFIX + CORE):] for n in base.namelist()
                if n.startswith(PREFIX + CORE) and not n.endswith("/")}
    seen = set()
    with tarfile.open(fileobj=io.BytesIO(changes[PACKAGE]), mode="r:gz") as tgz:
        for item in tgz:
            if item.isdir():
                continue
            require(item.isfile() and item.name.startswith("package/"), "Unexpected TGZ member")
            name = item.name.removeprefix("package/")
            require(name in previous and name not in seen, "Unexpected core path: " + name)
            seen.add(name)
            payload = tgz.extractfile(item).read()
            expected = core[name] if name in core else base.read(PREFIX + CORE + name)
            require(payload == expected == (ROOT / VENDOR / name).read_bytes(), "Core drift: " + name)
    require(seen == previous and set(core) <= seen, "Incomplete Portable core")



def verify_entrypoints(archive):
    def read(name):
        return archive.read(PREFIX + name)

    # The old updater stages its own script. The incoming server launcher
    # must run the cleanup before node resolves the first app dependency.
    exe = read("Update.exe")
    require(sha(exe) == "a716b127f1de4e26ad594b917c410a05d4a9017aa19579e918b8057fab91929c",
            "Standalone updater executable changed")
    for marker in ("setup", "portable-updater.ps1", "powershell.exe", "-File"):
        require(marker.encode("utf-16le") in exe, "Missing updater literal: " + marker)
    native = read("setup/native/DevSpaceUpdaterApp.cs")
    require(b'Path.Combine(_root, "setup", "portable-updater.ps1")' in native
            and b'"-File", script' in native, "Updater backend selection changed")
    require(b'prune-obsolete-modules.cjs' in read("setup/portable-updater.ps1"),
            "Updater cleanup missing")
    require(b'start-devspace.sh' in read("scripts/start-devspace.cmd"), "Bash bridge missing")
    start = read("scripts/start-devspace.sh")
    require(b'CLI_FILE="$ROOT/app/node_modules/@waishnav/devspace/dist/cli.js"' in start
            and b'LOGGED_LAUNCHER="$ROOT/setup/logged-launcher.cjs"' in start
            and b'exec "$NODE_EXE" "$LOGGED_LAUNCHER"' in start
            and b'"$CLI_FILE" serve' in start and read(CORE + "dist/cli.js"), "Server route missing")
    launcher = read("setup/logged-launcher.cjs")
    require(0 <= launcher.find(b'./prune-obsolete-modules.cjs') < launcher.find(b'childProcess.spawn(')
            and b'pruneObsoleteModules' in read("setup/prune-obsolete-modules.cjs"),
            "Server pre-import recovery missing")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", type=Path, required=True, help="Official 1.2.2 ZIP")
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--sync-source", action="store_true",
                        help="Update release checkout manifest after full verification")
    args = parser.parse_args()
    base, output = args.base.resolve(), args.output.resolve()
    require(output.name == "DevSpacePortable-Windows-x64-1.2.3.zip", "Unexpected release filename")
    require(not output.exists() and file_sha(base) == BASE_SHA256, "Existing output or mismatched 1.2.2")
    output.parent.mkdir(parents=True, exist_ok=True)
    partial = output.with_suffix(".zip.partial")
    require(not partial.exists(), "Existing partial output")
    changes = {name: (ROOT / name).read_bytes() for name in FILES}
    core = {name: (ROOT / VENDOR / name).read_bytes() for name in CORE_FILES}
    for name, data in core.items():
        changes[CORE + name] = changes[VENDOR + name] = data
    manifest = json.loads((ROOT / "VERSION-MANIFEST.json").read_bytes())
    require(manifest["displayVersion"] == manifest["runtime"]["devspacePortable"] == "1.2.3"
            and "development" not in manifest and manifest["release"] == output.stem
            and manifest["releaseMetadata"]["stablePromotionBase"] == "1.2.2"
            and manifest["releaseMetadata"].get("updaterRepairAsset") is True, "Not stable 1.2.3")
    for f in ("package.json", "ui-next/package.json"):
        require(json.loads(changes[f])["version"] == "1.2.3", f)
    require(b'PORTABLE_DEV_ITERATION = ""' in changes["setup/portable-manager.cjs"], "Dev marker")
    require(b'PORTABLE_VERSION = "1.2.3"' in changes["setup/portable-manager.cjs"], "Manager version")
    require(b'DEVSPACE_SERVER_VERSION = "1.2.3"' in core["dist/capabilities.js"], "Core version")
    require(b'DEVSPACE_PORTABLE_VERSION="1.2.3"' in changes["scripts/start-devspace.sh"], "Shell version")
    heading = core["dist/ui/assets/runtime-enhancements.js"]
    require(b"DevSpace Portable 1.2.3" in heading and b"1.2.3 dev" not in heading, "UI version")
    try:
        with zipfile.ZipFile(base) as z:
            hashes = inventory(z)
            changes[PACKAGE] = (ROOT / PACKAGE).read_bytes()
            verify_core(z, core, changes)
            integrity = "sha512-" + base64.b64encode(hashlib.sha512(changes[PACKAGE]).digest()).decode()
            for lock in LOCKS:
                data = json.loads(z.read(PREFIX + lock))
                data["packages"]["node_modules/@waishnav/devspace"]["integrity"] = integrity
                changes[lock] = (ROOT / lock).read_bytes()
                require(data == json.loads(changes[lock]), "Unexpected dependency changes: " + lock)
            hashes.update({p: sha(b) for p, b in changes.items()})
            keys = manifest["keyFiles"]
            for key in list(keys):
                rel = key.removesuffix(".sha256")
                if rel in hashes and rel != "VERSION-MANIFEST.json":
                    keys[key] = hashes[rel]
                elif (ROOT / rel).is_file() and rel != "VERSION-MANIFEST.json":
                    keys[key] = file_sha(ROOT / rel)
                else:
                    del keys[key]
            for name in changes:
                keys[name + ".sha256"] = hashes[name]
            keys["ui-next/package-lock.json.sha256"] = file_sha(ROOT / "ui-next/package-lock.json")
            changes["VERSION-MANIFEST.json"] = as_json(manifest)
            hashes["VERSION-MANIFEST.json"] = sha(changes["VERSION-MANIFEST.json"])
            stamp = datetime.fromisoformat(manifest["builtAt"]).timetuple()[:6]
            with zipfile.ZipFile(partial, "x", compression=zipfile.ZIP_DEFLATED, compresslevel=3) as target:
                def write(name, payload):
                    target.writestr(zipfile.ZipInfo(PREFIX + name, stamp), payload,
                                    compress_type=zipfile.ZIP_DEFLATED, compresslevel=3)

                for i, (name, expected) in enumerate(sorted(hashes.items()), 1):
                    data = changes[name] if name in changes else z.read(PREFIX + name)
                    require(sha(data) == expected, "Base or replacement hash mismatch: " + name)
                    write(name, data)
                    if i % 10000 == 0:
                        print("Pack", i, "/", len(hashes), flush=True)
                write("SHA256SUMS.txt", "".join(
                    f"{digest}  {name}\n" for name, digest in sorted(hashes.items())
                ))
        with zipfile.ZipFile(partial) as final:
            verify_entrypoints(final)
            require(inventory(final) == hashes, "Final inventory mismatch")
            for name, digest in hashes.items():
                with final.open(PREFIX + name) as f:
                    require(hashlib.file_digest(f, "sha256").hexdigest() == digest, name)
            with tarfile.open(fileobj=io.BytesIO(final.read(PREFIX + PACKAGE)), mode="r:gz") as tgz:
                for m in tgz:
                    if m.isfile():
                        rel = m.name.removeprefix("package/")
                        require(tgz.extractfile(m).read() == final.read(PREFIX + CORE + rel), rel)
            for key, digest in manifest["keyFiles"].items():
                rel = key.removesuffix(".sha256")
                if rel in hashes:
                    require(hashes[rel] == digest, "Manifest drift: " + rel)
        for name, payload in changes.items():
            if name == "VERSION-MANIFEST.json":
                continue
            require((ROOT / name).read_bytes() == payload, "Release input changed mid-build: " + name)
        if args.sync_source:
            (ROOT / "VERSION-MANIFEST.json").write_bytes(changes["VERSION-MANIFEST.json"])
        (output.parent / "VERSION-MANIFEST.json").write_bytes(changes["VERSION-MANIFEST.json"])
        partial.rename(output)
        print(json.dumps({"zip": str(output), "bytes": output.stat().st_size,
                          "sha256": file_sha(output), "verifiedFiles": len(hashes),
                          "tgzSha256": sha(changes[PACKAGE]), "overrides": sorted(changes)}), flush=True)
    except BaseException:
        partial.unlink(missing_ok=True)
        raise


if __name__ == "__main__":
    main()
