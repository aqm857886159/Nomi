---
name: kling-official-guide
description: "Official Kling AI (可灵) prompt writing guide for video (Kling 3.0 / 4.0 / 4.5 Preview), image (Kling Image 4.0), and audio (Audio 1.0). Use when crafting Kling video motion, multi-shot timing, HDR/reference-role prompts, image photography/posters, or speech/SFX/music audio prompts."
license: MIT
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
        zh-CN: 可灵官方提示词指南
        en: Kling official prompt guide
      summary:
        zh-CN: 可灵官方视频（3.0 / 4.0 / 4.5 Preview）、图像（Image 4.0）与音频（Audio 1.0）提示词写法、运镜与多镜编排参考。
        en: Official Kling AI prompting guide for video (3.0/4.0/4.5 Preview), Image 4.0, and Audio 1.0 shots, references, and sound.
      creatorSummary:
        zh-CN: "可灵官方视频、图像与音频提示词指南，覆盖运镜语法、参考引用与多镜编排。"
        en: "Official Kling prompting guide for video, image, and audio generation, camera moves, and multi-shot planning."
      appliesTo:
        - video
        - image
      group:
        zh-CN: 创作流程
        en: Workflow
      slots: []
      source:
        url: https://github.com/klingai-tech/claude-plugin/blob/2155849c3db7509b59d72566337c8a036a00c906/plugins/kling-ai/skills/kling-ai-generate-video/SKILL.md
        revision: 2155849c3db7509b59d72566337c8a036a00c906
        author: KLING AI Pte Ltd
        changes: >-
          Consolidated official Kling AI video, image, and audio prompting rules from klingai-tech/claude-plugin (EN) and
          klingai-tech/claude-plugin-cn (zh-CN references). Replaced upstream frontmatter with Nomi metadata.nomi.library
          (indexTier: search-only), stripped Claude Code MCP/OAuth/billing/script scaffolding, and added a note that
          available model parameters follow the model selected in Nomi. Added an MIT-licensed upstream showcase cover
          (assets/cover.jpg, see ATTRIBUTION.md).
        evidence:
          - https://github.com/klingai-tech/claude-plugin/blob/2155849c3db7509b59d72566337c8a036a00c906/LICENSE
          - https://github.com/klingai-tech/claude-plugin-cn/blob/f78c03d1afb372d3f4cee1b9a046828db0e38036/LICENSE
      preview:
        path: assets/cover.jpg
        type: image
        provenance: upstream-output
        sourceUrl: https://github.com/sirioberati/ai-filmmaking-camera-control-seedance-2-5/blob/602aa2348b0ae67589ce533fff571adced724811/environments/14-rain-teal-amber.png
---

> Nomi: When the user works in Chinese, read `references/SKILL.zh-CN.md` (and `references/zh/*.md` for native Chinese reference sheets). Duration, resolution, HDR, voice, and reference-slot limits follow the parameters of the model selected in Nomi. This pack contains prompt methodology only (no MCP/OAuth/billing commands).

# Kling AI Official Prompting Guide

Use this guide when writing or refining prompts for **Kling AI** video, image, and audio generation.

## 1. Video Prompting (Kling 3.0 / 4.0 / 4.5 Preview)

### Motion-first prompt order
1. Format and duration intent.
2. Opening frame and subject position.
3. Beginning, development, and completion of the subject action.
4. **One primary camera movement** and its speed (do not stack competing camera verbs in a 5-second shot).
5. Environmental movement and physical effects.
6. Lighting, color, lens character, and time-of-day mood.
7. Continuity anchors: identity, wardrobe, product structure, logo placement, architecture, screen direction.
8. Necessary constraints: clean frame, no extra subjects, no deformation, no unrequested text or watermarks.

### Genre-tiered directing & duration pacing
- **5 s:** one action and one primary camera movement.
- **10 s:** one action with setup and result, or two simple connected beats.
- **Kling 4.5 Preview (`<= 14 s` product/brand showcase):** smooth 70–170 word flow (macro material light → real-use wide reveal without unnecessary hard cuts).
- **Kling 4.5 Preview (`15–45 s` multi-beat narrative/anime/MV/documentary):** structured 180–320 word shot-by-shot blocks with explicit lighting/costume mood, 2–4 s wide establishing beats, shot-reverse-shot emotional close-ups, hand/prop inserts, and vocal-emotion arcs.
- **Multi-shot rule:** assign each shot a duration, framing, one narrative task, subject action, camera movement, and continuity anchor. Shot durations must sum to the total clip duration.
- **Hand-object continuity across cuts:** repeat the exact hand grip, object position, and support contact at the outgoing shot's end and the incoming shot's start.

### Reference roles & on-screen text
- Distinguish **first frame** (locks opening composition), **tail frame** (target ending; requires first frame on Kling 4.5 Preview), **keyframes**, **identity reference**, **product reference**, **motion-source video** (one shot, one subject, no occlusion), and **audio/voice reference**.
- Omit unrequested captions. For spoken dialogue, keep speech in audio instructions and keep the picture clean (`no burned-in subtitles, clean frame`).
- For ads/explainers, give each beat one task: hook, context, evidence, or close. Never invent product claims, prices, awards, or certifications.

## 2. Image Prompting (Kling Image 4.0)

- Preserve user-specified layout constraints (e.g., copy-safe space on the left/right for text overlays).
- Unless the user asks for text inside the image, prefer a clean visual with intentional negative space.
- For multiple reference images, explicitly state the role of every reference (identity, wardrobe, product geometry, composition, or style).
- For variants, lock every unchanged fact and modify **one major dimension** per iteration.
- Protect brand names, logos, faces, and product structures as immutable facts.

## 3. Audio Prompting (Kling Audio 1.0)

- Keep **speech/dialogue**, **sound effects (SFX)**, **ambience**, and **music** distinct.
- Bind reference voices sequentially (`<<<audio_1>>>`, `<<<audio_2>>>`, ...).
- Keep user-supplied spoken lines verbatim unless edits were requested.
- Specify pacing, vocal emotion, acoustic environment, and pauses explicitly.

## Reference Library

| File | Scope |
|---|---|
| `references/SKILL.zh-CN.md` | Chinese edition overview (native `kling-ai-cn`) |
| `references/video-motion-and-shots.md` | Motion-first order, camera menu, multi-shot continuity |
| `references/video-scene-patterns.md` | Product, ad, social, and cinematic video patterns |
| `references/image-prompt-construction.md` | Image prompt construction rules |
| `references/image-scene-patterns.md` | Portrait, poster, cover, and product still patterns |
| `references/audio-prompting-and-modes.md` | Audio 1.0 speech, SFX, and music |
| `references/prompt-examples.md` | Worked official prompt examples |
| `references/zh/*.md` | Native Chinese counterparts from `klingai-tech/claude-plugin-cn` |
