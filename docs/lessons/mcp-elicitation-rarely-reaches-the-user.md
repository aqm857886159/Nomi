# 靠 MCP elicitation 弹给用户的确认，大多到不了用户眼前

> 📎 教训 · 首次记录 2026-08-18，最后实测 2026-09-06 · 状态：现行（带版本的观测，引用前重验）
> **触发场景**：要设计任何依赖 `elicitation/create` 的确认或填写；或有人说「客户端已经支持了」。

**结论**：自报支持不等于好用。兜底（Nomi 自己的置顶小窗、手动兜底文案）是主路径，elicitation 只是加分。

| 客户端（实测版本） | 自报 | 真发一条 URL 模式，用户看到什么 |
|---|---|---|
| Claude Code CLI 2.1.261 | `elicitation: {}`，按规范只支持 form | 不会发出去，只见兜底文案 |
| Codex CLI 0.153.4 | `form` 和 `url` 都有 | 客户端自动回 `decline`，什么都没看到（openai/codex#11816） |
| Claude 桌面应用等桌面客户端 | 多数不支持 | 只见兜底 |

**怎么用**：
- 客户端回的 `decline` / `cancel` 可能是它替人拒的，文案只陈述已知事实，不写「你取消了」（`electron/capabilityCore/mcpCredentialElicitation.ts`）。
- 「对方支不支持」和「我方走不走得到」分别验：曾经客户端都支持，我们自己的签发点却要一种没人能给的凭证，整条不可达（PR #429）。
- 重验：写一个最小 stdio MCP 服务，把 `initialize` 的 `capabilities` 原样落盘。握手在登录和审批之前，命令报错时能力其实已经抓到；`codex exec` 要带 `</dev/null`。
- 我们这边的改动用自声明能力的假客户端走查：`tests/ux/spend-elicit-app-open.walk.mjs`。

**出处**：anthropics/claude-code#41110、openai/codex#11816；2026-09-06 两个真客户端各跑一次。
