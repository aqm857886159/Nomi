---
model: seedance 2.0
name: Seedance 2.0
maker: ByteDance Seed
checkedAt: 2026-12-07
headline: ByteDance’s multi-reference video model supporting text, first-frame, first-and-last-frame, and up to 15-second synced clips.
sources:
  - title: Seedance 2.0 Overview & Topic Guide (BytePlus)
    url: https://www.byteplus.com/en/topic/578667
  - title: Seedance 2.0 Video Generation API Reference (APIMart)
    url: https://docs.apimart.ai/en/api-reference/videos/seedance/generation.md
  - title: Seedance 2.0 API Documentation (Kie.ai)
    url: https://docs.kie.ai/market/bytedance/seedance-2-0
---

## What’s new

- **Multi-modal referencing in one shot**: accepts up to 9 reference images, 3 reference clips, and 3 reference audio tracks to anchor characters, wardrobe, and atmosphere.
- **Four generation modes**: switch between text-to-video, first-frame, first-and-last-frame, and multi-reference directly on any Nomi canvas node.
- **4–15 s clips with synchronized sound**: spans 480p sample drafts, 720p, and 1080p across 16:9, 9:16, and 21:9 aspect ratios.

## What it’s good for

- Draft-first filmmaking: test framing in 480p sample mode before committing to 720p or 1080p renders.
- Multi-shot character continuity using locked look-dev reference cards.
- Smooth keyframe transitions mixed with multi-reference hero shots.

## Prompting tips

- **Structure action by second marks**: write explicit beats such as `0–3s` and `3–5s`.
- **Name your reference slots**: tell the model which reference image controls which character or prop.
- **Validate framing at 480p / 5s first**: check the pre-run cost estimate capsule in Nomi before launching higher resolutions.

```text
5s, 16:9, 720p, with synced ambient audio.
Reference image 1: small weathered robot dog with warm chest light.
0–3s: medium shot on wet cobblestone alley at dusk, sniffing fallen leaves beside puddles.
3–5s: slow push-in to close-up as it looks up toward warm doorway light.
```

## Known limits

- First-and-last-frame mode cannot be combined with omni multi-reference inputs in the same call.
- Fast physical interactions across multiple subjects can still drift or soften.
