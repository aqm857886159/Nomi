# 方向检查：点的头，绑住要发的那一份

命中：`appIntegrationCanvasShot.ts` 14 天第 11 个 fix、60 天第 29 个；`generationRunController.ts` 14 天第 16 个；`catalogTaskActions.ts` 14 天第 14 个；概念「分镜批量生成的确认缝」14 天第 18 个。

**这一处的全图在哪**：`docs/plan/2026-11-16-agent-writes-params-seam.md`（交接处 `agent-writes-params`，7b 一节最后一行写着「点确认时还没有绑定是哪一份请求，下一刀做」，就是这一刀）。行号没写明的，是修之前的 `894923a787`。

### 0. 一句话根因

批量卡上点的头，绑的是「哪个节点」，不是「哪一份请求」：主进程记下节点号，请求留空，轮到那一镜时渲染层现造什么就发什么。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `cf9e7c009e`（2026-09-26，发版阻断）卡上写 Fast，派出去是 standard | 「跑哪个档位」卡和宿主各推一遍（`variantResolution.ts:4-7`） | 卡上一份、发的另一份 |
| `2f31942140`（2026-10-05）批量卡进主进程账本 | 开同意时请求写成 `null`；轮到时模型不在许可里，就自动把许可放宽（`appIntegrationCanvasShot.ts:308-318`） | 同意里没有请求 |
| 2026-12-20 整批卡开始报价 | 价跟着渲染层另拼的草稿走，主进程不知道卡上写的是什么 | 卡上一份、发的另一份 |
| 2026-12-26 那一笔：说 Seedance 2.0 Mini 480p，卡上是 Fast 720p，真发的是 Fast 480p | 三处各造一份，没有一处把三份摆在一起比 | 卡上一份、发的另一份 |
| `fe76ffc320`（#2417）卡上报的就是真要发的 | 修了造法：报价和发送同一个造法。点头以后再改，还是照改过的发 | 修了前半截 |

### 2. 为什么这一类会一直出现

- 造法收成一份，只保证「点头那一刻」两份一样。从点头到真发可以隔几十分钟（一批排队、先出参考图），中间改了清晰度、换了模型，`null` 那一格就装进新的。
- 主进程有合同封印，但封的是「真发那一刻渲染层交来的」。封得再严，也只证明发出去的等于交来的，证明不了等于点过头的。
- 许可里的模型本来能挡一下，可它不对时代码是放宽，不是拦。
- 落在铁律 ⑫（点了 = 以为的）和 ⑩（说的 = 摆的）。⑪ 不涉及。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 点头以后换成更贵的模型，照发，账上还记着「已同意」 | `electron/capabilityCore/consentBindsTheRequest.test.ts` 放到修之前的主进程上跑：点头 Mini 480p，递 Fast 480p，假供应商收到 1 次 |
| 点头以后改清晰度，照发 | 同一份测试，递 Mini 720p，假供应商收到 1 次 |
| 再加一条「先点头、后排队」的入口（外部助手、分镜整批），还是只绑节点号 | 数主进程收同意的口：`nomi:tasks:canvas-consent` 的入参里必须有整份请求，没有请求的形状在入参表里写不出来 |

### 4. 靶子独立性检查

- 反例的期望是假供应商收到几次、收到的是不是点头那三份，不是读我们自己的状态。
- 「渲染层现造的」和「点头时造的」是不是同一份，由 `electron/parity/approvedRequestParity.matrix.test.ts` 拿整个目录逐份比，没有手写期望。
- 「什么都不做」过不了：改了照发，反例红。「全部拦下」过不了：什么都不改的三镜必须各发 1 次。
- 盲区：比的是请求，不是账单。真扣多少由协调发一条最便宜的来核。

### 5. 这一整块归谁（P0）

这一整块：创作者对一笔钱点头，到这笔钱真的花出去，中间「是哪一份请求」由谁记着。
归谁：我们唯一的主人 `electron/capabilityCore/appIntegrationCanvasShot.ts`（开同意、发、收回都在这里）；封印沿用 `electron/productionRun/productionGenerationSeal.ts` 和 `electron/capabilityCore/executionContract.ts` 的 `sealedContractHash`；规则照 Stripe 的「先建订单、再确认」：https://docs.stripe.com/payments/paymentintents/lifecycle
我们哪里绕开了它：助手面板那条路早有封印和合同哈希，画布和分镜整批没用上：`appIntegrationCanvasShot.ts:688` 开同意时请求传 `null`，`:305` 轮到时收渲染层新造的一份，`:308-318` 模型对不上就放宽许可。三处这次一起删。

**成熟实现对照**

| 层 | 谁 | 怎么避免 | 我们用上的 |
|---|---|---|---|
| L1 标准 | Stripe 接口定义（2026-09-30 版，[`openapi/spec3.json`](https://github.com/stripe/openapi/blob/master/openapi/spec3.json)） | 每个订单只建一个 PaymentIntent（"exactly one PaymentIntent for each order"）；换了付款方式必须重新确认（"always requires you to confirm the PaymentIntent again"）；报价单 `finalize` 只收到期日，`accept` 除了返回哪些字段什么都不收，改不了明细 | 点头时主进程就存下整份请求；轮到时渲染层交不进第二份请求；改过了就收回同意，重新问 |
| L1 国内 | 微信支付 [小程序下单](https://pay.weixin.qq.com/doc/v3/merchant/4012791897) | 金额在下单时就定了，拉起付款只带下单拿到的 `prepay_id`，不再带金额；要重来就关掉旧单，用新单号重新下单 | 同上：发的时候只带「哪一笔同意 + 占位里填什么」 |
| L2 自家同类 | 助手面板那条路：`electron/capabilityCore/approvalReceipt.ts:425,453` | 收据批的是合同哈希；批的哈希和要发的合同对不上就不算批过 | 封印和哈希直接沿用，不造第二套 |

Stripe 的确认接口留了一格 `amount_to_confirm`（确认时可以改金额）。我们不学这一格：创作者看到的是整份请求和价，发的时候没有任何理由改。

保留自写的理由是领域约束：一批镜头里，后面的镜要等前面的图、尾帧、文字出来才填得满，支付接口没有「订单里先空一格」这种事。所以多一条规则：**哪一格要晚填、等的是哪一步的产物，点头时就写明**，别的一个字都动不了。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 开同意时多记几个字段（模型、清晰度、秒数），发的时候逐个比 | 小 | 会：没记进去的字段照样能变，下一个新参数又漏 | 比漏了没人知道 | 否 |
| 换一种做法 | 点头时把整份请求交主进程封住，发的就是封住的那一份；渲染层只能填声明过的占位；没有请求的同意在类型和入参表上写不出来 | 改到开同意、发、一批里排队的每一处；造请求提前到点头那一刻 | 「点头后变了还照发」不会再出现，因为发的不是现造的；还剩「点头那一份和现造的对不上，误拦」，由全目录对拍当场红 | 改动面大 | **推荐** |
| 删掉 | 批量卡不提前点头，每一镜轮到时再问一次 | 二十镜问二十次 | 不会 | 确认次数变多，等于没有批量 | 否 |

### 7. 用户要权衡的核心

点头以后又改了这一镜，这一镜不发，要重新确认一次。换来的是花的每一笔都是他点过头的那一份。

## 特征测试清单

- `electron/capabilityCore/consentBindsTheRequest.test.ts`：三条反例（点头后换模型或改清晰度，发 0 次；什么都不改，三镜各发 1 次；首帧先出的那一镜只多一处声明过的占位）。前一条在修之前的主进程上红。
- `electron/parity/approvedRequestParity.matrix.test.ts`：全目录，点头那份填上占位以后，和真发时造的逐字节相同，价也相同。
- `electron/shared/canvas/approvedRequest.test.ts`：占位多填、少填、填错，一律不发。
- 原有的 `storyboardDispatchSeam`、`storyboardFirstFrameApproval`、`batchPlanPreview`、`groupGenerate.itemized`：确认前不落画布、谁进批次、去掉的不生成。

### 复查

2027-01-10，量具：`node scripts/fix-churn.mjs electron/capabilityCore/appIntegrationCanvasShot.ts`，加上搜反馈里「发出去的和我选的不一样」。目标：由「点头的和发的不是同一份」引起的 fix 是 0。没做到就重开，升档：外部助手那张卡也改成主进程自己造请求。
