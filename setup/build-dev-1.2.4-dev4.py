"""Build a local-only DevSpace Portable 1.2.4 dev4 from the verified dev3 ZIP."""
from __future__ import annotations

import argparse
import base64
import hashlib
import io
import gzip
import json
import shutil
import tarfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BASE_SHA256 = "86c7bcc789c23a9e3858f3d8b5f79ba418a521754adb5a17cd7500ca81b128ea"
PREFIX = "DevSpacePortable/"
CORE = "app/node_modules/@waishnav/devspace/"
PACKAGE = "packages/waishnav-devspace-1.0.7.tgz"
CORE_FILES = (
    "dist/ui/assets/runtime-enhancements.js",
    "dist/model-worker-runtime.js",
    "dist/opencode-headers.cjs",
)
SOURCE_FILES = (
    "setup/build-dev-1.2.4-dev4.py", "setup/portable-manager.cjs",
    "ui-next/electron/model-providers.cjs", "ui-next/tests/model-providers.test.cjs",
    "vendor/waishnav-devspace/test/model-worker-runtime.test.mjs",
    "scripts/start-devspace.sh", "docs/releases/DEV-1.2.4-dev4.md", "README.md",
)

def sha(data):
    return hashlib.sha256(data).hexdigest()

def file_sha(path):
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()

def json_bytes(value):
    return (json.dumps(value, indent=2, ensure_ascii=False) + "\n").encode("utf-8")

def checksums(data):
    return dict((name, digest) for digest, name in (line.split("  ", 1) for line in data.decode().splitlines() if line))

def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--base", type=Path, required=True)
    p.add_argument("--output", type=Path, required=True)
    args = p.parse_args()
    base, output = args.base.resolve(), args.output.resolve()
    if base == output or output.exists() or file_sha(base) != BASE_SHA256:
        raise SystemExit("Base hash mismatch or output already exists; refusing to write.")
    output.parent.mkdir(parents=True, exist_ok=True)
    partial = output.with_suffix(".zip.partial")
    if partial.exists():
        raise SystemExit("Existing partial output; refusing to overwrite.")
    changes = {name: (ROOT / name).read_bytes() for name in SOURCE_FILES}
    core = {name: (ROOT / "vendor/waishnav-devspace" / name).read_bytes() for name in CORE_FILES}
    changes.update({CORE + name: data for name, data in core.items()})
    try:
        with zipfile.ZipFile(base) as archive:
            files = [i.filename.removeprefix(PREFIX) for i in archive.infolist() if not i.is_dir()]
            old = checksums(archive.read(PREFIX + "SHA256SUMS.txt"))
            if len(set(files)) != len(files) or set(files) != set(old) | {"SHA256SUMS.txt"}:
                raise ValueError("Unexpected base member/checksum layout.")
            payload = io.BytesIO()
            seen = set()
            with tarfile.open(fileobj=io.BytesIO(archive.read(PREFIX + PACKAGE)), mode="r:gz") as src:
                with gzip.GzipFile(fileobj=payload, mode="wb", compresslevel=6, mtime=0) as compressed, tarfile.open(fileobj=compressed, mode="w") as dst:
                    for member in src:
                        if not member.isfile():
                            dst.addfile(member)
                            continue
                        data = src.extractfile(member).read()
                        name = member.name.removeprefix("package/")
                        if name in core:
                            if data != archive.read(PREFIX + CORE + name):
                                raise ValueError(f"Inconsistent original runtime file: {name}")
                            data = core[name]
                        seen.add(name)
                        member.size = len(data)
                        dst.addfile(member, io.BytesIO(data))
                    for name in sorted(set(core) - seen):
                        member = tarfile.TarInfo("package/" + name)
                        member.size, member.mode = len(core[name]), 0o644
                        dst.addfile(member, io.BytesIO(core[name]))
            if set(core)-seen-{"dist/opencode-headers.cjs"}:
                raise ValueError("Expected core runtime files absent from the official tarball.")
            changes[PACKAGE] = payload.getvalue()
            integrity = "sha512-" + base64.b64encode(hashlib.sha512(changes[PACKAGE]).digest()).decode()
            for lock in ("app/package-lock.json", "app/node_modules/.package-lock.json"):
                if lock in old:
                    data = json.loads(archive.read(PREFIX + lock))
                    data["packages"]["node_modules/@waishnav/devspace"]["integrity"] = integrity
                    changes[lock] = json_bytes(data)
            manifest = json.loads((ROOT / "VERSION-MANIFEST.json").read_bytes())
            if manifest["displayVersion"] != "1.2.4 dev4" or manifest["development"]["label"] != "dev4":
                raise ValueError("Preview manifest does not match the packaging input.")
            for name, data in changes.items():
                manifest.setdefault("keyFiles", {})[name + ".sha256"] = sha(data)
            changes["VERSION-MANIFEST.json"] = json_bytes(manifest)
            hashes = old | {name: sha(data) for name, data in changes.items()}
            for key, expected in manifest.get("keyFiles", {}).items():
                name = key.removesuffix(".sha256")
                if name in hashes and hashes[name] != expected:
                    raise ValueError(f"Manifest and packaged member disagree: {name}")
            with zipfile.ZipFile(partial, "x", compression=zipfile.ZIP_DEFLATED, compresslevel=3, strict_timestamps=False) as target:
                for name, expected in sorted(hashes.items()):
                    if name in changes:
                        target.writestr(PREFIX + name, changes[name])
                        continue
                    info = archive.getinfo(PREFIX + name)
                    with archive.open(info) as source, target.open(PREFIX + name, "w", force_zip64=info.file_size >= 2**31) as dest:
                        shutil.copyfileobj(source, dest, 1024 * 1024)
                target.writestr(PREFIX + "SHA256SUMS.txt", "".join(f"{value}  {name}\n" for name, value in sorted(hashes.items())))
        with zipfile.ZipFile(partial) as z:
            if len(z.namelist()) != len(hashes) + 1:
                raise ValueError("Packaged entry count mismatch.")
            for name, expected in hashes.items():
                with z.open(PREFIX + name) as f:
                    if hashlib.file_digest(f, "sha256").hexdigest() != expected:
                        raise ValueError(f"Packaged hash mismatch: {name}")
        partial.rename(output)
        print(json.dumps({"output": str(output), "bytes": output.stat().st_size,
                          "sha256": file_sha(output), "verified_entries": len(hashes),
                          "changed_paths": sorted(changes)}, ensure_ascii=False), flush=True)
    except BaseException:
        partial.unlink(missing_ok=True)
        raise

if __name__ == "__main__":
    main()
