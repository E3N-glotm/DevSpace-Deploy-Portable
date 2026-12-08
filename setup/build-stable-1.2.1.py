"""Build stable 1.2.1 from verified 1.2.0. Keep the legacy blockmap path contract."""
from pathlib import Path
import base64, hashlib, io, json, shutil, tarfile, zipfile
from datetime import datetime

ROOT=Path(__file__).resolve().parents[1]
OUT=ROOT/"release-output"
BASE=OUT/"DevSpacePortable-Windows-x64-1.2.0.zip"
TARGET=OUT/"DevSpacePortable-Windows-x64-1.2.1.zip"
DESKTOP=Path.home()/"Desktop"
PREFIX="DevSpacePortable/"
BASE_SHA="69480b01a42bf9705afde4fd9c79d0267af7be4a76357812838a2544c6f1501a"
CORE="app/node_modules/@waishnav/devspace/"
TGZ="packages/waishnav-devspace-1.0.7.tgz"
CORE_FILES=[
 "dist/capabilities.js","dist/ui/assets/runtime-enhancements.js",
]
FILES=[
 "Update.exe","setup/native/DevSpaceUpdaterApp.cs","setup/portable-updater.ps1",
 "setup/blockmap-updater.cjs","setup/portable-manager.cjs","scripts/start-devspace.sh",
 "setup/build-stable-1.2.1.py","setup/repair-updater.ps1","setup/build-updater-repair.py",
 "setup/test-blockmap-update.mjs","setup/test-standalone-updater.mjs",
 "setup/test-updater-apply-recovery.mjs","ui-next/electron/main.cjs",
 "ui-next/package.json","README.md","docs/releases/HOTFIX-1.2.1.md",
]
CLOUDFLARED_SHA="d0e5ea55d46d0d28e5b55029f5a960b08751594634eb75e43652aeeb0082bcba"
def sha(b):return hashlib.sha256(b).hexdigest()
def sha_file(p):
 with p.open("rb") as f:return hashlib.file_digest(f,"sha256").hexdigest()
def json_bytes(o):return (json.dumps(o,ensure_ascii=False,indent=2)+"\n").encode("utf-8")
def sums(b):
 return {line.split("  ",1)[1]:line.split("  ",1)[0] for line in b.decode("utf-8").splitlines() if line}
def write_source(rel,blob):
 p=ROOT/rel;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(blob)
def main():
 assert sha_file(BASE)==BASE_SHA,"1.2.0 base SHA-256 mismatch"
 assert not TARGET.exists(),"Refusing to overwrite an existing 1.2.1 release"
 temp=TARGET.with_suffix(".zip.partial")
 assert not temp.exists(),"Existing partial build"
 try:
  with zipfile.ZipFile(BASE) as base:
   old=sums(base.read(PREFIX+"SHA256SUMS.txt"))
   baseline={i.filename[len(PREFIX):]:i for i in base.infolist() if not i.is_dir()}
   assert set(baseline)==set(old)|{"SHA256SUMS.txt"},"base checksum coverage mismatch"
   overrides={rel:(ROOT/rel).read_bytes() for rel in FILES}
   for f in (ROOT/"ui-next/dist").rglob("*"):
    if f.is_file():overrides[f.relative_to(ROOT).as_posix()]=f.read_bytes()
   removed={rel for rel in baseline if rel.startswith("ui-next/dist/") and rel not in overrides}
   core_changes={}
   for rel in CORE_FILES:
    blob=(ROOT/"vendor/waishnav-devspace"/rel).read_bytes()
    assert blob==(ROOT/CORE/rel).read_bytes(),f"installed core differs: {rel}"
    core_changes[rel]=blob
    overrides[CORE+rel]=blob
   assert sha(base.read(PREFIX+"runtime/cloudflared/cloudflared.exe"))==CLOUDFLARED_SHA
   out=io.BytesIO()
   seen=set()
   with tarfile.open(fileobj=io.BytesIO(base.read(PREFIX+TGZ)),mode="r:gz") as original, tarfile.open(fileobj=out,mode="w:gz",compresslevel=6) as packed:
    for info in original:
     if not info.isfile():
      packed.addfile(info);continue
     data=original.extractfile(info).read()
     rel=info.name.removeprefix("package/")
     seen.add(rel)
     assert data==base.read(PREFIX+CORE+rel),f"unexpected core mismatch: {rel}"
     data=core_changes.get(rel,data)
     info.size=len(data);packed.addfile(info,io.BytesIO(data))
    for rel in sorted(set(core_changes)-seen):
     data=core_changes[rel]
     info=tarfile.TarInfo("package/"+rel);info.size=len(data);info.mode=0o644
     packed.addfile(info,io.BytesIO(data))
   tgz=out.getvalue();overrides[TGZ]=tgz
   integrity="sha512-"+base64.b64encode(hashlib.sha512(tgz).digest()).decode()
   for lock in ["app/package-lock.json","app/node_modules/.package-lock.json"]:
    if lock not in baseline:continue
    data=json.loads(base.read(PREFIX+lock))
    item=data["packages"].get("node_modules/@waishnav/devspace")
    if item:
     item["integrity"]=integrity
     overrides[lock]=json_bytes(data)
   hashes={rel:h for rel,h in old.items() if rel not in removed}
   hashes.update({rel:sha(b) for rel,b in overrides.items()})
   manifest=json.loads(base.read(PREFIX+"VERSION-MANIFEST.json"))
   manifest.update(release="DevSpacePortable-Windows-x64-1.2.1",displayVersion="1.2.1",
                   builtAt=datetime.now().astimezone().isoformat(timespec="seconds"))
   manifest.pop("development",None)
   manifest["runtime"]["devspacePortable"]="1.2.1"
   manifest["devspaceSource"]["remoteAgentVersion"]="1.1.50"
   manifest["releaseMetadata"]["stablePromotionBase"]="1.2.0"
   manifest["runtime"]["cloudflared"]="2026.12.0"
   manifest["cloudflaredSource"].update(url="https://github.com/cloudflare/cloudflared/releases/download/2026.12.0/cloudflared-windows-amd64.exe",sha256=CLOUDFLARED_SHA)
   manifest["sourceArtifacts"]["cloudflared-windows-amd64.exe.sha256"]=CLOUDFLARED_SHA
   manifest.setdefault("releaseMetadata",{}).update(quicDefaultOff=True,quicHttp2Fallback=True,
       adaptiveMcpSessions=True,boundedSseReplay=True,toolResultReceipts=True,
       exactRetryDeduplication=True,wireByteBudget=True,localProcessLogPaging=True,streamHealthTelemetry=True)
   manifest["releaseMetadata"].pop("dev4ContinuationCodeUnchanged",None)
   manifest["releaseMetadata"].update(perAgentNetworkAdapter=True,sshSourceBoundFallback=True,
     asyncGitMetadata=True,workerSqliteReadiness=True,asyncProcessLogs=True,adaptiveToolAdmission=True,
     eventLoopTelemetry=True,independentHeartbeatStaleDetection=True,asyncDoctorSubprocesses=True)

   manifest["releaseMetadata"].update(durableDynamicClientCredentials=True,
     scopedLegacyLocalOAuthMigration=True,webUiCompanionRecoveryV2=True)
   manifest["releaseMetadata"].update(updaterParentPidAdvisory=True,explicitFullDownloadConsent=True,
     verifiedChunkResume=True,lowSpeedRangeProbe=True,verifiedStagingReuse=True,updaterRepairAsset=True)
   kf=manifest.setdefault("keyFiles",{})
   for key in list(kf):
    rel=key.removesuffix(".sha256")
    if rel in removed:del kf[key]
    elif rel in hashes and rel!="VERSION-MANIFEST.json":kf[key]=hashes[rel]
    elif rel.startswith("vendor/waishnav-devspace/"):
     installed=CORE+rel.removeprefix("vendor/waishnav-devspace/")
     if installed in hashes:kf[key]=hashes[installed]
    elif rel in ["ui-next/src/Operations.tsx","ui-next/src/App.tsx","ui-next/src/api.ts","ui-next/package-lock.json"]:
     kf[key]=sha((ROOT/rel).read_bytes())
   for rel in list(overrides)+["package.json","ui-next/src/Operations.tsx","ui-next/src/App.tsx","ui-next/src/api.ts","ui-next/package-lock.json"]+["vendor/waishnav-devspace/"+rel for rel in CORE_FILES]:
    kf[rel+".sha256"]=hashes.get(rel) or sha((ROOT/rel).read_bytes())
   overrides["VERSION-MANIFEST.json"]=json_bytes(manifest)
   hashes["VERSION-MANIFEST.json"]=sha(overrides["VERSION-MANIFEST.json"])
   checksums=("\n".join(f"{h}  {rel}" for rel,h in sorted(hashes.items()))+"\n").encode()
   with zipfile.ZipFile(temp,"w",compression=zipfile.ZIP_DEFLATED,compresslevel=3,allowZip64=True,strict_timestamps=False) as outzip:
    for i in base.infolist():
     if i.is_dir():outzip.writestr(i,b"")
    count=0
    for rel in sorted(hashes):
     if rel in overrides:data=overrides[rel]
     else:
      data=base.read(PREFIX+rel)
      assert sha(data)==old[rel],f"base file hash mismatch: {rel}"
     assert sha(data)==hashes[rel],f"output hash mismatch: {rel}"
     outzip.writestr(PREFIX+rel,data)
     count+=1
     if count%10000==0:print("Repack",count,"/",len(hashes),flush=True)
    outzip.writestr(PREFIX+"SHA256SUMS.txt",checksums)
   print("Independent ZIP validation",flush=True)
   with zipfile.ZipFile(temp) as check:
    file_entries=[i.filename[len(PREFIX):] for i in check.infolist() if not i.is_dir()]
    assert len(file_entries)==len(set(file_entries))
    expected=sums(check.read(PREFIX+"SHA256SUMS.txt"))
    assert set(file_entries)==set(expected)|{"SHA256SUMS.txt"}
    for idx,(rel,digest) in enumerate(expected.items(),1):
     assert sha(check.read(PREFIX+rel))==digest,f"independent SHA-256 failure: {rel}"
     if idx%10000==0:print("Verified",idx,"/",len(expected),flush=True)
    with tarfile.open(fileobj=io.BytesIO(check.read(PREFIX+TGZ)),mode="r:gz") as packaged:
     for member in packaged:
      if member.isfile():
       rel=member.name.removeprefix("package/")
       assert packaged.extractfile(member).read()==check.read(PREFIX+CORE+rel),f"archive mismatch: {rel}"
    assert sha(check.read(PREFIX+"runtime/cloudflared/cloudflared.exe"))==CLOUDFLARED_SHA
    assert check.read(PREFIX+CORE+"dist/linux-agent/devspace-agent.py")==base.read(PREFIX+CORE+"dist/linux-agent/devspace-agent.py")
    for rel in expected:
     if rel.startswith(("data/config/","data/state/","data/run/","logs/")):raise AssertionError("persistent state in payload: "+rel)
     if rel.endswith((".sqlite",".sqlite3")) or rel.split("/")[-1]=="auth.json":raise AssertionError("sensitive payload: "+rel)
    identity=json.loads(check.read(PREFIX+"VERSION-MANIFEST.json"))
    assert identity["release"]=="DevSpacePortable-Windows-x64-1.2.1"
    assert identity["runtime"]["devspacePortable"]==identity["displayVersion"]=="1.2.1" and "development" not in identity
    assert b'PORTABLE_VERSION = "1.2.1"' in check.read(PREFIX+"setup/portable-manager.cjs")
    assert b'PORTABLE_DEV_ITERATION = ""' in check.read(PREFIX+"setup/portable-manager.cjs")
    assert b'DEVSPACE_SERVER_VERSION = "1.2.1"' in check.read(PREFIX+CORE+"dist/capabilities.js")
    assert b'DEVSPACE_PORTABLE_VERSION="1.2.1"' in check.read(PREFIX+"scripts/start-devspace.sh")
    assert json.loads(check.read(PREFIX+"ui-next/package.json"))["version"]=="1.2.1"
    assert b'DevSpace Portable 1.2.1' in check.read(PREFIX+CORE+"dist/ui/assets/runtime-enhancements.js")
    for key,digest in manifest["keyFiles"].items():
     rel=key.removesuffix(".sha256")
     if rel in expected:assert expected[rel]==digest, f"manifest mismatch: {rel}"
   # Publish only after independent full verification.
   temp.replace(TARGET)
   for rel in [TGZ,"app/package-lock.json","app/node_modules/.package-lock.json","VERSION-MANIFEST.json"]:
    if rel in overrides:write_source(rel,overrides[rel])
   write_source("SHA256SUMS.txt",checksums)
   desktop=ROOT.parent.parent.parent/"Users"/"Alcatraz"/"Desktop"
   assert desktop.is_dir(),f"desktop not found: {desktop}"
   dest=desktop/TARGET.name
   assert not dest.exists(),"Refusing to overwrite an existing desktop 1.2.1 package"
   shutil.copy2(TARGET,dest)
   digest=sha_file(TARGET)
   assert sha_file(dest)==digest
   print(json.dumps({"package":str(TARGET),"desktop":str(dest),"bytes":TARGET.stat().st_size,
       "sha256":digest,"verifiedFiles":len(hashes),"changedFiles":len(overrides),"removedOldUiFiles":len(removed),
       "baselineSha256":BASE_SHA,"serverUnchanged":False,"agentUnchanged":True},ensure_ascii=False),flush=True)
 finally:
  if temp.exists():temp.unlink()
if __name__=="__main__":main()
