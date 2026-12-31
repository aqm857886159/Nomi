---
name: effect-camera-16
description: "左右严格对称、主体居中，拍出庄重、仪式感或冷静克制的视觉秩序。 用户要求绝对对称时使用。"
license: MIT
disable-model-invocation: true
metadata:
  nomi:
    version: 1.0.0
    label: 绝对对称
    selectable-in-workbench: false
    tools: []
    required-providers:
    - image
    library:
      kind: effect
      title:
        zh-CN: 绝对对称
        en: Absolute symmetry
      summary:
        zh-CN: "左右严格对称、主体居中，拍出庄重、仪式感或冷静克制的视觉秩序。"
        en: "Center the subject and mirror both sides, for a formal, calm order."
      appliesTo:
      - image
      group:
        zh-CN: 构图
        en: Composition
      slots:
      - token: '{主体}'
        reference: subject
      source:
        url: https://github.com/jnMetaCode/ai-shortfilm-prompts/blob/f21500e5946973949c6bbf02e67e0c21b2e63a35/templates/camera-move-library.md
        revision: f21500e5946973949c6bbf02e67e0c21b2e63a35
        author: jnMetaCode
        changes: Nomi adds Chinese task labels, reference slots and review criteria; fixed subjects are parameterized where
          noted.
        evidence:
        - https://github.com/jnMetaCode/ai-shortfilm-prompts/blob/f21500e5946973949c6bbf02e67e0c21b2e63a35/templates/camera-move-library.md
      preview:
        path: assets/cover.png
        type: image
        provenance: illustration
---

Dead-center symmetrical composition, {主体} on the central axis, sides mirrored
