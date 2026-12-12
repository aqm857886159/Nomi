---
model: magi-2
name: MAGI-2
maker: Sand AI
released: "2026-11-24"
checkedAt: "2026-12-12"
headline: Sand AI’s unified 480B MoE audio-video model generating 4–30 s continuous 1080p clips with synchronized foley, ambience, and first/last frame control.
description: "MAGI-2 guide for Nomi: 4–30 s 1080p audio-video specs, #1 AA-Video-I2V v2.1 (1,158 Elo), T2V vs I2V aspect limits, and timecoded prompts."
verdict: "Built for 15–30 second continuous 1080p takes with joint foley and dialogue audio, MAGI-2 ranks #1 on AA-Video-I2V v2.1 (1,158 ± 13 Elo) and runs in Nomi across T2V, First/Last Frame, and Omni-Reference (10 images + 5 videos + 5 audio)."
bestFor:
  - Continuous 15–30 second single-take scenes with synchronized foley, room tone, and atmospheric pacing
  - Keyframe-anchored Image-to-Video transitions using explicit first and optional last frames
  - Physics-grounded macro commercials and lighting progressions at crisp 1080p / 25 FPS
notFor:
  - APIMart’s public channel does not currently expose video editing (edit) or video extension (extend), and supports 1080p resolution only
  - Image-to-Video does not accept 21:9 (21:9 works in Text-to-Video only; I2V accepts auto, 16:9, 9:16, 1:1, 4:3, and 3:4)
  - Unstructured 30 s prompts drift after ~15 s without explicit timestamps and a single camera move, and audio needs "no background music" if you want pure foley
evaluation:
  - benchmark: aa-video-i2v
    date: "2026-12-12"
    rank: 1
    rankRange: [1, 3]
    elo: 1158
    ci: 13
    votes: 6870
    summary: "Ranks #1 overall on AA-Video-I2V v2.1, excelling when anchored by sharp reference keyframes."
  - benchmark: aa-video-t2v
    date: "2026-12-12"
    rank: 7
    rankRange: [5, 12]
    elo: 1150
    ci: 12
    votes: 6326
    summary: Tracks alongside Seedance 2.5 (1,150 ± 11 Elo) in aggregate T2V quality while jointly decoding video and sound.
  - benchmark: higgsfield-video
    date: "2026-12-12"
    rank: 4
    elo: 1036.6
    ciLow: 1032.3
    ciHigh: 1041.4
    winRate: 50.12
    votes: 47797
    summary: "Places #4 overall on Higgsfield Video Arena (50.12% win rate across 47,797 votes)."
cases:
  - title: 25-Second Noir Ramen Shop Single Take
    scenario: Anchor a 25 s continuous character scene with explicit timestamp beats and one steady dolly move
    settings: Text-to-Video · 16:9 · 25 s · 1080p · Audio On
    prompt: |
      A 25-second continuous long take inside a dimly lit, rain-streaked cyberpunk ramen shop. Subject: A weary detective in a worn tan trench coat seated at a wooden counter. Action timeline: At 00:00, he stares down at a steaming bowl of noodles; at 00:08, he lifts a ceramic spoon, takes a slow sip, and sighs quietly; at 00:18, he turns his head slowly toward the neon-lit window as a patrol siren passes outside. Camera: Medium close-up, 50mm lens, slow lateral dolly track right holding steady framing. Lighting: Moody neon magenta and cyan rim light mixed with warm overhead tungsten. Sound: Soft bubbling broth, clinking ceramic spoon, heavy rain on glass, distant siren rising and fading, no background music.
  - title: Physics-Driven Iron Lantern Transformation (Short 6s Test)
    scenario: Validate physical motion progression in 6 seconds before scaling to full 25–30 s renders
    settings: Text-to-Video · 16:9 · 6 s · 1080p · Audio On
    prompt: |
      Medium shot on a dark volcanic beach at dusk. A blackened iron lantern resting on wet sand slowly heats from within; glowing orange embers crawl outward across the metal seams, sending thin ribbons of white smoke and tiny sparks rising into the sea breeze. Camera: Locked-off tripod, slight shallow depth of field. Sound: Crackling embers, low ocean surf, wind hiss, no music.
  - title: First-to-Last Frame Studio Lighting Reveal
    scenario: Drive smooth studio mist and morning light progression between two locked product frames
    settings: Image-to-Video (First/Last Frame) · auto · 8 s · Audio On
    prompt: |
      Cinematic macro product shot transitioning smoothly from the first frame to the ending frame. From 00:00 to 00:04, cold studio water mist drifts across the dark glass bottle; at 00:05, crisp morning sunbeams sweep across the label typography and droplets condense along the neck. Camera: Slow locked-off dolly push-in. Sound: Subtle glass water droplet chime, quiet studio room tone, no background music.
faqs:
  - q: How long can a single MAGI-2 clip be and at what resolution?
    a: MAGI-2 generates 4 to 30 seconds in one continuous pass at native 1080p / 25 FPS (Nomi defaults directly to 1080p without extra resolution settings).
  - q: Why does MAGI-2 add music when I only asked for sound effects?
    a: Because audio and video share a single unified MoE backbone; add "no background music" (or "ambient room tone only") at the end of your prompt to keep the mix clean.
  - q: How do I prevent geometry or character drift in 20–30 second MAGI-2 takes?
    a: Write explicit 00:00 timestamp beats, limit each clip to one camera movement, and test the action logic at 4–6 seconds before running a full 30-second pass.
  - q: Does Nomi’s MAGI-2 integration include Omni-Reference video/audio slots or 21:9 I2V?
    a: Nomi exposes Text-to-Video (including 21:9), First/Last Frame Image-to-Video (auto, 16:9, 9:16, 1:1, 4:3, 3:4 — no 21:9 in I2V), and Omni-Reference mode (up to 10 images, 5 videos, and 5 audio clips, supporting 21:9), plus enhance_prompt, seed, and nsfw_check. Video edit and extend modes are not currently exposed on the APIMart channel.
relatedModels:
  - happywan
  - seedance-2-5
  - wan-3-0
  - kling-3-0
sources:
  - title: Sand AI Launch Blog (MAGI-2, 2026-11-24)
    url: https://sand.ai/blog/magi-2/
  - title: MAGI-2 API Reference (APIMart, checked 2026-12-12)
    url: https://docs.apimart.ai/en/api-reference/videos/magi-2/generation.md
  - title: Artificial Analysis Video Text-to-Video Leaderboard
    url: https://artificialanalysis.ai/video/leaderboard/text-to-video
  - title: Artificial Analysis Video Image-to-Video Leaderboard
    url: https://artificialanalysis.ai/video/leaderboard/image-to-video
  - title: Higgsfield Video Arena Leaderboard
    url: https://higgsfield.ai/arena/video
---

## What’s new

- **480B unified audio-video MoE backbone**: Released on November 24, 2026 by Sand AI to jointly generate visuals, synchronized dialogue, room tone, and foley SFX in one pass.
- **Continuous 4–30 second 1080p / 25 FPS takes**: Sustains cohesive long shots without stitching separate segments while preserving fine skin, grain, and product text.
- **Strong keyframe anchoring**: Ranks #1 on Artificial Analysis AA-Video-I2V v2.1 (1,158 ± 13 Elo) when starting from defined keyframes.

## What it’s good for

- Continuous 15–30 second narrative takes driven by deliberate single-camera choreography and grounded environmental sound.
- First-to-last frame studio product transitions generated from Nano Banana 3 or GPT Image 2.6 stills.
- Physical transformation shots (heat, steam, water droplets, smoke) described with concrete real-world momentum.

## Prompting tips

- **Anchor beats with timestamps**: Use explicit `00:00` markers and restrict each take to one primary camera move.
- **Prototype at 4–6 seconds first**: Lock timing and physical motion cheaply before rendering 25–30 second takes.
- **Exclude unwanted score explicitly**: Always close foley-only prompts with `"no background music"`.

```text
Cinematic product commercial, macro close-up on wet dark slate. Action timeline: From 00:00 to 00:04, a matte black espresso cup sits still while faint steam rises; at 00:05, warm golden morning sunlight cuts diagonally across the rim. Camera: Locked-off macro shot with a slow rack focus onto the rising steam. Sound: Soft ceramic warmth, quiet room tone, no background music.
```

## Known limits

- Nomi’s `magi-2` node wires Text-to-Video, First/Last Frame I2V, and Omni-Reference (up to 10 images + 5 videos + 5 audio clips) alongside `enhance_prompt` (default omits field to keep default routing unless explicitly toggled), `seed`, and `nsfw_check`; APIMart’s public channel does not currently expose `edit` or `extend`.
- Image-to-Video does not accept `21:9` aspect ratio; output is fixed at 1080p (no 4K tier).
- Extreme acceleration or unguided 30 s prompts can still drift without explicit timestamp cues.
