---
model: suno v6.1
name: Suno V6.1
maker: Suno
checkedAt: 2026-12-27
headline: Suno’s V6.1 music generation model for vocal tracks and instrumental film scores, ready to drop straight onto Nomi’s timeline.
sources:
  - title: Suno Music Generation API Reference (APIMart)
    url: https://docs.apimart.ai/en/api-reference/audios/music/generation.md
  - title: Suno Pricing & Model Page (APIMart)
    url: https://apimart.ai/zh/model/music-api
---

## What’s new

- **Native soundtrack workflow in Nomi**: generate custom background scores or songs without leaving your project folder or downloading from a separate web app.
- **Built-in instrumental switch**: toggle instrumental mode cleanly so underscoring sits underneath voiceover and dialogue.
- **Timeline-ready local assets**: generated tracks save straight into your local project folder and drop onto Nomi’s music track for level control.

## What it’s good for

- Original instrumental underscoring tailored to commercials, explainers, and narrative shorts.
- Vocal theme tracks and intros/outros for branded series or social clips.
- Rapidly auditioning different genres and tempos against your rough cut.

## Prompting tips

- **Name genre, instruments, and mood**: e.g. `warm acoustic piano, sustained cello, understated cinema feel`.
- **Keep instrumental on under dialogue**: enable the instrumental switch whenever speech or narration carries the scene.
- **Describe arc and pacing**: mention slow build or calm ending so cuts land cleanly in the timeline.

```text
Understated cinematic score with warm felt piano, soft cello drones, and subtle analog pulse.
Slow, intimate pacing for dusk city storytelling, instrumental only.
```

## Known limits

- Exact cut-to-beat timings cannot be locked at generation time; trim and fade tracks on Nomi’s timeline.
- Available via APIMart in Nomi; Suno only publishes consumer subscriptions publicly rather than a standalone API rate card.
