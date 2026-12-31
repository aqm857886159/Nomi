---
name: effect-camera-05
description: "低机位仰视拍出人物高大与压迫感，适合英雄出场或气势拉满的瞬间。 用户要求仰拍起势时使用。"
license: MIT
disable-model-invocation: true
metadata:
  nomi:
    version: 1.0.0
    label: 仰拍起势
    selectable-in-workbench: false
    tools: []
    required-providers:
    - video
    library:
      kind: effect
      title:
        zh-CN: 仰拍起势
        en: Low-angle hero
      summary:
        zh-CN: "低机位仰视拍出人物高大与压迫感，适合英雄出场或气势拉满的瞬间。"
        en: "Shoot from low down so the subject towers over the frame. Made for entrances."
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

Low angle looking up at the standing {主体} against the sky, slow tilt up

Keep the standing subject’s identity, appearance, clothing, sky setting, lighting, color, and continuity unchanged. Change only the low-angle view and slow tilt described here.
