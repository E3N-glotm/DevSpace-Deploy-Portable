"""Real historical payload gate. Service-global effects are isolated, not executed."""
from pathlib import Path
import concurrent.futures,hashlib,http.server,json,os,shutil,struct,subprocess,sys,threading,time,zipfile,re
ROOT=Path(__file__).resolve().parents[1]
GATE=ROOT/"release-output/upgrade-gate-1.2.1"
ASSETS=ROOT/"release-output/stable-1.2.1-assets"
RELEASE=ROOT/"release-output/DevSpacePortable-Windows-x64-1.2.1.zip"
PACK=ASSETS/"DevSpacePortable-Windows-x64-1.2.1.blockmap"
REPAIR=ASSETS/"DevSpacePortable-Updater-Repair-1.2.1.zip"
def sha(p):
 with p.open("rb") as h:return hashlib.file_digest(h,"sha256").hexdigest()
def run(args,timeout=180,env=None):
 r=subprocess.run(list(map(str,args)),capture_output=True,timeout=timeout,env=env)
 if r.returncode:raise RuntimeError(str(args[:3])+" "+r.stderr.decode("gbk","replace")[-1800:]+" "+r.stdout.decode("utf-8","replace")[-500:])
 return r.stdout.decode("utf-8-sig","replace")
def readjson(p):return json.loads(p.read_text("utf-8-sig"))
with PACK.open("rb") as f:
 magic,header_size,raw=struct.unpack("<8sQQ",f.read(24));assert magic==b"DSPBLK2\n"
 header_sha=hashlib.sha256(f.read(header_size)).hexdigest()
asset_size=PACK.stat().st_size
with zipfile.ZipFile(RELEASE) as z:
 expected={line.split("  ",1)[1]:line.split("  ",1)[0] for line in z.read("DevSpacePortable/SHA256SUMS.txt").decode("utf-8").splitlines()}
 expected["SHA256SUMS.txt"]=hashlib.sha256(z.read("DevSpacePortable/SHA256SUMS.txt")).hexdigest()
repair_dir=GATE/"repair-final"
if not repair_dir.exists():
 with zipfile.ZipFile(REPAIR) as z:z.extractall(repair_dir)
repair_manifest=readjson(repair_dir/"repair-manifest.json")
class Range(http.server.BaseHTTPRequestHandler):
 protocol_version="HTTP/1.1"
 def log_message(self,*args):pass
 def do_GET(self):
  m=re.fullmatch(r"bytes=(\d+)-(\d+)",self.headers.get("Range",""))
  if not m:self.send_error(416);return
  start,end=map(int,m.groups())
  if start<0 or end<start or end>=asset_size:self.send_error(416);return
  size=end-start+1
  self.send_response(206);self.send_header("Content-Range",f"bytes {start}-{end}/{asset_size}");self.send_header("Content-Length",str(size));self.end_headers()
  with PACK.open("rb") as f:
   f.seek(start)
   # Reproduce the reported low bandwidth on the initial Range probe.
   step=8192 if start==0 and size<=65536 else 1024*1024
   try:
    while size:
     b=f.read(min(step,size));self.wfile.write(b);self.wfile.flush();size-=len(b)
     if step==8192:time.sleep(.25)
   except (ConnectionError,OSError):pass
server=http.server.ThreadingHTTPServer(("127.0.0.1",0),Range)
threading.Thread(target=server.serve_forever,daemon=True).start()
env=os.environ.copy();env["TEMP"]=str(GATE/"temp");env["TMP"]=env["TEMP"];Path(env["TEMP"]).mkdir(exist_ok=True)
env["PYTHONIOENCODING"]="utf-8"
def repair(label,base):
 before=sha(base/"VERSION-MANIFEST.json")
 args=["powershell.exe","-NoProfile","-ExecutionPolicy","Bypass","-File",repair_dir/"Repair-Updater.ps1","-Root",base,"-Apply"]
 result=run(args,timeout=40,env=env)
 j=json.loads(result);assert j["applied"] and j["verified"]
 for entry in repair_manifest["files"]:assert sha(base/entry["path"])==entry["sha256"]
 assert sha(base/"VERSION-MANIFEST.json")==before
 print("REPAIR_PASS",label,flush=True)
def stage(label,base):
 v=readjson(base/"VERSION-MANIFEST.json")["runtime"]["devspacePortable"]
 stage=base/".update-staging"/"1.2.1-gate";assert not stage.exists();stage.mkdir(parents=True)
 payload=stage/"payload"/"DevSpacePortable"
 args=[base/"runtime/node/node.exe",base/"setup/blockmap-updater.cjs","stage","--root",base,"--mode","changed-files","--plan-file",stage/"blockmap-plan.json","--asset-url",f"http://127.0.0.1:{server.server_port}/asset","--asset-size",str(asset_size),"--header-size",str(header_size),"--header-sha256",header_sha,"--payload",payload,"--target-version","1.2.1","--log-file",GATE/(label+"-range.log"),"--progress-file",GATE/(label+"-progress.json")]
 result=json.loads(run(args,timeout=240,env=env));assert result["success"]
 for name in ["blockmap-updater.cjs","blockmap-plan.cjs"]:shutil.copy2(base/"setup"/name,stage/name)
 # Test-only seam: actual installed files, real native handoff, real PowerShell
 # transaction and exact-image process handling. No production task scheduler
 # or service operations; mock ONLY Invoke-Manager and post-apply UI startup.
 backend=(base/"setup/portable-updater.ps1").read_text("utf-8-sig")
 a=backend.index("function Invoke-Manager(");b=backend.index("\nfunction Get-ProcessImagePath",a)
 backend=backend[:a]+"""function Invoke-Manager([string]$Command, [switch]$IgnoreFailure) {
  if ($Root -notlike '*\\upgrade-gate-1.2.1\\*') { throw 'isolation fence failed' }
  if ($Command -notin @('stop','install-tasks','start')) { throw 'unexpected manager command' }
  Write-UpdateLog ('ISOLATED TEST manager '+$Command)
  return 'isolated service fixture'
}
"""+backend[b:]
 backend=backend.replace('Start-Process -FilePath (Join-Path $Root "DevSpace-Portable.exe") -WorkingDirectory $Root','Write-UpdateLog "ISOLATED TEST UI restart skipped"')
 (stage/"portable-updater.ps1").write_text(backend,"utf-8-sig",newline="\n")
 info={"formatVersion":4,"currentVersion":v,"targetVersion":"1.2.1","repository":"E3N-glotm/DevSpace-Deploy-Portable","updateMode":"blockmap","payloadMode":"changed-files","payloadRoot":str(payload),"planSha256":result["planSha256"],"blockmapHeaderSha256":header_sha}
 (stage/"stage-info.json").write_text(json.dumps(info),"utf-8")
 print("STAGE_PASS",label,json.dumps({k:result[k] for k in ["changedFileCount","downloadedBytes","reusedBytes","rangeRequestGroups","resumedChunks"]}),flush=True)
 return stage,v,result
def apply(label,base,stage,v,report):
 data=base/"data";data.mkdir(exist_ok=True);sentinel=data/"upgrade-gate-user-data.txt";sentinel.write_text("preserve user data exactly","utf-8")
 # Run the exact Electron executable from the historical release, with a
 # minimal test app (not the production app, to avoid global services).
 marker=GATE/(label+"-electron-ready");script=GATE/(label+"-electron.cjs")
 script.write_text("const {app,BrowserWindow}=require('electron');const fs=require('fs');app.whenReady().then(()=>{global.w=new BrowserWindow({show:false});fs.writeFileSync("+json.dumps(str(marker))+",String(process.pid));setInterval(()=>{},1000);});","utf-8")
 electron=base/"ui-next/runtime/electron.exe";assert electron.is_file()
 ui=subprocess.Popen([str(electron),str(script),"--user-data-dir="+str(GATE/(label+"-profile")),"--disable-gpu"],cwd=base,env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
 # This known unrelated process represents a reused/stale parent PID.
 foreign=subprocess.Popen(["ping.exe","-t","127.0.0.1"],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
 try:
  end=time.monotonic()+20
  while not marker.exists() and time.monotonic()<end:
   if ui.poll() is not None:raise RuntimeError("actual historical Electron fixture exited")
   time.sleep(.2)
  assert marker.exists(),"actual Electron fixture failed to start"
  parent=ui.pid if label=="stable120" else foreign.pid
  exe=base/"Update.exe"
  # Exactly the legacy Electron launcher argument pattern.
  p=subprocess.Popen([str(exe),"--resume-staged",str(stage),"--parent-ui",str(parent)],cwd=base,env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
  resultfile=base/"data/state/update-result.json"
  end=time.monotonic()+180
  while not resultfile.exists() and time.monotonic()<end:time.sleep(.5)
  if not resultfile.exists():
   logs=base/"logs/update.log"
   raise RuntimeError("native handoff did not finish: "+(logs.read_text("utf-8",errors="replace")[-1500:] if logs.exists() else "no backend log"))
  j=readjson(resultfile);assert j["success"],j
  assert foreign.poll() is None,"unrelated PID must survive"
  try:ui.wait(timeout=10)
  except subprocess.TimeoutExpired:raise AssertionError("historical Electron process did not exit")
  assert sentinel.read_text("utf-8")=="preserve user data exactly"
  for n,h in expected.items():assert sha(base/n)==h,n
  assert readjson(base/"VERSION-MANIFEST.json")["displayVersion"]=="1.2.1"
  print("UPGRADE_PASS",label,"files",len(expected),"downloaded",report["downloadedBytes"],"parent",("actual-electron" if label=="stable120" else "unrelated-pid"),flush=True)
 finally:
  # Only terminate the exact two test child objects, never a production PID.
  for child in [ui,foreign]:
   if child.poll() is None:child.terminate();child.wait(timeout=10)
try:
 for label in sys.argv[1:]:
  base=GATE/label
  repair(label,base);stage_dir,v,report=stage(label,base);apply(label,base,stage_dir,v,report)
finally:server.shutdown();server.server_close()
