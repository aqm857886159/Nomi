# 发送前粗估 · #1924 issuecomment-7871575923 · 0.26 阻断项

> 📋 方案待拍板 · 状态由 docs-autosync 自动登记，作者请按实修改

实现线 feat/rough-price-estimate，起点 939355738。第三轮按 #7873842300 要求默认请求零缺价。四类全卡，盲审前仅本地提交。

### 功能分类
- [x] 花钱
- [x] 新界面 / 改交互
- [x] 数据格式
- [x] 新增功能 / 性能

## ★0 先查别人

- [官方单模型价目](https://api.apimart.ai/api/pricing/model?model=seedance-2-5-flash) · 同一响应按单位区分分辨率、预扣与 token 表，最贴近这次出片决策。核对协调线提供的 29 份成功响应，确认只取输出档，排除按百万 token 结算的费率。
- [音画矩阵](https://api.apimart.ai/api/pricing/model?model=veo3.1-quality-official) · 矩阵比平铺音频档更完整，改为按清晰度展开 video 和 audio，保留有声选项。
- [固定预扣](https://api.apimart.ai/api/pricing/model?model=MiniMax-H3-Context-IR) · 分类为视频但计费为 tiered_token，固定预扣只给模型价，缺少秒价证明。按次作为参考，避免重复乘时长。另三条 token 视频有 per_second 声明，十二条分档视频同样按秒。图片按张取付费档或预扣。
- `electron/productionRun/shotPricing.ts:45` · 旧决策保留未知名额，确认粗估也按未知走授权。此次只使用随任务交付的响应和仓内实现，未重新联网取数。

出口：不涉及：没有新增拒绝、等待或确认。原有确认和重新询价照常可用。

## ★1 用户任务

当我在画布选模型时，我想比较自动参数、带参考图和视频档位的大致成本，再决定发哪一版。选模型 → 填提示词 → 改清晰度或加素材 → 看 ≈ → 切单位、悬停查依据 → 自主决定是否发送。真实任务待验：自动比例出图、参考视频做短片、启用加速的点数模型。输入附加费用、最终 token 用量和会员折扣未知，不能承诺结算金额。
- `priceSnapshotCoverage.test.ts` 要求快照覆盖的内置图片和视频默认请求 100% 返回有限正价，同时逐行检查快照。
- 质量：六类依据中英、三单位标记覆盖率 100%，`sendCostFormat.test.ts`。护栏：粗估进入金额桶、缺额或确认按钮的比例 0%，由 totals、parity、useSendCost 与 lowBalance 测试量。

### ★1b 连带界面

发送键、样片行和设置页展示带日期的依据。Agent 确认卡、批量条、二次确认和账本保留未知处理。完成回执、通知与任务列表只看运行事实。

### ★1c 老用户

项目、模型、自填价、单位偏好和历史回执无迁移。新增快照字段可省略，旧行缺费率仍未知。升降级不改项目文件。

## ★2 主人与调用方核账

`spend.price-estimate-keys` 仍由 `vendorPriceRequest.ts` 识别最终请求。快照只在主进程 `vendorPricePreview.ts` 定价，原生金额与转换日期同源。授权沿用令牌与目录两条已有契约。以下按 git grep 逐层追踪，门表脚本待解锁复核。

|入口 / 消费方|粗估的处理与反例|
|---|---|
|refresh-price-snapshot → normalizeApimartModel → parsePriceSnapshot|仅覆盖适配器负责的供应商。无正价、坏默认档或 token 单价不得冒充输出单价。|
|quoteFinalRequest / quoteReferenceSpec → priceFromSnapshot|同一快照计算。自填优先、本地零、非官方连接和真缺行保持原语义。数量损坏不得默认为一。|
|onboardingIpc → preload → onboardingBridgeTypes → useNodePricePreview / readPricePreviewOnce|只传判别联合和已有请求身份，挂起、过期及卸载沿用原处理。|
|spendQuote.quoteSpendLine / prepareSpendQuote / takeSpendQuote|逐行保存身份，金额只从 sumPricesByUnit 取，不把可显示数字当预算。|
|vendorPriceTotals.priceBucketAmount / sumPricesByUnit|返回 null，unknownCount 加一，保留 itemCount，不进原生或转换小计，不立下限。|
|spendGrant.mintSpendGrant / remainingOf / assertAndConsumeQuotedSpend|铸造、复核、重铸和消费共用分桶。只占 unknownRemaining 一个名额，不能抵扣美元或点数，名额用完仍须再确认。|
|tasks/taskSpend / modelOnboarding/tryModel|只有 local 跳过令牌。试跑引用同一小计，粗估无豁免。|
|appIntegration → ledgerShotPriceOf|目录以外记 known false，粗估显式拒绝，local 仍为已知零。|
|liveGenerationRuntime → resolveCatalogShotPrice → productionGenerationAuthorization|规划、Agent、MCP 与 Run 信封只读目录，未填则 maximum null、unknownJobCount 加一，实际额度和账本不引用粗估。|
|useBatchPlanCost → BatchPlanOverlay → priceTotalsText|只画原生小计，混合时标下限和未计入个数，全未知不印零。|
|agentPanelSpendCard → printableQuote|逐镜不印粗估，确认不接收粗估金额。|
|NodeGenerationComposer / NodeSampleRow → useSendCost / useSampleFinalCost|rough 单独渲染，积分、人民币、美元及菜单、读屏都有 ≈ 和依据，SendCost.quote 缺席。|
|useSendCostLowBalance → resolveSendCostLowBalance / useVendorBalance|只收 VendorPriceQuote，越界传入也拒绝。余额、密钥配额、缺额与充值引导不受粗估影响。|
|generationRunController → sampleFinalCredits → SpendConfirmDialog|只认 quote，粗估返回 undefined，二次确认主钮只写动作。|
|modelSettingsUsage.readModelUnitPrices → ModelSettingsWorkspacePages|参考规格显式显示 ≈ 和依据，summarizeModelUsage 只读完成事件，历史花费不混入。|

## ★3 源头无错与单源演进

旧合同 `2026-12-19-price-snapshot-gaps` 保留同一计费身份与真实下限。原键普查只查是否分类，漏了有价却无法展示的整类请求。沿用 unknown 会丢掉参考依据，扩大 VendorPriceQuote 又会污染金额消费者。选择独立 VendorPriceRough 和闭合四支金额，类型上不允许传给正式印价和缺额入口。移除有依据就直接判未知的分支，缺依据仍明说。默认请求普查不设豁免。
合并关注 M3a 的 Seedance 快照行，保持每模型一行。I-m2-price 共改 sendCostFormat.ts、generationCommon.ts，合并后复核原单位规则和精确词典。

### 二轮复审 43c26800

这一整块：创作者在发送前要能比较标准和有声视频、普通图和高分辨率图的费用。正数覆盖率无法识别高估，验收还要逐档核对金额和单位。
归谁：electron/catalog/priceSnapshotNormalize.ts:38 选默认档，electron/ai/onboarding/vendorPriceRequest.ts:294 读取请求，electron/ai/onboarding/vendorPricePreview.ts:141 按档计价并传递按次标记。
我们哪里绕开了它：快照按字母序把标准视频选成 4K，图片通配预扣遮住了明确的尺寸档。缺映射时重新拼询价，丢失模式、声音、参考图和样片号。设置页按媒体类别猜单位。

仅修快照会在刷新后复发，撤掉粗估又失去可比较的价格。保留 `send-cost-public-estimate`，统一请求字段解析和输出档选择。通用金额库无法判断哪些供应商字段代表基础档。2026-12-30 复查请求构造器能否直接提供相同投影，能替代时移除适配。用 29 行价目比对默认档和金额，验证标准无声与有声分别为每秒 0.0672 和 0.1008 美元，样片转成片保持未知，任一不符就重开。

## ★4 全状态

空、非官方、本地或忙时保留原按钮。加载按原期限暂留，超时撤下旧数。成功印原报价或 ≈ 粗估。部分有价只合计可信部分。失败或无依据显示原因，可改参数或查看设置。取消中不生成新预览。快照显示核对日期，发布时沿用时效检查。能力不可用可切换已接入模型或在设置重新读取。最长英文依据留在悬停，极小值保留有效数字，长标签与大金额待最小窗口复核。复用 ModelSurfaces 的 cost.send-pill、cost.hover 和设置参考行，无新布局或新画板。

## ★5 中途表

表中「预览」均只读本地，不触发供应商调用，无交易回执。「原流程」指授权后任务由原调度器跟踪，实际计费以完成回执为准。

|状态|停止|关窗|断网|重启|连点|
|---|---|---|---|---|---|
|等价|隐藏预览|卸载预览|本地预览|重读预览|仅最新预览|
|有价 / 未知|撤下预览|卸载预览|保留本地预览|重算预览|只切预览单位|
|确认 / 已发送|原流程取消|原流程跟踪|原流程待核|原流程恢复|原流程令牌限次|

## ★6 外部数据与失败

★0 的官方响应仅由刷新时归一，快照读取坏行整份拒绝。2026-12-20 北京时间取得的子集不刷新其他行的核对日。自动比例没有同名价档，取 1:1、1K、medium 作为参照（gptImage25.ts:69、gptImage26.ts:34）。视频缺时长按五秒，未知参考附加费只算输出。未列出的最终型号不套相近型号的价格。用户目录、请求模板与媒体输入仍由原入口校验。

### 第三轮方向复盘与零缺口普查 · #7873842300

全图见本卡 ★2，计价链路在交接处表外。以下金额来自协调线提供的 2026-12-20 官方响应，未重新联网。

**0. 根因**　刷新和询价未完整保留每个操作的计费身份与单位，旧普查又允许三条默认请求缺价。

**1. 按官方计费方式归类**

|官方价目|遗漏原因及验收金额|
|---|---|
|[清晰度与时长组合档](https://api.apimart.ai/api/pricing/model?model=Omni-Flash-Ext)|归一漏掉按次表，线上名缺少映射。16 档均只供粗估。默认 720p 六秒为 0.30 美元，1080p 八秒为 0.35 美元，4K 十秒为 0.90 美元。|
|[快速档](https://api.apimart.ai/api/pricing/model?model=veo3.1-fast) 和 [高质档](https://api.apimart.ai/api/pricing/model?model=veo3.1-quality)|总表可能漏掉独立变体，刷新时合并去重。请求不传时长，渠道固定八秒。720p 下分别为 0.60 和 4.50 美元。|
|[再生成](https://metaso.cn/api/h3/prices)|报文沿用父型号，操作单独计价。2K 每秒 6.8 点，最多 15 秒，输入图前五张免费，之后每张 4.37 点。未给时长按五秒粗估 34 点。仅该行核对日为 2026-12-20，整家仍为 2026-12-15。|

**2. 复发机制**　⑩ 要求按选中的操作、变体、清晰度和时长取价。只看请求体里的型号会把再生成误当普通生成，来源任务号还可能被误判为未计费的开关。

**3. 预测与复查**　只补快照，下次刷新可能丢失组合档或变体。只放行父型号，五秒会误算成 85 点。2026-12-30 用归一、真实目录询价和 20 例本地计价测试复查，任一偏差即重开。

**4. 验收依据**　按裁定和上表金额独立写断言。美元快照有 122 行，其中 17 行按 token 计价、13 行按档计价。积分快照有 8 行。普查至少覆盖 69 个内置默认请求，另查高质变体。`expect(unknown).toEqual([])` 要求零缺口。空结果、本地零价、非有限值和非正数也会失败。默认请求复核见下。

**5. 归属**　`send-cost-public-estimate` 复用 ★2 的统一请求投影和快照计价。旧 `priceSnapshotCoverage.test.ts` 允许缺价绕过正数检查。通用金额库无法从渠道档案判断变体、固定时长或再生成身份。

**6. 选择**　仅补行无法保证刷新后仍有价，删入口会让创作者失去选择。保留所有入口，补齐归一、别名与独立计价身份，删去缺价豁免。新默认请求缺少可靠依据时阻断交付。

**7. 创作者的取舍**　默认请求都有价格可比较，粗估仍只供展示。显式请求未列出的再生成输出档仍返回未知。老项目无需迁移。

### 默认报价复核 · #7877519310、#7877768121、#7878268955

这一整块：创作者选择模型时要分清对应参数的报价和仅供参考的金额。默认参数普查逐行核对报价类型，保留零缺价要求。图片悬停不得出现视频秒数。
归谁：electron/catalog/priceSnapshotNormalize.ts:136 保留基础档和供应商默认值，electron/ai/onboarding/vendorPriceRequest.ts:309 读取实际请求，electron/ai/onboarding/vendorPricePreview.ts:141 查表。两个悬停入口共用 sendCostRoughDescription。
我们哪里绕开了它：只检查键已分类、结果为正数，线上名和价目名不同就降为粗估。修前 61 条里 30 条不是 estimate，包含 Seedream 4.5 和 FLUX 3。按表补猜测值会误导授权，去掉粗估会使 token 行无法比较。

保留 `send-cost-public-estimate` 的真实请求投影，按官方单模型接口核对计价身份，优先同名行。普查中逐条登记按 token 结算或缺完整报价的依据，核实计费类型，发现登记过期也报错。自动比例由上游选择，不能把 1:1 当成实际尺寸。2026-12-30 用同一普查复核，预期未登记的非正式报价和缺价均为零。如官方返回自动比例的确定单价，移除相应例外。

2026-12-20 本轮本机定向验证覆盖 22 个 Vitest 文件，共 358 条通过。普查 61 个 APIMart 默认请求，45 个按单价报价，8 个按 token 结算，8 个缺少完整报价，零缺价。Seedream 4.5 与 FLUX 3 分别印 0.26 和 0.48 积分。Sunburst 自动比例只给参考值，1K 中等质量下 1:1 和 16:9 的公开输出价分别是 0.034776 和 0.022176 美元。未跑构建、真窗和付费请求。

### 图生视频的参考图与计费选项 · #7873909836、#7874001730

创作者把同一张图从参考图改成首帧时，张数应保持一致。旧普查漏掉 `image_to_video`，询价又绕开分类器，直接把帧当作音视频。沿用 `spend.price-estimate-keys` 的唯一分类器，删除单独放行分支，保留已有快照计价规则。按型号逐一补丁会让相同输入产生不同张数，全部降为粗估又会丢掉可靠下限。

这一整块：沿用上节方向复盘和 ★2 链路，`send-cost-public-estimate` 要让预览里的参考素材与实际提交一致（⑩）。
归谁：electron/ai/onboarding/vendorPriceRequest.ts:105 统一分类，electron/ai/onboarding/vendorPriceRequest.ts:309 解析最终报文，electron/ai/onboarding/vendorPricePreview.ts:141 按行计价。
我们哪里绕开了它：5bfa360e6 的 electron/ai/onboarding/vendorPriceRequest.ts:303 额外放行媒体键，键普查与询价结果因此不一致。已有目录构造器能确定发了什么，无法决定参考是否改变计费档。2026-12-30 复查，若目录能逐键声明计费语义并覆盖下表全部组合，就改读声明并删除重复键表。

**30 行参考图统一处理**　评审列出的 30 行共用 `priceQueryFromFinalRequest`。按本分支模板重数，22 条映射含这三种键，共 32 处，首帧 14、尾帧 9、角色图 9。首尾帧非空字符串各计一张，缺省、空串或 null 计零。角色图按数组长度计，缺省或 null 计零。形状错误返回 `not-listed`。17 条模板同时声明 `image_urls`，档案按方式择一投影。没有模板同时声明 `images` 或 `content`。最终报文若包含多组图片，按实发张数相加。只有音视频参考设置 `hasVideoInput`。

`priceFromSnapshot` 直接消费 `referenceCount`。按单位计费的视频有 `inputImagePricing` 时按免费张数和超额单价计费。缺完整图价时，无输入档或 `imageRefKeepsTier` 成立可报输出下限。存在输入档且无法保证图片不换档时，只粗估输出。图片行沿用 `inputImageRate` 判断下限。未定价选项、按 token 结算和自动参数的粗估依据优先于媒体依据。

**14 对计费事实**　按 #7874001730 提供的计费原文和分类登记，未重新联网。以模板对应的线上型号为准，样片与普通行共用一次判定。表中同价只允许忽略该键，实际素材仍须计价。另 11 对保留 `unquotable`，有依据时显示 ≈。按单位计费的图生视频用 `assumedOptions` 标记，分档和 token 行仍走自己的粗估档。未知键、未核审核费和未投影的样片不因此放行。

|目录行或线上计费行|模板键|依据|分类|
|---|---|---|---|
|`wan3.0-video`|`generation_type`|[计费说明](https://docs.apimart.ai/en/api-reference/videos/wan3.0-video/generation.md)明确按时长和清晰度计费|`ignored`|
|`wan3.0-video-prime`|`generation_type`|同页明确两档参数相同，各取自己的秒价|`ignored`|
|`magi-2`|`omni_reference_task_type`|[计费说明](https://docs.apimart.ai/en/api-reference/videos/magi-2/generation.md)明确三种模式同秒价|`ignored`|
|`veo3.1-fast` 及其变体|`generation_type`|未明确帧与参考模式同价|`unquotable`|
|`Omni-Flash-Ext` 对应的线上行|`generation_type`|未明确同价，按次档只供参考|`unquotable`|
|`happywan`|`generation_type`|未明确同价|`unquotable`|
|`happywan-prime`|`generation_type`|未明确同价|`unquotable`|
|`kling-v4-flash`|`audio_setting`|原声需带参考视频，未明确声音来源是否改价|`unquotable`|
|`seedance-2.5`（含样片）|`omni_reference_task_type`|编辑、续写涉及计费秒数或输入档|`unquotable`|
|`happywan`|`omni_reference_task_type`|参考、编辑或续写会影响计费|`unquotable`|
|`happywan-prime`|`omni_reference_task_type`|参考、编辑或续写会影响计费|`unquotable`|
|`kling-v4-flash`|`omni_reference_task_type`|编辑、续写涉及计费秒数或输入档|`unquotable`|
|[1.2 标准通道](../../electron/catalog/apimartVideos.ts#L417)|`omni_reference_task_type`|参考模式影响计费，沿用 token 粗估|`unquotable`|
|[1.2 扩展通道](../../electron/catalog/apimartVideos.ts#L422)|`omni_reference_task_type`|参考模式影响计费，仅作粗估|`unquotable`|

**Mac2 三项裁定 · #7874001730**

1. 已补 `veo3.1-fast`、`veo3.1-quality`、`Omni-Flash-Ext`、`metaso/MiniMax-H3-Regeneration`。默认请求缺价基线为零，保留 `expect(unknown).toEqual([])`。
2. `happywan-prime` 的说明与[单模型 API](https://api.apimart.ai/api/pricing/model?model=happywan-prime)冲突时，采用 API 的 `hasInputTier: true`，不保证纯图片参考仍在输出档。
3. `wan3.0-video` 与 `wan3.0-video-prime` 带视频参考时保留 `rough("input-media-assumed")`。发送授权占未知名额，预算按未知处理，不计入金额小计。

**静态验收**　从 `seedBuiltins.ts` 追至 `apimartVideos.ts`，展开共用模板、对象展开项及固定的 `model` 和 `prompt`。33 条图生视频映射共 297 个键次、27 种键。修前 8 种键共 69 处未分类。修后查询 200、忽略 75、不可正式报价 22、未分类 0。14 对中同价 3 对、未明确 5 对、影响计费 6 对。2026-12-30 复查 `vendorPriceKeyCensus` 和 `vendorPriceRequest`，若新键漏登、参考图误判或粗估进入预算即重开。运行验证待解锁。

## ★7 性能

点击选中、改参数、切单位和悬停复用已有 IPC 和本地格式化，无新网络、定时器或每次全表扫描。100 个节点、50 条边的 `canvas-select-composer-empty-100` 历史中位 32 ms、p95 35.6 ms（94724f860）。预算中位 ≤100 ms、p95 ≤150 ms、超过 50 ms 长任务零次。复跑 `pnpm run perf:scenarios -- --id canvas-select-composer-empty-100`，本次未测，超预算不合。

## ★8 真实条件

前两轮核对了 29 份响应与仓内消费点。第三轮按提供的四份官方价目静态核对新增行，逐字节比对原有七条积分价目，保留所有旧行和核对日期。执行锁期间未运行预检、测试、编译、构建或走查。Windows、双语、最小窗口、真规模、干净安装、键盘、真实发送与付费均未验证。

## ★9 验收与回滚

盲审线按下表在专用工作树先离线验证，再核中英真窗口、免费演练与标记 `official-tier`。付费抽检另按协调线额度执行。硬门 ⑩ / ⑪ / ⑫、独立验收报告、运行和截图证据均待补，未合入。异常时整体 revert 本提交，无数据迁移。

|验收与反例|预期|证据 / 状态|
|---|---|---|
|不做、全拦或删掉任一默认请求所需的计价行|普查失败，正常默认请求有有限正数|priceSnapshotCoverage，定向测试通过|
|百万 token 混入秒表、空表、非正数、坏默认档、损坏数量|拒绝错误数据且保留有效档|priceSnapshotNormalize、vendorPricePreview，定向测试通过|
|显式尺寸、图层上限、真实下限、目录、本地、转发连接|原结果和单位不变|vendorPricePreview、pricePreviewMatchesSubmittedWire，定向测试通过|
|六种粗估含自动、媒体、布尔开关、预扣，混合原生单位|依据、日期正确，三单位均有 ≈|metaso、sendCostFormat，定向测试通过|
|用粗估抵金额、重复花未知名额、伪造粗估进缺额、确认或账本|无金额、二次消费重确认、无充值提示|vendorPriceTotals、spendUnknownPriceParity、useSendCost、sendCostLowBalance，定向测试通过|

预测 2026-12-30 复查默认缺口为零、资金路径零误用。任一未达重开，先修归一或共用消费边界。
