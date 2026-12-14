---
model: seed audio 1.5
name: Seed Audio 1.5
maker: ByteDance Seed
checkedAt: "2026-12-14"
headline: Builds a soundtrack from a script, a voice, a still, or a video, and can also split a mix or replace the dialogue in a finished clip.
description: Seed Audio 1.5 in Nomi writes a soundtrack, splits a mix, or dubs a video. Case clips and scores on this page stay placeholders until a real run is authorized.
verdict: The public contract has three mutually exclusive jobs, and Nomi wires all three. Listening quality and industry clips have not been measured, so those slots are labeled placeholders.
bestFor:
  - Writing dialogue, room tone, and effects on a timeline and generating them as one take
  - Pulling speech, effects, or music out of a mix so each can be edited alone
  - Replacing dialogue in a finished video while keeping the original bed
notFor:
  - A reference still cannot travel with reference audio or a reference video in the same generation
  - Dubbing cannot include a prompt or reference audio
  - The sample-rate list and the duration caps for separation and dubbing are not published
protocol: The listening check runs one script, one mix, and one talking-head clip. It asks whether dialogue lands on the written timestamps, whether separated tracks are still usable alone, and whether dubbing keeps the original bed. Scores and clips are filled only after the repository owner authorizes a real generation. Until then every such slot is a placeholder. The public docs publish no listening board and no numeric score, so this page cites none.
dimensions:
  - Dialogue lands on the timestamps written in the prompt
  - A reference voice is actually carried over
  - Separated tracks can still be edited alone
  - Dubbing keeps the original background
  - Subtitle files import into an editor
evaluation:
  - source: Seed Audio 1.5 generation reference (APIMart)
    url: https://docs.apimart.ai/en/api-reference/audios/seed-audio-1-5/generation.md
    date: "2026-12-14"
    claim: The public API treats generate, separate, and dubbing as mutually exclusive. Generate and separate require a prompt. Dubbing must omit the prompt.
    summary: This check found no vendor listening board and no published numeric score. Case clips and listening scores are placeholders.
cases:
  - title: Two-voice podcast scene
    scenario: Place two speakers and a pause with timestamps. No clip has been generated.
    settings: Generate · text · mp3
    media: placeholder
    mediaNote: "Placeholder: no authorized generation, so there is no clip and no listening score."
    prompt: |
      Calm narrator: [0.5s:4s] "The city is still awake."
      Pause, then a younger voice: [5s:9s] "We start on the bridge."
      Keep only a light night wind underneath.
  - title: Split a mix into three tracks
    scenario: Pull speech, effects, and music out of one voice-over mix. No files have been generated.
    settings: Separate · one reference audio
    media: placeholder
    mediaNote: "Placeholder: no authorized generation, so there are no separated files."
    prompt: |
      Separate this mix into speech, sound effects, and background music.
  - title: Dub a talking-head clip into Chinese
    scenario: Dub an English talking-head video into Chinese and ask for the finished video plus subtitles. No clip has been generated.
    settings: Dubbing · one reference video · Chinese
    media: placeholder
    mediaNote: "Placeholder: no authorized generation, so there is no dubbed clip."
    prompt: |
      This job sends no prompt. The source is an English talking-head video, the target language is Chinese, and dialogue enhancement stays off.
faqs:
  - q: Why are there no case videos or listening scores?
    a: A case clip and a listening score count only after a real generation. The repository owner has not authorized one, so those slots are placeholders and do not contain invented results.
  - q: Why can't a reference still sit with reference audio?
    a: The upstream contract says a reference image omits audio and video references. Nomi keeps the send button closed when both sides are attached.
  - q: Why is there no sample-rate control?
    a: The API page names sample rate and publishes no allowed values. Nomi does not invent an enum. Generation sends only the documented speech, loudness, and pitch ranges.
  - q: Do subtitles land on the timeline?
    a: The request can ask for SRT or JSONL. This version does not save those links into project media. Save them from the task result if you need them.
relatedModels:
  - suno-v6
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
