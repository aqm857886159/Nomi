# Dramake: Novel & Outline Adaptation

Turn long-form fiction, web novels, brand briefs, or raw outlines into tight, filmable episode beats and hook structures before anyone writes a video prompt.

## When to Use

- Adapting a multi-chapter novel or serialized IP into 60–180s episodes (Douyin, Hongguo Short Drama, TikTok, YouTube Shorts, or 16:9 shorts).
- Turning a 300-word story or one-sentence premise into 2–3 filmable directions with clear causal stakes.
- Repairing slow openings, exposition dumps, random scene jumps, or unplanted plot twists.

## Workflow

1. **Choose Deliverable Shape** — Classify as 15–45s microshort, 45–120s standalone short, 1–4 min anthology episode, or 1–4 min serialized drama using [format-routing.md](../dramake/references/en/format-routing.md).
2. **Slice Source & Lock Series Memory** — For novels or multi-episode IP, read [series-memory-and-source-adaptation.md](../dramake/references/en/series-memory-and-source-adaptation.md). Record layered facts, character knowledge states, `valid_from/valid_to` intervals, reveals, and `resume_cursor` in [story-memory.csv](../dramake/assets/templates/story-memory.csv) instead of stuffing whole chapters into prompts.
3. **Build the Eight-Point Story Contract** — Follow [story-and-pacing.md](../dramake/references/en/story-and-pacing.md):
   - One-sentence viewer promise
   - 0–3s visual hook (prefer life-in-motion conflict over static spoken exposition)
   - Protagonist-specific motivation (removing the protagonist must break the plot)
   - Visible goal and obstacle
   - Escalation every 4–8 seconds
   - Relationship or state shift (`value_before → value_after`)
   - Planted payoff or reversal
   - Memorable final button or episode cliffhanger
4. **Apply Pacing Presets When Needed** — For 60–120s high-density Douyin drama: visible conflict within 3s, immediate objective within 10s, 18–24 effective beats per 90s, one closed micro-task every 15–25s, one fixed macro goal, and causal bridges across every scene change. Effective beats do not equal cuts or generation requests.
5. **Cold-Viewer Gate** — Reject the adaptation if a cold viewer who never read the source cannot name the protagonist's goal, obstacle, active choice, and outcome—or if a surprise lacks a visible setup.

## Outputs & Validation

- [production-brief.md](../dramake/assets/templates/en/production-brief.md)
- Episode beat sheet & eight-point story contract
- [story-memory.csv](../dramake/assets/templates/story-memory.csv) (for serialized/long-source projects)
- Validate memory rows: `python3 scripts/validate_plan.py --story-memory story-memory.csv`

## Next Sub-Skills

- Lock recurring cast, props, and voices → `dramake-character-bible`
- Turn approved beats into dual-timescale blocks & shots → `dramake-storyboard`
