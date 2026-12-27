---
name: minimax-media-official-guide
description: "Official MiniMax media prompting guide covering Hailuo video camera commands ([Push in], [Truck left], [Tracking shot]), MiniMax-H3-Image sizing and multi-reference editing, reusable asset prompt presets, GIF/sticker loop templates, and MiniMax Music 3 style/lyrics prompting."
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
        zh-CN: MiniMax 媒体官方指南
        en: MiniMax media official guide
      summary:
        zh-CN: MiniMax 官方视频运镜指令（[Push in] 等）、MiniMax-H3-Image 多图编辑与尺寸规格、素材预设及 Music 3 音乐提示词指南。
        en: Official MiniMax media guide for Hailuo bracket camera commands, H3-Image multi-ref editing, asset presets, and Music 3 prompting.
      creatorSummary:
        zh-CN: "MiniMax 官方视频运镜指令、多图编辑、素材预设与音乐提示词实用指南。"
        en: "Official MiniMax guide for camera commands, multi-image editing, asset presets, and music prompts."
      appliesTo:
        - video
        - image
      group:
        zh-CN: 创作流程
        en: Workflow
      slots: []
      source:
        url: https://github.com/MiniMax-AI/skills/blob/02853d885acb1abc157477ce00c4d98a8ed14a71/skills/frontend-dev/references/asset-prompt-guide.md
        revision: 02853d885acb1abc157477ce00c4d98a8ed14a71
        author: MiniMax
        changes: >-
          Consolidated official MiniMax video, image, music, asset-preset, and GIF/sticker prompt guides from
          MiniMax-AI/skills under MIT license. Stripped all CLI/Python script blocks, REST API endpoints, env-setup,
          and API-key troubleshooting guides. Added Nomi metadata.nomi.library (indexTier: search-only) and a note that
          runtime parameters follow the model selected in Nomi.
        evidence:
          - https://github.com/MiniMax-AI/skills/blob/02853d885acb1abc157477ce00c4d98a8ed14a71/skills/frontend-dev/references/minimax-video-guide.md
          - https://github.com/MiniMax-AI/skills/blob/02853d885acb1abc157477ce00c4d98a8ed14a71/skills/frontend-dev/references/minimax-image-guide.md
          - https://github.com/MiniMax-AI/skills/blob/02853d885acb1abc157477ce00c4d98a8ed14a71/LICENSE
      preview:
        path: assets/cover.jpg
        type: image
        provenance: upstream-output
        sourceUrl: https://github.com/sirioberati/ai-filmmaking-camera-control-seedance-2-5/blob/602aa2348b0ae67589ce533fff571adced724811/environments/10-hazy-cafe-nostalgia.png
---

> Nomi: Resolution, duration, reference counts, and audio formats follow the parameters of the model selected in Nomi. This pack contains prompt methodology only (no MiniMax CLI scripts or API endpoints).

# MiniMax Media Official Prompting Guide

Use this guide when writing prompts for **MiniMax** video (Hailuo / H3), image (`MiniMax-H3-Image`), GIF/sticker loops, and music (`MiniMax-Music-3` / `music-2.5+`).

## 1. Video Prompting & Bracket Camera Commands

Insert bracketed camera commands directly in the prompt text:
`[Truck left]`, `[Truck right]`, `[Push in]`, `[Pull out]`, `[Pan left]`, `[Pan right]`, `[Tilt up]`, `[Tilt down]`, `[Pedestal up]`, `[Pedestal down]`, `[Zoom in]`, `[Zoom out]`, `[Static shot]`, `[Tracking shot]`, `[Shake]`.

- Describe scene, subject, lighting, and mood concretely (max ~2,000 characters on Hailuo).
- For looping or background shots, prefer `[Static shot]` for stability.
- See `references/minimax-video-guide.md` for full command table and model limits.

## 2. Image Prompting (`MiniMax-H3-Image`)

- Specify composition explicitly (e.g., negative space for overlays), lighting, style modifiers, and depth of field.
- **Avoid unrequested text** inside generated images.
- Reference images (`Picture 1`, `Picture 2`, ...) support identity/object/outfit transfer edits (1–16 refs upstream).
- Use ratio + area tier (`1K` / `2K` / `4K`) or explicit `WxH` — do not combine both.
- See `references/minimax-image-guide.md` and `references/asset-prompt-guide.md`.

## 3. Music & Audio Prompting

- Layer comma-separated descriptors: **Genre, Mood, Scenario, Instrumentation, Vocal type, Tempo**.
- Structure lyrics with bracket tags (`[Intro]`, `[Verse]`, `[Pre-Chorus]`, `[Chorus]`, `[Bridge]`, `[Solo]`, `[Outro]`).
- Use parentheses for backing vocals or delivery cues (`(Ooh)`, `(Whispered)`, `(Fade out...)`).
- For background scores, explicitly specify instrumental / no vocals.
- See `references/minimax-music-guide.md` and `references/minimax-music-prompt-guide.md`.

## Reference Library

| File | Scope |
|---|---|
| `references/minimax-video-guide.md` | Hailuo models and 15 camera commands |
| `references/minimax-image-guide.md` | `MiniMax-H3-Image` sizing, aspect ratios, multi-ref editing rules |
| `references/asset-prompt-guide.md` | Image/video/audio prompt principles & preset shortcuts |
| `references/minimax-music-guide.md` | Style descriptors, song structure tags, example lyrics |
| `references/minimax-music-prompt-guide.md` | Extended `minimax-music-gen` prompt guide |
| `references/gif-image-prompt-template.txt` | Sticker/GIF base image prompt template |
| `references/gif-video-prompt-template.txt` | Sticker/GIF loop video prompt template |
