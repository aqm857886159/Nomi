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

**同一模型别的家还在的情况**：kie 也种了 Suno V5.5 / Suno Sounds V5.5 和 GPT Image 2.5 两档；kie 的 `nano-banana`、runninghub 的 `gemini_2.5_flash` 也是 Nano Banana 第一代（已是 legacy 档）。只摘 APIMart 行，接了这些家的用户模型框里还会看到它们。要不要一起摘，取决于「内置只走 APIMart」那条路线怎么处理别家——不在本次。

## 老用户怎么过

（待老用户路径调查线回报后补全，见下。）

## 批准后要动的文件（初稿，按明确清单，不按 grep 批量删）

待老用户一节定下做法后列全。已知必动：

- `electron/catalog/apimartImages.ts`、`apimartTexts.ts`、`apimartAudios.ts`：删对应 curated 行。
- `electron/catalog/seedBuiltins.ts`：退役清单加 key 与 mapping id（与 curated 互斥，同提交）。
- `electron/catalog/seedModelIdentity.ts`：从分档表里删。
- `electron/shared/modelCanonicalIds.ts`：确认 kie 等兄弟行还用不用这些身份，再决定删不删。
- `src/config/autoGenerationModel.ts`、`src/config/modelBoxDefaults.ts`：从自动梯队与默认顺序表里删 2.5 两档与 Nano Banana 第一代。
- `electron/catalog/apimartTexts.ts`：`autoTextPriority` 挪到 V4.1 Flash、`autoImageReader` 挪到 3.8 Flash。
- `tests/fixtures/apimart/model-generations*.json` 与 `electron/catalog/apimartLatest*Contracts.test.ts`：代际表同步。
- 档案（`nanoBanana.ts`、`gptImage25.ts`、`sunoAudio.ts` 的 v5.5 部分）：只有确认没有别家还用才删。
