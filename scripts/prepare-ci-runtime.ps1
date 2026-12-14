[CmdletBinding()]
param()

$ErrorActionPreference = "Stop"
$Root = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$GitTarget = Join-Path $Root "runtime\git"
$GitBash = Join-Path $GitTarget "bin\bash.exe"

# The onboarding fixture invokes the bundled Bash by absolute path. Copy a
# complete standard Git for Windows runtime only into this test checkout;
# copying curl alone (or just bash.exe without its relative DLLs) won't work.
$GitRequired = @("cmd\git.exe", "bin\bash.exe", "usr\bin\bash.exe",
    "usr\bin\msys-2.0.dll", "mingw64\bin\git.exe", "etc\profile")
if (@($GitRequired | Where-Object { -not (Test-Path -LiteralPath (Join-Path $GitTarget $_) -PathType Leaf) }).Count) {
    $GitSource = $null
    foreach ($command in @(Get-Command git.exe -CommandType Application -All -ErrorAction SilentlyContinue)) {
        $candidate = Split-Path -Parent (Split-Path -Parent ([string]$command.Source))
        if ((Split-Path -Leaf $candidate) -ieq "mingw64") {
            $candidate = Split-Path -Parent $candidate
        }
        $missing = @($GitRequired | Where-Object { -not (Test-Path -LiteralPath (Join-Path $candidate $_) -PathType Leaf) })
        if (-not $missing.Count) {
            $GitSource = $candidate
            break
        }
    }
    if (-not $GitSource -or $GitSource -ieq $GitTarget) {
        throw "No complete standard Git for Windows installation found to stage for CI."
    }
    foreach ($directory in @("bin", "cmd", "etc", "mingw64", "usr")) {
        $copyArgs = @((Join-Path $GitSource $directory), (Join-Path $GitTarget $directory),
            "/E", "/XJ", "/R:1", "/W:1", "/NJH", "/NJS", "/NFL", "/NDL", "/NP")
        & robocopy.exe @copyArgs
        if ($LASTEXITCODE -ge 8) { throw "Staging Git for Windows directory $directory failed ($LASTEXITCODE)" }
    }
}
Write-Host "Prepared CI runtime Git Bash: $GitBash"
& $GitBash --noprofile --norc --version | Select-Object -First 1
if ($LASTEXITCODE -ne 0) { throw "Staged Git Bash failed to start ($LASTEXITCODE)" }

$NodeCommand = Get-Command node.exe -ErrorAction Stop
$TargetDirectory = Join-Path $Root "runtime\node"
$Target = Join-Path $TargetDirectory "node.exe"
$CurlCommand = Get-Command curl.exe -ErrorAction Stop
$CurlTargetDirectory = Join-Path $Root "runtime\git\mingw64\bin"
$CurlTarget = Join-Path $CurlTargetDirectory "curl.exe"

New-Item -ItemType Directory -Force -Path $TargetDirectory | Out-Null
Copy-Item -LiteralPath $NodeCommand.Source -Destination $Target -Force
New-Item -ItemType Directory -Force -Path $CurlTargetDirectory | Out-Null
Copy-Item -LiteralPath $CurlCommand.Source -Destination $CurlTarget -Force

Write-Host "Prepared CI runtime node: $Target"
& $Target -p "process.versions.node"
Write-Host "Prepared CI runtime curl: $CurlTarget"
& $CurlTarget --version | Select-Object -First 1
