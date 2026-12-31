---
name: curated-foggy-lens-to-sharp
description: "镜片由厚重水雾瞬间转为通透锐利，直观演示防雾效果。 Side-by-side optical clear-up sweeping heavy condensation off eyeglass lenses to crisp focus."
license: CC-BY-4.0
disable-model-invocation: true
metadata:
  nomi:
    version: 1.0.0
    label: "起雾镜片转清晰对比"
    selectable-in-workbench: false
    tools: []
    required-providers:
      - video
    library:
      kind: effect
      title:
        zh-CN: "起雾镜片转清晰对比"
        en: "Foggy Lens To Sharp"
      summary:
        zh-CN: "镜片由厚重水雾瞬间转为通透锐利，直观演示防雾效果。"
        en: "Side-by-side optical clear-up sweeping heavy condensation off eyeglass lenses to crisp focus."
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
          - https://github.com/LichAmnesia/awesome-ad-video-prompts/blob/ac5b61177a81343e958f63212c4df7f25dc4c265/images/foggy-lens-to-sharp.png
      preview:
        path: assets/cover.webp
        type: image
        provenance: upstream-output
        sourceUrl: https://github.com/LichAmnesia/awesome-ad-video-prompts/blob/ac5b61177a81343e958f63212c4df7f25dc4c265/images/foggy-lens-to-sharp.png
---

First-person optical reveal, 16:9. POV through fogged, smudged eyeglasses in dim indoor light — the room a blurred amber haze, fingerprints catching glare across the field. [0-2s] the blurry POV drifts and the focus hunts, soft and frustrating, edges bleeding. [2-3s] a hand lifts the old glasses out of frame and a rack-focus snaps hard. [3-6s] the same view returns through clean {brand} lenses — crystal sharp, anti-glare coating killing the reflections, edges crisp, color true and bright. [6-8s] a subtle parallax tilt brings the slim frame into the near foreground, light gliding cleanly along the coating with a single controlled glint. Frame shape, hinge, and lens curvature stay identical between states — no warping, ghosting, double-vision artifacts, or geometry drift. Implied sound: a soft cloth wipe, the click of frames settling onto the bridge.
