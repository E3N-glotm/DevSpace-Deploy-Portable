"""Isolated updater repair + legacy launcher regression. No services/GUI/network."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
PATHS = ("Update.exe", "setup/portable-updater.ps1", "setup/blockmap-updater.cjs",
         "setup/blockmap-plan.cjs", "setup/prune-obsolete-modules.cjs")
PI = "app/node_modules/@earendil-works/pi-coding-agent"
SHADOW = PI + "/node_modules/cross-spawn"
CHILD = PI + "/dist/utils/child-process.js"


def write(file, data):
    file.parent.mkdir(exist_ok=True, parents=True)
    file.write_bytes(data)


def run(argv, *, failure=False):
    proc = subprocess.run(list(map(str, argv)), capture_output=True, timeout=50)
    assert (proc.returncode != 0) == failure, (proc.stdout[-800:], proc.stderr[-1200:])
    return proc.stderr if failure else proc.stdout


def fixture_kit(temp):
    identity = {"displayVersion": "1.2.3", "runtime": {"devspacePortable": "1.2.3"}}
    files = {"VERSION-MANIFEST.json": json.dumps(identity).encode(), "Update.exe": b"test only"}
    for name in (*PATHS[1:], "setup/repair-updater.ps1"):
        files[name] = (ROOT / name).read_bytes()
    files["SHA256SUMS.txt"] = "".join(
        hashlib.sha256(data).hexdigest() + "  " + name + "\n" for name, data in files.items()
    ).encode()
    with ZipFile(temp / "mock.zip", "w") as z:
        for name, data in files.items():
            z.writestr("DevSpacePortable/" + name, data)
    out = temp / "repair.zip"
    run([sys.executable, ROOT / "setup/build-updater-repair.py", temp / "mock.zip", out])
    return out


def exercise(temp, base_zip, kit_zip):
    root, kit = temp / "Portable Dev", temp / "Recovery Kit"
    with ZipFile(kit_zip or fixture_kit(temp)) as z:
        z.extractall(kit)
    script = kit / "Repair-Updater.ps1"
    command = ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass",
               "-File", script, "-Root", root]
    node = root / "runtime/node/node.exe"
    if base_zip:
        # Pin the released historical payload before executing its runtime.
        with base_zip.open("rb") as src:
            digest = hashlib.sha256()
            for block in iter(lambda: src.read(1 << 20), b""):
                digest.update(block)
        assert digest.hexdigest() == "dbb2a9833a911b3a3b67fe958c98618bbed67b71a800e631f9801090a75a0fbf"
        with ZipFile(base_zip) as z:
            for name in (*PATHS[:-1], "VERSION-MANIFEST.json", "runtime/node/node.exe",
                         "DevSpace-Portable.exe", "setup/portable-manager.cjs",
                         "app/node_modules/.package-lock.json", PI + "/package.json", CHILD):
                write(root / name, z.read("DevSpacePortable/" + name))
            for dep in ("cross-spawn", "which", "path-key", "isexe", "shebang-command", "shebang-regex"):
                prefix = "DevSpacePortable/app/node_modules/" + dep + "/"
                for name in z.namelist():
                    if name.startswith(prefix) and not name.endswith("/"):
                        write(root / name[len("DevSpacePortable/"):], z.read(name))
    else:
        for name in PATHS[:-1]:
            write(root / name, ("old " + name).encode())
        installed = ROOT / "runtime/node/node.exe"
        if not installed.exists():
            installed = Path(shutil.which("node.exe") or "missing-node.exe")
        node.parent.mkdir(parents=True)
        shutil.copy2(installed, node)
        write(root / "VERSION-MANIFEST.json", b'{"runtime":{"devspacePortable":"1.2.0"}}')
        write(root / "app/node_modules/.package-lock.json", b'{"packages":{"node_modules/cross-spawn":{}}}')
        write(root / "app/node_modules/cross-spawn/index.js", b"module.exports = () => 0;")
        write(root / PI / "package.json", b'{"type":"module"}')
        write(root / CHILD, b'import crossSpawn from "cross-spawn";')
    write(root / "data/config/config.json", b'{"fixture":true}')
    write(root / "data/state/test.db", b"preserve")
    old = {name: (root / name).read_bytes() for name in PATHS[:-1]}
    lives = {name: (root / name).read_bytes() for name in (
        "VERSION-MANIFEST.json", "data/config/config.json", "data/state/test.db",
        "app/node_modules/.package-lock.json", "app/node_modules/cross-spawn/index.js")}
    shadow = root / SHADOW
    shadow.mkdir(parents=True)
    err = run([node, root / CHILD], failure=True)
    assert b"ERR_MODULE_NOT_FOUND" in err and b"cross-spawn" in err
    dry = json.loads(run(command))
    assert not dry["applied"] and dry["offlineRecoveryEligible"] == bool(base_zip)
    assert shadow.exists() and not (root / "data/update-repair").exists()
    helper = kit / "payload" / PATHS[-1]
    original = helper.read_bytes()
    helper.write_bytes(original + b"tampered")
    run([*command, "-Apply"], failure=True)
    assert not (root / "data/update-repair").exists()
    assert all((root / name).read_bytes() == data for name, data in old.items())
    helper.write_bytes(original)
    result = json.loads(run([*command, "-Apply"]))
    assert result["applied"] and result["verified"] and result["files"] == list(PATHS)
    assert all((root / name).read_bytes() == (kit / "payload" / name).read_bytes() for name in PATHS)
    assert all((Path(result["backup"]) / name).read_bytes() == data for name, data in old.items())
    if base_zip:
        assert result["offlineRecovery"]["removed"] >= 1, result
        assert not shadow.exists()
        run([node, root / CHILD])
        (root / "Update.exe").unlink()
        manager = root / "setup/portable-manager.cjs"
        official = manager.read_bytes()
        manager.write_bytes(b"not official")
        run([*command, "-Apply"], failure=True)
        assert not (root / "Update.exe").exists()
        manager.write_bytes(official)
        assert json.loads(run([*command, "-Apply"]))["applied"]
        assert (root / "Update.exe").read_bytes() == (kit / "payload/Update.exe").read_bytes()
        shadow.mkdir(parents=True)
    # Simulate the first run under an old Apply, without starting a server.
    launcher = root / "setup/logged-launcher.cjs"
    shutil.copy2(ROOT / "setup/logged-launcher.cjs", launcher)
    cli, log = root / "cli.js", root / "server-test.log"
    write(cli, ('import("./' + CHILD + '").then(()=>console.log("IMPORT_OK"));').encode())
    launch = [node, launcher, log, node, cli, "serve"]
    run(launch)
    run(launch)
    assert not shadow.exists() and log.read_bytes().count(b"IMPORT_OK") == 2
    write(shadow / "local.txt", b"preserve")
    run(launch, failure=True)
    assert (shadow / "local.txt").read_bytes() == b"preserve"
    assert b"DEPENDENCY_SHADOW" in log.read_bytes()
    assert all((root / name).read_bytes() == data for name, data in lives.items())
    print("PASS: repair dry-run, tamper rejection, verified backup, old launch, idempotency, drift protection",
          "+ published 1.2.2 offline recovery" if base_zip else "")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--base-zip", type=Path)
    parser.add_argument("--kit", type=Path)
    args = parser.parse_args()
    cache = ROOT / ".test-cache"
    cache.mkdir(exist_ok=True)
    with TemporaryDirectory(prefix="repair-", dir=cache) as home:
        exercise(Path(home), args.base_zip, args.kit)
