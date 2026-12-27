---
model: seed audio 1.5
name: Seed Audio 1.5
maker: ByteDance Seed
checkedAt: "2026-12-14"
headline: Write a soundtrack from a script, a voice, a still, or a video. Split one mix, or replace the spoken language of a finished clip.
description: Seed Audio 1.5 in Nomi writes a soundtrack from a script, splits one mix, or dubs a video. Each job is its own request, and the fields follow the public API.
verdict: The public docs define three mutually exclusive jobs. Nomi sends a separate request body for each one.
bestFor:
  - Place dialogue, ambience, and effects on one continuous soundtrack
  - Pull speech, effects, or music out of a single mix for a later edit
  - Replace the spoken language of a finished clip while keeping the original bed
notFor:
  - A reference still cannot share one generation with reference audio or a reference video
  - Dubbing cannot also send a prompt or reference audio
  - Sample-rate choices and duration caps for separation and dubbing are not in the public docs
faqs:
  - q: Why can't a reference still sit with reference audio?
    a: The upstream contract says a reference image omits audio and video references. On the canvas, the send button stays closed while both sides are attached.
  - q: Why is there no sample-rate control?
    a: The API page names sample rate and publishes no allowed values. Nomi does not invent an enum. Generation sends only the documented speech, loudness, and pitch ranges.
  - q: Do subtitles land on the timeline?
    a: The request can ask for SRT or JSONL. This version does not save those links into project media. Save them from the task result if you need them.
relatedModels:
  - suno-v6-1
  - lyria-3-5
sources:
  - title: Seed Audio 1.5 generation reference (APIMart)
    url: https://docs.apimart.ai/en/api-reference/audios/seed-audio-1-5/generation.md
  - title: Seed Audio 1.5 custom voices (APIMart)
    url: https://docs.apimart.ai/en/api-reference/audios/seed-audio-1-5/voices
  - title: Seed Audio 1.5 product page (APIMart)
    url: https://apimart.ai/zh/model/seed-audio-1-5
---

## What’s new

- **Three jobs on one model**: write a soundtrack from a script, split one mix, or replace the dialogue language of an existing video. The three jobs cannot share one request.
- **Timestamps live in the prompt**: bracket a line with the second it starts and the second it ends, and point `@音频1` at the first reference voice.
- **A still is separate from a sound reference**: one still sets the scene. Using it means this request cannot also carry reference audio or a reference video.
- **Results stay on the task first**: audio links last three days. Subtitles can be requested, and this version does not file them into the project automatically.

## What it’s good for

- Podcast scenes, audiobook chapters, and ad reads that place speakers, pauses, and effects on one timeline.
- A mix that needs one layer changed: name the speech, effects, or music to extract.
- A finished clip that needs another spoken language while the original bed stays.

## Prompting tips

- **Write the line and the time together**: `[0.5s:4s]` plus who is speaking.
- **`@音频1` means the first uploaded reference**, not an entry from an unpublished preset list.
- **Separation names the tracks to extract**, such as speech, effects, and music. It does not write a new script.
- **Dubbing sends no prompt**: only the source video, the target language, and whether you want the finished video and subtitles.

```text
Calm narrator: [0.5s:4s] "The city is still awake."
Pause, then a younger voice: [5s:9s] "We start on the bridge."
Keep only a light night wind underneath.
```

## Known limits

- The product page states a six-minute cap for one generation. Duration caps for separation and dubbing are not published.
- Sample rate is named and has no published value list, so Nomi offers no sample-rate control.
- Custom voices use a separate registration API. The generation field accepts an already active voice reference and does not register one.
- Preset voice ids are not published with the generation page. Paste a speaker reference yourself. Nomi does not ship a catalog of them.
