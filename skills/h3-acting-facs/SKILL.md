---
name: h3-acting-facs
description: "MiniMax H3 FACS 4-zone facial muscle acting recipes (30 emotions mapped to visible brow/eye/mouth/jaw signals), listening reaction chains, group reaction waves, punctuation-to-body translation, and dialogue density/spatial-anchor guides for short dramas. Distinct from h3-storyboard-guide."
license: MIT
metadata:
  nomi:
    version: 1.0.0
    selectable-in-workbench: true
    tools: []
    required-providers: []
    library:
      kind: skill
      indexTier: search-only
      title:
        zh-CN: H3 四区微表情表演配方
        en: H3 FACS acting recipes
      summary:
        zh-CN: 面向 MiniMax H3 短剧的四区肌肉表演配方（眉/眼/口/颌，30 种高频情绪）、听戏五步链、群戏波浪反应与台词标点身体化指南。
        en: 30 MiniMax H3 emotion recipes mapped to visible brow/eye/mouth/jaw muscles, listening reaction chains, and punctuation-to-body rules.
      creatorSummary:
        zh-CN: "面向 MiniMax H3 的 30 种高频情绪微表情配方，细致到眉、眼、口、颌与听戏反应。"
        en: "30 MiniMax H3 micro-expression recipes mapping brow, eye, mouth, and jaw cues for believable acting."
      appliesTo:
        - video
        - text
      group:
        zh-CN: 导演
        en: Directing
      slots: []
      source:
        url: https://github.com/lixiaoxiao9888-create/forest-laoli-h3/blob/b7618696e8fa699585842a0aeead87c64207fdaa/forest-laoli-h3/references/acting-facs.md
        revision: b7618696e8fa699585842a0aeead87c64207fdaa
        author: H3 Short-Drama Director contributors
        changes: >-
          Extracted the non-overlapping FACS acting, listening, dialogue-density, spatial-anchor, atmosphere/light,
          four-axis camera, and lexicon-cleanup references from forest-laoli-h3 under MIT license. Added Nomi
          metadata.nomi.library (indexTier: search-only), stripped scripts/ and redundant storyboard/pipeline docs
          (owned by h3-storyboard-guide).
        evidence:
          - https://github.com/lixiaoxiao9888-create/forest-laoli-h3/blob/b7618696e8fa699585842a0aeead87c64207fdaa/forest-laoli-h3/references/acting-recipes.md
          - https://github.com/lixiaoxiao9888-create/forest-laoli-h3/blob/b7618696e8fa699585842a0aeead87c64207fdaa/LICENSE
      preview:
        path: assets/cover.jpg
        type: image
        provenance: upstream-output
        sourceUrl: https://github.com/sirioberati/ai-filmmaking-camera-control-seedance-2-5/blob/602aa2348b0ae67589ce533fff571adced724811/environments/23-directional-blue-amber.png
---

> Nomi: This skill complements `h3-storyboard-guide` with **acting & micro-expression craft** for MiniMax H3 (and generalizes well to other dramatic video models). Duration, resolution, and reference limits follow the model selected in Nomi.

# H3 FACS Acting & Performance Recipes

Video models like **MiniMax H3** ignore abstract psychological labels (`nervous`, `sad`, `coldly`) and drop negations (`no tears`, `expressionless`), rendering the bare root word instead. Always translate emotion into **visible muscle motion** across four zones.

## 1. The 4-Zone Muscle Framework (`眉 · 眼 · 口 · 颌`)

- **Brows (`眉`):** emotion direction (`her brows pull together`, `the inner ends of her brows lift`, `her eyebrows rise`).
- **Eyes (`眼`):** sincerity cue (`the outer corners of her eyes tighten` = real smile; flat skin around eyes = fake smile; `her upper lids lift, more white showing` = shock/fear).
- **Mouth (`口`):** attitude (`the corners of her mouth lift/pull down`, `her mouth stretches sideways` = polite fake smile, `her lips press into a thin line`).
- **Jaw (`颌`):** force/tension (`her jaw muscles stand out`, `the skin of her chin creases`, `her jaw goes slack`).

## 2. Hard Rules

1. **No AU codes, no psychological labels.** Write visible motion only.
2. **Use visible counts, not vague adverbs.** Replace `slightly` / `very` with countable or physical consequences (`her lips part by a finger's width`, `the teacup rattles against the saucer`, `a single crease between her brows`).
3. **Bind action to shot size.** Extreme close-up fits eyes/mouth/fingertips only; never write walking steps or full-arm gestures in a tight close-up.
4. **No negations, no metaphors.** Write `her face stays still, her eyes fixed on the wall` instead of `no emotion` or `like a stone`.
5. **Split emotional turns across shots.** H3 blends multi-stage emotions inside one shot; shoot 3 beats (hold → crack → release) with a brief still beat in between.

## 3. Listening & Reaction Shots

For non-speaking characters (often 70% of short-drama cuts), walk at least 3 of the 5 steps:
`① trigger pause → ② gaze shift → ③ breath shift → ④ physical leak (swallow, whitening knuckle) → ⑤ afterbeat`.
For 3+ people in one frame, stagger reactions by **timing, intensity, and direction** (wave, never synchronized row).

## Reference Library

| File | Scope |
|---|---|
| `references/acting-facs.md` | Full 4-zone muscle table, visible-count conversions, shot-size framing bounds |
| `references/acting-recipes.md` | **30 high-frequency short-drama emotions** → ready-to-use H3 muscle phrases |
| `references/acting-listen.md` | 5-step listening chain, group reaction waves, gaze rules, punctuation-to-body map |
| `references/dialogue-density.md` | Dialogue pacing & density guidelines for H3 |
| `references/spatial-anchor-and-hold.md` | Spatial anchors & end-state hold rules |
| `references/atmosphere-and-light.md` | Atmosphere & lighting cues for dramatic mood |
| `references/h3-lexicon-cleanup.md` | Lexicon cleanup (negations, metaphors, meta-words to strip) |
| `references/camera-four-axis-h3.md` | 4-axis camera phrasing tailored to H3 |
