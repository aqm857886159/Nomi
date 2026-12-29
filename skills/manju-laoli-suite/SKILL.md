---
name: manju-laoli-suite
description: "漫剧老李 V9.0.0 工业化短剧/漫剧全流程知识套件（1 总控 + 10 引擎整合为单包索引）。涵盖立项决策、对标采风、剧本开发、角色/场景/道具资产模板、文武戏分镜与空间调度、写实/玄幻打戏规则、投喂稿封装及 C1–C41 质检判据（纯知识层，无脚本）。需要短剧/漫剧工业化管线、Seedance 2.0/2.5/2.6 提示词规约、FACS 微表情或打戏分镜方法论时按需检索。"
license: MIT
metadata:
  nomi:
    version: "9.0.0"
    label: "漫剧老李 V9 套件"
    author: "lixiaoxiao9888-create & Short-Drama Director Suite contributors"
    selectable-in-workbench: true
    tools: []
    required-providers: [text, image, video]
    library:
      kind: skill
      indexTier: search-only
      title:
        zh-CN: "漫剧老李 V9 工业化套件"
        en: "Manju Laoli V9 Industrial Suite"
      summary:
        zh-CN: "整合 1 总控 + 10 子引擎的短剧/漫剧工业化知识库：剧本、资产模板、空间调度、打戏、FACS 与投喂质检规约（纯知识层）。"
        en: "Consolidated V9.0.0 industrial short-drama & manju suite (1 master + 10 engines): script, asset templates, blocking, combat, FACS & QC rules."
      creatorSummary:
        zh-CN: "短剧与漫剧全流程制作参考库，涵盖剧本、资产设定、调度、动作戏与成片质检。"
        en: "End-to-end short-drama production kit covering scripts, asset sheets, blocking, action, and review."
      appliesTo:
        - text
        - image
        - video
      group:
        zh-CN: "创作流程"
        en: "Workflow"
      slots: []
      source:
        url: "https://github.com/lixiaoxiao9888-create/manju-laoli-skill/tree/cbc8e437bf3404b8dad4c0694977e1b954f08127"
        revision: "cbc8e437bf3404b8dad4c0694977e1b954f08127"
        author: "lixiaoxiao9888-create & Short-Drama Director Suite contributors"
        changes: "Consolidated 11 upstream SKILL.md packs into one search-only umbrella skill with references/master/ and references/engines/; stripped all Python/batch/command scripts, mini-workbench launchers, and images."
        evidence:
          - "https://github.com/lixiaoxiao9888-create/manju-laoli-skill/blob/cbc8e437bf3404b8dad4c0694977e1b954f08127/short-drama-director/SKILL.md"
          - "https://github.com/lixiaoxiao9888-create/manju-laoli-skill/blob/cbc8e437bf3404b8dad4c0694977e1b954f08127/LICENSE"
      preview:
        path: assets/cover.jpg
        type: image
        provenance: upstream-output
        sourceUrl: "https://github.com/freestylefly/awesome-gpt-image-2/blob/1622bb6547f7044acfcc7391af548e72d1b47029/data/images/case550.jpg"
---
# 漫剧老李 V9.0.0 工业化短剧/漫剧套件（Knowledge-Only Umbrella）

本包整合自 `lixiaoxiao9888-create/manju-laoli-skill` @ `cbc8e437bf34`（MIT），仅保留纯 Markdown 规则、模板与参考库，已剥离全部 Python 脚本、迷你工作台启动器及图片。

## 在 Nomi 中的使用方式

- **不要整包全量读入**：本套件含 130+ 份参考文档，请按当前阶段只打开 1–3 份相关文档。
- **服从 Nomi 宿主规则**：Nomi 的模型选择、花钱确认、画布锚点与交付方式由 Nomi 宿主负责；原仓提到的「弹卡锁台账 / 启动本地工作台 / 跑 python 机检」在此仅作**人工/模型检查清单**参考，不执行任何外部脚本。
- **涉及 Seedance 模型能力时**：以 Nomi 现行官方能力与 `seedance-2-prompt-guide` 为准。

## 一、10 大子引擎路由表

| 引擎 | 中文定位 | 英文定位 | 入口 |
|---|---|---|---|
| `sd-decision-engine` | 决策引擎 | Context anchoring, emotion anchor table & forbidden-zone whitelist | [GUIDE](references/engines/sd-decision-engine/GUIDE.md) |
| `sd-recon-engine` | 采风引擎 | Source ladder, intel cards & benchmark evidence rules | [GUIDE](references/engines/sd-recon-engine/GUIDE.md) |
| `sd-script-engine` | 剧本引擎 | Six-stage pipeline, dialogue naturalization, shootability & pacing | [GUIDE](references/engines/sd-script-engine/GUIDE.md) |
| `sd-asset-engine` | 资产引擎 | Character diversity/portrait templates, scene grids & prop sheets | [GUIDE](references/engines/sd-asset-engine/GUIDE.md) |
| `sd-storyboard-engine` | 分镜引擎 | Camera system, shot economy, P4.5 previs storyboard & deduction grids | [GUIDE](references/engines/sd-storyboard-engine/GUIDE.md) |
| `sd-combat-engine` | 打戏总引擎 | Combat iron laws, rhythm/load guardrails, hit-stop & VFX mandates | [GUIDE](references/engines/sd-combat-engine/GUIDE.md) |
| `sd-real-engine` | 写实搏击引擎 | Kinetic chain, real fight techniques, defense/evasion & multi-opponent rules | [GUIDE](references/engines/sd-real-engine/GUIDE.md) |
| `sd-xuanhuan-engine` | 玄幻斗法引擎 | Arsenal moves, grand-scale domains, close-quarters & epic battlefield protocols | [GUIDE](references/engines/sd-xuanhuan-engine/GUIDE.md) |
| `sd-feed-engine` | 投喂封装引擎 | Asset mapping, feed gates, segment continuity & engineering language cleanup | [GUIDE](references/engines/sd-feed-engine/GUIDE.md) |
| `sd-qc-engine` | 质检引擎 | Continuity ledger, transition gates, rule taxonomy & sound design templates | [GUIDE](references/engines/sd-qc-engine/GUIDE.md) |

## 二、总控与核心规范索引

- **总控指南（完整 V9.0.0 规约）**：[references/master/GUIDE.md](references/master/GUIDE.md)
- **轻量总图**：[references/WIKI_INDEX.md](references/WIKI_INDEX.md)
- **高频必查参考**：
  - 文武戏双轨与节奏：[duration-and-pacing-law.md](references/master/duration-and-pacing-law.md) · [wenxi-wuxi-storyboard-logic.md](references/master/wenxi-wuxi-storyboard-logic.md)
  - 空间调度与防站错位：[spatial-blocking-ironlaws.md](references/master/spatial-blocking-ironlaws.md) · [blocking-direction.md](references/master/blocking-direction.md)
  - 资产空间与角色规范：[asset-spatial-ledger.md](references/master/asset-spatial-ledger.md) · [character-lineage-and-sheets.md](references/master/character-lineage-and-sheets.md)
  - FACS 微表情与演技：[facs-au-dictionary.md](references/master/facs-au-dictionary.md) · [facs-emotion-recipes.md](references/master/facs-emotion-recipes.md) · [acting-direction.md](references/master/acting-direction.md)
  - 台词与配音：[dialogue-doctor-7d.md](references/master/dialogue-doctor-7d.md) · [dialogue-speed-check.md](references/master/dialogue-speed-check.md) · [dialect-voice-control-dictionary.md](references/master/dialect-voice-control-dictionary.md)
  - 画风与影调圣经：[references/master/style-bible/](references/master/style-bible/style-lock-protocol.md)
  - 平台安全与合规：[platform-safety-compliance-guide.md](references/master/platform-safety-compliance-guide.md)
  - 防翻车与出稿自检：[blooper-prevention-playbook.md](references/master/blooper-prevention-playbook.md) · [prompt-feeding-checklist.md](references/master/prompt-feeding-checklist.md) · [quality-gate-review.md](references/master/quality-gate-review.md)

## 三、9 条核心红线速记（人工/模型核对）

1. **禁字幕括号**：台词不用 `【】` 包裹，改写为 `台词：@角色（语气）：“……”`。
2. **硬切禁定格**：换机位硬切演满末帧直接切；仅尾帧承接时写末 0.5s 稳停定格。
3. **全景全员点名**：全景/远景逐一点名在场角色及方位，不用「众人/双翼」模糊群称。
4. **打斗禁哑巴站桩**：避免连续 ≥3 镜既无攻防动作又无台词。
5. **文武戏双轨时钟**：打戏快切起步 ~1.0s；文戏主力 2.5–4.5s + 反应短切 ~1.0s。
6. **口播语速上限**：>1.2s 镜头台词控制在 `≤6.0 字/秒`，保持口语自然。
7. **禁项极简收敛**：末尾禁项聚焦字幕/水印与不需要的 BGM/旁白，不堆砌反向词。
8. **景别比例适配**：室外大场景优先 16:9 保天际线，避免不当裁切或畸变补顶。
9. **资产板式清晰**：角色多视图保持横向规范排布；常规道具优先单张清晰静物图。
