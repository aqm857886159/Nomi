# Dramake: Anti-Slop Review & QA Gate

Prevent AI video slop from reaching the edit timeline. Run independent evidence-based review across story, identity, physics, comedy legibility, audio, and deliverable hygiene before accepting any clip or unlocking dependent blocks.

## Hard Anti-Slop Principle

Never approve a clip you have not inspected with real frames and audio. Separate the **reviewer role** (detects and grades P0/P1 failures blindly) from the **repair role** (picks the smallest intervention) so one pass never rationalizes its own mistakes.

## Four Independent Review Gates

1. **Narrative & Cold-Viewer Gate** — Can a viewer who never read the prompt state the protagonist's goal, obstacle, active choice, and outcome? Reject technically crisp clips whose causality is unreadable.
2. **Identity, Prop & Medium Gate** — Compare against canonical character/prop/style masters. Reject face/coat drift, extra or missing creatures, mutated logos/stamps/text, or unintended animation/photoreal drift.
3. **Physics, Space & Continuity Gate** — Inspect contact sheets (`python3 scripts/reference_frames.py sheets`) and slow-step contact peaks per [physics-and-failure-modes.md](../dramake/references/en/physics-and-failure-modes.md):
   - Verify `approach → contact → force → response → stable outcome`.
   - Reject penetration, teleportation, flipped phone orientation, wrong motion vectors, or broken spatial paths.
4. **Comedy Legibility & Audio/Speaker Gate** — For comedy or animated-actor hybrids, read [comedy-and-animated-performance.md](../dramake/references/en/comedy-and-animated-performance.md):
   - Run a **muted pass**: verify normal state, visible cause, sightline/occlusion, audience information advantage, 0.6–1.0s reaction hold, reveal, and macro-story consequence, plus at least three distinct performance states per 15–30s block.
   - Run ASR + human A/B listening: wrong-mouth speech, cross-bound voices, or synchronized non-speaker mouth motion is **P0** and cannot be patched with subtitles.

## Blind Scoring, Minimal Repair & Clean-Deliverable Gate

- Score competing takes in [candidate-scorecard.csv](../dramake/assets/templates/candidate-scorecard.csv) only after passing binary `MUST-HIT` gates; blind hero takes to model, seed, and cost.
- Record findings in [qa-report.md](../dramake/assets/templates/en/qa-report.md) and choose the **smallest failing unit** per [qa-and-repair.md](../dramake/references/en/qa-and-repair.md): keep, post-composite/remix, local edit/extend, bridge shot, or full reroll.
- Keep internal QA/self-check tables out of client-facing scripts using `init_project.py --clean-deliverable` (separates `deliverables/` from `qa/`) and `--clean-script IN_MD OUT_MD`, and verify approved ranges against local media before release:

```bash
python3 scripts/init_project.py --clean-script qa/script-draft.md deliverables/script.md
python3 scripts/validate_plan.py --delivery \
  --timeline edit-timeline.csv \
  --jobs generation-jobs.csv \
  --candidates candidate-scorecard.csv
```

## Key References

- [qa-and-repair.md](../dramake/references/en/qa-and-repair.md) · [physics-and-failure-modes.md](../dramake/references/en/physics-and-failure-modes.md)
- [comedy-and-animated-performance.md](../dramake/references/en/comedy-and-animated-performance.md)
