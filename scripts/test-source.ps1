[CmdletBinding()]
param(
    [switch]$SkipInstall,
    [switch]$SkipAudit,
    [switch]$SkipNativeBuild
)

$ErrorActionPreference = "Stop"
$Root = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
Set-Location $Root
$env:DEVSPACE_WINDOWS_TEXT_ENCODING = "utf-8"
$ProgressLog = [string]$env:DEVSPACE_TEST_PROGRESS_LOG

function Write-TestProgress([string]$Message) {
    if ([string]::IsNullOrWhiteSpace($ProgressLog)) { return }
    $line = "[{0}] {1}" -f ([DateTime]::UtcNow.ToString("o")), $Message
    [IO.File]::AppendAllText($ProgressLog, $line + [Environment]::NewLine, [Text.Encoding]::UTF8)
}

$Node = Join-Path $Root "runtime\node\node.exe"
if (-not (Test-Path $Node)) {
    & (Join-Path $PSScriptRoot "prepare-ci-runtime.ps1")
}
$Npm = Join-Path $Root "runtime\node\npm.cmd"
if (-not (Test-Path $Npm)) {
    $Npm = (Get-Command npm.cmd -ErrorAction Stop).Source
}

function Invoke-NativeChecked {
    param(
        [Parameter(Mandatory = $true)]
        [string]$FilePath,
        [string[]]$ArgumentList = @(),
        [Parameter(Mandatory = $true)]
        [string]$FailureMessage
    )

    # Windows PowerShell 5.1 may surface a native process' stderr as a
    # NativeCommandError when ErrorActionPreference=Stop even when that
    # process exits successfully. Treat the real process exit code as the
    # authoritative result for every native gate while keeping stderr visible.
    Write-TestProgress "BEGIN $FailureMessage :: $FilePath $($ArgumentList -join ' ')"
    $PreviousErrorActionPreference = $ErrorActionPreference
    $NativeExitCode = 0
    try {
        $ErrorActionPreference = "Continue"
        & $FilePath @ArgumentList
        $NativeExitCode = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $PreviousErrorActionPreference
    }
    if ($NativeExitCode -ne 0) {
        Write-TestProgress "FAIL exit=$NativeExitCode :: $FailureMessage"
        throw "$FailureMessage (exit $NativeExitCode)"
    }
    Write-TestProgress "PASS exit=0 :: $FailureMessage"
}

Invoke-NativeChecked -FilePath $Node -ArgumentList @("scripts\verify-source-tree.mjs") -FailureMessage "Source-tree verification failed."
$env:DEVSPACE_EXPECT_NATIVE_BUDGET = "1"
Invoke-NativeChecked -FilePath $Node -ArgumentList @("--test", "setup/test-media-receipt-isolated.mjs", "setup/test-mcp-http-lifecycle.mjs") -FailureMessage "MCP media delivery and request lifecycle regressions failed."
Invoke-NativeChecked -FilePath $Node -ArgumentList @("setup\test-card-host-interactions.mjs") -FailureMessage "Card Host bridge regression failed."
Invoke-NativeChecked -FilePath $Node -ArgumentList @("setup\test-dev3-local-onboarding.mjs") -FailureMessage "Dev3 local-only setup/secret retention regression failed."
Invoke-NativeChecked -FilePath $Node -ArgumentList @("setup\test-dev3-local-live.mjs") -FailureMessage "Dev3 isolated local OAuth/MCP integration test failed."
Invoke-NativeChecked -FilePath $Node -ArgumentList @("--test", "ui-next/tests/security.test.cjs") -FailureMessage "Electron IPC and secret-isolation regression failed."
Invoke-NativeChecked -FilePath $Node -ArgumentList @("scripts\pack-devspace-core.mjs") -FailureMessage "Portable core packaging failed."

if (-not $SkipInstall) {
    Invoke-NativeChecked -FilePath $Npm -ArgumentList @("ci", "--prefix", "app") -FailureMessage "npm ci failed."
} else {
    # Tests import the installed app/node_modules copy, not vendor/ directly.
    # A freshly packed core with a stale installed copy can therefore produce
    # convincing but completely invalid continuation regressions.  SkipInstall
    # is allowed only when the installed core is byte-identical to the current
    # canonical runtime; otherwise fail before any test is executed.
    $CanonicalCore = Join-Path $Root "vendor\waishnav-devspace\dist\runtime-state.js"
    $InstalledCore = Join-Path $Root "app\node_modules\@waishnav\devspace\dist\runtime-state.js"
    if (-not (Test-Path $InstalledCore)) {
        throw "-SkipInstall requested but the installed Portable core is missing. Run once without -SkipInstall."
    }
    $CanonicalCoreHash = (Get-FileHash $CanonicalCore -Algorithm SHA256).Hash
    $InstalledCoreHash = (Get-FileHash $InstalledCore -Algorithm SHA256).Hash
    if ($CanonicalCoreHash -ne $InstalledCoreHash) {
        throw "-SkipInstall requested but app/node_modules contains a stale Portable core. Run once without -SkipInstall before testing."
    }
    Write-TestProgress "PASS installed Portable core matches canonical source for -SkipInstall"
}

Invoke-NativeChecked -FilePath $Node -ArgumentList @("setup\harden-nested-dependencies.mjs") -FailureMessage "Dependency hardening failed."
Invoke-NativeChecked -FilePath $Node -ArgumentList @("setup\test-native-attachment-wire-receipt.mjs") -FailureMessage "MCP native attachment loopback regression failed."

if (-not $SkipNativeBuild) {
    Invoke-NativeChecked -FilePath $Node -ArgumentList @("setup\build-native-ui.cjs") -FailureMessage "Native UI build failed."
}

Write-Host "==> setup/test-incremental-update.py"
Invoke-NativeChecked -FilePath "python" -ArgumentList @("setup\test-incremental-update.py") -FailureMessage "Test failed: setup/test-incremental-update.py"

Write-Host "==> setup/test-incremental-chain.py"
Invoke-NativeChecked -FilePath "python" -ArgumentList @("setup\test-incremental-chain.py") -FailureMessage "Test failed: setup/test-incremental-chain.py"

Write-Host "==> setup/test-legacy-bootstrap-apply.py"
Invoke-NativeChecked -FilePath "python" -ArgumentList @("setup\test-legacy-bootstrap-apply.py") -FailureMessage "Test failed: setup/test-legacy-bootstrap-apply.py"

Write-Host "==> setup/test-legacy-bootstrap-policy.py"
Invoke-NativeChecked -FilePath "python" -ArgumentList @("setup\test-legacy-bootstrap-policy.py") -FailureMessage "Test failed: setup/test-legacy-bootstrap-policy.py"

Write-Host "==> setup/test-agent-websocket-coalesced.py"
Invoke-NativeChecked -FilePath "python" -ArgumentList @("setup\test-agent-websocket-coalesced.py") -FailureMessage "Test failed: setup/test-agent-websocket-coalesced.py"

Write-Host "==> setup/test-agent-downgrade-guard.py"
Invoke-NativeChecked -FilePath "python" -ArgumentList @("setup\test-agent-downgrade-guard.py") -FailureMessage "Test failed: setup/test-agent-downgrade-guard.py"

Write-Host "==> setup/test-agent-network-lan.mjs"
Invoke-NativeChecked -FilePath "node" -ArgumentList @("setup\test-agent-network-lan.mjs") -FailureMessage "Test failed: setup/test-agent-network-lan.mjs"
Write-Host "==> setup/test-ssh-reverse-tunnel.mjs"
Invoke-NativeChecked -FilePath "node" -ArgumentList @("setup\test-ssh-reverse-tunnel.mjs") -FailureMessage "Test failed: setup/test-ssh-reverse-tunnel.mjs"
Write-Host "==> setup/test-crash-network-resilience.mjs"
Invoke-NativeChecked -FilePath "node" -ArgumentList @("setup\test-crash-network-resilience.mjs") -FailureMessage "Crash/network recovery regression failed."

Write-Host "==> setup/test-agent-ssh-recovery-contract.mjs"
Invoke-NativeChecked -FilePath "node" -ArgumentList @("setup\test-agent-ssh-recovery-contract.mjs") -FailureMessage "Test failed: setup/test-agent-ssh-recovery-contract.mjs"

Write-Host "==> setup/test-updater-repair-123.py"
Invoke-NativeChecked -FilePath "python" -ArgumentList @("setup\test-updater-repair-123.py") -FailureMessage "Test failed: setup/test-updater-repair-123.py"

Write-Host "==> setup/test-update-manifest-graph.py"
Invoke-NativeChecked -FilePath "python" -ArgumentList @("setup\test-update-manifest-graph.py") -FailureMessage "Test failed: setup/test-update-manifest-graph.py"

Write-Host "==> setup/test-rescue-overlay.py"
Invoke-NativeChecked -FilePath "python" -ArgumentList @("setup\test-rescue-overlay.py") -FailureMessage "Test failed: setup/test-rescue-overlay.py"

Write-Host "==> setup/test-release-plugin-layout.py"
Invoke-NativeChecked -FilePath "python" -ArgumentList @("setup\test-release-plugin-layout.py") -FailureMessage "Test failed: setup/test-release-plugin-layout.py"
Write-Host "==> setup/test-release-root-allowlist.py"
Invoke-NativeChecked -FilePath "python" -ArgumentList @("setup\test-release-root-allowlist.py") -FailureMessage "Test failed: setup/test-release-root-allowlist.py"

$Tests = @(
    "setup/test-runtime-cards.mjs",
    "setup/test-memory-workspace-path.mjs",
    "setup/test-ssh-password-hostkey-recovery.mjs",
    "setup/test-windows-app-icon.mjs",
    "setup/test-model-usage.cjs",
    "setup/test-model-dpapi-vault.mjs",
    "setup/test-model-workflow-setting.cjs",
    "setup/test-model-workflow-wire.mjs",
    "vendor/waishnav-devspace/test/model-workflow-gate.test.mjs",
    "vendor/waishnav-devspace/test/model-worker-runtime.test.mjs",
    "vendor/waishnav-devspace/test/agent-runtime.test.mjs",
    "setup/test-runtime-log-ui.mjs",
    "setup/test-portable-ui-workflows.mjs",
    "setup/test-oauth-client-compatibility.mjs",
    "setup/test-standalone-updater.mjs",
    "setup/test-selected-file-diff.mjs",
    "setup/test-online-updater-contract.mjs",
    "setup/test-updater-long-path.mjs",
    "setup/test-blockmap-update.mjs",
    "setup/test-blockmap-plan.mjs",
    "setup/test-release-migration-contract.mjs",
    "setup/test-updater-apply-recovery.mjs",
    "setup/test-prune-obsolete-modules.mjs",
    "setup/test-update-launch-ack.mjs",
    "setup/test-dashboard-live-status.mjs",
    "setup/test-dashboard-probe-concurrency.mjs",
    "setup/test-strict-stop.mjs",
    "setup/test-ui-open-process-safety.mjs",
    "setup/test-tunnel-network-coexistence.mjs",
    "setup/test-network-isolation-contract.mjs",
    "setup/test-core-memory-bounds.mjs",
    "setup/test-native-ui-resilience.mjs",
    "setup/test-native-close-tray.mjs",
    "setup/test-upstream-workspace-reuse.mjs",
    "setup/test-remote-workspace-backend.mjs",
    "setup/test-linux-agent-contract.mjs",
    "setup/test-continuation-guard.mjs",
    "setup/test-continuation-guidance-dev4.mjs",
    "setup/test-continuation-architecture.mjs",
    "setup/test-auto-continuation-toggle.mjs",
    "setup/test-legacy-next-bootstrap.mjs",
    "setup/test-dev9-defaults.mjs",
    "setup/test-host-cutoff-estimate.mjs",
    "setup/test-continuation-wire-contract.mjs",
    "setup/test-continuation-supervisor-scheduler.mjs",
    "setup/test-assistant-turn-completion-contract.mjs",
    "setup/test-resident-turn-recovery.mjs",
    "setup/test-milestone-card-lifecycle.mjs",
    "setup/test-remote-agent-ssh-rescue.mjs",
    "setup/test-session-capabilities.mjs",
    "setup/test-portable-ui-heartbeat.mjs",
    "setup/test-plugin-manager.mjs",
    "setup/test-computer-use-batch.mjs",
    "setup/test-computer-use-broker.mjs"
)
$DevelopmentIteration = 0
$PortableVersion = "0.0.0"
try {
    $manifest = Get-Content -LiteralPath (Join-Path $Root 'VERSION-MANIFEST.json') -Raw | ConvertFrom-Json
    $DevelopmentIteration = [int]$manifest.development.iteration
    $PortableVersion = [string]$manifest.runtime.devspacePortable
} catch {}
$StableNextIsDefault = $PortableVersion -and ([version]$PortableVersion -ge [version]"1.1.62")
$EffectiveNextIteration = if ($StableNextIsDefault) { 999 } else { $DevelopmentIteration }
$NextIsDefault = $EffectiveNextIteration -ge 4
if ($NextIsDefault) {
    Write-Host '==> Electron replacement desktop UI: build and security tests'
    Invoke-NativeChecked -FilePath $Npm -ArgumentList @('run', 'build', '--prefix', 'ui-next') -FailureMessage 'Next UI build failed.'
    Invoke-NativeChecked -FilePath $Npm -ArgumentList @('run', 'test', '--prefix', 'ui-next') -FailureMessage 'Next UI security regression failed.'
    Write-Host '==> setup/test-dev4-ssh-admin.mjs'
    Invoke-NativeChecked -FilePath $Node -ArgumentList @('setup/test-dev4-ssh-admin.mjs') -FailureMessage 'Next UI SSH compatibility regression failed.'
    if ($EffectiveNextIteration -ge 5) {
        Write-Host '==> setup/test-dev5-access-scope.mjs'
        Invoke-NativeChecked -FilePath $Node -ArgumentList @('setup/test-dev5-access-scope.mjs') -FailureMessage 'Dev5 file access scope / operations isolation failed.'
    }
}
foreach ($Test in $Tests) {
    if ($NextIsDefault -and $Test -in @(
        'setup/test-native-ui-resilience.mjs',
        'setup/test-native-close-tray.mjs',
        'setup/test-selected-file-diff.mjs',
        'setup/test-portable-ui-heartbeat.mjs'
    )) {
        Write-Host "==> Historical WinForms-only test excluded from dev4+ installed-UI gate: $Test"
        continue
    }
    Write-Host "==> $Test"
    Invoke-NativeChecked -FilePath $Node -ArgumentList @($Test) -FailureMessage "Test failed: $Test"
}
if ($NextIsDefault) {
    Write-Host '==> setup/test-ui-next-navigation.mjs'
    Invoke-NativeChecked -FilePath $Node -ArgumentList @('setup/test-ui-next-navigation.mjs') -FailureMessage 'Next UI navigation acceptance failed.'
    Write-Host '==> setup/test-agent-flow-layout.mjs'
    Invoke-NativeChecked -FilePath $Node -ArgumentList @('setup/test-agent-flow-layout.mjs') -FailureMessage 'Agent flow card layout acceptance failed.'
    Write-Host '==> setup/test-dev4-feature-coverage.mjs'
    Invoke-NativeChecked -FilePath $Node -ArgumentList @('setup/test-dev4-feature-coverage.mjs') -FailureMessage 'Next UI feature and contrast coverage failed.'
    if ($EffectiveNextIteration -ge 6) {
        Write-Host '==> setup/test-ui-next-close.mjs'
        Invoke-NativeChecked -FilePath $Node -ArgumentList @('setup/test-ui-next-close.mjs') -FailureMessage 'Dev6 real Electron X / cancel / tray / legacy preference smoke failed.'
    }
}

if (-not $SkipAudit) {
    Invoke-NativeChecked -FilePath $Npm -ArgumentList @("audit", "--omit=dev", "--prefix", "app") -FailureMessage "Production dependency audit failed."
}

Write-Host "All source and Portable regression tests passed."
Write-TestProgress "PASS ALL source and Portable regression tests"
exit 0

