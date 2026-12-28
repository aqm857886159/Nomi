# 方向检查｜自接模型的多参考输入

**这一处的全图在哪**　`docs/engineering/seams.json:5–16` 的 `archetype-panel-request`，见 `docs/plan/2026-11-15-archetype-single-entry.md`。行号按 `1f08582a76`。

**先锁结果**　陌生视频行，手工登记一个「多参考」方式（`character`、`image_to_video`），图 0–3、视频 0–1，默认数组键。保留单图映射 `NEWAPI_VIDEO_CREATE_OP`。用不同地址 A、B、C、D 和 V、W，固定素材与映射，只换脚本范围。要求「所有模式」和指定方式都把 AB、AV、ABCV 原序交给脚本。撤掉脚本后，单图模板必须拒绝 AB、AV。

### 0. 一句话根因

界面承诺「所有模式」，发布时却排除了有显式声明的通用脚本，执行时又按模型类别选默认任务，结果是槽位都在，图生视频仍落进单图模板。

### 1. 归类表

| 提交或现象 | 直接原因 | 类 |
|---|---|---|
| `95cb7c875c` 中转型号错位 | 目录从模板猜型号归属，发送读操作声明，后来统一读同一谓词 | 一次选择有两个判据 |
| `43bc5eb11f` 脚本被旧模板误拒 | 末道检查已按实际路线移走旧 body，前面仍传原 body | 选路结果只用了一半 |
| `ec1aa50004` → `3319937f07` 变体限制 | 显式方式受限后，缺方式记录、只带固定参数的入口仍能绕过 | 入口不同就丢身份 |
| 本次多参考被拒 | 已登记的通用脚本没接手，模板只读 `image_url` | 发布、执行各猜一次范围 |

### 2. 为什么这一类会一直出现

- **登记和试跑**　`src/i18n/locales/onboardingProviders.ts:1236–1239,2641–2645` 明示范围。`ModelCapabilityEditor.tsx:111–121` 存声明，`src/ui/onboarding/customCallScriptModes.ts:103–105` 分开存通用和方式脚本。`electron/catalog/catalogStore.ts:524–553` 合并两份。试跑 `customCallIpc.ts:73–84` 直接执行，没验正式选路。最早漏在登记后的联测。
- **发布与派发**　`electron/shared/modelPublication.ts:95–139` 不凭显式声明下的通用脚本发布，有映射才可能列出。画布 `catalogTaskActions.ts:126–185,264–283` 带着方式和素材发送。`electron/runtime.ts:307–335` 选映射、解析脚本、补参数、检查再派发。`customCallMode.ts:72–101` 验明方式后又限视频通用脚本只接文生视频。图生视频于是走 `newapiTransport.ts:218–229`，`taskParamsReferences.ts:11–23` 只取首图，`taskParamsGuard.ts:176–185` 正确拦下遗漏。
- **容量和送达**　画布 `archetypeMeta.ts:815` 已截到上限。`electron/catalog/taskParams.ts:201–213,354,507–545` 无 body 提前返回，有 body 按模板键投影，脚本输入标为不可见。应在截取前判超量。⑪ 比对登记槽与可选量，⑩ 逐项比对输入与接收端，⑫ 记录点生成后实际调用哪条路、几次、为何拒绝。

### 3. 不改结构的话，接下来会冒出什么

| 可复验预测 | 已有零网络样本的观察 |
|---|---|
| 仅换脚本范围就会改变结果 | 声明序列化后读回仍为 0–3、0–1。通用脚本走 `mapping-body`，A 通过，AB、AV 在槽内分别为 2+0、1+1，均报 `reference-unsendable`。只换指定方式脚本，AB、AV、ABCV 均走 `script`，数组完整 |
| 删掉旧映射会暴露发布缺口 | 无映射时通用脚本的发布列表为空，指定脚本发布图生视频。换文生视频后，通用脚本单独仍未发布，有映射时执行却能命中脚本 |
| 只改选路仍会丢超量素材 | 指定脚本下 ABCD、AVW 分别只落 3+0、1+1，完整性均为假。空输入即使两个最小值都为零，图生视频仍报 `reference-missing`（`taskParamsGuard.ts:188–193`） |

### 4. 靶子独立性检查

独立按创作者给定的数组判分。既有离线样本的双图断言期望完整为 true，实际为 undefined，原因是派发前已拒绝。样本止于生产函数组装的参数，未跑真实目录落盘、完整窗口或网络。`electron/shared/modelPublication.test.ts:319–324` 明定有效声明加通用脚本不发布，修对后这条会红，应改成正例。保留 `customCallMode.test.ts:63–76,173` 的旧模型和无效声明保护。

### 5. 这一整块归谁（P0）

这一整块：哪些已登记的生成方式可交给哪个脚本，各自收哪些素材。
归谁：electron/shared/capabilityModeManifest.ts:67–83,114–125 认有效声明和方式身份，electron/shared/modelArchetypes/entry.ts:336–341 取档案，electron/shared/generationLowering/declarationForMode.ts:52–76 编译槽、键和上限。
我们哪里绕开了它：electron/shared/modelPublication.ts:101 与 electron/catalog/customCallMode.ts:99 各判通用脚本范围，electron/runtime.ts:327 仍用旧模板投影，至第 332 行才切换到实际派发体。

**成熟实现对照**　复用 `docs/engineering/direction-checks/2026-11-08-generation-request-chain.md:87–91` 和 `docs/research/2026-08-24-video-capability-shared-layer.md:43–45`。L1 [JSON Schema 2020-12](https://json-schema.org/draft/2020-12/json-schema-validation) 用数组上下界表达数量。L2 [MiniMax H3 工作流](https://github.com/TheTerrasque/minimax-h3-frontend/blob/main/resources/COMFYUI_API_GUIDE.md) 按工作流列素材输入。L3 [ComfyUI 蓝图源码](https://github.com/Comfy-Org/ComfyUI/blob/master/blueprints/First-Last-Frame%20to%20Video.json) 给不同角色各自的输入端。沿用现有槽绑定。通用校验器无法替 Nomi 决定脚本范围或识别同一输入的多种表示。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 复发点 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 见脚本字段就跳过末道检查 | 少一次检查 | 实际仍走模板 | 漏素材也会扣费 | 否 |
| 换一种做法 | 本次在共享方式清单旁统一解析脚本范围，发布逐方式问、发送按已验方式问。专用优先，通用覆盖有效显式声明的方式，脚本输入按该方式槽核量 | 需同步改旧预期 | 漏传方式时仍可能错选，须测默认与显式两路 | 勿把同任务的其他方式一起放开 | **是** |
| 删掉 | 只删脚本路的旧模板参考投影，保留脚本、声明和映射，无迁移 | 改动小 | 选路仍错 | 无模板仍漏上限 | 单做不足 |

**最小改动与影响**　保留未声明旧模型的默认任务限制、错误身份拒绝、发布掩码、分层限制和模板可达性。仅已验声明且脚本接手时按槽最小值判断必填，标准键和画布投影不重复计数。超量复用 `referenceReachability.ts:171`，在 `customCallDispatch.ts:90–105` 本地化和消费授权前拒绝。核对画布 `useChannelCreateBody.ts:73–98` 与清单 `modelCatalogListing.ts:145–159` 不再用旧模板遮住脚本槽。Run 和询价仍按映射。型号保留 `modelNameSource.ts:22–30`、`wireModelIdentity.ts:119–141` 的操作声明判据，经 `taskParams.ts:401–411,452–454` 最后写入，`customCallRunner.ts:329–341` 同取。自接行别名优先，内置变体照旧，无需改型号、存盘或授权。

### 7. 用户要权衡的核心

创作者只填一次能放多少素材，范围内全部送齐，超过时先说清最多几张或几段，确实带不全的通道仍在扣费前停下。

## 特征测试清单（动结构前先锁住）

逃逸账本 `FB-20261226-custom-mode-references` 按下方原计划补了矩阵，实际结账检查是 `electron/runtime.referenceSelection.test.ts`。测试从登记行读回声明，逐项核对合法组合的出站顺序与次数，并检查画布和直调超限时均未发出请求。

- 已有 `electron/catalog/customCapabilityContractUpsert.test.ts:60`、`electron/catalog/customCallMode.test.ts:87`、`electron/runtime.customCall.test.ts:127,138` 分测保存、方式、缺图和旧模板，保留 `electron/runtime.referenceSelection.test.ts:165,174,221` 的 8/9 张与无参考位反例，型号看 `electron/parity/vendorScopedModelId.matrix.test.ts`。
- 待补 `electron/runtime.customCall.test.ts`。隔离目录两次 upsert 后重读，走 `buildCatalogTaskRequest → runTask`，仅本地替身收包。空、A、AB、V、AV、ABCV 每项恰一次且数组逐项相同。ABCD、AVW 在画布添入和直接传参两处都报 `reference-limit-exceeded`，中英文上限分别为 3、1，零消费、零执行。改上限为 2 后三图须拒。全拦、全放、静默截断均不能过。此组为测试设计，未执行。

### 独验暴露的两组补充反例

- 首帧或首尾帧已经连线时，再上传两张图。旧标准数组会失去第一张上传图。修后两种输入在本机各收到一次完整请求，顺序与档案一致。另用 runner 断言检查标准数组和提示词编号。对应 electron/runtime.referenceLoopback.test.ts 和 src/workbench/generationCanvas/runner/catalogTaskActions.test.ts。
- 数组首帧、标量视频、扁平混合和带角色的合并参数分别核对脚本看到的 references 和实际请求。对应 electron/runtime.referenceRoles.test.ts 的 6 项有效与 11 项拒绝，拒绝项均未进入调用授权或发送。在临时目录用回环服务核对，未接真实供应商。
- 这些反例只覆盖发送和拒绝。读取模型说明时，原样模板的可接收角色仍可能被高估。没有验证真实外部助手传数组、实窗或断点重放。
