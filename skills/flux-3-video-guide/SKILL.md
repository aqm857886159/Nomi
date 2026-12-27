---
name: flux-3-video-guide
description: "Official Black Forest Labs FLUX 3 Video routing and prompting guide. Use when writing, diagnosing, or directing FLUX 3 video shots, archival/analog formats, native audio and dialogue, cinematic inserts, keyframe continuations, or product ads."
license: MIT
metadata:
  nomi:
    version: 1.0.0
    selectable-in-workbench: true
    tools: []
    required-providers: []
    library:
      kind: skill
      indexTier: search-only
      title:
        zh-CN: FLUX 3 视频官方指南
        en: FLUX 3 Video Official Guide
      summary:
        zh-CN: Black Forest Labs 官方 FLUX 3 视频路由与写法，内置 6 篇专项参考（年代感/音频/插入镜/关键帧/广告/诊断）。
        en: Official Black Forest Labs FLUX 3 video guide with 6 specialist references (archival, audio, inserts, keyframes, ads, prompt doctor).
      creatorSummary:
        zh-CN: "FLUX 3 视频官方写法指南，涵盖广告、关键帧、年代感、音频与提示词排障技巧。"
        en: "Official FLUX 3 video guide covering ads, keyframes, archival looks, audio, and prompt fixes."
      appliesTo:
        - video
      group:
        zh-CN: 创作流程
        en: Workflow
      slots: []
      source:
        url: https://github.com/black-forest-labs/skills/blob/8907d515b0ac270a988ec7a239add81ee13d6cba/skills/flux-3-video/SKILL.md
        revision: 8907d515b0ac270a988ec7a239add81ee13d6cba
        author: Black Forest Labs
        changes: >-
          Nomi consolidates skills/flux-3-video and 6 FLUX 3 video specialist skills (archival-formats,
          audio-dialogue, cinematic-inserts, keyframes-continuation, product-ads, prompt-doctor) plus
          their supporting guides into one single-entry pack under references/. Excludes bfl-api,
          flux-3-generate API docs, build scripts, and strips one external CLI command from product-ads-pipeline.md.
          Marks indexTier as search-only for W7 Tier 1 routing. Uses a Nomi-generated local-output
          16:9 WebP cover (flux-3-image-klein @ 2K, visually verified clean and watermark-free).
        evidence:
          - https://github.com/black-forest-labs/skills/blob/8907d515b0ac270a988ec7a239add81ee13d6cba/skills/flux-3-video/SKILL.md
          - https://github.com/black-forest-labs/skills/blob/8907d515b0ac270a988ec7a239add81ee13d6cba/LICENSE
      preview:
        path: assets/cover.webp
        type: image
        provenance: local-output
---

> Nomi: This pack bundles Black Forest Labs' 6 FLUX 3 video specialist guides inside `references/` (read on demand). Generation parameters (duration, aspect ratio, resolution, draft/cache availability) follow the FLUX 3 model selected in Nomi.

# FLUX 3 Video Router

Route a request to the smallest set of specialists that can complete it. When the request
already names one narrow job, use that specialist directly.

| User intent | Skill |
| --- | --- |
| Diagnose or repair a brief before generation | `references/prompt-doctor.md` |
| Write a text-to-video prompt for a new shot | `references/cinematic-inserts.md` |
| Build from supplied images or video | `references/keyframes-continuation.md` |
| Direct dialogue, voiceover, ambience, effects, or music | `references/audio-dialogue.md` |
| Give a shot a period or archival look | `references/archival-formats.md` |
| Submit, poll, enhance, download, or technically review | `flux-3-generate` |
| Build a finished product ad with voiceover | `references/product-ads.md` |

Default sequence, skipping completed stages:

```text
Prompt Doctor (until READY; owns the shot-structure decision)
  → Cinematic Inserts OR Keyframes & Continuation (one, chosen by whether
    supplied media must constrain the result)
  → Audio & Dialogue (only when sound matters)
  → Generate (only when execution is requested)
```

Draft before committing anything unproven: a full render takes minutes, and the chosen
draft replays at full quality.

A handoff between skills carries: outcome, the route (`mode` plus its media field:
`t2v`, `i2v`/`keyframes`, `v2v`/`start_video`, or `draft_enhance`/`draft_cache`), the
one required action, source roles, invariants, delivery (duration, aspect, resolution,
shot structure), camera, audio, text strategy, and risks. It is complete when the
receiving skill can act without inventing a consequential choice.

Deterministic requirements (exact typography, frame-accurate sync, final mixing) need an
explicit post-production plan, not a generation attempt.

Reference: [docs.bfl.ai](https://docs.bfl.ai)

## Bundled Specialist References

- `references/prompt-doctor.md` — diagnose weak or failing prompts (`references/prompt-doctor-brief-template.md`)
- `references/archival-formats.md` — period film, tape, broadcast, and verifiable artifact cues
- `references/audio-dialogue.md` — native audio, dialogue pacing, ambience, and mixing boundaries
- `references/cinematic-inserts.md` — cutaway inserts (`references/cinematic-inserts-field-guide.md`, `references/cinematic-inserts-review-scorecard.md`)
- `references/keyframes-continuation.md` — start/end keyframes, continuation, and start_video control
- `references/product-ads.md` — product ad shot planning (`references/product-ads-pipeline.md`)
