---
name: curated-cold-brew-pour-cascade
description: "黑底逆光下冰块玻璃杯壁水珠密集挂壁，放大冰凉爽冽视觉刺激。 High-contrast chilled glass tumbler packed with clear ice cubes and sparkling condensation beads."
license: CC-BY-4.0
disable-model-invocation: true
metadata:
  nomi:
    version: 1.0.0
    label: "冰萃咖啡瀑布特写"
    selectable-in-workbench: false
    tools: []
    required-providers:
      - video
    library:
      kind: effect
      title:
        zh-CN: "冰萃咖啡瀑布特写"
        en: "Cold Brew Pour Cascade"
      summary:
        zh-CN: "黑底逆光下冰块玻璃杯壁水珠密集挂壁，放大冰凉爽冽视觉刺激。"
        en: "High-contrast chilled glass tumbler packed with clear ice cubes and sparkling condensation beads."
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
          - https://github.com/LichAmnesia/awesome-ad-video-prompts/blob/ac5b61177a81343e958f63212c4df7f25dc4c265/images/cold-brew-pour-cascade.png
      preview:
        path: assets/cover.webp
        type: image
        provenance: upstream-output
        sourceUrl: https://github.com/LichAmnesia/awesome-ad-video-prompts/blob/ac5b61177a81343e958f63212c4df7f25dc4c265/images/cold-brew-pour-cascade.png
---

Macro hero of an iced cold brew in a tall faceted highball on a dark slate counter. 0-2s: a single ice cube tumbles in slow motion, splash beads suspended mid-air, fresh condensation crawling down the glass; 2-4s: a thin amber ribbon of {product} cold brew pours from a copper carafe and braids into clear water, smoky coffee tendrils blooming downward like ink; 4-6s: the camera eases back to reveal the full glass capped with pale crema, a mint sprig, and a brand-debossed coaster bearing the {brand} logo. 100mm macro on a slow motorized dolly-in, settling into a gentle ease-out. Single low side-window key, warm rim light skimming the rim, deep crushed shadows. The glass facets and ice hold exact shape, the liquid stream stays one continuous body with no deformation, drift, popping, or rendering artifacts. Implied sound: ice clink, soft fizz, the hush of the pour.
