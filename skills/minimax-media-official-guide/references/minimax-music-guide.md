# MiniMax Music Generation — Prompt Reference

> Distilled from `MiniMax-AI/skills/skills/frontend-dev/references/minimax-music-guide.md` (MIT). CLI, Python, and API error-code sections removed.

## Prompt Writing

Describe music style using comma-separated descriptors:

| Category | Examples |
|---|---|
| Genre | Blues, Pop, Rock, Jazz, Electronic, Hip-hop, Folk, Classical |
| Mood | Soulful, Melancholy, Upbeat, Energetic, Peaceful, Dark, Nostalgic |
| Scenario | Rainy night, Summer day, Road trip, Late night, Sunrise |
| Instrumentation | Electric guitar, Piano, Acoustic, Synthesizer, Strings |
| Vocal type | Male vocals, Female vocals, Soft vocals, Powerful vocals |
| Tempo | Slow tempo, Fast tempo, Mid-tempo, Relaxed |

**Examples:**
- `"Soulful Blues, Rainy Night, Melancholy, Male Vocals, Slow Tempo"`
- `"Upbeat Pop, Summer Vibes, Female Vocals, Energetic, Synth-heavy"`
- `"Lo-fi Hip-hop, Chill, Relaxed, Instrumental, Piano samples"`
- `"Cinematic Orchestral, Epic, Building tension, Strings and Brass"`

## Lyrics Format & Structure Tags

| Tag | Purpose |
|---|---|
| `[Intro]` | Opening section (can be instrumental) |
| `[Verse]` / `[Verse 1]` | Story/narrative sections |
| `[Pre-Chorus]` | Build-up before chorus |
| `[Chorus]` | Main hook, typically repeated |
| `[Post Chorus]` | Extension after chorus |
| `[Bridge]` | Contrasting section near end |
| `[Interlude]` | Instrumental break |
| `[Solo]` | Instrumental solo (add direction: `"slow, bluesy"`) |
| `[Outro]` | Closing section |
| `[Break]` | Short pause or transition |
| `[Hook]` | Catchy repeated phrase |
| `[Build Up]` | Tension building section |
| `[Inst]` | Instrumental section |
| `[Transition]` | Section change |

Use parentheses for backing vocals or delivery cues: `(Ooh, yeah)`, `(Harmonize)`, `(Whispered)`, `(Fade out...)`.

## Best Practices

1. Layer style descriptors: genre + mood + instrumentation.
2. Use structure tags even for short loops (`[verse]`, `[chorus]`).
3. Add backing vocal cues for production polish.
4. Keep prompt mood aligned with lyrics mood.
5. Use instrumental mode / `"no vocals"` for background scores.
6. Upstream length guide: prompt max 2,000 chars; lyrics 1–3,500 chars.
