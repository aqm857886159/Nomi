# 方向检查：非终态瞬态续查跳过撤铃与 `runId` 终态重复投递（RW · #1781 / N-5）

> **谁写**：未参与 PR `#1781`（`bad1f4439`，父提交 `dda22c051`）两轮实现的独立只读复盘线（Gemini）。依据 Nightly `47500583980` 实跑日志、二分实测取证日志及 `bad1f4439` 工作树源码写成。
> **触发**：① `scripts/fix-churn.mjs` 命中文件与概念热点：`electron/capabilityCore/appIntegrationCanvasShot.ts`（14 天第 3+ 修）、`src/workbench/generationCanvas/store/nodeRunOutcome.ts`（所属 `store/` 14 天第 6 修）、概念「生成结局投递到运行所属项目（`canvas.run-outcome-delivery`）」（14 天第 5 修）与「画布付费生成（`canvas.shot-run`）」（14 天第 7 修）；② `#1781` 合并后 Nightly `47500583980` `sample-mode` 在 `zh-CN/light` 与 `en/dark` 双轨 `recovery` 站均在切回第 1 版后 `[data-sample-row]` 消失超时。
> **协调裁决落实（`#1586#issuecomment-7439147334`）**：Mac 协调批准本复盘「换一种做法」并定范围先落 **①（主进程 `pollRun`/`settle` 无论是否 `transient` 统一撤铃）+ ③（`resultPatch` 对已 `success` 同 `runId` 已落过的产物直接返回空补丁，不覆写 `node.result`、也不插回已删版本，同时保留同 `runId` 第 2..k 张多图入栈）**；渲染层单飞去重（②）因 ③ 归并核已幂等而暂不做，仅在 ①③ 后仍能由单测造出覆写时再补。

**这一处的全图在哪**：半落于 `docs/engineering/seams.json:59` `result-to-project`（当前 `checked: false`、`map: "无"`；缺列 `electron/capabilityCore/appIntegrationCanvasShot.ts`、`canvasShotSettledBell.ts`、`src/workbench/generationCanvas/store/nodeRunOutcome.ts`、`model/nodeResultLifecycle.ts`），与 `docs/engineering/direction-checks/2026-11-27-paid-result-recovery-direction-check.md`、`2026-12-05-readonly-open-lazy-session-and-transient-recovery.md`、`2026-12-05-w2-8-r2.md` 共指同一生成观测与结局投递链路。

---

### 0. 一句话根因

`#1781` 为保住只读冷开不写盘让 `transient` 续查跳过 `bell.reclaimed()` 却未在终态结算时撤铃、也未在投递与归并核按 `runId` 建立「终态结果仅投递一次」的幂等边界，使渲染层自动续查与主进程 `canvas.run-settled` 铃声双轨抢投同一笔 `runId` 的高清结果，在用户切回第 1 版样片后将已切走的第 2 版高清再次顶回主图。

---

### 1. 归类表：bug → 直接原因 → 类

> 先厘清 `N-5`（Nightly `47500583980` 4 项红灯）的真实归因：实测二分已证 `generation-lock-exit` 的 `en` 卡死发生在 `#1781` 父提交 `dda22c051` 之前；`video-clip-reopen` 与 `generation-lock-exit-approved` 属既有关窗落盘竞态与 600s CI 外部超时；**唯独 `sample-mode` 双轨在重开取回高清并切回第 1 版后样片行消失，直接指向 `#1781` 引入的重开瞬态续查与摇铃双轨投递链路。**

| 提交 / N-5 症状 | 直接原因（代码与日志事实） | 类 |
|---|---|---|
| **Nightly `sample-mode`（`bad1f4439`，`zh-CN/light` & `en/dark` 双轨）**：`recovery` 站重启取回 1080p 高清（v2 主图）→ 切回第 1 版样片成功（`v1` `data-primary="true"`）→ 紧接着 `[data-sample-row]` 90s 超时消失 | ① `#1781` 在 `appIntegrationCanvasShot.ts:731-733` 因 `transient: true` 跳过 `bell.reclaimed()`，而 `recoverOrphans`（`:765`）已对同一 `runId` 调用 `handOff` → `bell.handedOff`；② 渲染层 `pollRun` 终态 `settle()`（`:244-262`）不撤铃，`bell.followRunChange`（`canvasShotSettledBell.ts:68-72`）与主进程观察者仍可摇出 `CANVAS_SHOT_SETTLED_OP`；③ `landObservedCanvasRun`（`recoverTaskActions.ts:334-339`）在 `await` 前非原子检查 `record.status === 'success'`，且 `resultPatch`（`nodeRunOutcome.ts:125-168`）对已 `success` 的同一 `runId` 仍调 `appendNodeResultVersion` 强行覆写 `node.result = hdV2`，导致 `sampleRowOf` 返回 `null` | **双轨抢投 + 归并核缺按 `runId` 终态幂等**（`#1781` 直接诱发） |
| **`#1781` R1/R2（`2026-12-05-w2-8-r2.md`）**：冷开读盘前推修订；`transient` 迟到回包覆写已 `completed` 信封 | 只读与写盘共用状态入口；`markPolled` 不返回覆盖裁决，下游靠猜重建状态 | **同链路早期补丁未立单源边界**（已由 R2 改 `markPolled` 返回联合类型收口，但渲染投递侧未收口） |
| **N-5 `generation-lock-exit`（`en` 在 `_generationLockExitThreePages.mjs:148` 315s 超时）** | 在父提交 `dda22c051` 上已 100% 复现（发生在首次重启 `:167` 之前）；`submit()` 在 220ms 聚焦动画中点击首个画布 composer 未校验所属节点 | **非 `#1781` 回归**（既有焦点/点击竞态，在 `dda22c051` 前已坏） |
| **N-5 `video-clip-reopen`（02/03 剪辑卡消失）** | `video-clip-reopen.walk.mjs:125-133` 在 `NOMI_E2E=1` 下调 `app.close()` 未等写盘回执；`workbenchProjectSession.ts:182` 有 700ms 防抖、`quitOwnerMain.ts:12-17` 为 400ms 强刷 | **非 `#1781` 回归**（既有关窗落盘屏障缺失，本范围未改） |
| **N-5 `generation-lock-exit-approved`（`EnDarkConfirm.png` 后报 Target closed）** | 实为 CI `timeout 600` 在第 600s 强制结束进程（`exit 124`，`.github/workflows/nightly-walkthroughs.yml:78`），打断 `_generationLockExitApprovedCard.mjs:110` 轮询 | **非 `#1781` 回归**（CI 外部 600s 超时） |

---

### 2. 为什么这一类会一直出现

1. **同一笔 Run 的「观测租约」与「摇铃撤回权」在 `#1781` 后拆裂**：
   - 项目打开时，主进程 `reconcileOpenProjectHook`（`electron/capabilityCore/appIntegration.ts:363`）调 `canvasShots.recoverOrphans(projectId)`，对没有租约的在途单调用 `handOff` → `observe` → `bell.handedOff(projectId, runId)`（`appIntegrationCanvasShot.ts:167,649,771`）。
   - 同时，渲染层 `ProductionCanvasLandingHost.tsx:65` 调 `resumeRecoverableProjectTasks(project)`，以 `transient: true` 跑 `recoverNodeResult` → `pollCanvasShotRun`。
   - `#1781` 在 `appIntegrationCanvasShot.ts:731` 加了 `if (!input.transient)` 门控，跳过 `leases.set` 与 `bell.reclaimed`。非终态期间跳过 `leases.set` 本意是合理的不占写锁，但 **`pollRun` 真正拿到终态并调用 `settle()`（`:528,563`）时仍未调用 `bell.reclaimed()`**！于是：即使渲染层自己完成了 `materialize` 与 `settle`，`markSingleShotCompleted` 同步触发仓库变更事件 `followRunChange(run)`（`canvasShotSettledBell.ts:68-72`），因为 `handedOff` 里还留着该 `runId`，主进程反而立刻向渲染层再摇一次 `canvas.run-settled`；或者观察者与渲染层先后拿到 `succeeded` 各自进入 `landRetrievedResult`。
2. **投递门（TOCTOU）与结果归并核（`resultPatch`）都没有 `runId` 级终态幂等约束**：
   - `recoverTaskActions.ts:334` 的 `landObservedCanvasRun` 在 `await pollCanvasShotRun(...)` 与 `await landRetrievedResult(...)`（内含异步 `landTaskResults` 本地化）**之前**检查 `record.status === 'success'`；在异步等待期间，另一条通道已完成落地且用户（`sample-mode.walk.mjs:822`）已执行 `setPrimary(1)`（`nodeResultLifecycle.ts:121-125`，仅把 `node.result` 指回 `draftV1`，保持 `history = [hdV2, draftV1]`）。
   - 随后迟到的第二次 `deliverRunOutcome` 进入 `nodeRunOutcome.ts:125-168` `resultPatch`。`statusPatch`（`:194`）知道 `!isEndedRun(target)` 不改已结束运行，**但 `resultPatch` 对 `target.status === 'success'` 的同一 `runId` 毫无阻拦**，直接重走 `appendNodeResultVersion`（`nodeResultLifecycle.ts:109-118`）把已存在、已落过盘的 `hdV2` 再次设为 `patch.result = landed`！`NodeSampleRow.tsx:37` → `sampleFacts.ts:143-144` 只认 `node.result`，读到 `hdV2`（`isSampleFinalResult === true`）立即返回 `null`，`[data-sample-row]` 凭空消失。

#### 三条体验铁律

| 铁律 | 核对结论 | 最小证据 |
|---|---|---|
| ⑩ 说的=摆的 | 不适用（非参数抽取或草稿对齐问题） | — |
| ⑪ 能选到 | 不适用（非参数清单入口遗漏） | — |
| **⑫ 点了=以为的** | **命中**：创作者在版本网格点击「设为第 1 版主图」（`setPrimary(1)`）且界面已确认 `data-primary="true"`，预期主图停在第 1 版样片并显示 `[data-sample-row]`（出高清按钮与有效期）；迟到的同 `runId` 第二次高清投递把主图静默覆写回第 2 版高清，样片行消失 | 注入「切回第 1 版后同一 `runId` 迟到高清投递不覆写主图」与「删掉版本后同一 `runId` 迟到投递不插回」的特征单测（含反例） |

---

### 3. 不改结构的话，接下来会冒出什么（2–3 个可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 1. **任何带「重开后台收尾后立即切主图/切换版本」的节点**（生图、生视频、样片切回、多图选版），只要 `recoverOrphans` 与 `transient` 自动续查并发或 `settle` 触发 `followRunChange`，迟到的重复投递会在用户选完旧版后把刚结束的那一版强行顶回主图 | 在 `nodeRunOutcome.test.ts` 中对 `setNodeMainResultPatch(v1)` 后的节点再次投递同 `runId` 的已成功产物，验证 `node.result` 不再被顶回 v2 |
| 2. **用户删除刚重开取回的结果版本（`removeNodeResult`）后**，迟到的同一 `runId` 第二次 `deliverRunOutcome({ kind: 'result', runId })` 会把已被用户删掉的版本重新插回 `node.history` 与 `node.result` 并再次推高 `persistRevision` | 在 `nodeRunOutcome.test.ts` 中先 `removeNodeResult` 删掉 v2，再向同 `runId` 投递该产物，验证 `history` 不再插回被删版本 |
| 3. **只给 `landObservedCanvasRun` 补 await 后复查 `record.status` 仍会从别的投递门漏出**：切项目盘上投递（`serializeDiskDelivery`）或 `settledOutside` 摇铃交错，`resultPatch` 仍允许同一 `runId` 的已落地产物覆盖主图 | 直接向 `nodeRunOutcomePatch(nodeAfterSetPrimaryV1, { kind: 'result', runId: hdRunId, result: hdV2 })` 喂入已 `success` 的 `runId` 与已落过的产物，修复前必返回非空 `{ result: hdV2, ... }`，修复后返回 `{}` |

---

### 4. 靶子独立性检查

- **靶子是否同一条线写的**：`tests/ux/sample-mode.walk.mjs` 为独立功能走查线按设计卡与 Board 编写；Nightly `47500583980` 在隔离 Linux 环境下运行，并非 `#1781` 实现线自写测试。
- **有没有「修对了反而掉分」的先例**：没有。N-5 中唯一在 `#1781` 之前已坏的是 `generation-lock-exit`（父提交 `dda22c051` 实测必现），`sample-mode` 在 `zh-CN/light` 与 `en/dark` 两轨于重开后切回第 1 版恰是检验「终态单次落地、不覆写用户选版」的真实用户契约，尺子本身完全正确。
- **仓内靶子缺口**：`nodeRunOutcome.test.ts` 与 `appIntegrationCanvasShot.test.ts` 缺少「`recoverOrphans` 挂上 `bell` + `transient: true` 自动续查命中终态必撤铃」与「切回旧版/删版后同一 `runId` 迟到投递幂等」的特征单测。

---

### 5. 这一整块归谁（P0）

这一整块：画布单镜从后台/重开观测收尾、渲染层自动续查与主进程摇铃，到按 `runId` 幂等落入节点运行记录、版本历史与主图指针的终态投递边界（属 Nomi 按镜头运行账本与画布多版本状态机领域，已登记于 `docs/engineering/self-written.json` `domainRoots`，无通用第三方库可替代）。
归谁：主进程单镜 Run 观察租约与摇铃撤回归 `electron/capabilityCore/appIntegrationCanvasShot.ts:149`（`createCanvasShotRuns`）及 `electron/capabilityCore/canvasShotSettledBell.ts:31`（`createCanvasShotSettledBell`）；终态结果合并进节点与主图指针唯一核归 `src/workbench/generationCanvas/store/nodeRunOutcome.ts:125`（`resultPatch`）。
我们哪里绕开了它：① `electron/capabilityCore/appIntegrationCanvasShot.ts` 在 `transient` 续查时跳过 `bell.reclaimed(input.projectId, runId)`，且 `pollRun` / `settle()` 进入终态写盘前未统一撤铃，导致 `bell.followRunChange`（`electron/capabilityCore/canvasShotSettledBell.ts:68-72`）在渲染层刚落完时又摇铃双投；② `src/workbench/generationCanvas/store/nodeRunOutcome.ts:125-168` 的 `resultPatch` 未对「`target.status === 'success'` 且该产物已落过（记在运行记录或仍在 `history`）」做幂等短路，再次调用 `appendNodeResultVersion`（`src/workbench/generationCanvas/model/nodeResultLifecycle.ts:109`）强行覆盖 `node.result` 或插回已删版本。

---

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| **沿原方向修** | 仅在 `landObservedCanvasRun` 调 `landRetrievedResult` 前多读一次 `record.status === 'success'` | 局部数行 | **会再出现。** `resultPatch` 仍允许同一 `runId` 的重复 `result` 覆写已切主图或插回已删版本，切项目盘投递或别的入口照样复发 | 中 | **否** |
| **换一种做法（主进程终态统一撤铃 + `resultPatch` `runId` 终态幂等）** | ① `appIntegrationCanvasShot.ts` `pollRun` 进入 `materialize`/`settle` 时无论是否 `transient` 均调用 `bell.reclaimed(projectId, runId)`，从源头掐掉第二次投递；② `nodeRunOutcome.ts` `resultPatch` 对同一 `runId`、已经 `success`、且结果已落过（已在 `target.resultIds`/`resultId` 或仍在 `node.history`）的投递直接返回 `{}`，不覆写 `node.result` 也不插回已删版本（同一次多张图的第 `2..k` 张新产物照常入栈） | 改 2 条唯一核边界 + schema 可选 `resultIds`，补 3 组单测 | **在归并核与主进程摇铃边上结构消灭同 `runId` 重复顶图与删版复活**（渲染层单飞去重按协调要求暂不叠加重复守门） | 低 | **是（推荐并已由 Mac 批准范围）** |
| **删掉** | 删掉打开项目时的自动后台 `transient` 续查（`ProductionCanvasLandingHost.tsx:65`） | 删 1 处启动钩子 | 老任务与重开进度倒退，且手点取回与 `bell` 并未收口 `resultPatch` 核 | 高 | **否** |

---

### 7. 用户要权衡的核心

按协调拍板已确定：做 ① + ③（主进程 `settle`/`pollRun` 统一撤铃 + `resultPatch` 按 `runId`+产物身份终态幂等），暂不做冗余的 ② 渲染层单飞去重。

---

## 特征测试清单（动结构前先锁住）

- `src/workbench/generationCanvas/store/nodeRunOutcome.test.ts`：①「切回第 1 版后，同一 `runId` 迟到的高清投递不把主图顶回第 2 版」＋反例；②「删掉的版本不被迟到投递插回」＋反例；同时守住同一次多张图的第 `2..k` 张照常入栈。
- `electron/capabilityCore/appIntegrationCanvasShot.test.ts`：`recoverOrphans` 挂上铃声后，`transient: true` 的 `poll` 命中终态并发起 `materialize`/`settle`，铃声不得再通知（含反例）。
- `tests/ux/sample-mode.walk.mjs`：中 / 英双轨原样全通，不放宽断言。
