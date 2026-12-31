---
name: curated-dull-skin-to-glow
description: "微距肤质前后切换，直白呈现水润光泽与细腻纹理变化。 Macro complexion transition contrasting dull dryness against hydrated, luminous skin texture."
license: CC-BY-4.0
disable-model-invocation: true
metadata:
  nomi:
    version: 1.0.0
    label: "肌肤暗沉到透亮对比"
    selectable-in-workbench: false
    tools: []
    required-providers:
      - video
    library:
      kind: effect
      title:
        zh-CN: "肌肤暗沉到透亮对比"
        en: "Dull Skin To Glow"
      summary:
        zh-CN: "微距肤质前后切换，直白呈现水润光泽与细腻纹理变化。"
        en: "Macro complexion transition contrasting dull dryness against hydrated, luminous skin texture."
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
          - https://github.com/LichAmnesia/awesome-ad-video-prompts/blob/ac5b61177a81343e958f63212c4df7f25dc4c265/images/dull-skin-to-glow.png
      preview:
        path: assets/cover.webp
        type: image
        provenance: upstream-output
        sourceUrl: https://github.com/LichAmnesia/awesome-ad-video-prompts/blob/ac5b61177a81343e958f63212c4df7f25dc4c265/images/dull-skin-to-glow.png
---

Extreme beauty macro, 9:16. A cheek in cold morning light — skin tired and dry, fine flaking at the surface, pores honest, a gray-green cast. [0-2s] static macro, shallow focus, every dull texture detail rendered truthfully, no smoothing. [2-4s] a fingertip presses a single pearl of {brand} serum and glides it across the cheek; the droplet catches light and spreads into a thin film. [4-7s] the skin shifts to a soft hydrated bounce, fine lines easing, a healthy warm-gold sheen blooming under a beauty-dish key with a catchlight in the down. [7-8s] a slight pull-back reveals a calm, even, luminous complexion. Same face geometry, same freckles, same bone structure across the whole shot — no plastic over-smoothing, melting, or facial drift. Implied sound: a gentle tap of fingertip on skin, a soft exhale.
