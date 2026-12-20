# 体验成绩单：窄窗下模型名写全：生成底栏一行放不下就整组折成两行（D-1220-bar-wrap-full-name）

- 改动：窄窗下模型名写全：生成底栏一行放不下就整组折成两行（D-1220-bar-wrap-full-name）
- 验收 head：`d198a7c3e8cdf0da0beab9c241a55024ba032e68`（走查跑在这个提交。之后 0d6f54407 只改两处注释；76fa1ff40 给底栏模型格、参数摘要加了 data-board 属性（不改样子），实验室五条走查和锚点落地在合入 main 后的 HEAD 上重跑过）
- 场景 id：`storyboard-row-narrow-window-full-model-name`
- 谁验：L-bar-wrap（实现线自走；独立验收由 V-barwrap 另做）（实现线真窗走查）
- 日期：2026-12-20

**用户这次能完成：**窗口拉到最窄 700，在分镜表每一行看清完整的模型名，点模型、点参数、用 Tab 走到「生成」

**能力变化：**新增：底栏一行放不下时整组折成两行：模型与方式在上，参数摘要、工具和生成钮在下一行靠右；改变：窄窗下模型名不再加省略号；去掉：底栏外框校准走查 composer-bar-yield-calibration（量的是已删的单行让位路径）

## 结果

- 机器：完成 **1 / 3**（失败 2 条，原样列在下表，不丢）
- 首次尝试成功：null（未采集：需要真人首次操作，AI 不代填）

| 尝试 | 结果 | 说明 | 证据 |
| --- | --- | --- | --- |
| 第 1 次：没给 key | **失败** | 分镜行显示原始模型 id、顶上「还没连视频模型」，测的不是本 PR 的路；作废，截图留作「能力不可用」证据 |  |
| 第 2 次：占位 key，整片画幅按模型默认（六镜都出竖缩略图） | **失败** | 名字全写全、不截；但底栏宽 419（不是实验室的 342），一行都没折，折行行上的点击 / Tab 没走到 |  |
| 第 3 次（终轮）：16:9，第 1、2 行换成真目录里像素最宽的名字，窗口 700 | 通过 |  | docs/evidence/2026-12-20-composer-bar-wrap/walk-summary.json 的 finalRun |

## 机器测的

来源：walk-log
设备 / 窗口 / 语言：macOS arm64（Apple M5），Electron 开发构建，隔离资料库 / 700×720（最小宽）与 1280×800 / zh-CN 与 en 各跑一遍 / light。边界：占位 key + 回环假供应商（只回 GET 401/404），真模型调用 0、花费 0

| 主指标 / 指标 | 现状 → 当前 | 单位 | 样本数 | 口径 | 备注 |
| --- | --- | --- | --- | --- | --- |
| 名字被截的行（窗口 700、16:9、最宽名；中英各 6 行） | null → 0 | 行 | 12 | 脚本计数（真事件，非采集器） | main 没在真窗跑；实验室同宽同画幅 main 每张表截 2 行（sbl-wrap-table-598 左栏） |
| 折成两行的行（同上） | 0 → 8 | 行 | 12 | 脚本计数（真事件，非采集器） | main 不折、截字；默认画幅下同样六镜折 0 行 |
| 从模型格 Tab 到生成钮的按键 | null → 3 | 次 | 2 | 脚本计数（真事件，非采集器） | 模型 → 方式 → 参数（第 2 行）→ 生成，中英一样；没有 main 的对照 |

## 真人给的（和上面分开记）

- SEQ（1–7）：null（未采集）
- 误点：null · 回退：null · 求助：null · 首次尝试成功：null
- 说明：没有真人做过这个任务

## 护栏

| 护栏 | 结果 | 证据 / 说明 |
| --- | --- | --- |
| 不花钱：假供应商只收到 GET | 通过 | walk-summary.json：providerCalls 6，nonGet 0 |
| 宽窗不变：1280 下六行都只有一行 | 通过 | walk-summary.json 的 at1280 |
| 生成钮在最后一行最右、可点件中心点都点得到自己 | 通过 | walk-summary.json 的 rows.genLastRight 与 census.hit |
| Windows 字体下同样不截 | 未验证 | 本机没有 Windows，没跑 |

## 最大摩擦点与决定

- 摩擦：在分镜行的模型菜单里选完模型，这一行被选中，「已选 1 镜」浮条盖住下一行底栏（老问题，不是本 PR 引起的）
- 决定：不在本 PR 修；带原因推断（行 onClick 被菜单 portal 里的选项冒泡触发）和修法报协调另派
- 协调决定：待协调（通过 / 退回 / 明示延期）

## 没验证的

| 缺口 | owner | 复查条件 |
| --- | --- | --- |
| 真人 SEQ 与误点 / 回退 | 协调 | 有真人试用时补 |
| Windows 真窗 | V-barwrap 或 Windows 线 | 独立验收时在 Windows 跑一次 700 宽 16:9 |

## 证据路径

- docs/evidence/2026-12-20-composer-bar-wrap/walk-summary.json
- docs/evidence/2026-12-20-composer-bar-wrap/zh-CN-700-16x9-widest-top.png
- docs/evidence/2026-12-20-composer-bar-wrap/en-700-16x9-widest-top.png
- docs/evidence/2026-12-20-composer-bar-wrap/zh-CN-700-default-aspect-bottom.png
- docs/evidence/2026-12-20-composer-bar-wrap/en-700-default-aspect-bottom.png

> 这一页不出总分：机器数、真人数、护栏、未验证各看各的。
