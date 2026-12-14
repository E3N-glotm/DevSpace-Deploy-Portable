"""Windows 3.11+ release-only cross-version acceptance test; no global service tasks.

Example: python setup/test-stable-1.2.3-upgrade.py --work E:/.../release-output/v1.2.3-work --case prepare
Then use --case a, b, c (or --case all on a freshly created work directory).
Place the authentic base ZIPs, 1.2.2 ZIP/blockmap under release-output, and the
candidate ZIP/blockmap in work/build.  "prepare" reproduces 1.2.2 from 1.2.0.
Only disposable fixture paths below work/x may be used; never point it at a live
installation. The old updater owns all staging, plan verification and Apply.
Only global manager calls / UI restart are fenced out; the actual production
startup script runs separately under a kill-on-close child job with local config.
"""
import argparse
import ctypes
from ctypes import wintypes as w
import hashlib
import http.client
import http.server
import json
import os
from pathlib import Path
import re
import shutil
import socket
import struct
import subprocess
import threading
import time
import zipfile

HISTORICAL = {
    "1.2.0": "69480b01a42bf9705afde4fd9c79d0267af7be4a76357812838a2544c6f1501a",
    "1.2.1": "c95905b9d026462833afdb515bd7e98a65a1f691fa92cf57f54ba0b21b5c7ab5",
    "1.2.2": "dbb2a9833a911b3a3b67fe958c98618bbed67b71a800e631f9801090a75a0fbf",
}
PACK_122 = "59ae733be4c626970a4beaf5508df6502c1dc4749f4a9798950438e22fa769a0"
PREFIX = "DevSpacePortable/"
PRODUCT = "DevSpacePortable-Windows-x64-"
SHADOW = "app/node_modules/@earendil-works/pi-coding-agent/node_modules/cross-spawn"
STAGES = {"prepare": ("c", "1.2.0", "1.2.2"), "a": ("a", "1.2.0", "1.2.3"),
          "b": ("b", "1.2.1", "1.2.3"), "c": ("c", "1.2.2", "1.2.3")}


def check(ok, message):
    if not ok:
        raise RuntimeError(message)


def read(path):
    return json.loads(path.read_text("utf-8-sig"))


def sha(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def invoke(argv, env, cwd, payload=None, timeout=360):
    proc = subprocess.run(list(map(str, argv)), cwd=cwd, input=payload, env=env,
                          capture_output=True, timeout=timeout, creationflags=subprocess.CREATE_NO_WINDOW)
    check(not proc.returncode, f"{Path(argv[0]).name} failed: " + proc.stderr.decode("utf8", "replace")[-1500:])
    return proc.stdout.decode("utf-8-sig", "replace")


def sandbox(base, test):
    # Do not inherit auth, MCP state, local proxy or production-specific paths.
    env = {k: v for k, v in os.environ.items() if k.upper() in {
        "SYSTEMROOT", "WINDIR", "SYSTEMDRIVE", "COMSPEC", "PATHEXT", "PROCESSOR_ARCHITECTURE",
        "NUMBER_OF_PROCESSORS", "OS", "PROGRAMFILES", "PROGRAMFILES(X86)", "PROGRAMW6432",
        "USERNAME", "USERDOMAIN", "COMPUTERNAME", "ALLUSERSPROFILE", "PROGRAMDATA",
    }}
    home, temp = test / "home", test / "temp"
    for p in (home, temp, home/"Local", home/"Roaming", base/"data/config", base/"data/state",
              base/"data/run", base/"logs"):
        p.mkdir(parents=True, exist_ok=True)
    sys32 = Path(os.environ["SystemRoot"]) / "System32"
    env.update(PATH=os.pathsep.join(map(str, [base/"runtime/node", base/"runtime/git/cmd", sys32,
                                              sys32/"WindowsPowerShell/v1.0", Path(os.environ["SystemRoot"]), sys32/"wbem"])),
               TEMP=str(temp), TMP=str(temp), HOME=str(home), USERPROFILE=str(home),
               APPDATA=str(home/"Roaming"), LOCALAPPDATA=str(home/"Local"),
               DEVSPACE_PORTABLE_ROOT=str(base), DEVSPACE_PORTABLE_CONFIG_DIR=str(base/"data/config"),
               DEVSPACE_PORTABLE_STATE_DIR=str(base/"data/state"), DEVSPACE_PORTABLE_RUN_DIR=str(base/"data/run"),
               DEVSPACE_CONFIG_DIR=str(base/"data/config"), DEVSPACE_PID_FILE=str(base/"data/run/devspace.pid"),
               DEVSPACE_COMPUTER_USE="0", DEVSPACE_SUBAGENTS="0", DEVSPACE_HOOKS="0",
               DEVSPACE_ARTIFACTS="0", DEVSPACE_MEMORIES="0", NO_PROXY="localhost,127.0.0.1")
    return env


def extract(file, base):
    with zipfile.ZipFile(file) as z:
        base.mkdir(parents=True, exist_ok=False)
        for entry in z.infolist():
            name = entry.filename.removeprefix(PREFIX)
            check(entry.filename.startswith(PREFIX) and not name.startswith("/") and ":" not in name
                  and "\\" not in name and ".." not in name.split("/"), "unsafe archive entry")
            dest = base/name
            if entry.is_dir():
                dest.mkdir(exist_ok=True, parents=True)
                continue
            dest.parent.mkdir(exist_ok=True, parents=True)
            with z.open(entry) as src, dest.open("xb") as out:
                shutil.copyfileobj(src, out)


def verify(base, file, verify_all):
    with zipfile.ZipFile(file) as z:
        raw = z.read(PREFIX+"SHA256SUMS.txt")
        check((base/"SHA256SUMS.txt").read_bytes() == raw, "checksum inventory mismatch")
        sums = {n: h for h, n in (s.split("  ", 1) for s in raw.decode("utf-8-sig").splitlines())}
        paths = sums if verify_all else ["Update.exe", "setup/portable-updater.ps1", "setup/blockmap-updater.cjs",
                                         "setup/blockmap-plan.cjs", "setup/portable-manager.cjs", "runtime/node/node.exe",
                                         "scripts/start-devspace.sh", "setup/logged-launcher.cjs", "VERSION-MANIFEST.json"]
        for n in paths:
            check(sha(base/n) == sums[n], "file verification failed: "+n)
    return len(paths) + 1


class Ranges(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    def log_message(self, *args):
        pass

    def do_GET(self):
        m = re.fullmatch(r"bytes=(\d+)-(\d+)", self.headers.get("Range", ""))
        if self.path != "/asset" or not m:
            self.send_error(416)
            return
        lo, hi = map(int, m.groups())
        total = self.server.asset.stat().st_size
        if not 0 <= lo <= hi < total:
            self.send_error(416)
            return
        size = hi-lo+1
        self.send_response(206)
        self.send_header("Content-Range", f"bytes {lo}-{hi}/{total}")
        self.send_header("Content-Length", str(size))
        self.end_headers()
        with self.server.asset.open("rb") as f:
            f.seek(lo)
            try:
                while size:
                    b = f.read(min(size, 1 << 20))
                    if not b:
                        raise IOError("incomplete blockmap")
                    self.wfile.write(b)
                    size -= len(b)
            except ConnectionError:
                pass


def stage(base, env, test, pack, version, target):
    # Run the historical staging function with a local authenticated fixture URL,
    # rather than a mocked plan or a modern updater installed over the old one.
    with pack.open("rb") as f:
        magic, size, _ = struct.unpack("<8sQQ", f.read(24))
        check(magic == b"DSPBLK2\n" and 0 < size < 128 << 20, "not a blockmap")
        header = hashlib.sha256(f.read(size)).hexdigest()
    digest = sha(pack)
    if target == "1.2.2":
        check(digest == PACK_122, "unexpected negative-control blockmap")
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Ranges)
    server.asset = pack
    threading.Thread(target=server.serve_forever, daemon=True).start()
    backend = (base/"setup/portable-updater.ps1").read_text("utf-8-sig")
    guard = str(base).replace("'", "''")
    a = backend.index("function Invoke-Manager(")
    b = backend.index("\nfunction Get-ProcessImagePath", a)
    backend = backend[:a] + """function Invoke-Manager([string]$Command, [switch]$IgnoreFailure) {
    if ($Root -ne '""" + guard + """') { throw 'fixture root mismatch' }
    if ($Command -notin @('stop','install-tasks','start','start-local')) { throw 'unexpected command' }
    Write-UpdateLog ("ISOLATED: global manager not invoked: " + $Command)
    return 'isolated service fixture'
}
""" + backend[b:]
    ui = 'Start-Process -FilePath (Join-Path $Root "DevSpace-Portable.exe") -WorkingDirectory $Root'
    check(backend.count(ui) == 2, "legacy UI seam changed")
    backend = backend.replace(ui, 'Write-UpdateLog "ISOLATED: UI restart suppressed"')
    entry = '    Assert-Version $CurrentVersion "CurrentVersion"'
    check(backend.count(entry) == 1, "unexpected updater entry")
    fixture = {"version": target, "manifest": {"asset": {"size": 0}}, "release": {"html_url": "http://127.0.0.1/"},
               "blockmap": {"asset": {"browser_download_url": f"http://127.0.0.1:{server.server_port}/asset"},
                            "manifest": {"name": pack.name, "size": pack.stat().st_size, "headerCompressedSize": size,
                                         "headerSha256": header, "sha256": digest}}}
    body = """
    if ($Action -eq "Stage") {
        $fixture = 'FIXTURE_JSON' | ConvertFrom-Json
        function Get-WindowsInternetProxyState { return @{proxyEnabled=$false} }
        Write-JsonResult (Stage-BlockmapUpdate $fixture $fixture.blockmap)
        exit 0
    }
""".replace("FIXTURE_JSON", json.dumps(fixture))
    script = test/"stage-fixture.ps1"
    script.write_text(backend.replace(entry, entry+body), "utf-8-sig", newline="\n")
    try:
        out = invoke(["powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
                      "-File", script, "-Action", "Stage", "-Root", base, "-CurrentVersion", version], env, base)
        result = json.loads(out.strip().splitlines()[-1])
    finally:
        server.shutdown()
        server.server_close()
    path = Path(result["stagingPath"])
    check(path.parent.resolve() == base/".update-staging", "bad stage path")
    info = read(path/"stage-info.json")
    check(info["currentVersion"] == version and info["targetVersion"] == target
          and info["updateMode"] == "blockmap" and info["payloadMode"] == "changed-files"
          and info["reusedBytes"] > 0 and 0 < info["downloadedBytes"] < pack.stat().st_size, "delta path not used")
    check(sha(script) == sha(path/"portable-updater.ps1"), "unexpected Apply backend")
    plan = read(path/"blockmap-plan.json")
    stage_stats = {k: info.get(k) for k in ("changedFileCount", "downloadedBytes", "reusedBytes", "rangeRequestGroups", "cacheHits")}
    stage_stats.update(deleted=len(plan["deletedFiles"]), blockmap=digest)
    print("STAGED", version, target, stage_stats, flush=True)
    return path, stage_stats


class ScopedTree:
    """A child job established BEFORE invoking any fixture binary. No PID sweep."""
    def __init__(self, cmd, cwd, env, log):
        import sys
        kernel = self.k = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel.CreateJobObjectW.restype = w.HANDLE
        kernel.CreateJobObjectW.argtypes = [w.LPVOID, w.LPCWSTR]
        kernel.SetInformationJobObject.argtypes = [w.HANDLE, ctypes.c_int, w.LPVOID, w.DWORD]
        kernel.AssignProcessToJobObject.argtypes = [w.HANDLE, w.HANDLE]
        kernel.CloseHandle.argtypes = [w.HANDLE]
        self.job = kernel.CreateJobObjectW(None, None)
        check(self.job, "could not create test job")
        info = ctypes.create_string_buffer(144 if ctypes.sizeof(w.HANDLE) == 8 else 112)
        struct.pack_into("<I", info, 16, 0x2000)  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        self.p = None
        try:
            check(kernel.SetInformationJobObject(self.job, 9, info, len(info)), "could not fence test child")
            wrapper = ("import sys,subprocess;assert sys.stdin.buffer.read(1)==b'!';"
                       "si=subprocess.STARTUPINFO();si.dwFlags|=subprocess.STARTF_USESHOWWINDOW;si.wShowWindow=0;"
                       "sys.exit(subprocess.call(sys.argv[1:],startupinfo=si,creationflags=subprocess.CREATE_NO_WINDOW))")
            with log.open("ab") as out:
                self.p = subprocess.Popen([sys.executable, "-I", "-c", wrapper, *map(str, cmd)], env=env,
                                          cwd=cwd, stdin=subprocess.PIPE, stdout=out, stderr=out,
                                          creationflags=subprocess.CREATE_NO_WINDOW)
            check(kernel.AssignProcessToJobObject(self.job, w.HANDLE(int(self.p._handle))), "child not fenced")
            self.p.stdin.write(b"!")
            self.p.stdin.close()
        except BaseException:
            self.close()
            raise

    def close(self):
        if self.p is not None and not self.p.stdin.closed:
            self.p.stdin.close()
        self.k.CloseHandle(self.job)
        if self.p is not None:
            self.p.wait(timeout=15)


def apply(base, env, test, path, target):
    resultfile = base/"data/state/update-result.json"
    if resultfile.exists():
        resultfile.replace(test/"previous-result.json")
    cmd = [base/"Update.exe", "--resume-staged", path, "--parent-ui", "0"]
    job = ScopedTree(cmd, base, env, test/"controller.log")
    try:
        end = time.monotonic() + 540
        while time.monotonic() < end:
            if resultfile.is_file():
                try:
                    result = read(resultfile)
                except (ValueError, OSError):
                    time.sleep(0.2)
                    continue
                check(result.get("success") and result.get("version") == target
                      and result.get("updateMode") == "blockmap", "transaction failed: " + str(result)[:1000])
                check(read(base/"VERSION-MANIFEST.json")["displayVersion"] == target, "wrong installed version")
                time.sleep(3)
                print("APPLIED", target, "via historical Update.exe / PowerShell", flush=True)
                return
            if job.p.poll() not in [None, 0]:
                raise RuntimeError("Update.exe failed before handoff")
            time.sleep(.35)
        raise TimeoutError("no update-result.json; inspect isolated logs/update.log")
    finally:
        job.close()


def configure(base, env):
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    obj = {"localOnly": True, "tunnelProvider": "ngrok", "publicBaseUrl": "", "port": port,
           "allowedRoots": [str(base/"setup")], "permissions": {"profile": "workspace"},
           "features": {"computerUse": False, "memories": False, "hooks": False}}
    invoke([base/"runtime/node/node.exe", base/"setup/portable-manager.cjs", "configure", "--ascii-json"],
           env, base, json.dumps(obj).encode())
    cfg = read(base/"data/config/config.json")
    check(cfg["host"] == "127.0.0.1" and cfg["port"] == port, "not a loopback fixture")
    return port


def check_http(port):
    got = {}
    for endpoint in ["/healthz", "/.well-known/oauth-authorization-server",
                     "/.well-known/oauth-protected-resource/mcp", "/mcp"]:
        c = http.client.HTTPConnection("127.0.0.1", port, timeout=2)
        try:
            c.request("GET", endpoint)
            r = c.getresponse()
            got[endpoint] = r.status
            body = r.read()
            check(r.status == (401 if endpoint == "/mcp" else 200), f"{endpoint}: {r.status}")
            if endpoint == "/.well-known/oauth-authorization-server":
                check(json.loads(body)["issuer"].rstrip("/") == f"http://127.0.0.1:{port}", "wrong OAuth issuer")
        finally:
            c.close()
    return got


def startup(base, env, test, port, negative):
    service_log = base/"logs/devspace.log"
    start = service_log.stat().st_size if service_log.exists() else 0
    job = ScopedTree([base/"runtime/git/bin/bash.exe", "--noprofile", "--norc", "./scripts/start-devspace.sh"],
                     base, env, test/"startup.log")
    try:
        end = time.monotonic() + 55
        while time.monotonic() < end:
            if job.p.poll() is not None:
                body = service_log.read_bytes()[start:].decode("utf8", "replace") if service_log.exists() else ""
                check(negative and job.p.returncode != 0 and "ERR_MODULE_NOT_FOUND" in body
                      and "cross-spawn/index.js" in body.replace("\\", "/")
                      and "child-process.js" in body,
                      f"unexpected launcher exit: {job.p.returncode} ({body[-900:]})")
                print("NEGATIVE_CONTROL: historical launch failed exactly at nested cross-spawn", flush=True)
                return {"expectedError": "ERR_MODULE_NOT_FOUND", "nested": "cross-spawn/index.js"}
            try:
                stats = check_http(port)
            except (OSError, http.client.HTTPException):
                time.sleep(.35)
                continue
            check(not negative, "negative control unexpectedly healthy")
            check((base/"data/run/devspace.pid").exists(), "launcher did not record PID")
            print("STARTUP PASS", stats, flush=True)
            return stats
        raise TimeoutError("no service response")
    finally:
        job.close()


def obsolete(base, previous, current):
    nested = "node_modules/@earendil-works/pi-coding-agent/node_modules/"
    def names(file):
        with zipfile.ZipFile(file) as z:
            packages = json.loads(z.read(PREFIX+"app/node_modules/.package-lock.json"))["packages"]
            return {n for n in packages if n.startswith(nested)}
    keys = names(previous) - names(current)
    check(len(keys) == 19 and nested+"cross-spawn" in keys, "different dependency migration")
    return sorted(n for n in keys if (base/"app"/n).exists())


def gate(work, case):
    label, old, target = STAGES[case]
    base, test = work/"x"/label, work/"x"/("prepare" if case=="prepare" else "test-"+case)
    folder = work.parent if case == "prepare" else work/"build"
    pack = folder/(PRODUCT+target+".blockmap")
    new_zip = folder/(PRODUCT+target+".zip")
    old_zip = work.parent/(PRODUCT+old+".zip")
    original = work.parent/(PRODUCT+"1.2.0.zip")
    check(sha(old_zip) == HISTORICAL[old], "wrong base archive")
    if target == "1.2.2":
        check(sha(new_zip) == HISTORICAL[target], "wrong control archive")
    check(base.resolve() == base and test.resolve() == test and not (base/".git").exists(), "not an isolated fixture")
    if not base.exists() and case != "c":
        extract(old_zip, base)
    check(read(base/"VERSION-MANIFEST.json")["displayVersion"] == old, "wrong base version")
    verify(base, old_zip, False)
    if case == "c":
        check(read(work/"x/prepare/receipt.json")["startup"]["expectedError"] == "ERR_MODULE_NOT_FOUND",
              "must reproduce first")
        # The affected package still contains empty lib/util directories.
        check((base/SHADOW).is_dir() and not any(p.is_file() for p in (base/SHADOW).rglob("*")),
              "no actual empty package tree to recover")
    env = sandbox(base, test)
    sentinel = base/"data/do-not-overwrite.txt"
    if case != "c":
        sentinel.write_bytes(os.urandom(48))
        port = configure(base, env)
    else:
        port = read(base/"data/config/config.json")["port"]
    durable = [sentinel, base/"data/config/config.json", base/"data/config/auth.json"]
    preserved = [sha(p) for p in durable]
    print("BEGIN", old, "=>", target, "case", case, flush=True)
    path, stats = stage(base, env, test, pack, old, target)
    apply(base, env, test, path, target)
    check([sha(p) for p in durable] == preserved, "config/auth/data changed")
    before = obsolete(base, original, new_zip)
    http = startup(base, env, test, port, case == "prepare")
    after = obsolete(base, original, new_zip)
    if case == "prepare":
        check(len(after) == 19, "old updater did not reproduce full residue")
    else:
        check(not after, "obsolete dependency directories remain: "+str(after))
    verified = verify(base, new_zip, True)
    check([sha(p) for p in durable] == preserved, "config/auth/data changed on startup")
    receipt = dict(case=case, old=old, target=target, startup=http, stage=stats, sha256=sha(new_zip),
                   oldResidue=len(before), finalResidue=len(after), filesVerified=verified,
                   configAuthAndSentinelUnchanged=True, hostTasksOrTunnelsInstalled=False)
    (test/"receipt.json").write_text(json.dumps(receipt, indent=2), "utf8")
    print("GATE PASS", json.dumps(receipt), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--work", type=Path, required=True)
    parser.add_argument("--case", required=True, choices=[*STAGES, "all"])
    opts = parser.parse_args()
    work = opts.work.resolve()
    check(os.name == "nt" and work.parent.name == "release-output" and work.name == "v1.2.3-work",
          "Windows isolated release-output/v1.2.3-work required")
    for case in STAGES if opts.case == "all" else [opts.case]:
        gate(work, case)
