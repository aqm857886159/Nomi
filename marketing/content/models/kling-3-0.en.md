---
model: 可灵 3.0
name: Kling 3.0
maker: Kuaishou (Kling AI)
released: "2026-01-31"
checkedAt: "2026-12-12"
headline: Kuaishou's flagship Kling video model, with multi-shot storyboarding, synchronized audio-video generation, element references, and native 4K output.
description: "Kling 3.0 in Nomi: native 4K / 60fps video, 3–15 s multi-shot cuts, multilingual lip-sync, AA-Video v2.1 anchor baseline, and shot-reverse-shot prompts."
verdict: Built around native 4K diffusion and up to 6 multi-shot cuts inside a 3–15 s pass with multilingual dialogue sync, Kling 3.0 1080p also serves as the 1,000 Elo anchor baseline on Artificial Analysis AA-Video v2.1.
bestFor:
  - Multi-shot 3–15 second commercial or dialogue scenes using shot-reverse-shot continuity
  - High-speed action and automotive tracking requiring native 4K detail and smooth motion
  - Multilingual spoken lines across English, Chinese, Japanese, Korean, and Spanish with matching foley
notFor:
  - Single-take durations beyond 15 seconds (use Seedance 2.5, Wan 3.0, MAGI-2, or HappyWan for 30–45 s clips)
  - Heavy multi-video/multi-audio reference pools (Nomi’s kling-3-0 exposes 2 image_ref slots plus first/last frames; kling-3-0-turbo has no audio)
  - Exact frame-by-frame editorial cut timing, which is still best assembled across separate shots on Nomi’s timeline
evaluation:
  - benchmark: aa-video-t2v
    date: "2026-12-12"
    rank: 28
    rankRange: [28, 29]
    elo: 1000
    anchor: true
    votes: 8891
    variant: 1080p (Pro)
    summary: "Official fixed 1,000 Elo reference anchor for AA-Video-T2V v2.1 (Kling 3.0 Omni 1080p Pro ranks #27 at 1,012 ± 12 Elo)."
  - benchmark: aa-video-i2v
    date: "2026-12-12"
    rank: 29
    rankRange: [27, 30]
    elo: 1000
    anchor: true
    votes: 6647
    variant: 1080p (Pro)
    summary: Serves as the fixed 1,000 Elo reference anchor on AA-Video-I2V v2.1 across 6,647 samples.
cases:
  - title: Shot-Reverse-Shot Cafe Dialogue (3 Cuts)
    scenario: Direct a two-character exchange across three automatic cuts while preserving lighting and wardrobe
    settings: Text-to-Video · 16:9 · 10–15 s · 1080p / 4K · Audio On
    prompt: |
      Master Prompt: Warm sunlit Parisian cafe interior, shallow depth of field, 35mm film grain. Character A is a man in a navy wool sweater; Character B is a woman in an olive trench coat across the table.
      Shot 1 (4s): Medium over-the-shoulder shot on Character A; he leans forward and says calmly in English: "Did you bring the key?"
      Shot 2 (4s): Cut to reverse close-up on Character B; she smiles faintly, slides a brass key across the marble table, and replies: "Right where we left it."
      Shot 3 (4s): High-angle close-up on their hands and the brass key catching morning sunlight. Ambient espresso machine hum, clinking porcelain cups.
  - title: High-Speed Twilight Mountain Coupe Ad
    scenario: Chain low-angle tracking, wheel macro spray, and driver cockpit POV at native 4K clarity
    settings: Text-to-Video · 16:9 · 10 s · 4K · Audio On
    prompt: |
      Master Prompt: Matte obsidian electric coupe speeding along a rain-slicked mountain switchback at twilight, cool overcast reflections.
      Shot 1 (4s): Low-angle front tracking shot as headlights cut through mist. Sound: quiet electric motor whine, wet tires slicing pavement.
      Shot 2 (3s): Tight wheel-level macro tracking shot watching water spray off the spinning alloy rim.
      Shot 3 (3s): Interior dashboard POV through the windshield as the road curves open toward city lights below.
faqs:
  - q: Does Kling 3.0 output native 4K or post-hoc upscaled 4K?
    a: Kling 3.0’s MVL framework generates native 4K directly within diffusion (alongside 720p and 1080p) and supports fluid motion up to 60 FPS.
  - q: What is the difference between kling-3-0 and kling-3-0-turbo in Nomi?
    a: kling-3-0 supports 720p, 1080p, and 4K, 2 reference images, first/last frames, and synchronized audio; kling-3-0-turbo prioritizes speed at 720p/1080p with first-frame only and no generated audio.
  - q: How do I script multi-shot cuts reliably in Kling 3.0?
    a: Start with a Master Prompt establishing global lighting and character wardrobe, then split actions cleanly into Shot 1 (4s), Shot 2 (4s), Shot 3 (4s) lines with quoted spoken dialogue.
relatedModels:
  - seedance-2-5
  - wan-3-0
  - magi-2
  - veo-3-1
sources:
  - title: Kling AI official release notes (Kling 3.0 full rollout, 2026-01-31)
    url: https://kling.ai/release-note/release-history
  - title: Kuaishou IR Kling 3.0 Global Launch (2026-02-05)
    url: https://ir.kuaishou.com/news-releases/news-release-details/kling-ai-launches-30-model-ushering-era-where-everyone-can-be/
  - title: Kling AI Open Platform API docs — Getting Started overview
    url: https://kling.ai/document-api/guides/get-started/overview
  - title: Kling 3.0 API reference (Kie.ai)
    url: https://docs.kie.ai/market/kling/kling-3-0
  - title: Artificial Analysis Video Text-to-Video Leaderboard
    url: https://artificialanalysis.ai/video/leaderboard/text-to-video
  - title: Artificial Analysis Video Image-to-Video Leaderboard
    url: https://artificialanalysis.ai/video/leaderboard/image-to-video
---

## What’s new

- **Synchronized audio-video generation**: clips come with matching sound built in, no separate audio pass needed — Kuaishou lists this as a core 3.0-series capability.
- **Multi-shot storyboarding**: up to 5 shots in one generation, each with its own prompt, so a whole short story can play out in one take.
- **Element references**: tag up to 3 reference elements with `@name` syntax — people, products, or sounds — and the model keeps them consistent throughout the clip.
- **Native 4K output**: Kling AI said in April 2026 it was the first AI video model with native 4K output, and the 3.0 series can render directly at that tier.

## What it’s good for

- Multi-shot shorts that need a real beginning, middle and end: ads, product films, short-drama scenes.
- Projects where a character or product has to look the same in every shot — pin it down with element references.
- Clips that need built-in sound instead of a separate audio pass afterward.

## Prompting tips

- **Pick a quality tier first**: std, pro, or 4K — higher tiers hold more detail but render slower.
- **State duration in seconds**: 3–15 seconds per task; in multi-shot mode, split that total across the shots explicitly.
- **Turn sound on when you want it**, and describe the actual sound rather than just saying "with audio".
- **Reference elements with `@name`**: up to 3 elements per task, each holding 2–4 images, one 3–8 second video clip, or one 5–30 second audio clip.
- **Skip the aspect ratio when you supply an image**: it's picked up automatically from the reference image.
- **Mark shot boundaries clearly in multi-shot mode**: one sentence per shot, not several scenes crammed into one line.

```text
16:9, pro quality, 15 seconds, three connected shots, sound on.
Reference @girl: same face, same red coat, consistent throughout.
Shot 1 (0-5s): early morning, she steps out of a café holding a coffee cup.
Shot 2 (5-10s): medium shot, she sits on a bench as the wind lifts her hair.
Shot 3 (10-15s): wide shot, she looks down the street and smiles.
Sound: street ambience, wind, distant traffic. No extra people in frame.
```

## Known limits

- Multi-shot mode only supports a first-frame image — it can't be combined with first-and-last-frame mode.
- Each task can reference at most 3 `@` elements, and each element has its own caps (2–4 images, one video clip, one audio clip).
- Higher quality tiers, especially 4K, take longer to render — the docs don't give an exact multiplier.
