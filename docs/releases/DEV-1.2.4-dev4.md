# DevSpace Portable 1.2.4 dev4（仅本地测试包）

基于 dev3，修复 OpenCode Go 的 `HTTP 400 / missing_session_id`。官方文档：
https://opencode.ai/docs/console/go/ 和 https://opencode.ai/docs/console/harnesses/。

## 修改

- 仅针对 `https://opencode.ai/inference/go/openai/v1`（及非 Go 的 inference OpenAI API），
  在请求里发送 `x-opencode-session: ses_...` 和 `User-Agent: DevSpacePortable/1.2.4`。
  不向任意第三方地址发送专用 Header，拒绝含换行的会话标识。
- Electron 模型连接测试与 MCP Worker/Agent 两个独立 HTTP 调用实现全部修复。
  连接测试独立生成会话 ID；Worker 每个任务一个会话 ID，在多轮工具调用中保持不变；
  Agent 在同一个任务 ID 下的多轮、继续调用也保持相同会话 ID。
- 继承 dev3 对多级 HTTPS API Base URL 的支持。不要把单次测试请求的会话 ID
  用作整个用户会话，不在配置文件里储存会话 ID 或日志里输出 API Key。
- 对 OpenCode 之外的 DeepSeek 官方 API、Ollama、vLLM、普通自定义 API 不增加此 Header。

## 交付策略

本版本只保留 Windows 本地 ZIP 和验收报告，不创建 GitHub 预发行版。源码单独推送至
`devspace-portable-1.2.4-dev4` 开发分支；不改 GitHub 正式版 Latest，也不覆盖 Live，
不自动重启。GitHub Release 只保留正式版；清理开发版 Release 时保留 Git 提交与 tag，
避免源码历史丢失。

## 测试

使用 Node 自带测试和模拟 API 进行 HTTP 会话头、路径安全、跨任务隔离、密钥保护和
兼容性回归。真实 OpenCode Go API 可能根据订阅、模型权限、请求结构返回其他错误，
须与 `missing_session_id` 区分。
