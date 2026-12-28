# 方向检查：分镜报价用的那份，就是真要发的那份

**这一处的全图在哪**：`docs/plan/2026-11-16-agent-writes-params-seam.md`（交接处 `agent-writes-params`；这次补上「档位」一格）。绕开的那几处，行号是修之前的 origin/main `a8bf309f41`；`plannedNodeMetaOf` 是这次搬进主人的，行号是本分支的。

### 0. 一句话根因

「还没落到画布的一镜」有两种造法：落画布走 `plannedNodeMeta`，报价另拼一份「草稿」。草稿把清晰度、画幅放在没人读的格子里，方案又没有放档位的格子，所以卡上报的和真要发的从来不是同一份。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `cf9e7c009e`（2026-09-26，0.22.1 发版阻断）卡上写 Fast，派出去是 standard | 「这一镜跑哪个档位」三处各推一遍 | 同一件事几处各造一份 |
| `ad7ae74a7f`（2026-10-08）确认前不落画布 | 为了不写画布，另写了 `draftNodeFromPlanNode`，模式和参数放进 `meta.modeId`、`meta.params` | 草稿成了第二种造法，当时没人拿它报价，看不出来 |
| `ba284791cb`、`dee2e5246a`（2026-12-20）整批卡开始报价 | 拿这份草稿直接去问价 | 报价跟着草稿一起错 |
| 2026-12-15 价目收成单一主人（`2026-12-15-price-single-owner.md`） | 主人只管「给我一份请求，我报一个价」，没管「这份是不是真要发的」 | 主人上游还剩一个绕开的口 |
| 本例：说了用 Mini，方案里没有 | 方案没有放档位的格子，`patchStoryboardSubject` 收下就丢，回执也没说 | 收得下、放不下、不吭声 |
| 换模型后行上还写着旧秒数，实际按默认发 | 「写着的秒数」在行上、落节点、报价、发送四处各解释一遍 | 同一件事几处各造一份 |
| 没有哪一镜用得上的参考卡也出图、也扣钱 | 批量按 `anchorIds` 那笔旧账选卡，发送早就不读它 | 同一件事两本账 |

### 2. 为什么这一类会一直出现

- 每次修的是「这一份哪里拼错了」，没有人问「为什么要有第二份」。草稿每多拼一样，真发那边就多一处要跟着改的地方，下一个新字段还会漏。
- 方案是助手和界面共用的一张表，加一个字段要动入参、落盘、回执、行编辑、落画布五处。任何一处没有，zod 默认就把它丢掉，不报错。
- 落在铁律 ⑩（说的 = 摆的）：意图里的档位、清晰度、画幅、秒数，和草稿、节点、请求里的逐项一致。以前没有一处拿「整个目录 × 每种选法」把两边摆在一起比，只比过一两个例子。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 目录里任何一个有清晰度或画幅的模型，整批卡上的价都按默认档算 | `electron/parity/storyboardQuoteParity.matrix.test.ts` 在没修的代码上跑：3099 种选法，3099 种对不上 |
| 再给方案加一个字段（比如固定种子），卡上又少一样 | 把 `plannedNodeMetaOf` 换回手拼的草稿，同一份对拍立刻红 |
| 助手再说一个方案放不下的东西，还是回「已保存」 | `storyboardSubjectAdapter` 的「逐字段：要么存住，要么当场说没改」用例；删掉拒收那一句立刻红 |

### 4. 靶子独立性检查

- 期望值不是这条线写的：一边是报价问的请求，另一边是真的把这一镜落到画布、再由发送用的 `buildCatalogTaskRequest` 造出来的请求，两边直接比，没有手写的期望。
- 选法从模型目录和档案现取（每个模型 × 方式 × 档位 × 清晰度 × 画幅），不是挑出来的例子；目录加型号，格子自己变多。
- 没有「修对了反而掉分」的先例。
- 尺子的盲区：它比的是两份请求，不比真扣的钱。真扣多少由协调用真项目发一条最便宜的来核。

### 5. 这一整块归谁（P0）

这一整块：「还没落到画布的一镜」变成一份真请求（草稿、报价、落画布、写回、发送共用的那一段）。
归谁：我们唯一的主人：`src/workbench/generationCanvas/agent/plannedNodeMeta.ts:191`（`plannedNodeMetaOf`）；行编辑写回是 `src/workbench/creation/storyboard/exec/storyboardProjection.ts` 的 `projectShotNode`，报价是 `quoteFinalRequest`（见 2026-12-15 那份）。
我们哪里绕开了它：`src/workbench/creation/storyboard/exec/storyboardRowDrafts.ts:76`（`draftNodeFromPlanNode` 自己拼 `meta`），`:171`（`shotRowPrice` 只给建过的节点套行编辑，没建过的直接拿草稿问），`electron/shared/storyboard/storyboardSubjectAdapter.ts:96`（没有放档位的格子也收下）。三处这次都删掉或改成不可能发生。

推上去以后单测红了一条，顺着又查出「节点上记着哪一档」的两处绕开（主人是 `electron/shared/modelArchetypes/entry.ts` 的 `archetypeChoiceInMeta`，请求里是 `electron/catalog/taskParams.ts` 的 `variantFromRequestExtras`）：

| 哪里 | 绕开成什么样 | 这次怎么改 |
|---|---|---|
| `electron/capabilityCore/nodeModelIdentity.class.test.ts` 的假数据 | 把档位平铺在 `meta` 上。产品里没有人这么写，真发也不认：平铺写 Mini，发出去是 Fast | 假数据挪进 `meta.archetype`，期望值不动。不补读回：只有读回认，助手会说 Mini、扣的是 Fast 的钱 |
| `electron/catalog/customCallDispatch.ts:81` | 自定义脚本派发前查方式，读的是没人写的 `extras.variantId`，永远当默认档 | 改用 `variantFromRequestExtras`，和真发同一个读法 |

以后写不出来：`archetypeSingleEntry.structure.test.ts` 不许生产代码从平铺的键读档位；`landingProjectionParity.test.ts` 拿读回的和真发的直接比，平铺的键两边都得当没写过。

**推送前为什么没跑到这一条**：推送前的快检一次最多挑 40 个相关单测。这份改到 `canvasRead.ts` 和 `electron/shared` 里很多人用的文件，相关的有 236 个，截掉了 196 个，它就在截掉的里面；单独改 `canvasRead.ts` 时只有 29 个相关，它会被挑中。快检会印截掉几个，不说是哪些；作者另外跑的两组相关测试也没有它。这一步归「推一次少等一半」那条线改：截掉的要点名，直接引用被改文件的测试先跑。

**成熟实现对照**

| 层 | 谁 | 怎么避免 | 我们用上的 |
|---|---|---|---|
| L1 标准 | Stripe 预览账单，[`openapi/spec3.json:117156`](https://github.com/stripe/openapi/blob/2b75040c793dde22a3382eed6054a4bdbcf6e028/openapi/spec3.json#L117156) `POST /v1/invoices/create_preview` | 返回的就是真账单那个 `invoice` 形状，不另设「报价单」；文档还写明要和真账单一样，就得把预览时的那个日期原样再传一次 | 草稿就是一张画布节点，不另设形状；同一份输入走同一段计算 |
| L2 同行 | ComfyUI 合作节点的价签，[`useNodePricing.ts:45-74`](https://github.com/Comfy-Org/ComfyUI_frontend/blob/7eefc0787fadc2d449da03ecd1d38c303c5aa379/src/composables/node/useNodePricing.ts#L45-L74) | 价签直接读节点此刻的控件和连线，也就是随后要发的那几个；控件的值要等上游才知道时（`:283-302`）写「估不出」，不猜；被停用的节点不计价（`:230-231`） | 问价只读节点本身；读不出来写未知，不当 0；没有哪一镜用得上的参考卡不进卡、不算钱 |
| L3 客户端 | fal-js，[`request.ts:35-95`](https://github.com/fal-ai/fal-js/blob/b0f587d6efe5558ae15980d5ba1b8399f587502f/libs/client/src/request.ts#L35-L95) | 只有一个 `input`，原样发出；它不在本地报价 | 只借「一份 input 到底」；报价它没有，接不过来 |

保留自写的理由是领域约束：镜头怎么从分镜方案变成一次生成（首帧先出、参考卡先出、行编辑写回）是 Nomi 独有的，上面几家都没有。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 给 `draftNodeFromPlanNode` 把清晰度、画幅、档位补对地方 | 几行 | 会：方案每加一个字段，草稿就漏一次 | 下一次还是等用户发现 | 否 |
| 换一种做法 | 草稿用落画布的同一个造法，连线照画布自己的规则在内存里走一遍；方案加上档位；收不下的字段当场拒收 | 一次改到二十几个文件 | 不会从「另拼一份」这里出现，因为没有第二份可拼；还剩「落画布的步骤顺序变了，内存里没跟」，由全目录对拍当场红 | 改动面大，靠对拍和旧测试兜 | **推荐** |
| 删掉 | 批量卡不报价 | 创作者点之前看不到多少钱 | 不会，但能力没了 | 违背「先报价再下单」 | 否 |

### 7. 用户要权衡的核心

没有要用户权衡的。卡上的价会变：以前按默认清晰度和横屏算，以后按他真选的算，该高的高、该低的低。

## 特征测试清单

- `electron/parity/storyboardQuoteParity.matrix.test.ts`：全目录对拍（新增；没修的代码上全红）。
- `src/workbench/creation/storyboard/exec/storyboardFirstFrameApproval.test.ts`、`storyboardBatchLanding.test.ts`、`storyboardDispatchSeam.test.ts`、`storyboardBatchScope.test.ts`：确认前不落画布、首帧先镜头后、卡先出再绑、谁进批次。
- `electron/parity/draftNodeSendParity.test.ts`、`landingProjectionParity.test.ts`：建节点和写回同一份。以前这两份都没走到分镜表报价这条路，所以没拦住。
- `src/workbench/creation/storyboard/storyboardPlanSingleOwner.loopback.test.ts`、`src/workbench/generationCanvas/agent/storyboardRatioIntent.matrix.test.ts`：方案只有一个主人、画幅按意图落。

### 复查

2027-01-09 跑 `node scripts/fix-churn.mjs src/workbench/creation/storyboard/exec/storyboardRowDrafts.ts`。目标：这 14 天里，由「报的和发的不是同一份」引起的 fix 是 0。没做到就重开这一份，升档：把内存里走的那一遍和真落画布并成同一个函数。
