---
name: curated-product-before-after
description: 通过擦镜转场展示同一产品的清洁变化。 用户要求清洁前后对比时使用。
license: CC-BY-4.0
disable-model-invocation: true
metadata:
  nomi:
    version: 1.0.0
    label: 清洁前后对比
    selectable-in-workbench: false
    tools: []
    required-providers:
      - video
    library:
      kind: effect
      title:
        zh-CN: 清洁前后对比
        en: Sneaker Out Of Mud
      summary:
        zh-CN: 通过擦镜转场展示同一产品的清洁变化。
        en: Show before-and-after cleaning on the same product with a wipe transition.
      appliesTo:
        - video
      group:
        zh-CN: 广告
        en: Advertising
      slots:
        - token: '{产品名}'
          reference: subject
      source:
        url: >-
          https://github.com/LichAmnesia/awesome-ad-video-prompts/blob/ac5b61177a81343e958f63212c4df7f25dc4c265/README.md
        revision: ac5b61177a81343e958f63212c4df7f25dc4c265
        author: LichAmnesia
        changes: >-
          Nomi adds Chinese task labels, reference slots and review criteria; fixed subjects are parameterized where
          noted.
        evidence:
          - >-
            https://github.com/LichAmnesia/awesome-ad-video-prompts/blob/ac5b61177a81343e958f63212c4df7f25dc4c265/README.md
      preview:
        path: assets/cover.png
        type: image
        provenance: illustration
---

Studio-to-hero transformation, 1:1. Open on a battered white sneaker caked in dried mud under harsh flat overcast — scuffed, gray, joyless. [0-2s] locked low-angle hero shot, dust motes drifting, fully desaturated. [2-3s] a passing cloth swipes the lens for a fast whip-pan wipe transition, motion-blur smearing the frame. [3-6s] the wipe clears to reveal the same {产品名} silhouette spotless and crisp — knit texture sharp, midsole bright white, a soft rim light tracing the laces against clean studio key. [6-8s] slow orbit around the heel, micro-reflections gliding across fresh mesh, ground shadow tight and grounded. The shoe keeps identical proportions, logo placement, eyelet count, and lace pattern across both states — no deformation, morphing, or invented detailing. Implied sound: a stiff brush sweep, the clean snap of laces pulled tight.
