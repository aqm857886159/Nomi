> 通用模板：抄进任务书时替换尖括号与本次具体内容；先完整读 `docs/engineering/codex/rules.md` 与 `docs/engineering/design-pipeline.md`。

# <板名>：界面设计稿 → 清单 → 生产组件验证

- **worktree / 分支**：`<worktree>`（`<branch>`，基于最新 `origin/main`），先 `pnpm install`。
- **先读**：`docs/design/nomi-design-system.md`、`Design.md`、目标界面的真实当前外壳组件与截图。
- **给谁用**：<谁>，此刻卡在<哪>，这页让他往前走到<哪>（出处）
- **难在哪**：<一句话，不带我们这行的词；跟谁学由做的人去找>
- **谁批（P5 / AUTO）**：<没写这份改动的人：名字 / 命中 AUTO 停下清单，交用户：哪一条>。

## 流程（做法只看 `docs/engineering/design-pipeline.md`，这里只列要交什么）
1. **出图**：照流程第 1 步做完四件：给谁用、查全、放进真页面画、两道生人关；交整屏图、盲评名次、三份试走记录，和对标放在一起。你画的图，盲评和试走都由别人来做。
2. **归档板清单**：拍板后归档 `docs/design/boards/<日期>/<板名>.board.json`（含 `elements`、`priorArt`、`boundarySheet`、`components`、`appearsIn`、`priorDecisions`），跑 `pnpm run check:board-parity`。
3. **生产组件验证**：在设计实验室用生产组件和真实宿主数据照板复刻，逐态出「拍板图 | 真截图」并排图与索引（zh/en、光/暗、1440×900），逐张亲眼 Read；不要在 devlab 另画一套 JSX 替身。

## 交付要求
- 截图落任务行指定目录（不往 `docs/evidence/` 提交二进制），附每张图一句话说明与 `data-board` 对账结论。
- 跑完 `check:board-parity`、`check:mockup-contracts` 与受影响单测；只杀自己启动的 PID，不留后台 dev server。
- 本地提交不推送，最后一条消息交简短报告（SHA / 命令退出码 / 未验证项）。
