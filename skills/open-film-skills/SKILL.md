---
name: open-film-skills
description: "Open Film Skills 开源影视技能合集（Apache-2.0，22 项技能分类整合为单包索引）。涵盖编剧导演分镜、人物/场景/道具资产合同、8 大电影类型视觉语言（赛博/史诗/奇幻/恐怖/黑色/爱情/战争/武侠）、女性影像美学、短剧五列分镜与视频生产、实验古风/硬科幻/3D 白模预演（纯知识层，无脚本与大媒体）。按需检索对应分类参考。"
license: Apache-2.0
metadata:
  nomi:
    version: "1.4.0"
    label: "Open Film 技能合集"
    author: "62656456 & Open Film Skills contributors"
    selectable-in-workbench: true
    tools: []
    required-providers: [text, image, video]
    library:
      kind: skill
      indexTier: search-only
      title:
        zh-CN: "拍摄与分镜参考"
        en: "Filmmaking & storyboard guides"
      summary:
        zh-CN: "Apache-2.0 影视全流程 22 项技能合集：导演分镜、资产合同、8 大类型视觉、人像美学、短剧控制、古风/硬科幻/白模预演。"
        en: "22 Apache-2.0 open film skills consolidated: story/storyboard, asset contracts, 8 genre visual languages, portrait aesthetics, short-drama & previs."
      creatorSummary:
        zh-CN: "22 项影视拍摄参考合集：分镜、类型视觉风格、人像光线、短剧节奏与镜头草图。"
        en: "22 film craft guides covering storyboarding, genre visual styles, portrait lighting, short drama, and rough blocking."
      appliesTo:
        - text
        - image
        - video
      group:
        zh-CN: "导演"
        en: "Directing"
      slots: []
      source:
        url: "https://github.com/62656456/ai-film-skills/tree/5fda5740853969c3dcb690b5b386dd1acc4c5f02"
        revision: "5fda5740853969c3dcb690b5b386dd1acc4c5f02"
        author: "62656456 & Open Film Skills contributors"
        changes: "Consolidated 22 upstream SKILL.md modules (19 standard + 3 experimental) under categorized references/ with frontmatter stripped; stripped all 47 Python scripts, openai.yaml files, images, videos, fonts and zips; preserved Apache-2.0 LICENSE and THIRD_PARTY_NOTICES.md."
        evidence:
          - "https://github.com/62656456/ai-film-skills/blob/5fda5740853969c3dcb690b5b386dd1acc4c5f02/SKILL_CATALOG.md"
          - "https://github.com/62656456/ai-film-skills/blob/5fda5740853969c3dcb690b5b386dd1acc4c5f02/COMMERCIAL_USE.md"
          - "https://github.com/62656456/ai-film-skills/blob/5fda5740853969c3dcb690b5b386dd1acc4c5f02/LICENSE"
      preview:
        path: assets/cover.jpg
        type: image
        provenance: upstream-output
        sourceUrl: "https://github.com/freestylefly/awesome-gpt-image-2/blob/1622bb6547f7044acfcc7391af548e72d1b47029/data/images/case395.jpg"
---
# Open Film Skills — 22 项影视技能合集

本包整合自 `62656456/ai-film-skills` @ `5fda57408539`（Apache-2.0），将 19 项常规技能与 3 项实验技能归类收敛为单个 `search-only` 知识包；已剥离全部脚本、`openai.yaml` 与大体积媒体。

> **配套教学图库（仅外链登记，未入仓）**：`62656456/ai-film-knowledge-base` @ `7fccce827b38e58bc96603076e558449cd9c1534`（`CC-BY-4.0`，105 篇作者原创笔记 + 696 张原创教学插图）见 `ATTRIBUTION.md`。
> **第三方说明**：见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)（含外部未授权 `xianxia-visual-director` 排除说明、FCML 机制研究来源与 `web-design-director` 检查清单出处）。

## 使用方式

按当前创作需求只打开对应分类下的 1–2 个 `GUIDE.md` 及其子参考，避免一次加载全量 22 项。

## 分类目录

### 编剧、导演与分镜 (Story & Directing)

| 技能 | 职责 | 入口 |
|---|---|---|
| `director-agent` | 编剧、改稿、对白诊断、导演方案 | [GUIDE](references/story-and-directing/director-agent/GUIDE.md) |
| `ai-storyboard-director` | 起中终观看画框、摄影与六模块提示词、FCML 索引 | [GUIDE](references/story-and-directing/ai-storyboard-director/GUIDE.md) |

### 人物、场景与道具资产 (Assets)

| 技能 | 职责 | 入口 |
|---|---|---|
| `character-asset` | 人物身份、外形、视图与状态合同 | [GUIDE](references/assets/character-asset/GUIDE.md) |
| `scene-asset` | 场景拓扑、空间锚点、光源与材质连续性 | [GUIDE](references/assets/scene-asset/GUIDE.md) |
| `prop-asset` | 道具结构、比例、可见面与新旧状态 | [GUIDE](references/assets/prop-asset/GUIDE.md) |

### 类型视觉语言（8 项） (Genre Visual Language)

| 技能 | 职责 | 入口 |
|---|---|---|
| `cyberpunk-design` | 赛博朋克：身体与技术、功能光源、空间层级 | [GUIDE](references/genre-visual-language/cyberpunk-design/GUIDE.md) |
| `epic-design` | 史诗：地形、建筑、群体与尺度秩序 | [GUIDE](references/genre-visual-language/epic-design/GUIDE.md) |
| `fantasy-design` | 奇幻：魔法来源、作用目标与环境反馈 | [GUIDE](references/genre-visual-language/fantasy-design/GUIDE.md) |
| `horror-design` | 恐怖：异常证据、威胁显露与可读暗部 | [GUIDE](references/genre-visual-language/horror-design/GUIDE.md) |
| `noir-design` | 黑色犯罪：秘密、压力与明暗信息 | [GUIDE](references/genre-visual-language/noir-design/GUIDE.md) |
| `romance-design` | 爱情：距离、视线、接触与双向行动 | [GUIDE](references/genre-visual-language/romance-design/GUIDE.md) |
| `war-design` | 战争：光色空间、军事装备、小队画面 | [GUIDE](references/genre-visual-language/war-design/GUIDE.md) |
| `wuxia-design` | 武侠：兵器、步法、支撑与东方空间 | [GUIDE](references/genre-visual-language/wuxia-design/GUIDE.md) |

### 人像美学 (Portrait Aesthetics)

| 技能 | 职责 | 入口 |
|---|---|---|
| `female-image-aesthetics` | 神态、动作成因、服装场景、光色与摄影表现 | [GUIDE](references/portrait-aesthetics/female-image-aesthetics/GUIDE.md) |

### 生产、短剧控制、研究与辅助 (Production & Research)

| 技能 | 职责 | 入口 |
|---|---|---|
| `produce-ai-video` | 视频生成统筹、选片、剪辑、声音与审查修复 | [GUIDE](references/production-and-research/produce-ai-video/GUIDE.md) |
| `ai-short-drama-production` | 短剧五列分镜与六模块母提示词 | [GUIDE](references/production-and-research/ai-short-drama-production/GUIDE.md) |
| `d-official-market-analysis` | 题材、平台、受众与制作机会研究 | [GUIDE](references/production-and-research/d-official-market-analysis/GUIDE.md) |
| `d-data-analysis-semantic-layer` | 知识来源、版本、冲突与写入审核 | [GUIDE](references/production-and-research/d-data-analysis-semantic-layer/GUIDE.md) |
| `web-design-director` | 网页/应用界面设计与审核辅助（附 Vercel MIT 清单来源） | [GUIDE](references/production-and-research/web-design-director/GUIDE.md) |

### 实验视觉与白模预演（3 项） (Experimental)

| 技能 | 职责 | 入口 |
|---|---|---|
| `guofeng-visual-director` | 古风文化依据、生活空间、人物器物与光色 | [GUIDE](references/experimental/guofeng-visual-director/GUIDE.md) |
| `hard-sci-fi-visual-director` | 硬科幻物理工程推导、机甲与世界观视觉 | [GUIDE](references/experimental/hard-sci-fi-visual-director/GUIDE.md) |
| `whitebox-previs-executor` | 3D 白模机位与基础走位预演规约 | [GUIDE](references/experimental/whitebox-previs-executor/GUIDE.md) |

## 文字示例

已保留 9 份纯文字参考示例于 `references/examples/`。
