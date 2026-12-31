---
name: curated-scuffed-soles-clean-strike
description: "磨损旧鞋甩镜切换为防水跑鞋踩过积水的前后对比广告。 Horizontal before-after sneaker ad transitioning from battered soles to clean water-repellent runners on wet pavement."
license: CC-BY-4.0
disable-model-invocation: true
metadata:
  nomi:
    version: 1.0.0
    label: "旧鞋甩镜防水新鞋对比"
    selectable-in-workbench: false
    tools: []
    required-providers:
      - video
    library:
      kind: effect
      title:
        zh-CN: "旧鞋甩镜防水新鞋对比"
        en: "Scuffed Soles, Clean Strike"
      summary:
        zh-CN: "磨损旧鞋甩镜切换为防水跑鞋踩过积水的前后对比广告。"
        en: "Horizontal before-after sneaker ad transitioning from battered soles to clean water-repellent runners on wet pavement."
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
          trademarked upstream cover with a Nomi-generated brand-clean local-output 16:9 WebP cover
          (gemini-nano-banana-3-ext @ 2K, visually verified logo-free and watermark-free).
        evidence:
          - https://github.com/LichAmnesia/awesome-ad-video-prompts/blob/ac5b61177a81343e958f63212c4df7f25dc4c265/README.md
      preview:
        path: assets/cover.webp
        type: image
        provenance: local-output
---

Horizontal cinematic before-after ad. SUBJECT: footwear — battered old sneakers replaced by {product} water-repellent runners. 0–2s (low side-tracking macro beside the foot, dull overcast light, gritty texture): a worn sneaker on wet pavement, sole peeling, gray water seeping through a split seam as it flexes mid-step. 2–3s (hard whip-pan interrupt, a gust of displaced air): motion blur smears across the frame. 3–7s (same tracking stride, now in {product} shoes, one droplet in slow motion): a water bead strikes the toecap and rolls off, catching a low golden sun, the foot landing clean and sure on the same wet street. 7–10s (dolly pulls wide): a confident full-stride silhouette against the glistening road. FIDELITY: the sneaker holds one consistent shape, colorway, eyelet count, and stitching pattern across beats — no deformation, sole morphing, extra eyelets, or logo drift. SOUND: wet squelch, the whip-pan whoosh, a crisp confident footfall.
