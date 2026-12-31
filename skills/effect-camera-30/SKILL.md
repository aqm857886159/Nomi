---
name: effect-camera-30
description: "垂直 90 度正俯拍的上帝视角，清晰展示地面走位、格局与几何对称。 用户要求上帝视角时使用。"
license: MIT
disable-model-invocation: true
metadata:
  nomi:
    version: 1.0.0
    label: 上帝视角
    selectable-in-workbench: false
    tools: []
    required-providers:
    - video
    library:
      kind: effect
      title:
        zh-CN: 上帝视角
        en: God's-eye top-down
      summary:
        zh-CN: "垂直 90 度正俯拍的上帝视角，清晰展示地面走位、格局与几何对称。"
        en: "Look straight down at 90 degrees to show movement, layout and symmetry."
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

Top-down overhead on a pattern/maze, {主体} tiny within it

Keep the pattern or maze geometry, the subject’s identity and placement, lighting, color, and continuity unchanged. Change only the top-down overhead viewpoint and scale described here.
