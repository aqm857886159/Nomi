---
name: effect-camera-14
description: "借门框、窗框或拱门把主体圈在画面中央，增加纵深层次与窥视感。 用户要求画框构图时使用。"
license: MIT
disable-model-invocation: true
metadata:
  nomi:
    version: 1.0.0
    label: 画框构图
    selectable-in-workbench: false
    tools: []
    required-providers:
    - image
    library:
      kind: effect
      title:
        zh-CN: 画框构图
        en: Frame-within-frame
      summary:
        zh-CN: "借门框、窗框或拱门把主体圈在画面中央，增加纵深层次与窥视感。"
        en: "Let a doorway, window or arch frame the subject, for depth and a sense of looking in."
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

{主体} framed through a doorway / window / arch, a natural border around them
