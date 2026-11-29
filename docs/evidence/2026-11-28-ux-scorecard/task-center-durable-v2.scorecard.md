# 体验成绩单：任务中心持久化历史合流、开项自动续查与 APIMart 原生全字段直连

- 改动：任务中心持久化历史合流、开项自动续查与 APIMart 原生全字段直连
- 验收 head：`9defbc1817956f971a134dc55e94cd56cc052244`（产品源码与测试合流停在该提交，实窗四轨走查与干净工作树性能采样基于该构建完成；紧随提交仅归档成绩单与性能 JSON 证据。）
- 场景 id：`browse-away-during-long-task`
- 谁验：implementation（实施自验，非独立验收）
- 日期：2026-11-28

**用户这次能完成：**生成途中看到上游真实百分比进度；成片完成看到实扣积分与样片精确剩余有效期，失败退款看到 0 积分已退回；关窗重开或切回项目后任务中心历史与积分账单完整保留，未完结远端任务自动在后台静默续查收尾。

**能力变化：**新增：无；改变：无；去掉：无

## 结果

- 机器：完成 **2 / 3**（失败 1 条，原样列在下表，不丢）
- 首次尝试成功：null（未采集：需要真人首次操作，AI 不代填）

| 尝试 | 结果 | 说明 | 证据 |
| --- | --- | --- | --- |
| 首轮实窗截图目检（zh-CN 亮色） | **失败** | 目检发现已完成样片行副文案拼出重复前缀「样片 · 样片 · 剩 2 天」，因 generationCommon.sample.expiry 词条本身已含「样片 · 」前缀；当场去掉 TaskCenterPanel 冗余前缀并重编译重拍。 |  |
| 修复后 zh-CN 亮色与暗色 1440×900 实窗全链路 | 通过 | 5 步全过：进行中显示真实 18% / 33% 进度条；终态成功样片显示「1.5 积分 · 样片 · 剩 2 天」，失败图片显示「0 积分 · 已退回」；退回项目库再重开项目后任务中心完整保留两条持久化历史记录。 |  |
| 修复后 en 亮色与暗色 1440×900 实窗全链路 | 通过 | 5 步全过：进行中显示真实 33% 进度条；终态成功样片显示「1.5 credits · Draft · 2 days left」，失败图片显示「0 credits · refunded」；退回项目库再重开项目后历史与结算积分完整保留。 |  |

## 机器测的

来源：walk-log
设备 / 窗口 / 语言：macOS arm64，真实隔离静默 Electron 实例 / 1440×900，亮色与暗色双轨；发起生成、进行中轮询、终态结算/失败退回、回项目库再重开项目 / zh-CN / en。边界：本机回环 fake-apimart 服务模拟真实异步轮询、两字母 language 参数、积分结算与过期时间戳；真付费抽检由协调线在专用工作树跑。

| 主指标 / 指标 | 现状 → 当前 | 单位 | 样本数 | 口径 | 备注 |
| --- | --- | --- | --- | --- | --- |
| 重开项目后已落盘生成运行在任务中心的保留率 | 0 → 100 | % | 4 | 脚本计数（真事件，非采集器） | 旧实现只读会话内存队列，切回项目库重开项目后保留率为 0%；新实现合流 node.runs[] 后四轨（zh-CN/en × light/dark）实窗回读均为 100%。 |
| 开项自动续查触发的额外付费 POST 提交次数 | 0 → 0 | 次 | 4 | 脚本计数（真事件，非采集器） | resumeRecoverableProjectTasks 复用单飞只读 recoverNodeResult 通道并跳过 submission-unknown 节点，零新增 POST、零重传参考图。 |
| 192 节点规模生成顶栏与画布列表切换交互响应中位数 | 53.3 → 46.3 | ms | 5 | 实测（采集器） | workbench-switch-canvas-list 干净提交 5 轮实测：中位数 46.3ms、p95 49.4ms（预算 100ms，基线 53.3/55.2ms），longTasks = 0；另测 workbench-list-queue-settle 中位数 49.1ms。 |

## 真人给的（和上面分开记）

- SEQ（1–7）：null（未采集）
- 误点：null · 回退：null · 求助：null · 首次尝试成功：null
- 说明：本次为实施线自动化与实窗截图核验，未组织真人被试评分。

## 护栏

| 护栏 | 结果 | 证据 / 说明 |
| --- | --- | --- |
| APIMart 查询请求只传两字母 language=zh\|en，不发区域码 zh-CN/en-US | 通过 | electron/tasks/apimartNativeTaskFields.test.ts 断言图片、视频、音乐与文本增强轮询 URL 查询参数。 |
| 非官方源站或中转地址绝不发送账户折后估价或请求日志 Bearer Key | 通过 | electron/ai/onboarding/vendorPricePreview.test.ts 与 electron/tasks/apimartNativeTaskFields.test.ts 覆盖自定义 baseUrl 凭据隔离断言。 |
| submission-unknown（待核对）节点在打开项目时绝不自动重发或误标失败 | 通过 | src/workbench/generationCanvas/runner/recoverTaskActions.projectIdentity.test.ts 验证自动续查显式跳过 submission-unknown。 |
| 实窗验证全程屏外静默运行，不抢夺用户前台窗口焦点 | 通过 | tests/ux/ui.mjs 默认隔离静默启动，四轨 20 张 1440×900 截图采集与关闭全程退出码 0。 |

## 最大摩擦点与决定

- 摩擦：老版本存盘项目的历史运行记录未携带上游 settledCredits 与 remoteExpiresAt 字段。
- 决定：不伪造 0 积分数字：老记录缺结算回执时任务中心仅展示完成/失败状态而不印积分小标，样片缺 remoteExpiresAt 时平滑回退 createdAt + ttlHours。
- 协调决定：待协调（通过 / 退回 / 明示延期）

## 没验证的

| 缺口 | owner | 复查条件 |
| --- | --- | --- |
| 真付费最小量抽检与线上会员折后价三方对账 | 协调 | 由协调会话在专用付费工作树对真实 APIMart 账户跑一次折后估价与终态积分回执核对。 |
| 异构独立验收线复核 | 协调 | 四类严档改动，合并前由独立验收线对照设计卡 ★9 判据复验。 |
| 真人 SEQ 与人工事件观察 | 协调 | 有创作者实测样本时补充，当前记 null。 |

## 证据路径

- docs/plan/2026-11-28-task-center-durable-apimart-v2.md
- docs/fixes/2026-11-28-task-center-durable-apimart-v2.root-cause.json
- docs/evidence/2026-11-28-task-center-v2/perf-workbench-switch-canvas-list.json
- docs/evidence/2026-11-28-task-center-v2/perf-workbench-list-queue-settle.json
- electron/tasks/apimartNativeTaskFields.test.ts
- electron/ai/onboarding/vendorPricePreview.test.ts
- src/workbench/taskCenter/taskCenterEntries.test.ts
- src/workbench/taskCenter/taskCenterOldUser.upgrade.test.ts
- src/workbench/generationCanvas/runner/recoverTaskActions.projectIdentity.test.ts

> 这一页不出总分：机器数、真人数、护栏、未验证各看各的。
