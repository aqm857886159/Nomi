---
name: effect-camera-20
description: "让前景物体自然虚化形成柔和框边，把视线牢牢锁在清晰的中后景主体上。 用户要求前景虚化时使用。"
license: MIT
disable-model-invocation: true
metadata:
  nomi:
    version: 1.0.0
    label: 前景虚化
    selectable-in-workbench: false
    tools: []
    required-providers:
    - image
    library:
      kind: effect
      title:
        zh-CN: 前景虚化
        en: Foreground bokeh
      summary:
        zh-CN: "让前景物体自然虚化形成柔和框边，把视线牢牢锁在清晰的中后景主体上。"
        en: "Blur what is close to the lens into a soft border, and hold the eye on the subject behind it."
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

Out-of-focus foreground (leaves / lights) drifting across, {主体} sharp behind
