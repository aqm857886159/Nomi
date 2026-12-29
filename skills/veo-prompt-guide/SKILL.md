---
name: veo-prompt-guide
description: "Official Google Cloud video generation (Veo) prompt guide. Use when structuring Veo 3.1 prompts with subject, action, scene, camera angles/movement, lens effects, lighting, mood, temporal beats, native audio, cinematic terms, and negative prompts."
license: CC-BY-4.0
metadata:
  nomi:
    version: 1.0.0
    selectable-in-workbench: true
    tools: []
    required-providers: []
    library:
      kind: skill
      indexTier: search-only
      title:
        zh-CN: Google Veo 官方提示指南
        en: Google Veo Official Prompt Guide
      summary:
        zh-CN: Google Cloud 官方 Veo 视频提示词结构：主体、动作、场景、运镜、光学、光影、节奏、原生音频与负面提示。
        en: Official Google Cloud Veo video prompting guide covering anatomy, camera, optics, lighting, timing, audio, and negative prompts.
      creatorSummary:
        zh-CN: "Google Veo 官方视频提示词指南：主体、动作、运镜、光学、光影、节奏与原生音频。"
        en: "Official Google Veo video guide covering subject, motion, optics, lighting, pacing, and native audio."
      appliesTo:
        - video
      group:
        zh-CN: 创作流程
        en: Workflow
      slots: []
      source:
        url: https://docs.cloud.google.com/gemini/platform/models/video/video-gen-prompt-guide
        revision: 6873174046659920365ac9cc3bbfadb12803a4a7
        author: Google Cloud Documentation
        changes: >-
          Converted from the official CC BY 4.0 Google Cloud HTML guide fetched on 2026-12-23 (revision
          field holds the SHA-1 digest of the fetched HTML bytes, since the source is a web page rather
          than a git commit). Stripped site navigation/chrome and code-sample blocks, kept full prose in
          references/official-guide.md, and added a concise quick-reference SKILL.md. Marks indexTier as
          search-only for W7 Tier 1 routing. Uses a Nomi-generated local-output 16:9 WebP cover
          (gemini-nano-banana-3-ext @ 2K, visually verified clean and watermark-free).
        evidence:
          - https://docs.cloud.google.com/gemini/platform/models/video/video-gen-prompt-guide
          - https://creativecommons.org/licenses/by/4.0/
      preview:
        path: assets/cover.webp
        type: image
        provenance: local-output
---

> Nomi: Adapted from [Google Cloud Video generation prompt guide](https://docs.cloud.google.com/gemini/platform/models/video/video-gen-prompt-guide) (CC BY 4.0, see `LICENSE.txt`). Full converted guide lives in `references/official-guide.md`. Safety filters, duration, aspect ratio, audio support, and negative prompt availability follow the Veo model selected in Nomi.

# Google Veo Video Generation Prompt Guide

Build clear, direct prompts from modular film elements. Read `references/official-guide.md` for full examples and cinematic vocabulary.

## Core Anatomy
Combine the elements that matter most for a single focused scene:
1. **Subject** — specific who or what (avoid vague nouns).
2. **Action** — concrete physical motion or expression.
3. **Scene / Context** — location, background, weather, props.
4. **Camera angles & movements** — shot size, angle (low/high/eye-level), movement (dolly, pan, tracking, static).
5. **Lens & optical effects** — shallow DOF, rack focus, wide-angle, telephoto, anamorphic characteristics.
6. **Visual style & aesthetics** — lighting, tone/mood, artistic style, ambiance.
7. **Temporal elements** — pacing, slow motion, time-lapse, single concise moment.
8. **Audio** — ambient sound, SFX, dialogue (avoid quotation marks around spoken words to prevent unintended burned-in subtitles; use a colon instead).
9. **Negative prompts** — describe unwanted elements neutrally rather than stacking negated phrasing inside the main prompt.

## Full Reference
Read `references/official-guide.md` for Google's complete tables and examples across all 18 sections (Safety filters, Anatomy, Subject, Action, Scene, Camera angles, Camera movements, Lens & optical effects, Visual style, Temporal elements, Audio, Cinematic terms, Negative prompts).
