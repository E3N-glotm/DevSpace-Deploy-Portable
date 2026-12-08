[CmdletBinding()]
param([Parameter(Mandatory=$true)][string]$Root,[switch]$Apply,[switch]$Launch,[switch]$ConfirmRepair)
$ErrorActionPreference='Stop'
$rootPath=[IO.Path]::GetFullPath($Root).TrimEnd('\')
if(Test-Path (Join-Path $rootPath '.git')){throw 'Refusing to modify a source checkout.'}
$identity=Get-Content -LiteralPath (Join-Path $rootPath 'VERSION-MANIFEST.json') -Raw | ConvertFrom-Json
$version=[version]$identity.runtime.devspacePortable
if($version -lt [version]'1.1.68' -or $version -gt [version]'1.2.1'){throw "Unsupported installed version: $version"}
if(!(Test-Path (Join-Path $rootPath 'runtime\node\node.exe') -PathType Leaf)){throw 'Portable Node runtime missing.'}
$manifest=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'repair-manifest.json') -Raw | ConvertFrom-Json
if($manifest.formatVersion -ne 1 -or $manifest.targetUpdater -ne '1.2.1'){throw 'Invalid repair manifest.'}
$paths=@('Update.exe','setup/portable-updater.ps1','setup/blockmap-updater.cjs','setup/blockmap-plan.cjs')
function Hash($p){(Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash.ToLowerInvariant()}
if(@($manifest.files).Count -ne $paths.Count){throw 'Unexpected repair payload.'}
foreach($rel in $paths){
  $entry=@($manifest.files | Where-Object {$_.path -ceq $rel})
  if($entry.Count -ne 1 -or $entry[0].sha256 -notmatch '^[0-9a-f]{64}$'){throw "Missing/invalid repair digest: $rel"}
  $src=Join-Path $PSScriptRoot ('payload/'+$rel)
  if(!(Test-Path -LiteralPath $src -PathType Leaf) -or (Hash $src) -ne $entry[0].sha256){throw "Repair file hash mismatch: $rel"}
  $dst=Join-Path $rootPath $rel
  if(!(Test-Path -LiteralPath $dst -PathType Leaf)){
    if($rel -ne 'setup/blockmap-plan.cjs'){throw "Missing installed file: $rel"}
    continue
  }
  if((Get-Item -LiteralPath $dst -Force).Attributes -band [IO.FileAttributes]::ReparsePoint){throw "Refusing reparse point: $rel"}
}
if($ConfirmRepair -and $Apply){
  Write-Host "Portable root: $rootPath   Version: $($identity.displayVersion)"
  if((Read-Host 'Replace only the updater files and retain backups? Type YES to confirm') -cne 'YES'){exit 0}
}
if(!$Apply){
  [pscustomobject]@{root=$rootPath;version=$identity.displayVersion;verified=$true;wouldReplace=$paths;applied=$false}|ConvertTo-Json -Depth 4
  exit 0
}
# The recovery operation does not stop unrelated services or processes.
# It refuses running update controllers, including detached temporary ones.
$active=@(Get-CimInstance Win32_Process | Where-Object {
    $_.ProcessId -ne $PID -and (
        $_.ExecutablePath -ieq (Join-Path $rootPath 'Update.exe') -or
        ($_.CommandLine -and $_.CommandLine.IndexOf($rootPath,[StringComparison]::OrdinalIgnoreCase) -ge 0 -and
         ($_.Name -eq 'Update.exe' -or ($_.Name -in @('powershell.exe','pwsh.exe','node.exe') -and $_.CommandLine -match '(portable-updater\.ps1|blockmap-updater\.cjs)')))
    )
})
if($active.Count){throw 'Close the existing Update.exe installation window before repair.'}
$hasher=[Security.Cryptography.SHA256]::Create()
try{$hex=([BitConverter]::ToString($hasher.ComputeHash([Text.Encoding]::UTF8.GetBytes($rootPath.ToLowerInvariant())))).Replace('-','')}
finally{$hasher.Dispose()}
$mutex=[Threading.Mutex]::new($false,('Local\DevSpacePortableStage-'+$hex.Substring(0,24)))
$locked=$false
try{
  try{$locked=$mutex.WaitOne(0)}catch [Threading.AbandonedMutexException]{$locked=$true}
  if(!$locked){throw 'Another update is staging. Close it before repairing.'}

$backup=Join-Path $rootPath ('data\update-repair\'+(Get-Date -Format 'yyyyMMdd-HHmmss')+'-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $backup -Force | Out-Null
$written=New-Object System.Collections.Generic.List[string]
try{
  foreach($rel in $paths){
    $dst=Join-Path $rootPath $rel
    $bak=Join-Path $backup $rel
    New-Item -ItemType Directory -Path (Split-Path -Parent $bak) -Force|Out-Null
    if(Test-Path -LiteralPath $dst -PathType Leaf){
      Copy-Item -LiteralPath $dst -Destination $bak
      if((Hash $dst) -ne (Hash $bak)){throw "Backup verification failed: $rel"}
    }
  }
  foreach($rel in $paths){
    $dst=Join-Path $rootPath $rel
    $tmp=$dst+'.repair-'+[guid]::NewGuid().ToString('N')
    try {
      Copy-Item -LiteralPath (Join-Path $PSScriptRoot ('payload/'+$rel)) -Destination $tmp
      if(Test-Path -LiteralPath $dst -PathType Leaf){[IO.File]::Replace($tmp,$dst,(Join-Path $backup ($rel+".atomic-original")))}else{[IO.File]::Move($tmp,$dst)}
      $written.Add($rel)
      if((Hash $dst) -ne (@($manifest.files | Where-Object {$_.path -ceq $rel})[0].sha256)){throw "Installed hash mismatch: $rel"}
    } finally {if(Test-Path -LiteralPath $tmp){Remove-Item -LiteralPath $tmp -Force}}
  }
}catch{
  $failure=$_
  foreach($rel in $written){
    $bak=Join-Path $backup $rel;$dst=Join-Path $rootPath $rel
    if(Test-Path -LiteralPath $bak){Copy-Item -LiteralPath $bak -Destination $dst -Force}else{Remove-Item -LiteralPath $dst -Force}
  }
  throw $failure
}
[pscustomobject]@{root=$rootPath;version=$identity.displayVersion;verified=$true;applied=$true;backup=$backup;files=$paths}|ConvertTo-Json -Depth 4
}finally{if($locked){$mutex.ReleaseMutex()};$mutex.Dispose()}
if($Launch){Start-Process -FilePath (Join-Path $rootPath 'Update.exe') -WorkingDirectory $rootPath}
