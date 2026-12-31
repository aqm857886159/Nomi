---
name: curated-sneaker-wet-concrete
description: "暮色雨后湿滑路面跑鞋踏水溅花与霓虹反光动效广告。 Moody dusk streetwear sneaker commercial splashing rain-slicked concrete with neon reflections."
license: CC-BY-4.0
disable-model-invocation: true
metadata:
  nomi:
    version: 1.0.0
    label: "雨夜湿地霓虹跑鞋广告"
    selectable-in-workbench: false
    tools: []
    required-providers:
      - video
    library:
      kind: effect
      title:
        zh-CN: "雨夜湿地霓虹跑鞋广告"
        en: "Sneaker, Wet Concrete"
      summary:
        zh-CN: "暮色雨后湿滑路面跑鞋踏水溅花与霓虹反光动效广告。"
        en: "Moody dusk streetwear sneaker commercial splashing rain-slicked concrete with neon reflections."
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

High-end sneaker commercial for the {brand} flagship silhouette on rain-slicked concrete at dusk. 0-2s: low-angle macro of the outsole pressing down, water displacing in a fine crown of droplets, neon shop signs smearing in the reflection underfoot. 2-4s: a fast lateral tracking dolly follows the shoe mid-stride, heavy motion blur on the background while the upper, mesh, and stitching stay tack-sharp. 4-6s: the wearer plants and pivots; the camera whips into a tight orbit catching the heel silhouette, a streak of magenta rim light wrapping the shoe. 6-8s: slow push into a hero freeze, mist settling, a single drop falling from the lace tip. The shoe keeps consistent shape, colorway, panel layout, and trim placement across every frame — no deformation, drift, doubling, or artifacts. Moody cyan-magenta lighting, wet rubber and technical-mesh texture, distant city hum and one crisp footstep.
