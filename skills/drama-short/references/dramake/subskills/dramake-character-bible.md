# Dramake: Character, Prop & Voice Bible

Lock every recurring visual and audio identity before video generation so video models never invent cast geometry, wardrobe topology, prop lettering, or speaker timbre on the fly.

## When to Use

- Creating recurring human, pet, creature, anime/motion-comic, or branded-product masters.
- Stopping cross-scene mutations of stamps, phones, scales, helmets, vehicles, or product labels.
- Unifying character voices across multiple blocks, native dialogue takes, or external dubbing.
- Generating character turnarounds, location sheets, prop plates, and storyboard reference images.

## Workflow

1. **Select Content Profile & Medium Lock** — Read [content-profiles.md](../dramake/references/en/content-profiles.md) and [style-and-medium-locks.md](../dramake/references/en/style-and-medium-locks.md). For live action, lock real optics, skin/fur texture, practical garments, and motivated light; for 2D/3D animation, lock line/shading grammar and proportions without live-action negatives.
2. **Author Character & Creature Bibles** — Fill [character-bible.md](../dramake/assets/templates/en/character-bible.md) for every recurring subject. Record anatomy, proportions, distinctive marks, wardrobe construction, allowed behaviors, forbidden mutations, and voice anchor.
3. **Inventory Recurring & Text-Bearing Props** — Fill [prop-bible.md](../dramake/assets/templates/en/prop-bible.md) before storyboarding. Generate neutral-light multi-view canonical prop sheets with a user-chosen high-fidelity image route. Assign stable `prop_id`, `state_id`, and separate `text_plate_id` (keep crisp logos, phone UI, prices, and stamps out of generated video and track-composite in post).
4. **Build the Reference Dependency Graph** — Follow [identity-voice-and-reference-locks.md](../dramake/references/en/identity-voice-and-reference-locks.md) and [reference-graph-and-storyboard-images.md](../dramake/references/en/reference-graph-and-storyboard-images.md):
   - Assign **one authoritative reference** per controlled dimension (identity, space, motion/material, state).
   - Explicitly annotate every asset's `controls` and `must_not_transfer`.
   - Scope multi-pose sheets strictly to identity with `EXACT CAST COUNT` so poses never duplicate into extra characters.
   - Approve one composition master frame before generating downstream storyboard panels.
5. **Lock Independent Voice Anchors** — Populate [voice-bible.csv](../dramake/assets/templates/voice-bible.csv) with rights-cleared voice assets, pitch/rate/timbre profiles, and `forbidden_cross_bindings` so speakers never cross-bind.

## Outputs & Validation

- [character-bible.md](../dramake/assets/templates/en/character-bible.md) & [prop-bible.md](../dramake/assets/templates/en/prop-bible.md)
- [voice-bible.csv](../dramake/assets/templates/voice-bible.csv) & reference-authority matrix
- Validate voice manifest: `python3 scripts/validate_plan.py --voice-bible voice-bible.csv`

## Next Sub-Skills

- Plan spatial blocking and dual-timescale blocks → `dramake-storyboard`
- Route R2V dialogue and reference images → `dramake-wan3` or `dramake-seedance25`
