# Staged Seedance References (`vendor-refs-seedance`)

> **Why there is no `SKILL.md` here:** Per `docs/plan/2026-12-20-w7-skill-routing-and-tiering.md` §4.1 ("一模型族一家"), Seedance has **one** top-level skill (`skills/seedance-2-prompt-guide/`, currently owned by Batch 1). These two `P0` community packs are staged here **without** a top-level `SKILL.md` so loaders do not expose duplicate Seedance entries, and can be cleanly folded into `skills/seedance-2-prompt-guide/references/` after Batch 1 merges.

## Contents

1. **`liyue-seedance-2-5/`** — [`liyue-aigc/seedance-2-5-video-director`](https://github.com/liyue-aigc/seedance-2-5-video-director) @ `ad0e68ba6ce24fb9ae9c67c9276061cef37663f1` (`MIT`, includes upstream `NOTICE.md`)
   - `upstream-skill-body.md` (frontmatter stripped)
   - `references/` (6 docs: `capabilities-and-limits.md`, `first-use-onboarding.md`, `multimodal-patterns.md`, `official-examples.md`, `prompt-blueprints.md`, `realistic-direction-patterns.md`)
2. **`woodfantasy-shotdesign/`** — [`woodfantasy/Seedance-ShotDesign-Skills`](https://github.com/woodfantasy/Seedance-ShotDesign-Skills) @ `05e5c3f1aded04d816d71a2c376d132b9a2f5aaf` (`MIT-0`)
   - `upstream-skill-body.md` (frontmatter stripped)
   - `references/` (16 docs: `audio-tags.md`, `cinematography.md`, `director-styles.md`, `failure-diagnosis.md`, `first-use-onboarding.md`, `industrial-workflows.md`, `long-form-storytelling.md`, `micro-expressions.md`, `multimodal-references.md`, `official-examples.md`, `prompt-contracts.md`, `quality-anchors.md`, `scenarios.md`, `seedance-specs.md`, `video-editing.md`, `workflow-router.md`)

All upstream `scripts/`, `tests/`, `agents/`, and `assets/logo.svg` were stripped.
