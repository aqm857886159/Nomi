# 价格只有一个主人：设计卡（组 1 · 花钱前看得到可信的价格）

> 📋 方案待拍板 · 状态由 docs-autosync 自动登记，作者请按实修改

> 来源：12-13 体验审计合并样张（L-ux-board-1214）设计卡的组 1，2026-12-15 随 A1 落库。A1 只做发送键与价目主人；
> 封印 / Agent 卡 / 批量条（A2）、日期卡与分组合计（B）按本卡后续各格接。图在协调的画布稿 `01-spend`（仓外），不入库。
> 证据标法：已验证（亲眼看过代码或截图）/ 推断 / 未验证。

---

## 组 1 · 花钱前看得到可信的价格（四类：花钱，9 格全填）

图：`board/01-spend.dc.html`。条目：1a 估不出价时键上怎么说（交用户），1b 价目日期第一次出现（交用户），1c 整组确认出总价和余额（交用户），1d #1923 失败那行小字（协调可定）。

### ★0 先查别人

1. **Vimeo 积分确认**（Mobbin 截图 `peers/surfaces/spend-confirm/peer-shots/Vimeo_积分确认_Mobbin_.jpg`，已验证）。在同一件事上它做得最好：确认框是三行算术，写可用、这次花多少、剩多少，主按钮直接写「Use ⊕100 credits」。金额就印在要按的那颗键上。
   - 影响：**确认了** 1c 推荐方案 B 把合计印在主按钮上。
   - 三行算术画成方案 A，没选。原因是余额读不到、部分估不出价时，「剩余」那一行算不出来，也删不掉。
2. **LibTV**（`LibTV_生成键_价格_.jpg`，加上 `docs/design/boards/2026-11-07-model-surfaces/source/canvas.json:230` 的先例条，已验证）。发送键旁印「⚡15」，文案写「积分为预估消耗，实际可能调整」。积分不足时弹「请升级或充值后继续生成」。
   - 影响：**确认了** 价格和发送键并成一颗胶囊，以及按「预估」口径说话。
   - **改了** 1a：估不出时不再让胶囊消失。LibTV 估不出时怎么说，截图里没有，未验证。
3. **TapNow**（`TapNow_生成方式_额度_.jpg`、`TapNow_额度横幅_.jpg`，已验证）。生成前显示预估消耗，按完成结果扣费；列表里不放价格。
   - 影响：**确认了** 1c 每行行尾只印约价，不印状态长句。
4. **仓内先例**：多镜合同卡的页脚写「预估合计（含 N 镜未知）+ 最多花费」（`src/workbench/generationCanvas/spend/SpendConfirmDialog.tsx:322`，已验证）。
   - 影响：**确认了** 合计的形状只能是「已知合计 + 未知个数」，未知不能算成 0。
   - 页脚合计的写法画成方案 C。
5. **出口**：`src/workbench/generationCanvas/nodes/ComposerSendButton.tsx:197-233`。今天余额「确定不够」时，整颗发送键被换成「还差 N · 去充值」，发不出去。LibTV 的做法是不足时引导充值后继续。
   - 影响：**改了** 我们的出口。D-1213 之后价格按公开价算，会员的实扣可能更低，「确定不够」不再确定。所以改成只提醒：「去充值」照常出现，↑ 照样能点。
   - 1c 确认框同理，只提醒，不拦。
   - 结论：没有新增或扩大挡人的保护，原有的那一处缩小了。

### ★1 用户怎么用

当我在画布上要出一段图生视频，或者一下跑一组镜头时，我想在按下之前知道大概花多少、按的是哪天的价目、余额够不够，以便决定现在发、换便宜的模型，还是先去充值。

**步骤**
1. 选中节点，写提示词。
2. 看发送键：有价时印约价；只能估出下限时印「≥ N」；估不出时印「价未知」。悬停能看到原因和价目日期。
3. 第一次看到价格时，键上方出一张一次性小卡，说明这是哪天的公开价目，会员折扣和实际用量以 APIMart 扣费为准。点「知道了」关掉。
4. 框选多个节点后点「开始生成」，弹出确认框：每行写约价，主按钮写「生成 N 个 · 约 🪙X」，左侧一行小字写余额。
5. 余额可能不够时，看到「还差约 N · 去充值」，可以去充值，也可以照样发。
6. 出完以后，来源详情里写实扣，这一步已有，不改。

**不做什么**
- 不显示带密钥读到的折后实价（D-1213）。
- 不天天查价。
- 不新增弹窗种类。
- 不在每一行都重复余额。

**已知坑**
- 带参考图的图生视频今天永远估不出价：`publicPriceFor` 一看到 referenceCount 不为 0 就返回 null（`electron/ai/onboarding/vendorPricePreview.ts:82`）。
- 「≥」下限的口径要在实现时逐类核对价目。这是推断，未核。

**真实任务**
1. 0.24.1 用户在 Seedance 2.5 图生视频上看到键上只剩 ↑。审计截图 `canvas-node/zh-light-video-empty-selected.png`。
2. 一个分组里 3 个镜头整组生成。审计截图 `spend-confirm/*-card.png`。
3. 第一次装好、第一次看到价格的新用户。

**指标与量具**
- 主指标：发送前「看得到数或原因」的请求占比。今天图生视频这一类是 0%，目标是 100%。量具：走查脚本 `tests/ux/*send-cost*.walk.mjs` 扩一组原因态。未验证：没有现成的图生视频态。
- 质量指标：约价与实扣的偏差比例。量具：来源详情里「预计 / 实扣」两个数，从 R2 使用数据算。未验证。
- 护栏指标：因为提醒而没发出的比例不升。量具：使用遥测，看「去充值」点击后的发送率。未验证：缺量具。

#### ★1b 连带界面
- 节点样片行（`NodeSampleRow.tsx:254` 用同一个 useSendCost）：跟着显示「≥ / 价未知」。实现时要核样片行的宽度。
- Agent 发起的单节点确认（`generationRunController.ts:511`）：同一张卡，同一套钮上印价。
- 任务中心「重试失败的」（`retryFailedRows.ts:68`）：同一张卡，跟着变。
- 分镜表整组生成（`storyboardRowActions.ts:634`）：同一组行，跟着变。
- 设置 · 模型页（`ModelSettingsWorkspacePages.tsx:442`）：原来是唯一显示 PublicPriceGap 原因的地方。原因改由价目主人统一给，那里改读同一个原因。

#### ★1c 老用户
- 项目、队列、设置都不迁移。
- 升级后，同一个节点的键上多出「≥ / 价未知」；第一次看到价格时见到小卡一次，老用户也算「第一次」，因为口径变了；整组确认第一次出现金额。
- 退回上一版本照常能打开：只新增「看过小卡」这一个本机标记，旧版会忽略它。

### ★2 谁说了算

| 事实 | 唯一主人（文件:符号） | 允许的消费者 |
|---|---|---|
| 单次约价、下限、估不出的原因、价目日期 | `electron/ai/onboarding/vendorPricePreview.ts : publicPriceFor / publicPriceGap`（原因并入返回值） | `spend/useSendCost.ts : sendCostState`、设置模型页 |
| 键上四态（有价 / 下限 / 未知+原因 / 无） | `src/workbench/generationCanvas/spend/useSendCost.ts : sendCostState` | ComposerSendButton、NodeSampleRow |
| 合计（按单位分桶：`subtotals` + `unknownCount` + `includesLowerBound`，没有标量总数） | `electron/shared/contracts/vendorPriceTotals.ts : sumPricesByUnit`（A2.1 起；`planCostEstimate.ts` 已删） | 批量条 `useBatchPlanCost`、令牌 `spendQuote.ts : prepareSpendQuote` / `spendGrant.ts`；整组确认 B 接 |
| 确认框长相 | `spend/SpendConfirmDialog.tsx`（唯一宿主） | 四个调用方（见调用方表） |
| 余额 | `spend/useVendorBalance.ts : useVendorBalance`（60 秒有效期，null 表示未知） | 缺额提醒、确认框余额那一行 |
| 一次性小卡「看过」 | 本机设置里的一个键（先看 `src/workbench/onboarding/OnboardingSpotlight.tsx` 的已看记录能否共用，实现前定） | 价格胶囊 |

同一事实只有一处的保证：渲染层拿不到原料。价格永远连同日期和原因一起从价目主人出来；钮上的数只能由合计形状推出。
door-map：本线只读，没有跑 `scripts/door-map.mjs`（未验证）。上表的家是用 `git grep` 普查出来的。

### ★3 源头无错与单源演进

- **源头无错**
  - `VendorPricePreview` 改成判别联合：`{ kind: 'estimate' | 'upper-bound' | 'output-estimate' | 'lower-bound', credits, asOf } | { kind: 'unknown', reason: 'input-media' | 'token' | 'tiered' | 'auto-param' | 'not-listed', asOf }`。
  - 这样「没日期的价格」「没原因的未知」在类型上写不出来。
  - 悬停文案按 reason 穷举取 key，漏掉一种过不了类型检查。
  - 合计只有 `{known, unknownCount}` 一种形状，未知被加成 0 这件事造不出来。
- **以前定过什么**
  - 10-25 方案一 / 设计系统 §1.8.1：「钱只印一处：界面不印合计；主按钮上不印金额」。
  - 09-26：「卡上不印金额」（`spendConfirm.ts:229,245`、`spendQuoteCard.test.ts:7`）。
  - 这两条都早于 D-1213（价目按日期存一份、能加总价），依据是「官方额度上线前隐藏价格维度」。这个依据已经不在了。
  - 选择：**换做法**。在设计系统 §1.8.1 同一个 commit 里改写为「合计只印一处，在主按钮上」，删掉 09-26 的注释和对应测试断言。
  - 用户拍板后，由实现线改真源。
- **复用**
  - 钮上印价复用已有的 `confirmCredits`（`SpendConfirmDialog.tsx:269-275`）。
  - 胶囊复用 ComposerSendButton 的胶囊。
  - 小卡复用 AnchoredPopover 加 `DesignButton xs`。
- **删掉什么**
  - `readAuthenticatedDiscountedPrice` 和实时问价缓存（D-1213）。
  - `priceUnknown` 那句通用文案。
  - 发送键「确定不够就整颗换掉」的拦截分支，改为提醒。
  - 整组卡 ready 行的「未生成」这个词。
  - 人民币悬停里的汇率日期，挪到单位菜单。

### ★4 全状态

- **空**：节点没有提示词时，键是灰的，原样不动。
- **加载**：读价目快照是本地操作，没有加载态。余额在读的时候不印余额那一行。
- **成功**：
  - 有价时印「约 🪙N」或「🪙N」。
  - 只有下限时印「≥ 🪙N」。
  - 整组确认时，按钮写「生成 N 个 · 约 🪙X」。
- **失败（估不出）**：印「价未知」，悬停按原因说一句，五种原因的文案见图 1a 的边界部分。
- **部分成功**：整组里有估不出的，按钮写「≥ 🪙X」，小字写「K 个估不出，未计入」。
- **全部估不出**：按钮只写数量，小字写「都估不出价，出完按实扣记」。
- **取消中**：确认框点「取消」就关掉，不扣钱，这一态不改。
- **过期**：价目快照超过约定天数时，悬停的日期照实写，例如「按 11 月 30 日价目估」。不藏，也不拦。余额过期按 null 处理，不印。
- **能力不可用**：非 APIMart 供应商今天 `priceRequest` 返回 null，键上什么都不印。下一步是一句悬停：「这家没有公开价目，出完看实扣」。实现线决定是否加这一态（推断）。
- **会被数据撑开的地方**：
  - 金额最大值：4 位数加 1 位小数，图里画了 1,284.5。
  - 中英最长文案：图里画了。
  - 一组最多 12 行，行区滚动 216px。
  - 人民币单位、深色、700 宽都画了。

### 5 中途表

| 状态 | 停 / 关窗 | 断网 | 重启 | 连点 |
|---|---|---|---|---|
| 键上显示价 | 关掉不扣。价是本地算的，下次一样 | 价照常显示（本地快照）；余额读不到就不印 | 一次性小卡的「看过」标记已经存了，不再出现 | 连点 ↑ 走原有的防重 |
| 确认框打开 | 关窗等于取消，不扣 | 余额那一行消失，其他照常 | 卡不恢复，队列没有入队 | 主按钮点一次就关卡，原有行为 |
| 提醒「还差约 N」 | 不扣 | 余额读不到时提醒自己消失 | 同上 | 点「去充值」打开外部页，原有行为 |

花费：以上都不扣。实扣发生在生成完成之后，回执在来源详情里，不改。

### 6 外部数据与失败

- **APIMart 公开价目**（快照按日期存）。偏差：会员有折扣，参考图等另计。
  - 失败时：快照里缺这个模型，显示「价未知 · 价目里还没有这个模型」。
  - 不甩锅给用户的密钥。
- **APIMart 余额接口**（`useVendorBalance`）。失败或过期都按未知处理，不印，不写 0。

### ★7 性能

不适用。新增的只有同一颗胶囊里的文字和一张一次性小卡，没有新的列表、拖动或大规模渲染。确认框行数上限沿用 13.5rem 滚动。

### 8 真实条件

- 英文界面、深色、700 宽、最长文案：只在图上画了。
- Windows、真付费、键盘全程：未验证，由实现线验收。

### ★9 验收与回滚

**验收**（另一条线，照 `map.md` 第 1 组逐行核对）
- 中英 × 光暗的截图，覆盖六种状态：有价、下限、五种未知原因、余额可能不够、整组的四种合计形状、第一次小卡。
- 反例：
  - 把 `reason` 删掉一种，类型检查必须红。
  - 余额 null 时确认框里不能出现「0」。
  - 部分估不出时按钮必须是「≥」，不能是「约」。
- 付费：图生视频小批量跑一次，核对「≥ 下限」不高于实扣。协调来跑，走三阶梯。

**回滚**：revert 实现的那个 PR。价目快照的数据文件是新增的，单独 revert 不影响旧版。

**调用方表**

| 文件:行 | 用途 | 改后行为变不变 |
|---|---|---|
| `src/workbench/generationCanvas/spend/useSendCost.ts:59,68` | sendCostState 算键上态 | 变：多出 lower-bound，unknown 带原因 |
| `src/workbench/generationCanvas/nodes/NodeGenerationComposer.tsx:193` | 节点浮框发送键 | 变：显示「≥ / 价未知」 |
| `src/workbench/generationCanvas/nodes/sampleRow/NodeSampleRow.tsx:254` | 样片行的价 | 变：同一套态，要核宽度 |
| `src/workbench/generationCanvas/nodes/NodeGenerationComposer.tsx:194` | 缺额态 useSendCostLowBalance | 变：从拦改为提醒，↑ 照样能点 |
| `src/workbench/generationCanvas/nodes/ComposerSendButton.tsx:197-233` | 缺额分支渲染 | 变：不再替换发送键 |
| `electron/ai/onboarding/vendorPricePreview.ts:238` | readAuthenticatedDiscountedPrice | 删 |
| `electron/ai/onboarding/vendorPricePreview.ts:245-246` | publicPriceFor / publicPriceGap 汇总 | 变：带参考的视频返回下限，原因并进返回值 |
| `src/workbench/generationCanvas/spend/useSendCost.ts:73,84` | sendCostDescription 悬停 | 变：按原因，带价目日期 |
| `src/workbench/generationCanvas/components/batchPlanPreview.ts:155` | 整组 / 批量确认 | 变：传合计和余额 |
| `src/workbench/generationCanvas/runner/generationRunController.ts:511` | 单节点（Agent 发起 / 出高清） | 变：单节点卡也印约价（已经有 confirmCredits 这条路） |
| `src/workbench/taskCenter/retryFailedRows.ts:68` | 任务中心重试失败 | 变：同上 |
| `src/workbench/generationCanvas/components/groupGenerate.ts:58` | 行尾 aside（ASIDE_KEY） | 变：ready 不印词，改印价；其他原因的词照留 |
| `src/workbench/creation/storyboard/exec/storyboardRowActions.ts:634` | 分镜整组行 | 跟着变 |
| `src/workbench/shared/PlanRows.tsx:18`（用在 `SpendConfirmDialog.tsx:193`、`AgentPanelV4SlotShell.tsx:318`） | 行组件 | 不变：aside 由调用方给，Agent 面板不受影响 |
| `src/workbench/generationCanvas/spend/SpendConfirmDialog.tsx:269-275` | 钮上印 confirmCredits | 不变：整组复用这条路 |
| `src/workbench/generationCanvas/spend/useVendorBalance.ts:81` | 余额 | 不变：多一个消费者（确认框） |

### A2.1 · 令牌金额、Agent 卡、批量条读同一个主人（2026-12-15）

- **★1**：创作者在 Agent 卡上看到的每镜价、批量条上的「预计处理量」，和发送键对同一份请求印的字逐字一样；扣令牌时核的也是这个价。没有官方价目的连接（中转、Kie 等），用户在目录里填的价照样三处都有数。
- **★2**：唯一主人 `electron/ai/onboarding/vendorPricePreview.ts : quoteFinalRequest`，分三步：① `vendorPriceRequest.ts : priceModelOf` 查身份（与执行同一个 `selectExecutableModel`），② `selectPriceRequest` 定参数（与真发同源），③ 只有官方价目一支渲染报文。本地 ComfyUI 在主人里答 `VendorPriceLocal`（已知 0）。消费者：发送键、Agent 卡（经同一条 IPC）、批量条、`spendQuote.ts : quoteSpendLine`（令牌）、`productionRun/shotPricing.ts : ledgerShotPriceOf`（封印账本桥，A2.2 分桶）。
- **★3**：渲染层不再有算式（`estimateNodePrice` 删）；令牌金额带单位，美元不拿点数抵、A 家点数不拿 B 家抵；印价函数只收 `VendorPriceQuote`，本机跑的 0 在类型上印不出来；令牌只认 `kind: "local"` 跳过，用户填 0 仍要令牌。复盘 `docs/engineering/direction-checks/2026-12-15-price-single-owner.md`「第二轮」一节。
- **★4**：
  - 单一单位：照发送键印。
  - 多单位：各单位小计用「 + 」连，美元在前，点数按供应商显示名排。
  - 有估不出或下限：最前面加「≥」，小字「K 个估不出，未计入」。
  - 全部估不出 / 全是本机跑：条上「处理量待确认」（和以前同一句）。
  - 草稿参数没选全：照印用户基价，悬停「参数未选全，按已选参数估」。
  - 整组确认不动（B 改）。
  - 卡开着时在节点上改参数：重问价期间整组旧价先留着（最多 300ms，和发送键同一条暂留规则），逐镜明细不先消失、展开的不被收起。
- **★7**：卡和批量条每次换参数都要按镜数发 N 次 IPC 问价（N ≤ 40），还要多订一份画布节点，换参数时会重投影一次。同机先 base 后 HEAD 背靠背测 `spend-rows-expand-hover-40`：中位 44 → 43.6ms，p95 47.6 → 50.9ms，预算 100，没变差。`spend-card-node-edit-refresh` 在 base 和 HEAD 上都只有预热那一次量得到（45.5 / 40.0ms，预算 100），第 1–5 次都是 no-data，所以「卡开着改参数」这条路没有 5 次的数。原因是推断、未核实：场景每次换一镜改 `size`，第一次改完后它就不再是几镜共有的参数，卡上那一行只印共有参数，之后不再换字，场景等不到变化。这个场景 10-25 量出过 5 次基线（22.7 / 23），可见 base 之前有别的改动让它失效，不是本 PR 引入的。已报协调另修。
- **★9**：反例每条改坏变红、还原变绿（三面一致、混合单位、估不出照发、删原因类型红、同源 `===`、查身份不绑映射、agnes `seconds`、gemini-nano-banana-3、ComfyUI 整组未知数 0、别名身份、卡上逐镜 = 发送键逐字、本机 0 ≠ 用户填 0、改参数时整组旧价暂留）；全目录对拍 0 不一致；APIMart 396,600 组合 base 与 HEAD 逐行相同；表外 5 处改前改后逐值锁在 `electron/spendQuoteSites.test.ts`。回滚：revert A2.1 PR。

### 1d · #1923 失败小字（协调可定，5 格）

- **★1**：设置等四处写失败了，不再静默，这一点 #1923 已经做到。还差两件：说明要贴在出错的那个控件下面；四处要是同一个件。
  - 真实任务：AI 策略开关写盘失败（`automation-failure` 截图）。
  - 老用户：不适用，只在失败时出现。
- **★2**：`src/design/status.tsx` 新增 `InlineFailureNote`，作为唯一的长相。调用方是 `SettingsDialog.tsx:240`、`ScreenshotHotkeySection.tsx:113`、`PromptPreviewOverlay.tsx:173`、`BrowserAssetPopoverView.tsx:244`。
- **★3**：四处手抄同一串 className，改成只经这一个件。门岗兜底：在 `check:controls` 一类规则里，认出手写 `text-nomi-danger-ink` 的 `<p>` 或 `<div>` 就报红。这是事后扫描；不能从源头消灭的理由是 className 字符串在类型上拦不住。
  - 设置里 AI 策略那条，要从弹窗内容顶部挪到出错的开关行下面，失败消息要带上是哪一项。
- **★4**：
  - 成功：不出现。
  - 失败：出现在出错控件下面，写「没保存上，已改回原样，请再试一次」。
  - 再次成功：消失。
  - 最长英文：照四处现有的文案。
- **★9**：用 #1923 线的四张中英截图重拍，对照位置。回滚就 revert。

---
