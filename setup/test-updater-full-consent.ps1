# Execute only the updater policy functions with a mock download sink.
# Never run the real script entry point, access a release or stage an archive.
$ErrorActionPreference = "Stop"
$updater = Join-Path $PSScriptRoot "portable-updater.ps1"
$tokens = $null
$parseErrors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile($updater, [ref]$tokens, [ref]$parseErrors)
if ($parseErrors.Count) { throw "Updater could not be parsed for the full-download consent test" }
foreach ($name in @("Stage-Update", "New-FullConfirmation")) {
    $defs = @($ast.FindAll({
        param($node)
        $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq $name
    }, $true))
    if ($defs.Count -ne 1) { throw "Expected exactly one updater policy function: $name" }
    . ([scriptblock]::Create($defs[0].Extent.Text))
}

$CurrentVersion = "1.2.1"
$latestVersion = "1.2.2"
$archiveSize = 600000000
$script:full = 0
function Write-UpdateProgress { param($Phase, $Message) }
function Write-UpdateLog { param($Message) }
function Remove-OldStagingDirectories {}
function Get-LatestRelease { return @{version=$latestVersion; manifest=@{asset=@{size=$archiveSize}}} }
function Compare-Version($Left, $Right) { return ([version]$Left).CompareTo([version]$Right) }
function Get-BlockmapCandidate {
    if ($mode -eq "unavailable") { return $null }
    return @{mock=$true}
}
function Find-VerifiedBlockmapStage { return $null }
function Stage-BlockmapUpdate { throw "fixture blockmap unavailable" }
function Get-IncrementalUpdatePlan {
    switch ($mode) {
        "bad-metadata" { throw "fixture invalid metadata" }
        "failed-incremental" { return @{steps=@(1)} }
        "failed-chain" { return @{steps=@(1,2)} }
    }
    return $null
}
function Stage-IncrementalUpdate { throw "fixture incremental unavailable" }
function Stage-IncrementalChainUpdate { throw "fixture chain unavailable" }
function Stage-FullUpdate {
    $script:full++
    return @{staged=$true; mode="mock-full"}
}

$ForceFull = $false
foreach ($mode in @("unavailable", "bad-metadata", "failed-incremental", "failed-chain")) {
    $result = Stage-Update
    if ($script:full -ne 0 -or $result.updateAvailable -ne $true -or
        $result.staged -ne $false -or $result.requiresFullConfirmation -ne $true -or
        $result.fullAssetSize -ne $archiveSize -or -not $result.fallbackReason) {
        throw "Full download did not fail closed for $mode"
    }
}
$ForceFull = $true
$result = Stage-Update
if ($script:full -ne 1 -or $result.mode -ne "mock-full" -or $result.staged -ne $true) {
    throw "Explicit full consent must permit exactly one staged download"
}
Write-Output "PASS: four differential failure routes require consent; explicit consent permits a single mocked download"
