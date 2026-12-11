---
model: seedance 2.5
name: Seedance 2.5
maker: ByteDance Seed
released: "2026-07-31"
checkedAt: "2026-12-12"
headline: ByteDance’s video model that generates multi-shot clips of up to 30 seconds with sound, taking up to 30 reference images, 10 videos and 10 audio clips at once.
description: "Seedance 2.5 guide for Nomi: 30 s 4K multi-shot video, 50 omni-refs, #2 AA-Video-I2V (1,156 Elo), bracketed audio prompts, and 480p sample mode."
verdict: "Combining a 50-asset Omni-Reference pool (30 images + 10 videos + 10 audio) with native 4K up to 30 seconds, Seedance 2.5 ranks #2 on AA-Video-I2V v2.1 (1,156 ± 13 Elo) and #2 on Higgsfield Video Arena across 5 Nomi providers."
bestFor:
  - Commercial and short-drama workflows pairing character sheets (@Image), motion choreography (@Video), and audio stems (@Audio) up to 50 files
  - Multi-shot 30-second takes using bracketed SFX, dialogue, and music separation
  - Drafting camera pacing cheaply in APIMart 480p sample mode before promoting locked prompts to 1080p or 4K
notFor:
  - First/last frame interpolation and Omni-Reference pools (@Image/@Video) are mutually exclusive per generation pass
  - Unsegmented 30-second prompts without explicit [0-3s] / [3-8s] shot beats can drift props or wardrobe
  - Layering overlapping spoken lines with heavy simultaneous SFX can muddle audio unless tracks are bracket-separated
evaluation:
  - benchmark: aa-video-i2v
    date: "2026-12-12"
    rank: 2
    rankRange: [1, 3]
    elo: 1156
    ci: 13
    votes: 8411
    summary: "Places #2 on AA-Video-I2V v2.1 (within 2 Elo of #1 MAGI-2 with overlapping 95% CIs), excelling with multi-image character and environment anchors."
  - benchmark: aa-video-t2v
    date: "2026-12-12"
    rank: 6
    rankRange: [5, 12]
    elo: 1150
    ci: 11
    votes: 10101
    summary: "Places #6 on AA-Video-T2V v2.1 across 10,101 samples with strong multi-shot prompt adherence over 2.0."
  - benchmark: aa-video-editing
    date: "2026-12-12"
    rank: 3
    rankRange: [2, 4]
    elo: 1169
    ci: 10
    votes: 9671
    summary: "Places #3 on AA-Video-Editing v1.2 (9,671 samples) for localized edits and reference-driven camera control."
  - benchmark: higgsfield-video
    date: "2026-12-12"
    rank: 2
    elo: 1143.6
    ciLow: 1137.2
    ciHigh: 1151.5
    winRate: 54.42
    votes: 37271
    summary: "Ranks #2 on Higgsfield Video Arena (54.42% win rate across 37,271 votes), behind HappyWan."
cases:
  - title: 50-Asset Omni-Reference Action Transfer
    scenario: Transfer stunt choreography from a reference video onto a custom armored warrior inside a new bamboo courtyard
    settings: Omni-Reference · 16:9 · 10 s · 1080p
    prompt: |
      @Image1 defines the warrior's facial features and bronze armor. @Video1 dictates the exact martial arts choreography and sweeping 180-degree camera arc, ignoring its original studio background. The scene takes place inside @Image2 (a misty bamboo courtyard at dawn). Audio: @Audio1 provides the orchestral percussion cue, paired with <bamboo leaves rustling> and <metal blade slicing air>.
  - title: Bracket-Separated Multi-Shot Rainy Alley Scene
    scenario: Separate SFX < >, spoken dialogue { }, and score ( ) cleanly across a two-shot cut
    settings: Text-to-Video · 16:9 · 8 s · 1080p · Audio On
    prompt: |
      Shot 1 [0-3s]: Static wide shot, a traveler in a matte yellow rain jacket stands on a neon-lit Tokyo street corner in pouring rain, reflective wet asphalt. Audio: <heavy rhythmic rain on fabric>, (low melancholic synth drone). Shot 2 [3-8s]: Low-angle tracking shot moving backward ahead of him as he turns into a narrow lantern alley and says calmly: {We are out of time.} Audio: <footsteps splashing in puddles>, <distant muffled sirens>.
  - title: 480p Sample Pre-Vis to 4K Commercial Final
    scenario: Prototype camera orbit and steam timing in APIMart 480p sample mode before final 4K rendering
    settings: Text-to-Video · 16:9 · 10 s · 480p Sample -> 4K Final
    prompt: |
      A vintage brushed-aluminum espresso machine on a warm walnut counter in morning sunbeams. Slow orbital push-in, shallow depth of field. From 0-5s, dark crema-rich espresso pours smoothly into a pre-warmed glass; from 5-10s, steam curls upward through golden light dust motes. Audio: <high-pressure espresso extraction hiss>, <soft ceramic clink>, (warm acoustic guitar chord).
faqs:
  - q: Why can’t I mix First/Last Frame and @Image references in Seedance 2.5?
    a: Upstream endpoints separate frame-anchored interpolation (first_frame / last_frame) from the Omni-Reference pool (image_ref / video_ref / audio_ref) as mutually exclusive modes in a single request.
  - q: How do Seedance 2.5’s audio brackets work?
    a: Use angle brackets < > for foley sound effects, curly braces { } for spoken dialogue, and parentheses ( ) for music or background ambience so the joint audio decoder separates tracks cleanly.
  - q: What is seedance-2-5-apimart-sample in Nomi?
    a: It is APIMart’s 480p sample preview tier for Seedance 2.5, built to validate prompt timing and camera blocking cheaply before committing to 1080p or 4K renders.
  - q: How does Seedance 2.5 compare to Wan 3.0 and HappyWan?
    a: Seedance 2.5 delivers native 4K output across 5 Nomi vendors with 50 references; Wan 3.0 caps at 1080p (20 refs) with slightly higher T2V Elo, while HappyWan extends up to 45 s and 70 refs at 1080p.
relatedModels:
  - happywan
  - kling-3-0
  - wan-3-0
  - magi-2
sources:
  - title: Introducing Seedance 2.5 (ByteDance Seed blog, 2026-07-31)
    url: https://seed.bytedance.com/en/blog/one-take-creation-flexible-referencing-introducing-seedance-2-5
  - title: Seedance 2.5 product page (ByteDance Seed)
    url: https://seed.bytedance.com/en/seedance2_5
  - title: Seedance 2.5 prompt guide (Dreamina)
    url: https://dreamina.capcut.com/seedance/seedance-2-5-prompt
  - title: Seedance 2.5 API reference (Kie.ai)
    url: https://docs.kie.ai/market/bytedance/seedance-2-5
  - title: Artificial Analysis Video Text-to-Video Leaderboard
    url: https://artificialanalysis.ai/video/leaderboard/text-to-video
  - title: Artificial Analysis Video Image-to-Video Leaderboard
    url: https://artificialanalysis.ai/video/leaderboard/image-to-video
  - title: Artificial Analysis Video Editing Leaderboard
    url: https://artificialanalysis.ai/video/leaderboard/video-editing
  - title: Higgsfield Video Arena Leaderboard
    url: https://higgsfield.ai/arena/video
---

## What’s new

- **Up to 30 seconds in one generation**, twice as long as 2.0, and you can keep extending it. Thirty seconds is enough for several connected shots that take a small story from setup to ending.
- **Far more references**: up to 30 images, 10 videos and 10 audio clips per generation, so characters, products, locations and sound can all be matched.
- **Edit one part only**: point at a moment and change it instead of regenerating the whole clip. ByteDance also lists green-screen, clay-model and reference-video camera editing.
- **Smoother shot changes**: according to ByteDance, cuts and scene changes hold together better, and materials, skin, eyes and lighting look more real.

## What it’s good for

- Complete short pieces under 30 seconds that need a beginning, middle and end: ads, product films, short-drama scenes.
- Films where a character or product must look the same throughout: hand it reference images, video and audio together.
- A clip that is almost right: fix one detail with a local edit instead of starting over.

## Prompting tips

- **State the format first**: duration, aspect ratio and number of shots, e.g. “30 seconds, 16:9, four connected shots”.
- **Write the timing in beats**: 0–6 s setup, 6–18 s development, 18–26 s climax, 26–30 s closing frame.
- **Name shot size and camera move separately**: “medium close-up, slow clockwise orbit”, not a move buried in style words.
- **Tie each reference to a person or object**: say which reference image is whom and that they must stay consistent.
- **Attach sounds to actions**: “rain, a distant tram, a suitcase latch” rather than “nice sound”.
- **Only list the exclusions that matter**: “no face changes, no wardrobe changes, no extra people”.

```text
30 seconds, 16:9, four connected shots. The girl in reference image 1 keeps the same face and the same yellow raincoat throughout.
A seaside town at dawn. 0–6 s: wide shot, she walks her bicycle down a cobbled slope. 6–18 s: medium tracking shot, she parks under the lighthouse and looks out to sea.
18–26 s: close-up, the sea wind lifts her hood and she smiles. 26–30 s: extreme wide closing frame on the lighthouse and the whole bay.
Sound: waves, a bicycle chain, distant gulls. No face changes, no extra people.
```

## Known limits

- ByteDance says the physical plausibility of complex motion and stability when several subjects interact still need work.
- First-and-last-frame mode and multi-reference mode cannot be combined: with first and last frames set, you cannot add reference images, videos or audio.
