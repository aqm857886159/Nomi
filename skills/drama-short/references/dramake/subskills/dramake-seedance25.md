# Dramake: Seedance 2.5 Multimodal Routing

Use this skill when routing high-value dialogue, multimodal reference-to-video, reference-audio continuity, or targeted edit/extend repairs to **Seedance 2.5** (and **Seedance 2.0 / 2.0 Fast** for balanced shots and low-cost previews) on whichever API, web UI, or MCP surface the user chooses.

## When to Use Seedance 2.5

- **Primary strength:** High-value 15–30s native-dialogue blocks, multi-reference image + video + audio conditioning, voice-anchored performances, and surgical clip edit/extend repairs.
- **Companion tiers:** Use **Seedance 2.0** for balanced 4–15s transitions/dialogue, and **Seedance 2.0 Fast** for coverage tests and alternates (never waive final QA for Fast takes).

## Workflow

1. **Resolve Live Schema First** — Follow [model-router.md](../dramake/references/en/model-router.md) and update a project copy of [model-card.seedance25.example.yaml](../dramake/assets/templates/model-card.seedance25.example.yaml). Confirm exact runtime model ID, max duration, reference-media caps, audio-only vs mixed-reference rules, resolution, pricing, and retention on the user's active surface.
2. **Assign Explicit Reference Duties** — Prevent reference overload: give each reference image, video, or audio clip exactly **one primary job** (identity/wardrobe, motion/material, or character voice) and list `must_not_transfer`.
3. **Compile Audio & Dialogue Contracts** — Follow [audio-and-dubbing.md](../dramake/references/en/audio-and-dubbing.md):
   - Lock `speaker_id`, `visible_mouth_owner`, `non_speaker_mouth_state` (closed when listening), and `turn_order` in [audio-continuity.csv](../dramake/assets/templates/audio-continuity.csv).
   - Request clean dialogue, diegetic Foley, and scene ambience only—explicitly suppress non-diegetic background music so final mix stays unified across cuts.
4. **Estimate & Authorize Spend** — Run `python3 scripts/estimate_cost.py` on [cost-plan.csv](../dramake/assets/templates/cost-plan.csv) and confirm authorization mode (`plan-only`, `single-test`, `approved-batch`, or `autopilot-with-cap`) per [authorization-and-batch.md](../dramake/references/en/authorization-and-batch.md).
5. **Prefer Edit/Extend Over Full Reroll** — When a clip passes story and identity but fails a local gesture, prop, or tail join, route a targeted Seedance 2.5 edit or extension instead of regenerating the entire block. Track request fingerprints and `idempotency_key` in [generation-jobs.csv](../dramake/assets/templates/generation-jobs.csv) per [production-operations-and-recovery.md](../dramake/references/en/production-operations-and-recovery.md).
6. **Verify Output Before Unlocking Children** — Inspect contact sheets (`reference_frames.py sheets`), check ASR + human listening A/B for voice drift, and mark `accepted` before passing a tail frame downstream.

## Key References

- [model-router.md](../dramake/references/en/model-router.md) · [prompt-compiler.md](../dramake/references/en/prompt-compiler.md)
- [model-card.seedance25.example.yaml](../dramake/assets/templates/model-card.seedance25.example.yaml)
