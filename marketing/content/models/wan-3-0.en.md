---
model: wan 3.0
name: Wan 3.0
maker: Alibaba Cloud (Tongyi Wan)
released: "2026-08"
checkedAt: "2026-12-12"
headline: Alibaba's Wan 3.0, with native 30-second duration, up to 20 reference assets, document and webpage parsing, and built-in audio.
description: "Wan 3.0 guide for Nomi: #1 AA-Video-Editing (1,217 Elo), #3 T2V (1,171 Elo), 2–30 s 1080P audio-video, 20 omni-refs, and Prime tier."
verdict: "Ranked #1 on Artificial Analysis AA-Video-Editing v1.2 (1,217 ± 9 Elo) and #3 on AA-Video-T2V v2.1 (1,171 ± 11 Elo), Wan 3.0 delivers 2–30 s synchronized audio-video and 20 multimodal references across 3 Nomi providers."
bestFor:
  - Top-ranked 2–30 second Text-to-Video with synchronized dialogue, foley, and ambience
  - Multi-reference narrative takes binding up to 10 images, 5 videos, and 5 audio files
  - Prototyping framing at 480P / 720P (or on Wan 3.0 Prime) before rendering 1080P finals
notFor:
  - Caps at 1080P / 30 FPS with closed hosted weights (choose Kling 3.0 or Seedance 2.5 for native 4K)
  - Standard 1080P renders queue significantly slower than 720P or Wan 3.0 Prime
  - First/last frames and Omni-Reference pools are mutually exclusive; avoid dense multi-line in-frame text
evaluation:
  - benchmark: aa-video-t2v
    date: "2026-12-12"
    rank: 3
    rankRange: [1, 4]
    elo: 1171
    ci: 11
    votes: 10123
    summary: "Places #3 on AA-Video-T2V v2.1 (range 1–4 across 10,123 samples) with strong audio-visual alignment and 30 s temporal stability."
  - benchmark: aa-video-editing
    date: "2026-12-12"
    rank: 1
    elo: 1217
    ci: 9
    votes: 11793
    summary: "Leads AA-Video-Editing v1.2 at #1 (11,793 samples), 39 Elo ahead of #2, excelling at targeted video edits."
  - benchmark: aa-video-i2v
    date: "2026-12-12"
    rank: 16
    rankRange: [12, 17]
    elo: 1110
    ci: 12
    votes: 8509
    summary: "Places #16 on AA-Video-I2V v2.1 (8,509 samples); strongest on text-to-video and video editing."
  - benchmark: higgsfield-video
    date: "2026-12-12"
    rank: 5
    elo: 965.3
    ciLow: 960.1
    ciHigh: 969.5
    winRate: 50.0
    votes: 47795
    summary: "Places #5 on Higgsfield Video Arena (50.00% win rate across 47,795 votes)."
cases:
  - title: Golden-Hour Pier Spoken Dialogue Take
    scenario: Deliver natural American English speech with sea-breeze ambience and zero background music clutter
    settings: Text-to-Video · 16:9 · 10 s · 1080P · Audio On
    prompt: |
      A 1080p single continuous shot. A woman in her mid-twenties with wavy copper-red hair and a cream knit sweater leans on the wooden rail of a pier at golden hour. She turns to the camera and says with a warm, amused expression: "Nobody filmed this. Somebody typed it." She smiles as a gentle breeze lifts her hair. Low warm sun from the left, sea softly blurred in the background, 50mm lens, shallow depth of field. Audio: her clear warm voice in American English, gentle waves against the pier, a light breeze, distant gulls. No background music.
  - title: 3-Shot Culinary Night Market Sequence
    scenario: Combine wide flame toss, slow-motion wok macro, and counter reveal across 20 seconds
    settings: Text-to-Video · 16:9 · 20 s · 1080P · Audio On
    prompt: |
      A cinematic night market sequence in three shots. Shot 1 [0-6s]: Wide shot, a street food stall glows under red paper lanterns in light rain as a cook tosses noodles in a wok and a burst of flame leaps up. Shot 2 [7-13s]: Hard cut to a close-up of the wok, noodles and vegetables flipping through flames in slow motion, sparks and steam rising. Shot 3 [14-20s]: Hard cut to a medium shot, the cook slides a steaming plate across the counter toward the camera and smiles. Audio: sizzling wok, spitting oil, soft patter of rain, distant night market chatter. No background music.
  - title: Two-Character Fashion Runway Lock
    scenario: Keep two distinct model identities and garments separated side-by-side without feature bleeding
    settings: Omni-Reference · adaptive · 12 s · 1080P
    prompt: |
      A cinematic fashion runway show. @Image 1 and @Image 2 walk side-by-side down a minimalist concrete runway, keeping each character's exact face and outfit distinct without blending. Crisp high-contrast overhead spotlighting. @Image 1 turns her head slightly left while @Image 2 gazes steadily forward. Camera tracks smoothly backward in front of them at a low angle. Audio: heavy bass electronic runway beat, synchronized heels clicking on concrete. No dialogue.
faqs:
  - q: Is Wan 3.0 open-weight like Wan 2.1 and 2.2?
    a: No. Alibaba shifted Wan 3.0 to a proprietary hosted commercial API available through Model Studio and partners including Kie.ai, APIMart, and Runway Dev.
  - q: Does Wan 3.0 support 4K resolution?
    a: No. Wan 3.0 generates 480P, 720P, and 1080P at 30 FPS. Choose Kling 3.0, Seedance 2.5, or Veo 3.1 when native 4K is required.
  - q: What does wan-3-0-prime offer compared to standard wan-3-0?
    a: It provides the same 2–30 s duration, 1080P resolution, and 10+5+5 reference caps while accelerating render turnaround.
  - q: When should I choose Wan 3.0 vs. HappyWan?
    a: "Wan 3.0 leads AA-Video-Editing v1.2 (#1) and ranks #3 on AA-Video-T2V v2.1 across 3 Nomi vendors; step up to HappyWan when you need 30–45 s single takes or up to 70 multimodal reference assets."
relatedModels:
  - happywan
  - seedance-2-5
  - magi-2
  - kling-3-0
sources:
  - title: Wan official site — Wan 3.0 feature overview
    url: https://wan.video/
  - title: Alibaba Cloud Model Studio
    url: https://www.alibabacloud.com/en/product/modelstudio
  - title: Wan 3.0 API reference (Kie.ai)
    url: https://docs.kie.ai/market/wan/3-0-video.md
  - title: Wan 3.0 API reference (APIMart)
    url: https://docs.apimart.ai/cn/api-reference/videos/wan3.0-video/generation
  - title: Artificial Analysis Video Text-to-Video Leaderboard
    url: https://artificialanalysis.ai/video/leaderboard/text-to-video
  - title: Artificial Analysis Video Editing Leaderboard
    url: https://artificialanalysis.ai/video/leaderboard/video-editing
  - title: Artificial Analysis Video Image-to-Video Leaderboard
    url: https://artificialanalysis.ai/video/leaderboard/image-to-video
  - title: Higgsfield Video Arena Leaderboard
    url: https://higgsfield.ai/arena/video
---

## What’s new

- **Native 30-second duration**: a single generation can run up to 30 seconds, which Wan says supports more complete storytelling and creative freedom, including a "smart duration" mode that lets the model judge the right length itself.
- **Omni-creation with up to 20 reference assets**: images, video and audio combined can total up to 20 references, and Wan can also parse complex documents and webpages as reference material.
- **Pixel-level consistency**: Wan says it accurately reproduces reference detail, aimed at production workflows where delivery certainty matters — not just an approximate likeness.
- **Immersive audiovisual quality and precise video editing**: Wan highlights across-the-board gains in realism, texture and sound design in this version, plus instruction- or reference-based editing of existing video.

## What it’s good for

- Longer shorts that need to tell a complete story in one native 30-second take, without stitching together several shorter clips.
- Brand and product work where reference detail needs to come through accurately.
- Making a targeted edit to an existing clip with a text instruction or reference, instead of regenerating the whole thing.

## Prompting tips

- **Prompts have generous headroom, up to 20,000 characters** — enough to spell out scene, characters, and camera work in detail.
- **First/last-frame mode and omni-reference mode are mutually exclusive**: choosing first/last-frame rules out adding reference images, video, or audio, and vice versa.
- **Reference video and audio duration is counted per clip**: 1–15 seconds each, and combined with the output length, the total can't exceed 30 seconds.
- **Leave the aspect ratio on adaptive unless you're sure**: it's inferred from your reference material by default, and forcing a ratio can clash with what you supplied.
- **Decide on audio up front**: it's on by default, so switch it off explicitly if you don't want generated sound.

```text
Omni-reference, adaptive ratio, 1080P, 20 seconds.
The girl in reference image 1 keeps the same face and white dress throughout.
Reference video 1 sets the camera rhythm: a slow lateral approach, then one steady orbit.
A garden at dawn, dappled light through the leaves, she walks through the flowers and stops under a cherry tree, looking up with a smile.
Sound: birdsong, a light breeze through the leaves, distant wind chimes.
```

## Known limits

- First/last-frame mode and omni-reference mode can't be used together.
- NSFW filtering is off by default, and the docs note filtering effectiveness isn't guaranteed, so content compliance is on you.
- Reference video and images have resolution, aspect-ratio, and file-size limits — material outside those bounds won't be accepted.
