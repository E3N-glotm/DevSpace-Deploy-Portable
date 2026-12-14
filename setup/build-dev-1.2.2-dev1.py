"""Build the v1.2.2-dev1 manual-install preview from the published v1.2.1 ZIP."""
from __future__ import annotations

import argparse
import base64
import hashlib
import io
import json
import shutil
import tarfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BASE_SHA256 = "c95905b9d026462833afdb515bd7e98a65a1f691fa92cf57f54ba0b21b5c7ab5"
PREFIX = "DevSpacePortable/"
CORE = "app/node_modules/@waishnav/devspace/"
PACKAGE = "packages/waishnav-devspace-1.0.7.tgz"
CORE_FILES = ("dist/server.js", "dist/transport-reliability.js", "dist/mcp-http-lifecycle.js",
              "dist/capabilities.js", "dist/ui/assets/runtime-enhancements.js")
SOURCE_FILES = (
    "setup/build-dev-1.2.2-dev1.py", "setup/test-media-receipt-isolated.mjs",
    "setup/test-mcp-http-lifecycle.mjs", "setup/test-native-attachment-wire-receipt.mjs",
    "docs/releases/DEV-1.2.2-dev1.md", "package.json",
    "setup/portable-manager.cjs", "scripts/start-devspace.sh",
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
    # The preview also carries audited source copies for its isolated tests.
    changes.update({"vendor/waishnav-devspace/" + name: data for name, data in core.items()})
    try:
        with zipfile.ZipFile(base) as archive:
            files = [i.filename.removeprefix(PREFIX) for i in archive.infolist() if not i.is_dir()]
            old = checksums(archive.read(PREFIX + "SHA256SUMS.txt"))
            if len(set(files)) != len(files) or set(files) != set(old) | {"SHA256SUMS.txt"}:
                raise ValueError("Unexpected base member/checksum layout.")
            payload = io.BytesIO()
            seen = set()
            with tarfile.open(fileobj=io.BytesIO(archive.read(PREFIX + PACKAGE)), mode="r:gz") as src:
                with tarfile.open(fileobj=payload, mode="w:gz", compresslevel=6) as dst:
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
            changes[PACKAGE] = payload.getvalue()
            integrity = "sha512-" + base64.b64encode(hashlib.sha512(changes[PACKAGE]).digest()).decode()
            for lock in ("app/package-lock.json", "app/node_modules/.package-lock.json"):
                if lock in old:
                    data = json.loads(archive.read(PREFIX + lock))
                    data["packages"]["node_modules/@waishnav/devspace"]["integrity"] = integrity
                    changes[lock] = json_bytes(data)
            manifest = json.loads((ROOT / "VERSION-MANIFEST.json").read_bytes())
            if manifest["displayVersion"] != "1.2.2 dev1" or manifest["development"]["label"] != "dev1":
                raise ValueError("Preview manifest does not match the packaging input.")
            for name, data in changes.items():
                manifest.setdefault("keyFiles", {})[name + ".sha256"] = sha(data)
            for name, data in core.items():
                manifest["keyFiles"]["vendor/waishnav-devspace/" + name + ".sha256"] = sha(data)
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
