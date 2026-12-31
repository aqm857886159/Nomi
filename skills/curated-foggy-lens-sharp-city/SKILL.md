---
name: curated-foggy-lens-sharp-city
description: "雨夜车窗前起雾眼镜与霓虹街景虚实对照，突出清晰视野需求。 Rainy transit window frame contrasting misted eyewear lenses against vivid neon city bokeh."
license: CC-BY-4.0
disable-model-invocation: true
metadata:
  nomi:
    version: 1.0.0
    label: "雨夜雾镜对比街景"
    selectable-in-workbench: false
    tools: []
    required-providers:
      - video
    library:
      kind: effect
      title:
        zh-CN: "雨夜雾镜对比街景"
        en: "Foggy Lens, Sharp City"
      summary:
        zh-CN: "雨夜车窗前起雾眼镜与霓虹街景虚实对照，突出清晰视野需求。"
        en: "Rainy transit window frame contrasting misted eyewear lenses against vivid neon city bokeh."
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
          - https://github.com/LichAmnesia/awesome-ad-video-prompts/blob/ac5b61177a81343e958f63212c4df7f25dc4c265/images/foggy-lens-sharp-city.png
      preview:
        path: assets/cover.webp
        type: image
        provenance: upstream-output
        sourceUrl: https://github.com/LichAmnesia/awesome-ad-video-prompts/blob/ac5b61177a81343e958f63212c4df7f25dc4c265/images/foggy-lens-sharp-city.png
---

Vertical first-person POV ad. SUBJECT: eyewear — fogged old glasses replaced by {product} anti-fog lenses. 0–2s (POV, claustrophobic, faint head-bob): the whole frame is smeared through misted glass on a rain-streaked bus window, neon signs bleeding into useless soft blobs, muffled traffic. 2–4s (POV steady, single squeegee-style wipe of clarity sweeping top-to-bottom): hands lift the old pair away and seat {product} lenses, and a vertical band of crisp focus drags across the frame, neon edges snapping sharp. 4–8s (one slow smooth head-turn pan): the wet city resolves razor-sharp — clean lens reflections, droplets on the window now individually defined, a small confident smile catching warm shop light. FIDELITY: frame shape, lens tint, and the face in any reflection stay consistent — no melting, double pupils, warping, or ghosting. SOUND: rain hush, a soft click as the lenses seat, city ambience pulling into clarity.
