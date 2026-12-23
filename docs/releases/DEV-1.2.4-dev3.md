# DevSpace Portable 1.2.4 dev3

Windows x64 开发预发行版，直接基于 1.2.4 dev2，保留 SSH 配置快照与异常断电恢复功能。

## 与 dev2 相比

- 修复控制中心保存自定义 OpenAI 兼容 API 时拒绝多级路径的问题。例如 `https://opencode.ai/inference/go/openai/v1` 现在可直接保存。主机根地址仍默认补充 `/v1`，显式路径原样保留并去掉尾部斜杠。
- 获取模型列表、Chat Completions 和 Responses 连接测试保留前缀，分别追加 `/models`、`/chat/completions`、`/responses`。Worker 仍使用 Chat Completions。
- 如果填入了完整接口地址，提示去掉末尾的具体接口。自定义服务仍要求 HTTPS，路径段可含英文字母、数字、点、下划线、短横线和波浪线。拒绝账号密码、查询、片段、路径跳转和编码分隔符。API Key 请填入独立密钥栏。
- 更正启动脚本中仍显示 1.2.3 的日志版本。

## 使用

下载完整 ZIP，核对 SHA-256 后解压到独立目录测试，避免覆盖正在运行的 Live。上个版本保存失败的配置需要重新填写并保存。已保存的配置无需迁移。第三方的模型列表、权限及协议支持取决于服务商，离线回归使用模拟响应，未调用付费接口。
