[CmdletBinding()]
param([string]$Root,[switch]$Apply,[switch]$Launch,[switch]$ConfirmRepair)
$ErrorActionPreference='Stop'
if(!$Root -and $ConfirmRepair){
  Write-Host 'Enter the original DevSpace Portable installation directory, not this extracted kit.'
  $Root=Read-Host 'Portable root'
}
if(!$Root){throw 'Portable root is required.'}
$Root=$Root.Trim().Trim('"')
if(!$Root){throw 'Portable root is required.'}
$rootPath=[IO.Path]::GetFullPath($Root).TrimEnd('\')
function Assert-NotRedirected([string]$Path){
  $item=Get-Item -LiteralPath $Path -Force -ErrorAction Stop
  if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw "Refusing reparse point: $Path"}
}
if(!$rootPath -or $rootPath -match '^[a-zA-Z]:$'){throw 'Select the Portable directory, not a drive root.'}
if(Test-Path -LiteralPath (Join-Path $rootPath '.git')){throw 'Refusing to modify a source checkout.'}
if($PSScriptRoot.StartsWith($rootPath+'\',[StringComparison]::OrdinalIgnoreCase)){throw 'Extract the repair ZIP outside the installation.'}
Assert-NotRedirected $rootPath
foreach($rel in @('VERSION-MANIFEST.json','runtime','runtime/node','runtime/node/node.exe','setup')){
  Assert-NotRedirected (Join-Path $rootPath $rel)
}
foreach($rel in @('data','data/update-repair')){
  $path=Join-Path $rootPath $rel
  if(Test-Path -LiteralPath $path){Assert-NotRedirected $path}
}
$identity=Get-Content -LiteralPath (Join-Path $rootPath 'VERSION-MANIFEST.json') -Raw | ConvertFrom-Json
$version=[version]$identity.runtime.devspacePortable
if(!$version -or $version -lt [version]'1.1.68' -or $version -gt [version]'1.2.3'){throw "Unsupported installed version: $version"}
if(!(Test-Path (Join-Path $rootPath 'runtime\node\node.exe') -PathType Leaf)){throw 'Portable Node runtime missing.'}
$manifest=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'repair-manifest.json') -Raw | ConvertFrom-Json
if($manifest.formatVersion -ne 1 -or $manifest.targetUpdater -ne '1.2.3'){throw 'Invalid repair manifest.'}
$paths=@('Update.exe','setup/portable-updater.ps1','setup/blockmap-updater.cjs','setup/blockmap-plan.cjs','setup/prune-obsolete-modules.cjs')
function Hash($p){(Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash.ToLowerInvariant()}
# Run an offline cleanup only on the exact known stable 1.2.2 runtime and
# installed dependency inventory. Other builds still get the updater repair.
$canRecover=$false
if($version -eq [version]'1.2.2' -and $identity.displayVersion -eq '1.2.2'){
  $node=Join-Path $rootPath 'runtime/node/node.exe'
  $lock=Join-Path $rootPath 'app/node_modules/.package-lock.json'
  foreach($rel in @('app','app/node_modules','app/node_modules/.package-lock.json')){
    $path=Join-Path $rootPath $rel
    if(Test-Path -LiteralPath $path){Assert-NotRedirected $path}
  }
  $canRecover=(Test-Path -LiteralPath $lock -PathType Leaf) -and
    (Hash $lock) -eq '8e3ed560b81461798efeb05f47a6ce1972ece9c6dad24d2a43a849756996cf69' -and
    (Hash $node) -eq 'ac51903c4c111815d52280b1fdcc8da067cbb37e2fe1a765097b85c3292c8582'
}
if(@($manifest.files).Count -ne $paths.Count){throw 'Unexpected repair payload.'}
foreach($rel in $paths){
  $entry=@($manifest.files | Where-Object {$_.path -ceq $rel})
  if($entry.Count -ne 1 -or $entry[0].sha256 -notmatch '^[0-9a-f]{64}$'){throw "Missing/invalid repair digest: $rel"}
  $src=Join-Path $PSScriptRoot ('payload/'+$rel)
  if(!(Test-Path -LiteralPath $src -PathType Leaf) -or (Hash $src) -ne $entry[0].sha256){throw "Repair file hash mismatch: $rel"}
  $dst=Join-Path $rootPath $rel
  if(!(Test-Path -LiteralPath $dst -PathType Leaf)){
    if(Test-Path -LiteralPath $dst){throw "Not a regular file: $rel"}
    if($rel -eq 'Update.exe' -and $canRecover){
      $ui=Join-Path $rootPath 'DevSpace-Portable.exe'
      $manager=Join-Path $rootPath 'setup/portable-manager.cjs'
      Assert-NotRedirected $ui
      Assert-NotRedirected $manager
      if((Hash $ui) -eq '5e3e9ebf47b85eecdf0d351b55399f933bdbdd0f1b4f09fcd7e044660f8dbb9c' -and
         (Hash $manager) -eq '43893aed8b039f8e9dc5c83b75e7a73918bd59fd6801a091e815dc000a080aa3'){continue}
    }
    if($rel -notin @('setup/blockmap-plan.cjs','setup/prune-obsolete-modules.cjs')){throw "Missing installed file: $rel"}
    continue
  }
  if((Get-Item -LiteralPath $dst -Force).Attributes -band [IO.FileAttributes]::ReparsePoint){throw "Refusing reparse point: $rel"}
}
if($ConfirmRepair -and $Apply){
  Write-Host "Portable root: $rootPath   Version: $($identity.displayVersion)"
  if($canRecover){Write-Host 'Also remove obsolete EMPTY bundled dependency directories, never files.'}
  Write-Host 'Install five updater components with backups and apply the indicated repair? Type YES to confirm.'
  if((Read-Host 'Confirm') -cne 'YES'){exit 0}
}
if(!$Apply){
  [pscustomobject]@{root=$rootPath;version=$identity.displayVersion;verified=$true;wouldReplace=$paths;offlineRecoveryEligible=$canRecover;applied=$false}|ConvertTo-Json -Depth 4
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
$recovery='not-applicable'
if($canRecover){
  # Never load the application, run its services, or need network access.
  # If local drift prevents cleanup, keep the repaired standalone updater.
  try{
    $helper=Join-Path $rootPath 'setup/prune-obsolete-modules.cjs'
    $out=& $node $helper $rootPath 2>&1 | Out-String
    if($LASTEXITCODE -ne 0){throw 'Offline cleanup failed'}
    $recovery=($out | ConvertFrom-Json)
  }catch{
    $recovery='Not repaired offline. Continue with Update.exe; check the installation for local changes.'
  }
}elseif($version -eq [version]'1.2.2'){
  $recovery='Not a verified 1.2.2 stable runtime and inventory. Continue with Update.exe.'
}
[pscustomobject]@{root=$rootPath;version=$identity.displayVersion;verified=$true;applied=$true;backup=$backup;files=$paths;offlineRecovery=$recovery}|ConvertTo-Json -Depth 4
}finally{if($locked){$mutex.ReleaseMutex()};$mutex.Dispose()}
if($Launch){Start-Process -FilePath (Join-Path $rootPath 'Update.exe') -WorkingDirectory $rootPath}
