---
model: happywan
name: HappyWan
maker: Alibaba ATH Lab
released: "2026-12-07"
checkedAt: "2026-12-12"
headline: Alibaba ATH Lab’s flagship audio-video model generating up to 45 s single-pass clips with 70 multimodal refs (50 images + 10 videos + 10 audio).
description: "HappyWan guide for Nomi: 45 s continuous output, 70 multimodal refs, Higgsfield Video Arena #1 benchmark, beat-segmented prompting, and limits."
verdict: "Offering a 45-second single-pass ceiling and up to 70 multimodal reference assets (50 images + 10 videos + 10 audio), HappyWan ranked #1 on Higgsfield Video Arena under stealth codename \"Black Falcon\"."
bestFor:
  - 30–45 second multi-beat narratives and mini-commercials generated in one unified audio-video pass
  - Heavy IP world-building using up to 50 images, 10 video clips, and 10 audio stems inside Nomi
  - Draft-to-final pipelines pairing HappyWan Prime (480P/720P drafts) with HappyWan (1080P finals)
notFor:
  - No confirmed Artificial Analysis AA-Video-T2V or I2V v2.1 entry as of 2026-12-12—do not mix Higgsfield Arena Elo across separate leaderboards
  - Long 30–45 s prompts without explicit 0-8s time ranges or "One continuous shot, no cuts" can trigger surprise cuts or burned-in subtitles
  - Nomi wires all six modes (Text, First Frame, First/Last Frame, Omni-Reference, Video Edit, Video Extend) plus return_last_frame; edit and extend lock aspect_ratio to adaptive, extend omits reference audio, and fixed integer seed is unsupported upstream
evaluation:
  - benchmark: higgsfield-video
    date: "2026-12-12"
    rank: 1
    elo: 1202.6
    ciLow: 1196.7
    ciHigh: 1208.0
    winRate: 67.97
    votes: 43858
    variant: Black Falcon
    summary: "Leads 43,858 blind pairwise votes as of 2026-12-12, staying 59.0 Elo ahead of #2 Seedance 2.5 (1,143.6 Elo)."
  - benchmark: aa-video-t2v
    date: "2026-12-12"
    status: unlisted
    summary: Not listed on AA-Video-T2V v2.1 as of 2026-12-12; validate directly via Alibaba Model Studio specs and 480P Prime drafts.
  - benchmark: aa-video-i2v
    date: "2026-12-12"
    status: unlisted
    summary: Not listed on AA-Video-I2V v2.1 as of 2026-12-12.
cases:
  - title: Single-Shot Street Food Truck Presenter (No Cuts)
    scenario: Lock one continuous camera take with clean spoken dialogue and bracketed street ambience
    settings: Text-to-Video · 16:9 · 12 s · 1080P · Audio On
    prompt: |
      A woman in her 30s with dark curly hair tied up in a red bandana and a white apron leans out of a mint-green food truck window, holding a paper boat of fish tacos toward the camera with a wide grin. Close mid-shot at eye level, steady handheld drift. Warm morning sunlight, shallow depth of field. One continuous shot, no cuts. Sound: {muffled street chatter, distant traffic}, her voice warm and quick: "Fresh catch every morning, come hungry!" No background music, no subtitles.
  - title: 20-Second Time-Segmented Mountain Trail Story
    scenario: Control purposeful cut timing with explicit 0-8s and 8-20s timestamps
    settings: Text-to-Video · 16:9 · 20 s · 1080P · Audio On
    prompt: |
      0-8s: A trail runner in a neon windbreaker jogs steadily along a narrow cliffside path at sunrise; medium tracking shot moving beside her. Sound: {rhythmic heavy breathing, loose gravel crunching underfoot}. 8-20s: She slows to a walk, stops at a weathered wooden railing, and looks out over a foggy mountain valley; slow push-in close-up shot. Sound: {wind howling softly, distant bird calls}. No background music.
  - title: Multi-Reference Role-Mapped Scene
    scenario: Separate identity styling (Image 1) from dolly speed pacing (Video 1) using Omni-Reference
    settings: Omni-Reference · adaptive · 10 s · 1080P
    prompt: |
      [Reference Mapping] Image 1 defines the cybernetic courier's jacket and face; Video 1 defines the forward dolly speed only. [Setup] Rainy Neo-Seoul overpass at dusk, wet concrete reflections, cool cyan lighting. 0-10s: Courier walks briskly toward camera through light mist, medium full shot. Sound: {wet footsteps on concrete, distant highway hum}. No background music, no subtitles.
faqs:
  - q: What is the difference between HappyWan and HappyWan Prime in Nomi?
    a: Both share identical 2–45 s duration limits, 480P/720P/1080P resolutions, native audio, and 70-asset reference slots; HappyWan Prime uses the accelerated inference queue for faster draft turnaround.
  - q: How do I prevent HappyWan from adding surprise jump cuts or burned-in subtitles?
    a: Write "One continuous shot, no cuts" for single takes—or explicit 0-8s / 8-20s beat blocks for multi-shot scenes—and close with "No background music, no subtitles".
  - q: How should I format dialogue vs. sound effects in HappyWan prompts?
    a: Place spoken dialogue inside quotes with vocal tone notes, and wrap foley or ambient sounds inside curly braces like {heavy rain on tarp}.
  - q: How many reference assets does HappyWan accept in Nomi?
    a: In Omni-Reference mode, HappyWan accepts up to 50 reference images, 10 video clips, and 10 audio files (70 total). First-frame and first/last-frame modes lock aspect ratio to the input frame instead.
relatedModels:
  - happywan-prime
  - magi-2
  - seedance-2-5
  - wan-3-0
sources:
  - title: Alibaba Cloud Model Studio (Tongyi Wan / HappyWan)
    url: https://www.alibabacloud.com/en/product/modelstudio
  - title: HappyWan Official Repository (AlibabaCloud-Official GitHub)
    url: https://github.com/AlibabaCloud-Official/HappyWan
  - title: HappyWan Video Generation Prompt Guide (Alibaba Cloud Model Studio)
    url: https://www.alibabacloud.com/help/en/model-studio/happywan-video-generation-prompt-guide
  - title: HappyWan API Reference (APIMart, checked 2026-12-12)
    url: https://docs.apimart.ai/en/api-reference/videos/happywan/generation.md
  - title: Higgsfield Video Arena Leaderboard
    url: https://higgsfield.ai/arena/video
---

## What’s new

- **Unified Alibaba ATH flagship**: Merging Tongyi Wan and HappyHorse research teams, HappyWan launched globally on December 7–8, 2026 after blind testing as `"Black Falcon"`.
- **45-second continuous generation**: Supports 2 to 45 seconds in a single pass across `480P`, `720P`, and `1080P` at 24 FPS with multilingual audio across dozens of languages and dialects.
- **70 multimodal reference assets**: Omni-Reference mode handles up to 50 images, 10 videos, and 10 audio clips together.

## What it’s good for

- Complete 20–45 second multi-beat product films and narrative scenes without manual clip stitching.
- World-building workflows binding character turnarounds, location sheets, camera motion clips, and audio stems simultaneously.
- Fast draft-to-final workflows inside Nomi using HappyWan Prime at 480P/720P before rendering finals on HappyWan 1080P.

## Prompting tips

- **Control cuts explicitly**: Specify `"One continuous shot, no cuts"` for single takes or `0-8s:` / `8-20s:` beat segments for stories.
- **Separate dialogue and foley**: Put spoken lines in quotes and wrap ambient/foley audio cues in `{ }`.
- **Disable unwanted music and text**: End clean dialogue/foley prompts with `"No background music, no subtitles"`.

```text
0-8s: Wide tracking shot moving beside a cyclist climbing a misty alpine road at sunrise. Sound: {steady breathing, bicycle chain ticking, tires rolling over damp asphalt}. 8-18s: Medium close-up as she crests the summit and pauses beside a wooden signpost looking down at the clouds below. Sound: {mountain wind rushing softly, distant cowbells}. One smooth transition, no background music, no subtitles.
```

## Known limits

- Close-up finger and hand object interactions can occasionally deform transiently.
- Nomi wires Text, First Frame, First/Last Frame, Omni-Reference, Video Edit (`edit`, locked to `adaptive` without fixed duration), and Video Extend (`extend`, locked to `adaptive` with no reference audio) plus `return_last_frame`; frame modes cannot be mixed with Omni-Reference, and fixed integer `seed` values are unsupported upstream.
- Output tops out at `1080P` (use Kling 3.0 or Seedance 2.5 when native 4K is required).
