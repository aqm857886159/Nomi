# MiniMax Image Generation — Prompt Reference

> Distilled from `MiniMax-AI/skills/skills/frontend-dev/references/minimax-image-guide.md` (MIT). CLI, Python, and REST API endpoint sections removed.

## Model

`MiniMax-H3-Image` (text-to-image and multi-reference image editing with 1–16 reference images).

## Multi-Reference Prompt Pattern

Identify each attached image explicitly by order:
- `"Put the hat from Picture 2 on the person in Picture 1"`

## Sizing (Upstream Reference)

- Choose either aspect ratio + area tier (`1K` / `2K` / `4K`), or explicit `WxH` dimensions (not together).
- Minimum area: 655,360 px; aspect ratio between `1:3` and `3:1`.
- Common ratios: `1:1`, `16:9`, `4:3`, `3:2`, `2:3`, `3:4`, `9:16`, `21:9`.

Actual limits follow the model selected in Nomi.
