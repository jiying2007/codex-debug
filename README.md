# Codex Debug Safe — retired / 已退役

**独立产品终止。** 不再安装、运行、评测、晋级或发行 Codex Debug Safe。原生 Codex 负责交互式调试、修复与 Git 操作；CI 失败的只读自动归因继续使用 [Codex Diagnose Safe](https://github.com/jiying2007/codex-diagnose)。复用 [agent-dev-kit](https://github.com/jiying2007/agent-dev-kit) 的 `adk-systematic-debugging`、`adk-offline-core-dump-triage` 和 `adk-verification-before-completion`。

此仓库只保留退役声明、许可证和终态树检查；不保留 CLI、VSIX、兼容代理、Core 子模块、模型/补丁/会话运行时、历史执行或模型/发行工作流。

历史源码及测试语料仍可从最后的精确开发提交 [e23c2605f8c8d5b1b7410418db28a70024b95710](https://github.com/jiying2007/codex-debug/tree/e23c2605f8c8d5b1b7410418db28a70024b95710) 读取，原始 Git 历史不重写。这是历史档案，不是可部署版本。既有本地工作区、会话和快照不自动删除；先备份、按原生 Git/工具核验，再移除独立安装。不得为退役继续配置 API Key 或模型/发布 Token。

## Replacement and evidence boundary

The five production Safe consumers are unchanged. The Family retirement change is [Core #159](https://github.com/jiying2007/codex-safe-core/pull/159); selected deterministic platform-symbol identity, address arithmetic and same-condition repair-verification methods are transferred into existing Skills by [ADK #305](https://github.com/jiying2007/agent-dev-kit/pull/305). Historic platform-specific code and tests remain available at the pinned source above. No active-product promotion, model evaluation, installation, real-device qualification or publication is implied by retirement.

License: MIT. The historical source is retained for audit, not supported as a runtime.
