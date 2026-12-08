"""Build an updater-only rescue ZIP from a verified 1.2.1 stable ZIP."""
from pathlib import Path
import zipfile,json,hashlib,sys
def sha(b):return hashlib.sha256(b).hexdigest()
def main():
 src,out=map(Path,sys.argv[1:3])
 assert not out.exists()
 tmp=out.with_suffix(".zip.partial")
 paths=["Update.exe","setup/portable-updater.ps1","setup/blockmap-updater.cjs","setup/blockmap-plan.cjs"]
 try:
  with zipfile.ZipFile(src) as base,zipfile.ZipFile(tmp,"w",compression=zipfile.ZIP_DEFLATED,compresslevel=9) as rescue:
   version=json.loads(base.read("DevSpacePortable/VERSION-MANIFEST.json"))["runtime"]["devspacePortable"]
   assert version=="1.2.1"
   sums={l.split("  ",1)[1]:l.split("  ",1)[0] for l in base.read("DevSpacePortable/SHA256SUMS.txt").decode("utf-8").splitlines()}
   entries=[]
   for rel in paths:
    b=base.read("DevSpacePortable/"+rel);assert sha(b)==sums[rel]
    entries.append({"path":rel,"sha256":sha(b)});rescue.writestr("payload/"+rel,b)
   rescue.writestr("repair-manifest.json",json.dumps({"formatVersion":1,"targetUpdater":version,"files":entries},indent=2))
   script=base.read("DevSpacePortable/setup/repair-updater.ps1");assert sha(script)==sums["setup/repair-updater.ps1"]
   rescue.writestr("Repair-Updater.ps1",script)
   rescue.writestr("Repair-Updater.cmd",b'@echo off\r\npowershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Repair-Updater.ps1" -Apply -Launch -ConfirmRepair\r\npause\r\n')
   rescue.writestr("README.txt","Extract outside Portable; close old update windows. Run Repair-Updater.cmd, enter the original Portable directory, and confirm YES. Only four updater files are replaced, originals backed up, and the updater launched. Verify ZIP SHA-256 using official release checksums.")
  with zipfile.ZipFile(tmp) as r:
   for x in json.loads(r.read("repair-manifest.json"))["files"]:assert sha(r.read("payload/"+x["path"]))==x["sha256"]
  tmp.replace(out)
  print("REPAIR",out,out.stat().st_size,sha(out.read_bytes()),flush=True)
 finally:
  if tmp.exists():tmp.unlink()
if __name__=="__main__":main()
