---
name: curated-try-on-eyewear-street-spin
description: "街景自然光下转身展示墨镜贴合度、镜片反光与穿搭气场。 Street-level eyewear try-on spin showing frame fit, lens reflections, and outfit motion."
license: CC-BY-4.0
disable-model-invocation: true
metadata:
  nomi:
    version: 1.0.0
    label: "街头墨镜试戴转身"
    selectable-in-workbench: false
    tools: []
    required-providers:
      - video
    library:
      kind: effect
      title:
        zh-CN: "街头墨镜试戴转身"
        en: "Try-On Eyewear Street Spin"
      summary:
        zh-CN: "街景自然光下转身展示墨镜贴合度、镜片反光与穿搭气场。"
        en: "Street-level eyewear try-on spin showing frame fit, lens reflections, and outfit motion."
      appliesTo:
        - video
      group:
        zh-CN: 广告
        en: Advertising
      slots:
        - token: '{brand}'
          reference: text
      source:
        url: https://github.com/LichAmnesia/awesome-ad-video-prompts/blob/ac5b61177a81343e958f63212c4df7f25dc4c265/README.md
        revision: ac5b61177a81343e958f63212c4df7f25dc4c265
        author: LichAmnesia
        changes: >-
          Nomi adds bilingual title, summary, group, and CC-BY-4.0 attribution. Uses the upstream
          author-generated still resized to max 1024px WebP (visually verified trademark-clean and
          watermark-free).
        evidence:
          - https://github.com/LichAmnesia/awesome-ad-video-prompts/blob/ac5b61177a81343e958f63212c4df7f25dc4c265/README.md
          - https://github.com/LichAmnesia/awesome-ad-video-prompts/blob/ac5b61177a81343e958f63212c4df7f25dc4c265/images/try-on-eyewear-street-spin.png
      preview:
        path: assets/cover.webp
        type: image
        provenance: upstream-output
        sourceUrl: https://github.com/LichAmnesia/awesome-ad-video-prompts/blob/ac5b61177a81343e958f63212c4df7f25dc4c265/images/try-on-eyewear-street-spin.png
---

Outdoor handheld selfie, stylish woman on a busy sunlit sidewalk holding a small {brand} eyewear case, casual try-on review energy. 0-2s: she snaps the case open to camera and lifts the sunglasses out, mouthing 'okay, let's see.' 2-4s: she slides them on in one smooth motion, lifts her chin, and checks her reflection in the shop window beside her. 4-6s: a quick 180 spin showing the frames in profile, hair lifting in the breeze, then back to a confident smirk at the lens. 6-8s: she lowers the glasses an inch and peeks over the top, both eyebrows raised. Bright midday sun with crisp shadows, real street bokeh behind her, a streak of lens flare across the frames. Frames hold consistent shape and tint, no deformation, drift, or artifacts. Implied sound: street chatter, a small approving 'oh yeah.'
