---
name: effect-camera-11
description: "高帧率慢动作拉长关键动作瞬间，放大水花、衣摆与表情细节。 用户要求慢动作升格时使用。"
license: MIT
disable-model-invocation: true
metadata:
  nomi:
    version: 1.0.0
    label: 慢动作升格
    selectable-in-workbench: false
    tools: []
    required-providers:
    - video
    library:
      kind: effect
      title:
        zh-CN: 慢动作升格
        en: Slow-mo overcrank
      summary:
        zh-CN: "高帧率慢动作拉长关键动作瞬间，放大水花、衣摆与表情细节。"
        en: "Stretch the key moment: water, cloth and faces in slow motion."
      appliesTo:
      - video
      group:
        zh-CN: 运镜
        en: Camera
      slots:
      - token: '{impact/shatter}'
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

Extreme slow motion on the instant of {impact/shatter}, debris suspended mid-air

Keep the subjects, impact or shatter event, setting, lighting, color, and continuity unchanged. Change only the playback speed and suspended-debris timing described here.
