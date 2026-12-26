> 通用模板：抄进任务书时替换尖括号与本次具体内容；先完整读 `docs/engineering/codex/rules.md` 与 `docs/engineering/design-pipeline.md`。

# <板名>：界面设计稿 → 清单 → 生产组件验证

- **worktree / 分支**：`<worktree>`（`<branch>`，基于最新 `origin/main`），先 `pnpm install`。
- **先读**：`docs/design/nomi-design-system.md`、`Design.md`、`docs/design/peers.json`、目标界面的真实当前外壳组件与截图。
- **谁批（P5 / AUTO）**：<没写这份改动的人：名字 / 命中 AUTO 停下清单，交用户：哪一条>。

## 四步流程（严格按 `design-pipeline.md`）
1. **L1–L4 调研摘要 + 旧功能普查**：
   - `priorArt[0]`（`same-surface`）锁定 `docs/design/peers.json` 的 `peers`（公开截图 sha256 + `seenOn` + `differences` 或 `absent`）；
   - `priorArt[1..n]` 可按 `layer: "mechanism" | "interaction-ui"` 跨界引用，但须带非空 `whatNotCopied`；
   - 附上旧功能普查（`functionCensus`：去处 / 频次 / 同类位置 / `ifRemoved`）与边界表（`boundarySheet`）。
2. **Claude Design 高保真稿**：在 Claude Design 画布按设计系统 token 与真实内容出高保真稿（含光 / 暗、中 / 英与边界最大值态），调研摘要放画布旁。**跳过画布直接拼组件不进拍板**（手写 HTML / widget 只算 `exploration`）。
3. **归档板清单**：拍板后归档 `docs/design/boards/<日期>/<板名>.board.json`（含 `elements`、`priorArt`、`boundarySheet`、`components`、`appearsIn`、`priorDecisions`），跑 `pnpm run check:board-parity`。
4. **生产组件验证**：在设计实验室用生产组件和真实宿主数据照板复刻，逐态出「拍板图 | 真截图」并排图与索引（zh/en、光/暗、1440×900），逐张亲眼 Read；不要在 devlab 另画一套 JSX 替身。

## 交付要求
- 截图落任务行指定目录（不往 `docs/evidence/` 提交二进制），附每张图一句话说明与 `data-board` 对账结论。
- 跑完 `check:board-parity`、`check:mockup-contracts` 与受影响单测；只杀自己启动的 PID，不留后台 dev server。
- 本地提交不推送，最后一条消息交简短报告（SHA / 命令退出码 / 未验证项）。
