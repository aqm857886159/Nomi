# Dramake: Wan 3.0 / 3.0 Prime Long-Block Routing

Use this skill when routing 20–30 second narrative blocks, economy/balanced 720p production runs, or reference-driven multi-character native dialogue scenes to **Wan 3.0 / Wan 3.0 Prime** on any user-chosen API, web UI, or local/hosted surface.

## When to Use Wan 3.0 / 3.0 Prime

- Reducing external hard seams across 20–30 second continuous story scenes with 4–6 timed `edit_beat` units.
- Multi-character reference-to-video (R2V) native dialogue scenes where character images, optional motion/material video, and clean voice anchors are bound one-to-one.
- Economy and Balanced 720p/1080p tiers where fewer external joins beat dozens of 5-second clips.

## Hard Constraints to Enforce

1. **Resolve Live Surface Schema** — Start from [model-card.wan3.example.yaml](../dramake/assets/templates/model-card.wan3.example.yaml) and verify exact runtime model ID, resolutions, aspect ratios, native-audio toggle, and pricing via [model-router.md](../dramake/references/en/model-router.md).
2. **R2V vs First/Last-Frame Exclusivity** — On routes where mixed reference media is mutually exclusive with `first_frame`/`last_frame`, never request both simultaneously. Choose R2V when identity, voice, and natural performance dominate; choose first/last-frame locking when exact boundary composition dominates.
3. **Input-Video + Output Duration Budget** — When supplying reference video on Wan 3 R2V routes, check whether `input_video_duration + output_duration <= 30s` applies on the active surface and budget output length accordingly.
4. **Explicit 1:1 Reference Bindings** — Bind `Image 1 → Character A`, `Image 2 → Character B`, and `Audio 1 → Character A`, `Audio 2 → Character B` explicitly in the prompt; forbid cross-binding. Remember: references express control intent, not a guarantee.
5. **Clean Native Audio Stem** — Explicitly request dialogue, diegetic Foley, and scene ambience only, with **no non-diegetic background music** and no singing. Unify BGM and room-tone bridges in post per [audio-and-dubbing.md](../dramake/references/en/audio-and-dubbing.md).
6. **Late-Block Drift & Contact-Sheet QA** — For every 20–30s output, generate a 12-frame paged reference sheet (`python3 scripts/reference_frames.py sheets`) and inspect 0%, 25%, 50%, 75%, and 100% for late wardrobe, anatomy, posture, or voice drift. Always re-anchor downstream blocks with both the accepted tail frame and canonical identity masters.

## Key References

- [model-router.md](../dramake/references/en/model-router.md) · [generation-blocks-and-edit-beats.md](../dramake/references/en/generation-blocks-and-edit-beats.md)
- [model-card.wan3.example.yaml](../dramake/assets/templates/model-card.wan3.example.yaml)
