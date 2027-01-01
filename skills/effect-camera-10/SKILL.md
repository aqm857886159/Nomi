---
name: effect-camera-10
description: "带自然呼吸晃动的手持紧跟镜头，拉出追逐或纪实临场紧张感。 用户要求手持跟拍时使用。"
license: MIT
disable-model-invocation: true
metadata:
  nomi:
    version: 1.0.0
    label: 手持跟拍
    selectable-in-workbench: false
    tools: []
    required-providers:
    - video
    library:
      kind: effect
      title:
        zh-CN: 手持跟拍
        en: Handheld chase
      summary:
        zh-CN: "带自然呼吸晃动的手持紧跟镜头，拉出追逐或纪实临场紧张感。"
        en: "Follow close with a natural handheld sway, for a chase or a documentary feel."
      appliesTo:
      - video
      group:
        zh-CN: 运镜
        en: Camera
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

Tight handheld POV behind the running {主体}, frame jolting, lagging half a step

Keep the running subject’s identity, appearance, clothing, setting, lighting, color, and continuity unchanged. Change only the handheld POV, jolts, and half-step lag described here.
