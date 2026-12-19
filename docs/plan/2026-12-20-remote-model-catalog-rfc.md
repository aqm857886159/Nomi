# 远端模型目录评估 · Remote Model Catalog Evaluation RFC

> 2026-12-20 · [Mac1 #1924 原任务](https://github.com/aqm857886159/Nomi/issues/1924#issuecomment-7871315049) · 基线 `939355738` · 单向门，待独立盲审和 Mac1 拍板。仅交设计卡，未批准实现、联网、签发或放量。文中的上线条件、限额与指标均为提案。

**可以让一部分新型号免发整包。建议选 B，先验证一个已支持的协议能否完整接住下一个型号。** 创作者已经接好一家服务时，应能直接选到兼容的新型号。只要需要新的输入语义、请求格式、结果处理或计价算法，就随桌面版交付完整能力。首个能读签名目录的版本本身必须发包。今天的版本仍走 A。

**证据支持做试验，尚不足以预测免发版比例。** 现有 221 条内置模型记录中，秘塔同批新增的 5 款视频型号有一对共享完整参数形状，发送前仍要查编译进包的名单。另有 29 条简单费率候选，只能说明调价有机会独立发布。建议先用 10 个连续新品衡量收益，至少 3 个能完整复用再考虑建设发布通道。

**要拍板的是发布权限。** 一旦客户端内置了信任根，掌握目录签发权的人就能改变创作者看到的型号和估价。建议把这份权限限于已有连接上的数据。签发人没有权力指定密钥去向、改执行流程、替用户选型号或批准支出。若无法长期维护密钥、兼容版本和紧急撤回，继续 A。

| 选项 | 新型号如何到达用户 | 能解决的事 | 长期代价与判断 |
|---|---|---|---|
| A 随包内置，加快小版本 | 每次发签名桌面包 | 所有协议、控件、迁移与计价都能一起改，离线与回退沿用现状 | 只有改名或换费率也要等安装。作为试验对照和未达门槛时的正式方案 |
| **B 内置基线 + 签名数据覆盖层** | 先发一次支持该协议的客户端，此后兼容行独立发布 | 新增同协议型号、默认文案、已有算式的费率和撤回。旧包保留已知能力 | 要运营签名、过期续签、版本矩阵与两条付费路径。收益按实际免发包比例验收 |
| C 全远端目录 + 供应商 DSL | 下发请求、鉴权、解析和流程规则 | 想让新协议也免发包 | 能决定向哪里发送什么、怎样解释响应，已越过数据边界。解释器还要持续升级，断网冷启仍需本地副本。排除 |

## 设计卡

改动名为远端内置目录评估。决策人 Mac1，类别为其他（纯文档）。以下先列验证依据，再给未来实现的验收条件。功能分类涉及花钱、可打断、数据格式及性能，均未在本次改变。无界面交付，拍板图不适用。

### ★0 先查别人

| 一手资料 | 可核实的机制 | 对本案的影响 |
|---|---|---|
| [The Update Framework 1.0.37，§4–5](https://theupdateframework.github.io/specification/latest/) · [tuf-js 的 Updater](https://github.com/theupdateframework/tuf-js/blob/main/packages/client/src/updater.ts) | 在最难撤销的信任分配上最合适。应用预置信任根，root 授权各角色，timestamp 指向 snapshot，snapshot 约束 targets 的版本，targets 绑定文件长度与哈希。客户端持久化受信版本、查过期，根逐版更新并同时满足新旧门限。换根中移除旧角色密钥可撤权 | 采用成熟更新客户端作为首选验证对象。目录作为单一 target。应用另外定义型号兼容性和业务序号，试验前不承诺库已满足离线和原子切换要求 |
| [models.dev 仓库与 API](https://github.com/sst/models.dev#readme) | 模型和渠道 TOML 写 `schema = 2`，校验后仍能投影出 v1 `api.json`。实验版 v2 的 `index.json` 自身 `version: 1`，含分片字节数与 SHA-256 前缀。索引和分片支持 `If-None-Match` / 304 | 分开管理作者格式、分发格式和客户端能力。小目录先单文件，免处理分片混版。哈希前缀只适合判变化 |
| [LiteLLM 价格刷新](https://docs.litellm.ai/docs/proxy/keep_prices_up_to_date) | 启动取主分支 `model_prices_and_context_window.json`，拉取或校验失败用随包副本。运行中可手动或定时重载，暴露 `source_revision`、`etag` 和回退原因，支持部署级覆盖 | 采纳来源诊断与本地覆盖优先。桌面启动先读本地，不等待外网。禁止直接信任分支最新文件 |
| [OpenRouter 模型列表](https://openrouter.ai/docs/api/api-reference/models/list-all-models-and-their-properties) | `GET /api/v1/models` 返回 `id`、`canonical_slug`、模态、价格、`supported_parameters` 和可空的 `expiration_date`。默认集合面向文本输出，可按输出模态过滤 | 可用于发现和核对。单次列表缺行不能撤回，条目到期也不能证明清单新鲜。参数名无法说明怎样编码命名参考 |
| [Ollama 本机清单](https://docs.ollama.com/api/tags) · [拉取与 verifyBlob](https://github.com/ollama/ollama/blob/main/server/images.go) | `GET /api/tags` 列出本机模型和 digest。拉取流程按清单校验下载层 SHA-256，摘要不符报错 | 分清本机已有、远端提供、下载字节完整、发布者可信这四件事。无需下载模型权重 |

以上产品资料未核实存在面向桌面目录的签名、单调防回退、吊销及逐条 `minAppVersion` 合同，不推定有或没有。TUF 解决分发信任，模型能不能用仍由本机判定。

出口：[TUF §5.3](https://theupdateframework.github.io/specification/latest/#update-root) 在根签名不合格时中止本轮，下一轮从受信根重新检查。Nomi 允许取消刷新、保留本地工作，下次重试或安装新包恢复信任，不提供跳过验签的入口。

### ★1 谁受益，怎样判断

创作者在已有项目里准备一条参考视频时，希望当天就能试用同一连接的新型号，同时保留上次选过的模型和参数。

1. 断网打开项目，原节点、默认模型和连接照常加载。
2. 联网后主进程后台检查。更新前可以继续编辑，失败不弹密钥错误。
3. 用户主动打开模型选择器，新型号只在本机能完整执行时成为候选。
4. 选中后查看模式、参考限制和估价。画布、助手和外部工具看到同一份能力。
5. 按原方式逐项确认。若该项在提交前变价，保留旧卡和选择，给出新报价供重新确认。
6. 任务按确认时的请求发出。之后遇到撤回，已提交任务仍可查回，原草稿可改选其他型号。

**三条待实测的任务**覆盖已配置秘塔的项目分别用首帧图和参考片段试用新型号，带有隐藏、整家删除及自填价的旧版项目升级，以及两镜分镜在一镜已发、一镜待发时收到变价和撤回。主指标为免发包比例，质量看显示与实发一致率，护栏看越权请求和旧数据漂移，量具与退出线见 ★9。

#### 证据一 · 今天有多少是数据

在指定提交静态复核。供应商数、现役记录数、价目行数分母不同，均不代表某位用户已配置或可执行的模型数。

| 量具与复核口径 | 结果 | 解释 |
|---|---|---|
| [种子清单](../../electron/catalog/builtinVendorSeeds.ts#L115) 数数组项。[生成规则](../../scripts/gen-model-facts.mjs#L268) 对空目录播种，按供应商、种类、型号去重。逐项数[已提交的联合类型](../../electron/shared/activeBuiltinCatalog.generated.ts) | 21 个连接种子，18 家有模型行，合计 **221** 行。图 79、视频 80、文本 33、音频 24、3D 5 | 连接自带认证、探针、上传和执行策略。多加一行不等于多接一家。此处未重新生成清单 |
| [价格快照](../../electron/catalog/priceSnapshot.json) 按 `vendors.*.models` 逐键统计 | 两家共 **126** 行，APIMart 119、秘塔 7。其中 `per-unit` 93、`tiered` 12、`token` 17、`size-quality` 4 | 这是线上型号的计价行。变体和别名会改变线上键，不能拿 126 除以 221 推覆盖率 |
| 针对费率更新再筛一次。按供应商、种类和型号与上述联合类型精确相交，只留恰含 `billing=per-unit`、`category`、`unitRates`、`hasInputTier=false`、`imageRefKeepsTier=false`、空 `tokenSettledTiers` 六项的行 | **29/126**，全在 APIMart，图 13、视频 16。如 `kling-3.0-turbo` | 仅说明可以试验同一组档位的数值替换。还要核最终报文、单位、日期和本地覆盖。不能用这个数预测新品上线率 |

#### 证据二 · 同一系列也会跨过发布边界

下表对每个提交和第一父提交做 `git diff --name-only`，限定 `electron/` 与 `src/`。文件数取 `.ts` 和 `.tsx`，排除文件名含 `.test.`、`.spec.`、`.generated.` 及目录 `__tests__`、`__fixtures__`、`parity`、`devlab`。这是复核影响面的计数，包含声明和界面，不能当成必改文件数或开发工时。

| 变更 | 文件数 | 用来区分数据与行为的证据 |
|---|---:|---|
| [11 月目录批次](2026-11-07-catalog-media-rest.md) 中的 `56b1c2f2d` | 20 | 两个目录文件新增 11 图、14 视频型号，另有档案、登记和身份表。25 行复用了既有工厂。完整 [#1443](https://github.com/aqm857886159/Nomi/pull/1443)（`5486afd25`，38 个文件）还改了 `referenceChannels.ts` 的角色编码。不能把整个 PR 算作纯数据 |
| [#1526](https://github.com/aqm857886159/Nomi/pull/1526) · `57c193461` | 19 | [槽与跨字段校验](../../electron/shared/videoCapabilities/crossFieldConstraints.ts#L93) 和 `taskParams.ts` 让面板、发送前判断理解约束。增加一种约束语义要发包，之后在同语义内选已有约束才可能用数据 |
| [#1702](https://github.com/aqm857886159/Nomi/pull/1702) · `4de2fdac2` | 57 | Seedance 2.5 样片涉及 [多条映射](../../electron/catalog/apimartVideos.ts#L218)、`sampleMode.ts`、`acceptedTaskResult.ts`、画布保存与确认。样片转成片有前一任务身份和第二次提交，改型号名无法完成 |
| [#1980](https://github.com/aqm857886159/Nomi/pull/1980) · `64e5cb337` | 30 | 秘塔新增[连接和异步契约](../../electron/catalog/metasoVendor.ts)、余额、认证、请求变换与 `vendorHttp.ts`。新连接要发包 |
| [#1991](https://github.com/aqm857886159/Nomi/pull/1991) · `467a6afef` | 21 | 同一家加 5 个视频型号，仍改了 [content 组装和检查](../../electron/catalog/metasoRequestTransforms.ts#L135)、无界面参考、价格形状和估价。可把其中一对抽出来检验复用边界 |

**拟用 #1991 的 5 行做离线回放。** [共享声明](../../electron/shared/catalog/metasoH3.ts#L28)里 Seedance 2.0 Mini 和 Fast 两行只差 `id`、`modelKey`、`label`，两行[价目](../../electron/catalog/priceSnapshot.json#L169)只差 `unitRates`。它们共用 480p/720p、4–15 秒、[四种模式](../../electron/shared/videoCapabilities/metasoVideos.ts#L23)、[两种任务映射](../../electron/catalog/metasoVideos.ts#L60)。假设包内已经有 Mini 的完整执行能力，拿掉 Fast，再只用数据恢复 Fast，逐项对比现有基线。标准版另有分辨率，2.5 改时长与纯音频，HappyWan 有单尾帧和嵌套参数。5 行中只有 **2 行**符合完全同形的条件，能模拟后加的是 **1 行**。这项判断来自静态比较，回放结果待测。

关键障碍在 [`METASO_VIDEOS.find`](../../electron/catalog/metasoRequestTransforms.ts#L206) 和[固定映射清单](../../electron/catalog/metasoVideos.ts#L77)。今天即使给选择器加一行，发请求时仍会找不到规格。需先发一次客户端，把这个已知协议的档案、映射、发送校验和认证清单统一从同一份受限规格派生。试验不能靠给 Fast 留一个编译期特例通过。

**反例要看完整官方能力。**

- **PixVerse V6、V6 Max、V7。** [V6 档案](../../electron/shared/videoCapabilities/pixverse6.ts) 当前分别露出 3 和 2 种模式，[映射](../../electron/catalog/apimartVideos.ts#L326)已区分 `size` 与 `aspect_ratio`，首尾帧只在前者。档案自记融合、续拍等缺口。[V7 官方协议](https://docs.apimart.ai/en/api-reference/videos/pixverse-v7/generation)有三类命名参考、跨媒体唯一 `ref_name`、提示词 `@name` 后跟空格，纯音频可无提示词且禁止自动比例。单帧 GIF 也拒收，音视频各按原始秒数逐段至少 3 秒、分别合计至多 30 秒。现有 `requiresAnyOf` 只检查「已填这个槽时，至少一个伴随槽有值」。取消这条约束无法表达完整分支。基线无 V7 内置行。Mac1 报告的 31 项中已露 19 项（10 可用、9 需改内核），其余 12 项未在此重审。前置空格是否必需及分档计价细则未从该页核实。**要发包**。
- **Kling。** [v4](../../electron/shared/videoCapabilities/kling4.ts) 在此基线声明文生与首尾帧两种，明确记有缺口。[v4 Flash](../../electron/shared/videoCapabilities/kling4Flash.ts) 有五种，参考、编辑、续写由固定值分流，原声依赖视频。可复用的条件是整套已交付的映射和规则吻合。把 Flash 改名套到 v4 会错发参数。
- **计价。** 快照把 V6 两行标作 `tiered`。[现有估价](../../electron/ai/onboarding/vendorPricePreview.ts#L121)对此返回未知。能写入一个分类，不等于客户端会算这一档。新算式仍要发包。

### ★1b 连带界面与 ★1c 老用户

设置中的模型、可见性、单价，画布和分镜中的参数、参考、估价，助手及 MCP 的列举、详情、试跑，还有任务中心的重试都必须读同一有效版本。历史记录保留当时的型号与估价。新名称只作默认展示，不改变已保存的选择、排序偏好或自动推荐目标。撤回后不自动换供应商。

**兼容边界**是用户原有的 `model-catalog.json`、项目和凭据。保持原文件格式，不把远端行、映射、密钥或验证材料灌进它，旧版仍按自己的种子启动。首次升级不要求用户重新配置。仅新增的联网条目若缺少可靠绑定，在设置中引导用户自行重存密钥，原有路径照旧。应用退级后新型号可能无法执行。新版本保存的草稿只用既有可保留的型号标识和参数形状。必须用旧二进制做「打开、另存、升回」验证，遇到未知型号自动替换、丢参数或意外提交就禁止该类下发。

### ★2 现有主人和调用入口

下表据 [concept-owners](../engineering/concept-owners/) 中的 34 份 `catalog.*` 登记、`spend.*` 及实码调用点核对。证据为静态搜索，未跑依赖本地安装的 AST 门表。实施前对 `applyBuiltinSeeds`、`readCatalog`、`catalogRevisionToken`、`currentCatalogFingerprint`、`quoteFinalRequest` 重做 `door-map`，包含以函数值传入的读口。

| 环节 | 基线事实与证据 | B 的约束 |
|---|---|---|
| 连接与本机存量 | [桌面](../../electron/main.ts#L602)和[能力宿主](../../electron/capabilityCore/host.ts#L133)都调用 [ensureBuiltinModelSeeds](../../electron/catalog/catalogStore.ts#L155)。本地格式 [v13](../../electron/catalog/catalogVersion.json) 迁移后经 [applyBuiltinSeeds](../../electron/catalog/seedBuiltins.ts#L498) 对账。`builtinOwnedFields.ts` 处理退役、内置字段和整家删除 | `catalog.builtin-seeding` 继续独占播种。远端只读叠加，不能参与旧盘整家删除推断。读坏或版本更高沿用只读保护 |
| 用户接入 | [providerAdapter](../../electron/providerAdapter/service.ts#L95) 有暂存、逐模式格式检查和晋升，格式检查不证明真实生成。[提交声明](../../electron/capabilityCore/modelOnboarding/submitDeclaration.ts) 走 [registerDeclaredProvider](../../electron/catalog/declaredProviderRegistration.ts#L133)，保护内置行、连接和路由。`modelOnboarding/dispatch.ts` 管显隐、删除，`tryModel.ts` 管试跑 | 不走用户导入、认证、声明登记或试跑写门，不触发探针、上传、自动试单。既有自定义接入继续独立由用户发起 |
| 上游列表 | [catalogReconciliation.ts](../../electron/ai/onboarding/catalogReconciliation.ts#L107) 有凭据、ETag 与在途去重，启动及每 24 小时查文本模型。[modelListReconciliation](../../electron/catalog/modelListReconcile.ts) 只给既有文本行写 `unlisted` 旁注 | 沿用「列表缺失不代表用户停用」的决定。不要把带凭据的发现请求用作公共目录更新 |
| 待执行能力 | [档案解析](../../electron/shared/modelArchetypes/entry.ts)、`videoCapabilities/registry.ts`、`paramTranslate.ts`、`taskParams.ts` 决定模式和报文。[发布判据](../../electron/shared/modelPublication.ts)与 `deriveModelAvailability` 决定是否可用。`executableModel.ts` 取执行行。[直连检查](../../electron/capabilityCore/generationProviderBootstrap.ts)依赖 `builtinVendorScopeMatches` 和 [hasBuiltinCuratedExecution](../../electron/catalog/seedBuiltins.ts#L588) | 保留内置契约核验。供应商已有一个可用映射不能证明新增行可发，须逐行、逐模式从包内协议派生并匹配。`catalog.model-retirement` 和 [#1908 的生成事实](2026-12-13-arch-w0b-model-facts.md) 仍归包内 |
| 读、写与通知 | [catalogStore](../../electron/catalog/catalogStore.ts#L75) 按本地字节缓存。`readCatalog()` 的副本也拿去改写、导出，`commitCatalogChange` 落盘并广播。[脱敏投影](../../electron/catalog/catalogSnapshotProjection.ts) → [窗口缓存](../../src/config/modelCatalogCache.ts#L317)。[运行工具](../../electron/capabilityCore/liveGenerationRuntime.ts#L113) 按 `catalogRevisionToken` 缓存 | 不能把叠加结果塞回可写副本，也不能只刷新窗口。两种进程、生成执行、报价与模型详情必须共用同一读视图和失效条件 |

**建议只增加一个可信输入。** 主进程的目录主人在本机对账完成后，把本地状态、已验证且适用的目录、用户针对新增行的选择合成一份不可变视图。读口只给派生结果，写事务和导出只拿本地数据。主进程独占刷新，独立宿主只重验并读同一已提交快照。所有提交、撤回、过期和本地编辑都使视图身份失效。复用目录主人现有的版本递增、脱敏和广播，清理旧候选缓存，拒收乱序消息。磁盘版本、窗口 `revision`、安全序号分工独立。跨进程在真正提交前核对当前快照，无法确认时只停受影响的新提交。

### ★3 哪些能作为数据发布，哪些必须进安装包

**准入原则**是拿掉这条数据后，安装包仍完整理解该型号从输入到查回、报价、取消的每一步。远端仅能在包内登记的供应商、协议版本、模态组合内填值。每条都要通过 [R5.1](../engineering/rules.json#L301) 官方能力矩阵。遇到缺口转入桌面版计划，登记未交付项、原因和后续。不能靠缩减官方能力取得「纯数据」资格。

| 可纯数据发布的类别（支持 B 的客户端） | 仍要桌面发版的类别 |
|---|---|
| 已支持直连下的新型号，型号 ID 仅作固定请求体的值。已有模式、槽、控件、结果、错误和取消行为完全复用。可选包内允许的枚举、范围、默认值及既有槽依赖组合 | 新供应商、域名、认证、代理、上传、传输适配器，新的字段路径、序列化、轮询、流式、多结果、重试、幂等或取消语义。ID 需要拼入 URL 的协议暂不开放 |
| 新行双语纯文本标签，明确由应用拥有的默认文案。[图标表](../../src/config/modelFamilyIcons.ts) 中与协议绑定的现有家族图标 | 新图标资源、交互、控件、命名参考语法、`requiresAnyOf` 新含义、媒体检测、新的跨字段校验、改动既有模型身份或默认路由 |
| 已支持的计价单位、档位与公式下的数字和来源日期。已有协议能完整描述的新图像、视频型号可分批开放 | 新单位、费率算法或价格键分类，文本协议与编译期推理能力、新工作流或本地运行时、历史数据迁移、退役后继。其他模态尚无逐项证据，首期随包 |

**首版更窄。** 新行只选一套完整的包内规格，不能自定义模式组合。存量行只许替换无本地覆盖的默认展示和同形费率，校验包内目标版本摘要。改存量参数、默认值和执行身份仍要发包。后续若开放已有范围内的参数或模式选择，需证明新旧客户端都已支持，逐项扩充本机白名单。

#### 用户决定的优先级

1. 先按本地种子与 [退役表](../../electron/shared/modelRetirement.ts) 定身份。按精确 `(vendorKey, modelKey)` 对账，同时检查本地别名、规范 ID、映射 ID、大小写归一化及自建同名冲突。冲突保留本地，跳过远端整行。后续整包纳入同一型号时由包内接管，保留用户选择，撤回记录继续约束远端副本。包内须独立复核被撤回的原因，未修复不纳入。最终只出现一行。
2. [整家删除](../../electron/catalog/builtinOwnedFields.ts) `suppressedBuiltinVendors` 挡住该家的所有新增型号及映射，只有原有用户主动恢复流程能解除。[单删](../../electron/catalog/catalogStore.ts#L536) `suppressedBuiltinModels`、连接或型号 `enabled=false`、用户改名、别名、自填价、自定义脚本和路由均优先。来源不明的旧标签视同用户所有。远端不能重启、覆盖、改名绕过删除或借同名接管。
3. 今天的单删遍历本地模型行，虚拟行不会自动留下痕迹。支持 B 的首包须让同一显隐、删除、编辑事务按有效身份记录用户意图，单删复用原有抑制记录。只存在远端的行，其余显式编辑按身份留在本地用户偏好中，与可清缓存分离。过期、撤回、清缓存、重装覆盖层及转入包内后都要继续生效。不能可靠保留则不开放新增行。
4. [`ifUnchanged`](../../electron/capabilityCore/modelOnboarding/dispatch.ts#L340) 是删除前提。[指纹](../../electron/capabilityCore/modelOnboarding/fingerprint.ts) 只摘要排序后的供应商和型号。`nomi_read target=models` 与删除事务必须对同一有效身份集合算指纹，写前在同一事务重核。增删改变集合时旧请求返回 `stale_fingerprint`，重读后再决定。纯价格变化不改变身份，不能用它作报价证明。

#### 价格变化与已批准的支出

[价格设计卡](2026-12-15-spend-price-single-owner.md)中的单一报价入口必须保留。已批准的确认卡必须保留当时的报价。示例中第一镜已发、第二镜尚未发送时若第二镜调价，第一镜沿原任务查回，第二镜保留旧报价和勾选，停在重新确认。取消就不提交第二镜。单纯改名或别的型号调价不会作废这两镜。

| 现有约束 | 实现 B 时的放行条件 |
|---|---|
| [quoteFinalRequest](../../electron/ai/onboarding/vendorPricePreview.ts#L271) 先取适用的用户价，再对官方连接按[最终报文](../../electron/ai/onboarding/vendorPriceRequest.ts#L220)询价。两处都直接导入 `priceSnapshot.json`。`model.pricing` 与种子管理的 `tokenPricing`、`free` 归属不同 | 两处改读同一版有效价目。只覆盖已有计价形状中的数值和日期，不开放来源 URL、汇率、单位、忽略键、`free`、`requestShape` 或 `officialOrigins`。未知、无价目、本地执行保持区分，未知不折成零 |
| `spendApprovalBinding` 对应仓内 [production.spend-approval-binding](../engineering/concept-owners/production.spend-approval-binding.json)。已封口的 Run 对照封存项目版本。[pricingSnapshotHash](../../electron/capabilityCore/runOwnedGenerationGateAuthority.ts#L441) 比的是授权摘要，非价目文件哈希。[ledgerShotPriceOf](../../electron/productionRun/shotPricing.ts#L37) 不把公开快照估价当成已知授权上限 | 沿用 [授权信封](../../electron/productionRun/prepareProductionGenerationAuthorization.ts#L158) 和收据校验逻辑。将本次实际展示的逐项报价事实及执行规格摘要纳入同一封存输入，随授权摘要核对。锁定供应商、型号、变体、数量、最终参数、档位、单位、估算性质、金额或未知状态。不得把参考估价升级为预算承诺，也不以全局序号、项目活版本代替逐项事实 |
| [spendQuote](../../electron/spendQuote.ts) 报价一次取用。[spendConfirmGrant](../../electron/spendConfirmGrant.ts) 发令牌，[taskSpend](../../electron/tasks/taskSpend.ts) 重新报价，[spendGrant](../../electron/spendGrant.ts#L155) 按身份、单位余额及未知名额串行消费。额度足够不保证原来每一行都没变。画布单镜另走 [Run 批准](../../electron/capabilityCore/appIntegrationCanvasShot.ts#L362) | 两条路共用逐项比较。制卡、批准和最后一次允许外发时核同一份有效报价与执行身份，等待人答复后再核。价格升降、已知与未知互换、变更目标或跨桶均使受影响的未发授权失效，重新报价并取得新确认。旧卡、旧收据和已用额度不可原地改写或复用，自动策略不得代答变更 |

更新与提交须在同一授权边界串行裁决。先完成撤回就禁止新请求，先获准送出的只跟踪原幂等键和回执，结果未知时先查回。重试若会形成新订单，重新核价和准入。不能只对窗口中的按钮做保护。

### ★4 全状态

| 情况 | 用户看到什么，下一步是什么 |
|---|---|
| 空缓存、首次离线、用户关闭更新 | 照常加载本机基线和自定义项目，不等待远端。无可用连接时沿用「模型接入」入口 |
| 刷新中、取消中 | 原列表继续可用。取消后中断下载，提交点之前不换版 |
| 成功、部分兼容 | 一次发布兼容集合。跳过的行不进入选择器或工具。设置诊断可查版本、来源、上次成功时间和跳过原因 |
| 失败、过期 | 失败保留仍可信的上一版。到期停止远端新增能力和费率，旧项目可读。设置提供重试，时钟异常提示校时，根信任无法恢复时提示升级 |
| 已撤回、能力不可用 | 草稿保留原型号、提示词和素材，说明原因，可一步改选已有兼容型号。未绑定走设置，已提交走任务中心查回。无通知风暴 |

新增状态文案须中英双轨。默认标签每种语言最多 64 个字符，拒绝控制字符与双向覆写，最长名称在最小窗口截断并可查全称。最大目录规模按 ★7 验证。

### ★5 中途表

目录刷新本身不调用生成服务，不产生支出授权。表内「旧版」指仍有效的本地版本，超过有效期按 ★4 处理。刷新结果归设置诊断，生成结果归原任务回执。

| 状态 | 停止 | 关窗 | 断网 | 重启 | 连点 |
|---|---|---|---|---|---|
| 下载、校验 | 丢候选，旧版可用 | 宿主退出前取消 | 保留旧版，退避 | 清临时文件、重验 | 共用一次刷新 |
| 已验证、切换中 | 提交前撤销，提交后读新版 | 已提交不撤销 | 本地提交不依赖联网 | 只认完整提交，水位不退 | 同序号不重复发布 |
| 卡片待确认、已批准未发 | 撤销未发项 | 不因关窗批准 | 不替人发起新单 | 重核已封存事实 | 一次批准只消费一次 |
| 已发出或结果未知 | 沿用原取消能力，可能已产生费用 | 回执仍属原任务 | 记为待查回 | 只续查原任务 | 不重复下单或承诺退款 |

### ★6 外部数据、信任与失败

#### 6.1 只让数据进入本机协议

发布物为**相对内置基线的完整覆盖集**，每次独立验收，无需连续下载历史增量。固定逻辑目标名与渠道，渠道由应用选择。包内拥有 [JSON Schema](https://json-schema.org/understanding-json-schema/reference/object#additionalproperties) 和协议表。可用仓内开发依赖 [Ajv 预编译校验器](https://ajv.js.org/standalone.html)，发布端和客户端取自同一份规则。所有对象递归封闭，`additionalProperties: false`，显式必填、类型和枚举。禁止类型强转、自动删未知项或补默认值掩盖错误。

| 层次 | 允许表达的内容与判定 |
|---|---|
| 清单 | `channel`、`schemaVersion`、`minAppVersion`、`maxAppVersion`、`serial`（唯一的 manifestVersion，正安全整数）、`issuedAt`、`expiresAt`、`entries`、`tombstones` 和仅限覆盖层的 `disabled`。时间为严格 UTC。版本和渠道必须明确 |
| 每一项 | 独立必填 `schemaVersion`、`minAppVersion`、`maxAppVersion`，以及 `vendorKey`、`modelKey`、操作种类和固定结构的载荷。同一身份仅一项，新增行引用包内 `profileId` 及其版本，补丁绑定目标规格摘要。两者的展示部分只许双语文本和本机图标枚举，费率部分只许已知档位的有限正数和日期。撤回项同样有版本范围和精确身份，另带原因枚举。恢复项须以 `restoresSerial` 指明解除哪次撤回 |
| 解析 | 固定外层索引先判断版本，未知条目版本的载荷整体跳过、不解释。已知版本出现未知字段、重复 JSON 键、非法编码、非有限数、越界、冲突身份、孤立引用或同时新增和撤回同一身份，拒绝整份。大小、条目数、深度、字符串和数值先限界，拒绝原型污染键。不同记录不允许跨行继承 |

以 Fast 回放为例，签发人只填精确型号、包内 Mini 同款规格的引用、标签、两档费率与核对日期。四种模式、参考图和音频的搭配条件、提交与查询路径、取回尾帧以及单位均由该规格给定。若想附带一段「如何拼接参考」的模板，即便由正式钥匙签过也整份拒绝。

**明确禁止**下发 JS、WASM、eval、脚本、模板代码、表达式、任意正则、远端 schema 或 `$ref`、动态导入、插件、HTML、SVG 和外链。也禁止任意 `meta`、`customCall`、`HttpOperation`、mapping、请求体模板、变换函数名、响应路径、提示词指令或文件路径。型号 ID 仅允许协议限定长度的 ASCII 字母、数字、点、短横线和下划线，禁止路径段、编码分隔符与模板插值。纯文本只在数据位置显示，不能作为工具说明或系统指令拼接。

[本地接入包](../../electron/catalog/catalogPackageFormat.ts)允许扩展字段和可选密钥，[声明卡校验器](../../electron/providerAdapter/validator.ts#L23)允许操作路径和凭据模板，[价格结构](../../electron/catalog/priceSnapshotShape.ts#L13)甚至能表达允许的变换和端点。三者都不能直接充当远端格式。编译进应用的实现根据受限参数生成内部契约。无论是否验签成功，拒绝一切增加执行权的字段。

#### 6.2 签名、轮换和防回退

威胁模型覆盖分发站被篡改、链路重放、缓存损坏和少数签发密钥失窃。假定安装包及本机持久化安全状态可信。持有足够签名钥匙的人仍可能发布错误但合规的价格或误导标签，须独立核对官方依据和差异，签名本身不证明内容正确。

1. **信任根。** 应用二进制内固定首份 TUF `root.json`、Ed25519 公钥、角色门限、渠道与最低序号。根与目录签发各用独立三把密钥，至少两把签名有效才接受。根密钥离线保管，在线时效角色无目录签发权。私钥不进仓库、客户端或分发站。优先验证 [tuf-js](https://github.com/theupdateframework/tuf-js)，不自造签名算法。
2. **签什么。** 以 TUF `targets.json` 为分离签名信封。`signatures[]` 的 `keyid`（即 `keyId`）只在已信任角色中选钥，验证标准规范化 `signed` 部分的签名。它绑定固定目录目标的精确字节长度和完整 SHA-256。先验根、timestamp、snapshot、targets 链，再核原始目标字节，最后解释 JSON。无签名、篡改、错渠道、未知或已撤销签发者、重复签名凑门限、算法降级都不能放行。[库的验签实现](https://github.com/theupdateframework/tuf-js/blob/main/packages/models/src/utils/verify.ts)使用 [Node crypto.verify](https://nodejs.org/api/crypto.html#cryptoverifyalgorithm-data-key-signature-callback)，Ed25519 的算法参数为 `null` 或 `undefined`。校验目标摘要时保留下载原文，不重新序列化。
3. **轮换与吊销。** 按 N → N+1 逐版取根，每步同时满足旧、新根门限，独立钥匙只计一次。先授权新钥并验证旧客户端追链，再移除旧钥，保留中间根供长期离线用户更新。泄露时先换根撤权，再用新钥提高序号重签。已知撤权立即停用不再满足门限的缓存，即使新目录拉取失败也不恢复旧信任。根门限失守或链无法恢复要发新包重新锚定。
4. **序号。** 每一正式渠道维护跨启动、升级和退级的最高已接受 `serial` 与目标摘要，独立于 HTTP 缓存。第一份受信状态随安装包提供，此后始终取包内和磁盘下限中较高者。低于内置下限或持久水位一律拒绝。同序号同摘要仅幂等重验，同序号不同摘要拒绝并报警。轮换、过期、关开功能、切换 schema 和业务回滚都不能清零。修复用更高序号重发旧的好内容。丢失安全记录但有既用痕迹时暂停覆盖层，恢复受信检查点或升级。完全抹盘重装只能靠包内下限与时效，无法离线证明历史最高值。
5. **时效。** 建议每 6 小时带抖动刷新，清单有效期至多 7 天，未来签发容差 5 分钟。拒绝逆序日期和过期清单。新接纳必须满足整条链的有效期，缓存执行截止取清单与受信元数据到期的最早者。只有取得新签名的时效元数据并核对同一目标，才能延长其对应的时效，不能突破清单自身到期时间。在线 timestamp 建议有效 48 小时，故长时间离线可能先失去新增能力。持久化可信时间下界，明显回拨、跳时或无法判时就暂停新增能力，允许校时后重验。设备完全离线收不到即时撤回，这是按时限承担的剩余风险。

#### 6.3 两条网络边界

- **公共分发。** 只有主进程能发起匿名 HTTPS GET，源、端口、渠道和 TUF 文件路径规则编译进包。只请求已知元数据和固定逻辑目标，拒绝跨路径拼接、用户信息、任意查询及所有重定向。下载器不读供应商设置、不继承认证头、Cookie、代理凭据、设备标识、项目或用户数据。独立执行 [SSRF 防护](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html)，校验证书和主机，解析全部 IPv4/IPv6 并限制实际连接地址，排除私网、回环、链路本地、元数据服务和 DNS 重绑定。无法保证目标时只停更新。
- **生成出站。** 远端不接受 `apiKey`、`credentialBinding`、`baseUrl`、`baseUrlHint`、备用域、代理、认证位置、请求头、上传或回调 URL。只引用精确内置连接和代码持有的传输。按 [credentialBinding.ts](../../electron/catalog/credentialBinding.ts#L124)，只有 [applyApiKeyUpsert](../../electron/catalog/catalogStore.ts#L397) 保存密钥时绑定，普通 upsert 拒绝改绑。实际携密钥请求仍由 [authorizeSubmitDestination](../../electron/vendor/vendorOutboundGuard.ts#L33) 核对最终 origin 与 `authType/authHeader/authQueryParam/authScheme`，例外仅限包内官方备用域。[vendorHttp](../../electron/vendor/vendorHttp.ts#L300) 保持携密钥遇跳转就停。提交、轮询、上传和取回都不能从目录获得新目的地。
- **旧连接的例外。** 现有判据缺绑定时会放行这一项，且用户自选的本机或代理地址有既定用途。不能假设它已全面拦私网。远端新增行另须确认有效绑定、内置范围和固定操作一致，缺任一证据便不激活。用户自己配置的中转、本地服务和自定义调用不接覆盖层，不改变其既有可用性。

#### 6.4 兼容、缓存与撤回

| 顺序 | 主进程的决定 |
|---|---|
| 1 启动 | 先按原流程加载随包种子与本地编辑，零网络依赖。后台重验已提交快照的根链、签名、摘要、水位、时效和当前客户端能力。无缓存、损坏或过期时本地功能独立可用 |
| 2 请求 | 只保留一个在途刷新，单次请求超时 5 秒，整轮 20 秒，有限退避。每个固定资源按 URL 和已验字节关联 ETag，带 [If-None-Match](https://www.rfc-editor.org/rfc/rfc9110.html#section-13.1.2)。304 只复用对应字节，仍核签名、目标摘要和过期时间。无可用对应缓存则下轮无条件取，304 不续期、不提序号 |
| 3 判兼容 | 清单和每个条目都需满足本机支持的 `schemaVersion` 及 `minAppVersion ≤ 当前版本 ≤ maxAppVersion`。两个边界必填，按 [SemVer](https://semver.org/) 比较，预发布渠道隔离。清单不适用就整份忽略，不推进业务水位。已知外层中条目不适用、协议未装、目标版本不符就跳过整条及依赖项。升级后重新筛选，绝不靠删除未知参数让它看起来可用 |
| 4 提交 | 单写者持锁重读水位和本地版本。将验过的原文、签名链证据、摘要写入同卷唯一临时文件，刷新到盘后原子 rename 到内容寻址文件。再以临时写、同步、原子替换的方式一次提交指针、最高序号、摘要及撤回状态，确保持久化后才广播。安全记录不随文件缓存一起清理，TUF 已接受的根和安全版本独立持久化，绝不随业务回退。崩溃后孤儿文件无效，禁止扫描目录挑一个较旧的文件启用 |
| 5 失败 | 网络错误、截断、非预期状态、解析、签名、写盘失败均不替换最后验证成功的快照（LKG）。只在它仍满足当前信任、时间、水位与兼容条件时使用。损坏、过期或明知撤权时退至随包基线和用户配置，保留水位及禁用记录，不能用旧文件恢复。只记录序号、原因码与时间 |
| 6 撤回 | 用更高序号签发精确 `tombstones`，覆盖层新增行从新选择、直传 ID、重试和新付费派发中一起退出。补丁撤回只移除该补丁。撤回最高序号随身份持久保存，缺行不代表解禁。恢复需更高序号、显式解除并重过准入。签名总开关（kill switch）`disabled` 停用整个覆盖层，仍允许检查后续受信修复。两者均无权删除本地模型、改写项目、取消已发任务或远程关闭内置基线 |

**跳版仍能撤回。** 发布端在每份完整覆盖集中携带支持期内仍有效的撤回，使用最老受支持客户端也能识别的条目格式。跨版客户端不依赖曾经收到某一轮增量。总开关放在兼容外层，不能与新条目格式绑定。每条支持线都要实际演练上一版直接跳到最新停用版。

**具体走一遍。** 假设客户端支持清单 v1，已存序号 41。42 中甲兼容、乙要求更高的客户端版本，用户又隐藏了丙。只新增甲，乙不可选，丙仍隐藏。收到有效签名的 40 或同号不同内容的 42 都不切换。43 撤回甲，保留引用它的草稿和已发任务。44 仅省略甲也不能解除撤回。45 显式恢复甲仍要服从本地删除记录。离线停在 42 的机器在到期或联网之前可能还看得到甲。要修随包型号自身的安全问题，走桌面补丁。

### ★7 性能和 ★8 真实条件

- **预算提案。** 最坏规模以现有 221 行再叠加 500 条为起点，清单解压后最多 1 MiB，深度 12，单份元数据上限 256 KiB，整轮下载上限 4 MiB。流式限长，先验长度再解析。后台验证不占启动关键路径。操作反馈目标 100 ms 内、p95 ≤150 ms，刷新时交互期间超过 50 ms 的长任务为零。100 节点项目到可操作 ≤1 秒，断网与关更新的启动 p95 差值 ≤50 ms。
- **量具。** 复用 [canvas-select-composer-image-100](../../tests/perf/scenarios/canvas-select-composer-image-100.json) 守既有预算，拟在同一性能框架加 `catalog-overlay-refresh` 和 `catalog-overlay-offline-open`，记录冷启动、打开选择器、切换快照和多窗口刷新。当前缺这两个量具和基线，未验证。未测或超预算不开放。
- **真实条件。** 本次只核代码、提交差异、已提交数据、官方资料。Windows / macOS、中文 / 英文、最小窗口、全键盘、最大目录、干净安装、真实旧盘、离线升级退级、真实签发和付费调用均未运行。未来须先免费演练，再按批准的单次硬上限在专用工作树小批验证，通过后才扩大。不得用回放替代真实供应商证据。

### ★9 放行、独立验收和回滚

**先验证值不值得。** 今天内置新增行通过官方远端通道到达已安装客户端的比例为 0，历史发布时延未量。按连续到达的 10 个真实新增型号登记，按供应商和型号去重，计入需要改协议的失败样本，排除改名、调价和同型号重复提交。以官方能力矩阵、签发候选记录和桌面发布记录对齐起止时间，不采集创作者内容。

| 阶段 | 交付物和量具（未来） | 放行或停止 |
|---|---|---|
| 0 不联网，保留 A | 对上述 10 行逐项判完整能力和协议兼容。做 Mini → Fast 离线回放，用 [现有回环样本](../../electron/catalog/metasoLoopback.test.ts#L70) 和 [报文矩阵](../../electron/parity/generationParity.matrix.test.ts) 比模式、参数、报价、提交、查询、取消。V7 作为必须拒收的反例 | 至少 3/10 无需增加任何客户端行为且正反例全部符合才进入下一步。做不到就继续 A，避免把费率收益冒充新品收益 |
| 1 首个桌面包，默认关闭 | 隔离签发环境只做影子验证，不改变可选模型。验证轮换、吊销、断电、过期、旧盘、旧客户端和价格竞争，记录每次候选判定、摘要与原因 | 兼容行全部重现包内预期，越权或不可执行行激活率为 0。所有安全、旧数据和性能条件通过才开放内部试用 |
| 2 自愿试用 | 先放一组同形新型号和默认文案，再单独试同形费率。发布端保存来源、能力矩阵、协议摘要、基线、覆盖集差异、评审与签发记录。最老受支持版、当前版和超界版并测 | 连续 14 天，至少 100 次受控在线检查，有效版本成功率 ≥99%，显示与实发一致率 100%。受影响已批准项静默变更、泄密、误发、用户数据丢失均为零 |
| 3 扩面或退出 | 再取连续 10 个新品，统计真正免安装可执行数 / 全部新品数。从同一候选获准开始计时，比较 B 组在线可选和 A 组按原节奏安装可用的时间。分别报告中位数，缺任一时间的样本单列 | 免安装比例 ≥30%，至少 3 对完整样本的中位等待时间缩短一半才扩面。样本不足不外推。未达就停扩面并复审维护成本 |

#### 盲审和实施验收清单

本次请独立评审先根据基线和原任务自行分类，再对照本卡。重点核对样本分母、V7 反例、报价与授权差异、断网撤回窗口。以下是未来实现必须拿到的结果，**当前没有运行收据**。

| 从哪里尝试绕过 | 观察结果与参考量具 |
|---|---|
| 合法同形行，另混入不兼容条目、上下界相等/越界版本、未知 schema、错误档案、歧义别名 | 合法行从 UI 和工具都能生成并查回，拒绝项在直接按 ID 提交时也不能发。合法行全被挡或只出菜单都失败。扩展 `metasoLoopback.test.ts`、`mcpGenerationParity.test.ts` |
| 未签名、错签、改一字节、过期、旧序号、同号异文、错渠道、伪造 304、撤权后重放、旧根跨版、时钟回拨、两进程同时提交 | 候选不得替换可信快照，已撤权项不得复活。正向轮换、同号同摘要重验和高序号修复成功。新增分发故障回放与水位持久化记录 |
| 有效签名夹带模板、`customCall`、新 origin、上传地址、认证头、私网跳转、恶意图标，或绕过界面从导入、声明、MCP 提交 | 检查实际网络接收端和保存数据，公共请求无密钥，违规目的地零请求，正常内置连接可发。扩展 `credentialBindingWriteDoor.test.ts`、`credentialInvariants.test.ts`、`catalogSnapshotProjection.test.ts` |
| 用[旧盘夹具](../../tests/fixtures/old-user-data/curated/v0.24.1-apimart/model-catalog.json)做整删、单删、隐藏、改名、自填价和自定义路由。刷新时并发删除、磁盘写满、两个 rename 间断电、清缓存、退级、重新升级 | 配置、草稿及用户选择不丢，旧指纹误删为零，合法重读后能删除。扩展 `catalogNeverOverwrites.test.ts`、`catalogReadOnly.test.ts`、`upgradeKeepsWorkingModels.test.ts`，附升级往返差异 |
| 两镜跨变价、同桶仍有余额、降价、已知变未知、批准过程中撤回、提交后断网、任务重试、无关改名 | 在最终发送口核报文和收据。已发不重发，失效项无新批准零提交，未变项按原批准成功。扩展 `vendorPricePreview.test.ts`、`spendGrant.test.ts`、`productionRunApprovalReceipt.test.ts` 与 `approvalOneHome.test.ts` |

**回滚责任。** 任一签名绕过、凭据错投、静默改价、误发、存量丢失或不兼容行可执行，发布负责人立即停签常规更新，按影响发高序号撤回或全停覆盖层并保全证据。签发钥可疑由根保管人先吊销，根失守发新包。故障期间本地开关可立即停用覆盖层，保留用户选择、撤回与最高序号。独立复验通过后才能用更高序号恢复。本次文档可单独撤销，无数据迁移。

**工程归属。** [自写登记](../engineering/self-written.json#L330)覆盖目录与供应商适配，排除了目录文件访问和提交等通用部分。试验优先用现有 TUF 客户端、Node 密码库与预编译 JSON Schema，领域代码仅负责 Nomi 的规格、用户意图、报价和授权合成。[先例候选](../engineering/prior-art-candidates.json)已有 `openapi-schema-contract-validation`，可用于离线报文对照。若批准实施，补登记 TUF 轮换及分发回放试验，核实依赖版本、变更记录与 [框架边界](../engineering/framework-boundaries.json)，同步概念归属。本次未改任何登记表。

## 待 Mac1 签字的决定

| 决定 | 推荐与代价 |
|---|---|
| 是否值得授予目录独立发布权，首期允许什么 | 仅批准阶段 0 的证据收集。达标后再批准 B 的首包。首期限定同形媒体型号和默认展示，费率另开，保留 A 的协议发布节奏 |
| 谁长期持有根、复核内容并处理事故 | 指定相互独立的根保管人、目录审核与签发人、续签和应急值守，演练 2/3 轮换。无人承担则留在 A |
| 是否接受离线机器的撤回延迟与最长离线使用窗口 | 接受远端增量受最短签名有效期限制，按 48 小时时效元数据试验。长离线仍有随包能力，无法保证即时撤回。试用期自愿开启，默认联网另行决定 |
| 旧版本支持多久，怎样保留撤回能力 | 至少覆盖当前和上一条已支持 B 的桌面次版本线，各线持续提供可读的撤回和禁用记录。停止维护前先公告、发最后一份兼容停用清单，再等旧信任过期。长期维护有实际签发和值守成本 |

独立验收待另线完成。本卡不构成实现授权或发布许可。
