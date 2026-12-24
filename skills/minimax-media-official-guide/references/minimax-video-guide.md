# MiniMax Video Generation — Prompt Reference

> Distilled from `MiniMax-AI/skills/skills/frontend-dev/references/minimax-video-guide.md` (MIT). CLI, Python, and REST API pipeline sections removed.

## Models (Upstream Reference)

| Model | Resolution | Duration | Notes |
|---|---|---|---|
| `MiniMax-Hailuo-2.3` | 768P, 1080P | 6s, 10s (768P only) | Latest recommended Hailuo tier |
| `MiniMax-Hailuo-02` | 768P, 1080P | 6s, 10s (768P only) | Previous gen |
| `T2V-01-Director` | 720P | 6s | Camera control optimized |
| `T2V-01` | 720P | 6s | Base model |

## Camera Commands

Insert `[Command]` in prompt text to control camera movement:

| Command | Effect |
|---|---|
| `[Truck left]` | Camera moves left |
| `[Truck right]` | Camera moves right |
| `[Push in]` | Camera moves toward subject |
| `[Pull out]` | Camera moves away from subject |
| `[Pan left]` | Camera rotates left (fixed position) |
| `[Pan right]` | Camera rotates right (fixed position) |
| `[Tilt up]` | Camera tilts upward |
| `[Tilt down]` | Camera tilts downward |
| `[Pedestal up]` | Camera rises vertically |
| `[Pedestal down]` | Camera lowers vertically |
| `[Zoom in]` | Lens zooms in |
| `[Zoom out]` | Lens zooms out |
| `[Static shot]` | No camera movement |
| `[Tracking shot]` | Camera follows subject |
| `[Shake]` | Handheld shake effect |

Example: `"A runner sprints through a forest trail [Tracking shot]"`

## Prompt & Format Limits (Upstream Reference)

- Prompt: max 2,000 characters
- 1080P: 6s duration on Hailuo-2.3 / 02
- 10s duration: 768P on Hailuo-2.3 / 02

Actual limits follow the model selected in Nomi.
