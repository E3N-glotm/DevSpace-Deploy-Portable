"""Build stable 1.2.2 from the pinned public 1.2.1 payload and a clean release checkout."""
from __future__ import annotations

import argparse
import base64
import gzip
import hashlib
import io
import json
import tarfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BASE_SHA256 = "c95905b9d026462833afdb515bd7e98a65a1f691fa92cf57f54ba0b21b5c7ab5"
PREFIX = "DevSpacePortable/"
CORE = "app/node_modules/@waishnav/devspace/"
VENDOR = "vendor/waishnav-devspace/"
PACKAGE = "packages/waishnav-devspace-1.0.7.tgz"
CORE_FILES = (
    "dist/server.js", "dist/transport-reliability.js", "dist/mcp-http-lifecycle.js",
    "dist/capabilities.js", "dist/ui/assets/runtime-enhancements.js",
)
FILES = (
    "package.json", "ui-next/package.json", "README.md", "CHANGELOG.md",
    "docs/releases/HOTFIX-1.2.2.md", "setup/build-stable-1.2.2.py",
    "scripts/prepare-ci-runtime.ps1", "scripts/test-source.ps1", "scripts/start-devspace.sh",
    "setup/portable-manager.cjs", "setup/test-media-receipt-isolated.mjs",
    "setup/test-mcp-http-lifecycle.mjs", "setup/test-native-attachment-wire-receipt.mjs",
    "setup/test-online-updater-contract.mjs", "setup/test-updater-full-consent.ps1",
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


def repack(z, core):
    result = io.BytesIO()
    seen = set()
    with tarfile.open(fileobj=io.BytesIO(z.read(PREFIX + PACKAGE)), mode="r:gz") as src, \
            gzip.GzipFile(fileobj=result, mode="wb", mtime=0, compresslevel=6) as compressed, \
            tarfile.open(fileobj=compressed, mode="w:") as dst:
        for m in src:
            if not m.isfile():
                dst.addfile(m)
                continue
            rel = m.name.removeprefix("package/")
            data = src.extractfile(m).read()
            require(data == z.read(PREFIX + CORE + rel), "Base TGZ/install mismatch: " + rel)
            seen.add(rel)
            data = core.get(rel, data)
            m.size = len(data)
            dst.addfile(m, io.BytesIO(data))
        for rel in sorted(set(core) - seen):
            m = tarfile.TarInfo("package/" + rel)
            m.size, m.mode = len(core[rel]), 0o644
            dst.addfile(m, io.BytesIO(core[rel]))
    return result.getvalue()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", type=Path, required=True, help="Official 1.2.1 ZIP")
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--sync-source", action="store_true",
                        help="Update release checkout manifest and app lock after full verification")
    args = parser.parse_args()
    base, output = args.base.resolve(), args.output.resolve()
    require(output.name == "DevSpacePortable-Windows-x64-1.2.2.zip", "Unexpected release filename")
    require(not output.exists() and file_sha(base) == BASE_SHA256, "Existing output or mismatched 1.2.1")
    output.parent.mkdir(parents=True, exist_ok=True)
    partial = output.with_suffix(".zip.partial")
    require(not partial.exists(), "Existing partial output")
    changes = {name: (ROOT / name).read_bytes() for name in FILES}
    core = {name: (ROOT / VENDOR / name).read_bytes() for name in CORE_FILES}
    for name, data in core.items():
        changes[CORE + name] = changes[VENDOR + name] = data
    manifest = json.loads((ROOT / "VERSION-MANIFEST.json").read_bytes())
    require(manifest["displayVersion"] == manifest["runtime"]["devspacePortable"] == "1.2.2"
            and "development" not in manifest and manifest["release"] == output.stem
            and manifest["releaseMetadata"]["stablePromotionBase"] == "1.2.1"
            and not manifest["releaseMetadata"].get("updaterRepairAsset"), "Not stable 1.2.2")
    for f in ("package.json", "ui-next/package.json"):
        require(json.loads(changes[f])["version"] == "1.2.2", f)
    require(b'PORTABLE_DEV_ITERATION = ""' in changes["setup/portable-manager.cjs"], "Dev marker")
    require(b'PORTABLE_VERSION = "1.2.2"' in changes["setup/portable-manager.cjs"], "Manager version")
    require(b'DEVSPACE_SERVER_VERSION = "1.2.2"' in core["dist/capabilities.js"], "Core version")
    require(b'DEVSPACE_PORTABLE_VERSION="1.2.2"' in changes["scripts/start-devspace.sh"], "Shell version")
    heading = core["dist/ui/assets/runtime-enhancements.js"]
    require(b"DevSpace Portable 1.2.2" in heading and b"1.2.2 dev" not in heading, "UI version")
    try:
        with zipfile.ZipFile(base) as z:
            hashes = inventory(z)
            changes[PACKAGE] = repack(z, core)
            integrity = "sha512-" + base64.b64encode(hashlib.sha512(changes[PACKAGE]).digest()).decode()
            for lock in LOCKS:
                data = json.loads(z.read(PREFIX + lock))
                data["packages"]["node_modules/@waishnav/devspace"]["integrity"] = integrity
                changes[lock] = as_json(data)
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
            with zipfile.ZipFile(partial, "x", compression=zipfile.ZIP_DEFLATED, compresslevel=3) as target:
                for i, (name, expected) in enumerate(sorted(hashes.items()), 1):
                    data = changes[name] if name in changes else z.read(PREFIX + name)
                    require(sha(data) == expected, "Base or replacement hash mismatch: " + name)
                    target.writestr(PREFIX + name, data)
                    if i % 10000 == 0:
                        print("Pack", i, "/", len(hashes), flush=True)
                target.writestr(PREFIX + "SHA256SUMS.txt", "".join(
                    f"{digest}  {name}\n" for name, digest in sorted(hashes.items())
                ))
        with zipfile.ZipFile(partial) as final:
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
        if args.sync_source:
            for name in ("app/package-lock.json", "VERSION-MANIFEST.json"):
                (ROOT / name).write_bytes(changes[name])
        partial.rename(output)
        print(json.dumps({"zip": str(output), "bytes": output.stat().st_size,
                          "sha256": file_sha(output), "verifiedFiles": len(hashes),
                          "tgzSha256": sha(changes[PACKAGE]), "overrides": sorted(changes)}), flush=True)
    except BaseException:
        partial.unlink(missing_ok=True)
        raise


if __name__ == "__main__":
    main()
