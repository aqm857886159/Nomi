---
name: curated-sneaker-tissue-reveal
description: "哑光黑鞋盒慢启与衬纸翻开的特写，放大期待感与触感音效。 Slow lid lift and crisp tissue-paper pull inside a matte black box for tactile ASMR tension."
license: CC-BY-4.0
disable-model-invocation: true
metadata:
  nomi:
    version: 1.0.0
    label: "黑盒掀纸揭幕开箱"
    selectable-in-workbench: false
    tools: []
    required-providers:
      - video
    library:
      kind: effect
      title:
        zh-CN: "黑盒掀纸揭幕开箱"
        en: "Sneaker Tissue Reveal"
      summary:
        zh-CN: "哑光黑鞋盒慢启与衬纸翻开的特写，放大期待感与触感音效。"
        en: "Slow lid lift and crisp tissue-paper pull inside a matte black box for tactile ASMR tension."
      appliesTo:
        - video
      group:
        zh-CN: 广告
        en: Advertising
      slots:
        - token: '{brand}'
          reference: text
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
          - https://github.com/LichAmnesia/awesome-ad-video-prompts/blob/ac5b61177a81343e958f63212c4df7f25dc4c265/images/sneaker-tissue-reveal.png
      preview:
        path: assets/cover.webp
        type: image
        provenance: upstream-output
        sourceUrl: https://github.com/LichAmnesia/awesome-ad-video-prompts/blob/ac5b61177a81343e958f63212c4df7f25dc4c265/images/sneaker-tissue-reveal.png
---

Eye-level three-quarter on a matte black shoebox for {brand} {product} limited sneakers, set on warm oak with a slanted window beam crossing the frame. 0-2s: hands lift the lid free with crisp cardboard friction, dust motes drifting and glinting in the light shaft. 2-4s: fingertips peel back two layers of cream tissue paper with a slow papery crinkle, each fold unfurling to expose the toe cap and laces. 4-6s: the sneaker is cradled out and rotated once so raking studio light travels across the suede nap and the glossy heel counter, laces swinging gently. 6-8s: a thumb presses the cushioned midsole and it visibly springs back into shape. Cinematic golden-hour glow, shallow depth of field, tactile cardboard-and-paper ASMR. The sneaker keeps a consistent silhouette, colorway, stitching, and eyelet count throughout; no warping, extra eyelets, melted laces, or artifacts.
