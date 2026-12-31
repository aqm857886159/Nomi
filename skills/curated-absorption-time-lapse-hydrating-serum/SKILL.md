---
name: curated-absorption-time-lapse-hydrating-serum
description: "上下分屏连接滴落瞬间与肌肤表面吸收变化，量化保湿卖点。 Split macro sequence linking a clear serum droplet on glass to rapid skin absorption below."
license: CC-BY-4.0
disable-model-invocation: true
metadata:
  nomi:
    version: 1.0.0
    label: "精华吸收延时演示"
    selectable-in-workbench: false
    tools: []
    required-providers:
      - video
    library:
      kind: effect
      title:
        zh-CN: "精华吸收延时演示"
        en: "Absorption Time-Lapse: Hydrating Serum"
      summary:
        zh-CN: "上下分屏连接滴落瞬间与肌肤表面吸收变化，量化保湿卖点。"
        en: "Split macro sequence linking a clear serum droplet on glass to rapid skin absorption below."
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
          - https://github.com/LichAmnesia/awesome-ad-video-prompts/blob/ac5b61177a81343e958f63212c4df7f25dc4c265/images/absorption-time-lapse-hydrating-serum.png
      preview:
        path: assets/cover.webp
        type: image
        provenance: upstream-output
        sourceUrl: https://github.com/LichAmnesia/awesome-ad-video-prompts/blob/ac5b61177a81343e958f63212c4df7f25dc4c265/images/absorption-time-lapse-hydrating-serum.png
---

Beauty-lab feature explainer for a {brand} hydrating face serum, shot like a clinical macro study. 0-2s: extreme macro on one amber droplet hanging off a glass pipette tip, soft diffused softbox light from above, a quiet airy room tone, the droplet trembling then releasing. 2-4s: the drop lands on a smooth skin-toned surface and a compressed time-lapse begins — the liquid fans out in a thin even sheet and visibly sinks downward as tiny surface micro-bubbles dissolve one by one, a slim minimalist progress bar filling along the bottom edge to mark the seconds. 4-6s: the camera lifts smoothly to a 45-degree angle revealing a dewy, fully-absorbed even finish with a single specular highlight gliding across as the surface tilts. The pipette and bottle hold identical shape, amber tint, dropper bulb, and label across every frame — no deformation, liquid stringing, smearing, ghost droplets, or warping glass. Creamy pastel grade, glassy reflections, weightless slow motion throughout.
