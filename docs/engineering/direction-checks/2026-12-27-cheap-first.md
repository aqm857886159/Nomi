# 方向检查：花钱确认卡上给新装的人两档清晰度

**这一处的全图在哪**：表外。一批镜头要出的那一份只在节点参数里。报价（`src/workbench/generationCanvas/spend/useNodePricePreview.ts` 的 `priceRequest`）、点头（`src/workbench/ai/v4/useAgentPanelSpendCard.ts` 的 `handOver`）、发出（`src/workbench/generationCanvas/runner/generationRunController.ts`）三步都现读节点。没定过默认时用哪一档由 `electron/shared/generationAutoPolicy.ts` 一处算，记在 `electron/shared/contracts/generationModelDefaultsContract.ts` 的 `starterVideoResolution`。

## 0. 一句话根因

「自动」替创作者挑了型号和清晰度，挑的是哪一档、贵多少却没在他付钱那一刻说清楚；要换得先离开这张卡，去节点里找，再回来。

## 1. 归类表

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 新装的人第一次出视频，碰到的是推荐梯队第一名那一档 | `src/config/autoGenerationModel.ts` 只按「好」排，没有「第一次先便宜」这一档 | 系统替人定了花多少钱，没当面说 |
| `f765290b7d` `b89ddbb2e4` `0b018b7bd3` 确认条上的合计三天改了三次 | 同一批的合计在几处各拼各的字 | 同一笔钱几处各算 |
| 一批里每条同价时，确认条一分钱都不写（2026-12-27 读代码确认） | 同价的那条路只把钱交给行右端，行又被折掉了 | 点头的人看不到一共多少 |

## 2. 为什么这一类会一直出现

旧规矩「请示不顺带改参数」「Agent 面板不放分辨率开关」防的是聊天里长出第二个编辑器：同一个参数两处能改，两处就会对不上。它没区分两件事：**在聊天里编辑参数**，和**在付钱那一刻，把系统替他挑的那一档摆出来让他换**。后一种不是新参数，是这次请示要问的那件事本身：花哪一笔钱。

开口子而不长出第二份的办法：两格不存自己的状态。选中哪一格是从节点参数读出来的，点一下写的也是同一份节点参数；报价、点头、发出照旧现读那一份。

**对白那一格改了一条旧规矩**：旧合同（`docs/fixes/2026-09-03-storyboard-v5-dialogue-prompt-suffix.root-cause.json`）说「没声明能出声的模型不接对白，免得把字画进画面」。那时助手把台词直接写进提示词，这些模型本来就收到了，规矩只拦住了分镜表多接的那一份。现在台词单独存一格、不写进提示词，照旧规矩就会一声不响地丢掉他写的那句。改成：档案声明了声音开关、而且关着，才不接（编辑框里写明不会念）；没声明的照接。判据在 `src/workbench/generationCanvas/agent/storyboardDialogue.test.ts`。

**边界**（四条都要满足，少一条就不出两格）：

1. 只给没定过默认视频模型的新装的人；老用户、在设置里定过的人，默认的型号、清晰度、币种一个不动，确认卡只在同价的一批多一句一共多少（对话里那几条的行是所有人同一种，不在这条边界里：只有一种画法，才不会两套各漏一处）；
2. 只管没人点过名的那几条；话里点过型号的那几条照他说的出，价照旧算进两格；
3. 只有这一个参数、只有这两档；不加型号菜单、不加逐条按钮、不能在卡上改张数；
4. 只在花钱确认这一种请示上；覆盖、删除、命令、提问照旧不许顺带改参数。

| 铁律 | 这次怎么满足 | 最小证据 |
|---|---|---|
| ⑩ 说的=摆的 | 卡上写的档就是节点上的档，也是封进请求里的档 | `electron/parity/newcomerSpendCard.parity.test.ts`：卡上的价、点头封住的请求、供应商收到的请求三处对同一档 |
| ⑪ 能选到 | 两档从模型档案声明的清晰度里取；档案没有这个键的模型整个不参与 | `electron/shared/generationAutoPolicy.test.ts` |
| ⑫ 点了=以为的 | 点一格只换这一批的清晰度；点「生成」或切到「直接生成」才记成以后的默认，取消不记 | 同一份 parity 测试里的八条点击顺序 |

## 3. 什么会证明这次判断错了

| 出现什么就算判断错了 | 谁来发现 |
|---|---|
| 卡上写的价和供应商收到的那一档对不上 | `electron/parity/newcomerSpendCard.parity.test.ts`；真花钱那一次的扣费明细 |
| 老用户的卡多出两格，或默认换了型号 | `electron/catalog/freshInstallVideoTier.test.ts`；走查「老用户」那一段 |
| 有人照着这个口子往别的请示里加参数 | 设计系统 §1.0 边界 2 写明只有这一处；`check:boundaries` 的 `chat-card-no-import-node-editor` 不放行参数控件 |
| 便宜那档让人觉得 Nomi 出的片子差，换到 720p 的人又找不到开关 | 创作者反馈里提到「糊」的那几条 |

## 4. 靶子独立性检查

价钱的对账不拿卡自己的数比自己：期望值取自冻结价目表的单价乘秒数，另一头读假供应商实际收到的请求体。「什么都不做」（新装的人还是推荐梯队第一名）和「全部拦下」（点了生成却没发出去）两种版本在同一份测试里都是红的。老用户的判据用真实旧版本落下的数据，不手写形状。图由另一条线画、三个没见过的人试用过，不是写代码的人自己定的。

## 5. 这一整块归谁（P0）

这一整块：付钱之前，把替他挑好的那一档和另一档的价都摆出来，换一下当场看见
归谁：我们唯一的主人 electron/shared/generationAutoPolicy.ts:1（没定过默认时用哪一档）；两格的样子用 src/design/NomiSegmented.tsx:1（底下是 Mantine 的分段控件，https://mantine.dev/core/segmented-control/ ）
我们哪里绕开了它：src/config/autoGenerationModel.ts、src/workbench/generationCanvas/nodes/nodeAutoModelPicker.ts、electron/capabilityCore/generationDefaultModelResolver.ts 三处各自回答「没点名时用什么」；这次三处都改成问同一份

不登记自写：分段控件用现成的，求和用已有的 `sumPricesByUnit`，印价用已有的 `src/workbench/generationCanvas/spend/sendCostFormat.ts`；只有「没点名时先便宜、长的那条换一个型号」是我们自己的业务规则。

**成熟实现对照**：付款页上让人换档而不分叉金额，电商的开源实现都把选中的那档存在订单上、合计由订单重算，页面不自己加减。[Medusa 的配送方式选择](https://github.com/medusajs/nextjs-starter-medusa/tree/main/src/modules/checkout/components/shipping)、[Saleor storefront 的 checkout](https://github.com/saleor/storefront) 都是这样。我们照同一个形状：订单换成节点参数，合计由报价那一份重算。没直接接它们，因为要读写的是画布节点和供应商价目，不是购物车。界面上怎么摆学了谁，写在设计资料库 `designs/assistant/2026-12-27-cheap-first`。

## 6. 三条路

| 选项 | 做什么 | 代价 | 同一类还会不会出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 只把新装的默认换成便宜那档，卡上不放开关，要换去节点里换 | 改动最小 | 会：系统照样替他定了一档，他不知道有另一档、也不知道贵多少 | 嫌糊的人以为 Nomi 就这样 | |
| 换一种做法 | 默认便宜那档，付钱那一刻两档都写价、点一下就换；两格不存状态，读写节点那一份 | 旧规矩在这一处开口子，要写清边界 | 不会：卡上写的、点头的、发出的是同一份参数，没有第二份可以对不上 | 有人照着加第二个口子，由边界 1–4 挡 | 是 |
| 删掉 | 不替他挑，每次都让他自己选型号和清晰度 | 新手第一次就要读懂型号表 | 不会，但第一次出片的路变长 | 走不完第一次 | |

## 7. 用户要权衡的核心

新装的人第一眼看到的是便宜那一档出的片子，没有推荐梯队第一名那么清楚；换来的是他敢点第一次，并且当面看见清楚一点要多花多少。

## 特征测试清单

`electron/shared/generationAutoPolicy.test.ts`、`electron/capabilityCore/generationDefaultModelResolver.test.ts`、`electron/capabilityCore/generationPlanPatch.test.ts`、`electron/catalog/freshInstallVideoTier.test.ts`、`electron/settings/generationModelDefaults.oldUser.test.ts`、`electron/parity/newcomerSpendCard.parity.test.ts`、`src/workbench/ai/v4/spendCardMoney.test.ts`、`src/workbench/ai/v4/agentPanelSpendCard.test.ts`、`src/workbench/generationCanvas/store/canvasSnapshotNormalizer.oldUserProgress.test.ts`、`tests/ux/cheap-first-card.walk.mjs`。
