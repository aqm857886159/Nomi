---
name: effect-camera-06
description: "高机位俯瞰整片人群或环境，一镜交代空间格局与渺小感。 用户要求俯拍众生时使用。"
license: MIT
disable-model-invocation: true
metadata:
  nomi:
    version: 1.0.0
    label: 俯拍众生
    selectable-in-workbench: false
    tools: []
    required-providers:
    - video
    library:
      kind: effect
      title:
        zh-CN: 俯拍众生
        en: High-angle crowd
      summary:
        zh-CN: "高机位俯瞰整片人群或环境，一镜交代空间格局与渺小感。"
        en: "Look down on a crowd or a whole place and show the layout in one shot."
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

High overhead looking straight down, {主体} small within a larger pattern

Keep the subject’s identity, appearance, clothing, the larger pattern, lighting, color, and continuity unchanged. Change only the overhead viewpoint and scale described here.
