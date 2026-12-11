---
model: veo 3.1
name: Veo 3.1
maker: Google DeepMind
released: "2025-10-15"
checkedAt: "2026-12-12"
headline: Google DeepMind’s video model with native synchronized sound and dialogue, able to chain reference-image-driven clips into scenes over a minute long.
description: "Veo 3.1 in Nomi: Ingredients to Video (3 refs), native 9:16 vertical, 48kHz audio, AA-Video-T2V v2.1 (963 Elo), and Google’s 5-part formula."
verdict: Prized for natural skin lighting, 48kHz stereo soundscapes, and native 9:16 Ingredients to Video (up to 3 reference stills), Veo 3.1 pairs cleanly downstream of Nano Banana stills inside Nomi.
bestFor:
  - Vertical 9:16 mobile ads combining character, product, and scene via 3-image Ingredients to Video
  - Photorealistic daylight skin textures and grounded 48kHz stereo ambience
  - Nano Banana 3 / Nano Banana Pro to Veo 3.1 storyboard pipelines inside Nomi
notFor:
  - Single-pass clips max out at 8 seconds (and on Nomi’s veo-3-1 APIMart route duration is fixed at 8 s with audio only on RunningHub; pick veo3-1-fast-official for 4/6/8 s with direct audio toggle)
  - Capped at 3 reference images without video_ref or audio_ref slots
  - Packing multiple conflicting actions or camera moves into one 8-second prompt causes visual glitches
evaluation:
  - benchmark: aa-video-t2v
    date: "2026-12-12"
    rank: 31
    rankRange: [30, 32]
    elo: 963
    ci: 12
    votes: 7322
    summary: Trails newer 30 s models in aggregate leaderboard Elo while remaining strong on 4–8 s photoreal lighting, vertical 9:16 framing, and 48kHz audio.
  - benchmark: aa-video-i2v
    date: "2026-12-12"
    rank: 32
    elo: 950
    ci: 13
    votes: 6662
    summary: "Places #32 on AA-Video-I2V v2.1 (6,662 samples); best used for short 4–8 s Ingredients-anchored shots."
cases:
  - title: 5-Part Modular Cyberpunk Alley Tracking Shot
    scenario: Apply Google’s [Cinematography] + [Subject] + [Action] + [Context] + [Style/Audio] formula for clean reflections
    settings: Text-to-Video · 16:9 · 8 s · 1080p
    prompt: |
      Medium tracking shot, a woman in a silver raincoat moving through a neon market alley, glancing back over her shoulder as paper lanterns sway above her. Wet pavement, crowded night market, reflective surfaces, cool magenta-blue lighting, atmospheric cyberpunk realism. Audio: distant chatter, rain, scooter hum.
  - title: Vertical 9:16 Ingredients Beauty Commercial
    scenario: Blend character, glass serum bottle, and sunlit slate backdrop into an 8-second vertical ad
    settings: Ingredients to Video (3 Refs) · 9:16 · 8 s · 1080p
    prompt: |
      Close-up macro shot transitioning to medium portrait, the minimalist glass skincare bottle resting on wet slate with water droplets sliding down as soft morning sunlight breaks through. Clean editorial commercial feel, high-end beauty aesthetic. Audio: subtle water drip, soft atmospheric room tone.
  - title: First-to-Last Frame Afternoon-to-Twilight Morph
    scenario: Lock table geometry between daylight and blue-hour keyframes with realistic steam motion
    settings: First/Last Frame · 16:9 · 8 s · 1080p
    prompt: |
      Slow locked-off overhead shot as warm golden afternoon sunlight sweeps across the wooden table into cool twilight blue hour, the ceramic mug steaming gently throughout. Shallow depth of field, natural physics. Audio: quiet evening breeze, subtle porcelain clink.
faqs:
  - q: What is Ingredients to Video in Veo 3.1?
    a: It accepts up to 3 reference images (such as a character, a product, and a setting) to preserve subject identity across 4–8 second landscape or native 9:16 vertical shots.
  - q: Should I write "4k, 16:9, 8 seconds" inside my Veo 3.1 text prompt?
    a: No. Google recommends setting resolution, aspect ratio, and duration via UI parameters while keeping the prompt focused on cinematography, subject action, lighting, and sound.
  - q: How do veo-3-1 and veo3-1-fast-official differ inside Nomi?
    a: veo-3-1 routes across APIMart (fixed 8 s) and RunningHub (with audio support and 3 refs); veo3-1-fast-official and veo3-1-quality-official use APIMart’s official endpoint with selectable 4/6/8 s durations and native audio toggles.
  - q: How do I avoid motion glitches in 8-second Veo 3.1 shots?
    a: Stick to one primary subject action and one clear camera movement per clip, chaining longer stories via separate shots on Nomi’s timeline.
relatedModels:
  - veo3-1-fast-official
  - kling-3-0
  - seedance-2-5
  - nano-banana-3
sources:
  - title: Introducing Veo 3.1 and new creative capabilities in the Gemini API (Google Developers Blog, 2025-10-15)
    url: https://developers.googleblog.com/introducing-veo-3-1-and-new-creative-capabilities-in-the-gemini-api/
  - title: Veo 3.1 model page (Google DeepMind)
    url: https://deepmind.google/models/veo/
  - title: Veo 3.1 technical docs (Google AI for Developers, Gemini API)
    url: https://ai.google.dev/gemini-api/docs/veo
  - title: Veo 3.1 Ingredients to Video update (Google official blog, 2026-01-13)
    url: https://blog.google/innovation-and-ai/technology/ai/veo-3-1-ingredients-to-video/
  - title: Ultimate prompting guide for Veo 3.1 (Google Cloud Blog, 2025-10-15)
    url: https://cloud.google.com/blog/products/ai-machine-learning/ultimate-prompting-guide-for-veo-3-1
  - title: Veo 3.1 video generation API reference (Kie.ai)
    url: https://docs.kie.ai/veo3-api/generate-veo-3-video
  - title: Artificial Analysis Video Text-to-Video Leaderboard
    url: https://artificialanalysis.ai/video/leaderboard/text-to-video
  - title: Artificial Analysis Video Image-to-Video Leaderboard
    url: https://artificialanalysis.ai/video/leaderboard/image-to-video
---

## What’s new

- **Consistent references (Ingredients to Video)**: feed it up to 3 reference images and a character’s look or a style can hold across several shots; the January 2026 update added native 9:16 vertical output for this mode plus better dialogue and character/background consistency.
- **Scenes over a minute long (Scene Extension)**: you’re not capped at 8 seconds — Google says you can keep extending a clip and stay coherent past a minute, adding 7 seconds per extension for up to 20 extensions, though the footage you extend from has to be 720p.
- **First and last frame, AI fills the middle (Frames to Video)**: give it a start and end frame and it generates the camera movement and transition between them; unlike before 3.1, this mode now comes with synchronized audio too.
- **Up to native 4K, vertical included**: beyond the default 720p, the 8-second option can render at 1080p or 4K, and paired with Ingredients to Video it can output native 9:16 vertical without cropping.

## What it’s good for

- A piece where a character or product has to look the same across multiple shots: hand references to Ingredients to Video.
- A story that needs more than 8 seconds with a real beginning, middle and end: generate one clip, then keep going with Scene Extension.
- You already have a start and end frame and want the camera move and transition between them handled automatically: use Frames to Video.

## Prompting tips

- **Build the prompt in Google’s own order**: camera move, subject, action, scene, style/mood — that structure works better than a pile of adjectives.
- **Keep camera move and composition separate**: dolly, tracking shot, crane, aerial, slow pan describe movement; wide shot, close-up, extreme close-up, low angle describe framing — don’t blend the two.
- **Put dialogue in quotes**: write it as `she says, "we should go now."` so the model treats it as spoken line rather than a scene description.
- **Tag sound effects and ambience separately**: something like “SFX: distant thunder” and “ambience: low hum of a starship cockpit” works better than a vague “nice sound”.
- **Write exclusions as positive descriptions**: instead of “no man-made buildings”, write “bare ground, no houses, no roads” — a concrete description beats a negation.
- **Break long shots into timestamps**: a single prompt can use segments like [00:00–00:03], [00:03–00:06] to control multiple camera moves within one shot.

```text
16:9, 8 seconds. Low-angle tracking shot of an old sea captain in a worn leather jacket standing on a fishing boat deck, looking out at the horizon, sea wind lifting his white hair.
A foggy harbor at dawn, the rising tide slapping against the hull. Realistic, nostalgic look, film grain, cold morning light.
[00:00–00:03] The captain turns toward camera. [00:03–00:06] He raises a hand and points toward a distant lighthouse. [00:06–00:08] The camera slowly pulls back to reveal the whole harbor.
He says, "Time to set sail." SFX: waves against the hull, rope creaking. Ambience: distant gulls, a foghorn.
An empty deck, no other crew, no modern equipment.
```

## Known limits

- Google says natural, coherent dialogue — especially short lines — is still being refined, and lines can come out disjointed sometimes.
- 1080p, 4K, and reference images (Ingredients to Video) all require the 8-second duration; the 4- and 6-second options only come with default 720p generation.
- Scene Extension only works on Veo 3.1 and Veo 3.1 Fast, not the Lite version, and the footage you extend from must itself be 720p.
