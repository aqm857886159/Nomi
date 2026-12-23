# Dramake: Storyboard & Spatial Blocking

Bridge approved scripts and canon bibles into executable, continuity-checked block manifests, spatial maps, shot plans, and compiled generation prompts.

## When to Use

- Breaking a 45–240s script into fewer, longer `generation_block` containers (8–30s) with crisp 2–8s `edit_beat` rhythm.
- Staging multi-character entrances, chases, mirrors, giant scale, vehicles, or complex interiors.
- Fixing static talking heads, arbitrary camera stacking, or unjoinable external cuts.
- Designing separate 9:16 portrait and 16:9 landscape compositions from one shared story canon.

## Workflow

1. **Lock Spatial Topology First** — Read [spatial-blocking-and-world-state.md](../dramake/references/en/spatial-blocking-and-world-state.md) and populate [spatial-plan.csv](../dramake/assets/templates/spatial-plan.csv). Fix location anchors, doorways/connectivity, reflection topology, giant-scale anchors, and character `start → path → end` before writing any shot prompt.
2. **Previsualize High-Risk Moments** — Follow [previsualization-and-coverage.md](../dramake/references/en/previsualization-and-coverage.md) and log key setups in [coverage-plan.csv](../dramake/assets/templates/coverage-plan.csv). Freeze only the first, last, or state frames that directly constrain risky blocking, contact, or scale.
3. **Design Dual-Timescale Blocks & Shots** — Follow [generation-blocks-and-edit-beats.md](../dramake/references/en/generation-blocks-and-edit-beats.md), [directing-camera-and-pacing.md](../dramake/references/en/directing-camera-and-pacing.md), and [continuity-and-transitions.md](../dramake/references/en/continuity-and-transitions.md):
   - Populate [block-manifest.csv](../dramake/assets/templates/block-manifest.csv): 4–6 timed beats for 20–30s blocks, 2–3 beats for 10–12s blocks, strict event-load budget, `entry_state`/`exit_state`, and 0.5–0.8s active edit handles.
   - Populate [shot-plan.csv](../dramake/assets/templates/shot-plan.csv): one `directorial_intention`, visible `value_before → value_after`, one primary camera move (`camera_start`, `camera_path`, `camera_motivation`, `camera_end`, `subject_endpoint`), recurring prop IDs, and physical-event contracts.
   - Treat new locations/times as scene boundaries (re-anchor from canon; reset output-chain depth).
4. **Compile Mode-Aware Prompts** — Use [prompt-compiler.md](../dramake/references/en/prompt-compiler.md) in fixed order: `scene context → reference duties → spatial/first state → camera → timed action → acting/physics → light/audio → MUST-HIT/exit → high-loss negatives`. Preview the full request before payment.
5. **Validate Plan Cross-References** — Run the deterministic validator before spending a cent:

```bash
python3 scripts/validate_plan.py \
  --continuity continuity-ledger.csv \
  --block-manifest block-manifest.csv \
  --shot-plan shot-plan.csv \
  --spatial spatial-plan.csv \
  --coverage coverage-plan.csv \
  --voice-bible voice-bible.csv \
  --audio-continuity audio-continuity.csv
```

## Next Sub-Skills

- Route blocks to models → `dramake-wan3`, `dramake-seedance25`, or `dramake-minimax-h3`
- Audit physics, comedy legibility, and candidates → `dramake-anti-slop-review`
