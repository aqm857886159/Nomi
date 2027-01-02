---
name: effect-camera-26
description: "用相似形状、颜色或动作轨迹把两场戏无缝接在一起的匹配转场。 用户要求匹配转场时使用。"
license: MIT
disable-model-invocation: true
metadata:
  nomi:
    version: 1.0.0
    label: 匹配转场
    selectable-in-workbench: false
    tools: []
    required-providers:
    - video
    library:
      kind: effect
      title:
        zh-CN: 匹配转场
        en: Match cut
      summary:
        zh-CN: "用相似形状、颜色或动作轨迹把两场戏无缝接在一起的匹配转场。"
        en: "Join two scenes on a matching shape, color or movement."
      appliesTo:
      - video
      group:
        zh-CN: 运镜
        en: Camera
      slots:
      - token: '{object}'
        reference: text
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

Match cut on a shape/color/motion — a tossed {object} becomes another object/place

Keep the shape, color, and motion bridge legible, and preserve any recurring subject’s identity and clothing. Allow the object or place to change as described; change only the match-cut transition.
