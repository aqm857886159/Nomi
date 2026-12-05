# RW · 老项目只读打开为何仍会写盘（2026-12-05）

**这一处的全图在哪**：`docs/engineering/direction-checks/2026-11-27-project-readonly-open.md:3` 串起 `draft-save` 与 `result-to-project`。补上两条冷开支路：打开项目 → 读 Agent 历史 → 会话头、trace、选择指针；打开项目 → 按原任务号续查 → 画布修订、事件日志及主进程 Run 账本。核查基线 `69fcf9b0a`。按派单的 14 天口径，`electron/agentLane/laneWorkspace.mts` 第 3 修，运行结局投递第 6 修，分镜批量确认第 5 修，无 self-written 命中。

### 0. 一句话根因

冷开只授权读取项目和查询已提交任务，初始化历史与展示查询进度却都能取得写权限，系统缺少一道把“看到了什么”与“发生了值得保存的改变”分开的边界。

### 1. 归类表：bug → 直接原因 → 类

| 样本与实测 | 直接原因或证据边界 | 类 |
|---|---|---|
| v0.24.1-storyboard，2→6，原文件未改 | 空 lane 被创建；新增会话 JSONL、两份 trace、选择指针 | 读历史创建持久状态 |
| v0.24.1-readonly-open，122→122 | 6 改（主档、备份、画布日志、Run 三账），新增快照、删除 open 标记。代码可证续查先写 running；无供应商回包离线跑触发 `local-key-gone` / `needs_attention` | 观测与结算共用写路 |
| v0.24.0 / v0.20.0-library，各 9→19 | 各增 4 个项目内 Agent 文件、6 个 userData 文件；仅 v0.20.0 另改主档和备份（469→561 字节，补写项目身份字段） | 会话旁写；旧清单首次身份补写 |

### 2. 为什么这一类会一直出现

铁律⑫「点了=以为的」。最早漏在接口设计：`readOnly` 只传入已有会话分支，空历史仍能建档；画布把所有改变了节点的非 progress 结局计作耐久修改，连查询开始也能触发保存和追加事件。主进程查询还有单独的重开 Run 和恢复 open 标记分支。任一层补一个判断，另一层仍能写。见 `electron/agentLane/laneSession.mts:705`、`src/workbench/generationCanvas/store/canvasRunActions.ts:26`、`electron/capabilityCore/appIntegrationCanvasShot.ts:570`。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 可证伪的验证 |
|---|---|
| 只抑制创建 JSONL，读已有会话仍会尝试写 trace | 选有历史、无派生 trace 的副本，只浏览后退出，比对整树路径与 SHA |
| 只抑制百分比更新，第一次 GET 返回前也能推进画布修订 | 让原任务的 GET 悬挂，采调用前后的 persistRevision、事件尾和项目 SHA；再回 processing、断网、重开，核对 Run 三账和 open 标记 |

### 4. 靶子独立性检查

`git show --stat 8ac788921` 确认 #1713 原契约是“老项目只读打开不改写磁盘，真编辑或真实结局才落盘”。独立盲验曾记录 122 个原档哈希不变、仅新增 3 张允许的 filmstrip、真缩放逐次 revision +1（见 `docs/evidence/2026-11-27-project-readonly-open/acceptance.md:24`）。未见修对后因掉分回滚的证据。

### 5. 这一整块归谁（P0）

这一整块：老项目从只读浏览、读取历史和观察原任务，到首次真实编辑或确认运行终态的持久化边界。
归谁：会话由 [pi SessionManager 上游源码](https://github.com/earendil-works/pi/blob/4e58f324fae8ebfa98a3d45181fb248072a2afac/packages/coding-agent/src/core/session-manager.ts) 所属的 `@earendil-works/pi-coding-agent` 管理（`package.json:271`）；适配层声明原生 `inMemory(cwd)`（`electron/agentLane/laneSession.mts:84`，`node_modules/@earendil-works/pi-coding-agent/dist/core/session-manager.js:1254` 明确关闭持久化）。项目清单唯一保存归 `subscribeWorkbenchProjectPersistence`（`src/workbench/project/workbenchProjectSession.ts:253`，214 行提交）；运行结局归 `src/workbench/generationCanvas/runner/runProjectDelivery.ts:118`。
我们哪里绕开了它：`electron/agentLane/laneWorkspace.mts:50` 冷开即开 lane、第 64 行写选择，`electron/agentLane/laneHistory.mts:20` 写 trace，`electron/agentLane/laneSession.mts:653` 写空会话头；`src/workbench/generationCanvas/runner/recoverTaskActions.ts:127` 在查询前写 running，经 `src/workbench/generationCanvas/store/canvasRunActions.ts:29` 推修订、第 32 行发事件。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 同类还会从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 给空 lane、trace、running 分别加冷开判断 | 每个写口辨认调用场景 | 超时退回、主进程 Run 轮询 | 漏一个就改旧档 | 否 |
| 换一种做法 | 删冷开写盘支路。浏览已有历史只读投影，空会话用 pi 内存模式，首次真实会话编辑才懒开持久会话；自动续查非终态只在内存瞬态展示，确认终态才按原项目落盘，节点缺席则暂存 | 区分只读与可写宿主，贯通画布和 Run 账本 | 读接口无写能力后，两条已知支路均封闭 | 首条消息须只记一次，切项目后仍须收回已付费结果 | **是（协调裁决采纳）** |
| 删掉 | 删冷开自动续查，保留原任务号和手动找回 | 老用户须逐笔点击 | Agent 冷开仍写 | 已付费结果无人主动领取 | 否 |

### 7. 用户要权衡的核心

创作者应能放心打开旧片，同时自动收回已付费结果；选择换做法，复杂度由会话和运行宿主承担，保留用户原来的操作步数。

## 特征测试清单

- `tests/ux/project-readonly-open.walk.mjs:30`（校验逐文件 SHA-256 与 filmstrip 白名单，第 129 行要求向原任务发 GET，第 138 行排除非 GET，第 83 行要求真实编辑 revision +1）
- `electron/agentLane/laneReadonlyOpen.test.ts`（锁冷开只读用 `SessionManager` 内存模式零建盘上文件，首次发消息才原子落盘）
- `src/workbench/generationCanvas/runner/recoverTaskActions.projectIdentity.test.ts:181`（覆盖自动/手动续查并发及非终态纯内存瞬态零推修订/零发事件）
