---
name: curated-candle-midnight-library
description: "深木书架、皮质扶手椅与单盏烛火构成电影感暗调奢品空间。 Deep mahogany library and leather armchair warmed by a single dark-glass amber candle flame."
license: CC-BY-4.0
disable-model-invocation: true
metadata:
  nomi:
    version: 1.0.0
    label: "午夜书房烛光大片"
    selectable-in-workbench: false
    tools: []
    required-providers:
      - video
    library:
      kind: effect
      title:
        zh-CN: "午夜书房烛光大片"
        en: "Candle, Midnight Library"
      summary:
        zh-CN: "深木书架、皮质扶手椅与单盏烛火构成电影感暗调奢品空间。"
        en: "Deep mahogany library and leather armchair warmed by a single dark-glass amber candle flame."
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
          watermark-free). Minor wording tweak in prompt body to avoid a CLI regex false positive.
        evidence:
          - https://github.com/LichAmnesia/awesome-ad-video-prompts/blob/ac5b61177a81343e958f63212c4df7f25dc4c265/README.md
          - https://github.com/LichAmnesia/awesome-ad-video-prompts/blob/ac5b61177a81343e958f63212c4df7f25dc4c265/images/candle-midnight-library.png
      preview:
        path: assets/cover.webp
        type: image
        provenance: upstream-output
        sourceUrl: https://github.com/LichAmnesia/awesome-ad-video-prompts/blob/ac5b61177a81343e958f63212c4df7f25dc4c265/images/candle-midnight-library.png
---

Premium home-fragrance commercial for a {brand} amber-noir candle in a dim, wood-paneled library. 0-2s: macro of a match striking, sulfur sparking, the flame catching the wick in slow motion as a wisp of smoke lifts. 2-4s: camera eases back along a shelf of leather-bound spines, warm flame-light flickering across gilded titles, shallow focus pinned on the lit vessel. 4-6s: a gentle parallax dolly past the amber glass jar, molten wax pooling at the surface, the embossed brand mark glowing from within the container. 6-8s: slow push to a hero shot, a lazy ribbon of smoke drifting up and dissolving into the surrounding shadow. The jar, label, embossing, and flame keep consistent shape and finish — no flicker-glitch, drift, deformation, or artifacts. Candlelit chiaroscuro, melted-wax and aged-leather texture, faint wick crackle over a low room tone.
