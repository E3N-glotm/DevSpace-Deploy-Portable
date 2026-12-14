"""Build a small, independently verifiable updater recovery kit from v1.2.3."""
import hashlib
import json
from pathlib import Path
import sys
import zipfile

VERSION = "1.2.3"
PATHS = ("Update.exe", "setup/portable-updater.ps1", "setup/blockmap-updater.cjs",
         "setup/blockmap-plan.cjs", "setup/prune-obsolete-modules.cjs")
README = """DevSpace Portable 1.2.3 updater repair (optional)
If DevSpace cannot start, try Update.exe in the installed Portable directory first.
Use this kit if the updater itself is broken or to install the new updater before
the first upgrade. No working service, credentials, or network required for repair.

1. Compare the ZIP SHA-256 with the official release checksums. Extract the ZIP
   to a separate directory OUTSIDE the existing Portable installation.
2. Close all updater windows. Run Repair-Updater.cmd. Enter the existing
   Portable directory, check the printed path/version, then confirm with YES.
3. Five updater files are backed up if present, replaced and hash-verified.
   On verified stable 1.2.2, the kit also removes obsolete EMPTY dependency
   directories offline. It never deletes dependency files or overwrites user
   configuration. It does not change the installed application version.
4. Follow the normal Update.exe prompts to download missing blocks and complete
   the upgrade to 1.2.3. Network is required for this step. If updater launch
   fails, run Update.exe manually. Do not overlay a full ZIP on the old tree.
"""
COMMAND = (
    '@echo off\r\n'
    'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Repair-Updater.ps1" -Apply -Launch -ConfirmRepair\r\n'
    'set "result=%ERRORLEVEL%"\r\npause\r\nexit /b %result%\r\n'
)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def build(src, out):
    if out.exists():
        raise FileExistsError(out)
    tmp = out.with_suffix(".zip.partial")
    if tmp.exists():
        raise FileExistsError(tmp)
    try:
        with zipfile.ZipFile(src) as base, zipfile.ZipFile(
            tmp, "x", compression=zipfile.ZIP_DEFLATED, compresslevel=9
        ) as rescue:
            prefix = "DevSpacePortable/"
            identity = json.loads(base.read(prefix + "VERSION-MANIFEST.json"))
            if identity["runtime"]["devspacePortable"] != VERSION or identity["displayVersion"] != VERSION:
                raise ValueError("Expected the stable 1.2.3 ZIP.")
            sums = {name: digest for digest, name in (
                line.split("  ", 1) for line in base.read(prefix + "SHA256SUMS.txt").decode().splitlines()
            )}

            def checked(name):
                data = base.read(prefix + name)
                if sha(data) != sums[name]:
                    raise ValueError("Stable ZIP checksum mismatch: " + name)
                return data

            entries = []
            for name in PATHS:
                data = checked(name)
                entries.append({"path": name, "sha256": sha(data)})
                rescue.writestr("payload/" + name, data)
            manifest = {"formatVersion": 1, "targetUpdater": VERSION, "files": entries}
            rescue.writestr("repair-manifest.json", json.dumps(manifest, indent=2))
            rescue.writestr("Repair-Updater.ps1", checked("setup/repair-updater.ps1"))
            rescue.writestr("Repair-Updater.cmd", COMMAND)
            rescue.writestr("README.txt", README)
        with zipfile.ZipFile(tmp) as kit:
            if kit.testzip() or json.loads(kit.read("repair-manifest.json")) != manifest:
                raise ValueError("Broken updater repair ZIP")
            for entry in entries:
                if sha(kit.read("payload/" + entry["path"])) != entry["sha256"]:
                    raise ValueError("Repair payload checksum mismatch: " + entry["path"])
        tmp.replace(out)
        print("REPAIR", out, out.stat().st_size, sha(out.read_bytes()), flush=True)
    finally:
        tmp.unlink(missing_ok=True)


if __name__ == "__main__":
    build(*map(Path, sys.argv[1:3]))
