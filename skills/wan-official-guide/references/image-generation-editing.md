# Wan 2.7 Image Generation & Editing — Prompt Reference

> Distilled from Alibaba Wan-Video's official `wan2.7-image-skill/references/image-generation-editing.md` (Apache-2.0). All CLI, OSS upload, and DashScope API-key sections have been removed.

## Core Capabilities

- **Image generation:** text-to-image, text-to-series
- **Image editing:** single-image editing, style transfer, multi-image reference fusion
- **Sequential series:** generate up to 12 related images (tutorials, storyboards, picture books) in one series

## Mode 1: Text-to-Image (文生图)

- **Inputs:** text prompt only (no reference images).
- **Example prompt:** `一间有着精致窗户的花店，漂亮的木质门，摆放着花朵`
- **Resolution guidance:** choose either preset tier (`1K` ≈ `1024*1024`, `2K` ≈ `2048*2048`) or explicit pixel dimensions (`W*H`, total pixels in `[768*768, 2048*2048]`, aspect ratio `[1:8, 8:1]`). Do not mix both.

## Mode 2: Image Editing & Multi-Image Fusion (图像编辑)

- **Inputs:** text prompt + 1–9 reference images.
- **Reference indexing:** refer to each reference by its 1-based position (`图1`, `图2`, ... / `Image 1`, `Image 2`, ...).
- **Example prompt:** `把图 2 的涂鸦喷绘在图 1 的汽车上`
- **Aspect ratio behavior:** when using preset tiers (`1K` / `2K`), the output matches the aspect ratio of the input image (or the **last** reference image when multiple references are provided).

## Mode 3: Sequential Series (组图生成)

- **Inputs:** text prompt + optional 0–9 reference images (`enable_sequential: true`).
- **Count:** `n` sets the maximum target count (`1–12`); the model determines the final count when appropriate.
- **Example 1 (tutorial):** `给我一个 3 张图辣椒炒肉教程`
- **Example 2 (character-consistent picture book):** `生成一个5张图的绘本图片，角色参考图1和图2`

## Reference Image Input Constraints (Upstream Reference)

- **Formats:** JPEG, JPG, PNG (no alpha channel), BMP, WEBP
- **Dimensions:** `[240, 8000]` px
- **File size:** ≤ 20 MB per image
- **Aspect ratio:** `[1:8, 8:1]`

Actual accepted limits follow the model configuration selected in Nomi.
