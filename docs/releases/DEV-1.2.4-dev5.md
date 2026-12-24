# DevSpace Portable 1.2.4 dev5：OpenCode Go 推理空答复恢复

**交付类型：仅 Windows 本地开发版，不创建 GitHub dev Release，不自动部署。**

## 真实故障证据

2026-12-23T16:37:58Z，Live 的一个单 Agent 任务在第 52 步进入 EMPTY_AGENT_RESULT，
持久化的最终模型消息含约 136,669 字符的 reasoning_content，但 content 长度为零且没有工具调用。
这不是 SSH 断开或模型请求 HTTP 400，而是 OpenCode Go 返回只有私有推理的答复，原 Agent 运行时
将其直接视为任务结果为空并暂停。该历史任务已经由用户取消，未重新运行或编辑。

## 修复

- model-worker-runtime.js 透传 SSE finish_reason 到 Agent 协调器，准确区分截断与正常结束；
  不把推理内容自动放入公开回答 content。
- agent-runtime.js 在仅使用 OpenCode Go 推理地址、单 Agent、无工具调用且无公开文本时，
  保留原有工具结果、输出事件和原任务，向模型补充明确的可见答复要求，最多重试两轮。
- 对同一个任务重试仍保留 dev4 的 x-opencode-session，不重放已经完成的文件写入或其他工具调用；
  重试提示不携带冗长的内部推理正文，避免将 136K+ 推理再次放回上下文。
- 如果连续两轮依然只有推理、不含最终答复，停止并以
  MODEL_EMPTY_VISIBLE_REPLY_AFTER_RETRY 明确暂停，保留原任务供人工处理。不得伪造完成。
- OpenCode Go 的正常文本、有效工具调用，以及 Qwen/DeepSeek/Ollama 等其他模型后端原逻辑不变。

## 验收要点

覆盖 reasoning-only SSE finish_reason=length、52 步同类故障的模拟数据、首次空答复后成功续答、
连续三次空答复后有限暂停、带 agent_finish 的空内容工具响应、原 Qwen 空结果保护、
Worker、模型配置、SSH 断电保护的回归。

构建发行包后再次核对全部 SHA-256、Core tgz 与安装态 JavaScript 完全一致。
不对 live 数据库、密钥或服务进程做任何写入。实机 OpenCode 侧是否每次都会输出可见结果
取决于模型本身，协议兼容和离线测试不能作为正式生产环境百分之百成功的保证。
