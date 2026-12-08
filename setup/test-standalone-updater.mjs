import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const updaterSource = readFileSync(join(root, "setup", "native", "DevSpaceUpdaterApp.cs"), "utf8");
const mainSource = readFileSync(join(root, "setup", "native", "DevSpacePortableApp.cs"), "utf8");
const buildSource = readFileSync(join(root, "setup", "build-native-ui.cjs"), "utf8");
const brandIconSource = readFileSync(join(root, "setup", "native", "DevSpaceBrandIcon.cs"), "utf8");
const updaterExe = join(root, "Update.exe");

assert.match(buildSource, /DevSpaceUpdaterApp\.cs/);
assert.match(buildSource, /Update\.exe/);
assert.match(buildSource, /DevSpaceBrandIcon\.cs/);
assert.match(brandIconSource, /BrandIconFactory/);
assert.match(brandIconSource, /Color\.FromArgb\(73, 91, 246\)/);
assert.match(brandIconSource, /public static void DrawMark/);
assert.match(mainSource, /BrandIconFactory\.DrawMark/);
assert.match(mainSource, /Icon = BrandIconFactory\.Create\(64\)/);
assert.match(mainSource, /_notifyIcon\.Icon = Icon \?\? SystemIcons\.Application/);
assert.match(updaterSource, /Icon = BrandIconFactory\.Create\(64\)/);
assert.match(updaterSource, /--apply-helper/);
assert.match(updaterSource, /Path\.GetTempPath\(\), "DevSpacePortableUpdater"/);
assert.doesNotMatch(updaterSource, /CloseValidatedParentUiAsync/);
assert.match(updaterSource, /parentUiPidAdvisoryOnly/);
assert.match(updaterSource, /_handoffToApply = true/);
assert.match(updaterSource, /_busy && !_handoffToApply && !_allowBusyClose/);
assert.match(updaterSource, /_allowBusyClose = true/);
assert.match(updaterSource, /RunPortableUpdaterAsync\("Stage"/);
assert.match(updaterSource, /_options\.ContainsKey\("resume-staged"\)/);
assert.match(updaterSource, /ValidateStagingPath\(staging\)/);
assert.match(updaterSource, /LaunchTemporaryApplyController\(\)/);
assert.match(updaterSource, /RunPowerShellAsync\(stagedUpdater, "Apply"/);
assert.match(updaterSource, /ReadStagedUpdateMode/);
assert.match(updaterSource, /CanAttemptFullFallbackAfterApplyFailure/);
assert.match(updaterSource, /"-ForceFull"/);
assert.match(updaterSource, /增量安装失败，正在切换完整包兜底/);
assert.match(updaterSource, /Blockmap 差分增量更新/);
assert.match(updaterSource, /仅联网下载缺失块/);
assert.match(updaterSource, /不计入网络下载/);
assert.match(updaterSource, /正在分析本地可复用块/);
assert.match(updaterSource, /正在下载缺失文件块/);
assert.match(updaterSource, /update-progress\.json/);
assert.match(updaterSource, /BackendFailureMessage/);
assert.match(updaterSource, /TryParseLastJsonObject/);
assert.match(updaterSource, /DevSpace update error:/);
assert.match(updaterSource, /FullyQualifiedErrorId/);
assert.match(updaterSource, /源码工作区不执行在线覆盖更新/);
assert.match(updaterSource, /CleanupOldTemporaryControllers/);
assert.doesNotMatch(updaterSource, /schtasks/i);

const checkFunction = mainSource.match(/private async Task CheckForUpdatesAsync\(\)[\s\S]*?\n        }/i)?.[0] || "";
assert.match(checkFunction, /Path\.Combine\(_root, "Update\.exe"\)/);
assert.match(checkFunction, /Process\.Start/);
assert.doesNotMatch(checkFunction, /--root/);
assert.doesNotMatch(checkFunction, /--current/);
assert.match(checkFunction, /--parent-ui/);
assert.match(checkFunction, /TryActivateExistingUpdater\(updater\)/);
assert.match(checkFunction, /WaitForVisibleUpdaterWindowAsync\(process, 7000\)/);
assert.match(checkFunction, /UseShellExecute = true/);
assert.match(checkFunction, /WindowStyle = ProcessWindowStyle\.Normal/);
assert.doesNotMatch(checkFunction, /update-check|update-stage|update-launch/);
assert.match(mainSource, /private bool TryActivateExistingUpdater\(string updater\)/);
assert.match(mainSource, /private async Task<IntPtr> WaitForVisibleUpdaterWindowAsync\(Process process, int timeoutMs\)/);
assert.match(mainSource, /NativeWindowEffects\.ActivateWindow\(/);
assert.match(mainSource, /Update\.exe 启动后立即退出/);
assert.match(mainSource, /7 秒内没有创建可见更新窗口/);
assert.match(updaterSource, /Update\.exe 启动失败/);
assert.match(updaterSource, /backslashes \* 2 \+ 1/);
assert.match(updaterSource, /backslashes \* 2\)/);

mkdirSync(join(root,".test-cache"),{recursive:true});
const temporary = mkdtempSync(join(root, ".test-cache", "devspace-updater-selftest-"));
try {
  const reportFile = join(temporary, "report.json");
  const result = spawnSync(updaterExe, ["--self-test", reportFile], {
    cwd: root,
    windowsHide: true,
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr || result.stdout || "Update.exe self-test failed");
  const report = JSON.parse(readFileSync(reportFile, "utf8"));
  assert.equal(report.standaloneUpdater, true);
  assert.equal(report.mainUiOnlyLaunchesUpdater, true);
  assert.equal(report.tempApplyController, true);
  assert.equal(report.scheduledTaskRequired, false);
  assert.equal(report.progressPolling, true);
  assert.equal(report.validatedUiTermination, true);
  assert.equal(report.parentUiPidAdvisoryOnly,true);
  assert.equal(report.fullFallbackRequiresConsent,true);
  assert.equal(report.transactionalPowerShellBackend, true);
  assert.equal(report.structuredBackendErrors, true);
  assert.equal(report.taskRepairBeforeRestart, true);
  assert.equal(report.rollbackTaskRepair, true);
  assert.equal(report.incrementalApplyFullFallback, true);
  assert.equal(report.programCommitIndependentOfServiceRecovery, true);
  assert.equal(report.preApplyStopMustSucceed, true);
  assert.equal(report.backendErrorParser, true);
  assert.equal(report.brandIcon, true);
  assert.equal(report.windowsArgumentQuoting, true);
  assert.equal(report.blockmapModeLabel, true);
  assert.equal(report.blockmapLocalScanLabel, true);
  console.log(JSON.stringify(report));
}
finally {
  rmSync(temporary, { recursive: true, force: true });
}
