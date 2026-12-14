---
model: veo 3.1 fast 官方
name: Veo 3.1 Fast (Official)
maker: Google DeepMind
checkedAt: 2026-12-07
headline: Google’s high-speed Veo 3.1 Fast channel for 4s, 6s, or 8s clips in 16:9 or 9:16, 720p to 4K, with toggleable sound.
sources:
  - title: Veo 3.1 Technical Documentation (Google AI for Developers)
    url: https://ai.google.dev/gemini-api/docs/veo
  - title: Veo 3.1 Fast Official API Reference (APIMart)
    url: https://docs.apimart.ai/en/api-reference/videos/veo3/generation-official.md
  - title: Ultimate prompting guide for Veo 3.1 (Google Cloud Blog)
    url: https://cloud.google.com/blog/products/ai-machine-learning/ultimate-prompting-guide-for-veo-3-1
---

## What’s new

- **Built for rapid shot iteration**: runs quickly with clean integer durations of 4s, 6s, or 8s.
- **Native landscape & vertical framing**: outputs 16:9 or 9:16 across 720p, 1080p, and 4K presets.
- **Toggleable audio & keyframe bridging**: turn synchronized sound on or off per shot, and pass a first frame plus optional last frame to animate keyframed transitions.

## What it’s good for

- Testing multiple camera blocking ideas rapidly during pre-visualization.
- Turning hero still frames into 4–8 second live-action or commercial shots with matching ambience.
- Bridging a start frame and end frame smoothly across ad beats.

## Prompting tips

- **Lead with camera movement**: name dolly-in, pan, tracking, or handheld motion explicitly.
- **Be concrete with audio cues**: write exact sounds (ceramic cup clink, espresso steam hiss) when sound is enabled.
- **Keep start and end frames compatible**: describe the transition motion connecting the two frames.

```text
16:9, 720p, 6s, sound on.
Medium close-up, subtle handheld follow shot in warm late-afternoon backlight.
A barista sets a steaming latte onto an oak counter while soft espresso bar ambience fills the room.
Audio: cup meeting wood, gentle milk steamer hiss, quiet room murmur.
```

## Known limits

- Duration is strictly limited to 4s, 6s, or 8s on the official endpoint.
- Does not accept video references or multi-character sheet arrays beyond first and optional last frame.
