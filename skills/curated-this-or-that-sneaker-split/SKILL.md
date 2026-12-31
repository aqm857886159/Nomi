---
name: curated-this-or-that-sneaker-split
description: "竖屏中线分屏对比旧帆布鞋与缓震跑鞋的起跳回弹效果。 Vertical split-screen comparison pitting a worn canvas shoe against cushioned performance runners on push-off."
license: CC-BY-4.0
disable-model-invocation: true
metadata:
  nomi:
    version: 1.0.0
    label: "竖屏分屏鞋款回弹对比"
    selectable-in-workbench: false
    tools: []
    required-providers:
      - video
    library:
      kind: effect
      title:
        zh-CN: "竖屏分屏鞋款回弹对比"
        en: "This Or That Sneaker Split"
      summary:
        zh-CN: "竖屏中线分屏对比旧帆布鞋与缓震跑鞋的起跳回弹效果。"
        en: "Vertical split-screen comparison pitting a worn canvas shoe against cushioned performance runners on push-off."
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
          Nomi adds bilingual title, summary, group, and CC-BY-4.0 attribution. Replaces the
          trademarked upstream cover with a Nomi-generated brand-clean local-output 9:16 WebP cover
          (gemini-nano-banana-3-ext @ 2K, visually verified logo-free and watermark-free).
        evidence:
          - https://github.com/LichAmnesia/awesome-ad-video-prompts/blob/ac5b61177a81343e958f63212c4df7f25dc4c265/README.md
      preview:
        path: assets/cover.webp
        type: image
        provenance: local-output
---

Hard vertical split-screen with a fixed center divider; left half cool-grey concrete, right half warm-toned hardwood. 0-2s: identical low-angle shots of two feet — left in a generic scuffed canvas trainer, right in crisp {product} performance runners — both planted at the start line, still. 2-4s: synchronized push-off; left foot lands flat with a dull heavy thud and a puff of dust, right foot rolls heel-to-toe as the foam midsole visibly compresses then rebounds in crisp slow motion. 4-6s: the divider slides left and the right side floods the frame for a hero tracking shot of the runner mid-stride, knit upper flexing and laces snapping taut in directional rim light. Punchy high-contrast lighting, gym-floor squeak and a springy impact thump. Both shoes hold consistent silhouette, tread pattern, and colorway across every cut — no deformation, drift, swapped sides, or artifacts.
