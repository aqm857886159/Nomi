# 附属付费口逐口盘点（A3 迁移线的起点）

> 📋 方案待拍板 · 状态由 docs-autosync 自动登记，作者请按实修改

> 日期：2026-12-16 · 只读盘点，不迁移、不改令牌逻辑 · 对应登记：`docs/engineering/concept-owners/spend.pending-identity.json` → `exception_deadlines` 的 `legacy-spend-ports`（本次重定到 2027-01-31，只此一次）
> A3 = 把仍走「报价 → 令牌 → 核销」旧路的附属付费口迁进 ProductionRun（这一笔的身份只认 `operationId`）。迁移另立线，本页是那条线的输入。

## 旧路是什么

`prepareSpendQuote → takeSpendQuote → mintSpendGrant`（打包在 `electron/spendConfirmGrant.ts` 的 `confirmSpendAndMintGrant`），任务发出前经 `runTask` 缺省的 `TOKEN_ADMISSION`（`electron/tasks/taskSpend.ts:35`）走到 `assertAndConsumeQuotedSpend`（`electron/spendGrant.ts`）核销。

核销时只要令牌里没有覆盖这一次的报价（没带报价、换了模型、额度不够），就调 `confirm()` → `requestRendererDecision('spend.confirm')` 弹确认卡问人，人不点就不发（`electron/tasks/taskSpend.ts:17-28`）。价目主人判为本机运行（`kind: 'local'`）的不核令牌，因为不花钱。**结论：没有哪个口能绕过确认花钱。** 不弹卡的只有三种，都是令牌铸时已带报价：
- 用户在确认卡上点过的那一批；
- 拆解 / 转写这一批的调用数在免问次数内（`DECONSTRUCT_ASK_ABOVE_CALLS`，`electron/shared/canvas/shotTable.ts:186`），由用户在 Nomi 里点「拆解」那一下发起（`electron/spendConfirmGrant.ts:66`）；浏览器读图不给免问，因为那颗按钮在远端网页里，点击可以伪造；
- 模型试跑时用户设了全自动审批策略（`tryModel.ts:265`；新单仍要人确认）。

## 逐口

| 口 | 路（file:line） | 创作者在哪碰到 | 迁进 Run 要改什么 |
|---|---|---|---|
| 模型试跑 | `electron/capabilityCore/modelOnboarding/tryModel.ts:275` 铸令牌（全自动审批策略下带报价，否则不带 → 核销时弹卡）；`:279` 上一笔结果不确定时经 `confirmSpendAndMintGrant` 先弹卡 | 在 Agent 里接一个新模型或中转，Agent 试跑一张验证能不能用 | 试跑开成一个 Run（`operationId` = 试跑单号），确认卡改读 Run 的待批花费；「结果不确定、可能多扣一次」的提示挂到 Run 的重发决定上；删掉 `mintSpendGrant` 调用 |
| 云端工作流认证 | `electron/integrationCertification/integrationSession.ts:391` 铸不带报价的令牌（`maxAttemptsPerNode` 1），核销时必弹卡；本机 ComfyUI 不花钱、不核 | 接入一个 ComfyUI 工作流，认证时跑一次样例 | 认证跑一次 = 一个 Run；`electron/integrationCertification/types.ts:189` 的 `mintSpendGrant` 注入口删掉 |
| 认证的令牌注入 | `electron/integrationCertification/integrationSessionRuntimeInstall.ts:42` 把 `mintSpendGrant` 转递给上面那一口 | 同上（不是独立入口） | 随上一口删 |
| 视频拆解 / 转写 | `electron/video/deconstructSpend.ts:38`、`:54` 经 `confirmSpendAndMintGrant` 确认整批（调用数不超过免问门槛时，用户点「拆解」那一下即算确认、不弹卡；超过才弹卡）；`electron/video/deconstructVideo.ts:413`、`electron/video/understanding.ts:413` 用 `TOKEN_ADMISSION` 逐次核销 | 素材里拆一条参考视频（分镜拆解）、给视频做转写 | 一批拆解 = 一个 Run，逐次调用挂在 Run 的批准额度下；两处 `TOKEN_ADMISSION` 换成 Run 的准入；免问门槛（`DECONSTRUCT_ASK_ABOVE_CALLS` = 30 次调用，`electron/shared/canvas/shotTable.ts:186`）该不该留，迁移时一起定 |
| 浏览器读图提示词 | `electron/browser/prompt/browserPromptExtractionRun.ts:89` 经 `confirmSpendAndMintGrant` 弹卡后发一次读图 | 内置浏览器里对一张图「提取提示词」 | 一次提取 = 一个 Run；弹卡改读 Run 的待批花费 |
| 渲染层铸令牌口 | `electron/tasks/taskIpcHandlers.ts:29` 的 `nomi:tasks:grant-spend`（预加载 `electron/preload/runtimeBridge.ts:52`，渲染层 `src/workbench/api/taskApi.ts:152`） | 无：渲染层的 `mintSpendGrant` 在生产代码里**没有调用方**（只剩测试替身） | 不算无确认花钱：这里铸的令牌不带报价，核销时必走 `assertAndConsumeQuotedSpend` 的问人分支。A3 里随迁移整口删除（IPC、预加载、渲染层三处同删） |
| 令牌本体 | `electron/spendConfirmGrant.ts`、`electron/spendGrant.ts`、`electron/spendQuote.ts`、`electron/tasks/taskSpend.ts`；`electron/runtime.ts:289` 的 `runTask` 缺省准入 | — | 上面各口迁完后整条删；`runTask` 的准入改成必填（不再有缺省令牌路），让漏迁的口编译不过 |

## 已从例外里删掉

- `electron/catalog/directKeyCredential.ts`：不再引用旧路的任何一个符号（提交 `4fb7792da` 删了它的付费路），同时从 `allowed_consumers` 删去。

## 留给 A3 线的三处陈旧注释

`electron/tasks/taskSpend.ts:34`、`electron/tasks/taskIpcHandlers.ts:28`、`src/workbench/api/taskApi.ts:150` 的注释里抄了旧到期日。本次盘点只读、不碰付费文件，迁移时随代码一起删。
