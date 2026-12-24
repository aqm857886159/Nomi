# Audio prompting, modes, and stem delivery

Use this reference when writing or refining Kling Audio 1.0 prompts, choosing between `fast` and `pro` modes, binding reference voices, or editing multi-track audio works. Actual mode availability, voice slot limits, output count, and prompt length limits follow the parameters of the model selected in Nomi.

## Mode selection

| Requirement | Mode | Typical capabilities |
| --- | --- | --- |
| Quick voiceover, sound effect, ambience, or draft music with 0–3 reference voices | `fast` | Consecutive voice inputs `audio_1`..`audio_3`; single full-mix `MP3` or `WAV` output. |
| Multi-cast dialogue (4–10 voices), separated stems (`mix`, `voice`, `sfx`, `music`), or follow-up audio editing | `pro` | Consecutive voice inputs `audio_1`..`audio_10`; four-track `MP3` or `WAV` stem archive (`mix`, `voice`, `sfx`, `music`). |

- Express vocal delivery, emotion, pacing, and pauses directly in the natural-language prompt rather than assuming a separate `emotion` parameter.

## Prompt construction for speech, SFX, ambience, and music

Structure the prompt around what the listener hears, in clear temporal order:

1. **Voice and spoken script:** preserve user-provided lines verbatim, including language and punctuation. When no reference voice is bound, specify vocal identity (age, gender/timbre, language/accent, register, and pacing), e.g., *"A warm adult female narrator speaks in Mandarin at a calm, measured pace: ..."*.
2. **Voice slot tags:**
   - In `text_to_audio`, bind each supplied input `audio_1`, `audio_2`, ... in the prompt using `<<<audio_1>>>`, `<<<audio_2>>>`, ... matching the exact `inputs[].name`. Example: `<<<audio_1>>> calmly says: "Welcome to today's show."`
   - In `audio_edit`, the source work occupies `audio_1` (use `<<<audio_1>>>` when referring to the source audio). Newly added reference voices use consecutive inputs `voice_2`..`voice_11` and must be referenced in the prompt as `<<<voice_2>>>`..`<<<voice_11>>>`. Example: `Replace the narration with <<<voice_2>>> speaking calmly: "Welcome to today's show." Keep the gentle piano background.`
   - Never leave a gap in slot numbering (`audio_1` then `audio_3`, or `voice_3` without `voice_2`), and never reference an unbound tag in the prompt.
3. **Background ambience and sound effects (SFX):** describe concrete acoustic textures and timing relative to speech, such as *"Soft rain against a window throughout, with a distant wooden door closing at the end"*.
4. **Music bed:** state instrumentation, tempo/mood, and mix balance relative to speech (for example, *"Gentle solo piano under the narration, ducked softly so the voice stays crisp"*).
5. **Editing instructions (`audio_edit`):** state both **what to change** (replace voice, rewrite a line, lower music level, swap ambience) and **what to preserve** from the source professional work.
6. **Weighted prompt length:** when a model enforces a weighted length limit (such as `2000`, counting ASCII letters and `. , : ; ? ! ' "` at `0.3` and other UTF-16 code units at `0.7`), keep long scripts within the limit rather than silently truncating user dialogue.
