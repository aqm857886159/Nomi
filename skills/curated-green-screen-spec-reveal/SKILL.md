---
name: curated-green-screen-spec-reveal
description: "干净绿幕背景下直视镜头举瓶口播，方便二次抠像叠加参数卖点。 Clean chroma-green presenter shot holding an unbranded bottle for easy spec-card compositing."
license: CC-BY-4.0
disable-model-invocation: true
metadata:
  nomi:
    version: 1.0.0
    label: "绿幕手持产品讲解"
    selectable-in-workbench: false
    tools: []
    required-providers:
      - video
    library:
      kind: effect
      title:
        zh-CN: "绿幕手持产品讲解"
        en: "Green-Screen Spec Reveal"
      summary:
        zh-CN: "干净绿幕背景下直视镜头举瓶口播，方便二次抠像叠加参数卖点。"
        en: "Clean chroma-green presenter shot holding an unbranded bottle for easy spec-card compositing."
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
          - https://github.com/LichAmnesia/awesome-ad-video-prompts/blob/ac5b61177a81343e958f63212c4df7f25dc4c265/images/green-screen-spec-reveal.png
      preview:
        path: assets/cover.webp
        type: image
        provenance: upstream-output
        sourceUrl: https://github.com/LichAmnesia/awesome-ad-video-prompts/blob/ac5b61177a81343e958f63212c4df7f25dc4c265/images/green-screen-spec-reveal.png
---

Locked-off medium shot, creator centered against a flat chroma background, bright even key light. 0-2s: she gestures to her open empty palm beside her, eyebrows up, mid-sentence presenter energy. 2-3s: matte-black {brand} over-ear headphones materialize above the palm with a soft pop and a thin blue rim-light flare, hovering and settling. 3-5s: she flicks her wrist and the headphones rotate a slow 180° in mid-air — exposed driver, stitched headband, and cushioned earcups each catching the studio key as they pass; crisp white feature-callout chips slide in beside the hinge and driver, then fade. 5-6s: the headphones drop neatly into her cupped hand and she gives a confident nod. Snappy whoosh on the spawn, soft click on the catch, subtle contact shadow grounding the float. The headphones keep identical geometry, hinge angle, and matte finish throughout — no warping, ghosting, jitter, drift, or artifacts.
