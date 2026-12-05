# APIMart 内置旧模型下架名单（待用户点头）

> 状态：只出名单，未动生产代码。用户 12-05「老模型可以下架一批了」。名单由协调核过、用户点头后，再按本文末的文件清单删。
> 范围：APIMart 一家（设置里「对话 25 · 图片 26 · 视频 31 · 音频 11」那一排）。其他内置家（kie / runninghub / fal / runway …）不在本表，整家去留是另一件事。

## 你只要判断

**要不要推翻 11-07 那条「最新代和上一代都留」？** 不推翻，只能下 1 个（Nano Banana 第一代）；推翻，再多下 5 个「上一代、没有独有能力」的（GPT Image 2.5 两档、DeepSeek V4 Flash、Gemini 3.5 Flash、Suno Sounds V5.5），外加 Suno V5.5（上游文档已不列这个版本）。推荐：两批一起下，Kling 3.0 Turbo 暂留。

## 依据从哪来

| 依据 | 怎么拿的 | 结果 |
|---|---|---|
| 内置目录全集 | 空目录跑一遍 `applyBuiltinSeeds`，导出每行 vendor / kind / key / 档位 / 档案 | APIMart 文本 25、图片 26、视频 31、音频 10 |
| 各模型能力 | 每个候选和替代者的档案（`getArchetypeById` + `specializeArchetypeForVendor(…, "apimart")`）逐模式导出参考槽上限、时长、清晰度、比例、变体 | 见下表「独有能力」一列 |
| 代际 | `tests/fixtures/apimart/model-generations*.json`（11-07 用户拍板的代际表） | 只有 Nano Banana 第一代、`nomi-audio` 在 `older` |
| 上游还在不在 | `pnpm run radar:models`（12-05 00:28 本机跑）；APIMart 公开价目索引 `api.apimart.ai/api/pricing/models/all`（免费 GET，不带 key）；Suno 三页官方文档 | 媒体车道「我们种了、供应商没列」= 0；文本车道没查成（缺凭据）。价目索引里我们的 APIMart 行全在（`doubao-` / Suno 只是命名别名）。**索引在 ≠ 能调**（`deepseek-v3.2` 先例），所以这条只用来排除，不用来证明活着 |
| 价格 | APIMart 公开单模型价目接口（免费 GET） | 只在决定会被价格翻转的行上写 |
| 使用量 | `pnpm run intake:radar`（12-05 再跑：超时 280s，**没查成**）；遥测事件结构 `electron/telemetry/telemetryEvents.ts:99` | **未验证：缺按模型的使用量**——`generation.completed` 只带 `capability` 与 `modelClass`，不带具体模型（隐私设计），所以就算雷达跑通也数不出某个模型用了多少次 |
| 新上的模型 | issue aqm857886159/Nomi#1481（到 12-04） | 目录里只有 `gemini-omni-1.2-flash-ext` 在那张单上，不进名单 |

## 名单

### 第一批：不碰任何旧拍板（11-07 代际表里本来就是「更老一代」）

| 模型 | 类别 | 下架理由 | 替代它的现役模型 | 依据 |
|---|---|---|---|---|
| Nano Banana（`gemini-2.5-flash-image-preview`） | 图片 | ① 同家族有更新版本，旧版没有独有能力 | Nano Banana 2（`gemini-3.1-flash-image-preview`）；要便宜选 Nano Banana Lite Ext | 能力：文生 + 改图，参考图 ≤10、比例 11 档、无清晰度档；Nano Banana 2 是参考图 ≤14、比例 15 档（含它全部 11 档）、1K/2K/4K，严格包含。代际表 `older`。价：它 $0.008/张，Lite Ext 同价 $0.008，2.1 Ext 1K $0.012——没有价格独有优势。上游：价目索引仍列着（不是死模型，是被新版完全覆盖） |

### 第二批：要推翻 11-07「上一代也留」才能下

| 模型 | 类别 | 下架理由 | 替代它的现役模型 | 依据 |
|---|---|---|---|---|
| GPT Image 2.5 Flare（`gpt-image-2.5-flare`） | 图片 | ① 上一代，没有独有能力 | GPT Image 2.6 Flare | 两者档案逐项相同：文生 + 改图，参考图 ≤16，比例 15 档，1K/2K/4K，背景、质量五档全同；官方价目逐项相同（文本入 5 / 图入 8 / 图出 30 美元每百万 token） |
| GPT Image 2.5 Sunburst（`gpt-image-2.5-sunburst`） | 图片 | ① 同上 | GPT Image 2.6 Sunburst | 同上，价目逐项相同 |
| DeepSeek V4 Flash（`deepseek-v4-flash`） | 对话 | ① 上一代，没有独有能力 | DeepSeek V4.1 Flash | V4.1 更便宜（入 0.229 / 出 0.914 vs 0.343 / 1.029 美元每百万 token）且多了看图；V4 Flash 不能看图。未核：上下文长度（目录没声明）。**它带着 `autoTextPriority: 1`（自动选对话模型时排第一），下架要把这个角色同一提交挪给 V4.1 Flash** |
| Gemini 3.5 Flash（`gemini-3.5-flash`） | 对话 | ① 上一代，没有独有能力 | Gemini 3.8 Flash | 两者都能看图、都收 PDF；3.8 价格一半（入 0.6 / 出 3 vs 1.2 / 7.2）。**它带着 `autoImageReader: true`（自动读图时用它），下架要同一提交挪给 3.8 Flash** |
| Suno Sounds V5.5（`suno-sounds-v5.5`） | 音频 | ① 上一代，没有独有能力；② 疑似上游已撤 | Suno Sounds V6 | 档案相同：单发 / 循环、BPM 1–300、调性 24 档。APIMart 音效文档 08-30 写「version v5/v5.5」，今天只剩「`v6` / `v6-wild` / `v6-mini`」。②未验证：没真调用（不发付费请求） |
| Suno V5.5（`suno-v5.5`） | 音频 | ② 疑似上游已撤 | Suno V6 | APIMart 生成文档 08-30 写 `version=v5.5`，今天版本枚举只剩 `v6` / `v6-wild` / `v6-mini`；续写文档同样只列 v6。V5.5 档案里的续写 / 翻唱 / 自定义模式**不是独有能力**：APIMart 文档里 V6 也有自定义模式（`custom=true`）和续写，是我们 V6 档案没声明全（另起一单补 V6 档案，不在本次）。注意 APIMart 上 V5.5 只有 1 条生成路由，续写 / 翻唱本来就走不到 APIMart。②未验证：没真调用 |

### 按规则能下、但推荐暂留

| 模型 | 类别 | 为什么按规则能下 | 为什么推荐暂留 |
|---|---|---|---|
| 可灵 3.0 Turbo（`kling-3.0-turbo`） | 视频 | 能力被可灵 4.0 完全包含（比例、720p/1080p、3–15 秒、首帧） | 1080p 每秒 $0.143，可灵 4.0 是 $0.21，便宜 32%；4.0 Flash 只有 720p。而且仓库里的真实旧项目样本（`tests/fixtures/old-user-data/projects/v0.24.1-readonly-open`）就有节点用着它，说明它当过默认 |

### 不下架（有独有能力 / 用户点名保留 / 不算重复）

| 模型 | 类别 | 留的理由 |
|---|---|---|
| Seedream 4.5 | 图片 | 4K 与参考图 ≤14；5.0 Pro / 5.5 最高 2K、≤10 张 |
| Qwen-Image 2.0 | 图片 | 改图参考图 ≤4；3.0 是 ≤3（勉强算独有，记一笔） |
| GPT Image 2 | 图片 | 用户 11-07 点名「image2留着」（代际表 `userKept`） |
| Seedance 2.0 | 视频 | 4K，以及快速 / 迷你两个便宜变体；2.5 最高 1080p。用户 11-07「Seedance 2.0 肯定要接」 |
| 可灵 3.0 | 视频 | 4K 档、负面提示词、声音开关；4.0 都没有 |
| Wan 2.7 | 视频 | 负面提示词（3.0 没有）；其余被 3.0 包含。独有能力很薄，下一轮可再看 |
| Hailuo 2.3 | 视频 | 1080p（H3 只有 768P / 2K）与快速变体 |
| Vidu Q3 / Q3 Pro / Q3 Turbo | 视频 | Q4 还是预览版，且没有文生视频、没有 1–2 秒；Q3 还有种子和混合变体 |
| Omni-Flash-Ext（Gemini Omni 1.1） | 视频 | 1:1 比例（1.2 只有 16:9 / 9:16） |
| Veo 3.1（Ext）与 Veo 3.1 Fast / Quality 官方 | 视频 | 不是重复：Ext 有参考图模式和 Lite 变体，官方通道有时长 4/6/8 与声音开关 |
| Grok Imagine 1.5（Ext）与 Grok Imagine Video 1.5 官方 | 视频 | 不是重复：参数面不同（Ext 6–30 秒、参考图 ≤7；官方 1–15 秒、1080p） |
| Nano Banana 2.1 / Lite 与各自 Ext | 图片 | 不是重复：能力相同但通道不同、价差 2–4 倍（Ext 便宜），属于「双通道」，按 09-29 裁决不并 |
| Gemini Omni 1.2 Flash 与 Ext | 视频 | 同上；Ext 还在 #1481 新上清单里 |
| 声音（`nomi-audio`） | 音频 | 代际表里是 `older`，但它是 APIMart 唯一的配音 + 转写行，目录里没有替代；下了配音和转写就断 |
| 其余所有现役最新代 | — | 不是旧模型 |

**重复（理由 ③）：没有找到。** 同一 APIMart 模型两行的情况在 09-29 渠道合并时已清掉；现存的成对行都是「同模型不同通道」，价格或参数面不同，不算重复。

**上游已撤（理由 ②）：没有一行能证实。** 雷达媒体车道 0 行；文本车道没查成（缺 `APIMART_API_KEY`），文本一律「未验证」。Suno V5.5 两行只有文档证据，标「疑似、未验证」。

## 推荐先下哪一批

一次下第一批 + 第二批，共 7 行，同一个 PR（P1：同一提交删干净）。理由：

1. 第二批的 6 行没有一行能给创作者多一样东西——要么被新版逐项包含且更便宜，要么上游文档已经不列。留着只让选择器更长、让人多选错一次。
2. 11-07 的「上一代也留」是为了给新代没覆盖的能力留后路；第二批恰好是新代已完全覆盖的那几行，推翻它们不伤那条规矩的本意。有独有能力的上一代（Seedance 2.0、Seedream 4.5、可灵 3.0 …）照留。
3. 可灵 3.0 Turbo 暂留：价格是真优势。

如果用户只想保守下一点：只下第一批（1 行）。

## 下架后各类剩几个（APIMart）

| 类别 | 现在 | 只下第一批 | 两批都下 |
|---|---|---|---|
| 对话 | 25 | 25 | 23 |
| 图片 | 26 | 25 | 23 |
| 视频 | 31 | 31 | 31 |
| 音频 | 10（设置里显示 11） | 10 | 8 |

设置里那排数字是**模型框**的行数（`src/workbench/settings/ModelBoxOrderSection.tsx:71`，所有已接的家按模型身份合并后计数），不是 APIMart 种子数。音频多出的 1 行推断是「本地转写（离线）」（`local-speech`，不用钥匙，总在）——读码推断，没在真机核。所以下架后设置里显示的数 = 上表减去的行数，前提是用户没接别的家提供同一模型。

**同一模型别的家还在的情况**：kie 也种了 Suno V5.5 / Suno Sounds V5.5 和 GPT Image 2.5 两档；kie 的 `nano-banana`、Runway 的 `gemini_2.5_flash` 也是 Nano Banana 第一代（已是 legacy 档；身份表 `electron/shared/modelCanonicalIds.ts:43-48` 把三者合成一个「nano banana」）。所以 `modelCanonicalIds.ts` 里这些身份行要留到兄弟行也走了才删。只摘 APIMart 行，接了这些家的用户模型框里还会看到它们。要不要一起摘，取决于「内置只走 APIMart」那条路线怎么处理别家——不在本次。

## 老用户怎么过

> 证据全文（带文件:行号、已验证 / 读码推断）：调查线笔记 `side-session-notes/…/retire-old-models-old-user-path.md`。下面只写结论；关键两处（节点模型格、Agent 偏好清掉）我已回读源码核过。

### 今天的代码遇到「目录里找不到的模型」实际怎么做

| 场景 | 现在发生什么 | 好不好 |
|---|---|---|
| 打开老项目，图片 / 视频节点用着被摘的模型 | 节点存的旧 key 不变；但模型格**显示成「自动 · 〈现役模型〉」**——选项清单头部塞了一项值为空的「自动」（`InlineParameterBar.tsx:221-225`），找不到旧行时选中值正好是空串，就被它冒充。参数面板退回通用项（读码推断）。音频节点显示「选择模型」 | **坏**：用户以为在用 X，点生成却撞下线。这个毛病今天对已退役的 Sora 2 / Imagen 4 老节点同样存在 |
| 看历史结果 | 不受影响：结果存在节点自己的 result / history 里，出处面板原样印旧 key（读码推断） | 好（只是显示 key 不显示名字） |
| 再生成 | 执行侧抛 `Model is retired: <key>`（在查钥匙之前）→ 失败卡「这个模型已经下线了 / 换个模型就能继续」，按钮「换个模型」只是点开下拉（`generationFailureKinds.ts:132`、`NodeErrorReport.tsx:148-157`）。**不说换成谁** | 半好：说清了下线，没说替代 |
| 默认图片 / 视频模型正好被摘（设置页那两行 #1796 在改，以合入后为准） | 新节点**静默落「自动 · X」**（`useNodeModelAutoSelect.ts:219-229`）；设置页如实显示「已不可用 · 用自动（X）」，偏好文件不清；Agent 建分镜那条路不取第一行，回头问用户 | 基本可以，缺「换成谁」 |
| Agent 对话模型正好被摘（底栏 #1797 在改，以合入后为准） | 底栏重载清单时偏好不在就**悄悄清掉**，退回自动选（`useAgentPanelV4Data.ts:177-183`）；优化提示词 / 翻译 / 文本节点等走严格路径的，在清掉之前会看到「模型未配置 · 去模型接入」，不说下线也不说换谁。`modelSuccessorDepth` 只认跨供应商血缘，同一家换代表达不了 | **坏**：静默换人，或给错的话 |
| `nomi-audio` 被摘 | 转写不断（按模式找，有本地离线转写兜底）；**配音整条断**，APIMart 里没有别的配音行 | 所以 `nomi-audio` 不进名单 |

**用真实旧数据核过（已验证，跑过）**：`seedOldUserData` 拷出 `curated/v0.24.1-apimart` 与 `builtin-connection/v0.24.0-builtin-plain` 两份真实旧目录，跑真 `ensureBuiltinModelSeeds()`，再模拟摘 Nano Banana 第一代：行和两条 mapping 被摘、用户停用 / 改名的其它行原样、幂等；摘后 `findExecutableModel` 抛 `Model is retired`。另外实测：**curated 清单不同提交删，下次启动行和 mapping 会被插回来**——所以「同一提交删干净」不是讲究，是必须。真实老项目夹具里只有 Seedance 2.0 和可灵 3.0 Turbo 被节点用到，两者都不在推荐下架名单里；名单 7 行都没有真实老项目夹具覆盖，批准后要补一份。

### 推荐做法（批准后的 PR 一起做）

目标三件：选择器不再出现；已有节点能看、能换；再生成时说清换哪个。

1. **一张表、一个主人**：新建中立层 `electron/shared/retiredModels.ts`，每行 `vendorKey · modelKey · successor?`。主进程摘行、渲染层模型格、失败卡、Agent / 文本偏好都读它；`seedBuiltins.ts` 里那几张平铺的 `RETIRED_*` 清单改成从它派生，摘行时**按 modelKey 连带摘 mapping**（不再手抄 mapping id，漏一条就是孤儿）。门岗：表里的 key 不得仍在 curated 清单里，后继必须是现役同类行。
2. **节点模型格**：找不到行且表里登记了 → 显示原名 + 「已下线」小标（照视频拆解「转写模型」已有的做法 `deconstructLegChoice.ts:35-36`），不再被「自动 · X」冒充。
3. **失败卡**：`model-retired` 有后继时主按钮写「换成 X」，复用现成的「换成同能力另一个」动作，点一下才换、不自动跑（换模型可能换价，沿用 10-06 拍板）；没后继退回「换个模型」。不改执行侧错误串。
4. **Agent / 文本偏好**：表命中时把偏好改写成后继，而不是清掉；严格路径同理。**等 #1797 合入后再改底栏**。默认生成模型两行同理**等 #1796**。
5. **不用捷径**：不要把旧 key 挂到新行的 `modelAlias` 上——执行侧和选择器都认 alias，老节点会**静默改发新模型**（换价、换参数），违反「点一下才换」。

第 2、3 条是可见改动，按 P5 要先出样张拍板（节点模型格的「已下线」小标、失败卡的「换成 X」），这是交用户的一项。

为什么推荐「真摘 + 换成 X」而不是「藏起来但照跑」：名单 7 行的替代都是**逐项包含且不更贵**的现役行，一键换过去创作者不丢东西；而「藏起来但照跑」要新造一档目录状态，还得继续维护没人能选的合同，上游一旦真撤还是要再摘一次。代价要说清：除 Suno V5.5 两行外，这几行上游**今天还能调**（没有证据说死了），摘掉后老节点从「点生成能出」变成「要先点一下换成 X」。

### 回答「默认 / Agent 正好是被下架的，升级后落到哪」

- 默认图片模型 = GPT Image 2.5 两档或 Nano Banana 第一代：今天新节点落「自动」（自动梯队首选 GPT Image 2.6 Sunburst，`src/config/autoGenerationModel.ts`）；做完第 4 条后设置页写「已下线 · 换成 GPT Image 2.6 …」。
- Agent 对话模型 = DeepSeek V4 Flash / Gemini 3.5 Flash：今天被悄悄清成自动；做完第 4 条后改写成 V4.1 Flash / 3.8 Flash。另外自动选对话模型的第一顺位（`autoTextPriority`）和自动读图（`autoImageReader`）两个角色同一提交挪过去，否则自动选会落到别的家。

## 批准后要动的文件（按明确清单，不按 grep 批量删）

删行 / 改声明（下架本体，按批准的名单裁剪）：
- `electron/catalog/apimartImages.ts`：删 Nano Banana 第一代、GPT Image 2.5 Flare / Sunburst 的 curated 行。
- `electron/catalog/apimartTexts.ts`：删 DeepSeek V4 Flash、Gemini 3.5 Flash；`autoTextPriority` 挪给 V4.1 Flash、`autoImageReader` 挪给 3.8 Flash。
- `electron/catalog/apimartAudios.ts`：删 Suno V5.5、Suno Sounds V5.5。
- `electron/catalog/seedModelIdentity.ts`：从分档表里删这几个 key。
- `electron/catalog/seedBuiltins.ts`、`electron/catalog/builtinOwnedFields.ts`：退役清单改从 `retiredModels.ts` 派生，摘行连带 mapping。
- `src/config/autoGenerationModel.ts`、`src/config/modelBoxDefaults.ts`：从自动梯队与默认顺序表删 2.5 两档与 Nano Banana 第一代。
- `tests/fixtures/apimart/model-generations*.json`、`electron/catalog/apimartLatestContracts.test.ts`、`apimartLatestMediaContracts.test.ts`：代际表与「上一代不得 legacy」断言同步（第二批就是推翻这条）。
- **不动**：`electron/shared/modelCanonicalIds.ts`（kie / Runway 兄弟行共用身份）；档案文件 `nanoBanana.ts`、`gptImage25.ts`、`sunoAudio.ts`（kie / Runway 还在用）；`nomi-audio` 及 `src/config/models.ts` 的静态后备。

新增 / 改（老用户体验，见上「推荐做法」）：
- 新增 `electron/shared/retiredModels.ts` 与对应门岗测试；把临时老数据核验改成正式的 `electron/catalog/retiredModels.oldUser.test.ts`（用 `seedOldUserData`），并补一份「节点用着被下架模型」的老项目夹具。
- `src/workbench/generationCanvas/nodes/NodeParameterControls.tsx`、`InlineParameterBar.tsx`、`useNodeModelAutoSelect.ts`、`NodeErrorReport.tsx`、`useSameCapabilityAlternative.ts`、`sameCapabilityAlternative.ts`、`electron/shared/generationFailureKinds.ts`、`src/i18n/locales/generationCommon.ts`（zh / en）——先样张拍板再写。
- `electron/ai/textBrainResolver.ts`；`src/workbench/ai/v4/useAgentPanelV4Data.ts`（等 #1797）；`src/workbench/settings/DefaultGenerationModelsSection.tsx`、`src/i18n/locales/settings.ts`（等 #1796）。

建议拆两步：第一步（不碰 #1796 / #1797 的文件）= 表 + 摘行 + 节点模型格 + 失败卡；第二步等两个 PR 合入后补 Agent 偏好与设置页。第一步就要带上节点模型格修正，否则下架当天老节点就会显示假的「自动 · X」。

## 后续（不在本次）

- Suno V6 档案没声明全：APIMart 文档里 V6 有自定义模式与续写，我们只声明了基础模式。
- 已退役的 Sora 2 / Imagen 4 老节点今天也被「自动 · X」冒充，随第一步一起修好。
