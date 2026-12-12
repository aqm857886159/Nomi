---
model: happywan prime
name: HappyWan Prime
maker: Alibaba ATH Lab
released: "2026-12-07"
checkedAt: "2026-12-12"
headline: Speed-accelerated tier of HappyWan keeping the full 2–45 s range, 1080P output, and 70 multimodal reference limits for rapid iteration.
description: "HappyWan Prime in Nomi: identical 45 s duration and 70-asset reference limits on an accelerated queue for fast 480P/720P pre-vis and 1080P cuts."
verdict: Shares HappyWan’s exact 45-second cap, 1080P ceiling, and 70-asset Omni-Reference capacity while running on an accelerated queue for rapid pre-vis and creative iteration.
bestFor:
  - Fast 480P / 720P blocking checks of 20–45 second beat timing and multi-reference bindings
  - Parallel A/B camera-move testing on Nomi’s spatial canvas with shorter wait times
  - Time-sensitive daily commercial shoots where turnaround latency matters most
notFor:
  - No standalone Artificial Analysis AA-Video v2.1 entry as of 2026-12-12
  - Runs at Prime accelerated rate tiers compared with standard HappyWan when batch-rendering final 1080P sequences
  - Still requires explicit timestamps or "One continuous shot, no cuts" to avoid surprise cuts
evaluation:
  - benchmark: higgsfield-video
    date: "2026-12-12"
    rank: 1
    elo: 1202.6
    ciLow: 1196.7
    ciHigh: 1208.0
    winRate: 67.97
    votes: 43858
    variant: "Shared base: HappyWan"
    summary: Built on the same HappyWan backbone leading Higgsfield Video Arena as of 2026-12-12; Prime optimizes queue throughput with no separate leaderboard entry.
  - benchmark: aa-video-t2v
    date: "2026-12-12"
    status: unlisted
    summary: Neither HappyWan nor HappyWan Prime is listed on AA-Video-T2V v2.1 as of 2026-12-12.
cases:
  - title: 480P Multi-Reference Motion Pre-Vis
    scenario: Validate character identity and reference-video pacing quickly before committing to 1080P
    settings: Omni-Reference · adaptive · 10 s · 480P
    prompt: |
      [Reference Mapping] Image 1 locks the explorer's weathered parka and backpack; Video 1 sets the gentle handheld follow speed only. 0-10s: Explorer steps through misty pine forest toward a glowing cabin window, medium rear tracking shot. Sound: {boots crunching pine needles, soft wind through branches}. One continuous shot, no background music, no subtitles.
  - title: Vertical Product Unboxing Pacing Test
    scenario: Test two-beat vertical rhythm and crisp tactile sound design in 15 seconds
    settings: Text-to-Video · 9:16 · 15 s · 720P · Audio On
    prompt: |
      0-6s: Close-up overhead shot on a clean light-oak desk as hands unbox a matte slate-blue mechanical keyboard; crisp studio lighting. Sound: {cardboard sliding open, crisp tactile click}. 6-15s: Cut to low 45-degree angle typing test, warm morning light across the keycaps. Sound: {deep thocky mechanical keystrokes}, voiceover cheerful: "Built for all-day flow." No background music, no subtitles.
faqs:
  - q: Does HappyWan Prime change generation capabilities compared to HappyWan?
    a: No—both expose identical 2–45 s durations, 480P/720P/1080P output, native audio, and 50+10+10 reference slots. HappyWan Prime routes jobs through a faster inference queue.
  - q: What is the best workflow combining HappyWan Prime and HappyWan?
    a: Prototype blocking, voice sync, and reference mapping at 480P or 720P on HappyWan Prime, then render final 1080P takes on either Prime or standard HappyWan.
relatedModels:
  - happywan
  - wan-3-0
  - seedance-2-5
  - magi-2
sources:
  - title: HappyWan & HappyWan Prime API Reference (APIMart, checked 2026-12-12)
    url: https://docs.apimart.ai/en/api-reference/videos/happywan/generation.md
  - title: Alibaba Cloud Model Studio
    url: https://www.alibabacloud.com/en/product/modelstudio
  - title: HappyWan Official Repository (AlibabaCloud-Official GitHub)
    url: https://github.com/AlibabaCloud-Official/HappyWan
  - title: Higgsfield Video Arena Leaderboard
    url: https://higgsfield.ai/arena/video
---

## What’s new

- **Accelerated HappyWan tier**: Retains the full 45-second single-pass duration, audio sync across dozens of languages and dialects, and 70 multimodal reference limits while reducing queue turnaround.
- **Full six-mode coverage in Nomi**: Supports Text-to-Video, First Frame, First/Last Frame, Omni-Reference (`50 images + 10 videos + 10 audio`), Video Edit (`edit`), and Video Extend (`extend`), plus `return_last_frame` and `nsfw_check`.
- **480P to 1080P flexibility**: Ideal for rapid low-resolution pre-vis before scaling winning prompts up to 1080P.

## What it’s good for

- Validating multi-beat 20–45 second choreography and dialogue timing quickly on Nomi’s storyboard.
- Running multi-take variations side-by-side on the spatial canvas without long render queues.
- Tight-turnaround ad creatives and social cuts.

## Prompting tips

- **Follow HappyWan’s timing rules**: Use `0-6s:` / `6-15s:` beat blocks or `"One continuous shot, no cuts"`.
- **Draft at 480P first**: Confirm pacing and reference adherence at 480P before switching to 1080P.
- **Isolate audio cues cleanly**: Wrap foley in `{ }`, put spoken lines in quotes, and end with `"No background music, no subtitles"`.

```text
0-7s: Medium shot inside a quiet pottery studio, warm afternoon sunbeams hitting a spinning clay wheel as artisan hands shape a tall ceramic vase. Sound: {wet clay sliding softly, low electric wheel hum}. 7-14s: Slow push-in close-up on the smooth rim forming cleanly. One continuous shot, no cuts, no background music, no subtitles.
```

## Known limits

- Caps at `1080P` (no native 4K).
- Frame-anchored modes (`first_frame` / `last_frame`) are mutually exclusive with Omni-Reference; `edit` and `extend` force `aspect_ratio: adaptive` (`extend` forbids `audio_urls`), and fixed integer `seed` values are unsupported upstream.
- Accelerated inference carries Prime tier provider rates compared with the standard queue.
