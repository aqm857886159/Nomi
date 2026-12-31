---
name: curated-expectation-vs-reality-candle
description: "昏暗室内火柴点燃小烛芯的写实瞬间，为反差幽默短片铺垫起点。 Dimly lit real-world match strike on a tiny tealight framing a candid expectation-gap gag."
license: CC-BY-4.0
disable-model-invocation: true
metadata:
  nomi:
    version: 1.0.0
    label: "微弱烛火反差开场"
    selectable-in-workbench: false
    tools: []
    required-providers:
      - video
    library:
      kind: effect
      title:
        zh-CN: "微弱烛火反差开场"
        en: "Expectation Vs Reality Candle"
      summary:
        zh-CN: "昏暗室内火柴点燃小烛芯的写实瞬间，为反差幽默短片铺垫起点。"
        en: "Dimly lit real-world match strike on a tiny tealight framing a candid expectation-gap gag."
      appliesTo:
        - video
      group:
        zh-CN: 广告
        en: Advertising
      slots:
        - token: '{product}'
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
          - https://github.com/LichAmnesia/awesome-ad-video-prompts/blob/ac5b61177a81343e958f63212c4df7f25dc4c265/images/expectation-vs-reality-candle.png
      preview:
        path: assets/cover.webp
        type: image
        provenance: upstream-output
        sourceUrl: https://github.com/LichAmnesia/awesome-ad-video-prompts/blob/ac5b61177a81343e958f63212c4df7f25dc4c265/images/expectation-vs-reality-candle.png
---

Two-beat trend format, hard snap-zoom cut between halves. 0-3s labeled EXPECTATION: a dim cluttered apartment, a hand lights a cheap generic candle that sputters a weak guttering flame and barely glows; muted desaturated grade, flat ambient hum. A hard whip-pan and snap-zoom drive straight into the smoking wick. 3-8s labeled REALITY: the same room reborn warm and golden — a {product} soy candle in a ribbed amber jar burns a tall steady flame, a soft bokeh wall of fairy lights behind it, a glassy melted wax pool and faint heat-shimmer rising; a hand drifts close to feel the warmth. Cinematic firelight flicker dancing on the face and walls, cozy wood crackle and a contented sigh. The jar holds the same shape, ribbed glass pattern, and label across both beats — no deformation, drift, double flame, or artifacts.
