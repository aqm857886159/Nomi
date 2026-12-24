# Dramake: MiniMax H3 / H3 Max Hero-Shot Routing

Use this skill when concentrating **Hero Insert** budget on short, high-impact audiovisual shots—hooks, collisions, rapid choreography, emotional close-ups, product reveals, or strict first/last-frame bridges—using **MiniMax H3 / H3 Max** on any user-chosen execution surface.

## When to Use MiniMax H3 / H3 Max

- 4–15 second high-motion hero inserts and sensory peaks where distant flat coverage fails.
- Strict `first_frame` / `last_frame` visual bridges between two approved keyframes.
- Selective high-resolution (up to native 2K where supported) climax or product-reveal beats while ordinary dialogue/coverage stays on economical long-block routes.

## Workflow

1. **Confirm Runtime Schema & Pricing** — Verify the live MiniMax H3 / H3 Max model ID, duration options (4–15s), resolution tiers, native stereo audio controls, and per-shot cost on the user's surface per [model-router.md](../dramake/references/en/model-router.md). Run `python3 scripts/estimate_cost.py` so Hero Insert spend stays inside the approved cap.
2. **Design Impact Shot Structure** — Follow [directing-camera-and-pacing.md](../dramake/references/en/directing-camera-and-pacing.md) and assign one clear `impact_role` and `impact_pattern` in [shot-plan.csv](../dramake/assets/templates/shot-plan.csv):
   - Setup → approach → near-lens occlusion or rapid scale growth → synchronized impact endpoint → motivated camera jolt/response → visible consequence/recovery.
3. **Compile Strict Physical Event Contracts** — Follow [physics-and-failure-modes.md](../dramake/references/en/physics-and-failure-modes.md). For reverse, turn, detachment, or collision shots, specify `physical_start_state`, `control_input`, `world_motion_vector`, `screen_motion_vector`, `physical_phase_sequence`, and `physical_end_state`. Put only **one** high-risk physical chain inside each block.
4. **Separate Visual Timeline & Soundscape** — Explicitly compile visual beats, synchronized diegetic SFX/dialogue, overall ambience, and non-diegetic music policy (prefer music-free stems for cleaner post mixing). Give every reference asset one primary controller duty.
5. **Frame-Step Pixel Acceptance** — Slow-step every contact peak and verify actual observed pixel motion matches planned world/screen vectors. A correct prompt intention with wrong observed direction is an automatic rejection.

## Key References

- [model-router.md](../dramake/references/en/model-router.md) · [physics-and-failure-modes.md](../dramake/references/en/physics-and-failure-modes.md)
- [budget-and-quality.md](../dramake/references/en/budget-and-quality.md) · [directing-camera-and-pacing.md](../dramake/references/en/directing-camera-and-pacing.md)
