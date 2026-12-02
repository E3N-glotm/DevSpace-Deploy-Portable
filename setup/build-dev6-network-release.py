"""Reproducible dev6 network adaptation release from the verified dev5 package.

Only the explicitly listed files and compiled Next UI are replaced. This avoids
including unrelated uncommitted updater changes in the existing E-drive source
checkout. The installed server.js and Linux Agent are retained verbatim. The gateway
and version caption are updated consistently in the installed and packed core.
"""
from pathlib import Path
import base64, hashlib, io, json, shutil, tarfile, zipfile
from datetime import datetime

ROOT=Path(__file__).resolve().parents[1]
OUT=ROOT/"release-output"
BASE=OUT/"DevSpacePortable-Windows-x64-1.1.70-dev5.zip"
TARGET=OUT/"DevSpacePortable-Windows-x64-1.1.70-dev6.zip"
DESKTOP=Path.home()/"Desktop"
PREFIX="DevSpacePortable/"
BASE_SHA="bf82442a217506c021aeddc0c03d49fcca3732a080c3aa88f19563388f9f2505"
CORE="app/node_modules/@waishnav/devspace/"
TGZ="packages/waishnav-devspace-1.0.7.tgz"
CAPTION="dist/ui/assets/runtime-enhancements.js"
GATEWAY="dist/agent-lan-gateway.js"
FILES=[
 "setup/portable-manager.cjs","setup/remote-ssh-admin.cjs","setup/agent-network.cjs",
 "setup/ssh-reverse-tunnel.cjs","setup/test-dev5-ssh-recovery.mjs","setup/test-dev6-network-adaptation.mjs",
 "ui-next/electron/main.cjs","ui-next/package.json","docs/releases/DEV-1.1.70-dev6.md",
]
def sha(b):return hashlib.sha256(b).hexdigest()
def sha_file(p):
 with p.open("rb") as f:return hashlib.file_digest(f,"sha256").hexdigest()
def json_bytes(o):return (json.dumps(o,ensure_ascii=False,indent=2)+"\n").encode("utf-8")
def sums(b):
 return {line.split("  ",1)[1]:line.split("  ",1)[0] for line in b.decode("utf-8").splitlines() if line}
def write_source(rel,blob):
 p=ROOT/rel;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(blob)
def main():
 assert sha_file(BASE)==BASE_SHA,"dev5 base SHA-256 mismatch"
 assert not TARGET.exists(),"Refusing to overwrite an existing dev6 release"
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
   server=base.read(PREFIX+CORE+"dist/server.js")
   assert server==(ROOT/"vendor/waishnav-devspace/dist/server.js").read_bytes(), "dev5 server source drift"
   assert server==(ROOT/CORE/"dist/server.js").read_bytes(), "installed server source drift"
   old_caption=base.read(PREFIX+CORE+CAPTION)
   assert old_caption.count(b"DevSpace Portable 1.1.70 dev5")==1
   caption=old_caption.replace(b"DevSpace Portable 1.1.70 dev5",b"DevSpace Portable 1.1.70 dev6")
   assert caption==(ROOT/CORE/CAPTION).read_bytes()
   assert caption==(ROOT/"vendor/waishnav-devspace"/CAPTION).read_bytes()
   overrides[CORE+CAPTION]=caption
   gateway=(ROOT/"vendor/waishnav-devspace"/GATEWAY).read_bytes()
   assert gateway==(ROOT/CORE/GATEWAY).read_bytes()
   overrides[CORE+GATEWAY]=gateway
   out=io.BytesIO()
   with tarfile.open(fileobj=io.BytesIO(base.read(PREFIX+TGZ)),mode="r:gz") as original, tarfile.open(fileobj=out,mode="w:gz",compresslevel=6) as packed:
    for info in original:
     if not info.isfile():
      packed.addfile(info);continue
     data=original.extractfile(info).read()
     rel=info.name.removeprefix("package/")
     installed=base.read(PREFIX+CORE+rel)
     assert data==installed,f"unexpected core mismatch: {rel}"
     data=server if rel=="dist/server.js" else caption if rel==CAPTION else gateway if rel==GATEWAY else data
     info.size=len(data);packed.addfile(info,io.BytesIO(data))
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
   manifest.update(displayVersion="1.1.70 dev6",development={"channel":"dev","iteration":6,"label":"dev6"},
                   builtAt=datetime.now().astimezone().isoformat(timespec="seconds"))
   manifest.setdefault("releaseMetadata",{}).update(sshRecoveryTransaction=True,sshReversePortMigration=True,
       sshRecoveryJournalRetry=True,sshRecoveryLoopbackOnly=True,dev4ContinuationCodeUnchanged=True,
       agentGatewayHotReload=True,headlessAgentRecovery=True,dynamicAgentLanRoute=True)
   kf=manifest.setdefault("keyFiles",{})
   for key in list(kf):
    rel=key.removesuffix(".sha256")
    if rel in removed:del kf[key]
    elif rel in hashes and rel!="VERSION-MANIFEST.json":kf[key]=hashes[rel]
    elif rel.startswith("vendor/waishnav-devspace/"):
     installed=CORE+rel.removeprefix("vendor/waishnav-devspace/")
     if installed in hashes:kf[key]=hashes[installed]
    elif rel in ["ui-next/src/Operations.tsx","ui-next/package-lock.json"]:
     kf[key]=sha((ROOT/rel).read_bytes())
   for rel in list(overrides)+["ui-next/src/Operations.tsx","ui-next/package-lock.json","vendor/waishnav-devspace/"+CAPTION,"vendor/waishnav-devspace/"+GATEWAY]:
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
    assert check.read(PREFIX+CORE+"dist/server.js")==server
    assert check.read(PREFIX+CORE+"dist/linux-agent/devspace-agent.py")==base.read(PREFIX+CORE+"dist/linux-agent/devspace-agent.py")
    for rel in expected:
     if rel.startswith(("data/config/","data/state/","data/run/","logs/")):raise AssertionError("persistent state in payload: "+rel)
     if rel.endswith((".sqlite",".sqlite3")) or rel.split("/")[-1]=="auth.json":raise AssertionError("sensitive payload: "+rel)
    assert json.loads(check.read(PREFIX+"VERSION-MANIFEST.json"))["development"]["iteration"]==6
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
   assert not dest.exists(),"Refusing to overwrite an existing desktop dev6 package"
   shutil.copy2(TARGET,dest)
   digest=sha_file(TARGET)
   assert sha_file(dest)==digest
   print(json.dumps({"package":str(TARGET),"desktop":str(dest),"bytes":TARGET.stat().st_size,
       "sha256":digest,"verifiedFiles":len(hashes),"changedFiles":len(overrides),"removedOldUiFiles":len(removed),
       "baselineSha256":BASE_SHA,"serverUnchanged":True,"agentUnchanged":True},ensure_ascii=False),flush=True)
 finally:
  if temp.exists():temp.unlink()
if __name__=="__main__":main()
