---
name: wan-official-guide
description: "Official Alibaba Wan 2.7 Image (wan2.7-image / wan2.7-image-pro) prompt and editing guide. Use when generating single images, multi-reference image edits/style transfers (up to 9 refs with 图X notation), or sequential image series (up to 12 connected images)."
license: Apache-2.0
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
        zh-CN: Wan 2.7 图像官方指南
        en: Wan 2.7 Image official guide
      summary:
        zh-CN: 阿里通义万相 Wan 2.7 Image 官方文生图、多图编辑融合（图X 指代）与最多 12 张连续组图生成指南。
        en: Official Alibaba Wan 2.7 Image guide for text-to-image, multi-reference editing/fusion (up to 9 refs), and sequential image series (up to 12).
      creatorSummary:
        zh-CN: "通义万相 Wan 2.7 官方图像指南：文生图、多图融合编辑与最多 12 张连续组图。"
        en: "Official Wan 2.7 image guide for text-to-image, multi-image fusion, and sequential image sets."
      appliesTo:
        - image
      group:
        zh-CN: 创作流程
        en: Workflow
      slots: []
      source:
        url: https://github.com/Wan-Video/Wan-skills/blob/3e92371e23b8d43bae0316ae2c87e496675ceb9d/skills/wan2.7-image-skill/SKILL.md
        revision: 3e92371e23b8d43bae0316ae2c87e496675ceb9d
        author: Alibaba Wan (Wan-Video)
        changes: >-
          Distilled pure prompting, mode selection, and input/resolution guidance from wan2.7-image-skill/SKILL.md and
          references/image-generation-editing.md under Apache-2.0 (see ATTRIBUTION.md). Stripped all DashScope API key
          setup (common.md), OSS upload helpers, Python scripts/, and wan-pptx-generator/. Added a note that runtime
          parameters follow the model selected in Nomi. No upstream NOTICE file was present.
        evidence:
          - https://github.com/Wan-Video/Wan-skills/blob/3e92371e23b8d43bae0316ae2c87e496675ceb9d/skills/wan2.7-image-skill/SKILL.md
          - https://github.com/Wan-Video/Wan-skills/blob/3e92371e23b8d43bae0316ae2c87e496675ceb9d/LICENSE.txt
      preview:
        path: assets/cover.jpg
        type: image
        provenance: upstream-output
        sourceUrl: https://github.com/sirioberati/ai-filmmaking-camera-control-seedance-2-5/blob/602aa2348b0ae67589ce533fff571adced724811/environments/19-cobalt-rooftop.png
---

> Nomi: Resolution, image count, reference count, and aspect ratio limits follow the parameters of the model selected in Nomi. This pack contains prompt and mode methodology only (no DashScope setup or scripts).

# Wan 2.7 Image Official Guide

Use this guide when writing prompts for **Wan 2.7 Image** (`wan2.7-image` / `wan2.7-image-pro`).

## Three Operation Modes

| Mode | Purpose | Inputs | Output |
|---|---|---|---|
| **Mode 1: Text-to-Image** | Generate a single image from text | Text prompt only | 1 image (batch size per model setting) |
| **Mode 2: Image Editing & Fusion** | Edit, style-transfer, or compose from reference images | Text prompt + 1–9 reference images | 1 edited/fused image |
| **Mode 3: Sequential Series** | Generate a coherent multi-image series (tutorial, storyboard, picture book) | Text prompt + optional 0–9 reference images | Up to 12 connected images |

## Key Prompting Rules

1. **Explicit `图X` / image index notation** for Modes 2 & 3: reference input images sequentially starting from 1 (`图1`, `图2`, ... / `Image 1`, `Image 2`, ...), stating each image's exact role (subject identity, texture/graffiti, background, style, or outfit).
2. **Preserve vs. modify:** clearly distinguish which elements come from each reference image and what changes.
3. **Sequential series coherence:** state the total target count, the progression across images (steps, story beats, or panels), and which character/prop references stay consistent across the sequence.
4. **Resolution & ratio hygiene:** choose either preset tier (`1K` / `2K`) aligned with the last reference image's aspect ratio, or explicit pixel dimensions (`W*H`) — do not mix both.

See `references/image-generation-editing.md` for mode details, input format specs, and worked examples.
