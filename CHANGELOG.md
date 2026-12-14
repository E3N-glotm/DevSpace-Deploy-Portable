# Changelog

## 1.2.3

- Repair stale empty dependency directories left after blockmap upgrades, including already affected 1.2.2 installations.
- Separate local startup verification from tunnel availability and retain the transaction backup on a local startup failure.
- See [1.2.3 release notes](docs/releases/HOTFIX-1.2.3.md).

## 1.2.2

- Return a scoped, paged receipt when an inline media response would exceed the media budget. Small attachments stay inline.
- Release pending MCP admission and readiness waits when a peer disconnects before execution. Preserve existing OAuth denial responses and operation ownership.
- Refresh the six affected production dependency pins and verify the resolved and packaged runtime against the npm security audit.
- See [1.2.2 release notes](docs/releases/HOTFIX-1.2.2.md).

## 1.2.1

- Fix Electron/native updater handoff; avoid terminating processes by stale parent PID.
- Adaptive low-speed Range probe, verified block cache, reusable staging, explicit full-download approval, standalone updater repair asset.
- See [1.2.1 release notes](docs/releases/HOTFIX-1.2.1.md).

## 1.2.0（正式版）

- 累计整合 dev1–dev9：MCP 大响应与断线恢复、并发负载治理、多网卡 SSH 与 Agent 自动恢复、Cloudflare HTTP/2 默认策略、OAuth 生命周期及 Open WebUI 配套补丁。
- Linux Agent 1.1.50 修复 scoped CUDA 后代进程兼容性，保留权限限制并明确 procfs 例外。
- 详细说明：[1.2.0 正式版说明](docs/releases/HOTFIX-1.2.0.md)。

## 1.1.69（正式版）

- 2026-11-20 重制 blockmap 更新路径：仅暂存和事务替换变化文件，保留未变文件原位，缓存仅加速分析，安装后仍执行全量 SHA-256 校验；补齐真实阶段进度并优化 Range 请求。

- 统一兼容 Worker 与原生 Agent 委派入口，新任务均在 Agent 协作工作台中显示并持久保存。
- MCP 调用遵守用户的全局单模型或分组设置，上游传入的单模型参数不能再绕过全局分组。
- 保留旧客户端的任务 ID 别名、结果、用量、工具证据及取消权限兼容。
- 详细改动见 [1.1.69 正式版说明](docs/releases/HOTFIX-1.1.69.md)。

## 1.1.68（正式版）

- 发布模型提供商、Agent 工作台和全局模型组调度，支持通过 MCP 和桌面发起任务。
- MCP 委派继承全局授权，任务控制按对话隔离，并记录取消来源。
- 修复 Agent 压缩历史引起的 Qwen 503、流式输出视图跳动及 Computer Use 操作时机问题。
- 详细改动见 [1.1.68 正式版说明](docs/releases/HOTFIX-1.1.68.md)。

## 1.1.67（正式版）

- 更新远程服务器 SSH 密码后，先验证新凭据，再尝试恢复离线 Agent；在线 Agent 不因修改密码而重启。
- 当服务器 SSH 主机指纹发生变化时，展示 SHA-256 指纹并要求用户核对、明确确认，不自动绕过 SSH 身份校验。
- Agent 身份已撤销时，不会借密码修改重新激活旧身份；提供需单独确认的新身份登记入口。
- 修复 Windows 最小化任务栏、Electron 窗口及托盘图标过小且显示通用程序图标的问题，统一嵌入多分辨率 DevSpace 专用图标。
- 详细改动见 [1.1.67 正式版说明](docs/releases/HOTFIX-1.1.67.md)。

## 1.1.66（正式版）

- 远程 Linux Agent 的受限权限支持独立配置多个可访问目录，不再要求授权目录等于安装目录。
- 显式 Memories 可绑定授权范围内的具体子目录，增加真实路径及符号链接越界检查。
- 修复控制中心最小化或后台恢复后公网状态短暂变黄的问题，后台持续核验公网端点，并防止旧状态覆盖新结果。
- 改善首次初始化超时、重试以及 Cloudflare 入口尚未就绪时的提示。
- 修复生产依赖安全公告，更新 undici、body-parser、ip-address、zod 并通过生产依赖审计。
- 详细改动见 [1.1.66 正式版说明](docs/releases/HOTFIX-1.1.66.md)。

本文件提供版本索引；每个版本的完整设计、修复、测试和兼容性说明位于 [`docs/releases/`](docs/releases/)。

## 1.1.65（正式版）

- 将 1.1.65 dev1 的桌面更新交互提升为稳定发行候选：以检查版本、下载与校验、确认安装三阶段展示更新进度，并通过独立更新窗口承接安装和回滚信息。
- 更新进度桥只发送经过白名单处理的状态字段，避免把本机路径、传输地址和原始诊断信息暴露到渲染层；增量下载复用数据与实际网络下载字节分别统计。
- 重整 GitHub README 首页并将展示图替换为 `docs/assets/superface.png`，旧版长文档单独归档。
- 清除桌面 UI、Portable Manager、核心运行时和发行元数据中的 `dev1` 标记；详细发布说明见 [1.1.65](docs/releases/HOTFIX-1.1.65.md)。
- 为发布前依赖审计更新 MCP SDK、Hono、proxy-addr、brace-expansion 和 fast-uri 的受影响依赖版本，并同步依赖锁文件。

## 1.1.59 dev106（开发中，暂停发布）

- 修复续轮任务页 Host 截断预估编辑区：此前外层 94px、编辑行 43px 的固定高度小于「保存预估」按钮本身加上上下边距/容器 padding 的高度，导致按钮下半部被裁切并出现内部垂直滚动条。编辑区域及历史观测说明改为内容自适应行高，窄窗口允许整组控件换行，移除估算编辑区内部滚动；保持 dev105 的分钟编辑、独立锁定与未锁定动态预估行为不变。

## 1.1.59 dev105（开发历史）

- 续轮任务页面增加 Host 截断时间预估（分钟），可手动输入 1.0–240.0 分钟、保存、独立锁定/解锁。未锁定时新 Host 观测能够动态更新显示，人工刚编辑的未锁定参考值在下一次新的观测前保持；不将原有任务“锁定所选”误认为时长锁定。
- 当前预估值只用于界面参考，不宣称可以更改 ChatGPT Host 的思考时长或覆盖 dev104 的自动续轮判断算法；保留原有自动续轮总开关及人工优先策略，不部署 D-live、不发布 Release。

## 1.1.59 dev104（开发历史）

- 在控制中心顶栏 Computer Use 旁增加独立的“自动续轮”开关，默认开启、持久化到 data/config/auto-continuation.json；关闭后阻止创建新的自动续轮 generation、sender claim 和最终 Host 发送授权，保留人工 MCP 工作、里程碑卡及已启动进程；无需重启服务。
- 设置独立于 Computer Use、隧道与权限配置，并在用户切换后由运行中 MCP 读取，不修改人工优先与现有 Host 续接时长策略；补充默认/关闭/开启/持久化/配置损坏防误开启测试。
- 本版本未改变历史 Host cutoff 推断策略；该策略在长时间不调用工具的模型思考情形下仍有错误判定风险，正式稳定版须将这一风险单独验收，不得因开关功能通过就宣布完成。

## 1.1.59 dev103（开发历史）

- 已真实观测 manual→synthetic→synthetic 同一任务、同一进程句柄跨轮接管，持续进程最终 exit 0；人工优先的真实并发插入及 Host 截断归因仍待单独验收，不能据此宣告全部完成。
- 只读卡片投影将同一任务中已获得模型 ACK 的 canonical synthetic generations 计入“续轮”数字；旧计数字段及预算、Host 发送和锁保护不变，待部署后再实测可见卡片。
- 继续保留 dev102 严格停止的精确监听进程身份修复；当前只在 E 盘原有源码目录迭代，D-live 暂不升级，1.1.60 继续禁止发布。

## 1.1.59 dev102（开发中，暂停发布）

- GitHub Windows CI 再次复现 strict-stop：`stop-local` 50 秒后仍有 PID 6760 监听 `127.0.0.1:17689`。继续延长 timeout 没有意义。dev102 将“监听目标 MCP 端口且同一 PID 同时被 Portable root ownership snapshot 证明归属”的进程保存为 `(PID, CreationTicks)` 精确身份；即使 hosted Windows 在退出期丢失/改变 CommandLine，也只对这个已经证明归属的同一进程实例继续直接终止，PID 重用或根目录外的未知监听者仍 fail-closed。
- 该精确 listener identity 在原 process-stop 窗口和后续 kernel port-drain 窗口都生效，解决“进程签名先消失、socket 仍真实占用”的 CI 竞态，而不是再堆叠等待时间。
- 保留 dev101 stale process resume 抑制、dev100 首 status transport 重试和 dev99 durable process 恢复；1.1.60 继续禁止发布。

## 1.1.59 dev101（开发历史）

- generation 44 实机恢复时发现 checkpoint 中旧 `proc_963...` 已完成且 `watchProcessHandles=[]`，但 `evidence.pending` 仍被投影成 `nextExecutableStep`。dev101 在 synthetic ACK 投影时用 durable resume operations 识别具体历史 processHandle；若该 handle 已不在当前 watch set，则丢弃这条陈旧 process 指令，避免下一轮重复 attach 已结束进程或被旧步骤带偏。
- 保留 dev100 的首个 status transport-failure 同轮重试规则与 dev99 的 completion-driven durable process 恢复；稳定前继续禁止 1.1.60 Release。

## 1.1.59 dev100（开发历史）

- generation 42 实机证明 `ui/message` 已 accepted，但模型首个 `continuation_task status` 在到达 DevSpace 服务端前被 Host/connector internal error 丢弃：generation 无 `turn_acked_at`，对应时间窗内 `structured_tool_calls` 为 0。该失败不能由服务端重放可见 user message，否则可能制造重复模型轮。
- synthetic 可见 handoff 与隐藏 context 现在明确要求：首个 status 若仅遇到 tool-internal/connector transport failure 且尚未 ACK，在同一模型轮内重试相同 status，最多 3 次；一次传输错误不能结束自动续轮。deliveryToken 仍只在 ACK 成功后立即消费，避免重复授权。
- 保留 dev99 已实证的 completion-driven durable process 恢复：工具结果丢失但进程真实启动时，processHandle 仍持久化并可由后续轮 attach/poll；稳定前继续禁止 1.1.60 Release。

## 1.1.59 dev99（开发历史）

- completion-driven 长进程现在在工具结果离开服务端前持久化 processHandle；若 Host/连接器丢失工具结果但命令已真实启动，下一 synthetic ACK 会优先暴露该 handle，并要求 attach/poll 既有进程后再决定是否重跑。
- synthetic ACK 新增有界 `nextExecutableStep`，仅从持久 checkpoint 的 `evidence.pending/nextStep` 投影具体下一步，避免恢复轮只拿到宽泛里程碑和不可执行的 progress fingerprint。
- 该长进程持久化不赋予 completion-driven resident 后台唤醒语义：显式 `watch-process` 和 process-completion wake 仍保持 resident-only，避免后台进程完成时打断正在推理的模型轮。
- `ui/message` 已接受但模型未 ACK 仍视为 delivery-ambiguous，不盲目重发可见用户消息；稳定前继续禁止 1.1.60 Release。

## 1.1.59 dev98（开发历史）

- 保留当前代码及修复历史，撤下 1.1.60 发布线，继续作为 1.1.59 dev 迭代。
- generation 23 实际只产生一次 post-ACK 实质调用（930→931），后台压测进度不构成模型持续工作的证据。
- 统一中英文续轮消息并去掉任意阶段总结诱因；未完成 synthetic 只能在服务端报告 Host cutoff 交接窗口时签署 turn-complete，四次调用或部分测试进度不再放行。
- underfloor 静默仅作诊断，不能推断 Host 已结束；保留历史状态兼容、sender revision fence、同卡自愈、紧凑 resume 上下文及 strict-stop 修复。
- dev98 修正 dev92–dev97 的 sender 授权边界：protocol epoch 才是 wire 兼容性硬门槛；同 epoch 的 Workspace App asset revision 漂移继续记录为 provenance/diagnostic telemetry，但不再因为构建 hash 不同撤销 sender。仍严格要求非空 revision、当前 task/card generation/mount token、当前 server boot、fresh heartbeat、manual takeover fencing 和 authorize-delivery CAS。该修改针对实机已确认的“Host 保留旧 iframe、却不可靠重挂同 generation 卡片”死锁，不回退此前长轮执行、早退防护和 stale generation CAS。
- 真实长轮与连续交接仍需验收，不因单元测试通过宣告稳定，不发布 Release。

## 1.1.60（发布已撤回，以下为开发历史）

- dev93 根据最终验收现场的 generation 10/11/12 零工作记录继续收口：三轮都已由
  Host 成功创建并完成 synthetic status ACK，但数据库中的
  `substantive_baseline_count=542`、`substantive_activity_count=542` 完全未增长，
  之后只能等 learned Host cutoff 才生成下一轮，说明这些截图并不是“只是没显示文字”，
  而是真正的 status-only 空轮。为降低这种模型侧退化概率，首个 synthetic ACK 和
  `updateModelContext` 不再回放不断增长的完整 resume operation 历史，只保留最近 4 个
  具体操作并对 command/resultSummary 做有损长度上限；完整 evidence、历史操作和 generation
  CAS 仍只保存在 RuntimeState，不丢失可追溯性。wire ACK 继续保持 7421 bytes 并通过
  cached-schema/epoch12-13 兼容回归。同期 GitHub hosted Windows 再次证明 `netstat`
  可在实际进程退出后短暂保留 LISTENING 行；stop-local 的真实契约改为“Portable MCP
  进程已消失且内核立即可重新 bind 本地端口”。若 bind 成功则把残留 netstat 行视为陈旧
  诊断视图；若端口仍被真实/无关进程占用则 bind 失败并继续 fail-closed。新的 bind-probe
  strict-stop 本地连续 20/20 通过。
- dev94 补上 dev93 热部署实机立即暴露的同卡自愈缺口：exact asset-revision fence
  能正确拒绝旧 iframe，但此前 lifetime card 已是 VERIFIED，拒绝后仍不会重新请求
  continuation_anchor，导致 sender 永久停在 NEED_REBIND，直到下一次人工消息碰巧轮换新卡。
  现在仅在当前卡尚无其他新 sender、且确认发生 sender-asset-revision-mismatch 时，把同一
  card generation 的 mount 状态降回 UNMOUNTED，同时保留原 mount token/generation；
  下一次 status 明确返回 reanchorRequired，新的 revisioned resource URI 可以在**同一张卡**
  上重新挂载当前 coordinator。不会增加 milestone/card generation，也不会让旧 iframe
  越过 revision fence；若当前新 sender 已绑定，迟到旧 iframe 也不能触发降级。
- dev95 根据 GitHub hosted Windows run 35318942006 的真实失败继续收口 strict-stop：
  该 runner 在 Portable 进程已消失后仍让 127.0.0.1 listener 保持不可重新 bind 超过原
  20 秒窗口，因此不是单纯 netstat 文本滞后。进程清理预算仍保持 20 秒，但仅在“已无
  Portable MCP 进程、listener 仍残留”的 Windows 内核端口 drain 阶段额外给 30 秒，
  每 250 ms 直接做 bind probe；一旦可 bind 立即成功，真实占用则直到总窗口结束仍
  fail-closed。strict-stop harness 的外层 timeout 相应放宽到 90 秒，避免测试先于产品
  的最坏路径结束。
- dev96 针对真实 generation 19 再次出现的“synthetic 已 delivery+ACK，但仅执行 2 次
  substantive DevSpace 调用后约 57 秒结束且没有 turn-complete”增加窄化的 underfloor
  watchdog。它不是恢复旧的通用静默/orphan 推断：只作用于 completion-driven、
  synthetic-active、仍低于 4 次强制工作下限、无 watched process、无 in-flight model
  request 且当前 sender 已验证可用的轮次。90 秒仅记 SUSPECTED_STALL，持续到 120 秒才
  将该违反执行契约的轮次标记为 underfloor orphan，并在 10 秒 quarantine 后允许同一
  workset 创建下一 synthetic generation；达到 4 次工作的健康 synthetic、resident
  监控轮、人工轮和真实长工具调用仍不会被静默规则续轮。这样把“短轮后永久卡住”的路径
  收敛为自动重试，同时继续保留长期思考/人工优先级保护。
- dev92 fixes the live-only stale Workspace App sender regression exposed after
  the dev91 hot deployment. The real generation-6 continuation was delivered
  and ACKed but performed zero substantive DevSpace work because an older
  same-protocol iframe was still allowed to rebind after the MCP restart and
  therefore sent the pre-dev91 continuation prompt. Sender protocol epoch now
  remains the broad wire-ABI gate, while the immutable Workspace App asset
  revision is also an exact executable-authority gate: revision drift is
  rejected as `sender-asset-revision-mismatch`, cannot heartbeat or protect a
  CLAIMED generation, and must be replaced by the current revision on the same
  card generation. The release CI also exposed a rarer Windows stop-local race:
  after the service command line disappeared, `netstat` could keep reporting
  the same listener PID while the first `taskkill /F` had not actually removed
  that exact process instance. The bounded stop loop now retries only a listener
  whose PID and CreationDate still match the already-proven service instance;
  recycled or unrelated listener PIDs remain fail-closed.
- dev91 修复 1.1.60 tool-only synthetic 策略在真实网页中暴露的两个相邻 P0：自动续轮可以持续调用大量工具但整轮没有任何可见 assistant 输出；随后如果模型结束而里程碑仍未完成，又因为 synthetic turn-complete 被硬性禁止而无法签署阶段边界，导致没有下一轮 READY。现在恢复与人工“继续”一致的 model-owned stage boundary：synthetic 首轮仍必须先完成 status ACK 并至少执行 4 次 post-ACK 实质操作，且 4 次只作为 anti-idle 下限，不能作为结束理由；当一个真实、连贯的工作阶段完成后，synthetic 可调用 turn-complete，随后必须给出简短可见进展摘要，若仍有未完成里程碑则 completion-driven 自动创建下一轮。普通进度占位、空 final、少量快速工具调用后提前结束仍被禁止；Host 工具间文本渲染不可靠，因此可见性依赖合法阶段摘要，而不是中间 prose。该调整不重新启用 quiet/lease/orphan 推断，不会在模型仍思考/回复时凭静默抢占。
- 最终发布收口修复两处实机/CI 边界：① generation 40/41/51 证明旧的“实质工作开始后允许中间进度文字”仍可能被当前 ChatGPT Host 当成真实 assistant final，表现为 ACK 后 0～2 次工具调用便只回复“继续/继续处理中”并停止；因此 runnable synthetic turn 现在全程改为 **tool-only**，status ACK 后及每次实质工具结果后，下一个模型输出都必须继续调用实质 DevSpace 工具，直到里程碑终态、真实外部阻塞或 Host 截断，milestone card 与原生工具卡作为工作中可见进度。② Windows `ParentProcessId` 在父进程退出后会保留旧 PID，而该数字可被新进程快速复用；strict-stop 现在把 `CreationTicks` 纳入进程身份并拒绝“父进程创建时间晚于子进程”的伪祖先关系，避免 GitHub Runner 上 Portable-owned orphan 因 PID reuse 被错误排除。新增 generation 40/41/51 tool-only 回归、wire 门禁和 strict-stop PID-reuse 契约；本地 strict-stop 连续 12/12 通过。

- dev90 收紧 dev89 部署后现场核验发现的最后一个 Computer Use 热关闭竞态。dev89 已把服务端 tool guard、broker 和 Native worker 都改为 fail-closed，但 Native worker 的 `_computerUseRuntimeEnabled` 仍来自 15/30 秒 `ui-runtime-poll` 内存快照；若请求在“关闭”前已通过服务端 guard，却在“关闭”后才落入 Native queue，理论上仍存在一个最多 15 秒的陈旧执行窗口。dev90 让 Native queue 在每次执行前直接读取实时 `data/run/ui-session.json`，同时校验当前 `leaseId`、`computerUseEnabled=true` 与未过期 `expiresAt`；FileSystemWatcher 在 Computer Use 关闭时仍保持事件监听，只用于把迟到请求立即消费为失败，绝不留到后续重新开启时执行。该 watcher 无轮询开销，保留 dev89 的低唤醒目标。自动续轮 runtime-state/coordinator/sender 授权链仍未修改，并继续通过 continuation guard/architecture/wire/ATCC/resident 回归锁定。
- dev89 优化 Portable 空闲功耗并修复 Computer Use 热关闭后的权限竞态。Native UI 不再以 1.5s heartbeat、3s dashboard、5s continuation-list 三组独立短命 Node 查询叠加轮询，而是合并为单个 `ui-runtime-poll`：前台默认 15s、托盘 30s，只有当前显示状态页时才读取 dashboard、只有显示续轮页时才读取 continuation 列表；页面切换仍会快速触发一次刷新。Computer Use 的 15ms 文件队列轮询改为 `FileSystemWatcher` 事件驱动，500ms 兼容 broker 仅保留非 Native UI fallback。关闭 Computer Use 时 active UI lease 会立即写入 `computerUseEnabled=false`、取消尚未执行的队列请求并停止 broker；服务端 Computer Use tool guard 改为读取实时 lease，而不是 MCP 启动时的静态 config；Native UI 在 claim 请求、逐步 SendInput 与截图前均再次检查实时开关，防止旧请求/竞态继续操控桌面。自动续轮 supervisor、runtime-state、sender/ACK/Host-cutoff 授权链未改动，并通过 continuation guard/architecture/wire/ATCC/resident 回归锁定。
- dev88 修复 Remote Agent 本机 SSH 安装/更新在目标 SSH 用户名为 `root` 时被 Linux Agent 安装器拒绝的问题。安装器新增显式 `--allow-root-service` 能力，但默认安全策略不变：普通 root/sudo 执行仍优先回退到 `ubuntu`，没有普通用户且未显式 opt-in 时仍拒绝以 root 启动 Agent。Portable 的本机 SSH 安装、显式更新和后台自动救援只有在保存/编辑的 SSH 用户名本身严格等于 `root` 时才自动追加 `--user root --allow-root-service`；非 root SSH 用户的生成脚本完全不追加该能力。这样支持 root-only 服务器，同时不扩大普通用户和 sudo 安装路径的权限边界。补充 native self-test、SSH rescue contract 与 Linux Agent installer contract，分别锁定 root opt-in、ordinary-user 不携带 opt-in、ubuntu fallback 和默认 root 拒绝行为。
- dev87 修复 dev86 长 synthetic 实机验收中再次暴露的“未收到 Host timeout / 未签署 stage-complete，却因 DevSpace 工具静默自动续轮”竞态。真实 generation 6 在 `02:41:38.019Z` ACK 后持续实质工作到 `03:03:47.850Z`，substantive count 从 289 增至 344；随后服务器在没有 Host timeout signal、没有 model-signed completion 的情况下，于 `03:06:52.027Z` 以 `synthetic-active-orphan-inferred` 关闭该轮并生成 generation 7，直接违反“思考/回复/纯推理期间不得被自动续轮打断”的验收标准。dev87 删除 cadence/quiet-based `syntheticActiveOrphanFallback` 的授权能力，不再创建新的 `ORPHANED` assistant turn，也不再让工具静默生成 READY；历史 dev86 已落库的 ORPHANED 行仍保留只读/撤销兼容，避免热升级破坏旧状态。自动续轮授权重新收口到两类：模型明确签署阶段结束，或 Host timeout 恢复（明确 Host timeout；当前 Host 无 timeout 生命周期信号时仅保留至少两次紧密聚类 cutoff 样本、超过历史 cutoff+自适应 margin、精确当前 lease 且无 DevSpace request in-flight 的既有窄 fallback）。同时确认 ChatGPT Host 在一个未结束 assistant turn 内只即时渲染工具调用卡，工具之间的 assistant 过程文本不会稳定显示成独立消息泡泡，因此 dev86 的“允许中间进度文字”不能作为 UI 可见性保证；DevSpace 不以人为缩短 turn/频繁 final 来换取文字可见性，继续由单张 milestone card 的 RUNNING 状态与工具卡反映工作中。
- dev86 修复 dev85 真实 synthetic 长轮次中“持续工作但网页只剩工具调用卡、缺少可见过程文字”的执行契约歧义。现场 generation 3 已真实 ACK 后持续约 24m20.8s、substantive_activity_count 从 34 增至 170，说明并非旧 P0 的“无思考/无工具”；但首次 synthetic status 的 requiredBeforeFinal 文案同时写有 `Do not answer, summarize progress`，会把“禁止 progress-only final”误读成“整个长轮次禁止可见进度”。dev86 保留 ACK 后必须立即实质工作、禁止 status/progress-only final、synthetic runnable milestones 不得提前 turn-complete 等所有持续执行门禁，同时明确允许并鼓励长轮次中的简短 user-visible in-turn progress，且要求进度后继续调用实质工具，不暴露私有 chain-of-thought。新增 guard/wire contract 约束，防止未来再次把“过程可见性”和“禁止提前 final”混为一条禁令。
- dev85 修复 dev84 正式部署后真实 g24 卡片仍复用 dev83 Workspace App 正文的问题。实机只读 SQLite 证据显示 g24 已 VERIFIED、sender ACTIVE、server boot 已切到 dev84，但 sender_asset_revision 仍为 dev83 `31d80bb2ae2b0218`，证明 Host 可跨 MCP restart 保留旧 descriptor/App 文档；因此不能把 dev84 的 READY 快路径视为已加载。continuation_anchor 现在保留静态 descriptor 的 Host-proven 主 Workspace App URI，同时在成功 tool result 的 standards-first `ui.resourceUri` / `ui/resourceUri` 中发布 revision+card-generation 唯一资源 URI，强制新 milestone card 获得新的文档 cache key；结果层明确不再发布第二个 legacy `openai/outputTemplate`，避免恢复 dev15 曾出现的未挂载 result shell。通用 sender-capability wrapper 对 continuation_anchor 同样禁止补回 legacy outputTemplate。新增红/绿回归锁定 stale-descriptor 热升级场景；真实验收仍要求新卡 sender_asset_revision 与 dev85 expected revision 一致后，才允许继续验证 READY→claim→delivery→ACK→持续工作。
- dev84 根据 dev83 generation 25 的真实失败记录修正验收结论：READY 持续 312.974 秒没有 claim，期间 sender 曾恢复 ACTIVE 和 heartbeat，因此不能仅凭无 claim 断言 iframe 全程冻结。增加永不返回的 Host 展示/重复控制调用回归，复现 READY 消费路径的本地阻塞；已获得 READY 的 bind/status 路径直接进入 sender claim，不再重复挂载确认、heartbeat 与 status，展示模式请求退出调度关键路径，最终 authorize-delivery、manual-wins 与发送唯一性保持不变。撤销未证明能恢复 App 的全 session tools/resources list_changed 广播，保留真实 capability 记录与既有 iframe wake；新增不包含 token 的 READY-bind/claim 结果事件，以区分 Host/RPC 阻塞和服务端拒绝。隔离回归不等同于真实 Host 连续续轮通过。

- dev83 针对 dev82 两类实机失败继续收口自动续轮：① generation READY 已生成但 transcript Workspace App iframe 在 assistant turn 结束后被 Host 冻结，近 6 分钟无人 claim；② `ui/message` 已进入 Host 后 resumed assistant 仍可能只做一次 status/极少工具调用便短 final，而人工只发“继续”时可持续工作数分钟到 Host 截断。`McpSessionRegistry` 现在关联每个真实 MCP session 的 `McpServer`、协议版本、client capabilities 和 client version，并记录 `mcp.client.capabilities`；真实 `openai-mcp 1.0.0 / 2025-11-25` 连续 session 均确认 `sampling=false`，排除 server-side `sampling/createMessage` 作为当前 Host 的 durable dispatcher。READY / ACK-retry-due 时，server 额外向声明 MCP App extension 的活跃 Host session 发送标准 `tools/list_changed` + `resources/list_changed` metadata wake，并记录 `continuation-host-metadata-wake`，尝试在历史 iframe 已冻结时让 Host 重新发现/rehydrate App；该 wake 不携带 task/token，也不能绕过 sender generation CAS。Host-visible synthetic user turn 同时缩回接近人工“继续”的三行 envelope，只保留 DevSpace 激活提示、一次性 deliveryToken 和首个 status 握手，stale/self-suppression、4-op floor、manual-wins、final gate 等完整契约移回 `updateModelContext` + status 返回，避免可见消息本身被模型误读成状态/协议通知。新增 sampling capability 正反 wire fixture、metadata-wake guard、compact-visible-trigger 回归；session metadata 生命周期/内存边界、epoch compatibility、ATCC/resident/long-think/manual-wins 语义保持不变。
- dev82 修复 dev81 D-live 热升级验收暴露的 Host Workspace App 双层缓存死锁。实机 g13/g14 都证明 ChatGPT 可在新的 iframe 中继续复用旧工具 descriptor/outputTemplate 及旧 App 正文，因此 dev81 将整个 `assetRevision` hash 作为 sender authority fence 会让同协议的缓存 iframe 永久进入 `UPGRADE_REQUIRED`，即使新卡 generation 也无法自愈。dev82 恢复清晰的兼容边界：`sender protocol epoch` 是执行 ABI，真正不兼容的 sender 改动必须显式 bump epoch；`assetRevision` 仍强制上报并持久化，但只用于 provenance/`assetRevisionDrift` 诊断，不再阻断 bind、heartbeat、claim protection 或 sender eligibility，也不计入 `upgradeRequiredCount`。协议 epoch、server boot、card generation、mount token、heartbeat freshness、generation/turn CAS 与人工接管保护全部保持 fail-closed。新增同 epoch 旧 revision 在 MCP restart/hot update 后重绑、heartbeat、doctor drift 以及真实 MCP wire 回归。
- dev81 修复真实两小时监控验收中复现的 `ui/message accepted` 但 resumed assistant 未执行 mandatory `continuation_task status` ACK、直接普通 final 的 P0 续轮断链。Host transport accepted 现在仅表示 delivery，短 ACK 健康截止只标记 `execution-unconfirmed`，绝不以 45/60 秒无 ACK 直接重发可见消息；若 Host 没有 assistant-final receipt，则只有精确生命周期证据或既有“两次独立、紧密聚类真实 Host cutoff + 当前 generation/token + 无 model request in flight”的严格安全边界到达后，才原子 supersede 未确认 generation 并生成一个新的 READY，旧 token 的迟到 assistant 必须 `staleSyntheticTurn/suppressVisibleFinal` 自抑制。synthetic trigger 同步明确为立即执行请求，首个 DevSpace status 握手前禁止普通进度/final。另将 sender `assetRevision` 从仅 provenance 提升为当前 Workspace App 执行代码的 authority fence：同 epoch 但旧 revision 的 bind/heartbeat/eligibility 统一 fail closed 为 `sender-asset-revision-mismatch`，doctor 按卡片去重计入 upgrade/rebind 问题；当前 revision 可复用同一 card generation 重新绑定，不制造重复里程碑卡。新增 no-ACK direct-final、严格 cutoff 恢复、迟到 ACK、自抑制、旧 revision rebind 与真实 MCP wire 回归。
- dev80 修复两个隔离回归已复现的发送生命周期竞态：coordinator 在 authorize-delivery 等待期间被 dispose/supersede 后，force/skipPrepare 不再允许旧实例恢复发送，实际 Host 调用前同步检查本地生命周期，保留发送前服务端 CAS；迟到的 accepted/rejected/failed/unknown 回执不能回退已经 DELIVERED、ACK、工作中或关闭的 generation，也不能重新触发人工接管前的 workset。sender wire 未变化，继续兼容 epoch12/13。dev79旧会话generation7授权后无回执的实机原因仍未证实，不能以这些隔离修复替代真实跨轮验收。

- dev79 修复 dev78 实机已产生 inferred timeout / READY 后，缓存 epoch12 sender 被 epoch13 常量拒绝的发送阻断。已核对 dev77 与 dev78 coordinator 的差异仅为 epoch 常量，sender wire 与发送前 authorize-delivery 契约一致；服务端保留 epoch13，两个 App bridge 明确兼容 epoch12并归一化到13，asset revision继续记录实际缓存来源，RuntimeState的card/boot/turn/generation CAS及人工接管保护保持有效。epoch11及未知未来版本仍拒绝。修正 wire 回归中无效 asset revision 导致只测到 schema 校验的问题，使用有效revision验证真实版本拒绝，并对epoch12/13分别测试timeout、人工接管、发送结果与synthetic ACK。dev78的seq459519/459520只证明服务端推断超时并生成READY；完整自动续轮、持续工具工作和跨轮长时验收仍须取得独立实机证据。
- dev78 修复 dev77 真实 D-live 验收暴露的两个架构缺口。第一，恢复并收紧 server-only clustered Host cutoff fallback：单次/离散历史时长仍仅作 telemetry，只有至少两次独立且紧密聚类的已确认 cutoff 样本、精确当前 turn lease、当前无 model-originated request 且超过自适应 post-cutoff margin 时，completion-driven/resident 才可推断 TIMED_OUT；resident 的 watched external process 与 assistant-turn lifetime 解耦，不再阻断静默 Host 硬截断恢复。若模型在 learned survival boundary 后重新产生实质 DevSpace 活动，旧 cutoff regime 立即失效，并撤销尚未消费的 inferred READY/CLAIMED generation，恢复原 manual/synthetic generation，避免 Host 窗口变长时被旧历史抢占。第二，sender/runtime 行为协议已变化，因此 sender protocol epoch 从 12 升至 13，并停止把旧 epoch 11/12 iframe 归一化为当前协议；旧 dev76/dev77 App surface 必须 UPGRADE_REQUIRED 后由新 surface 重绑。asset revision 仍只作 provenance，不把纯展示资源变化误判为 ABI 不兼容。新增 resident 跨 synthetic cutoff、误判撤销和 watched-process 不阻塞恢复回归；真实 D-live 再验收前不宣告最终 PASS。
- dev77 收口“长期进程监控 + 模型 Host 截断/正常阶段结束后继续工作”的 resident 续轮架构。resident 现在具备完整 Assistant Turn Completion Contract 与 verified Host timeout 恢复能力，同时独占 watched-process/stage wake 语义；外部进程运行或结束不再刷新模型活动租约、阻止模型轮恢复或直接结束仍在生成的模型轮。明确轮次结束后 synthetic generation 不再等待 30 分钟 ownership lease 才释放，单纯 owner lease 过期仍不能授权新 Host turn。现代 ContinuationGeneration 从 explicit wake/end reservation 起成为唯一 sender authority，封死旧 task-level claim/release 与 READY/CLAIMED generation 的双协议竞态；Host 已接受但模型尚未 ACK 时只产生健康信号，禁止可见消息重发。修复 disposed/superseded milestone card 的异步 toolresult finally 仍可重新启动 250 ms supervisor 的生命周期竞态，避免旧卡片后台复活造成抖动/重复活动。新增 resident 专项回归，并将 ACK、manual takeover、verified timeout、process wake 等旧 task-level sender 测试迁移到 generation sender CAS。dev77 源码回归需同时通过 resident、ATCC、architecture、wire、guard 及 milestone/runtime/portable UI 组合测试；真实 D-live 验收前不宣告最终自动续轮 PASS。
- dev76 修复 dev75 真实续轮验收中新发现的 owner projection 漂移：canonical projection recovery 可能把兼容任务行恢复为 manual/空 `delivery_owner`，但当前 active Workset 的权威 generation ledger 仍保留已 ACK 的 synthetic `WORK_REQUIRED` generation。旧 manual takeover 只检查 `continuation_tasks.delivery_owner`，因此 stale synthetic generation 可跨越新的人工消息继续存活，并阻止随后 `turn-complete` 预置新的 READY，表现为用户等待数分钟仍无自动续轮。manual takeover 现在同时查询当前 active Workset 的权威 synthetic generation（READY/CLAIMED/DELIVERING/DELIVERED/TURN_ACKED/WORK_REQUIRED），只要任一仍存活即执行同一原子 supersede/fence；新增 production-equivalent 回归，故意制造 task owner=manual、generation owner=synthetic/WORK_REQUIRED 的漂移，要求 takeover 后 generation=SUPERSEDED 且 active synthetic count=0。保留 dev75 的 await-user、manual-wins、synthetic-execution-v3、resume capsule 与 learned pre-cutoff 语义；最终通过源码回归、部署和真实 READY→claim→send→ACK 验收前不宣告自动续轮整体 PASS。
- dev75 增加 migration 35 和有界执行上下文 capsule，由实质工具操作自动更新，并通过 synthetic-execution-v3 ACK 与发送前最终 model context 交接。历史 cutoff 与 delivery 延迟仅用于自适应提前交接提示；模型签署后仍需精确 turn lease、完成宽限期及发送前授权复核，READY/CLAIMED 本身不能证明原轮已结束。补齐 timeout-recovery 提前交接的签署、状态推进、sender 授权与旧 schema checkpoint 兼容路径。新增显式 await-user 控制，在用户接管时保留未完成里程碑并停止自动续轮，后续人工请求恢复 RUNNING；iframe 重连不能撤销用户接管。源码测试与真实 Host 验收分别记录，不能由 ACK 成功或后台进程时长推断模型持续工作通过。
- dev74 修复 dev71 引入 compact synthetic ACK 后出现的 P0 级执行交接回归。dev71 将首次 resumed `status` 压缩为通用 `synthetic-ack-v1 / SUBSTANTIVE_DEVSPACE_WORK`，虽然降低了历史 evidence 载荷，但 generation 12 的真实现场证明模型可以在 ACK 后 0 次实质工具调用就直接结束/空输出；真正完整的 pre-final barrier 只有后续普通工具调用后才会注入，因此无法保护“ACK→第一次工具调用”这一段。dev74 将 ACK 升级为有界的 `synthetic-execution-v2`：保留完整 evidence 在服务端，但恢复 objective、required/completed milestones、精确 nextMilestone 和机器可读 executionContract；Host 可见首文本块在 JSON 前明确要求 `CALL_SUBSTANTIVE_DEVSPACE_TOOL_NOW`，规定 ACK/status 不是工作，禁止 ACK 后总结、空 final 或停止，并要求持续推进所有 runnable milestones。新增真实 MCP wire 与 guard 回归，专门覆盖 generation-12 式 ACK→0-tools→blank-final 路径，同时维持大历史 evidence 不进入 ACK 的体积约束。该修复只解决执行交接，最终 PASS 仍必须依赖 D-live 真实 automatic continuation 重新证明 ACK 后持续实质工作与手动轮相近的执行时长。
- dev73 修复 `timeout-recovery` 任务在里程碑已经全部完成时仍保持 `RUNNING` 的终态不一致：verified checkpoint 的自动收口不再只允许 `completion-driven`，而是对 `completion-driven` 与 `timeout-recovery` 统一执行 `SUCCEEDED`、归档 workset/generation 并清除活动指针；`resident` 继续保持长驻语义，不因单个阶段里程碑完成而自动终止。针对 dev72 实测 `READY→CLAIM=29.061s`、`READY→send=41.560s` 的延迟，wake SSE 现在显式 `flush()` 并发送 `X-Accel-Buffering: no`，Workspace App 在 EventSource 之外并行保持 streamed-fetch wake hedge，避免后台 iframe 的 timer/EventSource 调度或代理缓冲成为唯一 READY 发现路径；advisory `updateModelContext` 与 durable generation claim 并行，最终 `authorize-delivery` CAS 仍严格位于不可逆 `ui/message` 之前，因此人工接管优先级与 exactly-once generation fencing 不变。新增 timeout-recovery 5/5 自动终态、SSE 去缓冲、fetch-stream wake 与并行 claim/context 的回归。源码回归通过不代表真实时延通过，D-live 部署后仍须重新测量 `READY→claim→authorize→send→synthetic ACK`，目标 `<10s`、fallback `≤45s`。
- dev72 修复 dev71 真实自动续轮验收暴露的 sender sibling-rebind 延迟竞态：同一可见卡片存在多个存活/重建 iframe 时，新的 sender bind 不再无条件把旧 sender 已领取且仍在 45 秒 claim lease 内的 `CLAIMED` generation 退回 `READY`。仅当当前 sender 同时满足当前 server boot、协议 epoch、卡片 generation、ACTIVE lease、90 秒内 heartbeat 且 generation claim 尚未过期时保护原领取；竞争 iframe 返回 `sender-claim-owned-by-live-sender` 与原 claim deadline，不改变 card sender/generation/token。claim 过期、sender heartbeat 过期、服务重启、协议/卡片 generation 漂移或 sender lease 失效时仍允许 replacement sender 接管并复用既有 release-to-READY/DELIVERED 恢复路径；人工 `manualTakeover` 继续拥有更高优先级并可立即撤销 synthetic ownership。新增 live-claim 保留、claim-expiry 接管和 heartbeat-stale 接管动态回归，并保留 dev71 compact synthetic ACK 与 selective tool discovery。源码回归通过不等价于真实续轮延迟通过，部署后仍需重新测量 `READY → claim → send → synthetic ACK`。
- dev71 精简 synthetic 启动控制面：普通工具注册描述中的 task-control 前置约束保留，但不再包含 `continuation_task` 字面命中，避免按该名称发现工具时展开整组 schema；成功 synthetic 首次 ACK 仅返回任务身份、目标、未完成里程碑、工作指令和结束约束，不重复返回历史 evidence。完整状态继续保存在 RuntimeState，普通/只读诊断及失败路径保持原协议。新增真实 MCP wire 回归，检查工具名称发现唯一性、大历史 ACK 大小、证据不丢失、token/tokenless ACK 和权限门禁。此项降低启动载荷，不保证 Host 模型一定执行工作；dev70 generation 7 ACK 后零实质操作仍判 FAIL，dev71 必须另行实机验收。
- dev70 修复 dev69 真实 Host 硬截断自动续轮虽然已成功走通 `TIMED_OUT → READY → ui/message → synthetic ACK`，但 resumed synthetic 仍可能在刚满足“四次实质操作”后几十秒级提前回复的问题。四次 post-ACK 操作现在只保留为空转防线，不再授予 unfinished synthetic `turn-complete`：只要 required milestones 仍处于 runnable 状态，runtime 直接返回 `synthetic-turn-runnable-milestones-remain`，要求继续同一 Host turn 的实质工作；只有全部里程碑完成、显式 `waitingExternal`/pause/cancel/fail 等非 runnable 状态或真实 Host 截断才允许结束。continuation coordinator 同步强化 pre-final 约束：`finalResponseAllowed=false` 或 `syntheticWorkMustContinue=true` 时即使已执行四次以上工具调用也禁止普通 final，且 `turn-complete` 被上述理由拒绝后必须继续执行。该策略按里程碑状态驱动，不写死分钟数，也不依赖 learned Host budget 百分比。
- dev69 修复 dev68 在第二次真实 40 分钟自动续轮验收中暴露的生命周期状态污染：新的 milestone/workset 不再继承上一轮已经过期的 `deadlineAt`，同时保留 conversation-lifetime 业务证据但剥离上一 workset 的 `verdict`、delivery/ACK、doctor、源码/部署哈希和事件序号等运行级验收证据；`wall-clock-budget` 等 terminal close 现在会同步把活动 workset 归档并关闭 generation，避免 canonical recovery 将“已终止但仍标记 RUNNING”的死 workset 恢复成 `RUNNING + supervisor scanned=0`。新增旧 deadline 已过期、旧证据含 PASS、重新开始新 workset 后 deadline/PASS 不泄漏、旧 workset 为 ARCHIVED、新 workset可被 supervisor 扫描的真实生命周期回归，并保持 ATCC 的 lifetime evidence 保留契约。
- dev68 修复 dev67 真实 Host 硬截断测试中“模型约 26 分钟被 ChatGPT 强制结束，但没有任何自动续轮”的触发层断链。现场事件链确认当前 Host 只向 Workspace App 暴露 `host-context-changed/tool-input/tool-result`，截断时没有可靠 `timeout` 或 `teardown`；dev67 虽已有“两次独立、紧密聚类的真实 cutoff 样本 + 动态安全余量”服务端兜底，但 `inferLearnedHostCutoffTimeout()` 错误地只允许 `completion-driven`，导致专用于截断恢复的 `timeout-recovery` 永远无法进入 `TIMED_OUT → READY`。dev68 将该既有严格兜底同时开放给 `completion-driven` 与 `timeout-recovery`，仍要求当前 exact turn lease 处于 `GENERATING`、至少两次不同且离散度≤5%的 cutoff 观测、超过中位数+自适应 margin、无 in-flight 模型请求且无 resident process watch；单样本、普通静默、activity lease 过期和 `SUSPECTED_STALL` 仍不能授权新 Host turn。新增 timeout-recovery 单样本 fail-closed 与双样本聚类 `TIMED_OUT/READY/continuation-host-timeout-inferred` 动态回归，保留 live-turn-survival 自动失效旧 cutoff regime 的防误抢占逻辑。
- dev47 根据 dev46 只读调查收口自动续轮的四组已确认缺陷：内联 coordinator 不再依赖 `import.meta.url`，而由 server 注入经过协议校验的绝对 wake URL，`srcdoc/about:blank` 缺失该值时安全降级到定时状态协调；`ui/message` Promise fulfilled 但返回 `{isError:true}` 时按真实拒绝处理，只有明确 method unsupported 才允许 compatibility fallback；Host 已接受但尚无 resumed-model ACK 的 delivery 改为 outcome-uncertain 健康告警，禁止 45/60 秒可见消息重发，避免重复轮次或打断慢启动模型；tool cancellation/teardown 的自由文本不再推断 Host timeout。synthetic 与手动 continue 使用同一 1 次实质操作防空转下限，删除 4 次操作和已学习 Host 时长 95% 的人工阶段门槛，继续由里程碑、真实阻塞/暂停、模型明确阶段边界或 Host 截断决定停止，并允许同一续轮推进多个里程碑。业务 `complete` 与 iframe mount telemetry 解耦，卡片内容更新改为保留根 DOM 的增量 reconcile 并移除重复延迟 render，从而降低抖动；sender epoch 升至 10。真实 D-live E2E 通过前仍不部署、不构建 Release。
- dev44 修复 dev43 真实 D-live 自动续轮仍“有 delivery、无模型轮次”的最后一层 Host 发送问题，并同时收口 sender 换绑造成的 45 秒 CLAIMED 空等。现场 generation 3 已连续三次通过 `window.openai.sendFollowUpMessage` 返回 fulfilled：15:45:36 首发耗时 1 ms、15:46:59 与 15:48:58 ACK retry 均约 0 ms，三次都没有任何 resumed-model `continuation_task status` ACK，证明 compatibility API 的 Promise fulfilled 只说明调用返回，不能证明 ChatGPT 真正创建了 user-role 模型轮次。dev44 改为优先使用 MCP Apps 标准 `ui/message`，严格发送 `{ role: "user", content: [{ type: "text", text }] }`；只有标准请求**明确 reject** 时才允许回退 `window.openai.sendFollowUpMessage`，标准请求 fulfilled 或 settlement outcome-uncertain 时都禁止混用第二种 transport，以免制造重复可见续轮。transport accepted 仍不是成功证据，只有 resumed model 的 generation ACK 才能确认自动续轮真正启动。另一个现场 generation 2 在 15:44:33 被旧 sender CLAIM 后，新的 iframe bind 替换了 process-local sender，旧 claimant 随后无法 authorize，直到约 45 秒 claim lease 到期才释放；现在 sender replacement 在同一 SQLite 事务中只释放尚未 authorize 的 superseded CLAIMED generation，初次发送恢复为 READY、ACK retry 恢复为 DELIVERED，新 sender 可立即重领同 generation，而不是等待固定 claim lease。sender protocol epoch 升至 8；新增 ui/message-first、explicit-reject compatibility fallback、outcome-uncertain 禁双发以及 sender-rebind immediate reclaim 动态回归。
- dev43 修复 dev42 真实生产验收暴露的 ATCC sender 前置死锁。旧版 1.1.48 没有 `continuation-sender-unavailable` 的 `turn-complete` 硬门禁，因此即使续轮 transport/模型工作质量较差，至少还能先结束当前阶段并尝试 Host follow-up；dev39 以后为防止“无 sender 的 READY generation 永久无人领取”把 sender readiness 提前到了模型签署 `turn-complete` 之前，而 ChatGPT Host 又可能直到 assistant/tool render 正在提交最终边界时才真正初始化里程碑 App iframe，于是形成“要 final 才可能有 sender、要 sender 才允许 final”的循环。dev43 将 sender readiness 从模型拥有的 `turn-complete` 签署阶段移动到 `COMPLETION_REQUESTED → COMPLETED/READY` promotion 阶段：模型完成当前阶段后即使 sender 尚未出现也能持久化精确 turn lease 的 completion intent；8 秒 handoff grace 后若 sender 仍为空/过期，promotion 继续 fail-closed 且不创建 READY；合法 App/sender 后续 bind/heartbeat 后，resident sweep 复用同一 completion lease 继续 promotion，无需模型或用户再次发送“继续”。这样同时保留 dev39 的 orphan-READY 防护、人工输入优先和 exactly-once generation CAS，又解除 dev42 的 Host App 初始化时序死锁。新增“无 sender 先签署→promotion 拒绝且 0 READY→sender 晚到→同 lease promotion→下一 sweep READY”动态回归。
- dev42 修复 dev41 正式 D-live 重启验收发现的 process-local continuation sender 断链：MCP runtime 重启会按设计清空 `continuation_conversation_cards.sender_instance_id`，但 ChatGPT 中仍存活的当前 generation iframe 不一定再次收到 `onConnected()`，于是旧浏览器 sender capability 仍能持续 heartbeat、`last_ui_heartbeat_at` 也保持新鲜，服务端却始终 `senderBound=false`，最终 `turn-complete` fail-closed 为 `continuation-sender-unavailable`。现在 `heartbeatContinuationSender` 在完整验证当前 task/conversation、不可伪造的 card mount token、mount generation 以及 server wrapper 的 sender protocol epoch 后，可原子填充**仅为空的** process-local `sender_instance_id`；一旦已有 sender 绑定，不同实例 heartbeat 仍返回 `sender-instance-superseded`，不能抢占。这样 MCP 重启无需依赖 Host 重新触发 App `onConnected()`，存活的合法 iframe 下一次 heartbeat 即可恢复 sender，同时不旋转 Conversation Card、不创建新 generation、不降低人工输入优先级。新增真实 restart 形态动态回归：Runtime A 绑定后关闭、Runtime B 构造清空 sender、同 iframe heartbeat 恢复、竞争 sender 被拒绝、随后 `turn-complete` 成功进入 `COMPLETION_REQUESTED`。
- dev41 修复 dev40 真实 E2E 暴露的 ACK 等待重连状态破坏和 Host 发送结果语义混淆。Workspace App 重连不再因为 `continuationPending=true` 自动调用普通 `resume`；runtime 对仍持有 generation delivery token、pending 4/5 且 owner 为 `synthetic-pending/synthetic-active` 的普通 `resume` 返回 `synthetic-delivery-resume-forbidden`，保留原 generation/token/turn lease 供迟到模型 ACK 或同 generation 恢复。native `window.openai.sendFollowUpMessage` 的 Promise 在 settlement deadline 后仍 pending 时改记 `unknown`，不再伪装为 `fallback-accepted`；fulfilled 仅记为 `model-turn-unconfirmed`，真实成功仍只由 resumed model 的 DevSpace ACK 证明。新增 payload 形状、settlement 耗时、返回类型及安全字段名的脱敏诊断。隐藏 sender protocol epoch 升至 7，Portable Protocol 继续保持 1.5。
- dev38 修复 dev37 真实 `turn-complete → synthetic` E2E 中“首发已进入 `fallback-accepted`，但原 sender iframe 随后销毁，ACK 到期后 server 持续广播 retry 却没有新的 App 接管重发”的断链。现场本会话 22:47:15.944 签署 `turn-complete`，22:47:24.763 generation 3 READY，22:47:48.686 完成 delivery authorization，22:47:58.655 由 superseded card 的 headless relay 调用 `window.openai.sendFollowUpMessage` 并进入 `fallback-accepted`；`turn_acked_at` 始终为空，server 从 22:48:44 起约每 5 秒正确报告 `delivery_ack_retry_due`，但直到 22:50:41 人工接管都没有第二次 delivery。根因是 replacement/current-generation Workspace App 的 sender bind 快路径只立即消费 READY，不会立即消费“同 generation/token、DELIVERED、ACK deadline 已过”的恢复任务；原 headless relay teardown 后 EventSource/supervisor 同时停止，导致 durable retry 无人执行。现在 sender bind/rehydrate/connected 路径统一通过 `consumeRecoveryAfterSenderBind`，既可立即消费 READY，也可在拿到当前 card sender capability 后立即原子 reclaim 已到期 ACK retry；后端既有 generation CAS 复用原 delivery token、保持 continuationCount 不变并拒绝 sibling races，因此不会创建重复 generation 或消耗额外续轮预算。同时 `fallback-accepted` UI 改为未确认 warning，明确只有 resumed model 的 DevSpace `status` ACK 才算真正续轮成功。完整回归还发现并修复 bind 快照回放竞态：可见卡在 bind 后完成 authenticated mount ACK 时，recovery consumer 不再重新接纳 bind 前的旧 task 快照，避免擦除刚写入的 `anchorMountVerifiedAt` 并把已验证卡降级回 sender-only heartbeat。新增“首发 relay 消失→replacement App 重建→同 token 立即重发”和 missing-toolresult mount capability 恢复动态回归，focused continuation guard 已 exit 0。
- dev37 修复真实 Host 自动续轮在 `continuation-generation-delivery-authorized` 之后永久停在 `DELIVERING` 的问题。现场 generation 2 已于 14:00:00.338Z 完成发送前授权，但 `window.openai.sendFollowUpMessage()` 返回的 Promise 一直不 resolve/reject，因此 coordinator 永远到不了 `delivery-result`，直到 14:02:29 人工输入才被 supersede。现在 native follow-up 只等待最多 4 秒的 Promise settlement；若 Host 调用已经发起但 Promise 仍 pending，则记录 `fallback-accepted` 并交回既有同 generation/token 的 delivery-ACK FSM，而不会立刻尝试第二种 payload 形态造成重复用户消息。新增永不 settle 的 Host Promise 动态回归，要求 sender 在有界时间内结束、只调用 Host 一次且持久化 settlement-timeout 证据。服务端仍不从 `DELIVERING` 计时器盲目重发，人工输入优先与两类合法续轮授权边界保持不变。
- dev36 修复 dev35 sender 协议版本不一致：前端发送 epoch 5，但服务端仍要求 epoch 4，新加载的 iframe 因此被 `sender-protocol-epoch-mismatch` 拒绝。服务端现与前端统一为 epoch 5。回归增加前后端及 installed core 协议相等断言，FakeApp 也按真实服务端 epoch 检查每次 sender 请求，防止各自断言不同常量却整套通过。保留 dev34 卡片防抖、dev35 45/60 秒启动健康窗口和两类续轮授权，不改模型工作预算。真实 Host 自动续轮验收仍是发布前置条件。
- dev35 收紧自动续轮“已送达但模型尚未 ACK”的启动健康恢复窗口，并修复合法 sender 在真正发送前被过短 claim lease 淘汰的竞态。`CONTINUATION_SENDER_CLAIM_LEASE_MS` 从 15 秒提高到 45 秒，使 CLAIMED 所有权覆盖 coordinator 自身的有界 MCP 重试、1.5 秒 advisory model-context 更新和最终发送前授权；Host 已接受 follow-up 后仍只允许同 generation、同 delivery token 的启动恢复，但首轮 ACK 健康检查从 60 秒收紧到 45 秒、后续上限从 120 秒收紧到 60 秒，避免 transport/startup 恢复本身吃掉用户要求的 1–2 分钟续轮 SLA。sender protocol epoch 升至 5，旧内存 iframe 在升级后 fail-closed。上述 45/60 秒均仅是 transport/startup health lease，不是模型思考或工作时长；`DELIVERING` 结果不确定时仍禁止定时重发，静默、lease 到期和 `SUSPECTED_STALL` 仍不能授权新轮，真正续轮依旧只接受已验证 Host 截断或模型签署 `turn-complete` 两类信号。
- dev34 修复里程碑卡片内容没有实际变化时网页仍可能上下抽搐的问题。根因是可见卡片展示了每次模型/工具活动都会刷新的 `turnLeaseExpiresAt`；runtime 用完整 `outerHTML` 判断是否需要更新，因此 lease 时钟变化会把整张 `<details>` 卡片替换掉，即使里程碑、状态、折叠选择和高度完全没有变化。ChatGPT Host 的 iframe `ResizeObserver` 与滚动锚定会被这种无意义的整节点替换反复唤醒，形成页面上下抖动。现在 Turn Lease 保留在权威任务状态中但退出可见卡片结构渲染路径，只有真正影响用户的状态变化才会替换 DOM；浏览器回归新增 volatile-only 连续刷新，要求卡片 DOM identity、折叠状态和 Host iframe 高度保持稳定。续轮授权仍严格只有“已验证 Host 截断”或“模型签署 `turn-complete` 阶段边界”两类，不引入静默/lease 触发器。
- dev33 修复里程碑卡片最初正常、在后续人工消息创建新 generation 后变成空白外壳的问题。根因是旧卡被 supersede 时 coordinator 直接执行 `document.body.replaceChildren()` 并强制高度为 0，而 ChatGPT 仍保留外层 App 容器；同时旧卡在清空前还会短暂接收新 generation 状态，造成内容跳变/抽搐。现在旧卡只撤销 anchor/coordinator 权限并降级为私有 sender relay，UI 冻结在自己的最后快照、标记“已由后续消息接替”，拒绝后续 generation 覆盖且保持稳定非零高度。自动续轮两类授权、native-only 发送、generation CAS、人工输入优先、动态 Host 时长和 ACK 门槛均未修改。新增浏览器真实 iframe 与静态架构回归，覆盖旧卡非空、快照冻结、跨 generation 隔离及尺寸不抖动。
- dev32 撤回未完成验收期间引入的 `app.sendMessage` 首发/交替传输实验，固定自动续轮首发与同 generation/token 的 ACK 重试都只调用原生兼容 `window.openai.sendFollowUpMessage`。原因是标准 Apps `ui/message` 被 Host 接受并不等价于启动完整推理与工具轮；它不再作为自动续轮的首发或回退路径。原有 generation CAS、发送前人工抢占复核、真实模型 `continuation_task status` ACK、60–120 秒同 generation 重试、唯一卡片及 ATCC 两类合法触发保持不变。新增 native-only 动态/静态防回归，并分别记录 generation READY、native 调用前授权、native Promise 完成和 genuine model ACK 时间点，用于在不缩短安全 ACK 窗口、不制造重复续轮的前提下定位真实 Host 启动时延。
- 修复 `stop-local` / `restart-local` 的 Windows 退出可见性竞态：`taskkill /F` 后 Portable 服务的命令行与 7676 listener 已经消失时，旧实现可能立即返回成功，但被终止 PID 在极短窗口内仍可由系统进程表观察到，导致随后的启动/回归误判为残留服务。现在 manager 在原有 `PORTABLE_STOP_TIMEOUT_MS` 总预算内继续 drain **仅限自己明确终止过的 PID**，直到这些 PID 真正退出；若总预算耗尽则 fail closed，并把仍可观察 PID 纳入错误信息。没有增加新的独立固定等待时长，也继续禁止 `/T`，因此不会误杀 MCP 下用户启动的无关后代进程。`test-strict-stop` 同步升级为“stop-local 成功返回即 PID 已退出”的产品契约，并已进行多轮重复回归。
- 正式版进一步修复“任务未完成但模型直接输出可见 final，因而没有 `turn-complete`、也没有 READY synthetic generation”的 P0 漏签路径。所有普通 DevSpace 工具结果现在都会在任务仍 `RUNNING + incomplete` 时，把短的 `DEVSPACE PRE-FINAL BARRIER` 放在普通工具 payload **之前**，并同步暴露 `devspacePreFinalBarrier` 结构化字段；当 `preFinalControlRequired=true` / `finalResponseAllowed=false` 时，模型不得裸 final，只能继续当前轮实质工作，或在充分工作后的真实阶段边界把 `continuation_task action=turn-complete` 作为最后一个 DevSpace 控制调用；真实外部依赖不可用才允许 `checkpoint waitingExternal=true`。该修复不重新启用静默、lease 过期、`SUSPECTED_STALL` 或 historical cutoff 自动授权，因此仍不会在正常长思考/回复中抢占当前 assistant turn。
- dev31 修复从正在运行的 MCP 工具进程树内部调用 `portable-manager.cjs restart-local` 时会把负责重启的 manager 自身一起终止、导致 7676 停止后无法自动重新启动的问题。根因是旧路径先执行 `schtasks /End "DevSpace Portable MCP Server"`，而 Windows Task Scheduler 会结束该任务所属的进程树；dev31 仅在识别到当前调用位于 MCP service ancestry 内时，将本地 MCP 重启委托给当前用户、LeastPrivilege、隐藏的一次性 Scheduled Task controller。controller 先持久化 `acknowledged + workerPid`，保留 3 秒响应刷新窗口，再在独立 Task Scheduler job 中执行 stop-local → start-local；普通终端/UI 的 `restart-local` 继续保持同步语义。controller 状态显式记录 `publicTunnelTouched=false`，带 request/task capability 校验、stale helper 清理和失败时 MCP task enabled 恢复。新增 strict-stop 控制面回归；真实 D-live 验收必须同时确认 MCP PID 更新、Cloudflare PID 不变、controller 完成以及 Doctor 6/6。
- dev30 修复 generation-backed synthetic 已由 Host transport 接受但没有模型 ACK 时，旧版/缓存 Workspace App 仍可通过兼容 `continuation_task claim-continuation` / `release-continuation` 抢走 task-level ACK-retry lease 的竞态。现场 dev29 generation 2 在 `15:27:43`、`15:27:48` 已被 resident supervisor 正确判定为 `delivery_ack_retry_due`，随后 retry 状态却消失而现代 generation 仍停在 `DELIVERED`；新增可重复回归证明旧 claim 会返回 `accepted=true` 并只修改 legacy task，不更新 generation CAS。现在凡当前 delivery token 已归属 `continuation_generations`，旧 claim/release 一律 fail-closed 为 `generation-sender-required`，同 generation、同 token 的重投只能由 `continuation_sender` 原子 reclaim；真正 task-only 的 legacy/resident 流程保持兼容。新增 claim/release 双向竞争回归，确保 stale iframe 不能再吞掉未 ACK 自动重试。
- dev29 修复 ChatGPT Host 已完成 Workspace App `ui/initialize`、隐藏 sender 也已 bind/heartbeat，但省略 `toolinput`、`toolresult` 和 `hostContext.toolInfo` 时可见里程碑卡仍停在 `REQUESTED` 的断链。`continuation_anchor` 现在使用独立、内容寻址的 MCP App resource URI；HTML 在 coordinator 加载前写入只读 surface identity，coordinator 可据此恢复 `continuation_anchor` 身份，再通过 server-owned current-generation capability 执行精确 `anchor-mounted` ACK。普通 `show_changes`/workspace App 仍使用不同资源身份，不能冒充可见锚点。新增无任何 Host tool lifecycle notification 的行为回归，并提升 Workspace App bootstrap revision，避免旧资源缓存继续运行。
- dev28 修复真实 Chat 自动续轮中“synthetic 用户文本已经插入聊天记录，但模型实际上没有启动，系统却提前记为 `TURN_ACKED`”的假阳性：App/coordinator/server 内部状态探针统一使用只读 `readOnlyStatus`，Host transport 仅接受消息时 generation 必须继续保持 `DELIVERED` 且 `turn_acked_at` 为空，只有真正 synthetic 模型首个 server-owned `continuation_task status` 才能进入 `TURN_ACKED`。同时给隐藏 continuation sender 增加协议 epoch，服务器拒绝升级前仍驻留浏览器内存的旧 iframe sender，避免旧 superseded headless relay 跨版本继续用陈旧 `app.sendMessage` 语义发送新 generation。新增“消息已送达但无模型 ACK”动态回归、内部只读 status 回归和 sender epoch 静态门禁；不重新引入基于静默/lease 的自动续轮触发。
- dev27 针对真实 Chat synthetic 仍可能在约几十秒、仅一次 substantive DevSpace 操作后提前 final 的问题收紧发送与 ACK 诊断链：当 ChatGPT Host 暴露 `window.openai.sendFollowUpMessage` 时，每个持久 delivery token 只优先尝试一次更接近原生 follow-up 的路径；若 Host 不支持、拒绝或后续未产生首个 DevSpace ACK，仍由原有 durable generation/ACK-retry FSM 使用同一 logical generation/token 回退标准 `app.sendMessage`，不靠静默计时制造重叠续轮。synthetic 首次 server-owned `status` claim 现在同时持久化 generation 的 `turn_acked_at`，避免只见 `TURN_ACKED` 状态却无法判断真实启动时间；native token 记忆限制为 128 项。旧 `quiet-backstop` 继续保持删除，避免把长思考/回复误判成结束。新增 canonical generation ACK、native-first/fallback、exactly-once 和 source/install parity 回归；真实长时 synthetic 仍必须通过 live 验收后才算完成。
- dev25 修复 `turn-complete` 接受新增 `completedMilestones` 后 canonical task 与 active Workset 投影短暂分叉的问题：在 completion handoff grace 开始前同步四层架构，使 synthetic 新轮第一次 `status` 恢复时完成项保持单调，不再从 2/3 短暂退回 1/3；新增真实 3 项里程碑回归，锁定返回值、Workset milestone state 与后续 canonical status 三者一致。
- dev25 同时收紧未完成任务的 pre-final 契约：task directive 显式返回 `preFinalControlRequired/requiredBeforeFinal`；任何 DevSpace 回复在 `RUNNING + 未完成` 时禁止裸 final，普通阶段边界必须 `turn-complete`，真实外部阻塞必须 `checkpoint waitingExternal=true`。该约束只防止漏签阶段边界，不把静默、lease 过期或 `SUSPECTED_STALL` 变成续轮触发器，因此不会重新引入“模型仍在思考/回复却被自动续轮打断”的竞态；synthetic 同一轮完成一个里程碑后继续推进后续可运行里程碑，而不是一项一轮。
- dev26 修复 dev25 的 MCP 暴露层遗漏：`continuation_task.outputSchema` 现在保留 `preFinalControlRequired/requiredBeforeFinal`，工具描述显式禁止 incomplete `RUNNING/GENERATING` 裸 final；同时所有普通 DevSpace 工具附带的 `taskContractText()` 都持续重复该约束，并明确合法出口只有继续实质工作、充分工作后的 `turn-complete` 阶段边界或真实 `waitingExternal=true`。`SUSPECTED_STALL` 继续仅作诊断，绝不升级为静默计时自动触发，从而同时解决“可见回复已结束却不续轮”和“不能打断仍在思考/回复”两侧要求。
- 修复“**一键恢复 / 更新 Agent**”名义上可更新、实际却只会恢复旧配置的问题：手动点击该按钮时，现有 Agent 不再优先读取登记时保存的 `writableRoots`、`accessMode`、`installRoot` 并在 heartbeat 正常时直接返回，而是把**当前编辑框**中的服务器显示名、Agent 安装目录、Writable Roots 和 Full Access 开关作为新的权威配置。
- 现有 Agent 的更新继续复用同一个 `agentId`，通过 repair enrollment 重新签发 endpoint/凭据并安装；因此 `Scoped -> 新 Writable Roots`、`Scoped -> Full Access`、`Full Access -> Scoped` 都是原 Agent 的原位配置变更，不会因为“更新”额外制造一个重复服务器记录。
- 自动离线 SSH 救援和手动配置更新正式拆成两条语义：后台 `silent` 恢复仍只使用最后一次已持久化配置并坚持 restart-first，避免无人值守恢复意外采用尚未保存的 UI 草稿；用户主动点击更新时才应用编辑器中的最新值。
- 修复 Full Access 错误依赖 `/home/ubuntu/workspace` 的问题。Full Access 不再因为 Writable Roots 为空而硬编码该目录；若用户填写的 install root 不存在或不可写，会在 SSH 端自动回退到该用户的 `${XDG_STATE_HOME:-$HOME/.local/state}` 并创建/验证状态目录。Scoped 模式仍 fail closed：用户指定的 install root 必须真实存在且可读写执行。
- 当 Agent install root 被修改到新的目录时，更新前会先按 `agentId` 定位旧 state，并只在 PID/cmdline 与旧 `devspace-agent.py + config.json` 精确匹配时停止旧后台实例，再启动新实例，避免同一 Agent 新旧目录双进程并存。
- 新增 Remote Agent SSH 更新回归，锁定“显式更新读取当前 UI 值、same-agent repair enrollment、Full Access user-state fallback、root 移动安全停旧实例”，并继续通过 native UI resilience、Linux Agent contract、Remote Workspace backend E2E 与 source-tree/version identity 门禁。

[完整更新说明](docs/releases/HOTFIX-1.1.60.md)

## 1.1.58

- 修复 1.1.57 自动续轮后的任务语义断层：真实 ChatGPT Host 并不保证把 Workspace App 的 `updateModelContext()` 隐藏上下文重放给新 synthetic assistant turn，而 1.1.57 的 `app.sendMessage()` 可见用户消息只有泛化的“继续执行未完成的 DevSpace 任务”，因此模型可能真实地不知道“上一条消息/哪一个任务”指什么。
- `app.sendMessage()` 的 Host-visible synthetic user message 现在直接携带压缩后的 **Task Contract objective** 与 **下一未完成 milestone**。即使上一轮 transcript 上下文没有被 Host 正确重放，续轮也能从 durable task 语义继续，而不是靠猜测历史消息。
- 同一条可见续轮消息明确要求先调用 `continuation_task status` 恢复权威状态；若本轮没有预加载 `DevSpace_MCP`，先通过 connector/tool discovery 加载后继续真实工具操作。这样把“工具 namespace 未展开”和“任务语义不知道”分开处理。
- 仍不把 taskId、workspaceId、delivery token、generation capability 等内部身份/授权材料写进可见聊天记录；只公开继续任务所必需的自然语言目标、下一里程碑和安全的工具恢复入口。
- 新增 production-equivalent 回归：在完全不依赖 hidden `updateModelContext` 内容的情况下，断言 Host-visible message 本身包含 objective、下一 milestone、`continuation_task status` 与 `DevSpace_MCP` 恢复路径，同时继续锁定唯一 generation、人工 takeover 和 terminal send barrier。
- 加固 1.1.58 发布一致性：release-time generator 完成后、checksum/ZIP 之前重新计算 `VERSION-MANIFEST.json` 全部既有 key-file SHA-256，并对缺失文件 fail closed，避免 native EXE、packed/installed core 或 lockfile 在 finalize 后变化却把陈旧摘要带进正式发行包。

[完整更新说明](docs/releases/HOTFIX-1.1.58.md)

## 1.1.57

- 修复 1.1.56 的 P0-A sender transport 空窗：`continuation_sender bind` 现在返回当前 active Workset 已持久化的 `READY` generation；任意后续普通 DevSpace Workspace App 只要携带同一 conversation Card 的隐藏 capability 完成 sender rebind，就会立即进入唯一 `claim -> authorize -> app.sendMessage`，不再等待已经死亡的旧 milestone iframe 下一次 supervisor tick。若 Host 上完全没有任何 App iframe 存活，MCP server 仍不能越过 MCP Apps 边界自行注入 ChatGPT 消息；1.1.57 保证的是**首个可信 App transport 一恢复就立即消费既有 READY**，而不是把这个不可用的 server-only 能力伪装成已实现。
- 修复 1.1.56 的 P0-B status-only premature final：自动续轮真正写入 Host user-role conversation 的可见触发文本不再只是裸 `继续` / `Continue.`，而是明确要求 runnable milestone 存在时持续调用工具完成任务，禁止只回状态或“继续处理中 / still working”。这是对真实 Host 证明 `updateModelContext` 隐藏恢复约束可能未被续轮完整执行后的强化；协议 token、taskId、workspaceId 仍不会写进聊天记录。
- 修复 1.1.56 的 synthetic `WORK_REQUIRED` 漏恢复：自动续轮即使已经执行过一次或多次真实工具调用，只要 resumed-turn 的专属 work-owner lease 已到期、模型请求不再 in-flight 且 required milestone 仍未完成，resident supervisor 就会关闭旧 generation 为 `NO_WORK / synthetic-resume-work-lease-expired` 并生成新的唯一 READY generation，不再因 `substantive_activity_count > baseline` 永久卡死。
- resumed synthetic 上下文明确禁止以“继续处理中。”、“继续处理。”、`still working`、`I will continue` 等占位/状态 final 结束；有 runnable milestone 时必须在同一 assistant turn 持续执行真实工具工作，直到完成、真实外部阻塞、显式暂停/取消或 Host 截断。
- 兼容已打开且仍缓存旧 `continuation_task` schema 的 ChatGPT 会话：如果 Host 尚未暴露新增的 `manualTakeover` 字段，真实人工 turn 可通过既有 `note=manual-user-turn-takeover` 执行同一个原子 CAS；synthetic/App coordinator 永远不发送该 marker，因此不会把自动轮误判成人工抢占。
- completion-driven 的 generic activity-lease recovery 不再抢跑已学习到的更长 Host cutoff。若当前 Host profile 已持久化真实 cutoff 观测，则二阶段 quiet confirmation 至少等待该动态 cutoff；本次真实观测约为 1,552,000 ms（25 分 52 秒），没有新增 7 分钟或其他固定 turn 上限。
- 修复发布版本身份可能与 live runtime 漂移的问题：`package.json`、`VERSION-MANIFEST.json`、portable manager、Linux launcher、server capabilities、Workspace App UI 和原生控制中心必须声明同一个 Portable 版本；`verify-source-tree.mjs` 与 `finalize-release.py` 均新增 fail-closed 门禁，禁止再次生成“ZIP/manifest 已是新版本但实际服务仍自报旧版本”的发行包。
- 新增 `77 -> 78`“只做一次真实工具调用后提前 final”的 production-equivalent generation 回归、普通 App `bind -> READY -> 自动 claim/send` 回归、旧 schema 人工 takeover 回归，以及已确认长 Host cutoff 下禁止短 lease 产生重复 turn 的回归；正式发布前继续以 targeted continuation tests、runtime-card/source-tree 检查和完整 `npm test` 为门禁。

[完整更新说明](docs/releases/HOTFIX-1.1.57.md)

## 1.1.56

- 修复 1.1.55 真实验收中的确定性漏卡：Portable 服务端不再依赖上游 Vite bundle 的精确两工具字节串，而是按语义适配最终最小化 whitelist；最终自包含 Workspace App HTML 必须实际包含 `continuation_anchor` 可见渲染入口。
- 已 verified 的 conversation Card 永久禁止再次调用 `continuation_anchor`，避免用 surface rehydrate 重新制造第二个 transcript card；milestone Card 固定保留在 ChatGPT transcript 的 inline surface，不再主动请求 Host PiP，旧 build 已进入 PiP 时会请求恢复 inline；发送传输继续与可见卡身份解耦。
- `continuation_sender bind` 新增双路径：优先认证的 Host conversation scope；Host 丢失 App 调用 scope 或一次性 tool-result `_meta` 时，使用精确 `taskId + conversationScopeId + verified mount generation` 恢复当前 sender。修复 bind 成功路径调用作用域外 `rowToTask` 的运行时异常。
- continuation control 在 Host metadata 缺失时复用已有 task 的 canonical scope；没有真实 scope 或已有 task 时 fail closed，不再创建共享的 `host-scope-unavailable` shadow task。
- migration 31 一次性撤销 1.1.55 以前的 READY/CLAIMED/delivery ownership、归档未完成旧 workset、清除非 canonical shadow tasks，同时保留 ConversationCard identity/mount truth，避免升级生成第二张卡。
- completion-driven 无 Host lifecycle 信号时改为服务端 **25 秒 activity lease + 10 秒二次 quiet confirmation**；旧数据缺少可用 turn lease 时使用 40 秒兼容 backstop。两条路径都要求无 model request in-flight 且无 durable process guard，并继续保留 synthetic substantive-work obligation、manual takeover CAS 和单 active workset 数据库约束；timeout-recovery 仍严格要求真实 Host cutoff/timeout 证据。Protocol 保持 1.5。
- 修复 live 自动续轮“只思考十几秒、只碰控制工具然后静默结束”的 turn-origin 竞态：synthetic turn 首次 `continuation_task status` 由 runtime 原子 claim server-owned expected generation，普通 DevSpace 工具随后只依赖持久 generation lease，不再要求模型搬运 `continuationDeliveryToken`。真正的人工抢占使用显式 `manualTakeover=true` CAS；迟到/冲突 generation fail closed。
- 新增 terminal cancellation barrier：`SUCCEEDED` / terminal fail / cancel / budget terminal 会原子清空 pending/wake/ACK retry、delivery owner/token/lease、quiet-recovery latch 和 process watch，并把尚存 synthetic generation 关闭为 `NO_WORK`。Coordinator 在每次不可逆 `app.sendMessage` 前重新读取 authoritative terminal state，terminal 后立即停止 supervisor/lifecycle timer；已经被 Host accepted、无法撤回的迟到 generation 只会消费为 no-op，不能重新激活任务或排出下一条“继续”。
- 修复 resumed synthetic turn 的工具 schema 预加载假设：自动续轮隐藏上下文明确区分“conversation 已授权”和“本轮工具 namespace 已展开”；若本轮未直接暴露 `DevSpace_MCP`，必须先通过 Host connector discovery（ChatGPT 为 `api_tool.list_resources`）恢复 `DevSpace_MCP`，禁止直接回复“拿不到工具”并提前结束。
- 修复 canonical projection recovery 被历史 completed Workset 反向覆盖：恢复时优先选择最新且仍含 PENDING milestone 的 active Workset；若该 Workset 暂时挂在 compatibility/shadow task 上，先原子迁回 canonical lifetime task，再退役 shadow。即使 canonical legacy row 已是 `SUCCEEDED`，只要 authoritative active Workset 仍未完成就必须恢复为 RUNNING，不能返回 `task-terminal-no-work`。
- `VERSION-MANIFEST.json` 的关键文件指纹新增 `continuation-coordinator.js`，避免同为 1.1.56 时 E 盘源码/发行包已更新、D 盘 live coordinator 仍旧却只凭版本号误判为“已同步”。

[完整更新说明](docs/releases/HOTFIX-1.1.56.md)

## 1.1.55

- 修复 1.1.54 在真实 ChatGPT Host 中仍可能出现“里程碑未完成但不自动续轮”的问题：completion-driven stall detection 不再依赖最初 `continuation_anchor` iframe 继续存活。服务端在 activity lease 过期后独立执行 `ACTIVE -> SUSPECTED_STALL -> CONTINUATION_ARMED` 二阶段确认，默认约为 35 秒 lease + 20 秒 confirmation。
- 二阶段 server recovery 继续由真实 model-originated request in-flight guard 保护；任意新的 substantive DevSpace 模型活动都会把 stall 状态恢复为 ACTIVE，避免把长工具调用或正常工作间隙误判成 assistant turn 已结束。
- completion-driven durable process 新增持久 activity guard。`exec_command` / `write_stdin` / `process_attach` 等返回仍在运行的 processHandle 时自动登记；resident supervisor 使用非破坏性的 `process.list` 只读 registry，运行中禁止自动续轮，不通过 `process.attach` 消费 stdout。进程退出后 guard 自动释放并重新进入正常 activity lease。
- 唯一 conversation milestone Card 在 Host 明确支持 MCP Apps `pip` display mode 时请求 PiP 持久模式，以提高 sender iframe 在用户继续聊天/滚动 transcript 时的存活率；普通 relay surface 不请求 PiP，也不会创建第二张 milestone Card。Host 不支持或拒绝时自动回退 inline。
- continuation architecture / guard 回归新增 anchor-independent server recovery、PiP 单卡保活、durable process guard 以及 process-list non-destructive polling 断言；1.1.55 在正式发布前仍要求真实 ChatGPT live unattended continuation、人工抢占、单卡和 terminal-state 四项验收。
- Protocol 保持 1.5；不改变 Linux Remote Agent 协议或现有更新格式。

[完整更新说明](docs/releases/HOTFIX-1.1.55.md)

## 1.1.54

- 修复 1.1.53 的两类相反 P0：长命令/连接抖动期间不能再由“35 秒静默 + 第二次 iframe heartbeat”误判 assistant turn 已结束；同时 assistant 真正停止且 Host 不提供 timeout/teardown 时，也不能因为旧 anchor iframe 被虚拟化而永久失去自动续轮。
- activity lease 到期现在只能进入 `SUSPECTED_STALL`。重复 Workspace App heartbeat 只证明 UI surface 存活，永远不能单独升级 `CONTINUATION_ARMED`。服务端新增 model-originated DevSpace request in-flight 记账，真实 `exec_command` / `write_stdin` 等请求执行期间禁止 quiet recovery。
- conversation-lifetime **唯一可见里程碑卡**与**当前 sender transport**彻底拆分。`continuation_anchor` 仍只允许一张；后续 UI-bearing DevSpace App（如聚合 `show_changes` surface）可通过仅放在 tool-result `_meta` 的隐藏 capability 继承 sender 权限，不会产生第二张里程碑卡，也不会改写 anchor identity。
- 对没有 Host timeout/teardown、且旧 iframe 已失活的场景新增保守 server quiet backstop：里程碑未完成、没有 model request in-flight、模型活动持续静默至少 120 秒时才允许生成 READY continuation。该路径替代 1.1.53 的短 heartbeat 猜测器。
- 修复 `continuationSupervisorSweep()` quiet recovery 分支引用未定义 `normalizedMode` 导致 watchdog `ReferenceError` 的生产级错误；新增顶层 continuation mode normalizer 并由架构回归直接执行该分支。
- continuation 自动化新增真实长请求语义：10 分钟静默但 request in-flight 时 supervisor 必须保持 0 个 READY generation；请求结束且 quiet backstop 满足后才允许 READY。taskId-only 恢复可以绑定 lifetime task，但缺失 sender token 时必须 fail closed，禁止伪造发送权限。
- UI 渲染回归不再依赖某个用户浏览器。系统 headless browser 仅作为可选 smoke probe；没有可用浏览器或 CLI 异常时使用确定性的 UI source contract 检查。正式 DevSpace 继续运行于 MCP Apps / ChatGPT Host iframe/WebView，不依赖 Edge、Chrome 或其他独立浏览器。
- 完整 `scripts/test-source.ps1 -SkipInstall` 已在实际安装后的 packed core 上通过，包括 updater recovery、update launch ACK、core-memory-bounds、Remote Workspace、continuation guard/architecture、插件、Computer Use 与 production dependency audit。Protocol 保持 1.5。

[完整更新说明](docs/releases/HOTFIX-1.1.54.md)

## 1.1.53

- P0：Task Contract 与可见里程碑卡统一为 **conversation-lifetime singleton**。一个真实 ChatGPT conversation 只允许首次签发一个 UI-bearing `continuation_anchor`；未 ACK 时所有实质工作 fail-closed，绝不通过 ghost recovery 补发第二张。iframe 用 mount token ACK 为 verified 后，后续 assistant turn、自动续轮、页面刷新、MCP reconnect、DevSpace 重启、workspace 切换都只复用同一 taskId/同一张卡。
- P0：自动续轮的无 Host 信号兜底改为 25 秒怀疑 + 10 秒确认，旧数据静默兜底 40 秒，delivery ACK 最大退避 45 秒，前端瞬态重试窗口 10 秒；所有 DevSpace 自有等待路径均保持在一分钟内。
- P0：每个使用 DevSpace 的 assistant turn 首次调用必须是 `continuation_task status`；自动轮次携带 delivery token，手动轮次不带 token 并在任何副作用前原子抢占旧自动 generation。
- completion-driven ordinary stall 改为 **35 秒 activity suspicion + 8 秒第二阶段确认**；第一次 verified probe 只进入 `SUSPECTED_STALL`，第二次确认仍无 substantive activity 才 `CONTINUATION_ARMED`。配合约 5 秒 supervisor tick，普通无 Host cutoff 路径设计为约 43～48 秒恢复，目标严格低于 60 秒；status/heartbeat/control 流量不续租模型 activity lease。
- synthetic continuation 继续通过 Workspace App `app.sendMessage()` 进入与普通人工消息相同的 Host user-role conversation 路径。`deliveryToken + deliveryGeneration` 证明 synthetic ownership；status/ACK/摘要不算实际推进，恢复轮必须执行真实非 control DevSpace 工作并 checkpoint，里程碑未完成则继续自动续轮。
- 人工输入优先：manual turn 会原子清空 pending synthetic、推进 generation、废弃旧 deliveryToken 并取得 owner；迟到 synthetic token 返回 `synthetic-continuation-superseded` 并静默结束。Coordinator 在 claim/send 前再次读 authoritative status，避免人工消息与自动续轮并发重复副作用。
- 卡片使用 authoritative lifecycle refresh 追平 checkpoint/complete；旧/过期 iframe 一旦发现 authoritative generation 更高即 self-supersede，并失去 supervisor/heartbeat/claim/send 权限。
- Portable continuation 页面默认隐藏全部终态任务，显式开关仍可查看历史；新增“全选当前”和批量删除，`continuation-delete` 从 SQLite 账本真实删除所选任务，解决莫名其妙的历史/已结束任务长期残留。
- 历史 UI/MCP 回归同步锁定：长 operation / `show_changes` 可折叠、Review / Apply Patch loading 有界；MCP reconnect/session、Remote Workspace、插件、Computer Use、Updater transaction、native close/tray 均继续通过专项门。
- 发行包继续 fail-closed 排除 live state/credential/database 文件；Protocol 保持 1.5。1.1.53 在真实 ChatGPT 单卡、<=60 秒 unattended continuation、resumed substantive work 与 manual takeover live 验收通过前保持未发布。

[完整更新说明](docs/releases/HOTFIX-1.1.53.md)

## 1.1.52

- 修复真实 synthetic continuation 已成功进入新 assistant turn，却只调用 `continuation_task status`、思考几十秒便输出状态摘要并结束的问题。`finalResponseAllowed=false` 不再被当作唯一保障；服务端新增持久 synthetic resumed-turn substantive-work obligation。
- synthetic status ACK 只证明 MCP readiness，不再代表恢复工作已推进。正确 token ACK 后任务保持 `synthetic-active`，直到后续非 continuation 控制类 DevSpace 实际工具调用把该 generation 标记为 `synthetic-worked` 并 supersede 旧 token。
- 如果 status ACK 后没有实际工作且 required milestones 仍未完成，复用现有 completion-driven Turn Lease；Lease 到期才允许以新的 delivery generation/token 恢复该未履行 obligation。该路径不依赖固定 32 秒、60 秒或 ChatGPT 25 分钟限制。
- 普通 iframe/resource teardown 继续 fail-closed，避免 UI/card 重建时误开并行 synthetic turn；人工新消息优先、Host timeout/confirmed cutoff、resident stage/process wake、MCP reconnect grace 等 1.1.51 语义保持不变。
- synthetic continuation 文本压缩为 action-first 协议：先 status，随后立即执行 remaining milestones 的实际 DevSpace 工具工作；status/re-anchor/ACK/进度总结本身不能满足续轮工作义务。Protocol 仍为 1.5。

[完整更新说明](docs/releases/HOTFIX-1.1.52.md)

## 1.1.51

- continuation Task Contract 改为强制 conversation 单例；migration 26 会重复执行 singleton reconciliation，自愈同版本热修复/中断迁移留下的重复任务，并修复历史 `continuation_anchor` 已调用但 mount 时间缺失的问题。Portable 控制中心只隐藏/回收真正零进展、零 evidence、零 watch、零 continuation 的 provisional fallback，不碰真实任务与 resident monitor。
- completion-driven 恢复重新严格 fail-closed：普通 iframe/resource teardown、普通进程结束、单纯模型静默都不能创建新 assistant turn。只有明确 Host timeout，或已确认 cutoff 且同时满足 recovery grace、model quiet、里程碑未完成，才允许恢复；resident 的显式 stage/process wake 保持独立。
- synthetic continuation 新增持久 `deliveryToken + deliveryGeneration` 所有权协议。自动恢复轮必须携带 token ACK；若用户手动新消息对应的模型轮先访问 DevSpace，则人工轮接管 Task Contract、废弃旧 synthetic generation，迟到自动轮收到 `synthetic-continuation-superseded` 并停止，避免并发重复副作用。
- MCP session registry 增加 2 分钟 reconnect grace、32 soft cap / 96 hard cap、在途请求引用保护和 `mcp_session_missing` 诊断。OpenAI connector 高频创建 session 时不再简单 LRU 关闭仍在请求中的或刚创建的 session，同时保持故障风暴下有界内存。
- 保留 1.1.50 的 early toolResult replay、versioned Workspace App URI、聚合 operation cards、Continuation 专属卡片、Owner pause/lock/stop 控制与 side-effect-aware transport retry；Protocol 仍为 1.5。

[完整更新说明](docs/releases/HOTFIX-1.1.51.md)

## 1.1.50

- P0：普通多步任务默认改为 `completion-driven` Task Contract。`open_workspace` 自动按 conversation + workspace 创建/复用非空 milestones，但在默认 `widgets=changes` 模式下保持 headless；需要续轮保护的多步工作只通过一次 `continuation_anchor` 挂载 Workspace App recovery sender，避免 workspace 重开/复用时在会话中堆叠同一任务的重复卡片。模型侧 DevSpace 活动续租 Turn Lease，但 lease 到期只进入 `SUSPECTED_STALL`，不能单独产生新 assistant turn。必须由明确 Host timeout/teardown、确认 cutoff 等独立生命周期证据推进到 `CONTINUATION_ARMED` 后才允许恢复。
- completion-driven 的总 wall-clock 和最大 continuation count 默认无限：`deadline_at=NULL`、`max_continuations=0` 不再触发 budget terminal；只有显式正数才启用兼容预算。所有 required milestones 与 evidence 验证完成后，模型才显式 `complete`。
- completion-driven 的 no-progress / repeated-failure 计数改为诊断告警，不再把未完成 Task Contract 自动置为 terminal；migration 22 同时将 1.1.49 中已有、带真实 milestones 的 legacy `timeout-recovery` 活跃任务升级为 completion-driven、无限预算并初始化 Turn Lease。
- `begin/status/checkpoint/resume` 统一暴露 `taskIncomplete`、`remainingMilestones`、`continueRequired`、`finalResponseAllowed`；`finalResponseAllowed=false` 时 ACK、状态汇报、re-anchor 或“稍后继续”都不能结束当前 assistant turn。
- 三种模式分工明确：`completion-driven` 负责普通任务的“做到完成”；`timeout-recovery` 保留严格 Host cutoff-only 恢复；`resident` 仅供用户明确授权的常驻/监控 stage/process wake。Host cutoff 使用带 `cutoffEpoch` 的有限样本 regime，可在 ChatGPT 缩短时限时降档，不再单调固化旧 25 分钟级观测值。
- 控制中心改为显示 `Turn 活跃 / 疑似静默 / 恢复已就绪 / 等待恢复 ACK #N` 等恢复状态。synthetic continuation 后先以同 task `status` 验证 MCP connector readiness；瞬时 `Connection failed` / `UNAVAILABLE` 使用约 30 秒 model-side readiness 退避。delivery ACK 另以持久 `15→30→60→120→240→300s cap` 退避重发同一个逻辑 continuation，重发不增加 continuation count，避免 `app.sendMessage accepted` 与新 turn MCP rehydrate 的竞态把任务错误停住。
- 修复会话中重复出现大量相同 DevSpace continuation 卡片的问题：默认 `widgets=changes` 下 `open_workspace` / workspace 类工具不再附带 Workspace App output template，唯一常规 UI 入口为 `continuation_anchor`；只有旧 sender 确认失活并返回 `reanchorRequired=true` 时才允许创建替代 anchor。历史会话里已经生成的旧卡片不会被服务端追溯删除。
- 1.1.49 的 owned ngrok Agent 恢复门与 DNS/TLS 抖动保护保持不变；Protocol 仍为 1.5，Linux Remote Agent wire protocol 与权限模型不变。

[完整更新说明](docs/releases/HOTFIX-1.1.50.md)

## 1.1.49

- Continuation 改为 fail-closed 的严格双模式：普通显式长任务默认 `timeout-recovery`，只在 Host 明确 `timeout/deadline/budget`，或已确认 Host turn 上限且 teardown 发生在上限之后时自动续轮；普通 teardown、model/MCP 静默、learned budget 到点和普通进程结束都不再提前开启新 assistant turn。
- 新增用户明确授权的 `resident` / 监控模式：只有 resident task 才能使用 `watch-process` 或 `stage-complete` 主动进入下一轮，适用于训练监控、常驻观察等“当前阶段结束后继续”的场景；非 resident 调用这些 wake API 会 fail closed。
- 自动续轮后的 `status` 增加 `continueRequired`、`nextRequiredMilestones` 和 `reanchorRequired`，明确要求 ACK/re-anchor 后在同一 assistant turn 继续实际工具工作，避免自动续轮只做几十秒状态汇报就结束；stale supervisor 只在当前轮重挂，不会因此新开一轮。
- Continuation Owner 控制页支持多选及批量暂停、恢复、锁定、解锁、结束、删除，并新增持久 `PAUSED_BY_USER`；“下一轮”列只显示确认/参考时间或 resident 阶段状态，不再把 learned budget 当作触发倒计时。
- 公网健康监督改为非破坏性优先：公网 curl 失败区分 DNS/connect/timeout/TLS；只有当前 supervisor 自己拥有的 ngrok Agent API 连续确认预期 tunnel 缺失，才允许重启 owned ngrok child，并采用独立 hysteresis 与 5 分钟 cooldown，避免 Windows/DNS 瞬时故障被放大成 MCP 断线。
- `show_changes` 的 operation history 改为可折叠 `<details>`，成功记录默认收起、失败记录默认展开；新增/更新 continuation、native UI、tunnel/network 相关回归。Protocol 保持 1.5，Linux Remote Agent wire protocol 与权限模型不变。

[完整更新说明](docs/releases/HOTFIX-1.1.49.md)

## 1.1.48

- 新增原生控制中心“续轮任务 / CONTINUATION”一级页面，位于“插件管理”和“会话与回退”之间；可直接查看任务是否运行、等待或结束，并显示目标、里程碑、续轮次数、最近活动、Owner 锁和 wake/ACK 状态。
- 新增 Owner 级任务控制：本机 UI 可锁定/解锁、手动结束和恢复 continuation task。Owner 锁会阻止模型侧 `complete/cancel`、terminal failure、no-progress 和 continuation/wall-clock budget 自动终止；本机 Owner 的手动结束仍保留最终控制权。
- 修复“回复写着会继续但实际没有下一轮”的正常结束与强制截断时序：active continuation 下仍在运行的 durable `exec_command` 会自动登记 `processHandle` watch；正常 teardown 会检查未完成 milestones；即使 ChatGPT 强制截断既不发 teardown 也不发 timeout，服务端独立维护的 `lastModelActivityAt` 在模型停止推进约 60 秒后也会触发正式 `app.sendMessage()` 续轮。Workspace App 自己的 status/heartbeat 不刷新模型活动时钟，仍在运行的 watched process 会抑制 idle watchdog 抢跑。
- 修复 Workspace App 偶发永久停在 `Waiting for a tool result.`：bootstrap 在模块监听器加载前同步缓存 Host 的 initialize/tool-input/tool-result 消息，并在所有 listener 就绪后按原顺序重放，避免初始 `toolresult` 竞态丢失。
- Continuation 增加专属聚合卡片，持续显示同一 task 的状态、目标、Owner 锁、里程碑和 wake/ACK；普通读写/命令工具继续默认 headless，文件变更由一次 `show_changes` 聚合展示，显式 `DEVSPACE_WIDGETS=full` 仅保留兼容用途。
- 新增 migration 16/17 与针对正常 teardown、无 teardown 的 model-idle watchdog、自动 process watch、proactive resume ACK、Owner 控制、早期 Host 消息重放和 continuation card 的回归覆盖；Protocol 保持 1.5，Linux Remote Agent 协议/权限模型不变。

[完整更新说明](docs/releases/HOTFIX-1.1.48.md)

## 1.1.47

- 同版本热修复 `watch-process` 的真实运行时序：`continuation_anchor` 已挂载后再由 headless `continuation_task` 注册进程监控时，Coordinator 会主动刷新服务端 task 状态；`WAITING_EXTERNAL` 仅在没有 watched process 时暂停，受监控进程结束后会自动 `resume -> claim -> sendMessage`，不再需要用户手工发送“继续”。
- `watch-status` 在发现受监控进程结束时会清理 watch，并将对应的 `WAITING_EXTERNAL` task 恢复为 `RUNNING`，避免后续 `claim-continuation` 被 waiting gate 正确但意外地拒绝；新增“anchor 先创建、watch 后注册、随后 wait”的真实时序回归。
- `continuation-coordinator.js` 的 Workspace App URL 增加基于文件 SHA-256 的 revision query。`/mcp-app-assets` 仍可保持一年 immutable 缓存，但同版本 1.1.47 热修复不会再被浏览器旧缓存遮蔽。
- 修复 `portableProcessSnapshot()` 将自己的枚举 PowerShell 误判为 Portable-owned 的问题；snapshot 现在显式排除 `$PID`，避免 strict stop 每轮杀掉枚举器后又创建一个新的枚举器而无法收敛。

- 自动续轮从独立 hidden Continuation Guard resource 迁入现有 DevSpace Workspace App；继续使用同一个 MCP endpoint、OAuth 和公网域名，不需要注册第二个 App 或第二个域名。
- 新增单一 `continuation_anchor`，并把 Portable 默认 widget 模式从逐工具 `full` 收敛为 `changes`：普通 workspace/runtime/write/edit/process 工具恢复 headless，`show_changes` 只在汇总变更时渲染 Workspace App；显式 `DEVSPACE_WIDGETS=full` 仍作为兼容选项保留，修复默认状态下每次 MCP 调用都渲染一张 DevSpace/CSP 卡片的 UI 回归。
- 续轮 coordinator 直接复用已经完成 `App.connect()` 的 Apps SDK 实例，使用 `app.callServerTool()`、`app.updateModelContext()` 与 `app.sendMessage()`，并保留 `sendFollowUpMessage` compatibility fallback；不使用 DOM 自动化。
- 移除 23m/25m/25.55m 固定 watchdog。Host timeout/deadline/budget 事件优先触发续轮；SQLite migration 15 按 Host profile 学习真实 turn budget，并使用学习结果驱动后续 proactive supervisor，因此宿主分钟上限变化时不需要重新写死常量。
- 新增 process completion wake：长任务可把 durable `processHandle` 登记到 continuation task，Workspace App supervisor 直接观察本地/Remote Agent 的真实进程状态，进程退出立即续轮并消费 watch，不依赖任何 Host 分钟阈值。
- SQLite migration 14 保留 UI heartbeat、last send attempt/result 和 coordinator instance telemetry；migration 15 新增 host profile、observed budget、recommended threshold、timeout samples 和 host-signal telemetry。显式 `begin` 支持延长已有 task wall-clock deadline；原有 dedupe、budget、WAITING_EXTERNAL、no-progress/same-failure 和 completion evidence gates 保持。
- Linux Remote Agent 本身无新协议/权限改动，继续使用 1.1.46 Agent；GPU/NVML、PTY、shared memory 与 RDMA compatibility 修复不回退。

[完整更新说明](docs/releases/HOTFIX-1.1.47.md)

## 1.1.46

- 新增持久化 Continuation Task Controller 与隐藏 MCP App guard：正式 `ui/message` 自动续轮、timeout/watchdog 双触发、原子 dedupe、continuation/wall-clock/no-progress/same-failure/cooldown 多重预算，以及 milestone+evidence 完成门。
- 修复 scoped Remote Agent Landlock 对 NVIDIA GPU character devices 的误拦截，解决 SSH `nvidia-smi` 正常但 Remote Agent 子进程 NVML/CUDA 初始化失败的问题。
- 将 `/tmp`、共享内存、user runtime dir、动态 `/dev/pts/<n>` PTY slave 以及 NVIDIA/DRM/KFD/RDMA character devices 纳入严格限定的 runtime compatibility allowlist；持久写入仍只能落在 writableRoots。
- Remote Agent manager 的目标 Agent 版本同步提升到 1.1.46，旧 1.1.43 Agent 重新连接 1.1.46 控制端后可通过既有 `agent.selfUpdate` 链自动升级并重启。

[完整更新说明](docs/releases/HOTFIX-1.1.46.md)

## 1.1.45

- Blockmap Range 线路按“镜像站 → Windows/显式代理 → 官方直连”分级选择，每一级内部按 1 MiB 实测吞吐排序；真实 Range 失败后重新探测并自动进入下一优先级。
- probe 从 128 KiB 提升为 1 MiB，Range 超时改为按 probe 吞吐动态估算，避免短请求误判慢速 GitHub 直连为健康线路。
- Blockmap header 改为 1 MiB 分段 Range，缺失块合并 Range 上限收紧到 4 MiB，降低慢速/抖动链路一次失败造成的重复下载量。
- Blockmap helper 把每条 probe、选中线路和 failover 直接写入 `logs/update.log`；Windows 系统代理仍由 PowerShell updater 检测并显式传递给 helper。
- Stage 增加根目录级单实例 Mutex，拒绝同一 Portable 安装同时运行两个 staging 流程。

[完整更新说明](docs/releases/HOTFIX-1.1.45.md)

## 1.1.44

- 修复 Update.exe 未识别 `preferredMode=blockmap`，导致 Blockmap 差分更新在检查页和暂存完成页被错误显示为“完整包更新”的问题。
- Blockmap 检查页不再用完整 ZIP 大小冒充预计下载量；现在明确说明先扫描本地可复用块、仅下载缺失块，并显示索引与完整包 fallback 信息。
- `local-sha256` 本地扫描进度明确标注“不计入网络下载”；Range 下载与本地重组分别使用独立状态标题，避免把本地哈希扫描字节数误认为网络流量。
- 新增 standalone updater 回归断言和原生 self-test 项，锁定 Blockmap 模式名称与本地扫描状态文案。

[完整更新说明](docs/releases/HOTFIX-1.1.44.md)

## 1.1.43

- 修复 Remote Workspace 在非 Git 目录中把 Git metadata 的 `None` 序列化为 `null`，进而使 `open_workspace` structured output 校验失败的问题。缺失的 `sha`、`branch`、`originUrl` 现在直接省略。
- 重构 Linux Remote Agent 权限模型：每台主机只安装一个 Agent，新增独立 `installRoot`、`writableRoots` 与 `accessMode`，不再把第一个 allowedRoot 同时当作安装目录和权限根。
- scoped 模式下，读取权限跟随 Linux/SSH 用户，可直接打开未列入 writable roots 的只读数据集；DevSpace 的结构化写工具只允许写入 `writableRoots`。
- scoped 模式的 Shell 与持久进程增加 Linux Landlock 写限制，防止通过绝对路径绕过 writable-root 约束；当前目标 Ubuntu 5.15 内核已验证 Landlock ABI 可用。无 Landlock 时 scoped Shell fail closed。
- Scoped Landlock 仅额外允许向非持久化伪设备 `/dev/null` 写入，保证常见的 `command >/dev/null` 重定向可用；不会因此开放 `/tmp` 或其他真实目录的写权限。
- 新增 Full Access：`installRoot` 只负责保存 Agent，Remote 文件和命令读写权限与 SSH/Linux 用户完全一致。
- systemd、无 systemd 后台 Agent、SSH 离线安装、自动救援和旧 `allowedRoots` 配置同步兼容新的权限模型。

[完整更新说明](docs/releases/HOTFIX-1.1.43.md)

## 1.1.42

- 同版本更新加入 `block-pack-v2` 差分架构：目标 Portable 按 1 MiB 内容块索引并独立压缩，客户端扫描当前安装中可复用的相同块，只通过 HTTP Range 下载缺失块，再在 staging 中重组并逐文件 SHA-256 校验。
- blockmap Range 引擎并行探测已配置镜像、环境/Windows 显式代理与官方直连，只接受真实 HTTP 206，并按实测 RTT/吞吐排序和 failover；完整 ZIP 与 `file-delta-v1` 保持为后备路线。
- 新增 blockmap header 摘要、chunk SHA-256、最终文件 SHA-256 三层完整性检查，以及无 Range、错误 header、Windows 临时文件句柄和完整重组回归。
- 同版本热修复：修正“远程服务器”一级页面在非全屏窗口中滚动到底仍有底部文字被主窗口 footer 遮住的问题；改为外层滚动 viewport + 完整固定高度内容面板，滚动范围与真实内容高度一致。
- 同版本热修复：修正 Remote Agent 一键恢复对 `online-recent` 的误判。原生 UI 通过短生命周期管理进程读取 Agent 状态，无法持有运行中 DevSpace 的 WebSocket connection set，因此健康 Agent 会在该管理通道显示为 `online-recent`；现在 `online` / `online-recent` 均作为 heartbeat 已恢复，`offline` / `revoked` 仍按失败处理。已在线 Agent 点击“一键恢复 / 安装”时直接返回，不再无意义 repair。
- 将 Remote Agent SSH 救援升级为“进程拉起 + heartbeat 验证 + 原 Agent repair enrollment”。已有 Agent 启动后仍不回 heartbeat 时，自动刷新同一 Agent ID 的 endpoint/Secret 并原位修复，不再只弹出“SSH 操作完成但 heartbeat 未恢复”。
- 一键 SSH 安装改为 Windows 端直接传输随包 `install.sh` 与 `devspace-agent.py`，Linux 端仅需 SSH、Bash、Python 3 和 allowedRoot 写权限；不再要求远端存在 `curl`、`sha256sum` 或具备公网下载能力。
- 默认用户级状态目录改为 `<第一条 allowedRoot>/.devspace-agent/<独立实例>/`。实例目录由 enrollment 唯一标识生成，多用户共享同一服务器、同一 Linux 用户和同一 allowedRoot 时不会覆盖彼此的 `config.json`、PID、日志或 Agent 文件；repair 会按 Agent ID 找到原实例目录。
- 手动安装命令默认使用普通用户 `bash`，不包含 `sudo bash`，并显式传入受 allowedRoot 约束的 `--state-dir`；旧 `~/.local/state/devspace-agent` 与 `/var/lib/devspace-agent` 仍保留救援兼容。
- “远程服务器”从“配置与权限”的子入口提升为左侧一级页面，位于“配置与权限”和“插件管理”之间；新 SSH profile 默认启用自动救援。
- v1.1.42 同步重建 `1.1.32、1.1.33、1.1.34、1.1.36～1.1.41 -> 1.1.42` 的直达增量，按要求不发布 `1.1.35 -> 1.1.42`；同时保留 carry-forward 历史图和 1.1.33 Rescue。这些 ZIP 仍只存在于 GitHub Release。

[完整更新说明](docs/releases/HOTFIX-1.1.42.md)

## 1.1.41

- 修复 Remote Agent SSH 救援脚本的 Windows CRLF → Linux Bash 传输问题。所有送入 `ssh ... bash -s` 的脚本现在在发送前统一规范化为 POSIX LF，避免 `set -eu\r`、`do\r` 被 Bash 当成非法参数/语法。
- 增加原生 self-test 和 SSH rescue contract 的 CRLF 回归；DPAPI AskPass、已有 Agent 优先恢复、systemd/nohup 以及手动安装 fallback 行为不变。
- 将 1.1.41 作为稳定兼容 Release：继续发布 `1.1.32`～`1.1.39` 各自直达 1.1.41 的精确增量，同时发布 `1.1.40 -> 1.1.41` 邻接增量、carry-forward 历史增量图，并保留 1.1.33 Rescue fallback。

[完整更新说明](docs/releases/HOTFIX-1.1.41.md)

## 1.1.40

- 将 1.1.40 定义为更新协议迁移点：Release workflow 一次性生成 `1.1.32`～`1.1.39` 各自直达 1.1.40 的八个精确增量包，并继续为 1.1.33 提供 direct-overlay Rescue；迁移 ZIP 只发布到 GitHub Release，不进入 Git 历史。
- 1.1.40+ 更新器新增历史稳定 Release 增量图和最小下载量路径规划。后续每个版本只需保留“上一版 → 当前版”差分，跳版用户由客户端拼成 `incremental-chain`；所有步骤先下载/校验，再一次停服、一次事务应用，任何中间步骤失败都会回滚到原始安装版本并保留完整 ZIP fallback。
- 最新版 `update-manifest.json` 会继续携带已验证的历史增量图；跳版更新优先使用这个小清单规划路径，清单不可用时才枚举历史 Release，避免常规升级依赖大量 GitHub API 查询。
- Remote Workspace Agent 页面新增 SSH 主机/IP、端口、用户名、密码、测试连接和“一键恢复 / 安装 Agent”。已有 Agent 优先按原 identity 恢复；确认未安装才创建短期 enrollment。systemd、普通用户 `nohup` 和原手动安装命令继续保留。
- SSH 密码使用 Windows DPAPI CurrentUser 加密保存，并只通过子进程环境 + `DevSpace-SshAskPass.exe` 交给 OpenSSH；不会写进 SSH 参数、远程命令或 DevSpace 日志。主控制中心支持用户明确启用的后台 SSH 恢复，并对单 Agent 做两分钟限频。
- 新增 `read_attachment` 原生 MCP 多模态工具；PNG/JPEG/WebP/GIF 返回 `image`，PDF/SVG 返回嵌入式 `resource`。普通 `read` 对这些文件也自动走同一路径，避免为读取图片/PDF调用本地 Codex Runtime、OCR、`pdftotext` 或子模型。
- 修复原生控制中心圆角输入框只有上半部可点击的问题：公共 `FieldHost` 与 `RemoteInputHost` 现在对整个可见输入区域做 hit forwarding，并将单行编辑控件垂直居中；Remote Agent 两处说明文字也改为不裁切的自适应/滚动布局。
- 新增真实两段增量事务回归、SSH 救援安全契约、1.1.40 Release 迁移契约和原生图片/PDF内容块测试。Portable Protocol 仍为 `1.5`，顶层 MCP Schema 因 `read_attachment` 新增而变化。

[完整更新说明](docs/releases/HOTFIX-1.1.40.md)

## 1.1.39

- 新增 Remote Workspace Backend：Windows 继续作为唯一 MCP/OAuth Control Plane，Ubuntu/Linux 通过轻量出站 Agent 登记后可使用 `devspace://<agent-id-or-name>/absolute/linux/path` 直接打开；文件、搜索、patch、命令、PTY、持续进程、file watch、review/rollback 等继续复用现有 workspaceId。
- 修复首版 1.1.39 在公网 enrollment ACK 丢失/瞬时断线时会出现“Windows 已创建 Agent、Linux 尚未拿到 Agent Secret、一次性 Token 又已永久失效”的半注册状态。Enrollment 现在采用两阶段确认：首次使用后保留 2 分钟恢复窗口，同一 Token 重试会复用 Agent ID、轮换为新的 Agent Secret；Linux 原子写入凭据后显式确认，控制端随即销毁 enrollment。Agent 默认自动尝试 3 次，并输出 WebSocket close code/reason。
- Linux installer 在重新登记前会暂停已有 `devspace-agent.service`，避免旧守护进程与新 enrollment 竞争连接；登记失败时会尝试恢复原服务。Agent/installer 仍保持 SHA-256 链式校验、普通用户运行与 systemd sandbox 边界。
- 修复容器/非 systemd Ubuntu 的安装失败：仅当 PID 1 确实是 systemd 时才创建并启用 systemd unit；否则自动以普通 Linux 用户通过 `nohup` 后台模式启动 Agent，并保存 PID/日志。该模式可跨 SSH 退出保持运行，不再因 `systemctl` 无法连接 bus 而把已成功的 enrollment 判为失败。
- 修复生成的一次性安装命令末尾直接执行 `exit $rc` 会主动关闭用户当前 SSH shell 的问题；安装过程现在运行在子 shell 中，仍保留正确退出码，但不会关闭交互式 SSH 会话。
- 第三次 1.1.39 原位修订将 Linux Agent 默认安装模式改为**无 sudo 用户级安装**：生成的一键命令不再包含 `sudo`，普通账号可直接安装到 `~/.local/state/devspace-agent`；若之前 1.1.39 已把 `/var/lib/devspace-agent` 交给当前用户，则自动复用该可写目录原位升级，避免重复 Agent。只有管理员显式用 sudo/root 执行 installer 时才走系统级 systemd 路径。
- 重做 **AI / MCP OAuth 客户端** 窗口：彻底移除该页易受 DPI/Dock 瞬时尺寸影响的 SplitContainer，改用与主页一致的 SurfacePanel / FieldHost / ModernButton 视觉体系，并把“新建手动客户端”与“当前选中客户端凭据”拆成独立区域，避免把 ChatGPT DCR Client ID 误当成 Gemini 手动 Client ID。
- Remote Linux Agent 管理窗口第三次收口：不再使用生硬 DataGridView/标准方框。Agent 改成与主页状态卡一致的圆角动态磁贴，支持 hover、选中、状态点和自适应双列/单列；输入框改为实心背景的独立圆角输入宿主，焦点时使用主页蓝色描边。按钮行改为固定 44px 真实高度并取消窄行裁切，同时仍保持单层自绘，避免早期多层透明 SurfacePanel 的 resize 残影。
- 1.1.39 Release 资产按同一版本号重新构建并原位替换；Portable Protocol 仍为 `1.5`，原 1.1.39 已新增的顶层 MCP Schema 不再发生第二次变化。

[完整更新说明](docs/releases/HOTFIX-1.1.39.md)

## 1.1.38

- 将维护版 `@waishnav/devspace` 上游兼容基线从 1.0.5 选择性同步到 1.0.7；不直接覆盖 Portable fork，保留现有 sparse review、OAuth、full-access 权限、插件、Memories、Computer Use、会话管理、更新器和原生 UI 扩展。
- 移植上游 1.0.6 的 ChatGPT conversation-aware checkout reuse：宿主提供 `_meta["openai/session"]` 时，同一 conversation + 同一 checkout 项目复用同一个 workspaceId；首次 open 返回完整 bootstrap，重复 open 只返回简化续用信息。
- 新增 SQLite `workspace_conversation_bindings` migration，使 conversation → workspace 绑定跨 MCP 重连和 DevSpace 重启保持；绑定指向归档 session、丢失目录或失效 root 时自动清理并重建。
- 同一 conversation/target 的并发重复 open 共享一个 pending operation，避免竞态创建多个 workspace；worktree 模式仍保持每次请求创建新的隔离 worktree。
- 新创建 workspaceId 改为 `ws_` + 10 位随机十六进制；已有长 UUID workspaceId 不迁移、不失效，仍由持久 session store 恢复。
- unknown workspaceId 错误改为明确要求重新打开目标项目/worktree并继续使用新 ID；上游 review-checkpoint 文件没有整包覆盖，本项目现有 sparse-journal-v4 的历史冻结、空间上限、rollback/snapshot 语义继续作为权威实现。
- 新增 conversation metadata、同会话复用、并发合并、重启恢复、stale/archived binding 恢复、compact ID 与 unknown-ID 指引回归；Portable Protocol 仍为 `1.5`，顶层 MCP tool schema 不变。

[完整更新说明](docs/releases/HOTFIX-1.1.38.md)

## 1.1.37

- 修复原生控制中心 `AI / MCP OAuth 客户端` 页面首次打开时的 WinForms `SplitContainer` 约束异常：不再在容器真实尺寸稳定前写死 `SplitterDistance` 与 Panel MinSize。
- 新增共享 `SafeSplitLayout`，按实时 `ClientSize`、`SplitterWidth` 和目标比例动态 clamp；临时尺寸不足时安全放宽 Panel MinSize，尺寸恢复后再恢复设计约束。
- OAuth 客户端窗口启用 DPI autoscaling；原生 UI 自检覆盖 120–1800 px 的瞬时宽度，以及横向分栏 90–980 px 的瞬时高度。
- 插件、Memories、日志分栏同步采用安全布局路径，防止同类异常扩散到其它页面。
- Portable Protocol 仍为 `1.5`，顶层 MCP tool schema 不变。

[完整更新说明](docs/releases/HOTFIX-1.1.37.md)

## 1.1.36

- 修复 1.1.33 起暴露出的完整包 Apply 事务边界问题：更新前 `portable-manager stop` 不再以 ignore-failure 方式执行；旧 Portable 未能完全停止时直接中止，任何程序文件都不移动，避免带锁目录进入半更新状态后再依赖脆弱回滚。
- 将“程序文件提交”与“任务/服务/公网 tunnel 恢复”拆成两个阶段。目标程序文件替换完成并通过 `VERSION-MANIFEST.json` 校验后即提交新版本；后续 `install-tasks/start` 失败只返回 `servicesRecovered=false` 与错误详情，不再把已经正确安装的新版本回滚。
- 新版 Update.exe 增加 Apply 级 full fallback：增量 Apply 失败且后端明确记录 `rolledBack=true` 时，强制 Stage 一次完整包并再 Apply 一次；不在回滚不完整时继续，不无限循环。
- Release pipeline 除常规“上一稳定版 → 1.1.36”增量包外，固定生成 `DevSpacePortable-Update-1.1.33-to-1.1.36.zip`，让 1.1.33 用户优先下载小型增量资产而不是 500+ MiB 完整包。
- 新增 `DevSpacePortable-Rescue-1.1.33-to-1.1.36.zip` direct-overlay-v1 救援包：关闭旧 Portable 后可直接解压到安装目录并覆盖；`data`、`logs`、`reports` 永不进入该包。构建器如果发现目标版本需要删除 1.1.33 中的旧文件会拒绝生成，避免“只覆盖不删除”留下不兼容残留。
- 本地 Release 构建继续将完整包、增量包和救援包保存在源码根目录 `E:\program\Python\DevSpaceDeploy`；Portable Protocol 仍为 `1.5`，顶层 MCP tool schema 不变。

[完整更新说明](docs/releases/HOTFIX-1.1.36.md)

## 1.1.35

- OAuth Dynamic Client Registration 不再把远程回调域名写死为 `chatgpt.com`：标准 HTTPS 回调、localhost/loopback HTTP(S) 和符合反向域名格式的 native private URI scheme 均可注册，因此 Gemini、Claude、Cursor、IDE 和未来其它标准 MCP 客户端不再需要 DevSpace 维护厂商白名单。
- Owner Password 授权页新增明确的 Redirect URI 展示；即使开放厂商无关 DCR，用户仍能在授权前核对授权码将返回到哪里，服务端继续要求授权请求与已注册 redirect 精确匹配。
- 原生“配置与权限”新增 **AI / MCP OAuth 客户端** 管理入口，为不支持 DCR 或要求显式 Client ID/Client Secret 的客户端提供本地预注册：支持创建、列表、复制 ID、一次性 Secret、轮换 Secret、删除并撤销 Token。已有 Secret 不通过列表接口回显。
- 远程明文 HTTP redirect 继续拒绝；Secret 轮换与客户端删除都会撤销该客户端已有 Access/Refresh Token。Portable Protocol 仍为 `1.5`，顶层 MCP tool schema 不变。

[完整更新说明](docs/releases/HOTFIX-1.1.35.md)

## 1.1.34

- 彻底修复“会话与回退”旧记录随未来文件状态变化重新变成 `0` 的语义问题：成功的结构化文件修改结束后立即冻结本轮历史 summary/files/diff；后续会话即使继续修改同一文件或把它改回 baseline，旧会话仍显示自己当时真实发生的修改。
- 纯只读 workspace 打开、SSH/GPU 监控与 shell-only 轮次不再创建持久 review 目录；原生 UI 默认隐藏空会话，并新增“显示空会话”诊断开关。升级后会自动清理 1.1.33 及更早版本留下的可丢弃空记录。
- 保留 512 MiB 全局回退状态硬上限，但达到存储压力时不再优先删除整轮历史：先释放旧会话的 rollback object/safety snapshot，保留轻量历史 summary/files/diff；被释放快照的会话仍可审阅，但明确标记为不可回退，从而同时控制空间并长期保留历史记录。
- 更新下载改为“官方元数据 + 镜像优先传输”：版本、大小和 SHA-256 只信任官方 GitHub；ZIP 默认优先 `ghproxy.net`，失败后快速切回官方 Release URL。系统代理开启时优先使用系统代理，没有可用代理时自动使用 direct/TUN；镜像只负责传输，最终仍以官方 SHA-256 验证。
- 已在线实测 `1.1.32 -> 1.1.33` 的 5.8 MiB 增量包经 `ghproxy.net + Windows system proxy` 下载并通过官方 SHA-256；同时用不可达镜像验证了两次有界失败后自动回落官方源。
- DevSpace server capability version 更新为 `1.1.34`，Portable Protocol 仍为 `1.5`，顶层 MCP tool schema 不变。

[完整更新说明](docs/releases/HOTFIX-1.1.34.md)

## 1.1.33

- 修复“会话与回退”中旧修改记录偶发变成 `0` 或直接消失的问题。根因是 `review-sessions-v4` 把所有会话统一限制为 30 个，而 VGSP/LC-PiSA-SR 等高频只读监控会话同样占用这个数量配额，最终会把更旧但真正保存了 tracked baseline/rollback 数据的会话目录删除。1.1.33 改为只对无 tracked baseline、无 safety snapshot、无 shell mutation、无实际修改且未置顶的空会话执行 30 轮数量淘汰；真实修改会话不再因为后续空会话数量增长而被删除，512 MiB 全局 review-state 上限仍然作为硬存储边界。
- 插件管理新增“导出当前选中插件包”。导出的是所选插件**所选版本**的完整可安装 ZIP，而不是单独的 `manifest.json`；导出过程使用临时文件、ZIP 内容校验和 SHA-256，导出的包已加入“卸载后重新安装”往返回归测试。
- 将 `codex-runtime-bridge` 固化为所有正式 ZIP 的强制内置插件：完整 Portable ZIP 构建会校验其 manifest/runtime/keep-awake/Skill 文件，缺失即失败；增量更新 ZIP 即使插件相对基线未变化，也会携带 `setup/bundled-plugins/codex-runtime-bridge/` seed payload。
- DevSpace server capability version 更新为 `1.1.33`，Portable Protocol 仍为 `1.5`，顶层 MCP tool schema 不变，因此本次升级不要求重新 OAuth 或重新 Scan Tools。

[完整更新说明](docs/releases/HOTFIX-1.1.33.md)

## 1.1.32

- 修复 1.1.31 “检查更新”按钮启动 `Update.exe` 后立即以 CLR 未处理异常退出的问题。Windows `.NET Runtime 1026` 证实旧主 UI 将带尾部反斜杠的 Portable 根目录手工拼成 `--root "D:\\DevSpacePortable\\"`，Windows 命令行解析会吞掉闭合引号，最终让 `ResolveRoot()` 收到损坏参数并在 `Path.GetFullPath()` 抛 `System.ArgumentException`。1.1.32 主 UI 不再向同目录 Update.exe 传冗余 `--root/--current`，只传必要的 `parent-ui` PID；更新器内部其余子进程参数统一使用完整 Windows quoting 规则，并增加顶层异常提示，避免再次以 CLR 崩溃码静默退出。
- 将原生 Windows Logo 统一为当前控制中心使用的蓝紫底白色 `D`：主窗口、独立 Update、文件差异、完整内容、详细诊断、关闭选择、首次部署等标题栏以及系统托盘全部复用同一个品牌绘制实现，不再显示 .NET/默认应用图标。
- 新增 updater/brand regression：验证主 UI 启动更新器时不再传易损 root/current 参数、Windows 参数 quoting 对尾部反斜杠安全、两个原生程序都能创建品牌 Icon。

[完整更新说明](docs/releases/HOTFIX-1.1.32.md)

## 1.1.31

- 修复原生 UI“检查更新”点击后更新窗口可能没有被用户看到的问题：启动后等待并验证可见窗口；已有同一 Portable 的 Update.exe 时直接恢复并前置现有窗口；启动失败/立即退出/超时均在主 UI 明确报错，不再静默。
- 重做更新网络容错：检查更新优先使用与系统代理无关的 direct/TUN 传输，动态读取 Windows/环境代理作为 fallback；支持 HTTP/SOCKS、PAC/WinINET 路径与代理端口变化；网络路径切换时刷新候选重试。GitHub Release API 提供 asset SHA-256 时直接使用，不再强制额外下载 update-manifest.json 才能完成版本检查。
- 公网隧道“按需关闭”从绿色 ready 改为独立的琥珀色 `idle` 状态；这是正常用户选择，不计入整体 warning/error。
- 修复 `statusText()` 缺少 `internetProxy` 局部变量导致“刷新概览”和“保存并部署”出现 `ReferenceError: internetProxy is not defined` 的回归。
- 修复长期运行时 DevSpace Node 堆持续增长最终导致上游 502 的结构性风险：MCP transport/server 会话、workspace/review 热缓存、活动进程、文件 watcher 与待交换 OAuth code 全部增加明确上限/空闲回收；持续进程输出缓冲去除高分配 `Array.from()` 路径并减小 retention；大型数据目录的嵌套指令发现增加时间、条目、目录和深度预算。没有通过提高 V8 heap 上限掩盖问题。

[完整更新说明](docs/releases/HOTFIX-1.1.31.md)

## 1.1.30

- 修复首页 `dashboard-status` 的 ngrok Agent 发现逻辑会无条件扫描 `127.0.0.1:4040-4049` 的 P0 兼容性问题。实机复验确认企业 VPN 的本地服务也可能监听这些端口，周期性 `/api/tunnels` 请求会干扰其会话并导致服务端注销。
- ngrok Agent 状态检测改为严格所有权链：只接受当前 Portable 自带的 `runtime/ngrok/ngrok.exe`，并要求 PID 记录或当前 Portable 的 ngrok 配置路径能够证明进程归属；随后只枚举这些已验证 PID 自己的 TCP LISTEN 端口，再对这些端口查询 `/api/tunnels`。
- 彻底移除“猜测 localhost 端口”的发现方式。任何不属于 DevSpace 的本地服务，无论占用 4040、4041、4042 或其他端口，首页、启动检查与 tunnel 健康判断都不会主动访问它。
- 新增网络隔离回归契约，明确禁止 `4040-4049` 扫描，并要求 ngrok Agent 探测必须同时满足可执行文件路径、Portable 配置归属和监听 PID 所有权过滤；Portable Protocol 仍为 1.5，顶层 MCP Schema 不变。

[完整更新说明](docs/releases/HOTFIX-1.1.30.md)

## 1.1.29

- 本地 MCP 与公网 tunnel 拆成真正独立的生命周期：保存/部署默认只安装并启动 `127.0.0.1` MCP，公网 tunnel 任务默认保持禁用，只有用户明确点击“启动公网隧道”才启用；本地启动不再要求 ngrok/cloudflared runtime 或 tunnel Token；更新/任务修复会保留已有 tunnel 的 enabled/disabled 状态，不会把用户关闭的 tunnel 自动重新打开。
- 首页自动刷新彻底取消主动公网回打，只做本地回环、任务、PID 和 tunnel agent 的被动检查；公网 OAuth/HTTP 验证仅在用户进入“详细信息”并明确执行验证/诊断时发起，避免企业 VPN 会话中每 3 秒产生额外公网连接。
- tunnel supervisor 不再因为第三方网卡、地址或路由拓扑变化主动停止/重连 ngrok/cloudflared；这些变化仅只读记录。只有 DevSpace 自己的显式代理配置变化、显式本地代理失效或 tunnel 子进程真实退出时才管理自己的子进程。
- tunnel 子进程继续清空继承的 `HTTP_PROXY`/`HTTPS_PROXY`/`ALL_PROXY` 等环境变量；只有用户显式配置的 DevSpace tunnel 代理才会注入，因此 v2ray/Clash/sing-box 的系统代理开关不会自动成为 DevSpace tunnel 的依赖。
- 新增只读 Windows 系统代理诊断，可识别“ProxyEnable 仍开启但 `127.0.0.1` 代理端口无人监听”的失效代理状态；只有用户明确点击修复时才关闭该系统代理，并保存可恢复备份。正常启动、状态刷新、tunnel 运行均不写系统代理、DNS、路由、网卡或第三方进程。
- 新增网络隔离契约回归，覆盖本地/tunnel 分离、默认 tunnel opt-in、首页零主动公网探测、拓扑变化不重启 tunnel、环境代理隔离和厂商无关性；Portable Protocol 仍为 1.5。

[完整更新说明](docs/releases/HOTFIX-1.1.29.md)

## 1.1.28

- 修复首页探测器用同步公网 curl 阻塞 Node 事件循环，导致健康本地 MCP 偶发显示 `0/0` 并标红的问题；回环探测改为独立直连，公网探测异步并发；
- 本地状态刷新缩短为 3 秒；成功公网验证缓存 15 秒，失败结果仅缓存 2 秒；部署操作和详细信息刷新完成后主动同步主页，监听存在但一次传输检查未完成时进入复核态而不是立即报错；
- 厂商无关地观察所有已连接 IPv4 网卡、地址和活动路由；任一拓扑变化会立即静默 DevSpace 自有公网 tunnel 与公网探测，本地 MCP 不停止，完整拓扑连续稳定 15 秒后才恢复；
- 不再自动把 WinINET/环境本地代理注入 ngrok；只有用户显式 `proxy_url` 才使用代理，否则遵循 Windows 系统选路，避免依赖部分 ngrok 账号不支持的代理功能；
- 公网诊断严格跟随 tunnel 已选出口，不跨显式代理/系统路由回退；新增慢代理、静默窗口、分流路由与 BOM 配置回归，策略保持厂商无关、只读网络观察和第三方零修改；Portable Protocol 仍为 1.5。
- Release 构建排除 1.1.27 曾误打包的源码本地测试输出 `true`；增量更新按基线哈希移除正式副本中的该构建杂质。

[完整更新说明](docs/releases/HOTFIX-1.1.28.md)

## 1.1.27

- 修复独立更新器在 Portable 计划任务缺失、被外部清理或定义过期时，文件替换完成却因直接执行 `start` 而安装失败的问题；
- 更新事务在目标文件校验后统一执行“重建任务 → 启动服务”，回滚路径也会在恢复旧文件后重建旧版本任务并恢复服务；
- 回滚结果持久记录文件恢复、服务恢复、回滚错误和保留备份位置，不再无条件宣称回滚成功；控制中心自动启动失败不再撤销已经成功的程序更新；
- PowerShell 后端输出结构化失败结果，并为旧版 `Update.exe` 保留包含真实原因的最后一行；新版更新窗口优先读取结构化错误和 `update-progress.json`，不再显示无意义的 `FullyQualifiedErrorId`；
- 新增隔离的真实 Apply 回归，覆盖缺任务自动修复、强制启动失败、旧文件恢复、任务重建、旧服务恢复和错误透传；Portable Protocol 仍为 1.5，顶层 MCP Schema 不变。

[完整更新说明](docs/releases/HOTFIX-1.1.27.md)

## 1.1.26

- 移除 1.1.25 按 EasyConnect/Sangfor 会话持续暂停公网 tunnel 的过度隔离策略；MCP 公网隧道不再绑定任何具体 VPN/TUN 厂商、进程或网卡名称；
- 新增只读的 Windows 活动默认路径指纹与稳定性防抖；路径稳定变化后只重连 supervisor 持有的 tunnel child，短暂路由抖动不打断现有隧道；
- 多条默认路由改为信息状态，公网探测保持启用；本地正常而公网不可达时明确提示 VPN、TUN、防火墙或企业策略限制及独立代理/中继选项；
- 公网初始就绪超时时保留本地 MCP 与 tunnel supervisor 自动恢复，不再停止整套服务；显式 ngrok 代理优先级、环境代理隔离和第三方状态零修改边界保持不变；
- Portable Protocol 仍为 1.5，顶层 MCP Schema 不变。

[完整更新说明](docs/releases/HOTFIX-1.1.26.md)

## 1.1.25

- EasyConnect/Sangfor 会话存在期间持续隔离 DevSpace 自有公网 tunnel，本地 MCP 保持运行；不再依赖固定时长的登录稳定等待；
- 首页把预期的 VPN 隔离显示为警告而不是故障，并加入连续失败复核，修复日志正确但首页偶发保持红色的问题；
- 只读检测 EasyConnect 与第三方 TUN 默认路由竞争，不修改第三方进程、配置、系统代理、注册表、网卡或路由；
- 删除首页“最近操作”，文件差异和 Memories 完整内容改为可缩放、可最大化的独立窗口，文件差异窗口保留回退与恢复；日志页加入可拖动分隔条；
- Portable Protocol 仍为 1.5，顶层 MCP Schema 不变。

[完整更新说明](docs/releases/HOTFIX-1.1.25.md)

## 1.1.24

- 新增独立 `Update.exe`，主控制中心“检查更新”只负责启动更新程序，不再在主 UI 进程中执行 Check/Stage/Apply；
- `Update.exe` 独立显示 GitHub 检查、实际更新方式、实时下载百分比/速度/网络路径，并允许直接双击运行；
- Apply 前将更新器自身复制到系统临时目录，由临时控制器验证并关闭 DevSpace 主 UI 后执行事务替换；正常更新链不再依赖 Task Scheduler；
- `file-delta-v1` changed file 改为完整目标文件替换语义：changed file 的 base hash 漂移只记录诊断，不再触发完整包兜底；目标 SHA-256、ZIP SHA-256、持久化目录隔离和删除文件 base hash 校验仍严格执行；
- 保留旧 updater/manager 更新命令用于从旧版本升级和故障兼容；Portable Protocol 仍为 1.5。

[完整更新说明](docs/releases/HOTFIX-1.1.24.md)

## 1.1.23

- “会话与回退”同名会话分组默认折叠，分组标题以 `▶/▼` 显示状态并支持单击展开/折叠；搜索命中时临时展开匹配分组；
- 新增“全部折叠 / 全部展开”，大量历史轮次不再一次性占满会话列表；分组标题不会被误当作具体会话打开；
- 首次生成 Owner Password 的窗口明确展示 `auth.json` 完整路径，并分别提供“复制 Owner Password”和“复制 auth.json 路径”按钮；
- 保持 1.1.22 非侵入式网络策略，不把 EasyConnect/Sangfor 或 v2rayN 生命周期纳入 DevSpace 管理；
- Portable Protocol 仍为 1.5，不修改顶层 MCP Schema。

[完整更新说明](docs/releases/HOTFIX-1.1.23.md)

## 1.1.22

- tunnel supervisor 改为非侵入式网络策略：不再扫描 EasyConnect/Sangfor 进程与 VPN 网卡，不再因为第三方 VPN 状态变化周期性停止/恢复 ngrok；
- ngrok tunnel 默认隔离环境中的 WinINET/`HTTP_PROXY`/`HTTPS_PROXY`/`ALL_PROXY`，因此先打开 v2rayN 系统代理不会强制 ngrok 使用该代理；透明 TUN 仍可自然接管 direct socket。GitHub 更新与公网健康检查独立使用健康代理候选并跳过未监听的 `127.0.0.1` 代理；
- GitHub updater 统一使用健康代理候选 + direct/TUN 路径，避免无效本地代理导致 Check/Stage 长时间失败；
- `file-delta-v1` 继续严格保护普通程序文件与删除文件，同时允许少量 Release 构建生成物在本地构建与 GitHub Actions canonical 构建之间存在合法 base hash 差异，避免无意义的 500+ MB 完整包回退；
- Apply 启动改为一次性用户级 Task Scheduler 控制器并增加启动 ACK；UI 只有确认独立更新器已经运行后才关闭，启动失败时保留 UI 并显示诊断信息；
- 首页改为 7 秒自动刷新活动指示器，总状态、MCP、tunnel、HTTP/OAuth、核心文件、网络策略与 Computer Use 不再依赖手动刷新；
- 新增“详细信息”对话框，保留完整状态、HTTP 验证、隧道诊断、文件验证、DevSpace/tunnel/update 日志及任务计划程序入口；
- Portable Protocol 仍为 1.5，不修改顶层 MCP Schema。

[完整更新说明](docs/releases/HOTFIX-1.1.22.md)

## 1.1.21

- 修复 DevSpace 公网 tunnel 与 EasyConnect/Sangfor、v2rayN 等本机网络软件共存时可能造成 VPN 会话失效或代理不可用的问题；
- 新增 tunnel 网络监督器：Sangfor VPN 正在协商时暂停 ngrok，虚拟网卡稳定后再恢复，避免在 VPN 登录和路由切换窗口维持竞争性的公网长连接；
- 自动检测已启用且可用的本地 WinINET HTTP/SOCKS 代理，并让 DevSpace tunnel 跟随该代理出站；网络路径变化时只重建 DevSpace 自己的 tunnel 子进程；
- 默认启用“VPN/代理兼容模式（推荐）”，但不修改 WinINET/WinHTTP、路由表、网卡或 EasyConnect/v2rayN 自身配置和进程；
- 状态输出增加 tunnel 网络模式、VPN 状态、代理来源和 supervisor PID；新增网络共存回归并验证 WinINET 注册表前后完全不变；
- 保持 `file-delta-v1` 增量优先、完整 ZIP 自动兜底、Protocol 1.5 与现有 OAuth/MCP Schema。

[完整更新说明](docs/releases/HOTFIX-1.1.21.md)

## 1.1.20

- 修复打开原生 UI 时可能依据陈旧 Computer Use Broker PID 误终止第三方进程的问题；
- Broker 停止前必须验证当前 PID 的可执行文件确为当前 Portable 的 `node.exe`、命令行包含当前 `computer-use-broker.cjs`，且 leaseId 与状态文件一致；身份不匹配时仅清理陈旧状态，绝不 `taskkill`；
- 新增启动期陈旧 PID 回归，使用外部 `PING.EXE` 模拟 EasyConnect/v2rayN 等无关进程并验证 `ui-open`/`ui-close` 不会结束它；
- 实机只读网络检查未发现 MCP/ngrok、sing-box 与 Sangfor 的监听端口重叠；本版不修改 EasyConnect、v2rayN、系统代理、WinHTTP 或路由；
- 继承 1.1.19 的更新下载、非递归停止、shutdown 与完整/增量更新安全机制，Protocol 保持 1.5。

[完整更新说明](docs/releases/HOTFIX-1.1.20.md)

## 1.1.19

- GitHub updater 改为 curl-first、有界代理失败切换、`--noproxy '*'` 直连 fallback、断点续传与低速超时检测；
- 原生 UI 增加更新下载百分比、字节数、实时速度、ETA、校验/解压阶段和当前网络路径显示，不再长时间只显示“执行中”；
- 更新器不启动、停止或修改 EasyConnect、v2rayN、WinINET/WinHTTP 系统代理；网络 fallback 仅作用于当前 GitHub 请求；
- 修复停止逻辑递归 `taskkill /T` 可能误杀第三方子进程的问题，改为仅按当前 Portable 根目录直接归属识别 PID，并逐个终止；
- “停止全部并退出”会保持任务禁用；卸载计划任务后执行第二次严格 PID 清理并 fail-closed，保证 UI/manager 退出后不应残留 Portable 后台进程锁定目录；
- 保持 `file-delta-v1` 增量优先、完整 ZIP 自动兜底、事务回滚和 Protocol 1.5。

[完整更新说明](docs/releases/HOTFIX-1.1.19.md)

## 1.1.18

- 显式 Memories 页面默认只展示所选工作区的 workspace Memory 与所有 global Memory，避免把其他项目的工作区记忆混在当前视图中；
- 新增“查看工作区”选择器与“显示其他工作区”开关，其他工作区 Memory 只有用户主动开启后才显示；
- Memory 列表增加“当前工作区 / 全局 / 其他工作区”范围标识与工作区列，并按范围和更新时间排序；
- 右侧新增只读“完整内容预览”，选择 Memory 后可直接查看标题、作用域、工作区、标签、更新时间和完整正文；
- 沿用 1.1.16+ 的增量优先、完整 ZIP 兜底更新机制；从 1.1.17 升级 1.1.18 时可使用精确版本增量包，Portable Protocol 保持 1.5。

[完整更新说明](docs/releases/HOTFIX-1.1.18.md)

## 1.1.17

- 完整 Portable ZIP 直接预置 `data/plugins/installed/codex-runtime-bridge/<版本>/`，与 PluginManager 实际安装路径一致，并移除错误的根目录 `plugins/installed/...` 布局；
- 发布构建自动把 `setup/bundled-plugins/` 镜像到 `plugins/installed/`，并在打包前校验 Codex Runtime Bridge 的 manifest、runtime 和 Skill；
- 正式部署优先从 Release 内 `plugins/installed/` 向持久化的 `data/plugins/installed/` 做非破坏性 seed，用户插件状态仍由 `data/` 持久化；
- GitHub updater 增加 TLS 1.2、最多 3 次有界重试和 `curl.exe` fallback，覆盖 Release metadata、manifest、增量包及完整包下载；
- Portable 与服务端版本统一为 1.1.17，Protocol 保持 1.5。

[完整更新说明](docs/releases/HOTFIX-1.1.17.md)

## 1.1.16

- GitHub 在线更新升级为文件级增量优先、完整 ZIP 自动兜底；
- 增量包包含变更文件、删除清单、基础 SHA-256 与目标 SHA-256，基础文件发生本地漂移时自动回退完整包；
- 修复会话详情选择文件后仍渲染整轮 patch 的 bug，兼容 `jsdiff createTwoFilesPatch` 的分隔格式；
- 差异视图增加旧/新双行号 gutter，并切换到 Segoe UI Variable / Cascadia Code 现代字体体系；
- Portable 与服务端版本统一为 1.1.16，Protocol 保持 1.5。

[完整更新说明](docs/releases/HOTFIX-1.1.16.md)

## 1.1.15

- 新增公开 GitHub Release 在线检查、下载、校验、受控重启和失败回滚；
- 会话历史按名称分组，分组及组内轮次均按最近更新时间倒序；
- 文件差异改为现代深色逐文件视图，未选择文件时不再展示整轮 patch；
- 关闭窗口可选择最小化到系统托盘或仅退出控制中心，并可记住选择；
- Portable 与服务端版本统一为 1.1.15，Protocol 保持 1.5。

[完整更新说明](docs/releases/HOTFIX-1.1.15.md)

## 1.1.14

- 修复原生 UI 操作期间整个内容区域变白；
- 会话审阅改为列表与详情子页面；
- 新增显式 Memories 管理页面；
- Portable 与服务端版本统一为 1.1.14，Protocol 保持 1.5。

[完整更新说明](docs/releases/HOTFIX-1.1.14.md)

## 1.1.13

- Computer Use 金色边框改为会话级保持；
- `computer_action` 默认不返回截图，观察帧改为显式请求。

[完整更新说明](docs/releases/HOTFIX-1.1.13.md)

## 1.1.12

- 增加多显示器金色控制边框；
- 增加批量动作和进程内 `SendInput`；
- 收紧 Computer Use 队列与响应轮询。

[完整更新说明](docs/releases/HOTFIX-1.1.12.md)

## 1.1.11

- 使用有界稀疏审阅日志替代全目录 shadow Git；
- 修复大型目录审阅导致的 P0 磁盘膨胀；
- 加固服务启停、计划任务和 Codex Runtime Bridge Doctor。

[完整更新说明](docs/releases/HOTFIX-1.1.11.md)

## 更早版本

从 1.0.1 到 1.1.10 的完整记录均保存在 [`docs/releases/`](docs/releases/)。
