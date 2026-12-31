---
name: curated-coffee-bloom-resurrection
description: "从黯淡冷清到热气翻涌的咖啡萃变过程，突出香气与层次。 Visual shift from quiet flat coffee to a lively fresh bloom with rising aroma and crema."
license: CC-BY-4.0
disable-model-invocation: true
metadata:
  nomi:
    version: 1.0.0
    label: "咖啡萃取前后对比"
    selectable-in-workbench: false
    tools: []
    required-providers:
      - video
    library:
      kind: effect
      title:
        zh-CN: "咖啡萃取前后对比"
        en: "Coffee Bloom Resurrection"
      summary:
        zh-CN: "从黯淡冷清到热气翻涌的咖啡萃变过程，突出香气与层次。"
        en: "Visual shift from quiet flat coffee to a lively fresh bloom with rising aroma and crema."
      appliesTo:
        - video
      group:
        zh-CN: 广告
        en: Advertising
      slots:
        - token: '{brand}'
          reference: text
      source:
        url: https://github.com/LichAmnesia/awesome-ad-video-prompts/blob/ac5b61177a81343e958f63212c4df7f25dc4c265/README.md
        revision: ac5b61177a81343e958f63212c4df7f25dc4c265
        author: LichAmnesia
        changes: >-
          Nomi adds bilingual title, summary, group, and CC-BY-4.0 attribution. Uses the upstream
          author-generated still resized to max 1024px WebP (visually verified trademark-clean and
          watermark-free).
        evidence:
          - https://github.com/LichAmnesia/awesome-ad-video-prompts/blob/ac5b61177a81343e958f63212c4df7f25dc4c265/README.md
          - https://github.com/LichAmnesia/awesome-ad-video-prompts/blob/ac5b61177a81343e958f63212c4df7f25dc4c265/images/coffee-bloom-resurrection.png
      preview:
        path: assets/cover.webp
        type: image
        provenance: upstream-output
        sourceUrl: https://github.com/LichAmnesia/awesome-ad-video-prompts/blob/ac5b61177a81343e958f63212c4df7f25dc4c265/images/coffee-bloom-resurrection.png
---

7am desk, 9:16. A cold mug of yesterday's coffee sits in flat gray office light — a dull skin on the surface, no steam, no life. [0-2s] slow dolly-in on that scummy surface, ungraded and lifeless, dust hanging in the still air. [2-4s] a hand lifts the dead mug out of frame and a fresh pour from the {brand} bottle streams down in macro: the dark jet hits the cup, the bloom rises and folds, golden window light raking across it. [4-6s] steam curls in volumetric backlight, crema swirling in a tight slow rotation, roasted beans crisp in foreground bokeh; the grade pushes warm, saturated, appetizing. Liquid physics stay consistent throughout, the cup keeps its exact shape, rim, and handle — no warping, melting, level-drift, or surface artifacts. Implied sound: a quiet pour, the first satisfied sip.
