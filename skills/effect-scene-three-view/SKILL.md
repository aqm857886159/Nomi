---
name: effect-scene-three-view
description: "生成同一场景的三个不同视角参考图，方便后续镜头切换时不穿帮。 用户要求场景三视图时使用。"
license: Apache-2.0
disable-model-invocation: true
metadata:
  nomi:
    version: 1.0.0
    label: 场景三视图
    selectable-in-workbench: false
    tools: []
    required-providers:
    - image
    library:
      kind: effect
      title:
        zh-CN: 场景三视图
        en: Scene views
      summary:
        zh-CN: "生成同一场景的三个不同视角参考图，方便后续镜头切换时不穿帮。"
        en: "Three views of one place, so the background still matches when the camera moves."
      appliesTo:
      - image
      group:
        zh-CN: 场景
        en: Scene
      slots:
      - token: '{场景}'
        reference: scene
      source:
        url: https://github.com/PicoTrex/Awesome-Nano-Banana-images/blob/2558bf0bb825be150c5d1aeab918cd90004882d3/README.md
        revision: 2558bf0bb825be150c5d1aeab918cd90004882d3
        author: https://x.com/Error_HTTP_404/status/1960405116701303294
        changes: Nomi-authored adaptation of the cited reference-editing pattern, with subject, composition and continuity
          constraints; the exact adapted formula has not been tested in Nomi. Upstream media demonstrates the original case
          only.
        evidence:
        - https://x.com/Error_HTTP_404/status/1960405116701303294
        - https://x.com/Error_HTTP_404
      preview:
        path: assets/cover.png
        type: image
        provenance: illustration
---

以参考中的{场景}为同一空间，制作正视、侧视与俯视三格场景设定。保持门窗位置、主体比例、材质和光线方向一致。每格表现同一空间，不要画成三个不同房间。
