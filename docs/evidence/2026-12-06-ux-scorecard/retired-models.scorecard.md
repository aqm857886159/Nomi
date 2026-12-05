# 体验成绩单：旧模型下架：节点模型格 / 分镜行写原名 +「已下线」，失败卡与设置页「换成 〈后继〉」，所有失败卡底栏放不下收进「⋯」

- 改动：旧模型下架：节点模型格 / 分镜行写原名 +「已下线」，失败卡与设置页「换成 〈后继〉」，所有失败卡底栏放不下收进「⋯」
- 验收 head：`236f845b5（接线）之后合并 origin/main 6f0690e14`（实现线自测与真机走查（生产构建，假 APIMart 钥匙 + 网络拦截，零付费）；独立验收线另派）
- 场景 id：`canvas-image-generate`
- 谁验：实现线（下架拍板稿线）自测；独立验收线待派（实现线自测）
- 日期：2026-12-06；成绩单整理：协调派出的实现会话，按 retired-models-app 走查、设计实验室走查与 lock-exit 走查日志填写

**用户这次能完成：**老用户打开节点用着已下架模型（Nano Banana 第一代、Suno V5.5 等）的老项目时，看得到原来用的是谁和「已下线」，失败卡和设置页点一下「换成 〈后继〉」就能接着用，点了只换不生成

**能力变化：**新增：节点模型格与分镜行：原名 + 「已下线」小标，下拉首行置灰（src/workbench/generationCanvas/nodes/retiredModelChip.ts）、失败卡「已下线」一类有可用后继时主按钮「换成 〈后继〉」（英文 Use 〈后继〉）、设置 › 默认生成模型：已下线时多一颗「换成 〈后继〉」；改变：所有失败卡底栏：放不下时从「换到第二行」改为收进「⋯」（NomiOverflowRow），取代 UnknownResultCard「三颗直接可见」；去掉：节点模型格在行缺失时被「自动 · X」冒充

## 结果

- 机器：完成 **3 / 4**（失败 1 条，原样列在下表，不丢）
- 首次尝试成功：null（未采集：需要真人首次操作，AI 不代填）

| 尝试 | 结果 | 说明 | 证据 |
| --- | --- | --- | --- |
| generation-lock-exit-approved 走查第 1 次 | **失败** | 画布窄卡上「查看任务」也收进了「⋯」，旧断言要求它直接可见；按用户 12-06 拍板 a（所有失败卡收「⋯」）改断言为「一行在卡内，每颗要么可见要么在 ⋯ 菜单里」，没有放宽 | tests/ux/_generationLockExitApprovedCard.mjs |
| generation-lock-exit-approved 走查第 2 次（中 / 英） | 通过 | 底栏一行、在卡内，四颗动作全部可达 | tests/ux/_generationLockExitApprovedCard.mjs |
| retired-models-app 真机走查（中 / 英） | 通过 | 节点模型格、下拉、图片与音效失败卡、点换后、设置页与点换后、分镜行 8 组截图逐格对过拍板稿 | tests/ux/retired-models-app.walk.mjs |
| design-lab-retired-models 走查 | 通过 | 拍板稿 26 格 | tests/ux/design-lab-retired-models.walk.mjs |

## 机器测的

来源：walk-log
设备 / 窗口 / 语言：Mac（Apple Silicon），生产构建产物，隔离静默窗口 / 标准视口；失败卡另测 240 窄卡与 80 高音频条 / zh-CN 与 en，light / dark。边界：隔离临时资料目录 + 由 0.24.1 真 store 写出的老项目夹具 + 假 APIMart 钥匙；网络拦截，零外网、零付费

| 主指标 / 指标 | 现状 → 当前 | 单位 | 样本数 | 口径 | 备注 |
| --- | --- | --- | --- | --- | --- |
| 老项目里用着下架模型的节点，模型格写出原名的比例 | 0 → 100 | % | 3 | 脚本计数（真事件，非采集器） | 夹具 3 个节点（Nano Banana 第一代、Suno V5.5、Suno Sounds V5.5）；改前全部显示「自动 · X」 |
| 从失败卡接着生成需要的点击数 | 3 → 2 | 次 | 1 | 脚本计数（真事件，非采集器） | 改前：换个模型（展开下拉）→ 挑模型 → 生成；改后：换成 〈后继〉 → 生成 |

## 真人给的（和上面分开记）

- SEQ（1–7）：null（未采集）
- 误点：null · 回退：null · 求助：null · 首次尝试成功：null
- 说明：未采集真人试用数据，按规矩填 null

## 护栏

| 护栏 | 结果 | 证据 / 说明 |
| --- | --- | --- |
| 点「换成 〈后继〉」只换模型、不开始生成 | 通过 | src/workbench/generationCanvas/nodes/NodeErrorReport.retiredSuccessor.test.tsx |
| 没下架 / 没后继 / 后继不在目录 → 原样（「换个模型」、不加小标） | 通过 | src/workbench/generationCanvas/nodes/retiredModelChip.test.tsx、NodeErrorReport.retiredSuccessor.test.tsx、src/workbench/settings/DefaultGenerationModelsSection.test.tsx |
| 失败卡底栏只占一行、不出卡 | 通过 | tests/ux/_generationLockExitApprovedCard.mjs、tests/ux/retired-models-app.walk.mjs |

## 最大摩擦点与决定

- 摩擦：点「换成 〈后继〉」后失败卡仍留着，文案退回「换个模型就能继续」（现有「换成同类模型」也如此）
- 决定：本 PR 不改，记为后续：换完即收起失败卡
- 协调决定：待协调验收

## 没验证的

| 缺口 | owner | 复查条件 |
| --- | --- | --- |
| 分镜里只存了模型名、没存供应商的老镜头仍显示「默认模型」 | 协调会话 | 有真实老数据证明这种形状存在时再补 |
| 真人首次尝试 SEQ 与人工事件计数 | 协调会话 | 真人创作者试用后补录 |

## 证据路径

- tests/ux/retired-models-app.walk.mjs
- tests/ux/design-lab-retired-models.walk.mjs
- docs/design/boards/2026-12-05/RetiredModels.board.json
- docs/design/boards/2026-12-05/implemented/
- docs/plan/2026-12-05-retire-old-models.md

> 这一页不出总分：机器数、真人数、护栏、未验证各看各的。
