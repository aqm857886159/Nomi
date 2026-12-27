# Docs autosync 固定 PR 与 CI 合同必须一起迁移

> 📎 历史教训 · 首次记录 2026-09-05 · 原修复见 PR #640 · 文档自动回写已停用

最初直接推受保护 main 遇到 GH006；改走 PR 时又沿用 CI 跳过标记和 SHA 后缀分支，导致每次 merge 新开一条缺少 required checks 的 PR。随后手写 gh 发布器替代 action，却没有迁移旧合同，Contracts 在第 186 行失败。

当时采用固定 `docs/autosync` 分支和默认 GITHUB_TOKEN，两处工作流测试一起改为校验固定分支，并禁止跳过 CI。

[GitHub 官方触发规则](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow#triggering-a-workflow-from-a-workflow)说明默认 token 的 push 不递归启动工作流；当时自动 PR 的 opened/synchronize/reopened 工作流可能需要维护者批准。防循环可以依赖这项 token 语义，但不能把它描述成无人值守 CI。修复 PR 全绿只证明修复分支的检查通过。

后来发现缺少状态的方案会被统一标为待拍板，已交付的工作也会进入待办。现在由作者核实状态，按需运行 `pnpm run gen:ledger` 和 `pnpm run check:ledger`。
